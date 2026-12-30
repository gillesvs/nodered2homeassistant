"""Follow Home Assistant automations and scripts, and turn each action into an audit record.

Events say that a run starts and what it calls. The traces of Home Assistant add the
conditions, the branches taken, the waits and the errors. A run without a trace
(automation without an id, or stored_traces: 0) keeps its trigger and its actions.
"""

import asyncio
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timedelta
import logging
import re
import uuid

from homeassistant.components.trace.util import async_get_trace, async_list_contexts
from homeassistant.const import EVENT_CALL_SERVICE, EVENT_STATE_CHANGED
from homeassistant.core import callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.event import async_call_later, async_track_time_interval

from .const import DOMAIN, SENSOR_ID, TARGETS

_LOGGER = logging.getLogger(__name__)

EVENT_AUTOMATION = "automation_triggered"
EVENT_SCRIPT = "script_started"
MAX_SESSIONS = 1000
MAX_BUFFER = 200
MAX_DEPTH = 8
MAX_STEPS = 64
NAMESPACE = uuid.UUID("5d0c2f5e-6f0b-4a5e-9a51-0d3f6f2c7b11")

# Actions, at any depth. Everything else in a trace is the detail of a condition.
STEP = re.compile(
    r"(action|sequence)/\d+"
    r"(/(choose/\d+/sequence|default|then|else|repeat/sequence|parallel/\d+/sequence|sequence)/\d+)*"
)
CONDITION = re.compile(r"condition/\d+")
ROOTS = {"trigger": "triggers", "condition": "conditions", "action": "actions"}
KINDS = (
    ("choose", "choose"), ("if", "if"), ("repeat", "repeat"), ("parallel", "parallel"), ("delay", "delay"),
    ("wait_template", "wait"), ("wait_for_trigger", "wait"), ("variables", "variables"), ("stop", "stop"),
    ("event", "event"), ("condition", "condition"), ("sequence", "sequence"),
)
SCHEDULES = ("time", "time_pattern", "sun", "calendar")


def config_at(config, path):
    """Return the part of a configuration a trace path points to, or an empty dict."""
    node = config
    tokens = path.split("/")
    for i, token in enumerate(tokens):
        if token.isdigit():
            items = node if isinstance(node, list) else [node]
            node = items[int(token)] if int(token) < len(items) else None
        elif isinstance(node, dict):
            if token in node:
                node = node[token]
            elif i == 0 and ROOTS.get(token) in node:
                node = node[ROOTS[token]]
            elif token != "sequence":
                return {}
            # Else: a parallel branch written without its "sequence" key.
        if node is None:
            return {}
    return node if isinstance(node, dict) else {}


def clean_error(error):
    """Keep the reason of an error, not the value that caused it: it may be a code."""
    return re.split(r"[.:]? Got ", str(error))[0].strip()[:160] or "Error"


def _text(value):
    """A short scalar, or nothing. Templates are left out: they are long and may hold values."""
    if isinstance(value, list):
        value = ", ".join(str(v) for v in value[:3] if isinstance(v, (str, int, float)))
    if isinstance(value, (str, int, float)) and "{" not in str(value):
        return str(value)[:80]
    return ""


def describe_condition(config):
    kind = _text(config.get("condition"))
    parts = [_text(config.get("entity_id")) or kind]
    for key, sign in (("state", "="), ("above", ">"), ("below", "<"), ("after", "≥"), ("before", "≤")):
        if text := _text(config.get(key)):
            parts.append(f"{sign} {text}")
    return " ".join(filter(None, parts))[:80]


def read_target(*sources):
    """Merge the targets of an action. Never read its other data."""
    target = {}
    for source in sources:
        for key in TARGETS:
            value = source.get(key) if isinstance(source, dict) else None
            ids = [value] if isinstance(value, str) else value if isinstance(value, (list, tuple, set)) else []
            if ids := [i for i in ids if isinstance(i, str) and i]:
                target[key] = [*target.get(key, []), *ids][:100]
    return target


def _state(value):
    """Live traces hold State objects, stored ones hold dicts."""
    state = value.get("state") if isinstance(value, dict) else getattr(value, "state", None)
    return state[:64] if isinstance(state, str) else None


def describe_trigger(trigger):
    """Describe a trigger like the palette does. Webhook ids and payloads are never kept."""
    platform = str(trigger.get("platform") or "")
    entity = trigger.get("entity_id")
    label = str(trigger.get("description") or platform)[:256]
    if platform in SCHEDULES:
        return {"kind": "inject", "label": label}
    if platform == "mqtt":
        return {"kind": "mqtt", "label": str(trigger.get("topic") or "MQTT")[:256]}
    if platform == "webhook":
        return {"kind": "http", "label": "webhook"}
    if isinstance(entity, str) and "." in entity:
        found = {"kind": "ha", "label": entity, "value": _state(trigger.get("to_state")),
                 "previous": _state(trigger.get("from_state"))}
        return {key: value for key, value in found.items() if value is not None}
    if platform == "event" and (event := getattr(trigger.get("event"), "event_type", None)):
        return {"kind": "ha", "label": str(event)[:256]}
    return {"kind": "other", "label": label}


@dataclass
class Session:
    """Everything that runs in one context: an automation or a script, with the scripts it calls."""

    context: str
    parent: str | None
    kind: str
    name: str
    trigger: dict
    started: datetime
    # Entities that started a run, with the run found in the traces.
    roots: dict = field(default_factory=dict)
    # None until the first look at the traces.
    traced: bool | None = None
    done: bool = False
    events: list = field(default_factory=list)
    changes: list = field(default_factory=list)
    # Record id: (time of the call, entities, stage).
    calls: dict = field(default_factory=dict)


class RunTracker:
    def __init__(self, hub):
        self.hub = hub
        self.hass = hub.hass
        self._sessions = OrderedDict()
        self._active = {}
        self._dirty = set()
        self._timer = None
        self._reading = asyncio.Lock()
        self._users = OrderedDict()
        self._unsubscribe = []

    @callback
    def async_start(self):
        listen = self.hass.bus.async_listen
        self._unsubscribe = [
            listen(EVENT_AUTOMATION, self._started),
            listen(EVENT_SCRIPT, self._started),
            listen(EVENT_CALL_SERVICE, self._called),
            listen(EVENT_STATE_CHANGED, self._moved, event_filter=self._is_active),
            # Safety net, should the end of a run go unnoticed.
            async_track_time_interval(self.hass, self._sweep, timedelta(minutes=1)),
        ]

    async def async_stop(self):
        for unsubscribe in self._unsubscribe:
            unsubscribe()
        self._sweep()
        if self._timer:
            self._timer()
            self._timer = None
        await self._read()

    # Events

    @callback
    def owns(self, context):
        return context in self._sessions

    @callback
    def _started(self, event):
        entity, context = event.data.get("entity_id"), event.context
        if not isinstance(entity, str):
            return
        kind = entity.partition(".")[0]
        session = self._sessions.get(context.id)
        if session is None:
            source = event.data.get("source")
            session = self._sessions[context.id] = Session(
                # A script runs in the context of its caller.
                context=context.id, parent=context.parent_id if kind == "automation" else context.id, kind=kind,
                name=str(event.data.get("name") or entity)[:120],
                trigger={"kind": "other", "label": str(source)[:256]} if source else {}, started=event.time_fired,
            )
            if len(self._sessions) > MAX_SESSIONS:
                self._forget(self._sessions.popitem(last=False)[1])
        elif session.kind == "automation":
            return  # A script called by the automation: its trace leads to it.
        user = context.user_id or self._users.get(context.parent_id)
        if user and not session.trigger:
            session.trigger = {"kind": "user", "user": user}
        session.done = False
        session.roots.setdefault(entity, None)
        self._active.setdefault(entity, set()).add(context.id)
        self._schedule(context.id)

    @callback
    def _called(self, event):
        context = event.context
        if event.data["domain"] == "automation" and context.user_id:
            # automation.trigger opens a new context, which no longer names the user.
            self._users[context.id] = context.user_id
            if len(self._users) > MAX_BUFFER:
                self._users.popitem(last=False)
        if (session := self._sessions.get(context.id)) is None:
            return
        if session.traced is not True and len(session.events) < MAX_BUFFER:
            action = f"{event.data['domain']}.{event.data['service']}"
            data = event.data.get("service_data") or {}
            session.events.append((event.time_fired, action, read_target(data), _topic(action, data)))
        self._schedule(context.id)

    @callback
    def _is_active(self, data):
        return data["entity_id"] in self._active

    @callback
    def _moved(self, event):
        for context in self._active[event.data["entity_id"]]:
            self._schedule(context)

    @callback
    def add_change(self, context, change):
        """Keep a state change until the actions made before it are known."""
        session = self._sessions[context]
        if len(session.changes) < MAX_BUFFER:
            session.changes.append(change)
        self._schedule(context)

    @callback
    def _sweep(self, now=None):
        for contexts in self._active.values():
            for context in contexts:
                self._schedule(context)

    @callback
    def _schedule(self, context):
        self._dirty.add(context)
        if self._timer is None:
            self._timer = async_call_later(self.hass, 1, self._read_soon)

    async def _read_soon(self, now):
        self._timer = None
        await self._read()

    @callback
    def _forget(self, session):
        for entity in session.roots:
            if contexts := self._active.get(entity):
                contexts.discard(session.context)
                if not contexts:
                    del self._active[entity]

    # Traces

    async def _read(self):
        async with self._reading:
            dirty, self._dirty = self._dirty, set()
            for context in dirty:
                if (session := self._sessions.get(context)) is None:
                    continue
                try:
                    await self._refresh(session)
                except Exception:
                    # Traces are not a public API. The audit must never disturb Home Assistant.
                    _LOGGER.exception("Cannot read the run of %s", session.name)
                    session.done = True
                if session.done:
                    self._forget(session)

    async def _refresh(self, session):
        changes, session.changes = session.changes, []
        if session.trigger.get("user"):
            user = await self.hass.auth.async_get_user(session.trigger.pop("user"))
            session.trigger["label"] = (user.name if user else None) or "Home Assistant"
        if not session.done:
            frames = await self._frames(session) if session.traced is not False else []
            if session.traced is None:
                session.traced = bool(frames)
            if frames:
                session.events = []
                if self._is_ours(session):
                    # Our own sensor changes after each record. Following it would loop.
                    self._forget(self._sessions.pop(session.context))
                    return
                for frame in frames:
                    self._emit_frame(session, frame, [], 0)
                self._emit_failure(session, frames)
                session.done = all(_stopped(frame) for frame in frames)
            else:
                # Evicted from the traces, or never traced: rely on events from now on.
                session.traced = False
                session.done = True
        if session.traced is False:
            events, session.events = session.events, []
            for at, action, target, topic in events:
                path = [self._origin(session, next(iter(session.roots))), self._step(session, None, at, action, target)]
                self._emit(session, path, at, "returned", action, target, topic, key=f"{at.timestamp()}{action}")
        for change in changes:
            self._attribute(session, change)

    def _is_ours(self, session):
        ours = er.async_get(self.hass).async_get_entity_id("sensor", DOMAIN, SENSOR_ID)
        return ours is not None and session.trigger.get("label") == ours

    def _key(self, entity):
        """The key of an entity in the traces: its unique id."""
        entry = er.async_get(self.hass).async_get(entity)
        return f"{entity.partition('.')[0]}.{entry.unique_id}" if entry else None

    async def _frames(self, session):
        """Load the runs of a session, each one with the scripts it called."""
        frames = []
        for entity, run in session.roots.items():
            if (key := self._key(entity)) is None:
                continue
            if run is None:
                found = (await async_list_contexts(self.hass, key)).get(session.context)
                run = session.roots[entity] = found and found["run_id"]
            if run and (frame := await self._frame(entity, key, run, 0)):
                frames.append(frame)
        # A script started by another one of the same session is not a start of its own.
        nested = {run for frame in frames for run in _nested(frame)}
        frames = [frame for frame in frames if frame["run"] not in nested]
        if frames and session.kind == "automation":
            for path, elements in frames[0]["trace"].items():
                if path.startswith("trigger"):
                    trigger = (elements[0].get("changed_variables") or {}).get("trigger")
                    if isinstance(trigger, dict) and trigger.get("platform"):
                        session.trigger = describe_trigger(trigger)
        return frames

    async def _frame(self, entity, key, run, depth):
        try:
            data = await async_get_trace(self.hass, key, run)
        except KeyError:
            return None
        name = (state := self.hass.states.get(entity)) and state.name
        frame = {"run": run, "entity": entity, "name": (name or entity)[:120], "data": data,
                 "trace": data.get("trace") or {}, "config": data.get("config") or {}, "children": {}}
        for elements in frame["trace"].values():
            for element in elements:
                child = element.get("child_id")
                # An automation started by an action has its own context, thus its own session.
                if not child or child["domain"] != "script" or depth >= MAX_DEPTH:
                    continue
                child_key = f"script.{child['item_id']}"
                child_entity = er.async_get(self.hass).async_get_entity_id("script", "script", child["item_id"])
                if found := await self._frame(child_entity or child_key, child_key, child["run_id"], depth + 1):
                    frame["children"][child["run_id"]] = found
        return frame

    # Records

    def _origin(self, session, entity):
        state = self.hass.states.get(entity)
        name = (state.name if state else session.name)[:120]
        return {"id": entity, "flow": entity, "flowName": name, "type": f"hass:{session.kind}", "name": name, "at": 0}

    def _step(self, session, frame, at, action="", target=None, element=None):
        """Describe one step. Its name falls back to its type, like the nodes of Node-RED."""
        config = config_at(frame["config"], element["path"]) if frame else {}
        kind = "action" if action else next((kind for key, kind in KINDS if key in config), "action")
        result = (element or {}).get("result") or {}
        rule = ", ".join(i for ids in (target or {}).values() for i in ids[:3])[:80]
        if kind == "condition":
            rule = describe_condition(config)
        elif kind == "choose" and (choice := result.get("choice")) is not None:
            branch = config_at(config, f"choose/{choice}") if isinstance(choice, int) else {}
            rule = _text(branch.get("alias")) or (str(choice + 1) if isinstance(choice, int) else "default")
            if conditions := branch.get("conditions"):
                conditions = conditions if isinstance(conditions, list) else [conditions]
                texts = [describe_condition(c) for c in conditions if isinstance(c, dict)]
                rule = rule if branch.get("alias") else (", ".join(filter(None, texts))[:80] or rule)
        elif kind == "if":
            rule = str(result.get("choice") or "")
        elif kind == "event":
            rule = _text(config.get("event"))
        entity = frame["entity"] if frame else next(iter(session.roots))
        step = {
            "id": f"{entity}#{element['path'] if element else action}", "flow": entity,
            "flowName": frame["name"] if frame else session.name, "type": f"hass:{kind}",
            "name": _text(config.get("alias")) or action or f"hass:{kind}",
            "at": max(0, round((at - session.started).total_seconds() * 1000)),
        }
        return {**step, "rule": rule} if rule else step

    def _describe(self, frame, element):
        """Return (action, target, output type, topic) when a step acts on the outside, else None."""
        result = element.get("result") or {}
        config = config_at(frame["config"], element["path"])
        if result.get("enabled") is False:
            return None
        if isinstance(params := result.get("params"), dict):
            action = f"{params.get('domain')}.{params.get('service')}"
            data = params.get("service_data") or {}
            return action, read_target(params.get("target"), data), _topic(action, data)
        if scene := result.get("scene"):
            return "scene.turn_on", read_target({"entity_id": scene}), None
        if event := result.get("event"):
            return "", {}, ("event", str(event)[:256])
        if "device_id" in config and "type" in config and not {"condition", "trigger", "platform"} & config.keys():
            entity = er.async_resolve_entity_id(er.async_get(self.hass), str(config.get("entity_id") or ""))
            target = {"entity_id": entity} if entity else {"device_id": config["device_id"]}
            return f"{config.get('domain')}.{config['type']}", read_target(target), None
        return None

    def _emit_frame(self, session, frame, before, depth):
        """Emit one record for each action of a run. Return how many were found."""
        steps = sorted(
            (e for path, elements in frame["trace"].items() if STEP.fullmatch(path) or CONDITION.fullmatch(path)
             for e in elements),
            key=lambda e: e["timestamp"],
        )
        before = before or [self._origin(session, frame["entity"])]
        count = 0
        for i, element in enumerate(steps):
            if CONDITION.fullmatch(element["path"]) or not (found := self._describe(frame, element)):
                continue
            action, target, topic = found
            at = element["timestamp"]
            path = [*before, *self._route(session, frame, steps[: i + 1])]
            path[-1] = self._step(session, frame, at, action, target, element)
            child = frame["children"].get((element.get("child_id") or {}).get("run_id"))
            if child:
                inner = self._emit_frame(session, child, path, depth + 1)
                count += inner
                if inner or not _stopped(child):
                    continue
            count += 1
            error = element.get("error")
            stage = "error" if error else "returned" if i + 1 < len(steps) or _stopped(frame) else "requested"
            self._emit(session, path, at, stage, action, target, topic, error, f"{frame['run']}{element['path']}{at.timestamp()}")
        return count

    def _route(self, session, frame, steps):
        """Steps that led to the last one: neither parallel branches, nor the inside of finished blocks."""
        last = steps[-1]["path"]
        latest = OrderedDict()
        for element in steps:
            path = element["path"]
            if CONDITION.fullmatch(path) or f"{last}/".startswith(path.rpartition("/")[0] + "/"):
                latest.pop(path, None)
                latest[path] = element
        route = []
        for element in latest.values():
            found = None if CONDITION.fullmatch(element["path"]) else self._describe(frame, element)
            route.append(self._step(session, frame, element["timestamp"], *(found[:2] if found else ("", None)), element))
        return route

    def _emit_failure(self, session, frames):
        """A run can fail outside an action, for instance on a template."""
        if any(stage == "error" for _, _, stage in session.calls.values()):
            return
        for frame in frames:
            if not (error := frame["data"].get("error")):
                continue
            steps = sorted((e for p, es in frame["trace"].items() if STEP.fullmatch(p) for e in es),
                           key=lambda e: e["timestamp"])
            at = steps[-1]["timestamp"] if steps else session.started
            path = [self._origin(session, frame["entity"]), *(self._route(session, frame, steps) if steps else [])]
            self._emit(session, path, at, "error", "", {}, None, error, f"{frame['run']}error")

    def _emit(self, session, path, at, stage, action, target, topic, error=None, key=""):
        record = str(uuid.uuid5(NAMESPACE, f"{session.context}{key}"))
        if (known := session.calls.get(record)) and known[2] == stage:
            return
        omitted = max(0, len(path) - MAX_STEPS)
        entity = path[0]["id"]
        entry = er.async_get(self.hass).async_get(entity)
        row = {
            "record": record, "id": session.context, "started": session.started.isoformat(),
            "called": at.isoformat(), "observed": at.isoformat(), "stage": stage, "engine": session.kind,
            "action": action, "target": target, "entity": ", ".join(i for ids in target.values() for i in ids),
            "topic": session.trigger["label"] if session.trigger.get("kind") == "mqtt" else "",
            "trigger": session.trigger or {"kind": "other", "label": path[0]["name"]},
            "path": [path[0], *path[1 + omitted:]], "omitted": omitted,
            # Several actions share the context of the run. Effects are sorted action by action.
            "context": record, "run": session.context, "parent": session.parent,
        }
        if topic:
            row["outputType"], row["outputTopic"] = topic
        if error:
            row["error"] = clean_error(error)
        if entry:
            row["item"] = {"domain": session.kind, "id": entry.unique_id}
        entities = self.hub.async_add(at.timestamp(), row, update=known is not None)
        session.calls[record] = (at.timestamp(), frozenset(entities), stage)

    def _attribute(self, session, change):
        """Give a change to the latest action that targeted the entity, else to the latest action."""
        entity, at, old, new = change
        before = [(called, record, entity in entities) for record, (called, entities, stage) in session.calls.items()
                  if called <= at + 0.05 and stage != "error"]
        if before:
            _, record, _ = max(before, key=lambda call: (call[2], call[0]))
            self.hub.async_add_effect((record, entity, at, old, new))


def _topic(action, data):
    if action == "mqtt.publish" and isinstance(topic := data.get("topic"), str):
        return "mqtt out", topic[:256]
    return None


def _stopped(frame):
    return frame["data"].get("state") != "running" and all(_stopped(child) for child in frame["children"].values())


def _nested(frame):
    for run, child in frame["children"].items():
        yield run
        yield from _nested(child)
