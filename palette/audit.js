const { randomUUID } = require("node:crypto");

module.exports = function (RED) {
    // At delivery, Node-RED has already cloned messages for parallel wires.
    RED.hooks.add("preDeliver.ha-flow-audit", (event) => {
        const { msg, source, destination } = event;
        if (!source?.id || !destination?.id) return;
        function describe(id) {
            const node = RED.nodes.getNode(id);
            return {
                id, flow: node?.z || "", type: node?.type || "unknown",
                name: String(node?.name || node?.type || id).slice(0, 120)
            };
        }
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
