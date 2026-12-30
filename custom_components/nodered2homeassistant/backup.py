"""Pause the audit database while Home Assistant makes a backup."""

from .hub import async_get_hub


async def async_pre_backup(hass):
    if hub := async_get_hub(hass):
        await hub.async_pause()


async def async_post_backup(hass):
    if hub := async_get_hub(hass):
        hub.async_resume()
