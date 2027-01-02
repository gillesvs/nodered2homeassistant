const { AsyncLocalStorage } = require("node:async_hooks");
const { randomUUID } = require("node:crypto");
const { version } = require("./package.json");

// Nodes that act outside Node-RED. They always get their own result.
const OUTPUTS = new Set(["api-call-service", "ha-api", "ha-fire-event", "mqtt out", "http request"]);
const MAX_STEPS = 64;
const HEARTBEAT_MS = 60000;
const SENSITIVE = /pass|pwd|token|secret|key|code|pin|auth|credential/i;

// Keep only short scalars. Never keep a field or a topic that may hold a credential.
function summarize(value, label = "") {
    if (typeof value === "string" && value.length <= 8192 && /^\s*\{/.test(value)) {
        try { value = JSON.parse(value); } catch { /* Plain text. */ }
    }
    if (typeof value === "boolean" || Number.isFinite(value)) value = String(value);
    if (typeof value === "string") return SENSITIVE.test(label) ? undefined : value.slice(0, 64);
    if (!value || typeof value !== "object" || Array.isArray(value) || Buffer.isBuffer(value)) return undefined;
    const fields = Object.entries(value)
        .filter(([k, v]) => !SENSITIVE.test(k) && (typeof v === "string" || typeof v === "boolean" || Number.isFinite(v)))
        .slice(0, 6).map(([k, v]) => k.slice(0, 32) + ": " + String(v).slice(0, 32));
    return fields.length ? fields.join(", ") : undefined;
}

const HIDDEN = "…";

// Keep the reason of an error, not the values it quotes: a message can hold a code, an address or a token.
function describeError(error) {
    const given = [error?.name, error?.code].find(part => typeof part === "string" && part && part !== "Error");
    const message = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
    const text = message.slice(0, 2000).split(/[\r\n]/)[0]
        // Of an address, keep the server only.
        .replace(/\b([a-z][a-z0-9+.-]*:\/\/)(\S+)/gi, (_, scheme, rest) => {
            const host = rest.slice(rest.lastIndexOf("@") + 1);
            return scheme + host.split(/[/?#]/)[0] + (/[/?#]/.test(host) ? "/" + HIDDEN : "");
        })
        // "password: x" and "Authorization: Bearer x", up to the next comma.
        .replace(/([\w-]*(?:pass|pwd|token|secret|key|code|pin|auth|credential)[\w-]*["']?\s*[:=]\s*)[^,;]+/gi, "$1" + HIDDEN)
        .replace(/\b(bearer|basic)\s+\S+/gi, "$1 " + HIDDEN)
        .replace(/[^\s@]+@[^\s@]+\.\w+/g, HIDDEN)
        // Quoted text is often the faulty value. The name of a missing property is not.
        .replace(/"(.*")?[^"]*$/, (all, closed) => closed ? HIDDEN + all.slice(all.lastIndexOf('"') + 1) : HIDDEN)
        .replace(/(reading |setting |^|[\s(=:,[])(['`])(.*?)(\2|$)/g, (all, before, quote, value) =>
            /^(reading|setting) $/.test(before) && /^[\w.]{1,40}$/.test(value) && !SENSITIVE.test(value) ? all : before + HIDDEN)
        .replace(/\+\d[\d .-]{6,}\d/g, HIDDEN)
        // Long identifiers, except names such as living_room_ceiling_2.
        .replace(/[\w+/=-]{20,}/g, part => /\d/.test(part) && !/^[a-z]+(_[a-z0-9]+)+$/.test(part) ? HIDDEN : part)
        // Codes and phone numbers, except the port of an address.
        .replace(/(?<!\d|\.\d{1,3}:)\d{4,}/g, HIDDEN)
        .trim();
    return [given, text].filter(Boolean).join(": ").slice(0, 160) || "Error";
}

// Describe what started the route, in terms a person can recognise.
function describeTrigger(origin, msg, values) {
    const trigger = { kind: "other", label: origin.name };
    if (origin.type === "mqtt in") {
        trigger.kind = "mqtt";
        trigger.label = String(msg.topic || "");
        if (values) trigger.value = summarize(msg.payload, trigger.label);
    } else if (origin.type === "http in") {
        // The route pattern keeps ":token" instead of the real value. Never keep the query string.
        trigger.kind = "http";
        trigger.label = [msg.req?.method, msg.req?.route?.path].filter(Boolean).join(" ") || origin.name;
        if (values) trigger.value = summarize(msg.payload, trigger.label);
    } else if (origin.type === "inject") {
        trigger.kind = "inject";
    } else {
        const entity = [msg.data?.entity_id, msg.topic].find(id => /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id));
        if (entity) {
            trigger.kind = "ha";
            trigger.label = entity;
            if (values) {
                trigger.value = summarize(msg.data?.new_state?.state ?? msg.payload, entity);
                trigger.previous = summarize(msg.data?.old_state?.state, entity);
            }
        }
    }
    // Home Assistant gives a context to each change. It proves which automation or call came before.
    if (/^(server-|trigger-state$|poll-state$|ha-|api-)/.test(origin.type)) {
        const context = [msg.data?.new_state?.context, msg.data?.context, msg.payload?.context]
            .find(found => typeof found?.id === "string")?.id;
        if (context && context.length <= 64) trigger.context = context;
    }
    trigger.label = trigger.label.slice(0, 256);
    return trigger;
}

module.exports = function (RED) {
    const collectors = new Set();
    const attempts = new WeakMap();
    // Which node is running, and for which route. Lets a node that builds a new message keep its route.
    const running = new AsyncLocalStorage();

    // Build the reverse wire graph once per deployment. For dynamic routing,
    // retain the path conservatively because the runtime can cross tab boundaries.
    let upstream;
    let labels;
    function rebuild() {
        upstream = undefined;
        labels = undefined;
    }
    function flowName(id) {
        if (!labels) {
            labels = new Map();
            const subflows = [];
            RED.nodes.eachNode(node => {
                if (node.type === "tab" || node.type === "subflow") labels.set(node.id, node.label || node.name || "");
                else if (node.type?.startsWith("subflow:")) subflows.push(node);
            });
            for (const node of subflows) labels.set(node.id, node.name || labels.get(node.type.slice(8)) || "");
        }
        return String(labels.get(id) || "").slice(0, 120);
    }
    function relevant(id) {
        if (upstream === undefined) {
            const parents = new Map();
            const todo = [];
            let dynamic = false;
            const outputs = collector()?.scope === "outputs";
            RED.nodes.eachNode(node => {
                if (node.type === "api-call-service" || node.type === "ha-flow-audit" ||
                    (outputs && OUTPUTS.has(node.type))) todo.push(node.id);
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
    // The Home Assistant sensor changes after each record. Following it would loop.
    function isTransport(msg) {
        return msg._haAuditTransport || msg.topic === auditTopic || msg.topic === "sensor.node_red_audit";
    }

    function describe(id) {
        const node = RED.nodes.getNode(id);
        return {
            id, flow: node?.z || "", flowName: flowName(node?.z), type: node?.type || "unknown",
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
                trigger: describeTrigger(origin, msg, active?.values),
                path: [origin], omitted: 0
            };
        }
        const path = [...trace.path];
        // Messages can reappear elsewhere (link call, Catch). Show the node that really sent them.
        if (path.at(-1).id !== source.id) path.push(describe(source.id));
        path.push({ ...describe(destination.id), at: Date.now() - Date.parse(trace.started) });
        if (source.node?.wires?.length > 1) {
            const step = { ...path.at(-2), port: source.port };
            const rule = active?.values && source.node.type === "switch" && source.node.rules?.[source.port];
            if (rule) {
                step.rule = [source.node.property, rule.t, rule.v, rule.v2]
                    .filter(part => ["string", "number", "boolean"].includes(typeof part) && part !== "")
                    .join(" ").slice(0, 80);
                if (SENSITIVE.test(step.rule)) delete step.rule;
            }
            path[path.length - 2] = step;
        }
        const overflow = Math.max(0, path.length - MAX_STEPS);
        path.splice(1, overflow);
        event.msg = { ...msg, _haFlowAudit: { ...trace, path, omitted: trace.omitted + overflow } };
    });

    function publish(trace, attempt, stage, details = {}) {
        const payload = JSON.stringify({
            ...trace, record: randomUUID(), observed: new Date().toISOString(),
            attempt, stage, action: "", entity: "", ...details
        });
        // A single publisher avoids duplicate records if a collector is copied.
        const collector = collectors.values().next().value;
        collector?.send({ _haAuditTransport: true, topic: auditTopic, qos: 1, retain: false, payload });
    }

    function stopTimer(pending) {
        clearTimeout(pending.timer);
        waiting.delete(pending.attempt);
    }

    RED.hooks.add("onSend.ha-flow-audit", events => {
        const current = running.getStore();
        for (const event of events) {
            const { source } = event;
            // A Function that returns a new object drops our properties. Continue its own route.
            if (current && !event.msg._haFlowAudit && !isTransport(event.msg) && source.id === current.nodeId) {
                const path = [...current.trace.path];
                path[path.length - 1] = { ...path.at(-1), rebuilt: true };
                event.msg = { ...event.msg, _haFlowAudit: { ...current.trace, path }, _haAuditHop: current.hop };
            }
            const { msg } = event;
            const pending = waiting.get(msg._haAuditHop);
            if (pending && source.id === pending.nodeId && !pending.endpoint) {
                pending.forwarded = true;
                stopTimer(pending);
            }
        }
    });

    RED.hooks.add("onReceive.ha-flow-audit", ({ destination, msg }) => {
        const owner = collector();
        const node = destination.node;
        const follow = hop => running.enterWith(msg._haFlowAudit && !isTransport(msg)
            ? { nodeId: node.id, trace: msg._haFlowAudit, hop } : undefined);
        follow();
        if (!owner || isTransport(msg)) return;
        const output = OUTPUTS.has(node.type);
        if (node.type !== "api-call-service" && owner.scope !== "full" && !(output && owner.scope === "outputs")) return;
        if (node.type.startsWith("ha-flow-audit")) return;
        const origin = describe(node.id);
        const trace = msg._haFlowAudit || {
            id: msg._msgid || randomUUID(), started: new Date().toISOString(),
            origin, topic: "", trigger: { kind: "other", label: origin.name }, path: [origin], omitted: 0
        };
        const attempt = randomUUID();
        const outputTopic = node.type === "mqtt out" ? String(node.topic || msg.topic || "").slice(0, 256) : "";
        if (outputTopic === auditTopic) return;
        const pending = { attempt, trace, owner, nodeId: node.id, endpoint: output,
            details: { called: new Date().toISOString(), outputType: node.type, outputTopic },
            previousCall: msg._haFlowAuditCall };
        if (owner.values && node.type === "mqtt out") pending.details.outputValue = summarize(msg.payload, outputTopic);
        msg._haAuditHop = attempt;
        follow(attempt);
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
            publish(trace, attempt, "error", { ...details, error: describeError(error) });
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
            ...details, context: typeof call.context === "string" ? call.context : undefined, action: call.domain + "." + call.service, target,
            entity: Object.values(target).flat().join(", ")
        });
    });

    RED.nodes.registerType("ha-flow-audit-collector", function (config) {
        RED.nodes.createNode(this, config);
        this.scope = ["full", "outputs"].includes(config.scope) ? config.scope : "ha";
        this.values = config.values === true;
        this.results = config.results === "errors" ? "errors" : "all";
        const seconds = Number(config.timeout);
        this.timeoutMs = Number.isFinite(seconds) && seconds >= 1 && seconds <= 86400 ? seconds * 1000 : 30000;
        rebuild();
        if (!collectors.size) RED.events.on("flows:started", rebuild);
        collectors.add(this);
        // Lets Home Assistant tell a quiet home from a collector that no longer reports.
        const beat = () => {
            if (collector() !== this) return;
            this.send({ _haAuditTransport: true, topic: auditTopic, qos: 1, retain: false, payload: JSON.stringify({
                heartbeat: 1, version, scope: this.scope, results: this.results, values: this.values
            }) });
        };
        // The first one waits for the other nodes to be ready.
        const first = setTimeout(beat, 2000);
        const beats = setInterval(beat, HEARTBEAT_MS);
        first.unref();
        beats.unref();
        this.on("close", () => {
            clearTimeout(first);
            clearInterval(beats);
            collectors.delete(this);
            if (!collectors.size) RED.events.removeListener("flows:started", rebuild);
            for (const pending of waiting.values()) {
                if (pending.owner === this) stopTimer(pending);
            }
        });
    });

    RED.nodes.registerType("ha-flow-audit", function (config) {
        RED.nodes.createNode(this, config);
        rebuild();
        this.on("input", (msg, send, done) => {
            if (!msg._haFlowAudit) return done(new Error("Missing message route"));
            const resolve = (value) => {
                if (!value?.startsWith("msg.")) return value || "";
                const result = RED.util.getMessageProperty(msg, value.slice(4));
                return ["string", "number"].includes(typeof result) ? String(result).slice(0, 256) : "";
            };
            send({
                _haAuditTransport: true, topic: auditTopic, qos: 1, retain: false,
                payload: JSON.stringify({
                    ...msg._haFlowAudit, record: randomUUID(),
                    observed: new Date().toISOString(), action: resolve(config.action) || String(config.name || "").slice(0, 256),
                    entity: resolve(config.entity), stage: config.stage,
                    // Given by a Catch node.
                    ...(config.stage === "error" && msg.error ? { error: describeError(msg.error) } : {})
                })
            });
            done();
        });
    });
};
