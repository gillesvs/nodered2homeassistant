// Two cards on the same audit history:
// - nodered-flow-card explains the changes of an entity,
// - nodered-audit-card filters the whole history and replays each Node-RED sequence.

const DOMAIN = "nodered2homeassistant";
const PERIODS = [[1, "1 h"], [6, "6 h"], [24, "24 h"], [168, "7 j"]];
const INACTIVE = new Set(["off", "unavailable", "unknown", "closed", "locked", "disarmed", "idle", "standby", "not_home", "docked", "paused"]);
const PASSIVE = new Set(["link in", "link out", "link call", "junction", "debug"]);
const STAGES = { requested: "Demandé", returned: "Exécuté", error: "Erreur", timeout: "Sans retour" };
const VERBS = {
    turn_on: "Activer", turn_off: "Désactiver", toggle: "Basculer", open_cover: "Ouvrir", close_cover: "Fermer",
    stop_cover: "Arrêter", lock: "Verrouiller", unlock: "Déverrouiller", alarm_trigger: "Déclencher",
    alarm_disarm: "Désarmer", alarm_arm_away: "Armer", alarm_arm_home: "Armer", alarm_arm_night: "Armer",
    set_temperature: "Régler", press: "Appuyer sur", play_media: "Lire sur", media_stop: "Arrêter",
};
// The palette colours of the Node-RED editor, so that a route looks like the flow it comes from.
const NODE_COLOURS = [
    [/^mqtt/, "#d8bfd8"], [/^(http|websocket|tcp|udp)/, "#e7e7ae"], [/^inject/, "#a6bbcf"], [/^function/, "#fdd0a2"],
    [/^(switch|change|range|template)/, "#e2d96e"], [/^(delay|trigger)$/, "#e6e0f8"], [/^(catch|status|complete)/, "#e49191"],
    [/^(api-|server-|ha-|poll-|trigger-state)/, "#7fd0f5"], [/^subflow/, "#ddaa99"],
];
const BATCH = 60;

/* Pure logic, covered by tests/card.test.js */

export const seconds = value => (typeof value === "number" ? value : Date.parse(value) / 1000);
export const isActive = state => !!state && !INACTIVE.has(state) && !(Number(state) === 0);

/** A clear contradiction, such as turn_off followed by "on", rules a cause out. */
export function contradicts(action, state) {
    const service = (action || "").split(".")[1] || "";
    if (/^(turn_off|close_cover|lock)$/.test(service)) return isActive(state);
    if (/^(turn_on|open_cover|unlock)$/.test(service)) return ["off", "closed", "locked"].includes(state);
    return false;
}

/** Turn the compact history of Home Assistant into state changes. */
export function toChanges(entity, history) {
    const changes = [];
    let from;
    for (const point of history || []) {
        if (from !== undefined && point.s !== from) changes.push({ entity, at: point.lc ?? point.lu, from, to: point.s });
        from = point.s;
    }
    return changes;
}

/**
 * Find what caused each change.
 * "proven": Home Assistant gave the change the same context as the Node-RED call.
 * "probable": an action on this entity, at the right time, with no contradiction.
 * An action explains one change of an entity at most, so that it never hides another origin.
 */
export function explain(changes, records, topics = [], tolerance = 5) {
    const used = new Set();
    return [...changes].sort((a, b) => a.at - b.at).map(change => {
        const proven = records.find(r => (r.effects || []).some(
            e => e.entity === change.entity && Math.abs(e.at - change.at) < 1 && e.new === change.to));
        if (proven) return { ...change, level: "proven", record: proven };
        let best;
        for (const record of records) {
            if (record.stage === "error" || used.has(record)) continue;
            if ((record.effects || []).some(e => e.entity === change.entity)) continue;
            if (!(record.entities || []).includes(change.entity) && !topics.includes(record.outputTopic)) continue;
            const called = seconds(record.called || record.observed) - (record.called ? 0.5 : tolerance);
            if (change.at < called || change.at > seconds(record.observed) + tolerance) continue;
            if (contradicts(record.action, change.to)) continue;
            if (!best || seconds(record.observed) > seconds(best.observed)) best = record;
        }
        if (!best) return { ...change, level: "none" };
        used.add(best);
        return { ...change, level: "probable", record: best };
    });
}

/** Periods during which an entity was active, as [start, end] in seconds. */
export function activePeriods(history, start, end) {
    const periods = [];
    (history || []).forEach((point, i, all) => {
        if (!isActive(point.s)) return;
        const from = Math.max(start, point.lc ?? point.lu);
        const to = Math.min(end, all[i + 1] ? all[i + 1].lc ?? all[i + 1].lu : end);
        const last = periods.at(-1);
        if (last && from - last[1] < 0.001) last[1] = to;
        else if (to > from) periods.push([from, to]);
    });
    return periods;
}

/** The busiest entities and MQTT topics of the period. */
export function lanes(records, max) {
    const found = new Map();
    for (const record of records) {
        const keys = new Set([...(record.entities || []), ...(record.effects || []).map(e => e.entity)]);
        const list = keys.size ? [...keys].map(id => ["entity", id]) : record.outputTopic ? [["topic", record.outputTopic]] : [];
        for (const [kind, id] of list) {
            const lane = found.get(id) || { kind, id, records: [] };
            lane.records.push(record);
            found.set(id, lane);
        }
    }
    return [...found.values()].sort((a, b) => b.records.length - a.records.length || a.id.localeCompare(b.id)).slice(0, max);
}

export function duration(value) {
    if (value < 60) return `${value < 10 ? value.toFixed(1).replace(".", ",") : Math.round(value)} s`;
    if (value < 3600) return `${Math.round(value / 60)} min`;
    const hours = Math.floor(value / 3600);
    const minutes = Math.round((value % 3600) / 60);
    return `${hours} h${minutes ? ` ${minutes} min` : ""}`;
}

/** Steps worth showing: links and debug nodes only carry the message. */
export function visibleSteps(path) {
    return path.map((step, i) => ({ ...step, wait: i ? ((step.at ?? 0) - (path[i - 1].at ?? 0)) / 1000 : 0 }))
        .filter((step, i, all) => {
            if (i === 0 || i === all.length - 1 || !PASSIVE.has(step.type)) return true;
            all[i + 1].wait += step.wait;
            return false;
        });
}

const STEPS = [300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 259200, 604800, 1209600];

/** Edges of about twelve bars, aligned on the local clock so that each bar has a readable name. */
export function chartEdges(start, end) {
    const step = STEPS.find(value => (end - start) / value <= 12.5) || Math.ceil((end - start) / 12 / 86400) * 86400;
    const at = new Date(start * 1000);
    at.setHours(0, 0, 0, 0);
    const edges = [start];
    for (let i = 0; i < 5000; i++) {
        // Days can last 23 or 25 hours: let the calendar count them.
        if (step >= 86400) at.setDate(at.getDate() + step / 86400);
        else at.setTime(at.getTime() + step * 1000);
        const value = at.getTime() / 1000;
        if (value >= end) break;
        if (value > start) edges.push(value);
    }
    return { step, edges: [...edges, end] };
}

/** Steps of a run in three columns: origin, Node-RED, home. With the time of each one. */
export function sequenceSteps(record) {
    const started = seconds(record.started);
    const steps = visibleSteps(record.path);
    return steps.map((step, i) => ({
        ...step, time: started + (step.at ?? 0) / 1000,
        column: i === 0 ? 1 : i === steps.length - 1 && (record.action || record.outputType) ? 3 : 2,
    }));
}

/* Rendering. Audit data comes from MQTT: it is only ever written as text, never as HTML. */

function h(tag, props = {}, ...children) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (value === undefined || value === false) continue;
        if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
        else if (key === "style") Object.entries(value).forEach(([k, v]) => element.style.setProperty(k, v));
        else element.setAttribute(key, value === true ? "" : value);
    }
    element.append(...children.flat().filter(child => child !== undefined && child !== null && child !== false && child !== ""));
    return element;
}

const CSS = `
:host { display: block; }
ha-card { display: block; padding: 16px; color: var(--primary-text-color); overflow: hidden; }
* { box-sizing: border-box; }
button, select { font: inherit; color: inherit; }
button { background: none; border: 0; padding: 0; text-align: left; cursor: pointer; }
:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: 4px; }
.top { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; justify-content: space-between; }
h2 { font-size: 20px; font-weight: 500; line-height: 1.25; margin: 0; }
h3 { font-size: 16px; font-weight: 500; line-height: 1.35; margin: 0; overflow-wrap: anywhere; }
.periods { display: flex; border: 1px solid var(--divider-color); border-radius: 8px; }
.periods button { min-height: 36px; padding: 0 12px; font-size: 14px; }
.periods button[aria-pressed="true"] { background: var(--primary-color); color: var(--text-primary-color, #fff); border-radius: 7px; }
.filters { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; margin: 12px 0 8px; font-size: 14px; }
select { flex: 1 1 180px; min-width: 0; min-height: 40px; padding: 0 8px; background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 8px; }
label.check { display: flex; gap: 8px; align-items: center; min-height: 40px; cursor: pointer; }
input[type=checkbox] { width: 18px; height: 18px; accent-color: var(--primary-color); }
.note { font-size: 14px; line-height: 1.45; color: var(--secondary-text-color); margin: 8px 0 0; }
.note.problem { color: var(--error-color); }

.lane { display: block; width: 100%; padding: 5px 0; }
.lane .name { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; line-height: 18px; }
.lane .name span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lane .name span:last-child { color: var(--secondary-text-color); flex: none; }
.track { position: relative; height: 18px; margin-top: 2px; background: var(--secondary-background-color); border-radius: 3px; }
.focus .track { height: 44px; }
.on { position: absolute; top: 0; bottom: 0; min-width: 1px; background: var(--state-light-active-color, var(--state-active-color, #f5b82e)); opacity: .6; }
.mark { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--primary-text-color); }
.mark.error, .mark.timeout { width: 4px; margin-left: -2px; background: var(--error-color); }
.mark.timeout { background: var(--warning-color); }
.mark.none { background: none; border-left: 2px dotted var(--secondary-text-color); }
.mark.chosen { width: 4px; margin-left: -2px; top: -4px; bottom: -4px; border: 0; background: var(--primary-color); }
.axis { position: relative; height: 18px; font-size: 12px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
.axis span { position: absolute; transform: translateX(-50%); }
.legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--secondary-text-color); margin-top: 4px; }
.legend i { display: inline-block; position: relative; width: 12px; height: 12px; margin-right: 6px; vertical-align: -2px; background: var(--secondary-background-color); }
.legend i > * { left: 50%; }
.legend i > .on { left: 0; right: 0; }

.why { margin: 16px -16px 0; padding: 16px; background: var(--secondary-background-color); }
.why header { display: flex; justify-content: space-between; gap: 12px; }
.close { flex: none; width: 40px; height: 40px; margin: -8px -8px 0 0; text-align: center; font-size: 22px; line-height: 40px; }
.why .note:not(.problem), .run .note:not(.problem), .why .aside { color: var(--primary-text-color); }
.route { margin: 16px 0 0; padding: 0; list-style: none; }
.route li { position: relative; display: grid; grid-template-columns: minmax(0, 11fr) minmax(0, 9fr); gap: 0 12px; align-items: center; padding-bottom: 18px; }
.route li:last-child { padding-bottom: 0; }
.route li:not(:last-child)::after { content: ""; position: absolute; left: 24px; bottom: 0; height: 18px; border-left: 3px solid #999; }
.node { position: relative; z-index: 1; min-height: 34px; padding: 6px 10px; border: 1px solid #999; border-radius: 5px; color: #222; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
.route li:not(:last-child) .node::after, .route li:not(:first-child) .node::before { content: ""; position: absolute; left: 20px; width: 10px; height: 10px; background: #d9d9d9; border: 1px solid #999; border-radius: 3px; }
.route li:not(:last-child) .node::after { bottom: -6px; }
.route li:not(:first-child) .node::before { top: -6px; }
.aside { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
.aside b { font-weight: 500; color: var(--primary-text-color); }
.wait { grid-column: 1 / -1; position: relative; padding: 0 0 10px 40px; margin-top: -8px; font-size: 13px; color: var(--primary-text-color); }
.wait::before { content: ""; position: absolute; left: 24px; top: -4px; bottom: 0; border-left: 3px dotted #999; }
.more { min-height: 34px; padding: 0 10px; border: 1px dashed #999; border-radius: 5px; font-size: 14px; }
.node.effect { background: var(--card-background-color); color: var(--primary-text-color); border-color: var(--primary-color); }
.node.failed { background: var(--card-background-color); color: var(--error-color); border-color: var(--error-color); }
.link { display: inline-flex; align-items: center; min-height: 40px; margin-top: 8px; color: var(--primary-color); font-size: 14px; }

.list { margin: 12px 0 0; padding: 0; list-style: none; }
.list li + li { border-top: 1px solid var(--divider-color); }
.row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0 12px; width: 100%; padding: 10px 0; align-items: baseline; }
.row time { font-size: 13px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
.row .what { font-size: 15px; line-height: 20px; overflow-wrap: anywhere; }
.row .cause { font-size: 13px; line-height: 18px; color: var(--secondary-text-color); overflow-wrap: anywhere; }
.row .tag { font-size: 13px; }
.row[aria-expanded="true"] .what { color: var(--primary-color); }
.tag.error { color: var(--error-color); }
.tag.timeout { color: var(--warning-color); }
.load { min-height: 44px; color: var(--primary-color); font-size: 14px; }
ha-card { container-type: inline-size; }

.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.fields label { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 13px; color: var(--secondary-text-color); }
.fields select, .fields input { flex: none; width: 100%; min-width: 0; min-height: 44px; padding: 0 8px; font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 8px; }
.fields .set { border-color: var(--primary-color); border-width: 2px; }
.fields .wide { grid-column: 1 / -1; }
.chart { display: flex; gap: 3px; margin-top: 16px; }
.chart button { flex: 1 1 0; min-width: 0; }
.chart .plot { display: flex; flex-direction: column; justify-content: flex-end; height: 72px; border-bottom: 1px solid var(--secondary-text-color); }
.chart .plot i { display: block; background: var(--primary-color); }
.chart .plot i.bad { background: var(--error-color); }
.chart .tick { display: block; height: 18px; font-size: 12px; line-height: 18px; text-align: center; white-space: nowrap; color: var(--secondary-text-color); }
.bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0 16px; min-height: 44px; font-size: 14px; }
.bar button { min-height: 44px; color: var(--primary-color); }
.day { margin: 12px 0 0; font-size: 14px; font-weight: 500; }
.run { margin: 0 0 12px; padding: 12px; background: var(--secondary-background-color); border-radius: 8px; }
.pager { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; text-align: center; font-size: 14px; line-height: 20px; }
.pager button { flex: none; width: 44px; height: 44px; border: 1px solid var(--divider-color); border-radius: 8px; background: var(--card-background-color); text-align: center; font-size: 20px; }
.pager button:disabled { opacity: .4; cursor: default; }
.pager small { display: block; font-size: 13px; }
.lanes3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.lanes3.head { font-size: 13px; font-weight: 500; }
.lanes3.step { padding: 8px 0; border-top: 1px dashed var(--secondary-text-color); margin-top: 8px; padding-bottom: 0; }
.lanes3 .node { padding: 6px 8px; font-size: 13px; line-height: 18px; }
.lanes3 .info { padding-top: 4px; font-size: 12px; line-height: 16px; overflow-wrap: anywhere; }
@container (min-width: 620px) {
    .fields { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .lane { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 12px; align-items: center; }
    .lane .name { display: block; }
    .lane .name span { display: block; }
    .axis, .legend { margin-left: 192px; }
    .focus .lane { display: block; }
    .focus .axis, .focus .legend { margin-left: 0; }
    .route { max-width: 560px; }
}`;

class NodeRedFlowCard extends HTMLElement {
    static getConfigForm() {
        return {
            schema: [
                { name: "title", selector: { text: {} } },
                { name: "entity", selector: { entity: {} } },
                { name: "hours", selector: { select: { mode: "dropdown", options: PERIODS.map(([value, label]) => ({ value: String(value), label })) } } },
                { name: "max_lanes", selector: { number: { min: 1, max: 20, mode: "box" } } },
                { name: "node_red_url", selector: { text: { type: "url" } } },
                { name: "topics", selector: { object: {} } },
            ],
            computeLabel: field => ({
                title: "Titre", entity: "Entité à expliquer (vide : toutes)", hours: "Période affichée",
                max_lanes: "Nombre de lignes", node_red_url: "Adresse de Node-RED", topics: "Topics MQTT par entité",
            })[field.name],
            computeHelper: field => ({
                node_red_url: "Ajoute un lien vers le nœud dans l’éditeur.",
                topics: "Exemple : light.salon: [zigbee2mqtt/salon/set]",
            })[field.name],
        };
    }

    static getStubConfig() { return { hours: 24 }; }
    getCardSize() { return 8; }
    getGridOptions() { return { columns: "full", min_columns: 6 }; }

    setConfig(config) {
        for (const [entity, topics] of Object.entries(config.topics || {})) {
            if (!Array.isArray(topics)) throw new Error(`topics : ${entity} attend une liste`);
        }
        this._config = { max_lanes: 8, tolerance: 5, ...config };
        this._hours = Number(config.hours) || 24;
        this._focus = config.entity || "";
        this._problems = false;
        this._selected = undefined;
        this._shown = BATCH;
        if (this._hass && this.isConnected) this._load();
    }

    set hass(hass) {
        const first = !this._hass;
        this._hass = hass;
        if (first && this.isConnected) this._start();
    }

    connectedCallback() { if (this._hass) this._start(); }

    disconnectedCallback() {
        clearTimeout(this._timer);
        this._subscription?.then(stop => stop()).catch(() => {});
        this._subscription = undefined;
    }

    _start() {
        if (!this.shadowRoot) this.attachShadow({ mode: "open" });
        this._load();
        if (this._subscription) return;
        this._subscription = this._hass.connection.subscribeMessage(() => this._reloadSoon(), { type: `${DOMAIN}/subscribe` });
        this._subscription.catch(() => { this._subscription = undefined; });
    }

    // Busy flows can publish every second. One refresh every five seconds is enough to read.
    _reloadSoon() {
        this._timer ??= setTimeout(() => {
            this._timer = undefined;
            if (this.isConnected && !document.hidden) this._load();
        }, 5000);
    }

    async _load() {
        const request = (this._request = {});
        const now = Date.now();
        const end = now / 1000;
        const start = end - this._hours * 3600;
        const topics = this._config.topics?.[this._focus] || [];
        const isTopic = this._focus && !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(this._focus);
        try {
            const query = { type: `${DOMAIN}/records`, start: new Date(start * 1000).toISOString(), limit: 2000 };
            if (isTopic) query.topics = [this._focus];
            else if (this._focus) Object.assign(query, { entity: this._focus, topics });
            if (this._problems) query.stages = ["error", "timeout"];
            const { records, truncated } = await this._hass.callWS(query);
            if (this._request !== request) return;
            for (const record of records) {
                const entity = !record.entities?.length && this._entityOf(record.outputTopic);
                if (entity) record.entities = [entity];
            }
            const found = this._focus
                ? [{ kind: isTopic ? "topic" : "entity", id: this._focus, records }]
                : lanes(records, this._config.max_lanes);
            const ids = found.filter(lane => lane.kind === "entity").map(lane => lane.id);
            const history = ids.length ? await this._hass.callWS({
                type: "history/history_during_period", start_time: query.start, end_time: new Date(now).toISOString(),
                entity_ids: ids, minimal_response: true, no_attributes: true, significant_changes_only: false,
            }).catch(() => ({})) : {};
            if (this._request !== request) return;
            let changes = [];
            if (this._focus && !isTopic && !this._problems) {
                changes = toChanges(this._focus, history[this._focus]);
                // The recorder can exclude an entity. Proven effects still tell the story.
                if (!history[this._focus]) {
                    changes = records.flatMap(r => r.effects || []).filter(e => e.entity === this._focus)
                        .map(e => ({ entity: e.entity, at: e.at, from: e.old, to: e.new }));
                }
                changes = explain(changes, records, topics, this._config.tolerance);
            }
            const used = new Set(changes.map(change => change.record?.record));
            const items = [
                ...changes.map(change => ({ key: `c${change.at}`, at: change.at, change, record: change.record })),
                ...records.filter(r => !used.has(r.record)).map(r => ({ key: r.record, at: seconds(r.observed), record: r })),
            ].sort((a, b) => b.at - a.at);
            if (!this._focus) this._choices = lanes(records, 200).map(lane => lane.id);
            this._data = { start, end, truncated, lanes: found, history, items };
            this._error = undefined;
        } catch (error) {
            if (this._request !== request) return;
            this._error = error?.code === "unknown_command" || error?.code === "not_found"
                ? "L’intégration Node-RED Flow Audit n’est pas chargée. Vérifiez-la dans Appareils et services."
                : `Lecture de l’historique impossible : ${error?.message || error}`;
        }
        this._render();
    }

    /** The entity that the configuration ties to an MQTT topic. */
    _entityOf(topic) {
        return topic && Object.entries(this._config.topics || {}).find(([, topics]) => topics.includes(topic))?.[0];
    }

    /* Words */

    _name(id) { return this._hass.states[id]?.attributes.friendly_name || id; }
    _state(entity, state) {
        const known = this._hass.states[entity];
        try { return known && this._hass.formatEntityState ? this._hass.formatEntityState(known, state) : state; } catch { return state; }
    }
    _time(at, precise) {
        const date = new Date(at * 1000);
        const today = date.toDateString() === new Date().toDateString();
        return date.toLocaleString(this._hass.locale?.language || "fr", {
            ...(today ? {} : this._hours > 24 ? { weekday: "short", day: "numeric" } : { weekday: "short" }),
            hour: "2-digit", minute: "2-digit", ...(precise ? { second: "2-digit" } : {}), hour12: false,
        });
    }
    _names(record) {
        const ids = record.entities?.length ? record.entities : record.entity ? record.entity.split(", ") : [];
        const names = ids.slice(0, 2).map(id => this._name(id)).join(", ");
        return ids.length > 2 ? `${names} et ${ids.length - 2} autres` : names;
    }
    _action(record) {
        if (record.action) {
            const [domain, service] = record.action.split(".");
            const verb = domain === "light" && service === "turn_on" ? "Allumer" : domain === "light" && service === "turn_off" ? "Éteindre" : VERBS[service];
            return `${verb || record.action} ${this._names(record)}`.trim();
        }
        if (record.outputType === "mqtt out") return `Publier ${record.outputValue ? `« ${record.outputValue} » ` : ""}sur ${record.outputTopic || "MQTT"}`;
        if (record.outputType === "http request") return `Requête HTTP ${record.last?.name || ""}`.trim();
        return record.last?.name || record.outputType || "Fin de traitement";
    }
    _trigger(record) {
        const trigger = record.trigger || {};
        // Records from palettes before 0.4 only have a topic.
        const label = trigger.label || record.topic || record.first?.name || "";
        const name = trigger.kind === "ha" ? this._name(label) : label;
        const value = trigger.kind === "ha" && trigger.value ? this._state(label, trigger.value) : trigger.value;
        return value ? `${name}, ${value}` : name;
    }

    /* Parts */

    _render() {
        if (!this.shadowRoot || !this._hass) return;
        const active = this.shadowRoot.activeElement?.dataset?.key;
        const card = h("ha-card", {}, this._header(), this._body());
        this.shadowRoot.replaceChildren(h("style", {}, CSS), card);
        if (active) [...this.shadowRoot.querySelectorAll("[data-key]")].find(e => e.dataset.key === active)?.focus({ preventScroll: true });
    }

    _header() {
        const set = change => () => { Object.assign(this, { _selected: undefined, _shown: BATCH }, change); this._load(); };
        const choices = [...new Set([this._config.entity, this._focus, ...(this._choices || [])].filter(Boolean))]
            .map(id => [id, this._name(id)]).sort((a, b) => a[1].localeCompare(b[1]));
        const select = h("select", { "aria-label": "Entité ou topic", "data-key": "select", onchange: e => set({ _focus: e.target.value })() },
            h("option", { value: "" }, "Toutes les entités"),
            choices.map(([id, name]) => h("option", { value: id, selected: id === this._focus }, name)));
        return h("div", {},
            h("div", { class: "top" },
                h("h2", {}, this._config.title || "Pourquoi c’est arrivé"),
                h("div", { class: "periods", role: "group", "aria-label": "Période" }, PERIODS.map(([hours, label]) =>
                    h("button", { "data-key": `p${hours}`, "aria-pressed": String(hours === this._hours), onclick: set({ _hours: hours }) }, label)))),
            h("div", { class: "filters" }, select,
                h("label", { class: "check" },
                    h("input", { type: "checkbox", "data-key": "problems", checked: this._problems, onchange: e => set({ _problems: e.target.checked })() }),
                    "Anomalies seulement")));
    }

    _body() {
        if (this._error) return h("p", { class: "note problem", role: "alert" }, this._error);
        if (!this._data) return h("p", { class: "note" }, "Lecture de l’historique…");
        const { items, truncated } = this._data;
        if (!items.length) {
            return h("p", { class: "note" }, this._problems ? "Aucune anomalie sur cette période."
                : "Aucun bilan sur cette période. Élargissez la période, ou vérifiez que le nœud Audit HA global est relié à un nœud mqtt out et déployé.");
        }
        return h("div", {}, this._timeline(),
            truncated && h("p", { class: "note" }, "Seuls les 2 000 bilans les plus récents sont affichés. Choisissez une entité ou une période plus courte."),
            this._selected && this._why(), this._list());
    }

    _timeline() {
        const { start, end, history, items } = this._data;
        const left = at => `${Math.min(100, Math.max(0, (at - start) / (end - start) * 100))}%`;
        const chosen = items.find(item => item.key === this._selected);
        const kind = item => item.change?.level === "none" ? "none" : ["error", "timeout"].includes(item.record?.stage) ? item.record.stage : "";
        const rows = this._data.lanes.map(lane => {
            const marks = this._focus ? items : items.filter(item => lane.records.includes(item.record));
            const count = marks.length;
            // The nearest mark is picked, because marks are too thin for a finger.
            const pick = event => {
                if (!this._focus) { Object.assign(this, { _focus: lane.id, _selected: undefined, _shown: BATCH }); this._load(); return; }
                const box = event.currentTarget.querySelector(".track").getBoundingClientRect();
                const at = start + (event.clientX - box.left) / box.width * (end - start);
                if (event.detail) this._choose(marks.reduce((a, b) => Math.abs(b.at - at) < Math.abs(a.at - at) ? b : a));
            };
            return h("button", { class: "lane", "data-key": `l${lane.id}`, onclick: pick, "aria-label": `${this._name(lane.id)}, ${count} événements` },
                h("span", { class: "name" }, h("span", {}, this._name(lane.id)), h("span", {}, `${count} événement${count > 1 ? "s" : ""}`)),
                h("span", { class: "track", style: { display: "block" } },
                    activePeriods(history[lane.id], start, end).map(([from, to]) =>
                        h("span", { class: "on", style: { left: left(from), width: `${(to - from) / (end - start) * 100}%` } })),
                    marks.map(item => h("span", { class: `mark ${item === chosen ? "chosen" : kind(item)}`, style: { left: left(item.at) } }))));
        });
        const step = { 1: 900, 6: 3600, 24: 14400, 168: 86400 }[this._hours] || 14400;
        const offset = new Date(end * 1000).getTimezoneOffset() * 60;
        const ticks = [];
        for (let at = Math.ceil((start - offset) / step) * step + offset; at < end; at += step) {
            const share = (at - start) / (end - start);
            if (share < 0.05 || share > 0.95) continue;
            ticks.push(h("span", { style: { left: left(at) } }, new Date(at * 1000).toLocaleString(this._hass.locale?.language || "fr",
                this._hours > 24 ? { weekday: "short" } : { hour: "2-digit", minute: "2-digit", hour12: false })));
        }
        const sample = (cls, text) => h("span", {}, h("i", {}, h("span", { class: cls })), text);
        return h("div", { class: this._focus ? "focus" : "" }, rows, h("div", { class: "axis", "aria-hidden": "true" }, ticks),
            h("div", { class: "legend" }, sample("on", "actif"), sample("mark", "Node-RED"),
                this._focus && !this._problems && sample("mark none", "autre origine"), sample("mark error", "erreur"), sample("mark timeout", "sans retour")));
    }

    _choose(item) {
        this._selected = this._selected === item.key ? undefined : item.key;
        this._detail = undefined;
        this._allSteps = false;
        this._render();
        if (!this._selected) return;
        const key = this._selected;
        const done = detail => { if (this._selected === key) { this._detail = detail; this._render(); } };
        this.shadowRoot.querySelector(".why")?.scrollIntoView({ block: "nearest" });
        if (item.record) {
            Promise.all([
                this._hass.callWS({ type: `${DOMAIN}/record`, record: item.record.record }),
                // Timing alone can mislead: let the logbook contradict it.
                item.change?.level === "probable" ? this._origin(item.change) : "",
            ]).then(([record, origin]) => done({ record, origin }), () => done({ problem: "Ce bilan n’est plus dans l’historique." }));
        } else {
            this._origin(item.change).then(origin => done({ origin }));
        }
    }

    /** Ask the logbook when Node-RED is not the cause. */
    async _origin(change) {
        const iso = at => new Date(at * 1000).toISOString();
        const events = await this._hass.callWS({
            type: "logbook/get_events", start_time: iso(change.at - 1), end_time: iso(change.at + 1), entity_ids: [change.entity],
        }).catch(() => []);
        const event = events.find(e => e.state === change.to) || {};
        if (event.context_event_type === "automation_triggered" || event.context_domain === "automation") {
            return `l’automatisation Home Assistant « ${event.context_name || event.context_entity_id_name || event.context_entity_id} »`;
        }
        if (event.context_user_id) {
            const person = Object.values(this._hass.states).find(s => s.entity_id.startsWith("person.") && s.attributes.user_id === event.context_user_id);
            return `un appel fait avec le compte ${person ? person.attributes.friendly_name : "d’un utilisateur ou d’un service"}`;
        }
        if (event.context_entity_id) return event.context_entity_id_name || event.context_entity_id;
        return "";
    }

    _why() {
        const item = this._data.items.find(i => i.key === this._selected);
        if (!item) return "";
        const { change } = item;
        const title = change ? `${this._name(change.entity)} passe à « ${this._state(change.entity, change.to)} », ${this._time(change.at, true)}`
            : `${this._action(item.record)}, ${this._time(item.at, true)}`;
        const trust = change && { proven: "Lien certain : Home Assistant attribue ce changement à cet appel Node-RED.",
            probable: "Lien probable : cette action visait l’entité au même moment, sans preuve de Home Assistant." }[change.level];
        return h("section", { class: "why", "aria-live": "polite" },
            h("header", {}, h("h3", {}, title), h("button", { class: "close", "aria-label": "Fermer", onclick: () => this._choose(item) }, "×")),
            trust && h("p", { class: "note" }, trust),
            !this._detail ? h("p", { class: "note" }, "Lecture du parcours…")
                : this._detail.problem ? h("p", { class: "note problem" }, this._detail.problem)
                    : this._detail.record ? [
                        this._detail.origin && h("p", { class: "note problem" }, `Attention, le journal de Home Assistant indique une autre origine : ${this._detail.origin}.`),
                        this._route(this._detail.record, item)]
                        : h("p", { class: "note" }, this._detail.origin
                            ? `Aucune action Node-RED observée. D’après le journal, l’origine est ${this._detail.origin}.`
                            : "Aucune action Node-RED observée, et le journal n’indique pas d’origine. L’appareil a pu changer seul : interrupteur, application du fabricant ou délai interne."));
    }

    _route(record, item) {
        const steps = visibleSteps(record.path);
        const hidden = !this._allSteps && steps.length > 9 ? steps.length - 7 : 0;
        const colour = type => (NODE_COLOURS.find(([test]) => test.test(type)) || [0, "#dddddd"])[1];
        const list = steps.map((step, i) => {
            const first = i === 0;
            const last = i === steps.length - 1;
            const label = first ? this._trigger(record) || step.name : last && (record.action || record.outputType === "mqtt out") ? this._action(record) : step.name;
            const aside = [
                first && h("b", {}, this._time(seconds(record.started), true)),
                label !== step.name && step.name !== step.type && step.name,
                first && record.trigger?.previous && `avant : ${this._state(record.trigger.label, record.trigger.previous)}`,
                step.port !== undefined && `sortie ${step.port + 1}${step.rule ? ` : ${step.rule}` : ""}`,
                step.flowName && step.flow !== steps[i - 1]?.flow && `flux ${step.flowName}`,
                step.rebuilt && "suivi reconstitué (nouveau message)",
            ].filter(Boolean);
            return h("li", {},
                step.wait >= 1 && h("span", { class: "wait" }, `${duration(step.wait)} plus tard`),
                h("span", { class: "node", style: { background: colour(step.type) } }, label),
                h("span", { class: "aside" }, aside.map(text => typeof text === "string" ? h("div", {}, text) : h("div", {}, text))));
        });
        if (hidden) {
            list.splice(3, hidden, h("li", {}, h("button", { class: "more", "data-key": "more", onclick: () => { this._allSteps = true; this._render(); } }, `Afficher ${hidden} étapes`)));
        }
        const effects = record.effects || [];
        const change = item.change;
        const shown = effects.length ? effects : change ? [{ entity: change.entity, at: change.at, old: change.from, new: change.to }] : [];
        for (const effect of shown.slice(0, 8)) {
            list.push(h("li", {}, h("span", { class: "node effect" }, `${this._name(effect.entity)} : ${effect.old ? `${this._state(effect.entity, effect.old)} puis ` : ""}${this._state(effect.entity, effect.new)}`),
                h("span", { class: "aside" }, h("b", {}, this._time(effect.at, true)), h("div", {}, effects.length ? "certain" : "probable"))));
        }
        if (shown.length > 8) list.push(h("li", {}, h("span", { class: "aside" }, `et ${shown.length - 8} autres changements`)));
        if (record.stage === "error" || record.stage === "timeout") {
            list.push(h("li", {}, h("span", { class: "node failed" }, record.stage === "error" ? `Erreur ${record.error || ""}`.trim() : "Aucun retour dans le délai")));
        } else if (!shown.length && record.action) {
            list.push(h("li", {}, h("span", { class: "aside", style: { "grid-column": "1 / -1" } },
                record.context ? "Aucun changement d’état : l’entité était déjà dans cet état, ou l’appareil n’a pas réagi."
                    : "Effet inconnu. Relancez « Activer l’audit des actions » dans le collecteur, puis déployez, pour relier l’appel aux changements.")));
        }
        const base = String(this._config.node_red_url || "").replace(/\/+$/, "");
        const target = record.path.findLast(step => step.flow) || record.path[0];
        return h("div", {}, h("ol", { class: "route" }, list),
            record.omitted > 0 && h("p", { class: "note" }, `${record.omitted} étapes intermédiaires n’ont pas été conservées.`),
            /^https?:\/\//.test(base) && target.flow && h("a", { class: "link", target: "_blank", rel: "noreferrer", href: `${base}/#node/${encodeURIComponent(target.id)}` }, "Ouvrir dans Node-RED"));
    }

    _list() {
        const { items } = this._data;
        const rows = items.slice(0, this._shown).map(item => {
            const { change, record } = item;
            const what = change ? `${this._state(change.entity, change.from)} puis ${this._state(change.entity, change.to)}` : this._action(record);
            const cause = record ? `Déclenché par ${this._trigger(record)}` : "Pas d’action Node-RED observée";
            const tag = change ? { proven: "Certain", probable: "Probable", none: "" }[change.level] : record.stage === "returned" ? "" : STAGES[record.stage];
            return h("li", {}, h("button", { class: "row", "data-key": item.key, "aria-expanded": String(item.key === this._selected), onclick: () => this._choose(item) },
                h("time", {}, this._time(item.at, this._hours <= 6)),
                h("span", {}, h("div", { class: "what" }, what), h("div", { class: "cause" }, cause)),
                h("span", { class: `tag ${change ? "" : record.stage}` }, tag)));
        });
        const rest = items.length - rows.length;
        return h("div", {}, h("ul", { class: "list" }, rows),
            rest > 0 && h("button", { class: "load", "data-key": "load", onclick: () => { this._shown += BATCH; this._render(); } }, `Afficher ${Math.min(rest, BATCH)} événements de plus`));
    }
}

const CATEGORIES = {
    light: "Lumières", switch: "Interrupteurs et prises", alarm_control_panel: "Alarme", cover: "Volets et portails",
    climate: "Chauffage et climatisation", water_heater: "Eau chaude", lock: "Serrures", fan: "Ventilation", valve: "Vannes",
    media_player: "Multimédia", vacuum: "Aspirateur", camera: "Caméras", siren: "Sirène", notify: "Notifications",
    scene: "Scènes", script: "Scripts", automation: "Automatisations", input_boolean: "Entrées virtuelles",
    mqtt: "Commandes MQTT directes", http: "Requêtes HTTP", action: "Actions HA non identifiées", other: "Autres traitements",
};
const KINDS = { mqtt: "MQTT", http: "HTTP", ha: "Home Assistant", inject: "Minuterie ou inject", other: "Autre" };
const RESULTS = { problem: "Anomalies", confirmed: "Changement confirmé", unconfirmed: "Sans changement constaté" };
const NO_FILTER = { category: "", kind: "", flow: "", result: "", search: "" };

class NodeRedAuditCard extends NodeRedFlowCard {
    static getConfigForm() {
        return {
            schema: [
                { name: "title", selector: { text: {} } },
                { name: "hours", selector: { select: { mode: "dropdown", options: [["24", "24 h"], ["168", "7 jours"], ["720", "30 jours"]].map(([value, label]) => ({ value, label })) } } },
                { name: "flow", selector: { text: {} } },
                { name: "node_red_url", selector: { text: { type: "url" } } },
            ],
            computeLabel: field => ({ title: "Titre", hours: "Période affichée", flow: "Flux affiché à l’ouverture", node_red_url: "Adresse de Node-RED" })[field.name],
            computeHelper: field => ({ flow: "Nom de l’onglet Node-RED. Vide : tous.", node_red_url: "Ajoute un lien vers le nœud dans l’éditeur." })[field.name],
        };
    }

    static getStubConfig() { return { hours: 168 }; }
    getCardSize() { return 12; }

    setConfig(config) {
        this._config = { ...config };
        this._hours = Number(config.hours) || 168;
        this._filters = { ...NO_FILTER, flow: config.flow || "" };
        this._zoom = [];
        this._dates = undefined;
        this._open = undefined;
        this._shown = BATCH;
        if (this._hass && this.isConnected) this._load();
    }

    /** Change the selection, then read it again from the start. */
    _set(change) {
        Object.assign(this, { _open: undefined, _shown: BATCH }, change);
        this._load();
    }

    _range() {
        if (this._zoom.length) return this._zoom.at(-1);
        if (this._dates?.from && this._dates?.to) {
            const day = (value, next) => { const [y, m, d] = value.split("-").map(Number); return new Date(y, m - 1, d + next).getTime() / 1000; };
            const [from, to] = [this._dates.from, this._dates.to].sort();
            return [day(from, 0), day(to, 1)];
        }
        const end = Date.now() / 1000;
        if (this._hours <= 24) return [end - this._hours * 3600, end];
        // Whole days, today included, so that the bars can be compared.
        const day = new Date();
        day.setHours(0, 0, 0, 0);
        day.setDate(day.getDate() - this._hours / 24 + 1);
        return [day.getTime() / 1000, end];
    }

    _query() {
        const query = Object.fromEntries(Object.entries(this._filters).filter(([, value]) => value));
        const text = query.search?.trim().toLowerCase();
        delete query.search;
        if (text) {
            query.search = this._filters.search.trim().slice(0, 100);
            // Names given in Home Assistant are unknown to Node-RED: translate them.
            query.search_entities = Object.values(this._hass.states)
                .filter(state => state.attributes.friendly_name?.toLowerCase().includes(text)).slice(0, 100).map(state => state.entity_id);
        }
        return query;
    }

    async _load() {
        const request = (this._request = {});
        const [start, end] = this._range();
        const { step, edges } = chartEdges(start, end);
        const query = this._query();
        const iso = at => new Date(at * 1000).toISOString();
        try {
            const [summary, list] = await Promise.all([
                this._hass.callWS({ type: `${DOMAIN}/summary`, edges, ...query }),
                this._hass.callWS({ type: `${DOMAIN}/records`, start: iso(start), end: iso(end), limit: Math.min(2000, this._shown), ...query }),
            ]);
            if (this._request !== request) return;
            this._data = { start, end, step, edges, ...summary, records: list.records, truncated: list.truncated };
            this._error = undefined;
        } catch (error) {
            if (this._request !== request) return;
            this._error = error?.code === "unknown_command" || error?.code === "not_found"
                ? "L’intégration Node-RED Flow Audit n’est pas chargée. Vérifiez-la dans Appareils et services."
                : `Lecture de l’historique impossible : ${error?.message || error}`;
        }
        this._render();
    }

    /* Selection */

    _header() {
        const facets = this._data?.facets || {};
        const field = (key, label, all, names) => {
            const counts = facets[key] || {};
            const value = this._filters[key];
            const options = [...new Set([...Object.keys(names || {}).filter(k => k in counts || key === "result"), ...Object.keys(counts), value])]
                .filter(Boolean).map(k => [k, names?.[k] || k]).sort((a, b) => key === "result" ? 0 : a[1].localeCompare(b[1]));
            return h("label", {}, label, h("select", { "data-key": key, class: value ? "set" : "", onchange: e => this._set({ _filters: { ...this._filters, [key]: e.target.value } }) },
                h("option", { value: "" }, all),
                options.map(([k, name]) => h("option", { value: k, selected: k === value }, key === "result" ? name : `${name} (${counts[k] || 0})`))));
        };
        // Kept between renders, so that typing is never interrupted.
        this._input ??= h("input", { type: "search", "data-key": "search", placeholder: "Entité, nœud, topic…", oninput: () => {
            clearTimeout(this._typing);
            this._typing = setTimeout(() => this._set({ _filters: { ...this._filters, search: this._input.value } }), 400);
        } });
        const date = (key, label) => h("label", {}, label, h("input", { type: "date", "data-key": key, value: this._dates[key],
            onchange: e => { this._dates = { ...this._dates, [key]: e.target.value }; if (this._dates.from && this._dates.to) this._set({ _zoom: [] }); } }));
        return h("div", {},
            h("div", { class: "top" },
                h("h2", {}, this._config.title || "Journal d’audit Node-RED"),
                h("div", { class: "periods", role: "group", "aria-label": "Période" },
                    [[24, "24 h"], [168, "7 j"], [720, "30 j"]].map(([hours, label]) => h("button", { "data-key": `p${hours}`,
                        "aria-pressed": String(!this._dates && hours === this._hours), onclick: () => this._set({ _hours: hours, _dates: undefined, _zoom: [] }) }, label)),
                    h("button", { "data-key": "dates", "aria-pressed": String(!!this._dates), onclick: () => { this._dates ??= { from: "", to: "" }; this._render(); } }, "Dates"))),
            h("div", { class: "fields" },
                this._dates && [date("from", "Du"), date("to", "Au")],
                field("category", "Type d’événement", "Tous", CATEGORIES), field("kind", "Origine", "Toutes", KINDS),
                field("flow", "Flux Node-RED", "Tous"), field("result", "Résultat", "Tous", RESULTS),
                h("label", { class: "wide" }, "Rechercher", this._input)));
    }

    _body() {
        if (this._error) return h("p", { class: "note problem", role: "alert" }, this._error);
        if (!this._data) return h("p", { class: "note" }, "Lecture de l’historique…");
        const { records, total, oldest, start } = this._data;
        const count = total.reduce((a, b) => a + b, 0);
        const filtered = Object.values(this._filters).some(Boolean);
        const back = this._zoom.length > 0;
        return h("div", {}, this._chart(),
            h("div", { class: "bar", role: "status" }, h("span", {}, `${count.toLocaleString("fr")} événement${count > 1 ? "s" : ""}${back ? `, ${this._span()}` : ""}`),
                h("span", {},
                    back && h("button", { "data-key": "back", onclick: () => this._set({ _zoom: this._zoom.slice(0, -1) }) }, "Élargir la période"), back && filtered && " · ",
                    filtered && h("button", { "data-key": "reset", onclick: () => { clearTimeout(this._typing); this._input.value = ""; this._set({ _filters: { ...NO_FILTER } }); } }, "Retirer les filtres"))),
            oldest && oldest > start + 86400 && h("p", { class: "note" }, `L’historique commence le ${this._date(oldest)}. La durée de conservation se règle dans les options de l’intégration.`),
            records.length ? this._journal() : h("p", { class: "note" }, filtered || back ? "Aucun événement ne correspond. Élargissez la période ou retirez un filtre."
                : "Aucun bilan sur cette période. Vérifiez que le nœud Audit HA global est relié à un nœud mqtt out et déployé."));
    }

    _format(at, options) { return new Date(at * 1000).toLocaleString(this._hass.locale?.language || "fr", { hour12: false, ...options }); }
    _date(at) { return this._format(at, { weekday: "long", day: "numeric", month: "long" }); }
    _clock(at, precise) { return this._format(at, { hour: "2-digit", minute: "2-digit", ...(precise ? { second: "2-digit" } : {}) }); }
    _span() {
        const [from, to] = this._range();
        return to - from >= 80000 ? this._date(from) : `${this._format(from, { weekday: "short", day: "numeric" })} de ${this._clock(from)} à ${this._clock(to)}`;
    }

    _chart() {
        const { edges, step, total, problems } = this._data;
        const max = Math.max(1, ...total);
        const every = Math.ceil(total.length / 7);
        return h("div", { class: "chart", role: "group", "aria-label": "Nombre d’événements dans le temps" }, total.map((count, i) => {
            const [from, to] = [edges[i], edges[i + 1]];
            const name = step >= 86400 ? this._format(from, step === 86400 && total.length < 9 ? { weekday: "short" } : { day: "numeric", month: "numeric" }) : this._clock(from);
            const size = value => ({ height: `${value ? Math.max(3, value / max * 70) : 0}px` });
            return h("button", { "data-key": `b${from}`, disabled: !count || to - from <= 300, onclick: () => this._set({ _zoom: [...this._zoom, [from, to]] }),
                "aria-label": `${step >= 86400 ? this._date(from) : this._clock(from)}, ${count} événements dont ${problems[i]} anomalies` },
                h("span", { class: "plot" }, h("i", { class: "bad", style: size(problems[i]) }), h("i", { style: size(count - problems[i]) })),
                h("span", { class: "tick" }, i % every ? "" : name));
        }));
    }

    _journal() {
        const { records, truncated } = this._data;
        const parts = [];
        let day;
        for (const record of records) {
            const at = seconds(record.observed);
            const name = this._date(at);
            if (name !== day) parts.push(h("h3", { class: "day" }, name));
            day = name;
            const open = this._open?.key === record.record;
            const tag = ["error", "timeout"].includes(record.stage) ? STAGES[record.stage] : record.effects?.length ? "Confirmé" : "";
            parts.push(h("div", {},
                h("button", { class: "row", "data-key": record.record, "aria-expanded": String(open), onclick: () => this._toggle(record) },
                    h("time", {}, this._clock(at)),
                    h("span", {}, h("div", { class: "what" }, this._action(record)), h("div", { class: "cause" }, `Déclenché par ${this._trigger(record)}`)),
                    h("span", { class: `tag ${record.stage}` }, tag)),
                open && this._run()));
        }
        return h("div", {}, parts, truncated && (this._shown < 2000
            ? h("button", { class: "load", "data-key": "load", onclick: () => { this._shown += BATCH; this._load(); } }, "Afficher plus d’événements")
            : h("p", { class: "note" }, "Seuls les 2 000 plus récents sont listés. Touchez une barre ou ajoutez un filtre pour voir les autres.")));
    }

    /* One sequence, run by run */

    _toggle(record) {
        if (this._open?.key === record.record) { this._open = undefined; this._render(); return; }
        const open = this._open = { key: record.record, runs: [{ record: record.record }], index: 0 };
        this._show(0);
        // All the runs still in the history, whatever the filters.
        this._hass.callWS({ type: `${DOMAIN}/records`, start: new Date(0).toISOString(), sequence: record.sequence, limit: 1000 }).then(({ records, truncated }) => {
            if (this._open !== open) return;
            const index = records.findIndex(run => run.record === open.runs[open.index].record);
            if (index >= 0) Object.assign(open, { runs: records, index, more: truncated });
            this._render();
        }).catch(() => {});
    }

    _show(index) {
        const open = this._open;
        open.index = index;
        const id = open.runs[index].record;
        const done = change => { if (this._open === open && open.runs[open.index].record === id) { Object.assign(open, change); this._render(); } };
        open.detail = open.problem = undefined;
        this._hass.callWS({ type: `${DOMAIN}/record`, record: id }).then(detail => done({ detail }), () => done({ problem: true }));
        this._render();
    }

    _run() {
        const { detail, problem, runs, index, more } = this._open;
        if (problem) return h("div", { class: "run" }, h("p", { class: "note problem" }, "Ce bilan n’est plus dans l’historique."));
        const button = (to, label, sign) => h("button", { "data-key": label, "aria-label": label, disabled: !runs[to], onclick: () => this._show(to) }, sign);
        const at = detail && seconds(detail.started);
        return h("div", { class: "run", "aria-live": "polite" },
            h("div", { class: "pager" }, button(index + 1, "Exécution précédente", "‹"),
                h("span", {}, at ? `${this._format(at, { weekday: "short", day: "numeric", month: "short" })}, ${this._clock(at, true)}` : "Lecture…",
                    h("small", {}, runs.length > 1 ? `Exécution ${runs.length - index} sur ${runs.length}${more ? " (les plus récentes)" : ""}` : "Seule exécution connue")),
                button(index - 1, "Exécution suivante", "›")),
            detail && this._sequence(detail));
    }

    _sequence(record) {
        const colour = type => (NODE_COLOURS.find(([test]) => test.test(type)) || [0, "#dddddd"])[1];
        const row = (column, style, label, time, notes, cls = "") => h("div", { class: "lanes3 step" }, h("div", { style: { "grid-column": column } },
            h("div", { class: `node ${cls}`, style }, label), h("div", { class: "info" }, h("div", {}, time), notes.filter(Boolean).map(note => h("div", {}, note)))));
        const steps = sequenceSteps(record).map((step, i, all) => {
            const label = i === all.length - 1 && step.column === 3 ? this._action(record) : step.name;
            return row(step.column, { background: colour(step.type) }, label, this._clock(step.time, true), [
                step.wait >= 1 && `${duration(step.wait)} plus tard`,
                i === 0 && this._trigger(record) !== step.name && this._trigger(record),
                label !== step.name && step.name !== step.type && step.name,
                i === 0 && record.trigger?.previous && `avant : ${this._state(record.trigger.label, record.trigger.previous)}`,
                step.port !== undefined && `sortie ${step.port + 1}${step.rule ? ` : ${step.rule}` : ""}`,
                step.flowName && step.flow !== all[i - 1]?.flow && `flux ${step.flowName}`,
                step.rebuilt && "suivi reconstitué",
            ]);
        });
        const effects = record.effects || [];
        for (const effect of effects.slice(0, 8)) {
            steps.push(row(3, {}, `${this._name(effect.entity)} : ${this._state(effect.entity, effect.new)}`, this._clock(effect.at, true),
                [effect.old && `avant : ${this._state(effect.entity, effect.old)}`], "effect"));
        }
        if (record.stage === "error" || record.stage === "timeout") {
            steps.push(row(3, {}, record.stage === "error" ? `Erreur ${record.error || ""}`.trim() : "Aucun retour dans le délai", this._clock(seconds(record.observed), true), [], "failed"));
        }
        const verdict = effects.length ? "Confirmé : Home Assistant attribue ces changements à cet appel."
            : record.stage !== "returned" ? "" : record.context ? "Aucun changement d’état : l’entité était déjà dans cet état, ou l’appareil n’a pas réagi."
                : record.outputType === "mqtt out" ? "Message envoyé en MQTT. Home Assistant ne peut pas confirmer son effet."
                    : record.action ? "Effet inconnu : relancez « Activer l’audit des actions » dans le collecteur, puis déployez." : "";
        const base = String(this._config.node_red_url || "").replace(/\/+$/, "");
        const target = record.path.at(-1);
        return h("div", {}, h("div", { class: "lanes3 head" }, h("span", {}, "Origine"), h("span", {}, "Node-RED"), h("span", {}, "Maison")), steps,
            effects.length > 8 && h("p", { class: "note" }, `et ${effects.length - 8} autres changements`),
            record.omitted > 0 && h("p", { class: "note" }, `${record.omitted} étapes intermédiaires n’ont pas été conservées.`),
            verdict && h("p", { class: "note" }, verdict),
            /^https?:\/\//.test(base) && h("a", { class: "link", target: "_blank", rel: "noreferrer", href: `${base}/#node/${encodeURIComponent(target.id)}` }, "Ouvrir dans Node-RED"));
    }
}

const CARDS = [
    [NodeRedAuditCard, "nodered-audit-card", "Journal d’audit Node-RED", "Filtre tout l’historique et rejoue chaque séquence Node-RED."],
    [NodeRedFlowCard, "nodered-flow-card", "Flux Node-RED", "Montre quel flux Node-RED a causé un changement dans Home Assistant."],
];

// Home Assistant replaces the element registry while it starts. A card defined before that is lost.
const started = ["home-assistant", "hc-main"].map(name => customElements.whenDefined(name));
Promise.race([...started, new Promise(resolve => { setTimeout(resolve, 10000)?.unref?.(); })]).then(() => {
    window.customCards = window.customCards || [];
    for (const [element, type, name, description] of CARDS) {
        if (customElements.get(type)) continue;
        customElements.define(type, element);
        window.customCards.push({ type, name, description, preview: false, documentationURL: "https://github.com/gillesvs/nodered2homeassistant" });
    }
});
