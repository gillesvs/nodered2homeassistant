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
