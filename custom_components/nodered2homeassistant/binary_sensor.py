"""Whether the Node-RED collector still reports. Every user can read a state: never add details here."""

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.const import STATE_OFF, STATE_ON, EntityCategory
from homeassistant.core import callback
from homeassistant.helpers.restore_state import RestoreEntity

from .const import COLLECTOR_ID


async def async_setup_entry(hass, entry, async_add_entities):
    if entry.runtime_data.use_mqtt:
        async_add_entities([CollectorSensor(entry.runtime_data)])


class CollectorSensor(BinarySensorEntity, RestoreEntity):
    _attr_name = "Node-RED Audit Collector"
    _attr_unique_id = COLLECTOR_ID
    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_should_poll = False

    def __init__(self, hub):
        self._hub = hub

    async def async_added_to_hass(self):
        # Once seen, a collector is expected after a restart too. Palettes up to 0.12 never report.
        last = await self.async_get_last_state()
        if last and last.state in (STATE_ON, STATE_OFF):
            self._hub.collector_expected = True
        self.async_on_remove(self._hub.async_listen(self._updated))

    @callback
    def _updated(self):
        self.async_write_ha_state()

    @property
    def is_on(self):
        return self._hub.collector_alive
