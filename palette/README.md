# Home Assistant Flow Audit

Connect one **Audit HA global** collector to **MQTT out** with an empty topic. Choose Home Assistant actions or all Node-RED flows. Choose all results or only errors and missing completions. Set the timeout and deploy. To capture resolved HA targets, use **Activer l’audit des actions** in the collector, including after adding Action nodes.

The full scope includes non-HA branch endings and MQTT output topics. A late completion updates a timed-out attempt in Home Assistant. MQTT payloads and private service parameters are excluded. The manual **ha-flow-audit** node remains available.

See the [integration, upgrade and dashboard guide](https://github.com/gillesvs/nodered2homeassistant).
