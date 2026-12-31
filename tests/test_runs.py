"""Automations and scripts of Home Assistant, alone or mixed with Node-RED."""

import asyncio
from datetime import timedelta

from homeassistant.core import Context
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry, async_fire_time_changed
import pytest

from custom_components.nodered2homeassistant import hub as hub_module
from custom_components.nodered2homeassistant.runs import clean_error, config_at, describe_trigger

from .test_integration import DOMAIN, entry, flow_row, query, row, send, summary  # noqa: F401


@pytest.fixture(autouse=True)
def lights(hass):
    """Services that really change states, in the context of the call."""
    async def act(call):
        for entity in call.data.get("entity_id", []):
            hass.states.async_set(entity, "on" if call.service == "turn_on" else "off", context=call.context)

    async def fail(call):
        raise ValueError("expected int for dictionary value @ data['code']. Got '1234'")

    for domain in ("light", "switch"):
        for service in ("turn_on", "turn_off"):
            hass.services.async_register(domain, service, act)
    hass.services.async_register("lock", "unlock", fail)


async def automate(hass, *automations, scripts=None):
    hass.states.async_set("binary_sensor.porte", "off")
    if scripts:
        assert await async_setup_component(hass, "script", {"script": scripts})
    assert await async_setup_component(hass, "automation", {"automation": list(automations)})
    await hass.async_block_till_done()


async def move(hass, entity="binary_sensor.porte", state="on", context=None):
    hass.states.async_set(entity, state, context=context)
    await asyncio.sleep(0.05)
    await hass.async_block_till_done()
    await send(hass)
    await send(hass)


async def detail(client, record):
    await client.send_json_auto_id({"type": f"{DOMAIN}/record", "record": record["record"]})
    answer = await client.receive_json()
    assert answer["success"], answer
    return answer["result"]


ON_DOOR = {"trigger": "state", "entity_id": "binary_sensor.porte", "to": "on"}


def light(entity, service="turn_on", domain="light"):
    return {"action": f"{domain}.{service}", "target": {"entity_id": entity}}


def names(record):
    return [(step["type"], step["name"], step.get("rule")) for step in record["path"]]


async def test_automation_explains_each_change(hass, entry, hass_ws_client):  # noqa: F811
    await automate(hass, {
        "id": "a1", "alias": "Entrée", "triggers": [ON_DOOR],
        "conditions": [{"condition": "state", "entity_id": "binary_sensor.porte", "state": "on"}],
        "actions": [
            light("light.a"),
            {"choose": [
                {"conditions": "{{ false }}", "sequence": [light("light.jamais")]},
                {"alias": "Nuit", "conditions": "{{ true }}", "sequence": [{"delay": {"milliseconds": 5}}, light("switch.b", domain="switch")]},
            ]},
            {"parallel": [light("light.c"), light("light.d")]},
        ],
    })
    await move(hass)
    client = await hass_ws_client(hass)
    rows = (await query(client))["records"]
    assert {r["entity"] for r in rows} == {"light.a", "switch.b", "light.c", "light.d"}
    assert {r["engine"] for r in rows} == {"automation"}
    # One context for the whole run, but each action only gets its own effect.
    for r in rows:
        assert [e["entity"] for e in r["effects"]] == [r["entity"]]
        assert r["trigger"] == {"kind": "ha", "label": "binary_sensor.porte", "value": "on", "previous": "off"}
        assert r["stage"] == "returned"
    (found,) = (await query(client, entity="switch.b"))["records"]
    full = await detail(client, found)
    assert names(full) == [
        ("hass:automation", "Entrée", None),
        ("hass:condition", "hass:condition", "binary_sensor.porte = on"),
        ("hass:action", "light.turn_on", "light.a"),
        ("hass:choose", "hass:choose", "Nuit"),
        ("hass:delay", "hass:delay", None),
        ("hass:action", "switch.turn_on", "switch.b"),
    ]
    assert full["item"] == {"domain": "automation", "id": "a1"}
    assert not full["causes"] and not full["consequences"]
    (parallel,) = (await query(client, entity="light.d"))["records"]
    assert not [s for s in (await detail(client, parallel))["path"] if s.get("rule") == "light.c"]


async def test_nested_scripts_are_one_route(hass, entry, hass_ws_client):  # noqa: F811
    await automate(
        hass, {"id": "a1", "alias": "Entrée", "triggers": [ON_DOOR], "actions": [{"action": "script.accueil"}, {"action": "script.turn_on", "target": {"entity_id": "script.accueil"}}]},
        scripts={"accueil": {"alias": "Accueil", "mode": "parallel", "sequence": [{"action": "script.lampe"}]},
                 "lampe": {"alias": "Lampe", "mode": "parallel", "sequence": [light("light.a")]}},
    )
    await move(hass)
    client = await hass_ws_client(hass)
    rows = (await query(client))["records"]
    assert [r["action"] for r in rows] == ["light.turn_on"] * 2
    assert [s["name"] for s in (await detail(client, rows[-1]))["path"]] == ["Entrée", "script.accueil", "script.lampe", "light.turn_on"]
    result = await summary(client, [0, dt_util.utcnow().timestamp() + 60])
    assert result["facets"]["flow"] == {"Entrée": 2} and result["facets"]["engine"] == {"automation": 2}


async def tick(hass):
    """Let the integration read and write, without waiting for the end of the automations."""
    for _ in range(3):
        async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=3))
        await asyncio.sleep(0.05)


async def test_action_is_known_while_the_run_waits(hass, entry, hass_ws_client):  # noqa: F811
    await automate(hass, {"id": "a1", "alias": "Couloir", "triggers": [ON_DOOR], "actions": [
        light("light.a"), {"wait_for_trigger": [{"trigger": "event", "event_type": "fin"}]}, light("light.a", "turn_off")]})
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.porte", "on")
    await tick(hass)
    (first,) = (await query(client))["records"]
    assert first["stage"] == "returned" and first["effects"][0]["new"] == "on"
    hass.bus.async_fire("fin")
    await tick(hass)
    last, again = (await query(client))["records"]
    assert again["record"] == first["record"] and again["effects"] == first["effects"]
    assert last["action"] == "light.turn_off" and [e["new"] for e in last["effects"]] == ["off"]
    assert not entry.runtime_data._runs._active


async def test_partial_record_is_completed(hass, entry, hass_ws_client):  # noqa: F811
    release = asyncio.Event()

    async def slow(call):
        await release.wait()

    hass.services.async_register("tts", "speak", slow)
    await automate(hass, {"id": "a1", "alias": "Annonce", "triggers": [ON_DOOR], "actions": [{"action": "tts.speak", "target": {"entity_id": "tts.a"}}]})
    client = await hass_ws_client(hass)
    hass.states.async_set("binary_sensor.porte", "on")
    await tick(hass)
    assert [r["stage"] for r in (await query(client, entity="tts.a"))["records"]] == ["requested"]
    release.set()
    await tick(hass)
    assert [r["stage"] for r in (await query(client, entity="tts.a"))["records"]] == ["returned"]
    assert [r["stage"] for r in hass.states.get("sensor.node_red_audit").attributes["records"]] == ["returned"]


async def test_errors_never_leak_a_value(hass, entry, hass_ws_client):  # noqa: F811
    await automate(
        hass,
        {"id": "a1", "alias": "Serrure", "triggers": [ON_DOOR], "actions": [{"action": "lock.unlock", "data": {"code": "1234", "entity_id": "lock.a"}}, light("light.a")]},
        {"id": "a2", "alias": "Absent", "triggers": [ON_DOOR], "actions": [{"action": "absent.service"}]},
        {"id": "a3", "alias": "Modèle", "triggers": [ON_DOOR], "actions": [{"action": "light.turn_on", "data": {"brightness": "{{ 1 / 0 }}"}}]},
    )
    await move(hass)
    client = await hass_ws_client(hass)
    rows = {r["last"]["flowName"]: r for r in (await query(client, result="problem"))["records"]}
    assert set(rows) == {"Serrure", "Absent", "Modèle"}
    assert rows["Serrure"]["error"] == "expected int for dictionary value @ data['code']"
    assert "1234" not in str([await detail(client, r) for r in rows.values()])


async def test_run_without_trace(hass, entry, hass_ws_client):  # noqa: F811
    await automate(hass, {"alias": "Sans id", "triggers": [ON_DOOR], "actions": [light("light.a"), light("light.b")]})
    await move(hass)
    client = await hass_ws_client(hass)
    rows = (await query(client))["records"]
    assert [[e["entity"] for e in r["effects"]] for r in rows] == [["light.b"], ["light.a"]]
    assert rows[0]["first"]["name"] == "Sans id"
    assert rows[0]["trigger"]["label"] == "state of binary_sensor.porte"


async def test_node_red_starts_a_script_then_an_automation(hass, entry, hass_ws_client, hass_admin_user):  # noqa: F811
    await automate(
        hass, {"id": "a1", "alias": "Suite", "triggers": [{"trigger": "state", "entity_id": "light.a", "to": "on"}], "actions": [light("light.b")]},
        scripts={"accueil": {"alias": "Accueil", "sequence": [light("light.a")]}},
    )
    context = Context(user_id=hass_admin_user.id)
    await hass.services.async_call("script", "accueil", context=context)
    await send(hass, flow_row(context=context.id, action="script.accueil", entity=""))
    await move(hass, "sensor.x")
    client = await hass_ws_client(hass)
    (end,) = (await query(client, entity="light.b"))["records"]
    full = await detail(client, end)
    assert [(c.get("engine"), c["action"]) for c in full["causes"]] == [(None, "script.accueil"), ("script", "light.turn_on")]
    script = full["causes"][1]
    assert script["trigger"] == {"kind": "user", "label": hass_admin_user.name}
    start = (await query(client, engine="nodered"))["records"][0]
    assert {c["engine"] for c in (await detail(client, start))["consequences"]} == {"script", "automation"}
    # The automation comes from the script, itself on both sides.
    assert {r.get("engine") for r in (await query(client, engine="mixed"))["records"]} == {None, "script", "automation"}


async def test_person_and_all_that_followed(hass, entry, hass_ws_client, hass_admin_user):  # noqa: F811
    await automate(
        hass, {"id": "a1", "alias": "Suite", "triggers": [{"trigger": "state", "entity_id": "light.a", "to": "on"}], "actions": [light("light.b")]},
        {"id": "a2", "alias": "Porte", "triggers": [ON_DOOR], "actions": [light("light.z")]},
        scripts={"accueil": {"alias": "Accueil", "sequence": [light("light.a")]}},
    )
    await hass.services.async_call("script", "accueil", context=Context(user_id=hass_admin_user.id))
    await move(hass)
    client = await hass_ws_client(hass)
    assert {r["entity"] for r in (await query(client, person=hass_admin_user.name))["records"]} == {"light.a", "light.b"}
    assert (await query(client, person="Personne"))["records"] == []
    assert (await summary(client, [0, dt_util.utcnow().timestamp() + 60]))["people"] == [hass_admin_user.name]


async def test_automation_starts_node_red(hass, entry, hass_ws_client):  # noqa: F811
    await automate(hass, {"id": "a1", "alias": "Porte", "triggers": [ON_DOOR], "actions": [light("light.a"), light("light.b")]})
    await move(hass)
    context = hass.states.get("light.b").context.id
    after = flow_row(kind="ha", context="call", entity="light.z")
    after["trigger"] = {"kind": "ha", "label": "light.b", "context": context}
    await send(hass, after, flow_row())
    client = await hass_ws_client(hass)
    (found,) = (await query(client, entity="light.z"))["records"]
    (cause,) = (await detail(client, found))["causes"]
    assert cause["entity"] == "light.b" and cause["path"][0]["name"] == "Porte"
    first, second = [(await query(client, entity=e))["records"][0] for e in ("light.a", "light.b")]
    assert not (await detail(client, first))["consequences"]
    assert [c["entity"] for c in (await detail(client, second))["consequences"]] == ["light.z"]
    result = await summary(client, [0, dt_util.utcnow().timestamp() + 60])
    assert result["facets"]["engine"] == {"automation": 2, "nodered": 2, "mixed": 3}


async def test_works_without_mqtt_and_can_be_turned_off(hass, hass_ws_client):
    assert await async_setup_component(hass, "http", {})
    entry = MockConfigEntry(domain=DOMAIN, unique_id="nodered_audit")  # noqa: F811
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await automate(hass, {"id": "a1", "alias": "Porte", "triggers": [ON_DOOR], "actions": [light("light.a")]})
    await move(hass)
    client = await hass_ws_client(hass)
    assert len((await query(client))["records"]) == 1
    flow = await hass.config_entries.options.async_init(entry.entry_id)
    await hass.config_entries.options.async_configure(flow["flow_id"], {"retention_days": 7, "home_assistant": False})
    await hass.async_block_till_done()
    await move(hass, state="off")
    await move(hass)
    assert len((await query(client))["records"]) == 1
    await hass.config_entries.async_unload(entry.entry_id)


async def test_never_follows_its_own_sensor(hass, entry, hass_ws_client):  # noqa: F811
    await automate(hass, {"id": "a1", "alias": "Boucle", "triggers": [{"trigger": "state", "entity_id": "sensor.node_red_audit"}], "actions": [light("light.a")]})
    await send(hass, row())
    await move(hass, "sensor.x")
    client = await hass_ws_client(hass)
    assert [r.get("engine") for r in (await query(client))["records"]] == [None]


async def test_mqtt_cannot_pretend_to_be_an_automation(hass, entry, hass_ws_client):  # noqa: F811
    await send(hass, row(engine="automation", run="x", parent="y"), row(trigger={"kind": "ha", "context": 3}))
    client = await hass_ws_client(hass)
    assert ["engine" in r for r in (await query(client))["records"]] == [False]


def test_helpers():
    config = {"action": {"parallel": [{"delay": 1}]}, "conditions": [{"condition": "state"}]}
    assert config_at(config, "action/0/parallel/0/sequence/0") == {"delay": 1}
    assert config_at(config, "condition/0") == {"condition": "state"}
    assert config_at(config, "action/7/choose/1") == {}
    assert describe_trigger({"platform": "webhook", "webhook_id": "secret"}) == {"kind": "http", "label": "webhook"}
    assert describe_trigger({"platform": "sun", "description": "sunset"}) == {"kind": "inject", "label": "sunset"}
    assert clean_error("not a valid value. Got 'x'") == "not a valid value"
    assert hub_module.RESERVED
