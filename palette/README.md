# Home Assistant Flow Audit

Connect an **ha-flow-audit** node in parallel with a Home Assistant action and wire its output to MQTT out with an empty topic. Configure the service, target and observation stage. The companion Home Assistant integration subscribes to the same broker and displays the route, including the original node and MQTT topic when available.

See the [integration and dashboard setup](https://github.com/gillesvs/nodered2homeassistant).
