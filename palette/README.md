# Home Assistant Flow Audit

Connect one **Audit HA global** collector to **MQTT out** with an empty topic. Open the collector, choose **Activer l’audit des actions**, save and deploy. Run the command again after importing or adding Action nodes. Existing output properties are preserved.

The collector tracks the route to each Home Assistant Action node, including terminal nodes. Each attempt has its own ID, shared by its request and its completion or reported error. Successful calls report the resolved service and target identifiers using the output properties of `node-red-contrib-home-assistant-websocket` 0.87.0. A missing completion means the outcome is unknown. The manual **ha-flow-audit** node is also available for custom observations.

See the [integration and dashboard setup](https://github.com/gillesvs/nodered2homeassistant).
