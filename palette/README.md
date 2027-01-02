# nodered2homeassistant

```bash
npm install @gillesvs/nodered2homeassistant
```

Trace Node-RED flows and explain them in Home Assistant. This palette is one half of the project: the other is the Home Assistant integration of the same name.

This package replaces `@gillevs/nodered2homeassistant` and `node-red-contrib-home-assistant-flow-audit`. Node types are unchanged, so existing flows keep working. Uninstall the old package first: two of them cannot be installed together.

Connect one **Global HA audit** collector to **MQTT out** with an empty topic. Choose Home Assistant Action nodes, all outputs (HA, MQTT, HTTP) or all Node-RED flows. Choose all results or only errors and missing completions. Set the timeout and deploy. To capture resolved HA targets, use **Enable Action node audit** in the collector, including after adding Action nodes.

The full scope includes non-HA branch endings and MQTT output topics. A late completion updates a timed-out attempt in Home Assistant. Service data is never published. An error keeps the first line of its message, with quoted texts, codes and addresses hidden. The collector also reports every minute that it is alive. A short summary of trigger and MQTT values is published only when **Values** is checked. The **HA audit** node reports any other action in your own words, with or without a Home Assistant entity.

See the [integration, upgrade and dashboard guide](https://github.com/gillesvs/nodered2homeassistant).
