const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const register = require("../palette/audit");

function harness(config = {}) {
    const hooks = {};
    const types = {};
    const records = [];
    const nodes = {
        flow: { id: "flow", type: "tab", label: "Éclairage" },
        source: { id: "source", type: "mqtt in", z: "flow" },
        mqtt: { id: "mqtt", type: "mqtt out", topic: "devices/light", z: "flow" },
        action: { id: "action", type: "api-call-service", z: "flow" }
    };
    register({
        events: new EventEmitter(),
        hooks: {
            remove() {},
            add(name, callback) { hooks[name.split(".")[0]] = callback; }
        },
        nodes: {
            eachNode(callback) { Object.values(nodes).forEach(callback); },
            registerType(type, ctor) { types[type] = ctor; },
            createNode(node) {
                node.on ??= new EventEmitter().on;
                node.send = (envelope) => {
                    assert.equal(envelope.topic, "nodered_audit/v1/records");
                    records.push(JSON.parse(envelope.payload));
                };
            },
            getNode(id) { return nodes[id]; }
        },
        util: { getMessageProperty: (msg, key) => key.split(".").reduce((value, part) => value?.[part], msg) }
    });
    new types["ha-flow-audit-collector"](config);
    const destination = { id: "action", node: nodes.action };
    function receive(extra, dest = destination) {
        const event = { source: nodes.source, destination: dest, msg: {
            _msgid: "shared", topic: "zigbee/button", ...extra
        } };
        hooks.preDeliver(event);
        hooks.onReceive(event);
        return event.msg;
    }
    function finish(msg, error, dest = destination) {
        hooks.onComplete({ node: dest, msg, error });
    }
    return { types, receive, finish, records, hooks, nodes, mqtt: { id: "mqtt", node: nodes.mqtt } };
}

test("parallel attempts retain their own paths, targets and completion", () => {
    const { receive, finish, records } = harness();
    const first = receive();
    const second = receive();
    assert.equal(records.length, 0);
    second._haFlowAuditCall = { domain: "light", service: "turn_on",
        target: { entity_id: ["light.a", "light.b"], area_id: "living_room" },
        data: { private: "excluded" } };
    finish(second);
    finish(first, new TypeError("call refused"));
    assert.deepEqual(records.map(r => r.stage), ["returned", "error"]);
    assert.notEqual(records[0].attempt, records[1].attempt);
    assert.deepEqual(records[0].path.map(step => step.id), ["source", "action"]);
    assert.equal(records[0].topic, "zigbee/button");
    assert.equal(records[0].id, records[1].id);
    assert.deepEqual(records[0].target, second._haFlowAuditCall.target);
    assert.equal(records[0].action, "light.turn_on");
    assert.equal(records[1].error, "TypeError: call refused");
    assert.doesNotMatch(JSON.stringify(records), /excluded/);
});

test("timeout and late completion share an attempt even in errors-only mode", async () => {
    const { receive, finish, records } = harness({ results: "errors", timeout: 1 });
    finish(receive());
    const late = receive();
    await new Promise(resolve => setTimeout(resolve, 1100));
    finish(late);
    assert.deepEqual(records.map(r => r.stage), ["timeout", "returned"]);
    assert.equal(records[0].attempt, records[1].attempt);
});

test("full scope records MQTT topics and excludes the collector transport", () => {
    for (const scope of ["ha", "full"]) {
        for (const results of ["all", "errors"]) {
            const { receive, finish, records, mqtt } = harness({ scope, results });
            finish(receive({}, mqtt), undefined, mqtt);
            assert.equal(records.length, Number(scope === "full" && results === "all"));
            if (records.length) assert.equal(records[0].outputTopic, "devices/light");
            const before = records.length;
            finish(receive({ topic: "nodered_audit/v1/records" }, mqtt), undefined, mqtt);
            assert.equal(records.length, before);
            finish(receive({}, mqtt), new Error(), mqtt);
            assert.equal(records.length, before + Number(scope === "full"));
        }
    }
});

test("bulk setup preserves user outputs, skips conflicts and is repeatable", () => {
    const saved = { propertyType: "msg", property: "existing", valueType: "str", value: "kept" };
    const conflict = { ...saved, property: "_haFlowAuditCall" };
    const nodes = [
        { type: "api-call-service", version: 7, outputProperties: [saved] },
        { type: "api-call-service", version: 7, outputProperties: [conflict] },
        { type: "api-call-service", version: 1 },
        { type: "api-call-service", version: 7, outputProperties: [{ ...saved, property: "_haFlowAuditCall", valueType: "jsonata",
            value: '($c := $outputData("data"); {"domain": $c.domain, "service": $c.service, "target": $c.target, "entity_id": $c.data.entity_id})' }] },
        { type: "function" }
    ];
    let command;
    const history = [];
    const RED = {
        actions: { add(name, cb) { command = cb; } },
        nodes: { registerType() {}, eachNode(cb) { nodes.forEach(cb); }, dirty() {} },
        view: { redraw() {} }, history: { push(edit) { history.push(edit); } },
        events: { emit() {} }, notify() {}, _: key => key
    };
    const html = readFileSync(path.join(__dirname, "../palette/audit.html"), "utf8");
    for (const script of html.matchAll(/<script type="text\/javascript">([\s\S]*?)<\/script>/g)) {
        vm.runInNewContext(script[1], { RED });
    }
    command();
    command();
    assert.equal(history.length, 1);
    assert.equal(nodes[0].outputProperties.length, 2);
    assert.equal(nodes[0].outputProperties[0], saved);
    assert.equal(nodes[0].outputProperties[1].property, "_haFlowAuditCall");
    assert.deepEqual(nodes[1].outputProperties, [conflict]);
    assert.equal(nodes[2].outputProperties, undefined);
    // The expression of version 0.3 is upgraded in place.
    assert.equal(nodes[3].outputProperties.length, 1);
    assert.match(nodes[3].outputProperties[0].value, /context/);
});

test("a node that builds a new message keeps its route and origin", async () => {
    const { hooks, nodes, records, finish, mqtt } = harness({ scope: "outputs", values: true });
    nodes.fn = { id: "fn", type: "function", z: "flow", wires: [[], ["mqtt"]] };
    const fn = { id: "fn", node: nodes.fn };
    const event = { source: { id: "source", node: nodes.source, port: 0 }, destination: fn,
        msg: { _msgid: "m", topic: "z2m/couloir", payload: { occupancy: true, api_key: "hidden" } } };
    hooks.preDeliver(event);
    // Node-RED delivers each message in its own setImmediate.
    await new Promise(resolve => setImmediate(async () => {
        hooks.onReceive(event);
        await new Promise(r => setTimeout(r, 5));
        const sent = { source: { id: "fn", node: nodes.fn, port: 1 }, destination: mqtt, msg: { payload: "ON" } };
        hooks.onSend([sent]);
        hooks.preDeliver(sent);
        hooks.onReceive(sent);
        finish(sent.msg, undefined, mqtt);
        resolve();
    }));
    const [row] = records;
    assert.deepEqual(row.path.map(step => step.id), ["source", "fn", "mqtt"]);
    assert.deepEqual([row.path[1].port, row.path[1].rebuilt, row.path[0].flowName], [1, true, "Éclairage"]);
    assert.deepEqual(row.trigger, { kind: "mqtt", label: "z2m/couloir", value: "occupancy: true" });
    assert.equal(row.outputValue, "ON");
    assert.doesNotMatch(JSON.stringify(row), /hidden|api_key/);
});

test("values stay out of the records unless they are asked for", () => {
    const { receive, finish, records, mqtt } = harness({ scope: "outputs" });
    finish(receive({ payload: "private" }, mqtt), undefined, mqtt);
    assert.deepEqual(records[0].trigger, { kind: "mqtt", label: "zigbee/button" });
    assert.doesNotMatch(JSON.stringify(records), /private/);
});

test("the context of the trigger links the route to what came before", () => {
    const send = (type, msg) => {
        const { hooks, nodes, receive, finish, records, mqtt } = harness({ scope: "outputs" });
        nodes.source.type = type;
        finish(receive(msg, mqtt), undefined, mqtt);
        return records[0].trigger;
    };
    const data = { entity_id: "light.a", new_state: { state: "on", context: { id: "CTX", user_id: "private" } } };
    assert.deepEqual(send("server-state-changed", { data }), { kind: "ha", label: "light.a", context: "CTX" });
    assert.equal(send("server-events", { payload: { event_type: "x", context: { id: "EVT" } } }).context, "EVT");
    assert.equal(send("server-state-changed", { data: { entity_id: "light.a" } }).context, undefined);
    assert.equal(send("mqtt in", { data }).context, undefined);
});

test("an action can be reported in free words, without an entity", () => {
    const report = (config, extra = {}) => {
        const { types, hooks, nodes } = harness();
        const sent = [];
        const node = Object.assign(new EventEmitter(), {});
        nodes.report = { id: "report", type: "ha-flow-audit", z: "flow" };
        types["ha-flow-audit"].call(node, { stage: "returned", ...config });
        const event = { source: nodes.source, destination: { id: "report", node: nodes.report }, msg: { _msgid: "m", topic: "t", ...extra } };
        hooks.preDeliver(event);
        node.emit("input", event.msg, msg => sent.push(JSON.parse(msg.payload)), error => assert.ifError(error));
        return [sent[0].action, sent[0].entity];
    };
    assert.deepEqual(report({ action: "Envoyer un SMS" }), ["Envoyer un SMS", ""]);
    assert.deepEqual(report({ name: "Sauvegarde", action: "", entity: "" }), ["Sauvegarde", ""]);
    assert.deepEqual(report({ name: "Repli", action: "msg.payload.absent" }), ["Repli", ""]);
    assert.deepEqual(report({ action: "msg.payload.what", entity: "msg.entity" }, { payload: { what: "Arroser" }, entity: "switch.pompe" }), ["Arroser", "switch.pompe"]);
    // Nodes saved by earlier versions.
    assert.deepEqual(report({ action: "cover.open_cover", entity: "cover.garage" }), ["cover.open_cover", "cover.garage"]);
});

test("the editor texts exist in every language", () => {
    const palette = path.join(__dirname, "../palette");
    const read = file => readFileSync(path.join(palette, file), "utf8");
    const keys = (value, prefix = "") => Object.entries(value).flatMap(([k, v]) => typeof v === "string" ? [prefix + k] : keys(v, prefix + k + "."));
    const [english, french] = ["en-US", "fr"].map(lang => keys(JSON.parse(read(`locales/${lang}/audit.json`))));
    assert.deepEqual(french, english);
    const html = read("audit.html");
    const used = [...html.matchAll(/data-i18n="([^"]+)"|this\._\(["']([^"']+)["']\)/g)].map(m => m[1] || m[2])
        .concat([...html.matchAll(/\btext\("([^"]+)"/g)].map(m => "notify." + m[1]));
    assert.deepEqual([...new Set(used)].sort(), [...english].sort());
    const helps = text => [...text.matchAll(/data-help-name="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(helps(read("locales/fr/audit.html")), helps(html));
    assert.doesNotMatch(html, /[éèêàçô]/);
});

test("an error keeps its reason, never the values it quotes", () => {
    const reason = error => {
        const { receive, finish, records } = harness();
        finish(receive(), error);
        return records[0].error;
    };
    assert.equal(reason(new Error()), "Error");
    assert.equal(reason({ code: "home_assistant_error", message: "Entity light.living_room_ceiling_lamp_2 not found" }),
        "home_assistant_error: Entity light.living_room_ceiling_lamp_2 not found");
    assert.equal(reason("Timeout\nsecond line"), "Timeout");
    assert.equal(reason(new TypeError("Cannot read properties of undefined (reading 'payload')")),
        "TypeError: Cannot read properties of undefined (reading 'payload')");
    assert.equal(reason(new Error("connect ECONNREFUSED 192.168.1.10:1883")), "connect ECONNREFUSED 192.168.1.10:1883");
    assert.equal(reason(new Error("GET https://bob:s3cr/et@example.org/a/b?token=abc failed")), "GET https://example.org/… failed");
    assert.equal(reason(new Error("x".repeat(500))).length, 160);
    for (const [message, hidden] of [
        ["Invalid code 4321", /4321/], ["Wrong password: hunter two", /hunter|two/], ["Authorization: Bearer abcdef", /abcdef/],
        ["Cannot call +33 6 12 34 56 78", /12 34/], ["Unknown user bob@example.org", /bob/],
        ["Unexpected token 'h', \"hunter2\"... is not valid JSON", /hunter2/], ["Invalid value 'hunter2'", /hunter2/],
        ["Bad \"never closed hunter2", /hunter2/], ["Cannot send abcDEF0123456789abcDEF0", /abcDEF/],
        ["bot https://api.telegram.org/bot123:AbC/sendMessage", /AbC/], ["Invalid value `hunter2", /hunter2/],
        ["Cannot read properties of undefined (reading 'secret_hunter2')", /hunter2/],
    ]) assert.doesNotMatch(reason(new Error(message)), hidden, message);
});

test("a Catch node gives its reason to the reporting node", () => {
    const { types, hooks, nodes } = harness();
    const sent = [];
    nodes.report = { id: "report", type: "ha-flow-audit", z: "flow" };
    for (const stage of ["error", "returned"]) {
        const node = new EventEmitter();
        types["ha-flow-audit"].call(node, { stage });
        const event = { source: nodes.source, destination: { id: "report", node: nodes.report }, msg: { _msgid: "m", error: { message: "No network" } } };
        hooks.preDeliver(event);
        node.emit("input", event.msg, msg => sent.push(JSON.parse(msg.payload)), error => assert.ifError(error));
    }
    assert.deepEqual(sent.map(row => row.error), ["No network", undefined]);
});

test("one collector reports that it is alive, until it is closed", t => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const { types, records } = harness({ scope: "outputs", values: true });
    const copy = new EventEmitter();
    types["ha-flow-audit-collector"].call(copy, {});
    t.mock.timers.tick(2000);
    assert.deepEqual(records, [{ heartbeat: 1, version: require("../palette/package.json").version, scope: "outputs", results: "all", values: true }]);
    t.mock.timers.tick(120000);
    assert.equal(records.length, 3);
});
