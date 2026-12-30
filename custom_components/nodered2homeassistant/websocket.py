"""WebSocket commands used by the dashboard card."""

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from .const import DOMAIN
from .hub import STAGES


def _hub(hass):
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    return entries[0].runtime_data if entries else None


def _compact(row):
    """Lists only need the ends of the route. The card asks for the full route on demand."""
    keep = ("record", "id", "started", "called", "observed", "stage", "action", "entity", "entities",
            "effects", "trigger", "topic", "outputType", "outputTopic", "outputValue", "error")
    path = row["path"]
    return {
        **{k: row[k] for k in keep if row.get(k) not in (None, "", [])},
        "first": path[0], "last": path[-1], "steps": len(path) + (row.get("omitted") or 0),
    }


@callback
def async_register(hass):
    for command in (ws_records, ws_record, ws_subscribe):
        websocket_api.async_register_command(hass, command)


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/records",
    vol.Required("start"): str,
    vol.Optional("end"): str,
    vol.Optional("entity"): str,
    vol.Optional("topics", default=list): vol.All([str], vol.Length(max=50)),
    vol.Optional("stages", default=list): [vol.In(STAGES)],
    vol.Optional("limit", default=500): vol.All(int, vol.Range(min=1, max=2000)),
})
@websocket_api.async_response
async def ws_records(hass, connection, msg):
    start = dt_util.parse_datetime(msg["start"])
    end = dt_util.parse_datetime(msg["end"]) if "end" in msg else dt_util.utcnow()
    if start is None or end is None:
        connection.send_error(msg["id"], websocket_api.ERR_INVALID_FORMAT, "Invalid date")
        return
    if (hub := _hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    rows, truncated = await hub.async_search(
        dt_util.as_utc(start).timestamp(), dt_util.as_utc(end).timestamp(),
        msg.get("entity"), msg["topics"], msg["stages"], msg["limit"],
    )
    connection.send_result(msg["id"], {"records": [_compact(row) for row in rows], "truncated": truncated})


@websocket_api.websocket_command({
    vol.Required("type"): f"{DOMAIN}/record", vol.Required("record"): str,
})
@websocket_api.async_response
async def ws_record(hass, connection, msg):
    hub = _hub(hass)
    row = await hub.async_get(msg["record"]) if hub else None
    if row is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Record not found")
        return
    connection.send_result(msg["id"], row)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@callback
def ws_subscribe(hass, connection, msg):
    """Tell the card that new results are stored. It then reloads its own selection."""
    if (hub := _hub(hass)) is None:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_FOUND, "Integration not loaded")
        return
    connection.subscriptions[msg["id"]] = hub.async_listen(
        lambda: connection.send_message(websocket_api.event_message(msg["id"], {"count": hub.last_day}))
    )
    connection.send_result(msg["id"])
