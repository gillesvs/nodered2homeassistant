"""Receive audit records, link them to Home Assistant changes and store them."""

import asyncio
from collections import OrderedDict
from datetime import timedelta
import json
import logging
import sqlite3
import time

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import Context, callback
from homeassistant.helpers import device_registry as dr, entity_registry as er, target as target_helper
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import (
    CONF_HOME_ASSISTANT, CONF_RETENTION, DATABASE, DEFAULT_RETENTION, DOMAIN, EVENT_PROBLEM, TARGETS, TOPIC,
)
from .database import AuditDatabase, classify, link
from .runs import RunTracker
from .topics import async_command_topics

_LOGGER = logging.getLogger(__name__)

STAGES = ("requested", "returned", "error", "timeout")
# Set by the integration only, never by an MQTT message.
RESERVED = ("engine", "run", "parent", "item")
# State changes wait here until the matching record arrives, usually within milliseconds.
MAX_CONTEXTS = 1000
MAX_CHANGES = 50
# The collector reports every minute. Three missed reports make it silent.
SILENCE = timedelta(seconds=200)
# Seconds before the same sequence can raise another event.
QUIET = 60
# Seconds during which the command topics are not read again.
TOPICS_AGE = 30
# Seconds before writing again after a failure, and how much is kept in memory meanwhile.
RETRY = 60
MAX_WAITING = 5000

# TargetSelection replaced TargetSelectorData in Home Assistant 2026.
Selection = getattr(target_helper, "TargetSelection", None) or target_helper.TargetSelectorData


def parse_row(payload):
    """Return (observed timestamp, row), or None when the payload is not a valid record."""
    if len(payload) > 65536:
        return None
    try:
        row = json.loads(payload)
    except (ValueError, RecursionError):
        return None
    required = ("record", "id", "started", "observed", "action", "entity", "stage", "topic")
    if not isinstance(row, dict) or not all(isinstance(row.get(k), str) for k in required):
        return None
    optional = ("attempt", "context", "called", "error", "outputType", "outputTopic", "outputValue")
    if not all(isinstance(row.get(k), (str, type(None))) for k in optional):
        return None
    # Not isinstance: True is an int too.
    if type(row.get("omitted")) not in (int, type(None)):
        return None
    if row["stage"] not in STAGES or not isinstance(row.get("trigger", {}), dict):
        return None
    if not isinstance((row.get("trigger") or {}).get("context"), (str, type(None))):
        return None
    for key in RESERVED:
        row.pop(key, None)
    path = row.get("path")
    if not isinstance(path, list) or not 1 <= len(path) <= 64:
        return None
    if not all(
        isinstance(step, dict) and all(isinstance(step.get(k), str) for k in ("name", "id", "flow", "type"))
        for step in path
    ):
        return None
    observed = dt_util.parse_datetime(row["observed"])
    if observed is None or observed.tzinfo is None:
        return None
    return observed.timestamp(), row


def parse_heartbeat(payload):
    """Return what the collector says about itself, or None when the payload is something else."""
    if not isinstance(payload, str) or not payload.startswith('{"heartbeat"') or len(payload) > 1000:
        return None
    try:
        found = json.loads(payload)
    except ValueError:
        return None
    return {key: str(found[key])[:32] for key in ("version", "scope", "results", "values") if key in found}


@callback
def async_get_hub(hass):
    """Return the running hub, or None when the integration is not loaded."""
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0].runtime_data if entries else None


class AuditHub:
    def __init__(self, hass, entry):
        self.hass = hass
        self.retention = timedelta(days=entry.options.get(CONF_RETENTION, DEFAULT_RETENTION))
        self.last_day = 0
        self._changes = OrderedDict()
        self._known = OrderedDict()
        self._rows = []
        self._effects = []
        self._flush_timer = None
        self._paused = False
        self._writing = asyncio.Lock()
        self._listeners = set()
        self._unsubscribe = []
        self.use_mqtt = False
        self.collector = {}
        self.collector_expected = False
        self.collector_alive = None
        self._last_beat = None
        self._started = dt_util.utcnow()
        self._topics = {}
        self._topics_at = None
        self._alerts = OrderedDict()
        self._alerted = OrderedDict()
        self._invalid = 0
        self._failures = 0
        self._failing = False
        self._runs = RunTracker(self) if entry.options.get(CONF_HOME_ASSISTANT, True) else None

    async def async_start(self, use_mqtt=True):
        self.use_mqtt = use_mqtt
        self.db = await self.hass.async_add_executor_job(AuditDatabase, self.hass.config.path(DATABASE))
        await self._import_legacy()
        await self._maintain()
        self._unsubscribe = [
            self.hass.bus.async_listen(EVENT_STATE_CHANGED, self._state_changed, event_filter=self._from_user),
            async_track_time_interval(self.hass, self._maintain, timedelta(hours=1)),
        ]
        if use_mqtt:
            from homeassistant.components import mqtt  # noqa: PLC0415

            self._unsubscribe += [
                await mqtt.async_subscribe(self.hass, TOPIC, self.receive, qos=1),
                async_track_time_interval(self.hass, self._check_collector, timedelta(seconds=30)),
            ]
        if self._runs:
            self._runs.async_start()

    async def async_stop(self):
        if self._runs:
            await self._runs.async_stop()
        for unsubscribe in self._unsubscribe:
            unsubscribe()
        # Last chance to keep what a running backup is holding back.
        self._paused = False
        await self.async_flush()
        if self._flush_timer:
            self._flush_timer()
            self._flush_timer = None
        await self.hass.async_add_executor_job(self.db.close)

    async def _import_legacy(self):
        """Move the 100 records kept by versions up to 0.3 into the database."""
        store = Store(self.hass, 1, "nodered_audit.records")
        rows = await store.async_load()
        if not rows:
            return
        parsed = [parse_row(json.dumps(row)) for row in rows if isinstance(row, dict)]
        await self.hass.async_add_executor_job(
            self.db.write, [(*item, self.resolve(item[1])) for item in parsed if item], []
        )
        await store.async_remove()

    async def _maintain(self, now=None):
        now = dt_util.utcnow()
        await self.async_flush()
        async with self._writing:
            if not self._paused:
                try:
                    await self.hass.async_add_executor_job(self.db.purge, (now - self.retention).timestamp())
                except sqlite3.Error as error:
                    _LOGGER.warning("Cannot delete the old audit records: %s", error)
        await self._count()

    async def _count(self):
        try:
            self.last_day = await self.hass.async_add_executor_job(
                self.db.count, (dt_util.utcnow() - timedelta(days=1)).timestamp()
            )
        except sqlite3.Error as error:
            _LOGGER.debug("Cannot count the audit records: %s", error)
        self._notify()

    @callback
    def async_listen(self, listener):
        self._listeners.add(listener)
        return lambda: self._listeners.discard(listener)

    @callback
    def _notify(self):
        for listener in list(self._listeners):
            listener()

    # Records

    @callback
    def receive(self, message):
        if (beat := parse_heartbeat(message.payload)) is not None:
            # A retained message says nothing about the present.
            if not message.retain:
                self.collector, self._last_beat = beat, dt_util.utcnow()
                self._check_collector()
            return
        parsed = parse_row(message.payload)
        if parsed is None:
            self._invalid += 1
            # Once is enough to know. The diagnostics give the count.
            _LOGGER.log(
                logging.WARNING if self._invalid == 1 else logging.DEBUG,
                "Ignored an invalid audit record on %s. Check that the palette and the integration have the same version, "
                "and that only the audit nodes publish to this topic", TOPIC,
            )
            return
        observed, row = parsed
        entities = self.resolve(row)
        self._rows.append((observed, row, entities))
        if not message.retain:
            self._alert(row, entities)
        if context := row.get("context"):
            self._known[context] = True
            self._effects += self._changes.pop(context, [])
            if len(self._known) > MAX_CONTEXTS:
                self._known.popitem(last=False)
        self._schedule_flush()

    @callback
    def async_add(self, observed, row):
        """Store a record made from an automation or a script. Return the entities it targets."""
        entities = self.resolve(row)
        self._rows.append((observed, row, entities))
        self._alert(row, entities)
        self._schedule_flush()
        return entities

    @callback
    def async_add_effect(self, effect):
        self._effects.append(effect)
        self._schedule_flush()

    @callback
    def _alert(self, row, entities):
        """Fire an event for a problem, so that an automation can send a notification."""
        if row["stage"] not in ("error", "timeout"):
            return
        # What reacts to this event may fail too: never answer to it, nor repeat the same problem too often.
        if link(row)[2] in self._alerts:
            return
        _, _, flow, sequence = classify(row)
        now = time.monotonic()
        if now - self._alerted.get(sequence, -QUIET) < QUIET:
            return
        self._alerted[sequence] = now
        self._alerted.move_to_end(sequence)
        context = Context()
        self._alerts[context.id] = True
        for memory in (self._alerted, self._alerts):
            if len(memory) > MAX_CONTEXTS:
                memory.popitem(last=False)
        self.hass.bus.async_fire(EVENT_PROBLEM, {
            "stage": row["stage"], "error": row.get("error") or "", "engine": row.get("engine") or "nodered",
            "flow": flow, "name": row["path"][-1]["name"], "action": row["action"], "entities": entities,
            "topic": row.get("outputTopic") or "", "observed": row["observed"], "record": row["record"],
        }, context=context)

    @callback
    def _check_collector(self, now=None):
        """Tell whether the collector still reports. None until one has been seen."""
        since = self._last_beat or (self._started if self.collector_expected else None)
        late = since is not None and dt_util.utcnow() - since > SILENCE
        alive = False if late else True if self._last_beat else None
        if alive is not self.collector_alive:
            self.collector_alive = alive
            self._notify()

    def collector_status(self):
        """For the cards: shown only when the collector is silent."""
        return {"alive": self.collector_alive, "last": self._last_beat and self._last_beat.timestamp()}

    async def async_diagnostics(self):
        try:
            database = await self.hass.async_add_executor_job(self.db.describe)
        except sqlite3.Error as error:
            database = {"error": str(error)}
        return {
            "mqtt": self.use_mqtt,
            "collector": {**self.collector, "alive": self.collector_alive, "last": self._last_beat and self._last_beat.isoformat()},
            "records_24h": self.last_day, "invalid_records": self._invalid, "write_failures": self._failures,
            "waiting": len(self._rows) + len(self._effects), "paused": self._paused,
            "command_topics": len(async_command_topics(self.hass)), "database": database,
        }

    @callback
    def _commanded(self, topic):
        """The entities that a direct MQTT command acts on."""
        now = self.hass.loop.time()
        if self._topics_at is None or now - self._topics_at > TOPICS_AGE:
            self._topics, self._topics_at = async_command_topics(self.hass), now
        return self._topics.get(topic, [])

    def resolve(self, row):
        """List the entities an action targets, including through areas, devices, labels and groups."""
        target = row.get("target")
        if not isinstance(target, dict):
            target = {"entity_id": [e.strip() for e in row["entity"].split(",")]}
        clean = {}
        for key in TARGETS:
            value = target.get(key)
            ids = [value] if isinstance(value, str) else value if isinstance(value, list) else []
            if ids := [i for i in ids if isinstance(i, str) and i and (key != "entity_id" or "." in i)][:500]:
                clean[key] = ids
        if not clean:
            topic = row.get("outputTopic") if row.get("outputType") == "mqtt out" else None
            return self._commanded(topic) if topic else []
        found = target_helper.async_extract_referenced_entity_ids(self.hass, Selection(clean))
        # An area contains more than what light.turn_on acts on.
        domain = row["action"].partition(".")[0]
        indirect = {
            e for e in found.indirectly_referenced
            if domain in ("", "homeassistant") or e.startswith(f"{domain}.")
        }
        return sorted(found.referenced | indirect | set(clean.get("entity_id", ())))

    # Changes caused by a call

    @callback
    def _from_user(self, data):
        """Cheap first filter: ignore updates that only touch attributes."""
        old, new = data["old_state"], data["new_state"]
        if new is None or (old is not None and old.state == new.state):
            return False
        return new.context.user_id is not None or (self._runs is not None and self._runs.owns(new.context.id))

    @callback
    def _state_changed(self, event):
        old, new = event.data["old_state"], event.data["new_state"]
        context = new.context.id
        change = (context, new.entity_id, new.last_changed.timestamp(), old.state if old else None, new.state)
        # A script that starts then stops is not an effect on the home.
        if self._runs and self._runs.owns(context) and not new.entity_id.startswith("script."):
            self._runs.add_change(context, change[1:])
        if new.context.user_id is None:
            return
        if context in self._known:
            self._effects.append(change)
            self._schedule_flush()
            return
        changes = self._changes.setdefault(context, [])
        if len(changes) < MAX_CHANGES:
            changes.append(change)
        if len(self._changes) > MAX_CONTEXTS:
            self._changes.popitem(last=False)

    # Storage

    @callback
    def _schedule_flush(self):
        """Group writes, to spare SD cards and dashboards."""
        if self._flush_timer is None:
            self._flush_timer = async_call_later(self.hass, 2, self._flush_and_notify)

    async def _flush_and_notify(self, now):
        self._flush_timer = None
        await self.async_flush()
        await self._count()

    async def async_flush(self):
        if self._flush_timer:
            self._flush_timer()
            self._flush_timer = None
        async with self._writing:
            if not self._paused:
                try:
                    await self._write()
                except sqlite3.Error:
                    if self._flush_timer is None:
                        self._flush_timer = async_call_later(self.hass, RETRY, self._flush_and_notify)

    async def _write(self):
        rows, self._rows = self._rows, []
        effects, self._effects = self._effects, []
        if not rows and not effects:
            return
        try:
            lost = await self.hass.async_add_executor_job(self.db.write, rows, effects)
        except sqlite3.Error as error:
            self._failures += 1
            # Keep what could not be written, oldest first, before what arrived meanwhile.
            self._rows, self._effects = rows + self._rows, effects + self._effects
            dropped = max(0, len(self._rows) - MAX_WAITING)
            del self._rows[:dropped]
            del self._effects[:-MAX_WAITING]
            if dropped or not self._failing:
                _LOGGER.error("Cannot write the audit history, next attempt in %s s: %s. Records waiting: %s, lost: %s",
                              RETRY, error, len(self._rows), dropped)
            self._failing = True
            raise
        if lost:
            _LOGGER.warning("%s audit records could not be stored", lost)
        if self._failing:
            self._failing = False
            _LOGGER.info("The audit history is written again")

    async def async_pause(self):
        """Complete the file, then leave it untouched while a backup copies it."""
        async with self._writing:
            self._paused = True
            try:
                await self._write()
                await self.hass.async_add_executor_job(self.db.checkpoint)
            except sqlite3.Error:
                # The audit must never prevent a backup of Home Assistant.
                _LOGGER.exception("The audit history may be incomplete in this backup")

    @callback
    def async_resume(self):
        """Store what arrived during the backup."""
        self._paused = False
        if self._rows or self._effects:
            self._schedule_flush()

    @callback
    def _areas(self, filters):
        """The area of each entity, and of each MQTT topic that the card ties to an entity."""
        devices = dr.async_get(self.hass).devices
        areas = {}
        for entry in er.async_get(self.hass).entities.values():
            device = devices.get(entry.device_id) if entry.device_id else None
            if area := entry.area_id or (device and device.area_id):
                areas[entry.entity_id] = area
        for topic, entity in (filters.get("links") or {}).items():
            if entity in areas:
                areas[topic] = areas[entity]
        return areas

    @callback
    def _prepare(self, filters):
        """Replace the chosen areas by their entities. An empty area stands for "no room"."""
        if not (chosen := filters.get("areas")):
            return filters
        areas = self._areas(filters)
        return {**filters, "rooms": {
            "inside": [entity for entity, area in areas.items() if area in chosen], "all": list(areas), "none": "" in chosen,
        }}

    async def async_search(self, start, end, filters, limit):
        return await self.hass.async_add_executor_job(self.db.search, start, end, self._prepare(filters), limit)

    async def async_rooms(self, edges, filters):
        return await self.hass.async_add_executor_job(self.db.rooms, edges, self._prepare(filters), self._areas(filters))

    async def async_proofs(self, *args):
        return await self.hass.async_add_executor_job(self.db.proofs, *args)

    async def async_entities(self, *args):
        return await self.hass.async_add_executor_job(self.db.entities, *args)

    async def async_summary(self, edges, filters):
        return await self.hass.async_add_executor_job(self.db.summary, edges, self._prepare(filters))

    async def async_get(self, record):
        return await self.hass.async_add_executor_job(self.db.get, record)

    async def async_chain(self, row):
        return await self.hass.async_add_executor_job(self.db.chain, row)
