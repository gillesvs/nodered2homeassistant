// Three cards on the same audit history:
// - nodered-flow-card explains the changes of an entity,
// - nodered-audit-card filters the whole history and replays each sequence,
// - nodered-explorer-card puts rooms, audit trail and detail side by side on a large screen.
// All cover Node-RED flows, Home Assistant automations and scripts, and any mix of them.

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
    [/^hass:(automation|script)$/, "#a6bbcf"], [/^hass:(condition|choose|if|repeat|parallel|variables)$/, "#e2d96e"],
    [/^hass:(delay|wait)$/, "#e6e0f8"], [/^hass:/, "#7fd0f5"],
];
// Steps of automations and scripts that have no name of their own.
const HOME_STEPS = {
    "hass:condition": "Condition", "hass:choose": "Choix", "hass:if": "Si", "hass:repeat": "Répétition",
    "hass:parallel": "En parallèle", "hass:delay": "Attente", "hass:wait": "Attente d’un événement",
    "hass:variables": "Variables", "hass:stop": "Arrêt", "hass:event": "Événement", "hass:sequence": "Suite d’actions",
    "hass:action": "Action",
};
const CHOICES = { then: "alors", else: "sinon", default: "par défaut" };
const BATCH = 60;

/* Words. The French text is the key: anyone whose Home Assistant is not in French reads English. */

export const ENGLISH = {
    "nodered2homeassistant : journal d’audit": "nodered2homeassistant: audit journal",
    "nodered2homeassistant : explication d’une entité": "nodered2homeassistant: explain an entity",
    "Demandé": "Requested",
    "Exécuté": "Done",
    "Erreur": "Error",
    "Sans retour": "No reply",
    "Activer": "Turn on",
    "Désactiver": "Turn off",
    "Basculer": "Toggle",
    "Ouvrir": "Open",
    "Fermer": "Close",
    "Arrêter": "Stop",
    "Verrouiller": "Lock",
    "Déverrouiller": "Unlock",
    "Déclencher": "Trigger",
    "Désarmer": "Disarm",
    "Armer": "Arm",
    "Régler": "Set",
    "Appuyer sur": "Press",
    "Lire sur": "Play on",
    "Allumer": "Turn on",
    "Éteindre": "Turn off",
    "1 h": "1 h",
    "6 h": "6 h",
    "24 h": "24 h",
    "7 j": "7 d",
    "30 j": "30 d",
    "7 jours": "7 days",
    "30 jours": "30 days",
    "Lumières": "Lights",
    "Interrupteurs et prises": "Switches",
    "Alarme": "Alarm",
    "Volets et portails": "Covers and gates",
    "Chauffage et climatisation": "Climate",
    "Eau chaude": "Water heater",
    "Serrures": "Locks",
    "Ventilation": "Fans",
    "Vannes": "Valves",
    "Multimédia": "Media",
    "Aspirateur": "Vacuum",
    "Caméras": "Cameras",
    "Sirène": "Siren",
    "Notifications": "Notifications",
    "Scènes": "Scenes",
    "Scripts": "Scripts",
    "Automatisations": "Automations",
    "Entrées virtuelles": "Input helpers",
    "Commandes MQTT directes": "Direct MQTT commands",
    "Requêtes HTTP": "HTTP requests",
    "Nœuds Action non identifiés": "Unidentified Action nodes",
    "Autres traitements": "Other processing",
    "MQTT": "MQTT",
    "HTTP": "HTTP",
    "Home Assistant": "Home Assistant",
    "Minuterie ou inject": "Timer or inject",
    "Autre": "Other",
    "Anomalies": "Problems",
    "L’historique d’audit est réservé aux administrateurs.": "The audit history is for administrators only.",
    "Changement confirmé": "Confirmed change",
    "Sans changement constaté": "No change seen",
    "{0} événements": "{0} events",
    "{0} événement": "{0} event",
    "{0} et {1} autres": "{0} and {1} more",
    "anomalies : {0}": "problems: {0}",
    "Publier « {0} » sur {1}": "Publish “{0}” to {1}",
    "Publier sur {0}": "Publish to {0}",
    "Requête HTTP {0}": "HTTP request {0}",
    "Fin de traitement": "End of processing",
    "l’automatisation Home Assistant « {0} »": "the Home Assistant automation “{0}”",
    "un appel fait avec le compte {0}": "a call made with the account {0}",
    "un appel fait avec le compte d’un utilisateur ou d’un service": "a call made with the account of a user or a service",
    "{0} passe à « {1} », {2}": "{0} changes to “{1}”, {2}",
    "sortie {0} : {1}": "output {0}: {1}",
    "sortie {0}": "output {0}",
    "{0} : {1} puis {2}": "{0}: {1}, then {2}",
    "{0} : {1}": "{0}: {1}",
    "{0} puis {1}": "{0}, then {1}",
    "Erreur {0}": "Error {0}",
    "Certain": "Certain",
    "Probable": "Likely",
    "Exécution {0} sur {1}": "Run {0} of {1}",
    "Exécution {0} sur {1} (les plus récentes)": "Run {0} of {1} (most recent ones)",
    "{0} de {1} à {2}": "{0}, {1} to {2}",
    "topics : {0} attend une liste": "topics: {0} needs a list",
    "Lecture de l’historique impossible : {0}": "Cannot read the history: {0}",
    "Attention, le journal de Home Assistant indique une autre origine : {0}.": "Warning: the Home Assistant logbook gives another origin: {0}.",
    "Aucune action observée. D’après le journal, l’origine est {0}.": "No action seen. According to the logbook, the origin is {0}.",
    "avant : {0}": "before: {0}",
    "flux {0}": "flow {0}",
    "{0} plus tard": "{0} later",
    "Afficher {0} étapes": "Show {0} steps",
    "et {0} autres changements": "and {0} more changes",
    "{0} étapes intermédiaires n’ont pas été conservées.": "{0} intermediate steps were not kept.",
    "Déclenché par {0}": "Triggered by {0}",
    "Afficher {0} événements de plus": "Show {0} more events",
    "L’historique commence le {0}. La durée de conservation se règle dans les options de l’intégration.": "The history starts on {0}. The options of the integration set how long it is kept.",
    "L’intégration nodered2homeassistant n’est pas chargée. Vérifiez-la dans Appareils et services.": "The nodered2homeassistant integration is not loaded. Check it in Devices & services.",
    "Entité ou topic": "Entity or topic",
    "Toutes les entités": "All entities",
    "Pourquoi c’est arrivé": "Why it happened",
    "Période": "Period",
    "Anomalies seulement": "Problems only",
    "Lecture de l’historique…": "Reading the history…",
    "Aucune anomalie sur cette période.": "No problem in this period.",
    "Aucun bilan sur cette période. Élargissez la période, ou vérifiez les options de l’intégration et, pour Node-RED, que le nœud Audit HA global est relié à un nœud mqtt out et déployé.": "No record in this period. Widen the period, or check the options of the integration and, for Node-RED, that the Global HA audit node is wired to an mqtt out node and deployed.",
    "Seuls les 2 000 bilans les plus récents sont affichés. Choisissez une entité ou une période plus courte.": "Only the 2,000 most recent records are shown. Pick an entity or a shorter period.",
    "actif": "active",
    "autre origine": "other origin",
    "erreur": "error",
    "sans retour": "no reply",
    "Ce bilan n’est plus dans l’historique.": "This record is no longer in the history.",
    "Lien certain : Home Assistant attribue ce changement à cette action.": "Certain link: Home Assistant attributes this change to this action.",
    "Lien probable : cette action visait l’entité au même moment, sans preuve de Home Assistant.": "Likely link: this action targeted the entity at the same moment, without proof from Home Assistant.",
    "Lecture du parcours…": "Reading the route…",
    "Aucune action observée, et le journal n’indique pas d’origine. L’appareil a pu changer seul : interrupteur, application du fabricant ou délai interne.": "No action seen, and the logbook gives no origin. The device may have changed on its own: wall switch, vendor app or internal timer.",
    "suivi reconstitué (nouveau message)": "trace rebuilt (new message)",
    "suivi reconstitué": "trace rebuilt",
    "Aucun retour dans le délai": "No reply in time",
    "Aucun changement d’état : l’entité était déjà dans cet état, ou l’appareil n’a pas réagi.": "No state change: the entity was already in this state, or the device did not react.",
    "Effet inconnu. Relancez « Activer l’audit des nœuds Action » dans le collecteur, puis déployez, pour relier l’appel aux changements.": "Unknown effect. Click “Enable Action node audit” in the collector again, then deploy, to link the call to its changes.",
    "Effet inconnu : relancez « Activer l’audit des nœuds Action » dans le collecteur, puis déployez.": "Unknown effect: click “Enable Action node audit” in the collector again, then deploy.",
    "Ouvrir dans Node-RED": "Open in Node-RED",
    "Pas d’action observée": "No action seen",
    "Entité, nœud, topic…": "Entity, node, topic…",
    "Journal d’audit": "Audit journal",
    "Dates": "Dates",
    "Du": "From",
    "Au": "To",
    "Type d’événement": "Event type",
    "Origine": "Origin",
    "Tous": "All",
    "Toutes": "All",
    "Résultat": "Result",
    "Rechercher": "Search",
    "Élargir la période": "Widen the period",
    "Retirer les filtres": "Clear filters",
    "Aucun événement ne correspond. Élargissez la période ou retirez un filtre.": "No event matches. Widen the period or remove a filter.",
    "Aucun bilan sur cette période. Vérifiez les options de l’intégration et, pour Node-RED, que le nœud Audit HA global est relié à un nœud mqtt out et déployé.": "No record in this period. Check the options of the integration and, for Node-RED, that the Global HA audit node is wired to an mqtt out node and deployed.",
    "Nombre d’événements dans le temps": "Number of events over time",
    "Confirmé": "Confirmed",
    "Afficher plus d’événements": "Show more events",
    "Seuls les 2 000 plus récents sont listés. Touchez une barre ou ajoutez un filtre pour voir les autres.": "Only the 2,000 most recent ones are listed. Tap a bar or add a filter to see the others.",
    "Exécution précédente": "Previous run",
    "Exécution suivante": "Next run",
    "Lecture…": "Reading…",
    "Seule exécution connue": "Only known run",
    "Confirmé : Home Assistant attribue ces changements à cet appel.": "Confirmed: Home Assistant attributes these changes to this call.",
    "Message envoyé en MQTT. Home Assistant ne peut pas confirmer son effet.": "Message sent over MQTT. Home Assistant cannot confirm its effect.",
    "Maison": "Home",
    "Titre": "Title",
    "Entité à expliquer (vide : toutes)": "Entity to explain (empty: all)",
    "Période affichée": "Period shown",
    "Nombre de lignes": "Number of rows",
    "Adresse de Node-RED": "Node-RED address",
    "Topics MQTT par entité": "MQTT topics by entity",
    "Ajoute un lien vers le nœud dans l’éditeur.": "Adds a link to the node in the editor.",
    "Inutile si l’appareil est en découverte MQTT. Exemple : light.salon: [zigbee2mqtt/salon/set]": "Not needed if the device uses MQTT discovery. Example: light.kitchen: [zigbee2mqtt/kitchen/set]",
    "Écart accepté pour un lien probable": "Gap accepted for a likely link",
    "Le collecteur Node-RED ne donne plus de nouvelles depuis le {0}. Les flux exécutés depuis peuvent manquer.": "The Node-RED collector has been silent since {0}. Flows that ran since then may be missing.",
    "Le collecteur Node-RED ne donne pas de nouvelles depuis le démarrage de Home Assistant. Les flux exécutés depuis peuvent manquer.": "The Node-RED collector has been silent since Home Assistant started. Flows that ran since then may be missing.",
    "Flux affiché à l’ouverture": "Flow shown at first",
    "Nom de l’onglet Node-RED, de l’automatisation ou du script. Vide : tous.": "Name of the Node-RED tab, automation or script. Empty: all.",
    "Filtre tout l’historique et rejoue chaque séquence.": "Filters the whole history and replays each sequence.",
    "Montre quel flux Node-RED, automatisation ou script a causé un changement.": "Shows which Node-RED flow, automation or script caused a change.",
    "Affichage": "View",
    "Barres": "Bars",
    "Calendrier": "Calendar",
    "Activité par jour et par tranche de deux heures": "Activity by day and two-hour slot",
    "Plus la couleur est marquée, plus il y a eu d’actions. Une case rouge contient une anomalie.": "The stronger the colour, the more actions there were. A red slot contains a problem.",
    "Tout le calendrier": "Whole calendar",
    "Affichage à l’ouverture": "View shown at first",
    "action": "action",
    "Lancer {0}": "Run {0}",
    "Moteur": "Engine",
    "Cliquez sur une case, une pièce ou une barre pour filtrer.": "Click a cell, a room or a bar to filter.",
    "le journal de Home Assistant n’est pas disponible": "the Home Assistant logbook is not available",
    "Afficher": "Show",
    "Actions enregistrées": "Recorded actions",
    "Changements inexpliqués": "Unexplained changes",
    "changement inexpliqué": "unexplained change",
    "changements inexpliqués": "unexplained changes",
    "entité": "entity",
    "entités": "entities",
    "Heure de la journée": "Time of day",
    "Nuit": "Night",
    "Matin": "Morning",
    "Après-midi": "Afternoon",
    "Soirée": "Evening",
    "Autres heures": "Other hours",
    "Personne": "Person",
    "Toutes les actions": "All",
    "{0} fois en {1} min": "{0} times in {1} min",
    "Plus de {0}": "More than {0}",
    "Compte sans personne associée": "Account without a person",
    "Origine d’après le journal": "Origin given by the logbook",
    "Inconnue": "Unknown",
    "Changement": "Change",
    "Appareil": "Device",
    "Changements d’état qu’aucune action enregistrée n’explique : interrupteur mural, application du fabricant, tableau de bord ou réglage interne. Ils viennent du journal de Home Assistant, qui remonte en général à 10 jours.": "State changes that no recorded action explains: wall switch, vendor app, dashboard or internal setting. They come from the logbook of Home Assistant, which usually goes back 10 days.",
    "Trop de données pour tout comparer : choisissez une période plus courte.": "Too much data to compare everything: choose a shorter period.",
    "Tous les changements de cette période s’expliquent par une action enregistrée.": "A recorded action explains every change of this period.",
    "Aucune action enregistrée. D’après le journal, l’origine est {0}.": "No recorded action. According to the logbook, the origin is {0}.",
    "Aucune action enregistrée, et le journal n’indique pas d’origine. L’appareil a pu changer seul : interrupteur, application du fabricant ou délai interne.": "No recorded action, and the logbook gives no origin. The device may have changed on its own: wall switch, vendor app or internal timer.",
    "Actions enregistrées dans la pièce juste avant": "Actions recorded in the room just before",
    "Actions enregistrées juste avant": "Actions recorded just before",
    "Aucune dans les deux minutes.": "None within two minutes.",
    "nodered2homeassistant : explorateur grand écran": "nodered2homeassistant: large screen explorer",
    "Pièces, piste d’audit et détail côte à côte. Pour un ordinateur, dans une vue Panneau.": "Rooms, audit trail and detail side by side. For a computer, in a Panel view.",
    "Pièce": "Room",
    "Sans pièce": "No room",
    "Tout : {0}": "All of {0}",
    "Pièce affichée (vide : toutes)": "Room shown (empty: all)",
    "Explorateur d’audit": "Audit explorer",
    "événement": "event",
    "événements": "events",
    "anomalie": "problem",
    "anomalies": "problems",
    "pièce active": "active room",
    "pièces actives": "active rooms",
    "flux ou automatisation": "flow or automation",
    "flux et automatisations": "flows and automations",
    "Toute la période": "Whole period",
    "Détail": "Detail",
    "Où et quand": "Where and when",
    "Ensemble": "Whole home",
    "Afficher {0} pièces de plus": "Show {0} more rooms",
    "Cliquez sur une case, une pièce ou une barre pour filtrer. Une case rouge contient une anomalie.": "Click a cell, a room or a bar to filter. A red cell contains a problem.",
    "Qui agit": "Who acts",
    "Les plus actifs": "Most active",
    "Piste d’audit": "Audit trail",
    "Heure": "Time",
    "Par": "By",
    "Déclencheur": "Trigger",
    "Entité": "Entity",
    "Durée": "Duration",
    "Étape": "Step",
    "Précisions": "Details",
    "Action signalée": "Reported action",
    "Actions signalées": "Reported actions",
    "Action signalée par un nœud Audit HA.": "Action reported by an HA audit node.",
    "Famille": "Family",
    "Famille affichée (vide : toutes)": "Family shown (empty: all)",
    "Toutes : nom, pièce…": "All: name, room…",
    "aucune action": "no action",
    "Aucune entité ne correspond.": "No entity matches.",
    "{0} autres : précisez la recherche.": "{0} more: refine the search.",
    "Capteurs": "Sensors",
    "Détecteurs": "Binary sensors",
    "Boutons": "Buttons",
    "Réglages numériques": "Numbers",
    "Listes de choix": "Selects",
    "Entrées numériques": "Input numbers",
    "Entrées à choix": "Input selects",
    "Entrées de texte": "Input texts",
    "Entrées de date": "Input dates",
    "Boutons virtuels": "Input buttons",
    "Minuteurs": "Timers",
    "Compteurs": "Counters",
    "Groupes": "Groups",
    "Humidificateurs": "Humidifiers",
    "Personnes": "People",
    "Automatisation": "Automation",
    "Script": "Script",
    "Node-RED": "Node-RED",
    "Mixte (Node-RED et Home Assistant)": "Mixed (Node-RED and Home Assistant)",
    "Flux, automatisation ou script": "Flow, automation or script",
    "Appel d’un utilisateur": "Call from a user",
    "{0} (compte Home Assistant)": "{0} (Home Assistant account)",
    "Événements": "Events",
    "Envoyer l’événement {0}": "Fire the event {0}",
    "Condition": "Condition",
    "Choix": "Choice",
    "Si": "If",
    "Répétition": "Repeat",
    "En parallèle": "In parallel",
    "Attente": "Wait",
    "Attente d’un événement": "Wait for an event",
    "Variables": "Variables",
    "Arrêt": "Stop",
    "Événement": "Event",
    "Suite d’actions": "Sequence",
    "Action": "Action",
    "alors": "then",
    "sinon": "else",
    "par défaut": "by default",
    "script {0}": "script {0}",
    "Voir les traces dans Home Assistant": "See the traces in Home Assistant",
    "A aussi déclenché : {0}": "Also started: {0}",
};

let home;
const language = () => home?.locale?.language || home?.language || globalThis.document?.documentElement.lang || "en";
const clock = () => ({ 12: { hour12: true }, 24: { hour12: false } })[home?.locale?.time_format] || {};

/** Translate a text, given as t("text") or t`text with ${values}`. */
export function t(text, ...values) {
    if (!text) return text;
    const key = typeof text === "string" ? text : text.reduce((all, part, i) => `${all}{${i - 1}}${part}`);
    const found = language().startsWith("fr") ? key : ENGLISH[key] || key;
    return found.replace(/\{(\d)\}/g, (_, i) => values[i]);
}
const many = count => count > 1 ? t`${count.toLocaleString(language())} événements` : t`${count} événement`;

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
        const sure = records.filter(r => (r.effects || []).some(
            e => e.entity === change.entity && Math.abs(e.at - change.at) < 1 && e.new === change.to));
        // A Node-RED call to a script and the action of this script can both be proven: keep the closest one.
        const proven = sure.find(r => r.engine && (r.entities || []).includes(change.entity)) || sure.find(r => r.engine) || sure[0];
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

const isEntity = id => /^[a-z0-9_]+\.[a-z0-9_]+$/.test(id);
export const familyOf = id => isEntity(id) ? id.split(".")[0] : "mqtt";
const plain = text => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** The area of an entity, set on the entity itself or on its device. */
export const roomOf = (hass, id) => hass.entities?.[id]?.area_id || hass.devices?.[hass.entities?.[id]?.device_id]?.area_id || "";

/** The areas behind a choice: one area, a whole floor, or "" for what has no room. */
export function areasOf(hass, room) {
    const [kind, id] = [room.split(":")[0], room.slice(room.indexOf(":") + 1)];
    if (kind === "none") return [""];
    return kind === "area" ? [id] : Object.values(hass.areas || {}).filter(area => area.floor_id === id).map(area => area.area_id);
}

/** Choices that contain every typed word, in any order, without accents. The most active ones come first. */
export function matching(choices, typed) {
    const words = plain(typed).split(/\s+/).filter(Boolean);
    return choices.filter(({ id, name, room = "" }) => { const text = plain(`${name} ${id} ${room}`); return words.every(word => text.includes(word)); })
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** The busiest entities and MQTT topics of the period. */
export function lanes(records, max, keep = () => true) {
    const found = new Map();
    for (const record of records) {
        const keys = new Set([...(record.entities || []), ...(record.effects || []).map(e => e.entity)]);
        const list = keys.size ? [...keys].map(id => ["entity", id]) : record.outputTopic ? [["topic", record.outputTopic]] : [];
        for (const [kind, id] of list) {
            if (!keep(id)) continue;
            const lane = found.get(id) || { kind, id, records: [] };
            lane.records.push(record);
            found.set(id, lane);
        }
    }
    return [...found.values()].sort((a, b) => b.records.length - a.records.length || a.id.localeCompare(b.id)).slice(0, max);
}

export function duration(value) {
    if (value < 60) return `${value < 10 ? value.toLocaleString(language(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : Math.round(value)} s`;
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

const MAP_STEPS = [300, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800];

/** Edges of about twelve bars, aligned on the local clock so that each bar has a readable name. */
export function chartEdges(start, end, bars = 12.5, steps = STEPS) {
    const step = steps.find(value => (end - start) / value <= bars) || Math.ceil((end - start) / 12 / 86400) * 86400;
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

/** Slots of two hours, day by day, on the local clock. The last day stops at the end. */
export function calendarSlots(start, end) {
    const days = [];
    const at = new Date(start * 1000);
    at.setHours(0, 0, 0, 0);
    while (at.getTime() / 1000 < end && days.length < 92) {
        const [y, m, d] = [at.getFullYear(), at.getMonth(), at.getDate()];
        const edge = i => new Date(y, m, d, i * 2).getTime() / 1000;
        days.push(Array.from({ length: 12 }, (_, i) => [edge(i), Math.min(end, edge(i + 1))]).filter(([from]) => from < end));
        at.setDate(d + 1);
    }
    return days;
}

/** Periods covered by some hours of the day, such as "22:00-06:00", on the local clock. */
export function dayWindows(start, end, hours) {
    const [from, to] = hours.split("-").map(text => text.split(":").map(Number));
    const windows = [];
    const at = new Date(start * 1000);
    at.setHours(0, 0, 0, 0);
    // The night before the first day may still be running.
    at.setDate(at.getDate() - 1);
    const next = to[0] * 60 + to[1] <= from[0] * 60 + from[1] ? 1 : 0;
    for (; at.getTime() / 1000 < end; at.setDate(at.getDate() + 1)) {
        const edge = ([hour, minute], day) => new Date(at.getFullYear(), at.getMonth(), at.getDate() + day, hour, minute).getTime() / 1000;
        const window = [Math.max(start, edge(from, 0)), Math.min(end, edge(to, next))];
        if (window[1] > window[0]) windows.push(window);
    }
    return windows;
}

/** Changes that belong to `count` changes of one entity within `within` seconds. */
export function repeated(changes, count, within) {
    const byEntity = Map.groupBy ? Map.groupBy(changes, change => change.entity) : changes.reduce((all, change) => all.set(change.entity, [...all.get(change.entity) || [], change]), new Map());
    const found = new Set();
    for (const list of byEntity.values()) {
        list.sort((a, b) => a.at - b.at);
        for (let i = 0; i + count <= list.length; i++) {
            if (list[i + count - 1].at - list[i].at <= within) list.slice(i, i + count).forEach(change => found.add(change));
        }
    }
    return changes.filter(change => found.has(change));
}

/** State changes of the logbook that no recorded action explains. */
export function unexplained(events, { effects = [], actions = [] }, tolerance = 5) {
    const group = new Map();
    const of = entity => { if (!group.has(entity)) group.set(entity, { changes: [], records: [] }); return group.get(entity); };
    for (const event of [...events].sort((a, b) => a.when - b.when)) {
        if (!event.entity_id || event.state === undefined) continue;
        const list = of(event.entity_id);
        // A device that comes back is not a change made by someone.
        if (["unavailable", "unknown"].includes(event.state)) { list.back = true; continue; }
        if (event.state !== list.last && !(list.back && list.last === undefined)) list.changes.push({ entity: event.entity_id, at: event.when, from: list.last, to: event.state, event });
        list.last = event.state;
    }
    for (const [entity, at, state] of effects) if (group.has(entity)) of(entity).records.push({ entities: [], effects: [{ entity, at, new: state }] });
    for (const [entity, observed, called, action] of actions) if (group.has(entity)) of(entity).records.push({ entities: [entity], action, observed, called });
    return [...group.values()].flatMap(({ changes, records }) => explain(changes, records, [], tolerance))
        .filter(change => change.level === "none").sort((a, b) => b.at - a.at);
}

/** Reported by hand with an HA audit node: Home Assistant can never prove its effect. */
export const isReported = record => (record.last || record.path?.at(-1))?.type === "ha-flow-audit";

/** Runs from the first cause to the action, each one with its engine. */
export function chainOf(record) {
    return [...(record.causes || []), record].map((part, i, all) => {
        // Between two runs, only the change that started the next one matters.
        const next = all[i + 1]?.trigger?.label;
        const effects = part.effects || [];
        const key = effects.filter(effect => effect.entity === next);
        return i === all.length - 1 ? part : { ...part, effects: key.length ? key : effects.slice(0, 2) };
    });
}

/** Steps of a run in three columns: origin, processing, home. With the time of each one. */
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
    element.append(...children.flat(Infinity).filter(child => child !== undefined && child !== null && child !== false && child !== ""));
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
.search { position: relative; }
.search input { padding-right: 44px; }
.search .clear { position: absolute; right: 0; bottom: 0; width: 44px; height: 44px; text-align: center; font-size: 20px; color: var(--secondary-text-color); }
[hidden] { display: none !important; }
.options { grid-column: 1 / -1; max-height: 308px; overflow-y: auto; border: 1px solid var(--divider-color); border-radius: 8px; }
.options button { display: flex; justify-content: space-between; gap: 12px; width: 100%; min-height: 44px; padding: 6px 12px; align-items: center; font-size: 14px; line-height: 18px; overflow-wrap: anywhere; }
.options button.at, .options button:hover { background: var(--secondary-background-color); }
.options small { display: block; font-size: 12px; color: var(--secondary-text-color); }
.options .count { flex: none; font-size: 12px; color: var(--secondary-text-color); }
.options .note { margin: 0; padding: 8px 12px; }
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
:host { --n2h-action: #1e88e5; --n2h-error: var(--error-color, #db4437); --n2h-noreply: #8e24aa; }
.mark { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--n2h-action); }
.mark.error, .mark.timeout { width: 4px; margin-left: -2px; background: var(--n2h-error); }
.mark.timeout { background: var(--n2h-noreply); }
.mark.none { background: none; border-left: 2px dotted var(--secondary-text-color); }
.mark.chosen { width: 4px; margin-left: -2px; top: -4px; bottom: -4px; border: 0; background: var(--primary-text-color); }
.axis { position: relative; height: 18px; font-size: 12px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
.axis span { position: absolute; transform: translateX(-50%); }
.legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--secondary-text-color); margin-top: 4px; }
.legend i { display: inline-block; position: relative; width: 12px; height: 12px; margin-right: 6px; vertical-align: -2px; background: var(--secondary-background-color); }
.legend i > * { left: 50%; }
.legend i > .on { left: 0; right: 0; }

.why { margin: 16px -16px 0; padding: 16px; background: var(--secondary-background-color); }
.engine { font-size: 14px; font-weight: 500; line-height: 20px; margin: 16px 0 8px; overflow-wrap: anywhere; }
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
.tag.error { color: var(--n2h-error); }
.tag.timeout { color: var(--n2h-noreply); }
.load { min-height: 44px; color: var(--primary-color); font-size: 14px; }
ha-card { container-type: inline-size; }

.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
.fields label { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 13px; color: var(--secondary-text-color); }
.fields select, .fields input { flex: none; width: 100%; min-width: 0; min-height: 44px; padding: 0 8px; font: inherit; font-size: 14px; color: var(--primary-text-color); background: var(--card-background-color); border: 1px solid var(--divider-color); border-radius: 8px; }
.fields .wide { grid-column: 1 / -1; }
.fields .set { border-color: var(--primary-color); border-width: 2px; }
.chart { display: flex; gap: 3px; margin-top: 16px; }
.chart button { flex: 1 1 0; min-width: 0; }
.chart .plot { display: flex; flex-direction: column; justify-content: flex-end; height: 72px; border-bottom: 1px solid var(--secondary-text-color); }
.chart .plot i { display: block; background: var(--primary-color); }
.chart .plot i.bad { background: var(--error-color); }
.chart .tick { display: block; height: 18px; font-size: 12px; line-height: 18px; text-align: center; white-space: nowrap; color: var(--secondary-text-color); }
.views { width: fit-content; margin-top: 12px; }
.calendar { margin-top: 16px; }
.calendar > div { display: flex; gap: 2px; margin-bottom: 2px; align-items: center; }
.calendar .label { flex: none; width: 56px; font-size: 13px; }
.calendar .slot { flex: 1 1 0; min-width: 0; height: 34px; border-radius: 3px; text-align: center; font-size: 12px; background: var(--secondary-background-color); }
.calendar .l1 { background: color-mix(in srgb, var(--primary-color) 25%, var(--card-background-color)); }
.calendar .l2 { background: color-mix(in srgb, var(--primary-color) 45%, var(--card-background-color)); }
.calendar .l3, .calendar .l4 { background: var(--primary-color); color: var(--text-primary-color, #fff); }
.calendar .l3 { background: color-mix(in srgb, var(--primary-color) 85%, var(--primary-text-color)); }
.calendar .l4 { background: color-mix(in srgb, var(--primary-color) 65%, var(--primary-text-color)); }
.calendar .bad { background: var(--error-color); color: var(--text-primary-color, #fff); }
.calendar .slot[aria-pressed="true"] { outline: 3px solid var(--primary-text-color); outline-offset: -1px; position: relative; }
.calendar .note { margin-bottom: 8px; }
.calendar .none { visibility: hidden; }
.calendar .hours { font-size: 12px; color: var(--secondary-text-color); }
.calendar .hours span { flex: 3 1 0; }
.calendar .hours .label { flex: none; }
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
.figures { display: flex; flex-wrap: wrap; gap: 4px 24px; margin-right: auto; margin-left: 8px; }
.figures > * { display: flex; align-items: baseline; gap: 6px; min-height: 36px; font-size: 14px; color: var(--secondary-text-color); }
.figures b { font-size: 22px; font-weight: 500; color: var(--primary-text-color); font-variant-numeric: tabular-nums; }
.figures .bad b { color: var(--error-color); }
.figures [aria-pressed="true"] { text-decoration: underline; text-underline-offset: 4px; }
.part { font-size: 14px; font-weight: 500; line-height: 20px; margin: 0 0 8px; }
.scroll { overflow-x: auto; padding: 2px; margin: -2px; }
.scroll .cells { min-width: 640px; }
.overview > section + section { margin-top: 20px; }
.cells { display: grid; gap: 2px; align-items: center; }
.cells .label { font-size: 13px; line-height: 18px; padding: 2px 8px 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cells button.label:hover, .bars button:not(:disabled):hover { color: var(--primary-color); }
.cells .label[aria-pressed="true"] { color: var(--primary-color); font-weight: 500; }
.cells .sum { font-size: 13px; text-align: right; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
.cells .cell { display: block; height: 22px; min-width: 0; border-radius: 2px; background: var(--secondary-background-color); }
.cells .l1 { background: color-mix(in srgb, var(--primary-color) 28%, var(--card-background-color)); }
.cells .l2 { background: color-mix(in srgb, var(--primary-color) 52%, var(--card-background-color)); }
.cells .l3 { background: color-mix(in srgb, var(--primary-color) 88%, var(--primary-text-color)); }
.cells .l4 { background: color-mix(in srgb, var(--primary-color) 62%, var(--primary-text-color)); }
.cells .bad { background: var(--error-color); }
.cells .dim { opacity: .35; }
.cells .cell[aria-pressed="true"] { outline: 2px solid var(--primary-text-color); outline-offset: 0; position: relative; }
.cells .plot { display: flex; flex-direction: column; justify-content: flex-end; height: 56px; min-width: 0; border-bottom: 1px solid var(--divider-color); }
.cells .plot i { display: block; background: var(--secondary-text-color); }
.cells .plot i.bad { background: var(--error-color); }
.cells .plot:not(:disabled):hover { background: var(--secondary-background-color); }
.cells .tick { height: 18px; font-size: 12px; line-height: 18px; white-space: nowrap; overflow: visible; color: var(--secondary-text-color); }
.engines { display: flex; gap: 2px; height: 12px; margin-bottom: 8px; }
.engines i { min-width: 3px; }
.bars { margin: 0 0 16px; }
.bars button { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 12px; width: 100%; min-height: 32px; padding: 4px 0; font-size: 13px; line-height: 18px; }
.bars button[aria-pressed="true"] { color: var(--primary-color); font-weight: 500; }
.bars.inline { display: flex; flex-wrap: wrap; gap: 0 20px; }
.bars.inline button { width: auto; gap: 0 6px; }
.bars span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bars .value { color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
.bars .fill { grid-column: 1 / -1; height: 4px; background: var(--secondary-background-color); }
.bars .fill i { display: block; height: 100%; min-width: 2px; background: var(--secondary-text-color); }
.dot { display: inline-block; width: 10px; height: 10px; margin-right: 6px; border-radius: 2px; }
.explorer { overflow: visible; }
.explorer .trail .head, .explorer .trail .line { display: grid; grid-template-columns: 68px minmax(0, 1fr) 84px; gap: 0 12px; width: 100%; padding: 8px; font-size: 14px; line-height: 20px; align-items: baseline; }
.explorer .trail .head { font-size: 12px; color: var(--secondary-text-color); padding-bottom: 4px; }
.explorer .trail .line { border-top: 1px solid var(--divider-color); }
.explorer .trail .line:hover { background: var(--secondary-background-color); }
.explorer .trail .line[aria-pressed="true"] { background: color-mix(in srgb, var(--primary-color) 16%, var(--card-background-color)); }
.explorer .trail .line > * { overflow-wrap: anywhere; }
.explorer .trail time { font-variant-numeric: tabular-nums; color: var(--secondary-text-color); }
.explorer .trail .soft { color: var(--secondary-text-color); font-size: 13px; }
.explorer .trail .room, .explorer .trail .by, .explorer .trail .from { display: none; }
.explorer .trail .origin { display: block; }
.explorer .trail .change { grid-template-columns: 68px minmax(0, 2fr) minmax(0, 1fr); }
.explorer .trail .day { padding: 0 8px 4px; }
.trail { container-type: inline-size; }
.pane { margin-top: 16px; }
.pane .run { margin: 0; padding: 16px; }
.wires { display: flex; flex-wrap: wrap; gap: 14px 0; margin: 0 0 12px; padding: 0; list-style: none; }
.wires li { display: flex; align-items: flex-start; max-width: 100%; }
.wires li:not(:first-child)::before { content: ""; flex: none; width: 22px; margin-top: 16px; border-top: 3px solid #999; }
.wires li.late::before { border-top-style: dotted; }
.wires .node { max-width: 230px; font-size: 13px; line-height: 20px; }
.wires small { display: block; padding: 3px 2px 0; font-size: 12px; line-height: 16px; max-width: 230px; overflow-wrap: anywhere; }
table.audit { width: 100%; color: inherit; border-collapse: collapse; font-size: 13px; line-height: 18px; }
.audit th { font-weight: 500; font-size: 12px; text-align: left; padding: 4px 12px 4px 0; }
.audit td { padding: 5px 12px 5px 0; border-top: 1px solid var(--divider-color); vertical-align: top; overflow-wrap: anywhere; }
.audit td:first-child { white-space: nowrap; font-variant-numeric: tabular-nums; }
.audit .failed td { color: var(--error-color); }
.facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; margin: 12px 0 0; font-size: 13px; line-height: 18px; }
.between { display: flex; gap: 4px; }
.around { margin: 8px 0 0; padding: 0; list-style: none; font-size: 13px; line-height: 18px; }
.around li { display: grid; grid-template-columns: 68px minmax(0, 1fr); gap: 0 12px; padding: 6px 0; border-top: 1px solid var(--divider-color); }
.around small { display: block; font-size: 12px; }
.facts dd { margin: 0; overflow-wrap: anywhere; }
@container (min-width: 640px) {
    .explorer .trail .head, .explorer .trail .line { grid-template-columns: 68px minmax(0, 1fr) minmax(0, 1.7fr) minmax(0, 1.6fr) 84px; }
    .explorer .trail .room, .explorer .trail .by { display: block; }
    .explorer .trail .change { grid-template-columns: 68px minmax(0, 1fr) minmax(0, 2.4fr) minmax(0, 1.4fr); }
}
@container (min-width: 900px) {
    .explorer .trail .head, .explorer .trail .line { grid-template-columns: 68px minmax(0, 1fr) minmax(0, 1.6fr) minmax(0, 1.5fr) minmax(0, 1.4fr) 84px; }
    .explorer .trail .from { display: block; }
    .explorer .trail .change { grid-template-columns: 68px minmax(0, 1fr) minmax(0, 2.4fr) minmax(0, 1.4fr); }
    .explorer .trail .under { display: none; }
}
@container (min-width: 620px) {
    .fields { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .fields .wide { grid-column: span 2; }
    .lane { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 12px; align-items: center; }
    .lane .name { display: block; }
    .lane .name span { display: block; }
    .axis, .legend { margin-left: 192px; }
    .focus .lane { display: block; }
    .focus .axis, .focus .legend { margin-left: 0; }
    .route { max-width: 560px; }
}
@container (min-width: 1000px) {
    .split { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
    .split > .why { order: 2; margin: 12px 0 0; border-radius: 8px; }
    .explorer .fields { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .explorer .fields.seven { grid-template-columns: repeat(7, minmax(0, 1fr)); }
    .explorer .fields .wide { grid-column: auto; }
    .overview > section + section { margin-top: 0; }
    .overview { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 32px; margin-top: 20px; }
    .work { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; margin-top: 16px; }
    .work > .pane { order: 2; position: sticky; top: calc(var(--header-height, 56px) + 8px); max-height: calc(100vh - var(--header-height, 56px) - 24px); overflow-y: auto; margin-top: 0; }
}
@container (min-width: 1500px) {
    .work { grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); }
    .overview { grid-template-columns: minmax(0, 1fr) 360px; }
}`;

export class NodeRedFlowCard extends HTMLElement {
    static getConfigForm() {
        return {
            schema: [
                { name: "title", selector: { text: {} } },
                { name: "family", selector: { select: { mode: "dropdown", options: Object.entries(FAMILIES).map(([value, label]) => ({ value, label: t(label) })) } } },
                { name: "area", selector: { area: {} } },
                { name: "entity", selector: { entity: {} } },
                { name: "hours", selector: { select: { mode: "dropdown", options: PERIODS.map(([value, label]) => ({ value: String(value), label: t(label) })) } } },
                { name: "max_lanes", selector: { number: { min: 1, max: 20, mode: "box" } } },
                { name: "tolerance", selector: { number: { min: 0, max: 60, mode: "box", unit_of_measurement: "s" } } },
                { name: "node_red_url", selector: { text: { type: "url" } } },
                { name: "topics", selector: { object: {} } },
            ],
            computeLabel: field => ({
                title: t("Titre"), family: t("Famille affichée (vide : toutes)"), area: t("Pièce affichée (vide : toutes)"), entity: t("Entité à expliquer (vide : toutes)"), hours: t("Période affichée"),
                max_lanes: t("Nombre de lignes"), tolerance: t("Écart accepté pour un lien probable"), node_red_url: t("Adresse de Node-RED"), topics: t("Topics MQTT par entité"),
            })[field.name],
            computeHelper: field => ({
                node_red_url: t("Ajoute un lien vers le nœud dans l’éditeur."),
                topics: t("Inutile si l’appareil est en découverte MQTT. Exemple : light.salon: [zigbee2mqtt/salon/set]"),
            })[field.name],
        };
    }

    static getStubConfig() { return { hours: 24 }; }
    getCardSize() { return 8; }
    getGridOptions() { return { columns: "full", min_columns: 6 }; }

    setConfig(config) {
        for (const [entity, topics] of Object.entries(config.topics || {})) {
            if (!Array.isArray(topics)) throw new Error(t`topics : ${entity} attend une liste`);
        }
        this._config = { max_lanes: 8, tolerance: 5, ...config };
        this._hours = Number(config.hours) || 24;
        this._focus = config.entity || "";
        this._family = config.family || "";
        this._room = config.area ? `area:${config.area}` : "";
        this._engineOnly = "";
        this._typed = undefined;
        this._problems = false;
        this._selected = undefined;
        this._shown = BATCH;
        if (this._hass && this.isConnected) this._load();
    }

    set hass(hass) {
        const first = !this._hass;
        this._hass = home = hass;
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

    // Busy flows can publish every second. One refresh every five seconds is enough to read, and less often on a slow server.
    _reloadSoon() {
        this._timer ??= setTimeout(() => {
            this._timer = undefined;
            // A new request discards the answer of the previous one: let it finish first.
            if (this._request && this._request.took === undefined) this._reloadSoon();
            else if (this.isConnected && !document.hidden) this._load();
        }, Math.min(60000, Math.max(5000, 10 * (this._request?.took || 0))));
    }

    async _load() {
        const request = (this._request = { at: Date.now() });
        const now = Date.now();
        const end = now / 1000;
        const start = end - this._hours * 3600;
        const topics = this._config.topics?.[this._focus] || [];
        const isTopic = this._focus && !isEntity(this._focus);
        try {
            const query = { type: `${DOMAIN}/records`, start: new Date(start * 1000).toISOString(), limit: 2000 };
            if (isTopic) query.topics = [this._focus];
            else if (this._focus) Object.assign(query, { entity: this._focus, topics });
            else {
                if (this._family === "mqtt") query.category = "mqtt";
                else if (this._family) {
                    query.domain = this._family;
                    query.topics = Object.entries(this._config.topics || {}).filter(([id]) => this._keeps(id)).flatMap(([, list]) => list).slice(0, 50);
                }
                if (this._room) Object.assign(query, { areas: areasOf(this._hass, this._room), ...this._links() });
            }
            if (this._engineOnly) query.engine = this._engineOnly;
            if (this._problems) query.stages = ["error", "timeout"];
            const [{ records, truncated, collector }, known] = await Promise.all([
                this._hass.callWS(query), this._hass.callWS({ type: `${DOMAIN}/entities`, start: query.start }),
            ]);
            if (this._request !== request) return;
            this._collector = collector;
            this._known = new Map(Object.entries(known.entities));
            for (const [topic, count] of Object.entries(known.topics)) {
                const id = this._entityOf(topic) || topic;
                this._known.set(id, (this._known.get(id) || 0) + count);
            }
            for (const record of records) {
                const entity = !record.entities?.length && this._entityOf(record.outputTopic);
                if (entity) record.entities = [entity];
            }
            const found = this._focus
                ? [{ kind: isTopic ? "topic" : "entity", id: this._focus, records }]
                : lanes(records, this._config.max_lanes, id => this._keeps(id));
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
                // Another engine may explain the others: only claim what this one did.
                if (this._engineOnly) changes = changes.filter(change => change.record);
            }
            const used = new Set(changes.map(change => change.record?.record));
            const items = [
                ...changes.map(change => ({ key: `c${change.at}`, at: change.at, change, record: change.record })),
                ...records.filter(r => !used.has(r.record)).map(r => ({ key: r.record, at: seconds(r.observed), record: r })),
            ].sort((a, b) => b.at - a.at);
            this._data = { start, end, truncated, lanes: found, history, items };
            this._error = undefined;
        } catch (error) {
            if (this._request !== request) return;
            this._error = this._explainError(error);
        } finally {
            request.took = Date.now() - request.at;
        }
        this._render();
    }

    /** Warn that Node-RED may act without leaving a trace. */
    _silence() {
        if (this._collector?.alive !== false) return "";
        const { last } = this._collector;
        return h("p", { class: "note problem", role: "status" },
            last ? t`Le collecteur Node-RED ne donne plus de nouvelles depuis le ${new Date(last * 1000).toLocaleString(language(), { dateStyle: "short", timeStyle: "short" })}. Les flux exécutés depuis peuvent manquer.`
                : t("Le collecteur Node-RED ne donne pas de nouvelles depuis le démarrage de Home Assistant. Les flux exécutés depuis peuvent manquer."));
    }

    _explainError(error) {
        if (error?.code === "unauthorized") return t("L’historique d’audit est réservé aux administrateurs.");
        return error?.code === "unknown_command" || error?.code === "not_found"
            ? t("L’intégration nodered2homeassistant n’est pas chargée. Vérifiez-la dans Appareils et services.")
            : t`Lecture de l’historique impossible : ${error?.message || error}`;
    }

    /** The entity that the configuration ties to an MQTT topic. */
    _entityOf(topic) {
        return topic && Object.entries(this._config.topics || {}).find(([, topics]) => topics.includes(topic))?.[0];
    }

    /** MQTT topics tied to an entity by the configuration, so that the server can give them a room. */
    _links() {
        const links = Object.entries(this._config.topics || {}).flatMap(([id, topics]) => topics.map(topic => [topic, id]));
        return links.length ? { links: Object.fromEntries(links) } : {};
    }

    /** Whether an entity passes the filters on families and rooms. */
    _keeps(id) {
        const family = !this._family || familyOf(id) === this._family || (this._family === "mqtt" && isEntity(id));
        return family && (!this._room || areasOf(this._hass, this._room).includes(roomOf(this._hass, id)));
    }

    /** Rooms, grouped by floor. A whole floor can be chosen too. */
    _roomField(value, onchange, known) {
        const areas = Object.values(this._hass.areas || {});
        if (!areas.length) return "";
        const counts = {};
        for (const id of known || []) counts[roomOf(this._hass, id)] = (counts[roomOf(this._hass, id)] || 0) + 1;
        const option = (id, name, count) => h("option", { value: id, selected: id === value }, known ? `${name} (${count})` : name);
        const shown = areas.filter(area => !known || counts[area.area_id] || value === `area:${area.area_id}`).sort((a, b) => a.name.localeCompare(b.name));
        const floors = Object.values(this._hass.floors || {}).sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name));
        const rows = list => list.map(area => option(`area:${area.area_id}`, area.name, counts[area.area_id] || 0));
        const groups = floors.map(floor => {
            const list = shown.filter(area => area.floor_id === floor.floor_id);
            const id = `floor:${floor.floor_id}`;
            return (list.length > 0 || value === id) && h("optgroup", { label: floor.name },
                (list.length > 1 || value === id) && option(id, t`Tout : ${floor.name}`, list.reduce((sum, area) => sum + (counts[area.area_id] || 0), 0)), rows(list));
        });
        const others = shown.filter(area => !floors.some(floor => floor.floor_id === area.floor_id));
        return h("label", {}, t("Pièce"), h("select", { "data-key": "room", class: value ? "set" : "", onchange: e => onchange(e.target.value) },
            h("option", { value: "" }, t("Toutes")), rows(others), groups,
            (!known || counts[""] || value === "none") && option("none", t("Sans pièce"), counts[""] || 0)));
    }
    _roomName(id) { return this._hass.areas?.[id]?.name || ""; }

    /* Words */

    _name(id) { return this._hass.states[id]?.attributes.friendly_name || id; }
    _state(entity, state) {
        const known = this._hass.states[entity];
        try { return known && this._hass.formatEntityState ? this._hass.formatEntityState(known, state) : state; } catch { return state; }
    }
    _time(at, precise) {
        const date = new Date(at * 1000);
        const today = date.toDateString() === new Date().toDateString();
        return date.toLocaleString(language(), {
            ...(today ? {} : this._hours > 24 ? { weekday: "short", day: "numeric" } : { weekday: "short" }),
            hour: "2-digit", minute: "2-digit", ...(precise ? { second: "2-digit" } : {}), ...clock(),
        });
    }
    _names(record) {
        const ids = record.entities?.length ? record.entities : record.entity ? record.entity.split(", ") : [];
        const names = ids.slice(0, 2).map(id => this._name(id)).join(", ");
        return ids.length > 2 ? t`${names} et ${ids.length - 2} autres` : names;
    }
    _action(record) {
        if (record.action && !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(record.action)) return record.action;
        if (record.action) {
            const [domain, service] = record.action.split(".");
            if (domain === "script" && !VERBS[service]) return t`Lancer ${this._name(record.action)}`;
            const verb = domain === "light" && service === "turn_on" ? t("Allumer") : domain === "light" && service === "turn_off" ? t("Éteindre") : t(VERBS[service]);
            return `${verb || record.action} ${this._names(record)}`.trim();
        }
        if (record.outputType === "mqtt out") return record.outputValue ? t`Publier « ${record.outputValue} » sur ${record.outputTopic || "MQTT"}` : t`Publier sur ${record.outputTopic || "MQTT"}`;
        if (record.outputType === "event") return t`Envoyer l’événement ${record.outputTopic || ""}`;
        if (record.outputType === "http request") return t`Requête HTTP ${record.last?.name || ""}`.trim();
        if (isReported(record) && [undefined, "ha-flow-audit"].includes(record.last?.name)) return t("Action signalée");
        return record.last?.name || record.outputType || t("Fin de traitement");
    }
    /** What ran: "Node-RED, flow", "Automation, name" or "Script, name". */
    _engine(record) {
        const step = record.first || record.path?.[0] || {};
        const name = record.engine ? step.flowName : (record.last || record.path?.at(-1))?.flowName;
        return [t({ automation: "Automatisation", script: "Script" }[record.engine]) || "Node-RED", name].filter(Boolean).join(", ");
    }
    _step(step) { return step.name === step.type && HOME_STEPS[step.type] ? t(HOME_STEPS[step.type]) : step.name; }
    _rule(step) { return step.port !== undefined ? (step.rule ? t`sortie ${step.port + 1} : ${step.rule}` : t`sortie ${step.port + 1}`)
        : step.rule && (CHOICES[step.rule] ? t(CHOICES[step.rule]) : step.rule.split(", ").map(id => this._name(id)).join(", ")); }
    _openIn(record) {
        if (record.engine) {
            return record.item && h("a", { class: "link", href: `/config/${record.engine}/trace/${encodeURIComponent(record.item.id)}` }, t("Voir les traces dans Home Assistant"));
        }
        const base = String(this._config.node_red_url || "").replace(/\/+$/, "");
        const target = record.path.findLast(step => step.flow) || record.path[0];
        return /^https?:\/\//.test(base) && target.flow
            && h("a", { class: "link", target: "_blank", rel: "noreferrer", href: `${base}/#node/${encodeURIComponent(target.id)}` }, t("Ouvrir dans Node-RED"));
    }
    _next(record) {
        const next = record.consequences || [];
        return next.length > 0 && h("p", { class: "note" }, t`A aussi déclenché : ${next.map(r => `${this._engine(r)} (${this._action(r)})`).join(" ; ")}`);
    }
    _trigger(record) {
        const trigger = record.trigger || {};
        if (trigger.kind === "user") return t`${trigger.label} (compte Home Assistant)`;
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
        const card = h("ha-card", {}, this._header(), this._silence(), this._body());
        this.shadowRoot.replaceChildren(h("style", {}, CSS), card);
        if (active) [...this.shadowRoot.querySelectorAll("[data-key]")].find(e => e.dataset.key === active)?.focus({ preventScroll: true });
    }

    _header() {
        const set = change => () => { Object.assign(this, { _selected: undefined, _shown: BATCH }, change); this._load(); };
        const counts = {};
        for (const id of this._known?.keys() || []) counts[familyOf(id)] = (counts[familyOf(id)] || 0) + 1;
        if (this._family) counts[this._family] ??= 0;
        const families = Object.entries(counts).map(([id, count]) => [id, t(FAMILIES[id]) || id, count]).sort((a, b) => a[1].localeCompare(b[1]));
        const choose = change => {
            Object.assign(this, change, { _typed: undefined });
            // Keep the entity only when it passes the new filters.
            set({ _focus: this._focus && this._keeps(this._focus) ? this._focus : "" })();
        };
        return h("div", {},
            h("div", { class: "top" },
                h("h2", {}, this._config.title || t("Pourquoi c’est arrivé")),
                h("div", { class: "periods", role: "group", "aria-label": t("Période") }, PERIODS.map(([hours, label]) =>
                    h("button", { "data-key": `p${hours}`, "aria-pressed": String(hours === this._hours), onclick: set({ _hours: hours }) }, t(label))))),
            h("div", { class: "fields" },
                this._roomField(this._room, _room => choose({ _room }), [...this._known?.keys() || []].filter(isEntity)),
                h("label", {}, t("Famille"), h("select", { "data-key": "family", class: this._family ? "set" : "", onchange: e => choose({ _family: e.target.value }) },
                    h("option", { value: "" }, t("Toutes")),
                    families.map(([id, name, count]) => h("option", { value: id, selected: id === this._family }, `${name} (${count})`)))),
                h("label", {}, t("Moteur"), h("select", { "data-key": "engine", class: this._engineOnly ? "set" : "", onchange: e => set({ _engineOnly: e.target.value })() },
                    h("option", { value: "" }, t("Tous")),
                    Object.entries(ENGINES).map(([id, name]) => h("option", { value: id, selected: id === this._engineOnly }, t(name))))),
                this._picker()),
            h("div", { class: "filters" },
                h("label", { class: "check" },
                    h("input", { type: "checkbox", "data-key": "problems", checked: this._problems, onchange: e => set({ _problems: e.target.checked })() }),
                    t("Anomalies seulement"))));
    }

    /** A search field and its suggestions. Kept between renders, so that typing is never interrupted. */
    _picker() {
        if (!this._field) {
            const input = h("input", { type: "text", role: "combobox", "data-key": "entity", "aria-autocomplete": "list", "aria-controls": "options", autocomplete: "off", spellcheck: "false",
                oninput: () => { this._typed = input.value; this._at = 0; this._suggest(); },
                onfocus: () => { if (this._typed !== undefined) return; this._typed = ""; this._at = -1; input.select(); this._suggest(); },
                onclick: () => { if (this._typed === undefined) { this._typed = ""; this._at = -1; this._suggest(); } },
                onkeydown: e => {
                    const shown = this._options || [];
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                        if (this._typed === undefined) this._typed = "";
                        this._at = Math.max(0, Math.min(shown.length - 1, (this._at ?? -1) + (e.key === "ArrowDown" ? 1 : -1)));
                        this._suggest();
                    } else if (e.key === "Enter" && shown[this._at]) this._pick(shown[this._at].id);
                    else if (e.key === "Escape" && this._typed !== undefined) this._closePicker();
                    else return;
                    e.preventDefault();
                },
                // A render moves the focus away then back: look once it has settled.
                onblur: () => setTimeout(() => { if (this.shadowRoot.activeElement !== input) this._closePicker(); }) });
            const clear = h("button", { class: "clear", type: "button", "aria-label": t("Toutes les entités"), onclick: () => this._pick("") }, "×");
            this._field = { input, clear, box: h("label", { class: "search" }, t("Entité ou topic"), input), list: h("div", { class: "options", id: "options", role: "listbox", "aria-label": t("Entité ou topic") }) };
            this._field.wrap = h("div", { class: "search" }, this._field.box, clear);
        }
        this._suggest();
        return [this._field.wrap, this._field.list];
    }

    _pick(id) {
        Object.assign(this, { _focus: id, _selected: undefined, _shown: BATCH });
        this._field.input.blur();
        this._closePicker();
        this._load();
    }

    _closePicker() {
        this._typed = undefined;
        this._suggest();
    }

    _suggest() {
        const { input, clear, list } = this._field;
        const open = this._typed !== undefined;
        if (!open) input.value = this._focus ? this._name(this._focus) : "";
        input.placeholder = t("Toutes : nom, pièce…");
        input.className = this._focus ? "set" : "";
        input.setAttribute("aria-expanded", String(open));
        clear.hidden = !this._focus;
        list.hidden = !open;
        this._options = [];
        if (!open) { list.replaceChildren(); input.removeAttribute("aria-activedescendant"); return; }
        const known = this._known || new Map();
        // Once something is typed, entities without any action can be explained too.
        const ids = new Set([...known.keys(), ...(this._typed.trim() ? Object.keys(this._hass.states) : [])]);
        const found = matching([...ids].filter(id => this._keeps(id) && (this._family !== "mqtt" || known.has(id)))
            .map(id => ({ id, name: this._name(id), room: this._roomName(roomOf(this._hass, id)), count: known.get(id) || 0 })), this._typed);
        this._options = found.slice(0, 50);
        list.replaceChildren(...this._options.map(({ id, name, room, count }, i) => h("button", { type: "button", role: "option", tabindex: "-1", id: `option${i}`,
            class: i === this._at ? "at" : "", "aria-selected": String(i === this._at), onmousedown: e => e.preventDefault(), onclick: () => this._pick(id) },
            h("span", {}, name, name !== id && h("small", {}, [room, id].filter(Boolean).join(" · "))), h("span", { class: "count" }, count ? many(count) : t("aucune action")))),
            ...(found.length > 50 ? [h("p", { class: "note" }, t`${found.length - 50} autres : précisez la recherche.`)] : []),
            ...(found.length ? [] : [h("p", { class: "note" }, t("Aucune entité ne correspond."))]));
        if (this._options[this._at]) input.setAttribute("aria-activedescendant", `option${this._at}`);
        else input.removeAttribute("aria-activedescendant");
        list.children[this._at]?.scrollIntoView({ block: "nearest" });
    }

    _body() {
        if (this._error) return h("p", { class: "note problem", role: "alert" }, this._error);
        if (!this._data) return h("p", { class: "note" }, t("Lecture de l’historique…"));
        const { items, truncated } = this._data;
        if (!items.length) {
            return h("p", { class: "note" }, this._problems ? t("Aucune anomalie sur cette période.")
                : this._focus || this._family || this._room || this._engineOnly ? t("Aucun événement ne correspond. Élargissez la période ou retirez un filtre.")
                : t("Aucun bilan sur cette période. Élargissez la période, ou vérifiez les options de l’intégration et, pour Node-RED, que le nœud Audit HA global est relié à un nœud mqtt out et déployé."));
        }
        return h("div", {}, this._timeline(),
            truncated && h("p", { class: "note" }, t("Seuls les 2 000 bilans les plus récents sont affichés. Choisissez une entité ou une période plus courte.")),
            h("div", { class: this._selected ? "split" : "" }, this._selected && this._why(), this._list()));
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
            return h("button", { class: "lane", "data-key": `l${lane.id}`, onclick: pick, "aria-label": `${this._name(lane.id)}, ${many(count)}` },
                h("span", { class: "name" }, h("span", {}, this._name(lane.id)), h("span", {}, many(count))),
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
            ticks.push(h("span", { style: { left: left(at) } }, new Date(at * 1000).toLocaleString(language(),
                this._hours > 24 ? { weekday: "short" } : { hour: "2-digit", minute: "2-digit", ...clock() })));
        }
        const sample = (cls, text) => h("span", {}, h("i", {}, h("span", { class: cls })), text);
        return h("div", { class: this._focus ? "focus" : "" }, rows, h("div", { class: "axis", "aria-hidden": "true" }, ticks),
            h("div", { class: "legend" }, sample("on", t("actif")), sample("mark", t("action")),
                this._focus && !this._problems && sample("mark none", t("autre origine")), sample("mark error", t("erreur")), sample("mark timeout", t("sans retour"))));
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
            ]).then(([record, origin]) => done({ record, origin }), () => done({ problem: t("Ce bilan n’est plus dans l’historique.") }));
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
            return t`l’automatisation Home Assistant « ${event.context_name || event.context_entity_id_name || event.context_entity_id} »`;
        }
        if (event.context_user_id) {
            const person = Object.values(this._hass.states).find(s => s.entity_id.startsWith("person.") && s.attributes.user_id === event.context_user_id);
            return person ? t`un appel fait avec le compte ${person.attributes.friendly_name}` : t("un appel fait avec le compte d’un utilisateur ou d’un service");
        }
        if (event.context_entity_id) return event.context_entity_id_name || event.context_entity_id;
        return "";
    }

    _why() {
        const item = this._data.items.find(i => i.key === this._selected);
        if (!item) return "";
        const { change } = item;
        const title = change ? t`${this._name(change.entity)} passe à « ${this._state(change.entity, change.to)} », ${this._time(change.at, true)}`
            : `${this._action(item.record)}, ${this._time(item.at, true)}`;
        const trust = change && { proven: t("Lien certain : Home Assistant attribue ce changement à cette action."),
            probable: t("Lien probable : cette action visait l’entité au même moment, sans preuve de Home Assistant.") }[change.level];
        return h("section", { class: "why", "aria-live": "polite" },
            h("header", {}, h("h3", {}, title), h("button", { class: "close", "aria-label": t("Fermer"), onclick: () => this._choose(item) }, "×")),
            trust && h("p", { class: "note" }, trust),
            !this._detail ? h("p", { class: "note" }, t("Lecture du parcours…"))
                : this._detail.problem ? h("p", { class: "note problem" }, this._detail.problem)
                    : this._detail.record ? [
                        this._detail.origin && h("p", { class: "note problem" }, t`Attention, le journal de Home Assistant indique une autre origine : ${this._detail.origin}.`),
                        chainOf(this._detail.record).map((part, i, all) => [
                            h("h4", { class: "engine" }, all.length > 1 ? `${i + 1}. ${this._engine(part)}` : this._engine(part)),
                            this._route(part, i === all.length - 1 ? item : {})]),
                        this._next(this._detail.record)]
                        : h("p", { class: "note" }, this._detail.origin
                            ? t`Aucune action observée. D’après le journal, l’origine est ${this._detail.origin}.`
                            : t("Aucune action observée, et le journal n’indique pas d’origine. L’appareil a pu changer seul : interrupteur, application du fabricant ou délai interne.")));
    }

    _route(record, item) {
        const steps = visibleSteps(record.path);
        const hidden = !this._allSteps && steps.length > 9 ? steps.length - 7 : 0;
        const colour = type => (NODE_COLOURS.find(([test]) => test.test(type)) || [0, "#dddddd"])[1];
        const list = steps.map((step, i) => {
            const first = i === 0;
            const last = i === steps.length - 1;
            const label = first ? this._trigger(record) || step.name : last && (record.action || ["mqtt out", "event"].includes(record.outputType)) ? this._action(record) : this._step(step);
            const aside = [
                first && h("b", {}, this._time(seconds(record.started), true)),
                label !== step.name && step.name !== step.type && step.name,
                first && record.trigger?.previous && t`avant : ${this._state(record.trigger.label, record.trigger.previous)}`,
                !(last && record.engine) && this._rule(step),
                step.flowName && step.flow !== steps[i - 1]?.flow && (record.engine ? i > 0 && t`script ${step.flowName}` : t`flux ${step.flowName}`),
                step.rebuilt && t("suivi reconstitué (nouveau message)"),
            ].filter(Boolean);
            return h("li", {},
                step.wait >= 1 && h("span", { class: "wait" }, t`${duration(step.wait)} plus tard`),
                h("span", { class: "node", style: { background: colour(step.type) } }, label),
                h("span", { class: "aside" }, aside.map(text => typeof text === "string" ? h("div", {}, text) : h("div", {}, text))));
        });
        if (hidden) {
            list.splice(3, hidden, h("li", {}, h("button", { class: "more", "data-key": "more", onclick: () => { this._allSteps = true; this._render(); } }, t`Afficher ${hidden} étapes`)));
        }
        const effects = record.effects || [];
        const change = item.change;
        const shown = effects.length ? effects : change ? [{ entity: change.entity, at: change.at, old: change.from, new: change.to }] : [];
        for (const effect of shown.slice(0, 8)) {
            list.push(h("li", {}, h("span", { class: "node effect" }, effect.old ? t`${this._name(effect.entity)} : ${this._state(effect.entity, effect.old)} puis ${this._state(effect.entity, effect.new)}` : t`${this._name(effect.entity)} : ${this._state(effect.entity, effect.new)}`),
                h("span", { class: "aside" }, h("b", {}, this._time(effect.at, true)), h("div", {}, effects.length ? t("Certain") : t("Probable")))));
        }
        if (shown.length > 8) list.push(h("li", {}, h("span", { class: "aside" }, t`et ${shown.length - 8} autres changements`)));
        if (record.stage === "error" || record.stage === "timeout") {
            list.push(h("li", {}, h("span", { class: "node failed" }, record.stage === "error" ? t`Erreur ${record.error || ""}`.trim() : t("Aucun retour dans le délai"))));
        } else if (!shown.length && isReported(record)) {
            list.push(h("li", {}, h("span", { class: "aside", style: { "grid-column": "1 / -1" } }, t("Action signalée par un nœud Audit HA."))));
        } else if (!shown.length && record.action) {
            list.push(h("li", {}, h("span", { class: "aside", style: { "grid-column": "1 / -1" } },
                record.context ? t("Aucun changement d’état : l’entité était déjà dans cet état, ou l’appareil n’a pas réagi.")
                    : t("Effet inconnu. Relancez « Activer l’audit des nœuds Action » dans le collecteur, puis déployez, pour relier l’appel aux changements."))));
        }
        return h("div", {}, h("ol", { class: "route" }, list),
            record.omitted > 0 && h("p", { class: "note" }, t`${record.omitted} étapes intermédiaires n’ont pas été conservées.`),
            this._openIn(record));
    }

    _list() {
        const { items } = this._data;
        const rows = items.slice(0, this._shown).map(item => {
            const { change, record } = item;
            const what = change ? t`${this._state(change.entity, change.from)} puis ${this._state(change.entity, change.to)}` : this._action(record);
            const cause = record ? `${this._engine(record)}. ${t`Déclenché par ${this._trigger(record)}`}` : t("Pas d’action observée");
            const tag = change ? { proven: t("Certain"), probable: t("Probable"), none: "" }[change.level] : record.stage === "returned" ? "" : t(STAGES[record.stage]);
            return h("li", {}, h("button", { class: "row", "data-key": item.key, "aria-expanded": String(item.key === this._selected), onclick: () => this._choose(item) },
                h("time", {}, this._time(item.at, this._hours <= 6)),
                h("span", {}, h("div", { class: "what" }, what), h("div", { class: "cause" }, cause)),
                h("span", { class: `tag ${change ? "" : record.stage}` }, tag)));
        });
        const rest = items.length - rows.length;
        return h("div", {}, h("ul", { class: "list" }, rows),
            rest > 0 && h("button", { class: "load", "data-key": "load", onclick: () => { this._shown += BATCH; this._render(); } }, t`Afficher ${Math.min(rest, BATCH)} événements de plus`));
    }
}

const CATEGORIES = {
    light: "Lumières", switch: "Interrupteurs et prises", alarm_control_panel: "Alarme", cover: "Volets et portails",
    climate: "Chauffage et climatisation", water_heater: "Eau chaude", lock: "Serrures", fan: "Ventilation", valve: "Vannes",
    media_player: "Multimédia", vacuum: "Aspirateur", camera: "Caméras", siren: "Sirène", notify: "Notifications",
    scene: "Scènes", script: "Scripts", automation: "Automatisations", input_boolean: "Entrées virtuelles",
    reported: "Actions signalées", event: "Événements", mqtt: "Commandes MQTT directes", http: "Requêtes HTTP", action: "Nœuds Action non identifiés", other: "Autres traitements",
};
// Domains of the entities, for the first filter of the "why" card.
const FAMILIES = {
    ...Object.fromEntries(Object.entries(CATEGORIES).filter(([id]) => !["reported", "event", "http", "action", "other"].includes(id))),
    sensor: "Capteurs", binary_sensor: "Détecteurs", button: "Boutons", number: "Réglages numériques", select: "Listes de choix",
    input_number: "Entrées numériques", input_select: "Entrées à choix", input_text: "Entrées de texte", input_datetime: "Entrées de date",
    input_button: "Boutons virtuels", timer: "Minuteurs", counter: "Compteurs", group: "Groupes", humidifier: "Humidificateurs", person: "Personnes",
};
const KINDS = { mqtt: "MQTT", http: "HTTP", ha: "Home Assistant", inject: "Minuterie ou inject", user: "Appel d’un utilisateur", other: "Autre" };
const ENGINES = { nodered: "Node-RED", automation: "Automatisations", script: "Scripts", mixed: "Mixte (Node-RED et Home Assistant)" };
const RESULTS = { problem: "Anomalies", confirmed: "Changement confirmé", unconfirmed: "Sans changement constaté" };
const NO_FILTER = { room: "", engine: "", category: "", kind: "", flow: "", result: "", search: "" };

class NodeRedAuditCard extends NodeRedFlowCard {
    static getConfigForm() {
        return {
            schema: [
                { name: "title", selector: { text: {} } },
                { name: "hours", selector: { select: { mode: "dropdown", options: [["24", "24 h"], ["168", t("7 jours")], ["720", t("30 jours")]].map(([value, label]) => ({ value, label })) } } },
                { name: "view", selector: { select: { mode: "dropdown", options: [{ value: "bars", label: t("Barres") }, { value: "calendar", label: t("Calendrier") }] } } },
                { name: "area", selector: { area: {} } },
                { name: "flow", selector: { text: {} } },
                { name: "node_red_url", selector: { text: { type: "url" } } },
                { name: "topics", selector: { object: {} } },
            ],
            computeLabel: field => ({ title: t("Titre"), hours: t("Période affichée"), view: t("Affichage à l’ouverture"), area: t("Pièce affichée (vide : toutes)"), flow: t("Flux affiché à l’ouverture"), node_red_url: t("Adresse de Node-RED"), topics: t("Topics MQTT par entité") })[field.name],
            computeHelper: field => ({ flow: t("Nom de l’onglet Node-RED, de l’automatisation ou du script. Vide : tous."), node_red_url: t("Ajoute un lien vers le nœud dans l’éditeur."),
                topics: t("Inutile si l’appareil est en découverte MQTT. Exemple : light.salon: [zigbee2mqtt/salon/set]") })[field.name],
        };
    }

    static getStubConfig() { return { hours: 168 }; }
    getCardSize() { return 12; }

    setConfig(config) {
        for (const [entity, topics] of Object.entries(config.topics || {})) {
            if (!Array.isArray(topics)) throw new Error(t`topics : ${entity} attend une liste`);
        }
        this._config = { ...config };
        this._hours = Number(config.hours) || 168;
        this._filters = { ...NO_FILTER, room: config.area ? `area:${config.area}` : "", flow: config.flow || "" };
        this._zoom = [];
        this._dates = undefined;
        this._open = undefined;
        this._calendar = config.view === "calendar";
        this._slot = undefined;
        this._shown = BATCH;
        if (this._hass && this.isConnected) this._load();
    }

    /** Change the selection, then read it again from the start. */
    _set(change) {
        Object.assign(this, { _open: undefined, _slot: undefined, _shown: BATCH }, change);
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
        delete query.room;
        if (this._filters.room) Object.assign(query, { areas: areasOf(this._hass, this._filters.room), ...this._links() });
        if (text) {
            query.search = this._filters.search.trim().slice(0, 100);
            // Names given in Home Assistant are unknown to Node-RED: translate them.
            query.search_entities = Object.values(this._hass.states)
                .filter(state => state.attributes.friendly_name?.toLowerCase().includes(text)).slice(0, 100).map(state => state.entity_id);
        }
        return query;
    }

    async _load() {
        const request = (this._request = { at: Date.now() });
        const [start, end] = this._range();
        const days = this._calendar && calendarSlots(start, end);
        const { step, edges } = days ? { edges: [...days.flat().map(([from]) => from), end] } : chartEdges(start, end);
        // The calendar shows whole days. The list follows the chosen slot.
        const [first, last] = this._slot || [edges[0], end];
        const query = this._query();
        const iso = at => new Date(at * 1000).toISOString();
        try {
            const [summary, list] = await Promise.all([
                this._hass.callWS({ type: `${DOMAIN}/summary`, edges, ...query }),
                this._hass.callWS({ type: `${DOMAIN}/records`, start: iso(first), end: iso(last), limit: Math.min(2000, this._shown), ...query }),
            ]);
            if (this._request !== request) return;
            this._data = { start, end, step, edges, days, ...summary, records: list.records, truncated: list.truncated };
            this._collector = list.collector;
            this._error = undefined;
        } catch (error) {
            if (this._request !== request) return;
            this._error = this._explainError(error);
        } finally {
            request.took = Date.now() - request.at;
        }
        this._render();
    }

    /* Selection */

    _header() {
        return h("div", {}, this._top(),
            h("div", { class: "periods views", role: "group", "aria-label": t("Affichage") },
                [[false, t("Barres")], [true, t("Calendrier")]].map(([calendar, label]) => h("button", { "data-key": `v${calendar}`,
                    "aria-pressed": String(this._calendar === calendar), onclick: () => this._set({ _calendar: calendar, _zoom: [] }) }, label))),
            this._fields());
    }

    _top(title = t("Journal d’audit"), extra) {
        return h("div", { class: "top" },
            h("h2", {}, this._config.title || title), extra,
            h("div", { class: "periods", role: "group", "aria-label": t("Période") },
                [[24, "24 h"], [168, "7 j"], [720, "30 j"]].map(([hours, label]) => h("button", { "data-key": `p${hours}`,
                    "aria-pressed": String(!this._dates && hours === this._hours), onclick: () => this._set({ _hours: hours, _dates: undefined, _zoom: [] }) }, t(label))),
                h("button", { "data-key": "dates", "aria-pressed": String(!!this._dates), onclick: () => { this._dates ??= { from: "", to: "" }; this._render(); } }, t("Dates"))));
    }

    _fields() {
        const facets = this._data?.facets || {};
        const field = (key, label, all, names) => {
            const counts = facets[key] || {};
            const value = this._filters[key];
            const options = [...new Set([...Object.keys(names || {}).filter(k => k in counts || key === "result"), ...Object.keys(counts), value])]
                .filter(Boolean).map(k => [k, names?.[k] ? t(names[k]) : k]).sort((a, b) => key === "result" ? 0 : a[1].localeCompare(b[1]));
            return h("label", {}, label, h("select", { "data-key": key, class: value ? "set" : "", onchange: e => this._set({ _filters: { ...this._filters, [key]: e.target.value } }) },
                h("option", { value: "" }, all),
                options.map(([k, name]) => h("option", { value: k, selected: k === value }, key === "result" ? name : `${name} (${counts[k] || 0})`))));
        };
        // Kept between renders, so that typing is never interrupted.
        this._input ??= h("input", { type: "search", "data-key": "search", placeholder: t("Entité, nœud, topic…"), oninput: () => {
            clearTimeout(this._typing);
            this._typing = setTimeout(() => this._set({ _filters: { ...this._filters, search: this._input.value } }), 400);
        } });
        const date = (key, label) => h("label", {}, label, h("input", { type: "date", "data-key": key, value: this._dates[key],
            onchange: e => { this._dates = { ...this._dates, [key]: e.target.value }; if (this._dates.from && this._dates.to) this._set({ _zoom: [] }); } }));
        return h("div", { class: "fields" },
                this._dates && [date("from", t("Du")), date("to", t("Au"))],
                this._roomField(this._filters.room, room => this._set({ _filters: { ...this._filters, room } })),
                field("category", t("Type d’événement"), t("Tous"), CATEGORIES), field("kind", t("Origine"), t("Toutes"), KINDS),
                field("engine", t("Moteur"), t("Tous"), ENGINES), field("flow", t("Flux, automatisation ou script"), t("Tous")), field("result", t("Résultat"), t("Tous"), RESULTS),
                h("label", { class: "wide" }, t("Rechercher"), this._input));
    }

    _body() {
        if (this._error) return h("p", { class: "note problem", role: "alert" }, this._error);
        if (!this._data) return h("p", { class: "note" }, t("Lecture de l’historique…"));
        const { records, total, oldest, start } = this._data;
        const { edges, days } = this._data;
        const count = total.reduce((sum, value, i) => this._slot && this._slot[0] !== edges[i] ? sum : sum + value, 0);
        const filtered = Object.values(this._filters).some(Boolean);
        const back = this._zoom.length > 0 || !!this._slot;
        return h("div", {}, days ? this._grid() : this._chart(),
            h("div", { class: "bar", role: "status" }, h("span", {}, `${many(count)}${back ? `, ${this._span()}` : ""}`),
                h("span", {},
                    back && h("button", { "data-key": "back", onclick: () => this._set({ _zoom: this._zoom.slice(0, -1) }) }, this._slot ? t("Tout le calendrier") : t("Élargir la période")), back && filtered && " · ",
                    filtered && h("button", { "data-key": "reset", onclick: () => this._reset() }, t("Retirer les filtres")))),
            oldest && oldest > start + 86400 && h("p", { class: "note" }, t`L’historique commence le ${this._date(oldest)}. La durée de conservation se règle dans les options de l’intégration.`),
            records.length ? this._journal() : h("p", { class: "note" }, filtered || back ? t("Aucun événement ne correspond. Élargissez la période ou retirez un filtre.")
                : t("Aucun bilan sur cette période. Vérifiez les options de l’intégration et, pour Node-RED, que le nœud Audit HA global est relié à un nœud mqtt out et déployé.")));
    }

    _reset() {
        clearTimeout(this._typing);
        this._input.value = "";
        this._set({ _filters: { ...NO_FILTER } });
    }

    _format(at, options) { return new Date(at * 1000).toLocaleString(language(), { ...clock(), ...options }); }
    _date(at) { return this._format(at, { weekday: "long", day: "numeric", month: "long" }); }
    _clock(at, precise) { return this._format(at, { hour: "2-digit", minute: "2-digit", ...(precise ? { second: "2-digit" } : {}) }); }
    _span() {
        const [from, to] = this._slot || this._range();
        return to - from >= 80000 ? this._date(from) : t`${this._date(from)} de ${this._clock(from)} à ${this._clock(to)}`;
    }

    _chart() {
        const { edges, step, total, problems } = this._data;
        const max = Math.max(1, ...total);
        const every = Math.ceil(total.length / 7);
        return h("div", { class: "chart", role: "group", "aria-label": t("Nombre d’événements dans le temps") }, total.map((count, i) => {
            const [from, to] = [edges[i], edges[i + 1]];
            const name = step >= 86400 ? this._format(from, step === 86400 && total.length < 9 ? { weekday: "short" } : { day: "numeric", month: "numeric" }) : this._clock(from);
            const size = value => ({ height: `${value ? Math.max(3, value / max * 70) : 0}px` });
            return h("button", { "data-key": `b${from}`, disabled: !count || to - from <= 300, onclick: () => this._set({ _zoom: [...this._zoom, [from, to]] }),
                "aria-label": `${step >= 86400 ? this._date(from) : this._clock(from)}, ${many(count)}, ${t`anomalies : ${problems[i]}`}` },
                h("span", { class: "plot" }, h("i", { class: "bad", style: size(problems[i]) }), h("i", { style: size(count - problems[i]) })),
                h("span", { class: "tick" }, i % every ? "" : name));
        }));
    }

    _grid() {
        const { days, total, problems } = this._data;
        const max = Math.max(1, ...total);
        let i = 0;
        const rows = days.map(slots => h("div", {},
            h("span", { class: "label" }, this._format(slots[0][0], { weekday: "short", day: "numeric" })),
            Array.from({ length: 12 }, (_, column) => {
                const slot = slots[column];
                if (!slot) return h("span", { class: "slot none" });
                const [count, bad] = [total[i], problems[i]];
                i += 1;
                const chosen = this._slot?.[0] === slot[0];
                return h("button", { "data-key": `s${slot[0]}`, class: `slot ${bad ? "bad" : count ? `l${Math.ceil(count / max * 4)}` : ""}`, "aria-pressed": String(chosen),
                    "aria-label": `${this._date(slot[0])}, ${this._clock(slot[0])}, ${many(count)}${bad ? `, ${t`anomalies : ${bad}`}` : ""}`,
                    onclick: () => this._set({ _slot: chosen ? undefined : slot }) }, count ? String(count) : "");
            })));
        const hour = value => new Date(2000, 0, 1, value).toLocaleString(language(), { hour: "numeric", ...clock() });
        return h("div", { class: "calendar", role: "group", "aria-label": t("Activité par jour et par tranche de deux heures") }, rows,
            h("div", { class: "hours", "aria-hidden": "true" }, h("span", { class: "label" }), [0, 6, 12, 18].map(value => h("span", {}, hour(value)))),
            h("p", { class: "note" }, t("Plus la couleur est marquée, plus il y a eu d’actions. Une case rouge contient une anomalie.")));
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
            const tag = ["error", "timeout"].includes(record.stage) ? t(STAGES[record.stage]) : record.effects?.length ? t("Confirmé") : "";
            parts.push(h("div", {},
                h("button", { class: "row", "data-key": record.record, "aria-expanded": String(open), onclick: () => this._toggle(record) },
                    h("time", {}, this._clock(at)),
                    h("span", {}, h("div", { class: "what" }, this._action(record)), h("div", { class: "cause" }, `${this._engine(record)}. ${t`Déclenché par ${this._trigger(record)}`}`)),
                    h("span", { class: `tag ${record.stage}` }, tag)),
                open && this._run()));
        }
        return h("div", {}, parts, truncated && (this._shown < 2000
            ? h("button", { class: "load", "data-key": "load", onclick: () => { this._shown += BATCH; this._load(); } }, t("Afficher plus d’événements"))
            : h("p", { class: "note" }, t("Seuls les 2 000 plus récents sont listés. Touchez une barre ou ajoutez un filtre pour voir les autres."))));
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
        if (problem) return h("div", { class: "run" }, h("p", { class: "note problem" }, t("Ce bilan n’est plus dans l’historique.")));
        const button = (to, label, sign) => h("button", { "data-key": label, "aria-label": label, disabled: !runs[to], onclick: () => this._show(to) }, sign);
        const at = detail && seconds(detail.started);
        return h("div", { class: "run", "aria-live": "polite" },
            h("div", { class: "pager" }, button(index + 1, t("Exécution précédente"), "‹"),
                h("span", {}, at ? `${this._format(at, { weekday: "short", day: "numeric", month: "short" })}, ${this._clock(at, true)}` : t("Lecture…"),
                    h("small", {}, runs.length > 1 ? (more ? t`Exécution ${runs.length - index} sur ${runs.length} (les plus récentes)` : t`Exécution ${runs.length - index} sur ${runs.length}`) : t("Seule exécution connue"))),
                button(index - 1, t("Exécution suivante"), "›")),
            detail && chainOf(detail).map((part, i, all) => [
                h("h4", { class: "engine" }, all.length > 1 ? `${i + 1}. ${this._engine(part)}` : this._engine(part)), this._sequence(part)]),
            detail && this._next(detail));
    }

    /** Steps, effects and errors of one run, ready to be drawn. */
    _entries(record) {
        const colour = type => (NODE_COLOURS.find(([test]) => test.test(type)) || [0, "#dddddd"])[1];
        const entries = sequenceSteps(record).map((step, i, all) => {
            const label = i === all.length - 1 && step.column === 3 ? this._action(record) : this._step(step);
            return { column: step.column, colour: colour(step.type), label, time: step.time, wait: step.wait, notes: [
                step.wait >= 1 && t`${duration(step.wait)} plus tard`,
                i === 0 && this._trigger(record) !== step.name && this._trigger(record),
                label !== step.name && step.name !== step.type && step.name,
                i === 0 && record.trigger?.previous && t`avant : ${this._state(record.trigger.label, record.trigger.previous)}`,
                !(record.engine && step.column === 3) && this._rule(step),
                step.flowName && step.flow !== all[i - 1]?.flow && (record.engine ? i > 0 && t`script ${step.flowName}` : t`flux ${step.flowName}`),
                step.rebuilt && t("suivi reconstitué"),
            ].filter(Boolean) };
        });
        for (const effect of (record.effects || []).slice(0, 8)) {
            entries.push({ column: 3, cls: "effect", label: t`${this._name(effect.entity)} : ${this._state(effect.entity, effect.new)}`, time: effect.at,
                notes: effect.old ? [t`avant : ${this._state(effect.entity, effect.old)}`] : [] });
        }
        if (record.stage === "error" || record.stage === "timeout") {
            entries.push({ column: 3, cls: "failed", label: record.stage === "error" ? t`Erreur ${record.error || ""}`.trim() : t("Aucun retour dans le délai"),
                time: seconds(record.observed), notes: [] });
        }
        return entries;
    }

    _verdict(record) {
        const effects = record.effects || [];
        const verdict = effects.length ? t("Confirmé : Home Assistant attribue ces changements à cet appel.")
            : isReported(record) ? t("Action signalée par un nœud Audit HA.")
            : record.stage !== "returned" ? "" : record.context ? t("Aucun changement d’état : l’entité était déjà dans cet état, ou l’appareil n’a pas réagi.")
                : record.outputType === "mqtt out" ? t("Message envoyé en MQTT. Home Assistant ne peut pas confirmer son effet.")
                    : record.action ? t("Effet inconnu : relancez « Activer l’audit des nœuds Action » dans le collecteur, puis déployez.") : "";
        return [effects.length > 8 && h("p", { class: "note" }, t`et ${effects.length - 8} autres changements`),
            record.omitted > 0 && h("p", { class: "note" }, t`${record.omitted} étapes intermédiaires n’ont pas été conservées.`),
            verdict && h("p", { class: "note" }, verdict)];
    }

    _sequence(record) {
        const steps = this._entries(record).map(({ column, colour, cls = "", label, time, notes }) => h("div", { class: "lanes3 step" }, h("div", { style: { "grid-column": column } },
            h("div", { class: `node ${cls}`, style: colour ? { background: colour } : {} }, label),
            h("div", { class: "info" }, h("div", {}, this._clock(time, true)), notes.map(note => h("div", {}, note))))));
        return h("div", {}, h("div", { class: "lanes3 head" }, h("span", {}, t("Origine")), h("span", {}, record.engine ? "Home Assistant" : "Node-RED"), h("span", {}, t("Maison"))), steps,
            this._verdict(record), this._openIn(record));
    }
}

// What people and flows act on. Sensors change on their own: nobody has to explain them.
const ACTED = new Set(["light", "switch", "cover", "lock", "alarm_control_panel", "climate", "water_heater", "fan", "valve", "media_player", "vacuum", "siren", "humidifier", "input_boolean", "lawn_mower"]);
const DAY_PARTS = [["22:00-06:00", "Nuit"], ["06:00-12:00", "Matin"], ["12:00-18:00", "Après-midi"], ["18:00-22:00", "Soirée"]];
// Value sent to the server (times/seconds), times, minutes.
const REPEATS = [["4/600", 4, 10], ["10/3600", 10, 60], ["3/60", 3, 1]];
const ENGINE_COLOURS = { nodered: "#a0568f", automation: "#3d7ebd", script: "#3f9271" };

/** Everything at once, for a large screen: rooms over time, who acts, the audit trail and the detail of one event. */
class NodeRedExplorerCard extends NodeRedAuditCard {
    static getConfigForm() {
        return {
            schema: [
                { name: "title", selector: { text: {} } },
                { name: "hours", selector: { select: { mode: "dropdown", options: [["24", "24 h"], ["168", t("7 jours")], ["720", t("30 jours")]].map(([value, label]) => ({ value, label })) } } },
                { name: "area", selector: { area: {} } },
                { name: "node_red_url", selector: { text: { type: "url" } } },
                { name: "topics", selector: { object: {} } },
            ],
            computeLabel: field => ({ title: t("Titre"), hours: t("Période affichée"), area: t("Pièce affichée (vide : toutes)"), node_red_url: t("Adresse de Node-RED"), topics: t("Topics MQTT par entité") })[field.name],
            computeHelper: field => ({ node_red_url: t("Ajoute un lien vers le nœud dans l’éditeur."), topics: t("Inutile si l’appareil est en découverte MQTT. Exemple : light.salon: [zigbee2mqtt/salon/set]") })[field.name],
        };
    }

    static getStubConfig() { return { hours: 24 }; }
    getCardSize() { return 20; }
    getGridOptions() { return { columns: "full", min_columns: 12 }; }

    setConfig(config) {
        super.setConfig({ hours: 24, ...config });
    }

    /** Add the filters that only this card has. */
    _query() {
        const { show, day, person, repeat, slower } = this._filters;
        const query = super._query();
        for (const key of ["show", "day", "person", "repeat", "slower"]) delete query[key];
        if (day) {
            const windows = dayWindows(...this._range(), day);
            // Those hours may not have come yet: ask for a period that holds nothing.
            query.windows = windows.length ? windows : [[0, 0]];
        }
        if (person && show !== "unexplained") query.person = person;
        if (repeat) query.repeat = repeat.split("/").map(Number);
        if (slower) query.slower = Number(slower);
        return query;
    }

    // Changes without an action come from the logbook: no need to read it again after each record.
    _reloadSoon() { if (this._filters.show !== "unexplained") super._reloadSoon(); }

    async _load() {
        if (this._filters.show === "unexplained") return this._loadChanges();
        const request = (this._request = { at: Date.now() });
        const [start, end] = this._range();
        const { step, edges } = chartEdges(start, end, 60, MAP_STEPS);
        const [first, last] = this._slot || [start, end];
        const query = this._query();
        // The map keeps every room, so that another one stays one click away.
        const everywhere = { ...query, ...this._links() };
        delete everywhere.areas;
        const iso = at => new Date(at * 1000).toISOString();
        const call = (type, message) => this._hass.callWS({ type: `${DOMAIN}/${type}`, ...message });
        try {
            const [summary, rooms, list] = await Promise.all([
                call("summary", { edges, ...query }), call("rooms", { edges, ...everywhere }),
                call("records", { start: iso(first), end: iso(last), limit: Math.min(2000, this._shown), ...query }),
            ]);
            if (this._request !== request) return;
            this._collector = list.collector;
            this._data = { start, end, step, edges, ...summary, rooms, records: list.records, truncated: list.truncated };
            this._error = undefined;
            // There is room for a detail: never leave it empty.
            if (!this._open && list.records.length) { this._toggle(list.records[0]); return; }
        } catch (error) {
            if (this._request !== request) return;
            this._error = this._explainError(error);
        } finally {
            request.took = Date.now() - request.at;
        }
        this._render();
    }

    /** Compare the logbook with what is recorded, and keep what nothing explains. */
    async _loadChanges() {
        const request = (this._request = { at: Date.now() });
        const [start, end] = this._range();
        const { step, edges } = chartEdges(start, end, 60, MAP_STEPS);
        const { category, search, room, day, person, repeat } = this._filters;
        const text = search ? search.trim() : "";
        const wanted = Object.keys(this._hass.states).filter(id => ACTED.has(familyOf(id)) && !this._hass.entities?.[id]?.hidden);
        const chosen = room && areasOf(this._hass, room);
        const windows = day && dayWindows(start, end, day);
        const iso = at => new Date(at * 1000).toISOString();
        this._data = undefined;
        this._render();
        try {
            const [events, proofs] = await Promise.all([
                wanted.length ? this._hass.callWS({ type: "logbook/get_events", start_time: iso(start), end_time: iso(end), entity_ids: wanted }).catch(() => { throw new Error(t("le journal de Home Assistant n’est pas disponible")); }) : [],
                this._hass.callWS({ type: `${DOMAIN}/proofs`, start: start - 60, end: end + 60, entities: wanted.slice(0, 5000), ...this._links() }),
            ]);
            if (this._request !== request) return;
            let changes = unexplained(events, proofs).map(change => ({ ...change, key: `${change.entity}${change.at}`, room: roomOf(this._hass, change.entity), author: this._author(change.event) }));
            if (repeat) changes = repeated(changes, ...repeat.split("/").map(Number));
            const count = (list, key) => list.reduce((all, change) => { const value = key(change); all[value] = (all[value] || 0) + 1; return all; }, {});
            const facets = { category: count(changes, change => familyOf(change.entity)) };
            const people = [...new Set(changes.map(change => change.author).filter(Boolean))];
            const words = text && new Set(matching(changes.map(change => ({ id: change.entity, name: this._name(change.entity), room: this._roomName(change.room), count: 0 })), text).map(({ id }) => id));
            changes = changes.filter(change => (!category || familyOf(change.entity) === category) && (!person || change.author === person)
                && (!windows || windows.some(([from, to]) => change.at >= from && change.at < to)) && (!words || words.has(change.entity)));
            const slotOf = at => { const i = edges.findLastIndex(edge => edge <= at); return Math.min(Math.max(i, 0), edges.length - 2); };
            const zeros = () => Array(edges.length - 1).fill(0);
            const rooms = {};
            for (const change of changes) {
                rooms[change.room] ??= { total: zeros(), problems: zeros() };
                rooms[change.room].total[slotOf(change.at)] += 1;
            }
            const total = zeros();
            const here = changes.filter(change => !chosen || chosen.includes(change.room));
            for (const change of here) total[slotOf(change.at)] += 1;
            const listed = this._slot ? here.filter(change => change.at >= this._slot[0] && change.at < this._slot[1]) : here;
            Object.assign(facets, { flow: count(here, change => this._name(change.entity)), author: count(here, change => change.author) });
            this._data = { start, end, step, edges, total, problems: zeros(), rooms, facets, people, records: [], changes: listed, truncated: proofs.truncated };
            this._error = undefined;
            if (!listed.some(change => change.key === this._picked?.key) && listed.length) { this._pickChange(listed[0]); return; }
        } catch (error) {
            if (this._request !== request) return;
            this._error = this._explainError(error);
        } finally {
            request.took = Date.now() - request.at;
        }
        this._render();
    }

    /** Who the logbook names, if anyone. */
    _author(event) {
        const person = event.context_user_id && Object.values(this._hass.states).find(s => s.entity_id.startsWith("person.") && s.attributes.user_id === event.context_user_id);
        if (person) return person.attributes.friendly_name;
        if (event.context_event_type === "automation_triggered") return event.context_name || event.context_entity_id_name || event.context_entity_id || "";
        return event.context_user_id ? t("Compte sans personne associée") : "";
    }

    /** Show one change, with what was recorded around it in the same room. */
    async _pickChange(change) {
        const picked = this._picked = { key: change.key, change };
        this._render();
        const iso = at => new Date(at * 1000).toISOString();
        const [origin, around] = await Promise.all([
            this._origin(change),
            this._hass.callWS({ type: `${DOMAIN}/records`, start: iso(change.at - 120), end: iso(change.at + 30), limit: 8, ...(change.room ? { areas: [change.room] } : {}), ...this._links() })
                .then(({ records }) => records, () => []),
        ]);
        if (this._picked !== picked) return;
        Object.assign(picked, { origin, around });
        this._render();
    }

    _toggle(record) { if (this._open?.key !== record.record) super._toggle(record); }

    _fields() {
        const changes = this._filters.show === "unexplained";
        const set = (key, value) => this._set({ _filters: { ...this._filters, [key]: value } });
        const select = (key, label, all, options) => {
            const value = this._filters[key] || "";
            return h("label", {}, label, h("select", { "data-key": key, class: value ? "set" : "", onchange: e => set(key, e.target.value) },
                all && h("option", { value: "" }, all), options.map(([id, name]) => h("option", { value: id, selected: id === value }, name))));
        };
        const day = this._filters.day || "";
        const custom = this._ownHours || (day && !DAY_PARTS.some(([id]) => id === day));
        const [from, to] = (day || "22:00-06:00").split("-");
        const time = (index, value, label) => h("input", { type: "time", "data-key": `time${index}`, value, "aria-label": label,
            onchange: e => { const hours = [from, to]; hours[index] = e.target.value; if (hours.every(Boolean) && hours[0] !== hours[1]) set("day", hours.join("-")); } });
        const people = [...new Set([...this._data?.people || [], this._filters.person].filter(Boolean))].sort((a, b) => a.localeCompare(b));
        const base = super._fields();
        // Without a recorded action, there is neither engine, nor flow, nor result.
        if (changes) for (const key of ["kind", "engine", "flow", "result"]) base.querySelector(`[data-key=${key}]`)?.parentElement.remove();
        base.prepend(h("label", {}, t("Afficher"), h("select", { "data-key": "show", class: changes ? "set" : "", onchange: e => {
            const { room, day: hours, search, repeat } = this._filters;
            this._picked = undefined;
            this._set({ _data: undefined, _filters: { ...NO_FILTER, room, day: hours, search, repeat, show: e.target.value } });
        } }, h("option", { value: "" }, t("Actions enregistrées")), h("option", { value: "unexplained", selected: changes }, t("Changements inexpliqués")))));
        const extra = [
            h("label", {}, t("Heure de la journée"), h("select", { "data-key": "day", class: day ? "set" : "", onchange: e => {
                this._ownHours = e.target.value === "own";
                set("day", this._ownHours ? day || "22:00-06:00" : e.target.value);
            } }, h("option", { value: "" }, t("Toutes")), DAY_PARTS.map(([id, name]) => h("option", { value: id, selected: !custom && id === day }, `${t(name)} (${id.split("-").map(value => this._hour(value)).join("–")})`)),
                h("option", { value: "own", selected: !!custom }, t("Autres heures"))), custom && h("span", { class: "between" }, time(0, from, t("Du")), time(1, to, t("Au")))),
            select("person", t("Personne"), t("Toutes"), people.map(name => [name, name])),
            select("repeat", t("Répétition"), t("Toutes les actions"), REPEATS.map(([id, count, minutes]) => [id, t`${count} fois en ${minutes} min`])),
            !changes && select("slower", t("Durée"), t("Toutes"), [1, 5, 30, 60, 300].map(value => [String(value), t`Plus de ${value < 60 ? `${value} s` : `${value / 60} min`}`])),
        ];
        base.querySelector(".wide").before(...extra.filter(Boolean));
        base.classList.toggle("seven", changes);
        return base;
    }
    _hour(text) { const [hour, minute] = text.split(":").map(Number); return new Date(2000, 0, 1, hour, minute).toLocaleTimeString(language(), { hour: "numeric", ...(minute ? { minute: "2-digit" } : {}), ...clock() }); }
    _reset() { this._ownHours = false; super._reset(); }

    _render() {
        const scroll = this.shadowRoot?.querySelector(".pane")?.scrollTop;
        const key = this._open?.runs[this._open.index].record;
        super._render();
        this.shadowRoot?.querySelector("ha-card")?.classList.add("explorer");
        const pane = this.shadowRoot?.querySelector(".pane");
        // Live updates redraw the card: stay where the reader was.
        if (pane && scroll && key === this._read) pane.scrollTop = scroll;
        this._read = key;
    }

    _header() {
        const { total = [], problems = [], rooms = {}, facets = {} } = this._data || {};
        const sum = list => list.reduce((all, value) => all + value, 0);
        const figure = (value, one, several, props) => h(props ? "button" : "span", props || {}, h("b", {}, value.toLocaleString(language())), value > 1 ? several : one);
        const only = this._filters.result === "problem";
        const changes = this._filters.show === "unexplained";
        return h("div", {},
            this._top(t("Explorateur d’audit"), this._data && h("div", { class: "figures" },
                figure(sum(total), changes ? t("changement inexpliqué") : t("événement"), changes ? t("changements inexpliqués") : t("événements")),
                !changes && figure(sum(problems), t("anomalie"), t("anomalies"), { class: sum(problems) ? "bad" : "", "data-key": "problems", "aria-pressed": String(only),
                    onclick: () => this._set({ _filters: { ...this._filters, result: only ? "" : "problem" } }) }),
                figure(Object.keys(rooms).filter(Boolean).length, t("pièce active"), t("pièces actives")),
                figure(Object.keys(facets.flow || {}).length, changes ? t("entité") : t("flux ou automatisation"), changes ? t("entités") : t("flux et automatisations")))),
            this._fields());
    }

    _body() {
        if (this._error) return h("p", { class: "note problem", role: "alert" }, this._error);
        if (!this._data) return h("p", { class: "note" }, t("Lecture de l’historique…"));
        const { records, oldest, start, changes } = this._data;
        const filtered = Object.values(this._filters).some(Boolean);
        const back = this._zoom.length > 0 || !!this._slot;
        return h("div", {},
            changes && h("p", { class: "note" }, t("Changements d’état qu’aucune action enregistrée n’explique : interrupteur mural, application du fabricant, tableau de bord ou réglage interne. Ils viennent du journal de Home Assistant, qui remonte en général à 10 jours.")),
            changes && this._data.truncated && h("p", { class: "note problem" }, t("Trop de données pour tout comparer : choisissez une période plus courte.")),
            h("div", { class: "overview" }, this._map(), this._actors()),
            oldest && oldest > start + 86400 && h("p", { class: "note" }, t`L’historique commence le ${this._date(oldest)}. La durée de conservation se règle dans les options de l’intégration.`),
            (back || filtered) && h("div", { class: "bar", role: "status" }, h("span", {}, back ? this._span() : ""),
                h("span", {},
                    back && h("button", { "data-key": "back", onclick: () => this._set({ _zoom: this._slot ? this._zoom : this._zoom.slice(0, -1) }) }, this._slot ? t("Toute la période") : t("Élargir la période")), back && filtered && " · ",
                    filtered && h("button", { "data-key": "reset", onclick: () => this._reset() }, t("Retirer les filtres")))),
            changes?.length ? h("div", { class: "work" }, h("section", { class: "pane", "aria-label": t("Détail") }, this._changePane()), this._changeTrail())
                : changes && !filtered && !back ? h("p", { class: "note" }, t("Tous les changements de cette période s’expliquent par une action enregistrée."))
                : records.length ? h("div", { class: "work" },
                h("section", { class: "pane", "aria-label": t("Détail") }, this._open && this._run()),
                this._trail())
                : h("p", { class: "note" }, filtered || back ? t("Aucun événement ne correspond. Élargissez la période ou retirez un filtre.")
                    : t("Aucun bilan sur cette période. Vérifiez les options de l’intégration et, pour Node-RED, que le nœud Audit HA global est relié à un nœud mqtt out et déployé.")));
    }

    /** One line per room, one column per slot of time. */
    _map() {
        const { edges, step, total, problems, rooms } = this._data;
        const size = total.length;
        const sum = list => list.reduce((all, value) => all + value, 0);
        const lines = Object.entries(rooms).map(([id, room]) => ({ id, ...room, count: sum(room.total) }))
            // What touches no room comes last.
            .sort((a, b) => !a.id - !b.id || b.count - a.count);
        const shown = this._allRooms ? lines : lines.slice(0, 12);
        const chosen = this._filters.room && areasOf(this._hass, this._filters.room);
        const highest = Math.max(1, ...total);
        const busiest = Math.max(1, ...lines.flatMap(line => line.total));
        const when = i => step >= 86400 ? this._date(edges[i]) : `${this._format(edges[i], { weekday: "short", day: "numeric" })}, ${this._clock(edges[i])}`;
        const words = (name, i, count, bad) => `${name}, ${when(i)}, ${many(count)}${bad ? `, ${t`anomalies : ${bad}`}` : ""}`;
        const grid = { "grid-template-columns": `minmax(84px, 150px) repeat(${size}, minmax(0, 1fr)) 44px` };
        // Days when there are several of them, else hours.
        const long = edges.at(-1) - edges[0] > 129600;
        const marks = edges.slice(0, -1).map((at, i) => i).filter(i => (long || i) && (!long || new Date(edges[i] * 1000).getHours() === 0));
        const every = Math.ceil(marks.length / 8);
        const ticks = new Map(marks.filter((_, n) => n % every === 0).map(i => [i, long ? this._format(edges[i], { weekday: "short", day: "numeric" }) : this._clock(edges[i])]));
        const bar = value => ({ height: `${value ? Math.max(2, value / highest * 54) : 0}px` });
        return h("section", {}, h("h3", { class: "part" }, t("Où et quand")),
            h("div", { class: "scroll" }, h("div", { class: "cells", style: grid },
                h("span", { class: "label" }, t("Ensemble")),
                total.map((count, i) => h("button", { class: "plot", "data-key": `b${edges[i]}`, tabindex: "-1", disabled: !count || edges[i + 1] - edges[i] <= 300, title: words(t("Ensemble"), i, count, problems[i]), "aria-label": words(t("Ensemble"), i, count, problems[i]),
                    onclick: () => this._set({ _zoom: [...this._zoom, [edges[i], edges[i + 1]]] }) }, h("i", { class: "bad", style: bar(problems[i]) }), h("i", { style: bar(count - problems[i]) }))),
                h("span", { class: "sum" }, sum(total).toLocaleString(language())),
                shown.map(line => {
                    const name = line.id ? this._roomName(line.id) || line.id : t("Sans pièce");
                    const room = line.id ? `area:${line.id}` : "none";
                    const inside = chosen && chosen.includes(line.id);
                    const only = this._filters.room === room;
                    return [
                        h("button", { class: `label ${chosen && !inside ? "dim" : ""}`, "data-key": `r${room}`, title: name, "aria-pressed": String(!!inside), onclick: () => this._set({ _filters: { ...this._filters, room: only ? "" : room } }) }, name),
                        line.total.map((count, i) => {
                            const cls = `cell ${line.problems[i] ? "bad" : count ? `l${Math.ceil(count / busiest * 4)}` : ""} ${chosen && !inside ? "dim" : ""}`;
                            if (!count) return h("span", { class: cls });
                            const picked = only && this._slot?.[0] === edges[i];
                            const text = words(name, i, count, line.problems[i]);
                            return h("button", { class: cls, "data-key": `c${room}${edges[i]}`, tabindex: "-1", title: text, "aria-label": text, "aria-pressed": String(picked),
                                onclick: () => this._set({ _filters: { ...this._filters, room }, _slot: picked ? undefined : [edges[i], edges[i + 1]] }) });
                        }),
                        h("span", { class: "sum" }, line.count.toLocaleString(language())),
                    ];
                }),
                h("span", {}), edges.slice(0, -1).map((_, i) => h("span", { class: "tick", "aria-hidden": "true" }, ticks.get(i) || "")), h("span", {}))),
            lines.length > shown.length && h("button", { class: "load", "data-key": "rooms", onclick: () => { this._allRooms = true; this._render(); } }, t`Afficher ${lines.length - shown.length} pièces de plus`),
            h("p", { class: "note" }, this._data.changes ? t("Cliquez sur une case, une pièce ou une barre pour filtrer.") : t("Cliquez sur une case, une pièce ou une barre pour filtrer. Une case rouge contient une anomalie.")));
    }

    /** What acted the most: engines, then flows, automations and scripts. */
    _actors() {
        const { facets, changes } = this._data;
        const engines = Object.keys(ENGINE_COLOURS).filter(id => facets.engine?.[id]);
        const flows = Object.entries(facets.flow || {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
        const highest = Math.max(1, ...flows.map(([, count]) => count));
        const line = (key, id, name, count, extra) => h("button", { "data-key": `${key}${id}`, title: name, "aria-pressed": String(this._filters[key] === id),
            onclick: () => this._set({ _filters: { ...this._filters, [key]: this._filters[key] === id ? "" : id } }) },
            h("span", {}, name), h("span", { class: "value" }, count.toLocaleString(language())), extra);
        if (changes) {
            const authors = Object.entries(facets.author).sort((a, b) => b[1] - a[1]).slice(0, 6);
            const most = Math.max(1, ...authors.map(([, count]) => count));
            const bar = (count, all) => h("span", { class: "fill" }, h("i", { style: { width: `${count / all * 100}%` } }));
            return h("section", {}, h("h3", { class: "part" }, t("Origine d’après le journal")),
                h("div", { class: "bars" }, authors.map(([id, count]) => id ? line("person", id, id, count, bar(count, most))
                    : h("button", { disabled: true }, h("span", {}, t("Inconnue")), h("span", { class: "value" }, count.toLocaleString(language())), bar(count, most)))),
                h("h3", { class: "part" }, t("Les plus actifs")),
                h("div", { class: "bars" }, flows.slice(0, 5).map(([name, count]) => h("button", { "data-key": `n${name}`, title: name, onclick: () => { this._input.value = name; this._set({ _filters: { ...this._filters, search: name } }); } },
                    h("span", {}, name), h("span", { class: "value" }, count.toLocaleString(language())), bar(count, highest)))));
        }
        return h("section", {}, h("h3", { class: "part" }, t("Qui agit")),
            h("div", { class: "engines", "aria-hidden": "true" }, engines.map(id => h("i", { style: { flex: `${facets.engine[id]} 1 0`, background: ENGINE_COLOURS[id] } }))),
            h("div", { class: "bars inline" }, engines.map(id => line("engine", id, [h("i", { class: "dot", style: { background: ENGINE_COLOURS[id] } }), t(ENGINES[id])], facets.engine[id]))),
            h("h3", { class: "part" }, t("Les plus actifs")),
            h("div", { class: "bars" }, flows.map(([id, count]) => line("flow", id, id, count, h("span", { class: "fill" }, h("i", { style: { width: `${count / highest * 100}%` } }))))));
    }

    _changeWords(change) {
        return change.from === undefined ? t`${this._name(change.entity)} : ${this._state(change.entity, change.to)}`
            : t`${this._name(change.entity)} : ${this._state(change.entity, change.from)} puis ${this._state(change.entity, change.to)}`;
    }

    _changeTrail() {
        const { changes } = this._data;
        const shown = changes.slice(0, this._shown);
        const parts = [];
        let day;
        for (const change of shown) {
            const name = this._date(change.at);
            if (name !== day) parts.push(h("h3", { class: "day" }, name));
            day = name;
            parts.push(h("button", { class: "line change", "data-key": change.key, "aria-pressed": String(this._picked?.key === change.key), onclick: () => this._pickChange(change), onkeydown: event => {
                const other = shown[shown.indexOf(change) + ({ ArrowDown: 1, ArrowUp: -1 }[event.key] || NaN)];
                if (!other) return;
                event.preventDefault();
                [...this.shadowRoot.querySelectorAll(".line")].find(e => e.dataset.key === other.key)?.focus();
                this._pickChange(other);
            } },
                h("time", {}, this._clock(change.at, true)), h("span", { class: "room soft" }, this._roomName(change.room)),
                h("span", {}, this._changeWords(change)), h("span", { class: "origin soft" }, change.author || t("Inconnue"))));
        }
        return h("section", { class: "trail", "aria-label": t("Changements inexpliqués") },
            h("div", { class: "head change", "aria-hidden": "true" }, h("span", {}, t("Heure")), h("span", { class: "room" }, t("Pièce")), h("span", {}, t("Changement")), h("span", { class: "origin" }, t("Origine"))),
            parts, changes.length > shown.length && h("button", { class: "load", "data-key": "load", onclick: () => { this._shown += BATCH; this._render(); } }, t("Afficher plus d’événements")));
    }

    _changePane() {
        const { change, origin, around } = this._picked || {};
        if (!change) return "";
        const device = this._hass.devices?.[this._hass.entities?.[change.entity]?.device_id];
        const facts = [[t("Entité"), change.entity], [t("Pièce"), this._roomName(change.room)], [t("Appareil"), device && [device.name_by_user || device.name, device.manufacturer, device.model].filter(Boolean).join(", ")]].filter(([, value]) => value);
        return h("div", { class: "run", "aria-live": "polite" },
            h("h3", {}, this._changeWords(change)),
            h("p", { class: "note" }, `${this._format(change.at, { weekday: "short", day: "numeric", month: "short" })}, ${this._clock(change.at, true)}`),
            around === undefined ? h("p", { class: "note" }, t("Lecture…")) : [
                h("p", { class: "note" }, origin ? t`Aucune action enregistrée. D’après le journal, l’origine est ${origin}.`
                    : t("Aucune action enregistrée, et le journal n’indique pas d’origine. L’appareil a pu changer seul : interrupteur, application du fabricant ou délai interne.")),
                h("dl", { class: "facts" }, facts.map(([name, value]) => [h("dt", {}, name), h("dd", {}, value)])),
                h("h4", { class: "engine" }, change.room ? t("Actions enregistrées dans la pièce juste avant") : t("Actions enregistrées juste avant")),
                around.length ? h("ol", { class: "around" }, around.map(record => h("li", {}, h("time", {}, this._clock(seconds(record.observed), true)),
                    h("span", {}, this._action(record), h("small", {}, `${this._engine(record)}. ${t`Déclenché par ${this._trigger(record)}`}`)))))
                    : h("p", { class: "note" }, t("Aucune dans les deux minutes.")),
            ]);
    }

    _rooms(record) {
        const ids = [...(record.entities || []), ...(record.effects || []).map(effect => effect.entity), this._entityOf(record.outputTopic)].filter(Boolean);
        return [...new Set(ids.map(id => this._roomName(roomOf(this._hass, id))).filter(Boolean))].join(", ");
    }

    _trail() {
        const { records, truncated } = this._data;
        const parts = [];
        let day;
        for (const record of records) {
            const at = seconds(record.observed);
            const name = this._date(at);
            if (name !== day) parts.push(h("h3", { class: "day" }, name));
            day = name;
            const failed = ["error", "timeout"].includes(record.stage);
            const tag = failed ? t(STAGES[record.stage]) : record.effects?.length ? t("Confirmé") : t(STAGES[record.stage]);
            parts.push(h("button", { class: "line", "data-key": record.record, "aria-pressed": String(this._open?.key === record.record), onclick: () => this._toggle(record), onkeydown: event => {
                const next = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                const other = next && records[records.indexOf(record) + next];
                if (!other) return;
                event.preventDefault();
                [...this.shadowRoot.querySelectorAll(".line")].find(e => e.dataset.key === other.record)?.focus();
                this._toggle(other);
            } },
                h("time", {}, this._clock(at, true)),
                h("span", { class: "room soft" }, this._rooms(record)),
                h("span", {}, this._action(record), h("div", { class: "soft under" }, t`Déclenché par ${this._trigger(record)}`)),
                h("span", { class: "by soft" }, h("i", { class: "dot", style: { background: ENGINE_COLOURS[record.engine || "nodered"] } }), this._engine(record)),
                h("span", { class: "from soft" }, this._trigger(record)),
                h("span", { class: `soft tag ${record.stage}` }, tag, record.took >= 1 && h("div", { class: "soft" }, duration(record.took)))));
        }
        return h("section", { class: "trail", "aria-label": t("Piste d’audit") },
            h("div", { class: "head", "aria-hidden": "true" }, h("span", {}, t("Heure")), h("span", { class: "room" }, t("Pièce")), h("span", {}, t("Action")),
                h("span", { class: "by" }, t("Par")), h("span", { class: "from" }, t("Déclencheur")), h("span", {}, t("Résultat"))),
            parts, truncated && (this._shown < 2000
                ? h("button", { class: "load", "data-key": "load", onclick: () => { this._shown += BATCH; this._load(); } }, t("Afficher plus d’événements"))
                : h("p", { class: "note" }, t("Seuls les 2 000 plus récents sont listés. Touchez une barre ou ajoutez un filtre pour voir les autres."))));
    }

    /** A run drawn like a flow, then the same steps as a timed table, then the identifiers. */
    _sequence(record) {
        const entries = this._entries(record);
        const at = value => `${this._clock(value, true)}${(value % 1).toFixed(3).slice(1).replace(".", new Intl.NumberFormat(language()).format(1.1)[1])}`;
        const last = entries.at(-1);
        const facts = [
            [t("Pièce"), this._rooms(record)],
            [t("Action"), record.action],
            [t("Entité"), (record.entities || []).join(", ")],
            ["MQTT", record.outputType === "mqtt out" && record.outputTopic],
            [t("Durée"), last.time > entries[0].time && duration(last.time - entries[0].time)],
        ].filter(([, value]) => value);
        return h("div", {},
            h("ol", { class: "wires" }, entries.map(({ colour, cls = "", label, wait, notes }) => h("li", { class: wait >= 1 ? "late" : "" }, h("div", {},
                h("div", { class: `node ${cls}`, style: colour ? { background: colour } : {} }, label), notes[0] && h("small", {}, notes[0]))))),
            h("table", { class: "audit" },
                h("thead", {}, h("tr", {}, [t("Heure"), t("Étape"), t("Précisions")].map(text => h("th", { scope: "col" }, text)))),
                h("tbody", {}, entries.map(({ cls = "", label, time, notes }) => h("tr", { class: cls === "failed" ? "failed" : "" }, h("td", {}, at(time)), h("td", {}, label), h("td", {}, notes.join(" · ")))))),
            facts.length > 0 && h("dl", { class: "facts" }, facts.map(([name, value]) => [h("dt", {}, name), h("dd", {}, value)])),
            this._verdict(record), this._openIn(record));
    }
}

const CARDS = [
    [NodeRedAuditCard, "nodered-audit-card", "nodered2homeassistant : journal d’audit", "Filtre tout l’historique et rejoue chaque séquence."],
    [NodeRedExplorerCard, "nodered-explorer-card", "nodered2homeassistant : explorateur grand écran", "Pièces, piste d’audit et détail côte à côte. Pour un ordinateur, dans une vue Panneau."],
    [NodeRedFlowCard, "nodered-flow-card", "nodered2homeassistant : explication d’une entité", "Montre quel flux Node-RED, automatisation ou script a causé un changement."],
];

// Home Assistant replaces the element registry while it starts. A card defined before that is lost.
const started = ["home-assistant", "hc-main"].map(name => customElements.whenDefined(name));
Promise.race([...started, new Promise(resolve => { setTimeout(resolve, 10000)?.unref?.(); })]).then(() => {
    window.customCards = window.customCards || [];
    for (const [element, type, name, description] of CARDS) {
        if (customElements.get(type)) continue;
        customElements.define(type, element);
        window.customCards.push({ type, name: t(name), description: t(description), preview: false, documentationURL: "https://github.com/gillesvs/nodered2homeassistant" });
    }
});
