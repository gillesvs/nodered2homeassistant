import json

from homeassistant.components import mqtt
from homeassistant.components.sensor import SensorEntity
from homeassistant.core import callback
from homeassistant.helpers.storage import Store


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([AuditSensor()])


class AuditSensor(SensorEntity):
    _attr_name = "Node-RED Audit"
    _attr_unique_id = "nodered_audit_recent"
    _attr_should_poll = False
    _unrecorded_attributes = frozenset({"records"})

    async def async_added_to_hass(self):
        self.store = Store(self.hass, 1, "nodered_audit.records")
        self.records = await self.store.async_load() or []
        self.async_on_remove(await mqtt.async_subscribe(
            self.hass, "nodered_audit/v1/records", self.receive, qos=1
        ))

    @property
    def native_value(self):
        return len(self.records)

    @property
    def extra_state_attributes(self):
        return {"records": self.records}

    @callback
    def receive(self, message):
        if len(message.payload) > 65536:
            return
        try:
            row = json.loads(message.payload)
        except (ValueError, RecursionError):
            return
        fields = ("record", "id", "started", "observed", "action", "entity", "stage", "topic")
        if not isinstance(row, dict) or not all(isinstance(row.get(k), str) for k in fields):
            return
        path = row.get("path")
        if not isinstance(path, list) or not 1 <= len(path) <= 64:
            return
        if not all(isinstance(step, dict) and all(isinstance(step.get(k), str)
                   for k in ("name", "id", "flow", "type")) for step in path):
            return
        if any(previous["record"] == row["record"] for previous in self.records):
            return
        self.records = [row, *self.records[:99]]
        self.store.async_delay_save(lambda: self.records, 1)
        self.async_write_ha_state()
