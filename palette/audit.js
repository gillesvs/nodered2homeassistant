const { randomUUID } = require("node:crypto");

module.exports = function (RED) {
    const collectors = new Set();
    const attempts = new WeakMap();

    function describe(id) {
        const node = RED.nodes.getNode(id);
        return {
            id, flow: node?.z || "", type: node?.type || "unknown",
            name: String(node?.name || node?.type || id).slice(0, 120)
        };
    }

    // The palette may be reloaded without restarting Node-RED.
    RED.hooks.remove("*.ha-flow-audit");

    // At delivery, Node-RED has already cloned messages for parallel wires.
    RED.hooks.add("preDeliver.ha-flow-audit", (event) => {
        const { msg, source, destination } = event;
        if (!source?.id || !destination?.id) return;
        let trace = msg._haFlowAudit;
        if (!trace || !Array.isArray(trace.path)) {
            const origin = describe(source.id);
            trace = {
                id: msg._msgid || randomUUID(), started: new Date().toISOString(), origin,
                topic: origin.type === "mqtt in" ? String(msg.topic || "").slice(0, 256) : "",
                path: [origin], omitted: 0
            };
        }
        const path = [...trace.path, describe(destination.id)];
        const overflow = path.length > 64;
        if (overflow) path.splice(1, 1);
        event.msg = { ...msg, _haFlowAudit: { ...trace, path, omitted: trace.omitted + Number(overflow) } };
    });

    function publish(trace, attempt, stage, details = {}) {
        const payload = JSON.stringify({
            ...trace, record: randomUUID(), observed: new Date().toISOString(),
            attempt, stage, action: "", entity: "", ...details
        });
        // A single publisher avoids duplicate records if a collector is copied.
        const collector = collectors.values().next().value;
        collector?.send({ topic: "nodered_audit/v1/records", qos: 1, retain: false, payload });
    }

    RED.hooks.add("onReceive.ha-flow-audit", ({ destination, msg }) => {
        if (!collectors.size || destination.node.type !== "api-call-service") return;
        const origin = describe(destination.id);
        const trace = msg._haFlowAudit || {
            id: msg._msgid || randomUUID(), started: new Date().toISOString(),
            origin, topic: "", path: [origin], omitted: 0
        };
        const attempt = randomUUID();
        attempts.set(msg, { attempt, trace, previousCall: msg._haFlowAuditCall });
        publish(trace, attempt, "requested");
    });

    RED.hooks.add("onComplete.ha-flow-audit", ({ node, msg, error }) => {
        if (node.node.type !== "api-call-service") return;
        const pending = attempts.get(msg);
        if (!pending) return;
        attempts.delete(msg);
        const { trace, attempt, previousCall } = pending;
        if (error) {
            publish(trace, attempt, "error", { error: String(error.name || "Error") });
            return;
        }
        // Only accept a fresh output from this action, never a previous hop's result.
        const call = msg._haFlowAuditCall;
        if (!call || call === previousCall || typeof call.domain !== "string" ||
            typeof call.service !== "string") {
            publish(trace, attempt, "returned");
            return;
        }
        const target = {};
        for (const key of ["entity_id", "area_id", "device_id", "floor_id", "label_id"]) {
            const value = call.target?.[key] ?? (key === "entity_id" ? call.entity_id : undefined);
            if (typeof value === "string" ||
                (Array.isArray(value) && value.every(id => typeof id === "string"))) {
                target[key] = value;
            }
        }
        publish(trace, attempt, "returned", {
            action: call.domain + "." + call.service, target,
            entity: Object.values(target).flat().join(", ")
        });
    });

    RED.nodes.registerType("ha-flow-audit-collector", function (config) {
        RED.nodes.createNode(this, config);
        collectors.add(this);
        this.on("close", () => { collectors.delete(this); });
    });

    RED.nodes.registerType("ha-flow-audit", function (config) {
        RED.nodes.createNode(this, config);
        this.on("input", (msg, send, done) => {
            if (!msg._haFlowAudit) return done(new Error("Missing message route"));
            const resolve = (value) => {
                if (!value?.startsWith("msg.")) return value || "";
                const result = RED.util.getMessageProperty(msg, value.slice(4));
                return typeof result === "string" ? result : "";
            };
            send({
                topic: "nodered_audit/v1/records", qos: 1, retain: false,
                payload: JSON.stringify({
                    ...msg._haFlowAudit, record: randomUUID(),
                    observed: new Date().toISOString(), action: resolve(config.action),
                    entity: resolve(config.entity), stage: config.stage
                })
            });
            done();
        });
    });
};
