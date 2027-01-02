"""Find which entity an MQTT command topic belongs to, from the discovery messages kept by Home Assistant."""

import logging

from homeassistant.core import callback
from homeassistant.helpers import entity_registry as er

_LOGGER = logging.getLogger(__name__)

# One device often shares a topic between its light and its settings: a command is about the light.
MAIN = {"light", "switch", "cover", "lock", "alarm_control_panel", "climate", "water_heater", "fan", "valve",
        "media_player", "vacuum", "siren", "humidifier", "lawn_mower"}
MAX_ENTITIES = 10


@callback
def async_command_topics(hass):
    """Return the entities of each command topic. Empty when MQTT is not used."""
    found = {}
    try:
        known = dict(getattr(hass.data.get("mqtt"), "debug_info_entities", None) or {})
        registry = er.async_get(hass)
        for entity, info in known.items():
            payload = (info.get("discovery_data") or {}).get("discovery_payload")
            if not isinstance(payload, dict):
                continue
            entry = registry.async_get(entity)
            if entry and entry.entity_category:
                continue
            for key, topic in payload.items():
                if (key.endswith("command_topic") or key == "set_position_topic") and isinstance(topic, str) and topic:
                    found.setdefault(topic, set()).add(entity)
    except Exception:
        # Not a public API. Without it, the option "topics" of the cards still works.
        _LOGGER.debug("Cannot read the MQTT discovery data", exc_info=True)
    return {
        topic: sorted([e for e in entities if e.partition(".")[0] in MAIN] or entities)[:MAX_ENTITIES]
        for topic, entities in found.items()
    }
