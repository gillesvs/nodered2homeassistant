"""nodered2homeassistant."""

from pathlib import Path

from homeassistant.components.frontend import add_extra_js_url
from homeassistant.components.http import StaticPathConfig
from homeassistant.const import Platform
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv
from homeassistant.loader import async_get_integration

from . import hub as hub_module, websocket
from .const import CARD_URL, DOMAIN, NAME
from .database import delete
from .hub import AuditHub

PLATFORMS = [Platform.BINARY_SENSOR, Platform.SENSOR]
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass, config):
    """Serve the card and its commands once, whatever happens to the entry."""
    websocket.async_register(hass)
    card = Path(__file__).parent / "frontend" / "nodered-flow-card.js"
    await hass.http.async_register_static_paths([StaticPathConfig(CARD_URL, str(card), True)])
    integration = await async_get_integration(hass, DOMAIN)
    add_extra_js_url(hass, f"{CARD_URL}?v={integration.version}")
    return True


async def async_setup_entry(hass, entry):
    if entry.title == "Node-RED Flow Audit":
        # Name given by versions up to 0.5. A title chosen by the user is kept.
        hass.config_entries.async_update_entry(entry, title=NAME)
    # Only Node-RED needs MQTT. Automations and scripts are followed without it.
    use_mqtt = bool(hass.config_entries.async_entries("mqtt", include_ignore=False, include_disabled=False))
    if use_mqtt:
        from homeassistant.components import mqtt  # noqa: PLC0415

        if not await mqtt.async_wait_for_mqtt_client(hass):
            raise ConfigEntryNotReady("MQTT is not available")
    hub = AuditHub(hass, entry)
    await hub.async_start(use_mqtt)
    entry.runtime_data = hub
    entry.async_on_unload(entry.add_update_listener(_reload))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def _reload(hass, entry):
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass, entry):
    if unloaded := await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        await entry.runtime_data.async_stop()
    return unloaded


async def async_remove_entry(hass, entry):
    """Leave nothing behind when the user deletes the integration."""
    await hass.async_add_executor_job(delete, hass.config.path(hub_module.DATABASE))
