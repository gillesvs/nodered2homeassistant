"""SQLite storage. Everything here blocks and must run in the executor."""

from contextlib import closing
import json
from pathlib import Path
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
        self._db.executescript(SCHEMA)

    def close(self):
        with self._lock:
            self._db.close()

    def checkpoint(self):
        """Move everything into the main file, so that a copy of it is complete."""
        with self._lock:
            self._db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()

    def write(self, rows, effects):
        """Store rows as (observed timestamp, row, entities) and effects as tuples."""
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
                added = db.execute(
                    "INSERT OR IGNORE INTO records VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (row["record"], observed, attempt, row["stage"], row.get("outputTopic"),
                     row.get("context"), json.dumps(row, separators=(",", ":"))),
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

    def count(self, since):
        with self._lock, closing(
            self._db.execute("SELECT COUNT(*) FROM records WHERE observed >= ?", (since,))
        ) as cursor:
            return cursor.fetchone()[0]

    def get(self, record):
        with self._lock:
            found = self._db.execute("SELECT data FROM records WHERE record = ?", (record,)).fetchone()
            return self._complete([json.loads(found[0])])[0] if found else None

    def search(self, start, end, entity=None, topics=(), stages=(), limit=500):
        """Return the newest matching rows first, and whether more exist."""
        where, args = ["observed BETWEEN ? AND ?"], [start, end]
        if entity or topics:
            either = []
            if entity:
                either += [
                    "record IN (SELECT record FROM targets WHERE entity = ?)",
                    "context IN (SELECT context FROM effects WHERE entity = ?)",
                ]
                args += [entity, entity]
            if topics:
                either.append(f"topic IN ({_marks(topics)})")
                args += topics
            where.append(f"({' OR '.join(either)})")
        if stages:
            where.append(f"stage IN ({_marks(stages)})")
            args += stages
        with self._lock:
            found = self._db.execute(
                f"SELECT data FROM records WHERE {' AND '.join(where)} "
                "ORDER BY observed DESC, rowid DESC LIMIT ?",
                (*args, limit + 1),
            ).fetchall()
            return self._complete([json.loads(data) for (data,) in found[:limit]]), len(found) > limit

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
