# node-red to home-assistant full audit trail

English | [Français](README.fr.md) | [Deutsch](README.de.md) | [Español](README.es.md)

Follow what acts on your home: Node-RED flows, Home Assistant automations and scripts, or any mix of them. The palette publishes the results of Node-RED over MQTT. The integration reads the automations and scripts by itself. It keeps everything for 7 days by default and provides three cards that answer “why did this light turn on?”.

![Node-RED flow card](docs/why-card.en.png)

## Installation

[![Open in Home Assistant Marketplace or HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=gillesvs&repository=nodered2homeassistant&category=integration)

For automations and scripts only, step 2 and step 5 are enough: neither MQTT nor Node-RED is needed.

1. Connect Node-RED and the MQTT integration of Home Assistant to the same broker. Allow Node-RED to publish to `nodered_audit/v1/records` and Home Assistant to read this topic.
2. In HACS, search for **nodered2homeassistant**, download it and restart Home Assistant. Then add **nodered2homeassistant** in **Devices & services**. If HACS does not find it, first add [this repository](https://github.com/gillesvs/nodered2homeassistant) as a custom repository of type **Integration**. To install by hand, copy `custom_components/nodered2homeassistant` to the `custom_components` folder of your configuration.
3. Install **@gillesvs/nodered2homeassistant** from the Node-RED palette manager. Its nodes appear in the category of the same name. Add a single **Global HA audit** node wired to an **mqtt out** node with an empty topic.
4. In the collector, choose the scope, the filter and the timeout. Click **Enable Action node audit** to capture the service and the resolved targets of Home Assistant Action nodes, then deploy. Use this button again after adding or importing Action nodes. Existing outputs are kept and conflicts are reported.
5. Add the **nodered2homeassistant: audit journal** and **nodered2homeassistant: explain an entity** cards to a dashboard. The integration loads them itself: there is no resource to declare. For a dedicated page, paste [the audit view](dashboard/audit.yaml) into the raw configuration editor of an empty dashboard.

### Node-RED configuration

A single collector, wired to an **mqtt out** node with an empty topic, covers every tab. Your flows stay as they are:

![Node-RED editor with the Global HA audit node wired to an mqtt out node, above an ordinary flow](docs/node-red-flow.en.png)

Double-click the **Global HA audit** node to set its options:

![Options of the Global HA audit node, after a click on Enable Action node audit](docs/node-red-collector.en.png)

| Option | Purpose |
| --- | --- |
| **Scope** | What gives a record: Home Assistant Action nodes (default), all outputs (HA, MQTT, HTTP) or all flows. See [Choose how much to audit](#choose-how-much-to-audit) |
| **Results** | All results (default), or only errors and missing replies |
| **Timeout (s)** | Time without a reply before “No reply”, from 1 to 86,400 seconds (30 by default) |
| **Values** | Records a short summary of the trigger value and the rule followed. Off by default |
| **Enable Action node audit** | Prepares the Action nodes, so that each change can be linked to its call. Deploy afterwards, and click again after adding Action nodes |

To study causes, choose the scope **All outputs** and check **Values**, as in the picture.

### Report any other action: the HA audit node

The global node finds actions by itself, but only those it recognises: Home Assistant Action nodes, MQTT and HTTP. The **HA audit** node, with an input and an output, reports everything else in your own words: a text message, a backup, a device driven over TCP or KNX, a command line. Home Assistant does not need to know this device.

| | Global HA audit | HA audit |
| --- | --- | --- |
| Number | One for the whole of Node-RED | One for each action to report |
| What it reports | The actions it recognises | What you write |
| Filters of the global node | Follows them | Ignores them: always recorded |

It also works without the global node, to follow a few points only.

![Two flows: a text message sent on a water leak, and a garage door driven over TCP, with their HA audit nodes](docs/node-red-report-flow.en.png)

- **Input**: wire it after the action to report its result, beside it to report the request, or after a **Catch** node to report a failure.
- **Output**: wire it to the **mqtt out** node with an empty topic. The output only carries the audit record, not your message: never place this node in the middle of a flow.

![Options of the HA audit node: a description, and no entity](docs/node-red-report-node.en.png)

| Option | Purpose |
| --- | --- |
| **Description** | What the flow does, as free text. Empty: the name of the node |
| **HA entity** | Optional. Only if the action changes an entity of Home Assistant. Separate several entities with commas |
| **Observation** | What happened at this point: request, node reply or error |

**Description** and **HA entity** also accept a property of the message, such as `msg.payload.name`. The node runs nothing: it only reports.

![Journal with the failed text message on the left, and the garage door explained on the right](docs/node-red-report-card.en.png)

- **Without an entity**, as for the text message, the action appears in the journal with its whole route, under the event type **Reported actions**.
- **With an entity**, as for the garage door, it can also explain a change in the other card. The link stays “Likely”: the command did not go through Home Assistant, which cannot prove it.

The cards and the palette are in French or English. The cards follow the language of Home Assistant, the palette that of the Node-RED editor.

## Audit journal

![Node-RED audit journal card](docs/journal-card.en.png)

`custom:nodered-audit-card` browses the whole history, whatever its size:

- **Period**: 24 hours, 7 days, 30 days or two dates. Tap a bar of the chart to zoom in on that day, then on those hours.
- **Filters**: room or whole floor, engine (Node-RED, automations, scripts or mixed), event type, origin (MQTT, HTTP, Home Assistant, inject), flow, result and free search. Each choice shows how many events match.
- **Calendar**: the “Calendar” view replaces the chart with a grid of days and two-hour slots. Tap a slot to list its events. Red slots contain a problem.
- **Sequence**: tap an event to see how it unfolded, from its origin to the home, with the time of each step. The arrows move between runs of the same sequence.

![Calendar view](docs/calendar-card.en.png)

“Confirmed change” means that Home Assistant attributes a state change to the call. “No change seen” means that the Action node returned without changing anything, often because the entity was already in the requested state.

Options: `title`, `hours` (24, 168 or 720), `view` (`bars` or `calendar`), `area` (room shown at first), `flow` (flow shown at first), `topics` (see below) and `node_red_url`.

The journal contains the activity of Node-RED, automations and scripts. To explain changes that come from elsewhere too, use the next card.

## Audit explorer, for a large screen

![Audit explorer: rooms over time, who acts, audit trail and detail of one event](docs/explorer.en.png)

`custom:nodered-explorer-card` shows everything side by side on a computer. Put it alone in a view of type **Panel**, on a screen at least 1,000 pixels wide:

- **Where and when**: one line per room, one column per slot of time. Click a cell to list what happened there, a room to keep only this room, or a bar to zoom in. A red cell contains a problem.
- **Who acts**: the share of Node-RED, automations and scripts, and the most active ones. Click one to filter.
- **Audit trail**: time, room, action, author, trigger and result of each event. The up and down arrows of the keyboard move from one event to the next.
- **Detail**: the whole chain drawn like a flow, then each step with its time to the millisecond, the entity, the MQTT topic and the duration. The arrows move between runs of the same sequence.

Options: `title`, `hours` (24, 168 or 720), `area`, `topics` and `node_red_url`.

### Filters of the explorer

It has the filters of the journal, and five more. They all combine:

| Filter | What it keeps |
| --- | --- |
| **Show: Unexplained changes** | State changes that no recorded action explains. See below |
| **Time of day** | Night, morning, afternoon, evening, or your own hours, every day of the period |
| **Person** | What a Home Assistant account started directly, such as a script, and everything that followed |
| **Repeat** | Entities acted on too often: 3 times in 1 minute, 4 times in 10 minutes or 10 times in 1 hour |
| **Duration** | Actions slower than 1 second to 5 minutes, from the trigger to the result or to the first change. Waits asked by the flow, such as a delay node, do not count |

Here, **Night** and **4 times in 10 min** together reveal a garden light that keeps switching on and off:

![Explorer filtered on the night and on repeated actions: a garden light switches on and off six times in ten minutes](docs/explorer-filters.en.png)

### Unexplained changes

![Unexplained changes: rooms over time, origin given by the logbook, and detail of one change](docs/explorer-changes.en.png)

This view compares the logbook of Home Assistant with the recorded actions, and keeps what nothing explains: a wall switch, a vendor app, a dashboard, an internal timer. When the logbook names an account or an automation, it is shown as the origin, and the **Person** filter applies to it. The detail lists the actions recorded in the same room in the two minutes before.

It covers what can be acted on: lights, switches, covers, locks, alarm, climate, fans, valves, media players, vacuums, sirens, humidifiers and input booleans, not sensors. It goes back as far as the recorder of Home Assistant, 10 days by default, and does not include entities excluded from it.

### Rooms

Rooms and floors are the areas of Home Assistant, set on the entity or on its device. An event belongs to the rooms of the entities it targeted or changed. “No room” gathers the others: entities without an area, messages and backups. Direct MQTT commands follow the entity that Home Assistant knows through MQTT discovery, as with Zigbee2MQTT. For the others, tie their topics to an entity with the `topics` option.

## Explain an entity

`custom:nodered-flow-card` starts from an entity. Four filters help you find it:

- **Room**: one room or a whole floor. Only rooms with an action in the period are listed.
- **Family**: lights, switches, covers, alarm, and so on. Only families with an action in the period are listed. It also narrows the timeline and the list.
- **Engine**: what Node-RED, an automation, a script or a mix of them did.
- **Entity or topic**: type part of a name, a room or an identifier, without accents and in any order. The most active entities come first. Entities without any action also appear once you type.

The timeline shows when each entity was active and when an action was made. Tap a row to isolate the entity. Tap an event to see its route: trigger, branches taken, waits, action and resulting change. Each state change carries a level of confidence:

| Level | Meaning |
| --- | --- |
| Certain | Home Assistant attributes the change to the action (same context) |
| Likely | An action targeted the entity at the same moment, without proof. This is the case of direct MQTT commands |
| No action seen | The card asks the logbook: user or unknown origin |

For Node-RED, a certain link needs palette 0.4 or later, a new click on **Enable Action node audit**, then a deployment.

| Option | Purpose |
| --- | --- |
| `family` | Family shown at first, as a domain: `light`, `cover`… Empty: all |
| `area` | Room shown at first, as the identifier of an area. Empty: all |
| `entity` | Entity shown at first. Empty: all |
| `hours` | Period: 1, 6, 24 or 168 |
| `topics` | For entities without MQTT discovery. Command topics by entity, to link direct MQTT commands. Example: `light.hallway: [zigbee2mqtt/hallway/set]` |
| `node_red_url` | Adds a link to the node in the editor |
| `max_lanes` | Number of timeline rows (8) |
| `tolerance` | Gap accepted for a likely link, in seconds (5) |

## Automations, scripts and mixed flows

The integration follows every automation and script. Each action gives one record, with its trigger, the conditions, the branch taken, the waits, the scripts called on the way and the changes it caused. The action appears within seconds, even when the automation then waits for an hour.

When one engine starts another, the detail shows the whole chain, for example Node-RED, then a script, then an automation. The link is never guessed: it follows the contexts of Home Assistant.

| From | To | Link |
| --- | --- | --- |
| Node-RED (Action node) | Script or automation called, or automation triggered by the change | Yes, with the Action node audit enabled |
| Automation or script | Node-RED flow started by a state change or an event | Yes, with palette 0.7 or later |
| Either | The other, through an MQTT message or a webhook | No: these messages carry no context. Both runs appear separately |

Limits:

- An automation written in YAML without an `id`, or with `stored_traces: 0`, has no trace: only its trigger and its actions are recorded.
- A run stopped by its conditions, or that makes no action, is not recorded unless it fails.
- In a loop, only the last 20 passes of each step are certain to be seen.
- Action data and templates are never kept. Error messages are, without the value that caused them.

The option **Follow Home Assistant automations and scripts** turns this off.

## Alerts and health

Each error or missing reply fires the event `nodered2homeassistant_problem`. Use it to send a notification:

```yaml
triggers:
  - trigger: event
    event_type: nodered2homeassistant_problem
    event_data:
      stage: error
actions:
  - action: notify.notify
    data:
      message: "{{ trigger.event.data.flow }}, {{ trigger.event.data.name }}: {{ trigger.event.data.error }}"
```

The event also gives `stage` (`error` or `timeout`), `engine`, `action`, `entities`, `topic`, `observed` and `record`. The same sequence fires at most one event per minute, and what reacts to the event never fires another one.

- **Cause of an error**: the record keeps the first line of the message given by Node-RED. Quoted texts, codes, email addresses, long identifiers and the end of web addresses are hidden, but a message written in an unusual way may still hold a private word.
- **Silent collector**: `binary_sensor.node_red_audit_collector` turns off when the collector has sent nothing for about three minutes, and the cards say so. It needs palette 0.13 and stays “unknown” until the first report. If you stop using Node-RED, disable this sensor and reload the integration.
- **Full disk**: records that cannot be written stay in memory, up to 5,000, and are written as soon as possible. A restart loses them.
- **Diagnostics**: the menu of the integration, in **Devices & services**, downloads a file with versions and counts, without any name or value.

## History

The options of the integration set how long records are kept, from 1 to 90 days. They are stored in `nodered2homeassistant.db`, next to your configuration, with a cap of 200,000 records. Home Assistant backups include this file: writes pause during the copy, then resume without loss. Removing the integration also deletes this history. Only administrators can read it, as for the traces of Home Assistant: the cards show a message to other users. `sensor.node_red_audit`, visible to everyone, only gives the number of records over 24 hours.

## Upgrade

- **From 0.12**: update the integration and the palette, restart both, then reload the pages. MQTT commands received from then on are linked to their entity through MQTT discovery. Errors now carry their cause.
- **From 0.11**: the npm package moves from `@gillevs` to `@gillesvs`, to fix a typo in the name. In the Node-RED user directory (`/data` with Docker), run the commands below, then restart Node-RED and reload the editor. Your flows do not change: the node types are the same. Remove the old package first: both cannot be installed together. The Home Assistant integration has not changed.

  ```bash
  npm uninstall @gillevs/nodered2homeassistant
  npm install @gillesvs/nodered2homeassistant
  ```
- **From 0.10.1**: update the integration, restart, then reload the page. The first start takes a little longer, to prepare the database for faster cards. The palette has not changed.
- **From 0.9.1**: update the integration, restart, then reload the page. The palette has not changed. The database is converted at startup: you cannot go back to 0.9 afterwards without deleting `nodered2homeassistant.db`. To try the large card, add a view of type **Panel** with `custom:nodered-explorer-card`.
- **From 0.9.0**: update the integration, restart, then reload the page. The history is now for administrators only, and `sensor.node_red_audit` no longer has a `records` attribute. The palette has not changed.
- **From 0.8**: update the integration and the palette, restart both, then reload the pages. Your **HA audit** nodes keep working as they are: **HA action** is now called **Description**, and **Target** is called **HA entity**.
- **From 0.7**: update the integration, restart, then reload the page. The palette has not changed.
- **From 0.6**: update the integration and restart. Automations and scripts are followed from then on. Update the palette too, to link automations to the Node-RED flows they start. The database is converted at startup: you cannot go back to 0.6 afterwards without deleting `nodered2homeassistant.db`. If you add MQTT later, reload the integration.
- **From 0.5**: the npm package becomes `@gillesvs/nodered2homeassistant`. In the Node-RED user directory (`/data` with Docker), run the commands below, then restart Node-RED. Your flows do not change: the node types are the same. The palette manager cannot do this swap, because it refuses to remove nodes that are in use.

  ```bash
  npm uninstall node-red-contrib-home-assistant-flow-audit
  npm install @gillesvs/nodered2homeassistant
  ```

  In Home Assistant, the integration takes its new name by itself. History, settings, sensor and dashboards are kept. Reload the page if the “Calendar” view does not appear.
- **From 0.4**: update the integration and restart. The database is converted at startup. You cannot go back to 0.4 afterwards without deleting `nodered2homeassistant.db`. Since 0.4, only the languages of the palette have changed.
- **From 0.3**: update the integration and the palette, restart, then click **Enable Action node audit** and deploy. The 100 existing records are imported. The state of `sensor.node_red_audit` becomes the number of records over 24 hours.
- **From 0.1 or 0.2**: the Home Assistant domain becomes `nodered2homeassistant`. Back up your configuration, remove the old **Node-RED Flow Audit** entry of the `nodered_audit` domain, install the new integration and add it from **Devices & services**. After a manual installation, also delete the old `custom_components/nodered_audit` folder. Existing records are imported. The MQTT topic and the manual audit node stay compatible.

## Choose how much to audit

| Scope | All results | Errors and missing replies |
| --- | --- | --- |
| Home Assistant Action nodes (default) | One record per Action node call | Reported error or timeout on an Action node |
| All outputs | One record per Action node call, MQTT publication or HTTP request | Error or timeout on these outputs |
| All Node-RED flows | Finished branches, MQTT outputs and Action nodes | Reported errors and processing without a visible end before the timeout |

A route starts at the first sender that can be observed. Each record holds the path and the type of output. For MQTT, it holds the source topic when the input is MQTT, and the target topic when the output is MQTT. The real consumer of an MQTT message may be Home Assistant, another service or nobody.

Service data is never published. Neither is the message body, unless **Values** is checked: a summary of at most 6 simple fields is then kept, without those whose name suggests a code, a key or a password. The audit topic is reserved for carrying results. Changes of `sensor.node_red_audit` are ignored to avoid a loop. If you rename this sensor, exclude it from your triggers.

The palette observes deliveries on wires and the completions that nodes report. In full mode, an intermediate step that passes the message on lets the next branch produce its record. A filter that ends the processing without passing anything on can also produce one. A node that builds a new message, such as a Function with `return {payload: …}`, keeps its trace: the step is then marked “trace rebuilt”. A node that groups several messages may attach the result to the last one received. A source event that delivers no message cannot be observed.

The timeout goes from 1 second to 24 hours (30 seconds by default). “No reply” means that the runtime saw neither an intermediate delivery nor an end in time. Some nodes wait for a long time or never report their end: choose the timeout accordingly. A late reply corrects the same attempt, even in problems-only mode. The reply of a node does not prove the physical state of a device.

The Home Assistant scope does not build routes that have no wired path to an Action node or a manual audit. When the configuration contains dynamic links, subflows or Catch/Complete nodes, it keeps following the wires to preserve origins across tabs. Only HA calls then produce a record automatically. Full mode observes the wires of all active tabs.

Each route is limited to its origin and its last 63 steps. The manual **HA audit** node remains available to add explicit observations, whatever the global filter.

## Compatibility

Node-RED 3.1 or later and Node.js 18 or later, with a Node.js version supported by your palettes. Version 0.10 was tested with Home Assistant 2026.10.4, version 0.9 with Node-RED 5.0.12, and version 0.6 with `node-red-contrib-home-assistant-websocket` 0.89.1. Tests: `node --test tests/*.test.js`, then `pip install -r tests/requirements.txt` and `python -m pytest`.

<a href="https://www.buymeacoffee.com/roan7dxbbb"><img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me a Coffee" width="174" height="41"></a>

[Support this project](https://www.buymeacoffee.com/roan7dxbbb)
