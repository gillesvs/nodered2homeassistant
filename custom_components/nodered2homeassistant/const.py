"""Constants for nodered2homeassistant."""

DOMAIN = "nodered2homeassistant"
NAME = "nodered2homeassistant"
TOPIC = "nodered_audit/v1/records"
DATABASE = "nodered2homeassistant.db"
CARD_URL = f"/{DOMAIN}/nodered-flow-card.js"

CONF_RETENTION = "retention_days"
DEFAULT_RETENTION = 7
CONF_HOME_ASSISTANT = "home_assistant"

SENSOR_ID = "nodered_audit_recent"
COLLECTOR_ID = "nodered_audit_collector"
# Fired for each error or missing reply.
EVENT_PROBLEM = f"{DOMAIN}_problem"
TARGETS = ("entity_id", "area_id", "device_id", "floor_id", "label_id")

# Safety net for the disk, whatever the retention.
MAX_RECORDS = 200_000
