"""WebSocket commands used by the dashboard cards.

Records hold trace data. Like the trace commands of Home Assistant, they are for administrators only.
"""

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .database import RESULTS, classify, took
from .hub import STAGES, async_get_hub


def _compact(row):
    """Lists only need the ends of the route. The card asks for the full route on demand."""
    keep = ("record", "id", "started", "called", "observed", "stage", "action", "entity", "entities",
            "effects", "trigger", "topic", "engine", "outputType", "outputTopic", "outputValue", "error")
    path = row["path"]
    return {
        **{k: row[k] for k in keep if row.get(k) not in (None, "", [])},
        "first": path[0], "last": path[-1], "steps": len(path) + (row.get("omitted") or 0),
        "sequence": classify(row)[3], "took": took(row),
    }


@callback
def async_register(hass):
    for command in (ws_records, ws_entities, ws_summary, ws_rooms, ws_proofs, ws_record, ws_subscribe):
        websocket_api.async_register_command(hass, command)


FILTERS = {
    vol.Optional("entity"): str,
    vol.Optional("domain"): vol.Match(r"^[a-z0-9_]+$"),
    vol.Optional("areas"): vol.All([str], vol.Length(min=1, max=500)),
    # MQTT topic: entity. Gives a room to the commands sent directly over MQTT.
    vol.Optional("links"): vol.All({str: str}, vol.Length(max=1000)),
    vol.Optional("topics"): vol.All([str], vol.Length(max=50)),
    vol.Optional("stages"): [vol.In(STAGES)],
    vol.Optional("category"): str,
    vol.Optional("kind"): str,
    vol.Optional("flow"): str,
    vol.Optional("engine"): vol.In(("nodered", "automation", "script", "mixed")),
    vol.Optional("sequence"): str,
    vol.Optional("result"): vol.In(list(RESULTS)),
    # Hours of the day, already turned into periods by the card, which knows the time zone.
    vol.Optional("windows"): vol.All([vol.All([vol.Coerce(float)], vol.Length(min=2, max=2))], vol.Length(min=1, max=400)),
    vol.Optional("person"): str,
    # How many times, within how many seconds.
    vol.Optional("repeat"): vol.All([vol.All(int, vol.Range(min=2, max=86400))], vol.Length(min=2, max=2)),
    vol.Optional("slower"): vol.All(vol.Coerce(float), vol.Range(min=0)),
    vol.Optional("search"): vol.All(str, vol.Length(max=100)),
    vol.Optional("search_entities"): vol.All([str], vol.Length(max=100)),
}
FILTER_NAMES = [str(key) for key in FILTERS]


def _filters(msg):
    return {name: msg[name] for name in FILTER_NAMES if name in msg}


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/records",
    vol.Required("start"): str,
    vol.Optional("end"): str,
    vol.Optional("limit", default=500): vol.All(int, vol.Range(min=1, max=2000)),
    **FILTERS,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_records(hass, connection, msg):
    start = dt_util.parse_datetime(msg["start"])
    end = dt_util.parse_datetime(msg["end"]) if "end" in msg else dt_util.utcnow()
    if start is None or end is None:
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, "Invalid date")
        return
    if (hub := async_get_hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    rows, truncated = await hub.async_search(
        dt_util.as_utc(start).timestamp(), dt_util.as_utc(end).timestamp(), _filters(msg), msg["limit"]
    )
    connection.send_result(msg["id"], {
        "records": [_compact(row) for row in rows], "truncated": truncated, "collector": hub.collector_status(),
    })


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/entities", vol.Required("start"): str,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_entities(hass, connection, msg):
    """List what can be explained in this period, for the filters of the card."""
    if (start := dt_util.parse_datetime(msg["start"])) is None:
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, "Invalid date")
        return
    if (hub := async_get_hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    connection.send_result(
        msg["id"], await hub.async_entities(dt_util.as_utc(start).timestamp(), dt_util.utcnow().timestamp())
    )


# Timestamps chosen by the card, which knows the time zone and the width of the chart.
EDGES = vol.All([vol.Coerce(float)], vol.Length(min=2, max=1200))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/summary", vol.Required("edges"): EDGES, **FILTERS,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_summary(hass, connection, msg):
    await _count(hass, connection, msg, "async_summary")


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/rooms", vol.Required("edges"): EDGES, **FILTERS,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_rooms(hass, connection, msg):
    await _count(hass, connection, msg, "async_rooms")


async def _count(hass, connection, msg, method):
    if msg["edges"] != sorted(msg["edges"]):
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, "Edges must be sorted")
        return
    if (hub := async_get_hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    connection.send_result(msg["id"], await getattr(hub, method)(msg["edges"], _filters(msg)))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/proofs",
    vol.Required("start"): vol.Coerce(float),
    vol.Required("end"): vol.Coerce(float),
    vol.Required("entities"): vol.All([str], vol.Length(max=5000)),
    vol.Optional("links", default={}): vol.All({str: str}, vol.Length(max=1000)),
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_proofs(hass, connection, msg):
    """Help the card find the changes that no recorded action explains."""
    if (hub := async_get_hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    connection.send_result(msg["id"], await hub.async_proofs(msg["start"], msg["end"], msg["entities"], msg["links"]))


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/record", vol.Required("record"): str,
})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_record(hass, connection, msg):
    hub = async_get_hub(hass)
    row = await hub.async_get(msg["record"]) if hub else None
    if row is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Record not found")
        return
    causes, consequences = await hub.async_chain(row)
    connection.send_result(msg["id"], {**row, "causes": causes, "consequences": [_compact(r) for r in consequences]})


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@websocket_api.require_admin
@callback
def ws_subscribe(hass, connection, msg):
    """Tell the card that new results are stored. It then reloads its own selection."""
    if (hub := async_get_hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    connection.subscriptions[msg["id"]] = hub.async_listen(
        lambda: connection.send_message(websocket_api.event_message(msg["id"], {"count": hub.last_day}))
    )
    connection.send_result(msg["id"])
