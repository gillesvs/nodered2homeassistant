"""Diagnostics file: counts and versions only, never the content of a record."""

from homeassistant.loader import async_get_integration

from .const import DOMAIN


async def async_get_config_entry_diagnostics(hass, entry):
    integration = await async_get_integration(hass, DOMAIN)
    return {
        "version": str(integration.version),
        "options": dict(entry.options),
        **await entry.runtime_data.async_diagnostics(),
    }
