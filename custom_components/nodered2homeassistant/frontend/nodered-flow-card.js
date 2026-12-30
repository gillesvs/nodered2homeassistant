// Node-RED flow card: what happened, and which Node-RED route caused it.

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
.why .note:not(.problem), .why .aside { color: var(--primary-text-color); }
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
@container (min-width: 620px) {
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

// Home Assistant replaces the element registry while it starts. A card defined before that is lost.
const started = ["home-assistant", "hc-main"].map(name => customElements.whenDefined(name));
Promise.race([...started, new Promise(resolve => { setTimeout(resolve, 10000)?.unref?.(); })]).then(() => {
    if (customElements.get("nodered-flow-card")) return;
    customElements.define("nodered-flow-card", NodeRedFlowCard);
    window.customCards = window.customCards || [];
    window.customCards.push({
        type: "nodered-flow-card", name: "Flux Node-RED", preview: false,
        description: "Montre quel flux Node-RED a causé un changement dans Home Assistant.",
        documentationURL: "https://github.com/gillesvs/nodered2homeassistant",
    });
});
