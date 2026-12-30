const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");
const register = require("../palette/audit");

function harness() {
    const hooks = {};
    const types = {};
    const records = [];
    const nodes = {
        source: { id: "source", type: "mqtt in", z: "flow" },
        action: { id: "action", type: "api-call-service", z: "flow" }
    };
    register({
        hooks: {
            remove() {},
            add(name, callback) { hooks[name.split(".")[0]] = callback; }
        },
        nodes: {
            registerType(type, ctor) { types[type] = ctor; },
            createNode(node) {
                node.on = new EventEmitter().on;
                node.send = (envelope) => {
                    assert.equal(envelope.topic, "nodered_audit/v1/records");
                    records.push(JSON.parse(envelope.payload));
                };
            },
            getNode(id) { return nodes[id]; }
        }
    });
    new types["ha-flow-audit-collector"]({});
    const destination = { id: "action", node: nodes.action };
    function receive(extra) {
        const event = { source: nodes.source, destination, msg: {
            _msgid: "shared", topic: "zigbee/button", ...extra
        } };
        hooks.preDeliver(event);
        hooks.onReceive(event);
        return event.msg;
    }
    function finish(msg, error) {
        hooks.onComplete({ node: destination, msg, error });
    }
    return { receive, finish, records };
}

test("parallel attempts retain their own paths, targets and completion", () => {
    const { receive, finish, records } = harness();
    const first = receive();
    const second = receive();
    assert.notEqual(records[0].attempt, records[1].attempt);
    assert.deepEqual(records[0].path.map(step => step.id), ["source", "action"]);
    assert.equal(records[0].topic, "zigbee/button");
    assert.equal(records[0].id, records[1].id);
    second._haFlowAuditCall = { domain: "light", service: "turn_on",
        target: { entity_id: ["light.a", "light.b"], area_id: "living_room" },
        data: { private: "excluded" } };
    finish(second);
    finish(first, new TypeError("private message"));
    assert.deepEqual(records.map(r => r.stage), ["requested", "requested", "returned", "error"]);
    assert.equal(records[2].attempt, records[1].attempt);
    assert.deepEqual(records[2].target, second._haFlowAuditCall.target);
    assert.equal(records[2].action, "light.turn_on");
    assert.equal(records[3].attempt, records[0].attempt);
    assert.equal(records[3].error, "TypeError");
    assert.doesNotMatch(JSON.stringify(records), /private/);
});

test("incomplete requests remain visible and stale results are ignored", () => {
    const { receive, finish, records } = harness();
    receive();
    finish(receive({ _haFlowAuditCall: { domain: "light", service: "turn_off" } }));
    assert.equal(records.length, 3);
    assert.equal(records[2].action, "");
    assert.notEqual(records[0].attempt, records[2].attempt);
});

test("bulk setup preserves user outputs, skips conflicts and is repeatable", () => {
    const saved = { propertyType: "msg", property: "existing", valueType: "str", value: "kept" };
    const conflict = { ...saved, property: "_haFlowAuditCall" };
    const nodes = [
        { type: "api-call-service", version: 7, outputProperties: [saved] },
        { type: "api-call-service", version: 7, outputProperties: [conflict] },
        { type: "api-call-service", version: 1 },
        { type: "function" }
    ];
    let command;
    const history = [];
    const RED = {
        actions: { add(name, cb) { command = cb; } },
        nodes: { registerType() {}, eachNode(cb) { nodes.forEach(cb); }, dirty() {} },
        view: { redraw() {} }, history: { push(edit) { history.push(edit); } },
        events: { emit() {} }, notify() {}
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
});
