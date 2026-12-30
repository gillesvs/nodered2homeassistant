const { randomUUID } = require("node:crypto");

module.exports = function (RED) {
    const collectors = new Set();
    const attempts = new WeakMap();

    // Build the reverse wire graph once per deployment. For dynamic routing,
    // retain the path conservatively because the runtime can cross tab boundaries.
    let upstream;
    function rebuild() {
        upstream = undefined;
    }
    function relevant(id) {
        if (upstream === undefined) {
            const parents = new Map();
            const todo = [];
            let dynamic = false;
            RED.nodes.eachNode(node => {
                if (node.type === "api-call-service" || node.type === "ha-flow-audit") todo.push(node.id);
                if (/^(link |subflow|catch$|complete$)/.test(node.type)) dynamic = true;
                for (const port of node.wires || []) {
                    for (const dest of port) {
                        if (!parents.has(dest)) parents.set(dest, []);
                        parents.get(dest).push(node.id);
                    }
                }
            });
            upstream = dynamic ? null : new Set();
            while (upstream && todo.length) {
                const next = todo.pop();
                if (upstream.has(next)) continue;
                upstream.add(next);
                todo.push(...(parents.get(next) || []));
            }
        }
        return upstream === null || upstream.has(id);
    }
    // Node modules can be reloaded. Keep graph invalidation scoped to live collectors.
    const auditTopic = "nodered_audit/v1/records";
    const waiting = new Map();
    function collector() { return collectors.values().next().value; }
    function isTransport(msg) { return msg._haAuditTransport || msg.topic === auditTopic; }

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
        if (isTransport(msg)) {
            if (!msg._haAuditTransport) event.msg = { ...msg, _haAuditTransport: true };
            return;
        }
        const active = collector();
        if (active && active.scope !== "full" && !relevant(destination.id)) return;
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
        collector?.send({ _haAuditTransport: true, topic: "nodered_audit/v1/records", qos: 1, retain: false, payload });
    }

    function stopTimer(pending) {
        clearTimeout(pending.timer);
        waiting.delete(pending.attempt);
    }

    RED.hooks.add("onSend.ha-flow-audit", events => {
        for (const { msg, source } of events) {
            const pending = waiting.get(msg._haAuditHop);
            if (pending && source.id === pending.nodeId && !pending.endpoint) {
                pending.forwarded = true;
                stopTimer(pending);
            }
        }
    });

    RED.hooks.add("onReceive.ha-flow-audit", ({ destination, msg }) => {
        const owner = collector();
        if (!owner || isTransport(msg)) return;
        const node = destination.node;
        const ha = node.type === "api-call-service";
        if (!ha && owner.scope !== "full") return;
        if (node.type.startsWith("ha-flow-audit")) return;
        const origin = describe(node.id);
        const trace = msg._haFlowAudit || {
            id: msg._msgid || randomUUID(), started: new Date().toISOString(),
            origin, topic: "", path: [origin], omitted: 0
        };
        const attempt = randomUUID();
        const outputTopic = node.type === "mqtt out" ? String(node.topic || msg.topic || "").slice(0, 256) : "";
        if (outputTopic === auditTopic) return;
        const pending = { attempt, trace, owner, nodeId: node.id, endpoint: ha || node.type === "mqtt out",
            details: { outputType: node.type, outputTopic }, previousCall: msg._haFlowAuditCall };
        msg._haAuditHop = attempt;
        attempts.set(msg, pending);
        waiting.set(attempt, pending);
        pending.timer = setTimeout(() => {
            waiting.delete(attempt);
            pending.timedOut = true;
            publish(trace, attempt, "timeout", pending.details);
        }, owner.timeoutMs);
        pending.timer.unref();
    });

    RED.hooks.add("onComplete.ha-flow-audit", ({ node, msg, error }) => {
        const pending = attempts.get(msg);
        if (!pending || pending.nodeId !== node.id) return;
        attempts.delete(msg);
        stopTimer(pending);
        if (collector() !== pending.owner) return;
        const { trace, attempt, previousCall, details } = pending;
        if (error) {
            publish(trace, attempt, "error", { ...details, error: String(error.name || "Error") });
            return;
        }
        if (!pending.timedOut && (pending.forwarded || pending.owner.results === "errors")) return;
        const call = msg._haFlowAuditCall;
        if (node.node.type !== "api-call-service" || !call || call === previousCall ||
            typeof call.domain !== "string" || typeof call.service !== "string") {
            publish(trace, attempt, "returned", details);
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
            ...details, action: call.domain + "." + call.service, target,
            entity: Object.values(target).flat().join(", ")
        });
    });

    RED.nodes.registerType("ha-flow-audit-collector", function (config) {
        RED.nodes.createNode(this, config);
        this.scope = config.scope === "full" ? "full" : "ha";
        this.results = config.results === "errors" ? "errors" : "all";
        const seconds = Number(config.timeout);
        this.timeoutMs = Number.isFinite(seconds) && seconds >= 1 && seconds <= 86400 ? seconds * 1000 : 30000;
        rebuild();
        if (!collectors.size) RED.events.on("flows:started", rebuild);
        collectors.add(this);
        this.on("close", () => {
            collectors.delete(this);
            if (!collectors.size) RED.events.removeListener("flows:started", rebuild);
            for (const pending of waiting.values()) {
                if (pending.owner === this) stopTimer(pending);
            }
        });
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
                _haAuditTransport: true, topic: "nodered_audit/v1/records", qos: 1, retain: false,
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
