from datetime import timedelta
import json
from pathlib import Path
import shutil
import sqlite3
import uuid

import pytest
from homeassistant.core import Context
from homeassistant.helpers import area_registry as ar, device_registry as dr, entity_registry as er
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_capture_events,
    async_fire_mqtt_message,
    async_fire_time_changed,
)

from custom_components.nodered2homeassistant import backup, hub as hub_module
from custom_components.nodered2homeassistant.database import AuditDatabase
from custom_components.nodered2homeassistant.diagnostics import async_get_config_entry_diagnostics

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
    assert "records" not in state.attributes
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert len((await query(client))["records"]) == 250
    limited = await query(client, limit=10)
    assert len(limited["records"]) == 10 and limited["truncated"]


@pytest.mark.parametrize("command", [
    {"type": "records", "start": "2026-01-01T00:00:00+00:00"},
    {"type": "entities", "start": "2026-01-01T00:00:00+00:00"},
    {"type": "summary", "edges": [0, 1]},
    {"type": "rooms", "edges": [0, 1]},
    {"type": "proofs", "start": 0, "end": 1, "entities": ["light.any"]},
    {"type": "record", "record": "any"},
    {"type": "subscribe"},
])
async def test_history_is_for_administrators(hass, entry, hass_ws_client, hass_read_only_access_token, command):
    client = await hass_ws_client(hass, hass_read_only_access_token)
    await client.send_json_auto_id({**command, "type": f"{DOMAIN}/{command['type']}"})
    answer = await client.receive_json()
    assert not answer["success"] and answer["error"]["code"] == "unauthorized"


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
               row(context=12), row(observed="2026-01-01T00:00:00"),
               row(omitted="3"), row(omitted=[1]), row(omitted=True))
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


def flow_row(kind="mqtt", flow="Éclairage", **extra):
    first = {"id": f"in-{kind}", "flow": "f", "flowName": flow, "type": "x", "name": "Début"}
    return row(trigger={"kind": kind, "label": "déclencheur"},
               path=[first, {**first, "id": f"out-{kind}", "name": "Fin"}], **extra)


async def summary(client, edges, **extra):
    await client.send_json_auto_id({"type": f"{DOMAIN}/summary", "edges": edges, **extra})
    answer = await client.receive_json()
    assert answer["success"], answer
    return answer["result"]


async def test_journal_filters_and_counts(hass, entry, hass_ws_client):
    now = dt_util.utcnow()
    at = lambda hours: (now - timedelta(hours=hours)).isoformat()  # noqa: E731
    proven = Context(user_id="node-red")
    hass.states.async_set("light.salon", "on", context=proven)
    await send(
        hass,
        flow_row(context=proven.id, observed=at(1)),
        flow_row(context="nothing-changed", observed=at(1)),
        flow_row(kind="http", flow="Sécurité", action="alarm_control_panel.alarm_trigger",
                 entity="alarm_control_panel.maison", observed=at(3)),
        flow_row(kind="http", flow="Sécurité", action="", entity="", outputType="mqtt out",
                 outputTopic="z2m/100%/set", stage="timeout", observed=at(3)),
    )
    client = await hass_ws_client(hass)

    async def count(**extra):
        return len((await query(client, **extra))["records"])

    assert await count(category="light") == 2
    assert await count(category="mqtt") == 1
    assert await count(kind="http") == 2
    assert await count(flow="Éclairage", kind="mqtt") == 2
    assert await count(result="problem") == 1
    assert await count(result="confirmed") == 1
    assert await count(result="unconfirmed") == 1
    # Accents, LIKE wildcards and friendly names resolved by the card.
    assert await count(search="sécurité") == 2
    assert await count(search="100%") == 1
    assert await count(search="1%0") == 0
    assert await count(search="Lampe du salon", search_entities=["light.salon"]) == 2

    base = now.timestamp()
    edges = [base - 4 * 3600, base - 2 * 3600, base]
    result = await summary(client, edges)
    assert result["total"] == [2, 2] and result["problems"] == [1, 0]
    assert result["facets"]["category"] == {"light": 2, "alarm_control_panel": 1, "mqtt": 1}
    # A filter keeps its own alternatives, and narrows the others.
    result = await summary(client, edges, kind="http")
    assert result["total"] == [2, 0]
    assert result["facets"]["kind"] == {"mqtt": 2, "http": 2}
    assert result["facets"]["flow"] == {"Sécurité": 2}


async def test_families_and_entities(hass, entry, hass_ws_client):
    proven = Context(user_id="node-red")
    hass.states.async_set("switch.pompe", "on", context=proven)
    await send(
        hass, row(context=proven.id), row(entity="lightning.x", action="lightning.go"),
        row(action="", entity="", outputType="mqtt out", outputTopic="z2m/salon/set"),
        row(observed=(dt_util.utcnow() - timedelta(days=3)).isoformat(), entity="light.vieux"),
    )
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": f"{DOMAIN}/entities", "start": (dt_util.utcnow() - timedelta(days=1)).isoformat()})
    assert (await client.receive_json())["result"] == {
        "entities": {"light.salon": 1, "switch.pompe": 1, "lightning.x": 1}, "topics": {"z2m/salon/set": 1},
    }
    assert len((await query(client, domain="light"))["records"]) == 2
    assert len((await query(client, domain="switch"))["records"]) == 1
    assert len((await query(client, domain="switch", topics=["z2m/salon/set"]))["records"]) == 2
    await client.send_json_auto_id({"type": f"{DOMAIN}/records", "start": "2026-01-01", "domain": "*"})
    assert not (await client.receive_json())["success"]


async def test_rooms(hass, entry, hass_ws_client):
    areas, entities = ar.async_get(hass), er.async_get(hass)
    device = dr.async_get(hass).async_get_or_create(config_entry_id=entry.entry_id, identifiers={("x", "1")})
    kitchen, lounge = areas.async_create("Cuisine").id, areas.async_create("Salon").id
    dr.async_get(hass).async_update_device(device.id, area_id=lounge)
    for entity, area, parent in (("light.cuisine", kitchen, None), ("cover.cuisine", kitchen, None), ("light.salon", None, device.id)):
        domain, name = entity.split(".")
        entities.async_get_or_create(domain, "x", entity, suggested_object_id=name, device_id=parent)
        entities.async_update_entity(entity, area_id=area)
    proven = Context(user_id="node-red")
    hass.states.async_set("cover.cuisine", "open", context=proven)
    topic = row(action="", entity="", outputType="mqtt out", outputTopic="z2m/cuisine/set")
    await send(
        hass, row(entity="light.cuisine"), row(entity="light.salon"), row(entity="light.cuisine,light.salon"),
        row(entity="light.ailleurs", context=proven.id), row(entity="light.ailleurs", stage="error"), topic,
    )
    client = await hass_ws_client(hass)

    async def count(**extra):
        return len((await query(client, **extra))["records"])

    links = {"z2m/cuisine/set": "light.cuisine"}
    # Through a device, through an effect, and through a topic tied to an entity.
    assert await count(areas=[lounge]) == 2
    assert await count(areas=[kitchen]) == 3
    assert await count(areas=[kitchen], links=links) == 4
    assert await count(areas=[kitchen, lounge]) == 4
    # One entity must match both filters: the last record opens a cover of the kitchen, and lights another room.
    assert await count(areas=[kitchen], domain="light") == 2
    assert await count(areas=[""]) == 2
    assert await count(areas=[""], links=links) == 1

    now = dt_util.utcnow().timestamp()
    await client.send_json_auto_id({"type": f"{DOMAIN}/rooms", "edges": [now - 7200, now - 3600, now + 60], "links": links})
    result = (await client.receive_json())["result"]
    assert {area: room["total"] for area, room in result.items()} == {kitchen: [0, 4], lounge: [0, 2], "": [0, 1]}
    assert result[""]["problems"] == [0, 1]
    assert (await summary(client, [now - 7200, now + 60], areas=[lounge]))["total"] == [2]


async def test_time_repetition_and_slowness(hass, entry, hass_ws_client):
    now = dt_util.utcnow()

    def at(minutes, **extra):
        moment = (now - timedelta(minutes=minutes)).isoformat()
        return row(**{"observed": moment, "started": moment, **extra})

    waited = at(200, entity="light.attente", started=(now - timedelta(minutes=202)).isoformat())
    waited["path"][0].update(type="delay", at=0)
    waited["path"][1]["at"] = 119000
    slow = Context(user_id="node-red")
    await send(
        hass, *(at(minutes) for minutes in (10, 12, 14, 60)), at(11, entity="light.autre"),
        waited, at(300, entity="light.lente", started=(now - timedelta(minutes=300, seconds=8)).isoformat()),
        at(400, entity="light.effet", context=slow.id),
    )
    hass.states.async_set("light.effet", "on", context=slow)
    await send(hass)
    client = await hass_ws_client(hass)

    async def entities(**extra):
        return sorted(r["entity"] for r in (await query(client, **extra))["records"])

    ts = now.timestamp()
    assert await entities(windows=[[ts - 13 * 60, ts], [ts - 305 * 60, ts - 290 * 60]]) == ["light.autre", "light.lente", "light.salon", "light.salon"]
    # Three times in five minutes. The isolated action and the other light stay out.
    assert await entities(repeat=[3, 300]) == ["light.salon"] * 3
    assert await entities(repeat=[4, 300]) == []
    assert (await summary(client, [ts - 7200, ts + 60], repeat=[3, 300]))["total"] == [3]
    # A wait asked by the flow is not slowness. A late change is.
    assert await entities(slower=5) == ["light.effet", "light.lente"]
    assert [r["took"] for r in (await query(client, entity="light.attente"))["records"]] == [1.0]


async def test_proofs(hass, entry, hass_ws_client):
    proven = Context(user_id="node-red")
    hass.states.async_set("light.a", "on", context=proven)
    await send(
        hass, row(entity="light.a", context=proven.id), row(entity="light.b"), row(entity="light.b", stage="error"),
        row(entity="light.c"), row(action="", entity="", outputType="mqtt out", outputTopic="z2m/a/set"),
    )
    client = await hass_ws_client(hass)
    now = dt_util.utcnow().timestamp()
    await client.send_json_auto_id({"type": f"{DOMAIN}/proofs", "start": now - 60, "end": now + 60,
                                    "entities": ["light.a", "light.b"], "links": {"z2m/a/set": "light.a"}})
    result = (await client.receive_json())["result"]
    assert [(entity, new) for entity, _, new in result["effects"]] == [("light.a", "on")]
    assert sorted((entity, action) for entity, _, _, action in result["actions"]) == [
        ("light.a", ""), ("light.a", "light.turn_on"), ("light.b", "light.turn_on")]
    assert not result["truncated"]


async def test_reported_actions(hass, entry, hass_ws_client):
    def reported(**extra):
        item = flow_row(**extra)
        item["path"][-1]["type"] = "ha-flow-audit"
        return item

    await send(
        hass, reported(action="Envoyer un SMS", entity=""), reported(action="Sauvegarde v1.2", entity=""),
        reported(action="Ouvrir le garage", entity="cover.garage"), reported(action="light.turn_on", entity="light.salon"),
    )
    client = await hass_ws_client(hass)
    result = await summary(client, [0, dt_util.utcnow().timestamp() + 60])
    assert result["facets"]["category"] == {"reported": 2, "cover": 1, "light": 1}
    (found,) = (await query(client, entity="cover.garage"))["records"]
    assert found["action"] == "Ouvrir le garage"


async def test_runs_of_one_sequence(hass, entry, hass_ws_client):
    await send(hass, flow_row(), flow_row(), flow_row(kind="ha"))
    client = await hass_ws_client(hass)
    rows = (await query(client, kind="mqtt"))["records"]
    assert rows[0]["sequence"] == rows[1]["sequence"]
    assert len((await query(client, sequence=rows[0]["sequence"]))["records"]) == 2


async def test_upgrades_a_database_of_version_0_4(hass, mqtt_mock, hass_ws_client):
    from custom_components.nodered2homeassistant.database import SCHEMA

    old = flow_row(observed=dt_util.utcnow().isoformat())
    with sqlite3.connect(hub_module.DATABASE) as db:
        db.executescript(SCHEMA)
        db.execute("INSERT INTO records VALUES (?, ?, NULL, 'returned', NULL, NULL, ?)",
                   (old["record"], dt_util.utcnow().timestamp(), json.dumps(old)))
    db.close()
    assert await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, unique_id="nodered_audit")
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client(hass)
    assert len((await query(client, flow="Éclairage", search="déclencheur"))["records"]) == 1
    assert await hass.config_entries.async_reload(entry.entry_id)
    assert len((await query(client, category="light"))["records"]) == 1
    await hass.config_entries.async_unload(entry.entry_id)


@pytest.mark.parametrize(("title", "expected"), [("Node-RED Flow Audit", DOMAIN), ("Maison", "Maison")])
async def test_renames_the_entry_unless_the_user_did(hass, mqtt_mock, title, expected):
    assert await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, unique_id="nodered_audit", title=title)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert entry.title == expected
    assert hass.states.get("sensor.node_red_audit")
    await hass.config_entries.async_unload(entry.entry_id)


def test_charts_read_an_index_even_after_an_upgrade(tmp_path):
    path = str(tmp_path / "audit.db")
    AuditDatabase(path).close()
    # Back to the indexes of version 3.
    with sqlite3.connect(path) as db:
        for name in ("chart", "run", "parent"):
            db.execute(f"DROP INDEX records_{name}")
        db.execute("CREATE INDEX records_run ON records (run)")
        db.execute("CREATE INDEX records_parent ON records (parent)")
        db.execute("PRAGMA user_version = 3")
    db.close()
    audit = AuditDatabase(path)
    read = []
    audit._db.set_trace_callback(read.append)
    audit.summary([0, 1, 2], {"category": "light", "engine": "mixed"})
    audit.rooms([0, 1, 2], {}, {"light.a": "room"})
    audit._db.set_trace_callback(None)
    plans = [plan[3] for sql in read for plan in audit._db.execute(f"EXPLAIN QUERY PLAN {sql}")]
    assert any("records_chart" in plan for plan in plans)
    # The records themselves are large: every access goes through an index that holds all it needs.
    assert not [plan for plan in plans if " records" in plan and "COVERING" not in plan]
    audit.close()


async def discover(hass, domain, name, **config):
    async_fire_mqtt_message(hass, f"homeassistant/{domain}/{name}/config", json.dumps(
        {"name": name, "unique_id": f"{domain}{name}", "default_entity_id": f"{domain}.{name}", **config}))
    await hass.async_block_till_done()


async def test_links_mqtt_commands_through_discovery(hass, entry, hass_ws_client):
    await discover(hass, "light", "salon", **{"~": "z2m/salon", "cmd_t": "~/set"})
    # Same topic: a setting of the lamp, and a helper that is not what people act on.
    await discover(hass, "switch", "verrou", command_topic="z2m/salon/set", entity_category="config")
    await discover(hass, "number", "duree", command_topic="z2m/salon/set")
    await discover(hass, "cover", "volet", command_topic="z2m/volet/set", set_position_topic="z2m/volet/position", position_topic="z2m/volet")
    mqtt_out = {"action": "", "entity": "", "outputType": "mqtt out"}
    await send(hass, row(**mqtt_out, outputTopic="z2m/salon/set"), row(**mqtt_out, outputTopic="z2m/volet/position"),
               row(**mqtt_out, outputTopic="z2m/inconnu/set"))
    client = await hass_ws_client(hass)
    (found,) = (await query(client, entity="light.salon"))["records"]
    assert found["entities"] == ["light.salon"]
    assert len((await query(client, entity="cover.volet"))["records"]) == 1
    await client.send_json_auto_id({"type": f"{DOMAIN}/entities", "start": "2026-01-01T00:00:00+00:00"})
    assert (await client.receive_json())["result"] == {
        "entities": {"light.salon": 1, "cover.volet": 1}, "topics": {"z2m/inconnu/set": 1}}
    # Also written by hand in the card: counted once.
    now = dt_util.utcnow().timestamp()
    await client.send_json_auto_id({"type": f"{DOMAIN}/proofs", "start": now - 60, "end": now + 60,
                                    "entities": ["light.salon"], "links": {"z2m/salon/set": "light.salon"}})
    assert len((await client.receive_json())["result"]["actions"]) == 1


async def test_survives_an_unknown_shape_of_the_discovery_data(hass, entry, hass_ws_client, monkeypatch):
    monkeypatch.setattr(hass.data["mqtt"], "debug_info_entities", {"light.a": None})
    await send(hass, row(action="", entity="", outputType="mqtt out", outputTopic="z2m/a/set"))
    assert len((await query(await hass_ws_client(hass)))["records"]) == 1


async def test_problems_fire_one_event(hass, entry):
    events = async_capture_events(hass, f"{DOMAIN}_problem")
    await send(hass, row(), row(stage="error", error="No network"), row(stage="error"), row(stage="timeout", action="light.turn_off"))
    assert [(e.data["stage"], e.data["error"], e.data["entities"]) for e in events] == [
        ("error", "No network", ["light.salon"]), ("timeout", "", ["light.salon"])]
    # A flow that answers to the event and fails must not start again for ever.
    answer = {"kind": "other", "label": "x", "context": events[0].context.id}
    await send(hass, row(stage="error", action="notify.phone", trigger=answer))
    assert len(events) == 2


async def test_an_automation_on_the_event_never_loops(hass, entry):
    events = async_capture_events(hass, f"{DOMAIN}_problem")
    assert await async_setup_component(hass, "automation", {"automation": {
        "id": "alerte", "alias": "Alerte", "triggers": {"trigger": "event", "event_type": f"{DOMAIN}_problem"},
        "actions": {"action": "notify.absent"},
    }})
    await hass.async_block_till_done()
    await send(hass, row(stage="error"))
    for _ in range(3):
        await send(hass)
    assert len(events) == 1
    assert entry.runtime_data.last_day == 2


async def test_collector_goes_silent_and_comes_back(hass, entry, hass_ws_client, freezer):
    sensor = "binary_sensor.node_red_audit_collector"
    beat = '{"heartbeat":1,"version":"0.13.0","scope":"ha"}'

    async def wait(seconds):
        freezer.tick(seconds)
        async_fire_time_changed(hass)
        await hass.async_block_till_done(wait_background_tasks=True)

    await wait(600)
    # A palette that never reports is not silent.
    assert hass.states.get(sensor).state == "unknown"
    async_fire_mqtt_message(hass, TOPIC, beat, retain=True)
    await hass.async_block_till_done()
    assert hass.states.get(sensor).state == "unknown"
    async_fire_mqtt_message(hass, TOPIC, beat)
    await hass.async_block_till_done()
    assert hass.states.get(sensor).state == "on"
    await wait(100)
    assert hass.states.get(sensor).state == "on"
    await wait(150)
    assert hass.states.get(sensor).state == "off"
    client = await hass_ws_client(hass)
    assert (await query(client))["collector"]["alive"] is False
    async_fire_mqtt_message(hass, TOPIC, beat)
    await hass.async_block_till_done()
    assert hass.states.get(sensor).state == "on"
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    # Node-RED stopped while Home Assistant was restarting.
    assert hass.states.get(sensor).state == "unknown"
    await wait(250)
    assert hass.states.get(sensor).state == "off"


async def test_failed_writes_are_kept_and_written_later(hass, entry, hass_ws_client, monkeypatch, caplog):
    database = entry.runtime_data.db
    write = database._write

    def full(*args):
        raise sqlite3.OperationalError("database or disk is full")

    monkeypatch.setattr(database, "_write", full)
    first, second = row(), row()
    await send(hass, first)
    await send(hass, second)
    client = await hass_ws_client(hass)
    assert not (await query(client))["records"]
    assert caplog.text.count("Cannot write the audit history") == 1
    monkeypatch.setattr(database, "_write", write)
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=70))
    await hass.async_block_till_done(wait_background_tasks=True)
    assert {r["record"] for r in (await query(client))["records"]} == {first["record"], second["record"]}


async def test_waiting_records_are_capped(hass, entry, monkeypatch):
    def full(*args):
        raise sqlite3.OperationalError("database or disk is full")

    monkeypatch.setattr(entry.runtime_data.db, "_write", full)
    monkeypatch.setattr(hub_module, "MAX_WAITING", 3)
    rows = [row() for _ in range(5)]
    await send(hass, *rows)
    assert [r["record"] for _, r, _ in entry.runtime_data._rows] == [r["record"] for r in rows[2:]]


async def test_a_record_that_cannot_be_stored_does_not_block_the_others(hass, entry, hass_ws_client, caplog):
    good = row()
    await send(hass, row(error="\ud800"), good)
    assert [r["record"] for r in (await query(await hass_ws_client(hass)))["records"]] == [good["record"]]
    assert "could not be stored" in caplog.text


async def test_diagnostics_hold_no_name(hass, entry, caplog):
    await send(hass, row(), "{", "{", '{"heartbeat":1,"version":"0.13.0"}')
    assert [r.levelname for r in caplog.records if "Ignored an invalid" in r.message] == ["WARNING", "DEBUG"]
    found = await async_get_config_entry_diagnostics(hass, entry)
    assert found["invalid_records"] == 2 and found["collector"]["version"] == "0.13.0" and found["collector"]["alive"]
    assert found["database"]["records"] == 1 and found["database"]["engines"] == {"nodered": 1}
    assert "salon" not in json.dumps(found) and "Couloir" not in json.dumps(found)
