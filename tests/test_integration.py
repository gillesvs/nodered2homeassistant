from datetime import timedelta
import json
from pathlib import Path
import shutil
import sqlite3
import uuid

import pytest
from homeassistant.core import Context
from homeassistant.helpers import area_registry as ar, entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_mqtt_message,
    async_fire_time_changed,
)

from custom_components.nodered2homeassistant import backup, hub as hub_module

DOMAIN = "nodered2homeassistant"
TOPIC = "nodered_audit/v1/records"


@pytest.fixture
async def entry(hass, mqtt_mock):
    assert await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, unique_id="nodered_audit")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    yield entry
    if hass.config_entries.async_get_entry(entry.entry_id):
        await hass.config_entries.async_unload(entry.entry_id)


def row(**extra):
    step = {"id": "n1", "flow": "f", "type": "mqtt in", "name": "Couloir"}
    now = dt_util.utcnow().isoformat()
    return {
        "record": str(uuid.uuid4()), "id": "trace", "started": now, "observed": now, "called": now,
        "action": "light.turn_on", "entity": "light.salon", "stage": "returned", "topic": "z2m/couloir",
        "path": [step, {**step, "id": "n2", "type": "api-call-service"}], **extra,
    }


async def send(hass, *rows):
    for item in rows:
        async_fire_mqtt_message(hass, TOPIC, item if isinstance(item, str) else json.dumps(item))
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=3))
    await hass.async_block_till_done(wait_background_tasks=True)


async def query(client, **extra):
    start = (dt_util.utcnow() - timedelta(days=30)).isoformat()
    await client.send_json_auto_id({"type": f"{DOMAIN}/records", "start": start, **extra})
    answer = await client.receive_json()
    assert answer["success"], answer
    return answer["result"]


async def test_keeps_more_than_100_records_and_survives_a_reload(hass, entry, hass_ws_client):
    await send(hass, *(row() for _ in range(250)))
    client = await hass_ws_client(hass)
    assert len((await query(client))["records"]) == 250
    state = hass.states.get("sensor.node_red_audit")
    assert state.state == "250"
    assert len(state.attributes["records"]) == 20
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert len((await query(client))["records"]) == 250
    limited = await query(client, limit=10)
    assert len(limited["records"]) == 10 and limited["truncated"]


async def test_context_proves_the_change_before_and_after_the_record(hass, entry, hass_ws_client):
    hass.states.async_set("light.salon", "off")
    context = Context(user_id="node-red")
    hass.states.async_set("light.salon", "on", context=context)
    # Same user, but another call: never mixed up.
    hass.states.async_set("light.cuisine", "on", context=Context(user_id="node-red"))
    await send(hass, row(context=context.id, entity="", target={}, action="script.turn_on"))
    hass.states.async_set("switch.pompe", "on", context=context)
    await send(hass)
    client = await hass_ws_client(hass)
    (found,) = (await query(client, entity="light.salon"))["records"]
    assert [(e["entity"], e["old"], e["new"]) for e in found["effects"]] == [
        ("light.salon", "off", "on"), ("switch.pompe", None, "on"),
    ]
    assert not (await query(client, entity="light.cuisine"))["records"]


async def test_area_target_and_topic_filters(hass, entry, hass_ws_client):
    area = ar.async_get(hass).async_create("Salon")
    registry = er.async_get(hass)
    for domain in ("light", "switch"):
        created = registry.async_get_or_create(domain, "test", "1", suggested_object_id="plafond")
        registry.async_update_entity(created.entity_id, area_id=area.id)
    await send(
        hass,
        row(entity=area.id, target={"area_id": area.id}),
        row(action="", entity="", outputType="mqtt out", outputTopic="z2m/salon/set"),
        row(action="", entity="", outputType="mqtt out", outputTopic="z2m/autre/set", stage="error"),
    )
    client = await hass_ws_client(hass)
    (found,) = (await query(client, entity="light.plafond"))["records"]
    assert found["entities"] == ["light.plafond"]
    assert len((await query(client, entity="light.plafond", topics=["z2m/salon/set"]))["records"]) == 2
    assert len((await query(client, stages=["error", "timeout"]))["records"]) == 1


@pytest.mark.parametrize("order", [("timeout", "returned"), ("returned", "timeout")])
async def test_late_completion_replaces_timeout(hass, entry, hass_ws_client, order):
    for stage in order:
        await send(hass, row(attempt="a", stage=stage))
    client = await hass_ws_client(hass)
    assert [r["stage"] for r in (await query(client))["records"]] == ["returned"]


async def test_rejects_invalid_records(hass, entry, hass_ws_client):
    await send(hass, "{", "[]", row(path=[]), row(observed="hier"), row(stage="<b>"),
               row(context=12), row(observed="2026-01-01T00:00:00"))
    client = await hass_ws_client(hass)
    assert not (await query(client))["records"]


async def test_detail_and_retention(hass, entry, hass_ws_client):
    old = row(observed=(dt_util.utcnow() - timedelta(days=8)).isoformat())
    recent = row()
    await send(hass, old, recent)
    client = await hass_ws_client(hass)
    assert len((await query(client))["records"]) == 2
    assert await hass.config_entries.async_reload(entry.entry_id)
    assert [r["record"] for r in (await query(client))["records"]] == [recent["record"]]
    await client.send_json_auto_id({"type": f"{DOMAIN}/record", "record": recent["record"]})
    assert (await client.receive_json())["result"]["path"] == recent["path"]
    await client.send_json_auto_id({"type": f"{DOMAIN}/record", "record": "absent"})
    assert (await client.receive_json())["error"]["code"] == "not_found"


async def test_imports_records_of_previous_versions(hass, mqtt_mock, hass_storage, hass_ws_client):
    assert await async_setup_component(hass, "http", {})
    hass_storage["nodered_audit.records"] = {
        "version": 1, "minor_version": 1, "key": "nodered_audit.records", "data": [row(), row()],
    }
    entry = MockConfigEntry(domain=DOMAIN, unique_id="nodered_audit")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client(hass)
    assert len((await query(client))["records"]) == 2
    assert "nodered_audit.records" not in hass_storage
    await hass.config_entries.async_unload(entry.entry_id)


async def test_options_flow(hass, entry):
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(flow["flow_id"], {"retention_days": 30})
    await hass.async_block_till_done()
    assert entry.runtime_data.retention == timedelta(days=30)


async def test_card_is_served(hass, entry, hass_client):
    client = await hass_client()
    answer = await client.get(f"/{DOMAIN}/nodered-flow-card.js")
    assert answer.status == 200
    assert "nodered-flow-card" in await answer.text()


def rows_in(path):
    with sqlite3.connect(path) as db:
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        return db.execute("SELECT COUNT(*) FROM records").fetchone()[0]


async def test_backup_gets_a_complete_file_and_loses_nothing(hass, entry, hass_ws_client, tmp_path):
    source, copy = Path(hub_module.DATABASE), tmp_path / "copy.db"
    await send(hass, row())
    async_fire_mqtt_message(hass, TOPIC, json.dumps(row()))  # Not written yet.
    await backup.async_pre_backup(hass)
    # The main file alone is enough, without the -wal file.
    shutil.copy(source, copy)
    assert rows_in(copy) == 2
    before = source.read_bytes()
    await send(hass, row(), row())
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(hours=2))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert source.read_bytes() == before
    assert not Path(f"{source}-wal").stat().st_size
    await backup.async_post_backup(hass)
    await send(hass)
    client = await hass_ws_client(hass)
    assert len((await query(client))["records"]) == 4


async def test_database_error_does_not_block_a_backup(hass, entry, monkeypatch, caplog):
    def fail():
        raise sqlite3.OperationalError("disk I/O error")

    monkeypatch.setattr(entry.runtime_data.db, "checkpoint", fail)
    await backup.async_pre_backup(hass)
    await backup.async_post_backup(hass)
    assert "may be incomplete" in caplog.text


async def test_backup_without_loaded_entry(hass, entry):
    assert await hass.config_entries.async_unload(entry.entry_id)
    await backup.async_pre_backup(hass)
    await backup.async_post_backup(hass)


async def test_unloading_during_a_backup_keeps_records(hass, entry, hass_ws_client):
    await backup.async_pre_backup(hass)
    await send(hass, row())
    assert await hass.config_entries.async_reload(entry.entry_id)
    client = await hass_ws_client(hass)
    assert len((await query(client))["records"]) == 1


async def test_removing_the_integration_deletes_its_files(hass, entry):
    await send(hass, row())
    path = Path(hub_module.DATABASE)
    other = path.with_name("home-assistant_v2.db")
    other.touch()
    assert path.exists()
    await hass.config_entries.async_remove(entry.entry_id)
    await hass.async_block_till_done()
    assert [p.name for p in path.parent.glob("*.db*")] == [other.name]
