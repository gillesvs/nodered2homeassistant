"""SQLite storage. Everything here blocks and must run in the executor."""

from bisect import bisect_right
from collections import Counter
from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import re
import sqlite3
import threading

from .const import MAX_RECORDS

SCHEMA = """
CREATE TABLE IF NOT EXISTS records (
    record TEXT PRIMARY KEY, observed REAL NOT NULL, attempt TEXT, stage TEXT NOT NULL,
    topic TEXT, context TEXT, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS records_observed ON records (observed);
CREATE INDEX IF NOT EXISTS records_attempt ON records (attempt);
CREATE INDEX IF NOT EXISTS records_context ON records (context);
CREATE TABLE IF NOT EXISTS targets (
    record TEXT NOT NULL REFERENCES records ON DELETE CASCADE, entity TEXT NOT NULL,
    PRIMARY KEY (record, entity)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS targets_entity ON targets (entity);
CREATE TABLE IF NOT EXISTS effects (
    context TEXT NOT NULL, entity TEXT NOT NULL, at REAL NOT NULL, old TEXT, new TEXT,
    PRIMARY KEY (context, entity, at)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS effects_entity ON effects (entity);
CREATE INDEX IF NOT EXISTS effects_at ON effects (at);
"""


# Added in 0.5, then engine in 0.7. Each one is a filter of the journal.
FACETS = ("category", "kind", "flow", "engine")
RESULTS = {
    "problem": "stage IN ('error', 'timeout')",
    "confirmed": "context IN (SELECT context FROM effects)",
    "unconfirmed": "stage = 'returned' AND context IS NOT NULL AND context NOT IN (SELECT context FROM effects)",
}
# Node-RED on one side of a proven link, an automation or a script on the other side.
MIXED = """(EXISTS (SELECT 1 FROM records o WHERE o.run = records.parent AND (o.engine = 'nodered') <> (records.engine = 'nodered'))
 OR EXISTS (SELECT 1 FROM records o WHERE o.parent = records.run AND (o.engine = 'nodered') <> (records.engine = 'nodered')))"""
# Whether a record touches an entity, or a topic tied to an entity, of the given list.
IN_A_ROOM = """(record IN (SELECT record FROM targets WHERE entity IN (SELECT value FROM json_each(?)))
 OR (context IS NOT NULL AND context IN (SELECT context FROM effects WHERE entity IN (SELECT value FROM json_each(?))))
 OR (topic IS NOT NULL AND topic IN (SELECT value FROM json_each(?))))"""
OUTPUTS = {"mqtt out": "mqtt", "http request": "http", "api-call-service": "action", "event": "event"}
MAX_CHAIN = 10
# Steps that wait on purpose: a delay is not a slow action.
WAITS = {"delay", "trigger", "ha-wait-until", "hass:delay", "hass:wait"}
MAX_PROOFS = 50000
# The node that reports an action by hand.
REPORTER = "ha-flow-audit"
SERVICE = re.compile(r"[a-z0-9_]+\.[a-z0-9_]+")


def classify(row):
    """Return what the journal filters on: category, trigger kind, flow and sequence."""
    first, last = row["path"][0], row["path"][-1]
    domain = row["action"].partition(".")[0]
    if domain == "homeassistant" and "." in row["entity"]:
        domain = row["entity"].partition(".")[0]
    if last["type"] == REPORTER and not SERVICE.fullmatch(row["action"]):
        # Described in free words: only the entity, if any, tells the type.
        domain = row["entity"].partition(".")[0] if "." in row["entity"] else "reported"
    kind = (row.get("trigger") or {}).get("kind")
    # An automation is known by its own name, even when one of its scripts acts.
    flow = (first if row.get("engine") else last).get("flowName")
    return (
        domain or OUTPUTS.get(row.get("outputType"), "other"),
        kind if isinstance(kind, str) else "other",
        flow if isinstance(flow, str) and flow else last["flow"],
        # Same start, same end, same action: runs of one sequence, whatever branch they took.
        "|".join((first["id"], last["id"], row["action"], row["entity"] or row.get("outputTopic") or "")),
    )


def link(row):
    """Return the engine, the context in which the row acts and the context that started it."""
    if engine := row.get("engine"):
        return engine, row["run"], row["parent"]
    return "nodered", row.get("context"), (row.get("trigger") or {}).get("context")


def person(row):
    """The Home Assistant account that started the row directly."""
    trigger = row.get("trigger") or {}
    return trigger.get("label") if trigger.get("kind") == "user" else None


def took(row):
    """Seconds from the trigger to the result, without the waits that the flow asks for."""
    try:
        total = (datetime.fromisoformat(row["observed"]) - datetime.fromisoformat(row["started"])).total_seconds()
        waits = sum(
            step["at"] - before["at"]
            for before, step in zip(row["path"], row["path"][1:])
            if before["type"] in WAITS and isinstance(step.get("at"), (int, float)) and isinstance(before.get("at"), (int, float))
        )
    except (KeyError, TypeError, ValueError):
        return None
    return round(max(0, total - max(0, waits) / 1000), 3)


def bursts(hits, count, seconds):
    """Records of (entity, time, record), sorted, that belong to `count` hits of one entity within `seconds`."""
    found = set()
    for i in range(len(hits) - count + 1):
        first, last = hits[i], hits[i + count - 1]
        if first[0] == last[0] and last[1] - first[1] <= seconds:
            found.update(record for _, _, record in hits[i : i + count])
    return found


def is_storage_failure(error):
    """The disk or the file is at fault, not the data: the same write can succeed later."""
    return isinstance(error, sqlite3.OperationalError) or type(error) is sqlite3.DatabaseError


def _dump(row):
    # Readable accents, so that a text search finds them.
    return json.dumps(row, separators=(",", ":"), ensure_ascii=False)


def _marks(values):
    return ",".join("?" * len(values))


def delete(path):
    """Remove the database and the working files of SQLite."""
    for suffix in ("", "-wal", "-shm"):
        Path(path + suffix).unlink(missing_ok=True)


class AuditDatabase:
    def __init__(self, path):
        self._lock = threading.Lock()
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute("PRAGMA synchronous=NORMAL")
        self._db.execute("PRAGMA foreign_keys=ON")
        # 16 MB instead of 2: the filters look up many scattered entities.
        self._db.execute("PRAGMA cache_size=-16000")
        self._db.executescript(SCHEMA)
        self._upgrade()

    def _upgrade(self):
        """Add the filter columns to a database created by 0.4, then the links to one created by 0.6."""
        version = self._db.execute("PRAGMA user_version").fetchone()[0]
        if version < 1:
            self._add_filters()
        if version < 2:
            self._add_links()
        if version < 3:
            self._add_person_and_duration()
        if version < 4:
            self._add_chart_index()

    def _add_chart_index(self):
        """Let the charts and the filter counts read an index, not the whole records, which are large."""
        with self._db as db:
            db.execute("BEGIN")
            db.execute(
                "CREATE INDEX records_chart ON records "
                "(observed, stage, category, kind, flow, engine, topic, context, run, parent, person, took, record)"
            )
            for column in ("run", "parent"):
                db.execute(f"DROP INDEX records_{column}")
                db.execute(f"CREATE INDEX records_{column} ON records ({column}, engine)")
            db.execute("PRAGMA user_version = 4")

    def _add_person_and_duration(self):
        with self._db as db:
            db.execute("BEGIN")
            db.execute("ALTER TABLE records ADD COLUMN person TEXT")
            db.execute("ALTER TABLE records ADD COLUMN took REAL")
            # Row by row: a large history must not fill the memory.
            for (record,) in db.execute("SELECT record FROM records").fetchall():
                row = json.loads(db.execute("SELECT data FROM records WHERE record = ?", (record,)).fetchone()[0])
                db.execute("UPDATE records SET person = ?, took = ? WHERE record = ?", (person(row), took(row), record))
            db.execute("CREATE INDEX records_person ON records (person)")
            db.execute("PRAGMA user_version = 3")

    def _add_links(self):
        with self._db as db:
            db.execute("BEGIN")
            for column in ("engine", "run", "parent"):
                db.execute(f"ALTER TABLE records ADD COLUMN {column} TEXT")
            db.execute("UPDATE records SET engine = 'nodered', run = context")
            db.execute("CREATE INDEX records_run ON records (run)")
            db.execute("CREATE INDEX records_parent ON records (parent)")
            db.execute("PRAGMA user_version = 2")

    def _add_filters(self):
        with self._db as db:
            db.execute("BEGIN")
            for column in ("category", "kind", "flow", "sequence"):
                db.execute(f"ALTER TABLE records ADD COLUMN {column} TEXT")
            for record, data in db.execute("SELECT record, data FROM records").fetchall():
                row = json.loads(data)
                db.execute(
                    "UPDATE records SET data = ?, category = ?, kind = ?, flow = ?, sequence = ? WHERE record = ?",
                    (_dump(row), *classify(row), record),
                )
            db.execute("CREATE INDEX records_sequence ON records (sequence, observed)")
            db.execute("PRAGMA user_version = 1")

    def close(self):
        with self._lock:
            self._db.close()

    def checkpoint(self):
        """Move everything into the main file, so that a copy of it is complete."""
        with self._lock:
            self._db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()

    def write(self, rows, effects):
        """Store rows as (observed timestamp, row, entities) and effects as tuples. Return how many were refused."""
        try:
            self._write(rows, effects)
            return 0
        except Exception as error:
            if is_storage_failure(error):
                raise
        # One of them cannot be stored, such as a text that is not valid Unicode. Keep the others.
        lost = 0
        for part in [([row], []) for row in rows] + [([], [effect]) for effect in effects]:
            try:
                self._write(*part)
            except Exception as error:
                if is_storage_failure(error):
                    raise
                lost += 1
        return lost

    def _write(self, rows, effects):
        with self._lock, self._db as db:
            for observed, row, entities in rows:
                attempt = row.get("attempt")
                if attempt:
                    # A late completion replaces its timeout, in whichever order they arrive.
                    if row["stage"] == "timeout":
                        if db.execute(
                            "SELECT 1 FROM records WHERE attempt = ? AND stage IN ('returned', 'error')",
                            (attempt,),
                        ).fetchone():
                            continue
                    elif row["stage"] in ("returned", "error"):
                        db.execute(
                            "DELETE FROM records WHERE attempt = ? AND stage = 'timeout'", (attempt,)
                        )
                # A running automation first gives a partial record, then completes it.
                conflict = "REPLACE" if row.get("engine") else "IGNORE"
                added = db.execute(
                    f"INSERT OR {conflict} INTO records VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (row["record"], observed, attempt, row["stage"], row.get("outputTopic"),
                     row.get("context"), _dump(row), *classify(row), *link(row), person(row), took(row)),
                ).rowcount
                if added:
                    db.executemany(
                        "INSERT OR IGNORE INTO targets VALUES (?, ?)",
                        [(row["record"], entity) for entity in entities],
                    )
            db.executemany("INSERT OR IGNORE INTO effects VALUES (?, ?, ?, ?, ?)", effects)

    def purge(self, before):
        with self._lock, self._db as db:
            db.execute("DELETE FROM records WHERE observed < ?", (before,))
            db.execute(
                "DELETE FROM records WHERE record IN "
                "(SELECT record FROM records ORDER BY observed DESC LIMIT -1 OFFSET ?)",
                (MAX_RECORDS,),
            )
            db.execute("DELETE FROM effects WHERE at < ?", (before,))

    def describe(self):
        """Figures for the diagnostics."""
        with self._lock:
            one = lambda sql: self._db.execute(sql).fetchone()[0]  # noqa: E731
            return {
                "version": one("PRAGMA user_version"), "records": one("SELECT COUNT(*) FROM records"),
                "changes": one("SELECT COUNT(*) FROM effects"), "oldest": one("SELECT MIN(observed) FROM records"),
                "bytes": one("PRAGMA page_count") * one("PRAGMA page_size"),
                "engines": dict(self._db.execute("SELECT engine, COUNT(*) FROM records GROUP BY engine").fetchall()),
            }

    def count(self, since):
        with self._lock, closing(
            self._db.execute("SELECT COUNT(*) FROM records WHERE observed >= ?", (since,))
        ) as cursor:
            return cursor.fetchone()[0]

    def get(self, record):
        with self._lock:
            found = self._db.execute("SELECT data FROM records WHERE record = ?", (record,)).fetchone()
            return self._complete([json.loads(found[0])])[0] if found else None

    def chain(self, row):
        """Follow the contexts of Home Assistant: what led to this row, oldest first, and what it started."""
        with self._lock:
            causes, seen, current = [], {row["record"]}, row
            while len(causes) < MAX_CHAIN and (current := self._cause(current)) and current["record"] not in seen:
                seen.add(current["record"])
                causes.insert(0, current)
            return causes, self._consequences(row)

    def _linked(self, where, row, context):
        found = self._db.execute(
            f"SELECT data FROM records WHERE {where} AND record <> ? ORDER BY observed DESC LIMIT 100",
            (context, row["record"]),
        ).fetchall()
        return self._complete([json.loads(data) for (data,) in found])

    def _cause(self, row):
        """The action that started this row, preferably one that changed the entity it waited for."""
        _, run, parent = link(row)
        if not parent:
            return None
        entity = (row.get("trigger") or {}).get("label")
        # A script shares the context of its caller: do not take its own actions for the cause.
        found = self._linked("run = ? AND engine = 'nodered'" if run == parent else "run = ?", row, parent)
        return max(found, default=None, key=lambda r: (
            any(e["entity"] == entity for e in r["effects"]), entity in r["entities"], bool(r.get("engine")), r["observed"],
        ))

    def _consequences(self, row):
        """The first row of each run started by this one."""
        engine, run, _ = link(row)
        if not run:
            return []
        touched = {e["entity"] for e in row["effects"]} | set(row["entities"])
        started = {}
        for found in self._linked("parent = ?" if engine == "nodered" else "parent = ? AND run IS NOT parent", row, run):
            other = link(found)[1]
            label = (found.get("trigger") or {}).get("label")
            # The actions of one run share its context: keep what comes from this one.
            if engine != "nodered" and label not in touched and row["action"] != "automation.trigger":
                continue
            started[other or found["id"]] = found
        return list(started.values())[::-1][:MAX_CHAIN]

    def _where(self, start, end, filters, skip=()):
        """Build the SQL conditions shared by the list, the chart and the filter counts."""
        where, args = ["observed BETWEEN ? AND ?"], [start, end]
        entity, topics = filters.get("entity"), filters.get("topics") or ()
        domain, rooms = filters.get("domain"), filters.get("rooms")
        if entity or domain or topics or rooms:
            either = []
            if entity:
                either += [
                    "record IN (SELECT record FROM targets WHERE entity = ?)",
                    "context IN (SELECT context FROM effects WHERE entity = ?)",
                ]
                args += [entity, entity]
            if domain or rooms:
                # The same entity must match both: a light of this room, not a light and something of this room.
                tests, values = [], []
                if domain:
                    tests.append("entity GLOB ?")
                    values.append(f"{domain}.*")
                if rooms:
                    tests.append("entity IN (SELECT value FROM json_each(?))")
                    values.append(json.dumps(rooms["inside"]))
                test = " AND ".join(tests)
                either += [
                    f"record IN (SELECT record FROM targets WHERE {test})",
                    f"context IN (SELECT context FROM effects WHERE {test})",
                ]
                args += values * 2
            if rooms and not domain:
                either.append("topic IN (SELECT value FROM json_each(?))")
                args.append(json.dumps(rooms["inside"]))
                if rooms["none"]:
                    either.append(f"NOT {IN_A_ROOM}")
                    args += [json.dumps(rooms["all"])] * 3
            if topics:
                either.append(f"topic IN ({_marks(topics)})")
                args += topics
            where.append(f"({' OR '.join(either)})")
        if stages := filters.get("stages"):
            where.append(f"stage IN ({_marks(stages)})")
            args += stages
        for column in (*FACETS, "sequence"):
            if column in skip:
                continue
            if column == "engine" and filters.get(column) == "mixed":
                where.append(MIXED)
            elif filters.get(column) is not None:
                where.append(f"{column} = ?")
                args.append(filters[column])
        if result := filters.get("result"):
            where.append(RESULTS[result])
        if windows := filters.get("windows"):
            where.append("(" + " OR ".join(["observed BETWEEN ? AND ?"] * len(windows)) + ")")
            args += [edge for window in windows for edge in window]
        if name := filters.get("person"):
            # What this person started, and all that followed.
            where.append(
                "run IN (WITH RECURSIVE runs (run) AS (SELECT run FROM records WHERE person = ? "
                "UNION SELECT o.run FROM records o JOIN runs ON o.parent = runs.run) SELECT run FROM runs WHERE run IS NOT NULL)"
            )
            args.append(name)
        if (slower := filters.get("slower")) is not None:
            where.append("(took >= ? OR (SELECT MIN(at) FROM effects WHERE effects.context = records.context) - observed >= ?)")
            args += [slower, slower]
        if filters.get("burst") is not None:
            where.append("record IN (SELECT value FROM json_each(?))")
            args.append(filters["burst"])
        if text := filters.get("search"):
            pattern = "%" + re.sub(r"([\\\\%_])", r"\\\1", text) + "%"
            either = ["data LIKE ? ESCAPE '\\'"]
            args.append(pattern)
            if named := filters.get("search_entities"):
                either += [
                    f"record IN (SELECT record FROM targets WHERE entity IN ({_marks(named)}))",
                ]
                args += named
            where.append(f"({' OR '.join(either)})")
        return " AND ".join(where), args

    def _repeated(self, start, end, filters):
        """Find the entities that act too often, before any other filter."""
        if not (repeat := filters.get("repeat")):
            return filters
        period = "observed BETWEEN ? AND ?"
        with self._lock:
            hits = self._db.execute(
                f"SELECT entity, observed, record FROM records JOIN targets USING (record) WHERE {period} "
                f"UNION SELECT entity, observed, record FROM records JOIN effects USING (context) WHERE {period} "
                f"UNION SELECT topic, observed, record FROM records WHERE {period} AND category = 'mqtt' AND topic <> '' "
                "ORDER BY 1, 2",
                (start, end) * 3,
            ).fetchall()
        return {**filters, "burst": json.dumps(list(bursts(hits, *repeat)))}

    def proofs(self, start, end, entities, links):
        """What can explain the changes of these entities: proven changes, and actions on them."""
        names = json.dumps(entities)
        with self._lock:
            effects = self._db.execute(
                "SELECT entity, at, new FROM effects WHERE at BETWEEN ? AND ? "
                "AND entity IN (SELECT value FROM json_each(?)) LIMIT ?", (start, end, names, MAX_PROOFS),
            ).fetchall()
            actions = self._db.execute(
                "SELECT entity, observed, json_extract(data, '$.called'), json_extract(data, '$.action') "
                "FROM records JOIN targets USING (record) WHERE observed BETWEEN ? AND ? AND stage <> 'error' "
                "AND entity IN (SELECT value FROM json_each(?)) "
                "UNION ALL SELECT links.value, observed, json_extract(data, '$.called'), '' "
                "FROM records JOIN json_each(?) links ON links.key = topic WHERE observed BETWEEN ? AND ? "
                # Already listed above when Home Assistant knows the topic.
                "AND NOT EXISTS (SELECT 1 FROM targets WHERE targets.record = records.record AND targets.entity = links.value) LIMIT ?",
                (start, end + 60, names, json.dumps(links), start, end + 60, MAX_PROOFS),
            ).fetchall()
        return {"effects": effects, "actions": actions, "truncated": MAX_PROOFS in (len(effects), len(actions))}

    def search(self, start, end, filters, limit):
        """Return the newest matching rows first, and whether more exist."""
        filters = self._repeated(start, end, filters)
        where, args = self._where(start, end, filters)
        with self._lock:
            found = self._db.execute(
                f"SELECT data FROM records WHERE {where} ORDER BY observed DESC, rowid DESC LIMIT ?",
                (*args, limit + 1),
            ).fetchall()
            return self._complete([json.loads(data) for (data,) in found[:limit]]), len(found) > limit

    def entities(self, start, end):
        """Count the records of each entity, and of each MQTT topic."""
        period = "observed BETWEEN ? AND ?"
        with self._lock:
            entities = Counter(dict(self._db.execute(
                f"SELECT entity, COUNT(*) FROM records JOIN targets USING (record) WHERE {period} GROUP BY entity", (start, end)
            )))
            # Changed without being targeted. An entity can change several times after one action.
            entities.update(dict(self._db.execute(
                f"SELECT entity, COUNT(DISTINCT record) FROM records JOIN effects USING (context) WHERE {period} "
                "AND NOT EXISTS (SELECT 1 FROM targets WHERE targets.record = records.record AND targets.entity = effects.entity) "
                "GROUP BY entity", (start, end)
            )))
            topics = self._db.execute(
                f"SELECT topic, COUNT(*) FROM records WHERE {period} AND category = 'mqtt' AND topic <> '' "
                # Counted with its entity when Home Assistant knows the topic.
                "AND NOT EXISTS (SELECT 1 FROM targets WHERE targets.record = records.record) GROUP BY topic",
                (start, end),
            ).fetchall()
        return {"entities": dict(entities), "topics": dict(topics)}

    def summary(self, edges, filters):
        """Count results between consecutive edges, and what each filter value would give."""
        start, end = edges[0], edges[-1]
        filters = self._repeated(start, end, filters)
        # Read the period once, without the facets: each one is counted under the other filters only.
        where, args = self._where(start, end, filters, skip=FACETS)
        chosen = [(i, filters[column]) for i, column in enumerate(FACETS) if filters.get(column) is not None]
        total, problems = [0] * (len(edges) - 1), [0] * (len(edges) - 1)
        facets = {column: Counter() for column in FACETS}
        counts = list(facets.values())
        with self._lock:
            rows = self._db.execute(
                f"SELECT observed, stage, {MIXED}, {', '.join(FACETS)} FROM records WHERE {where}", args
            ).fetchall()
            # Many rows, few combinations: decide once for each of them.
            kept = set()
            for combination, count in Counter(row[2:] for row in rows).items():
                mixed, *values = combination
                failed = [
                    i for i, value in chosen
                    if not (mixed if FACETS[i] == "engine" and value == "mixed" else values[i] == value)
                ]
                if not failed:
                    kept.add(combination)
                for i in range(len(FACETS)) if not failed else failed if len(failed) == 1 else ():
                    counts[i][values[i]] += count
                    if mixed and FACETS[i] == "engine":
                        counts[i]["mixed"] += count
            for row in rows:
                if row[2:] in kept:
                    slot = min(bisect_right(edges, row[0]) - 1, len(total) - 1)
                    total[slot] += 1
                    problems[slot] += row[1] in ("error", "timeout")
            people = [name for (name,) in self._db.execute(
                "SELECT DISTINCT person FROM records WHERE person IS NOT NULL AND observed BETWEEN ? AND ?", (start, end)
            )]
            oldest = self._db.execute("SELECT MIN(observed) FROM records").fetchone()[0]
        return {"total": total, "problems": problems, "facets": facets, "people": people, "oldest": oldest}

    def rooms(self, edges, filters, areas):
        """Count results by room between consecutive edges. The room "" gathers what touches no room."""
        start, end = edges[0], edges[-1]
        filters = self._repeated(start, end, filters)
        where, args = self._where(start, end, filters)
        size = len(edges) - 1
        rooms = {}
        with self._lock:
            # An entity never contains a comma.
            for observed, stage, *touched in self._db.execute(
                "SELECT observed, stage, topic, (SELECT group_concat(entity) FROM targets WHERE targets.record = records.record), "
                f"(SELECT group_concat(entity) FROM effects WHERE effects.context = records.context) FROM records WHERE {where}", args
            ):
                topic, *lists = touched
                names = [topic, *(name for names in lists if names for name in names.split(","))]
                slot = min(bisect_right(edges, observed) - 1, size - 1)
                for area in {areas[name] for name in names if name in areas} or ("",):
                    room = rooms.get(area) or rooms.setdefault(area, {"total": [0] * size, "problems": [0] * size})
                    room["total"][slot] += 1
                    room["problems"][slot] += stage in ("error", "timeout")
        return rooms

    def _complete(self, rows):
        """Add resolved entities and proven effects."""
        by_record = {row["record"]: row for row in rows}
        by_context = {}
        for row in rows:
            row["entities"], row["effects"] = [], []
            if row.get("context"):
                by_context.setdefault(row["context"], []).append(row)
        for keys, sql, add in (
            (list(by_record), "SELECT record, entity FROM targets WHERE record IN ({})",
             lambda key, entity: by_record[key]["entities"].append(entity)),
            (list(by_context), "SELECT context, entity, at, old, new FROM effects WHERE context IN ({}) ORDER BY at",
             lambda key, entity, at, old, new: [
                 row["effects"].append({"entity": entity, "at": at, "old": old, "new": new})
                 for row in by_context[key]
             ]),
        ):
            for i in range(0, len(keys), 500):
                chunk = keys[i : i + 500]
                for found in self._db.execute(sql.format(_marks(chunk)), chunk):
                    add(*found)
        return rows
