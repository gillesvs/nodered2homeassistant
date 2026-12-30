# Home Assistant Flow Audit

Connect one **Global HA audit** collector to **MQTT out** with an empty topic. Choose Home Assistant actions, all outputs (HA, MQTT, HTTP) or all Node-RED flows. Choose all results or only errors and missing completions. Set the timeout and deploy. To capture resolved HA targets, use **Enable action audit** in the collector, including after adding Action nodes.

The full scope includes non-HA branch endings and MQTT output topics. A late completion updates a timed-out attempt in Home Assistant. Service data is never published. A short summary of trigger and MQTT values is published only when **Values** is checked. The manual **ha-flow-audit** node remains available.

See the [integration, upgrade and dashboard guide](https://github.com/gillesvs/nodered2homeassistant).
