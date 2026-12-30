"""Configuration and options."""

import voluptuous as vol

from homeassistant import config_entries
from homeassistant.core import callback

from .const import CONF_HOME_ASSISTANT, CONF_RETENTION, DEFAULT_RETENTION, DOMAIN, NAME


class AuditFlow(config_entries.ConfigFlow, domain=DOMAIN):
    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(entry):
        return AuditOptions()

    async def async_step_user(self, user_input=None):
        await self.async_set_unique_id("nodered_audit")
        self._abort_if_unique_id_configured()
        if user_input is not None:
            return self.async_create_entry(title=NAME, data={})
        return self.async_show_form(step_id="user")


class AuditOptions(config_entries.OptionsFlow):
    async def async_step_init(self, user_input=None):
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        options = self.config_entry.options
        return self.async_show_form(step_id="init", data_schema=vol.Schema({
            vol.Required(CONF_RETENTION, default=options.get(CONF_RETENTION, DEFAULT_RETENTION)): vol.All(
                vol.Coerce(int), vol.Range(min=1, max=90)
            ),
            vol.Required(CONF_HOME_ASSISTANT, default=options.get(CONF_HOME_ASSISTANT, True)): bool,
        }))
