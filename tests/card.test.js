const assert = require("node:assert/strict");
const path = require("node:path");
const { before, test } = require("node:test");

let card;
before(async () => {
    globalThis.HTMLElement = class {};
    globalThis.window = {};
    globalThis.customElements = { get() {}, define() {}, whenDefined: () => new Promise(() => {}) };
    card = await import(path.join(__dirname, "../custom_components/nodered2homeassistant/frontend/nodered-flow-card.js"));
});

const T = 1_800_000_000;
const iso = at => new Date(at * 1000).toISOString();
const record = (at, extra = {}) => ({ record: `r${at}`, stage: "returned", action: "light.turn_on",
    entities: ["light.a"], called: iso(at), observed: iso(at + 0.2), ...extra });
const change = (at, to = "on") => ({ entity: "light.a", at, from: "off", to });

test("a shared context wins over a closer action", () => {
    const proven = record(T, { effects: [{ entity: "light.a", at: T + 4, new: "on" }] });
    const [found] = card.explain([change(T + 4)], [record(T + 3.9), proven]);
    assert.equal(found.level, "proven");
    assert.equal(found.record, proven);
});

test("timing gives a probable cause, never a contradictory, failed or later one", () => {
    const level = (records, c = change(T + 1), topics) => card.explain([c], records, topics)[0].level;
    assert.equal(level([record(T)]), "probable");
    assert.equal(level([record(T, { action: "light.turn_off" })]), "none");
    assert.equal(level([record(T, { stage: "error" })]), "none");
    assert.equal(level([record(T + 2)]), "none");
    assert.equal(level([record(T - 60)]), "none");
    assert.equal(level([record(T, { entities: ["light.b"] })]), "none");
    const mqtt = record(T, { action: "", entities: [], outputTopic: "z2m/a/set" });
    assert.equal(level([mqtt]), "none");
    assert.equal(level([mqtt], change(T + 1), ["z2m/a/set"]), "probable");
});

test("an action never explains a second change of the same entity", () => {
    const proven = record(T, { effects: [{ entity: "light.a", at: T + 0.1, new: "off" }], action: "light.turn_off" });
    const levels = records => card.explain([change(T + 0.1, "off"), change(T + 3, "off")], records).map(c => c.level);
    assert.deepEqual(levels([proven]), ["proven", "none"]);
    assert.deepEqual(levels([record(T, { action: "light.turn_off" })]), ["probable", "none"]);
});

test("history becomes changes and active periods", () => {
    const history = [{ s: "off", lu: T }, { s: "on", lu: T + 10 }, { s: "on", lu: T + 15 }, { s: "off", lu: T + 20 }, { s: "on", lu: T + 30 }];
    assert.deepEqual(card.toChanges("light.a", history).map(c => [c.at - T, c.to]), [[10, "on"], [20, "off"], [30, "on"]]);
    assert.deepEqual(card.activePeriods(history, T, T + 40).map(p => p.map(t => t - T)), [[10, 20], [30, 40]]);
});

test("hidden links keep their waiting time", () => {
    const steps = card.visibleSteps([{ type: "mqtt in" }, { type: "link out", at: 1000 }, { type: "delay", at: 1500 }, { type: "api-call-service", at: 61500 }]);
    assert.deepEqual(steps.map(s => [s.type, s.wait]), [["mqtt in", 0], ["delay", 1.5], ["api-call-service", 60]]);
    assert.equal(card.duration(5400), "1 h 30 min");
});

test("lanes group entities and topics by activity", () => {
    const found = card.lanes([record(T), record(T + 1), record(T, { entities: [], outputTopic: "x/set" })], 5);
    assert.deepEqual(found.map(l => [l.kind, l.id, l.records.length]), [["entity", "light.a", 2], ["topic", "x/set", 1]]);
});

test("chart bars follow the local calendar", () => {
    const end = new Date(2026, 9, 28, 16).getTime() / 1000; // Across the end of summer time in Europe.
    const week = card.chartEdges(end - 7 * 86400, end);
    assert.equal(week.step, 86400);
    assert.ok(week.edges.slice(1, -1).every(at => new Date(at * 1000).getHours() === 0));
    const day = card.chartEdges(end - 86400, end);
    assert.equal(day.step, 7200);
    for (const { edges } of [week, day, card.chartEdges(end - 600, end), card.chartEdges(end - 90 * 86400, end)]) {
        assert.ok(edges.length >= 3 && edges.length <= 15, String(edges.length));
        assert.deepEqual(edges, [...new Set(edges)].sort((a, b) => a - b));
    }
});

test("a sequence goes from its origin to the home", () => {
    const path = [{ type: "mqtt in" }, { type: "link in", at: 5 }, { type: "delay", at: 10 }, { type: "api-call-service", at: 60010 }];
    const steps = card.sequenceSteps({ started: iso(T), action: "light.turn_on", path });
    assert.deepEqual(steps.map(s => [s.column, Math.round(s.time - T)]), [[1, 0], [2, 0], [3, 60]]);
});

test("the action of a script wins over the Node-RED call that started it", () => {
    const effects = [{ entity: "light.a", at: T, new: "on" }];
    const call = record(T - 1, { action: "script.x", entities: ["script.x"], effects });
    const action = record(T - 0.5, { engine: "script", effects });
    for (const records of [[call, action], [action, call]]) assert.equal(card.explain([change(T)], records)[0].record, action);
});

test("a chain keeps the change that leads to the next run", () => {
    const cause = { record: "1", effects: [{ entity: "light.b" }, { entity: "light.a" }] };
    const row = { record: "2", trigger: { label: "light.a" }, effects: [{ entity: "light.c" }], causes: [cause] };
    const [first, last] = card.chainOf(row);
    assert.deepEqual(first.effects, [{ entity: "light.a" }]);
    assert.equal(last, row);
    assert.deepEqual(card.chainOf({ record: "3" }), [{ record: "3" }]);
});

test("the search ignores accents, case and word order", () => {
    const choices = [{ id: "light.entree", name: "Lampe entrée", count: 1 }, { id: "light.salon", name: "Salon", count: 9 }, { id: "switch.entree_ext", name: "Prise extérieure", count: 3 }];
    const ids = typed => card.matching(choices, typed).map(c => c.id);
    assert.deepEqual(ids("ENTREE"), ["switch.entree_ext", "light.entree"]);
    assert.deepEqual(ids("entrée lam"), ["light.entree"]);
    assert.deepEqual(ids(""), ["light.salon", "switch.entree_ext", "light.entree"]);
    assert.equal(card.familyOf("light.a"), "light");
    assert.equal(card.familyOf("z2m/a/set"), "mqtt");
    assert.deepEqual(card.lanes([record(T, { effects: [{ entity: "switch.b" }] })], 5, id => id.startsWith("switch.")).map(l => l.id), ["switch.b"]);
});

test("rooms come from the entity, else from its device, and floors gather rooms", () => {
    const hass = {
        entities: { "light.a": { area_id: "kitchen" }, "light.b": { device_id: "d" }, "light.c": {} }, devices: { d: { area_id: "lounge" } },
        areas: { kitchen: { area_id: "kitchen", floor_id: "ground" }, lounge: { area_id: "lounge", floor_id: "ground" }, attic: { area_id: "attic" } },
    };
    assert.deepEqual(["light.a", "light.b", "light.c", "light.x"].map(id => card.roomOf(hass, id)), ["kitchen", "lounge", "", ""]);
    assert.equal(card.roomOf({}, "light.a"), "");
    assert.deepEqual(["area:attic", "floor:ground", "none"].map(room => card.areasOf(hass, room)), [["attic"], ["kitchen", "lounge"], [""]]);
    assert.deepEqual(card.matching([{ id: "light.a", name: "Spot", room: "Entrée", count: 1 }], "entree spot").length, 1);
});

test("every French text has an English version", () => {
    const source = require("node:fs").readFileSync(path.join(__dirname, "../custom_components/nodered2homeassistant/frontend/nodered-flow-card.js"), "utf8");
    const code = source.slice(source.indexOf("/* Pure logic")).replace(/^\s*(\/\/|\/?\*).*$/gm, "");
    const used = [...code.matchAll(/\bt\("([^"]+)"\)/g)].map(m => m[1]);
    for (const [, text] of code.matchAll(/\bt`((?:\$\{(?:[^{}`]|`[^`]*`)*\}|[^`$])*)`/g)) {
        let i = 0;
        used.push(text.replace(/\$\{(?:[^{}`]|`[^`]*`)*\}/g, () => `{${i++}}`));
    }
    assert.ok(used.length > 80, String(used.length));
    assert.deepEqual(used.filter(text => !(text in card.ENGLISH)), []);
    // Any other accented text must be a key of the table, translated where it is displayed.
    const loose = [...code.replace(/\bt\("[^"]+"\)/g, "").matchAll(/"([^"`\n]*[éèêàçôÉ’«][^"`\n]*)"/g)].map(m => m[1]);
    assert.deepEqual(loose.filter(text => !(text in card.ENGLISH)), []);
    for (const [french, english] of Object.entries(card.ENGLISH)) {
        assert.deepEqual((english.match(/\{\d\}/g) || []).sort(), (french.match(/\{\d\}/g) || []).sort(), french);
    }
    assert.equal(card.t`Déclenché par ${"x"}`, "Triggered by x");
});

test("calendar slots stay sorted and follow the local clock", () => {
    const at = (...parts) => new Date(...parts).getTime() / 1000;
    // Across both clock changes in Europe, then a day that is not over.
    for (const [from, to] of [[at(2026, 2, 27), at(2026, 2, 31)], [at(2026, 9, 23), at(2026, 9, 27)], [at(2026, 11, 29, 9), at(2026, 11, 30, 15, 30)]]) {
        const days = card.calendarSlots(from, to);
        const edges = days.flat().map(slot => slot[0]);
        assert.deepEqual(edges, [...edges].sort((a, b) => a - b));
        assert.equal(days.flat().at(-1)[1], to);
        assert.ok(days.every(day => new Date(day[0][0] * 1000).getHours() === 0));
    }
    assert.equal(card.calendarSlots(at(2026, 11, 30), at(2026, 11, 30, 15, 30))[0].length, 8);
    assert.ok(card.calendarSlots(0, 90 * 86400).flat().length < 1200);
});
