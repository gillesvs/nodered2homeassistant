"""Number of results over the last 24 hours. Every user can read a state: never add details here."""

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.core import callback

from .const import SENSOR_ID


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([AuditSensor(entry.runtime_data)])


class AuditSensor(SensorEntity):
    _attr_name = "Node-RED Audit"
    _attr_unique_id = SENSOR_ID
    _attr_icon = "mdi:sitemap-outline"
    _attr_should_poll = False
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, hub):
        self._hub = hub

    async def async_added_to_hass(self):
        self.async_on_remove(self._hub.async_listen(self._updated))

    @callback
    def _updated(self):
        self.async_write_ha_state()

    @property
    def native_value(self):
        return self._hub.last_day
