from homeassistant import config_entries


class AuditFlow(config_entries.ConfigFlow, domain="nodered2homeassistant"):
    VERSION = 1

    async def async_step_user(self, user_input=None):
        await self.async_set_unique_id("nodered_audit")
        self._abort_if_unique_id_configured()
        if user_input is not None:
            return self.async_create_entry(title="Node-RED Flow Audit", data={})
        return self.async_show_form(step_id="user")
