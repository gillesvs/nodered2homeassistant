# nodered2homeassistant

[English](README.md) | Français

Suivre dans Home Assistant les parcours Node-RED, leurs sorties MQTT, les actions domotiques et les anomalies. La palette publie les résultats sur MQTT. L’intégration Home Assistant les conserve 7 jours par défaut et fournit une carte qui répond à « pourquoi cette lumière s’est allumée ? ».

![Carte Flux Node-RED](docs/card.png)

## Installation

1. Connecter Node-RED et l’intégration MQTT de Home Assistant au même courtier. Autoriser Node-RED à publier sur `nodered_audit/v1/records` et Home Assistant à lire ce topic.
2. Dans HACS, ajouter [ce dépôt](https://github.com/gillesvs/nodered2homeassistant) comme dépôt personnalisé de type **Integration**, télécharger et redémarrer Home Assistant. Ajouter ensuite **nodered2homeassistant** dans **Appareils et services**. L’installation manuelle consiste à copier `custom_components/nodered2homeassistant` dans le dossier `custom_components` de la configuration.
3. Installer **@gillevs/nodered2homeassistant** dans le gestionnaire de palettes Node-RED. Ses nœuds apparaissent dans la catégorie du même nom. Ajouter un seul **Audit HA global** relié à **mqtt out** avec le champ topic vide.
4. Dans le collecteur, choisir le périmètre, le filtre et le délai. Cliquer sur **Activer l’audit des nœuds Action** pour récupérer le service et les cibles résolues des nœuds Action de Home Assistant, puis déployer. Réutiliser ce bouton après un ajout ou un import de nœuds Action. Les sorties existantes sont conservées et les conflits sont signalés.
5. Ajouter les cartes **nodered2homeassistant : journal d’audit** et **nodered2homeassistant : explication d’une entité** à un tableau de bord. L’intégration les charge elle-même, sans ressource à déclarer. Pour une page dédiée, coller [la vue d’audit](dashboard/audit.yaml) dans l’éditeur de configuration brute d’un tableau de bord vide.

Pour étudier les causes, choisir le périmètre **Toutes les sorties** et cocher **Valeurs** dans le collecteur.

Les cartes et la palette existent en français et en anglais. Les cartes suivent la langue de Home Assistant, la palette celle de l’éditeur Node-RED.

## Journal d’audit

![Carte Journal d’audit Node-RED](docs/journal.png)

`custom:nodered-audit-card` parcourt tout l’historique conservé, sans limite de nombre :

- **Période** : 24 heures, 7 jours, 30 jours ou deux dates. Toucher une barre de l’histogramme zoome sur ce jour, puis sur ces heures.
- **Filtres** : type d’événement, origine (MQTT, HTTP, Home Assistant, inject), flux, résultat et recherche libre. Chaque choix indique le nombre d’événements correspondants.
- **Calendrier** : la vue « Calendrier » remplace l’histogramme par une grille de jours et de tranches de deux heures. Toucher une case liste ses événements. Les cases rouges contiennent une anomalie.
- **Séquence** : toucher un événement affiche son déroulé, de l’origine à la maison, avec l’heure de chaque étape. Les flèches passent d’une exécution à l’autre de la même séquence.

![Vue calendrier, en français et en anglais](docs/calendar.png)

Résultat « Changement confirmé » : Home Assistant attribue un changement d’état à l’appel. « Sans changement constaté » : le nœud Action a répondu sans rien changer, souvent parce que l’entité était déjà dans l’état demandé.

Options : `title`, `hours` (24, 168 ou 720), `view` (`bars` ou `calendar`), `flow` (flux affiché à l’ouverture) et `node_red_url`.

Le journal ne contient que l’activité de Node-RED. Pour expliquer aussi les changements venus d’ailleurs, utiliser la carte suivante.

## Expliquer une entité

`custom:nodered-flow-card` part d’une entité.

La frise montre quand chaque entité était active et quand Node-RED a agi. Toucher une ligne isole l’entité. Toucher un événement affiche le parcours : déclencheur, branches suivies, attentes, action et changement obtenu. Chaque changement d’état porte un niveau de confiance :

| Niveau | Signification |
| --- | --- |
| Certain | Home Assistant attribue le changement à l’appel Node-RED (même contexte) |
| Probable | Une action visait l’entité au même moment, sans preuve. Cas des commandes MQTT directes |
| Pas d’action Node-RED observée | La carte interroge le journal : automatisation, utilisateur ou origine inconnue |

Le lien certain demande la palette 0.4 et un nouveau clic sur **Activer l’audit des nœuds Action**, puis un déploiement.

| Option | Rôle |
| --- | --- |
| `entity` | Entité affichée à l’ouverture. Vide : toutes |
| `hours` | Période : 1, 6, 24 ou 168 |
| `topics` | Topics de commande par entité, pour relier les commandes MQTT directes. Exemple : `light.couloir: [zigbee2mqtt/couloir/set]` |
| `node_red_url` | Ajoute un lien vers le nœud dans l’éditeur |
| `max_lanes` | Nombre de lignes de la frise (8) |
| `tolerance` | Écart accepté pour un lien probable, en secondes (5) |

La durée de conservation se règle de 1 à 90 jours dans les options de l’intégration. Les bilans sont dans `nodered2homeassistant.db`, à côté de la configuration, avec un plafond de 200 000. Le fichier est inclus dans les sauvegardes de Home Assistant : les écritures sont suspendues pendant la copie, puis reprennent sans perte. Supprimer l’intégration efface aussi cet historique. Tout utilisateur connecté à Home Assistant peut les lire.

### Mise à niveau depuis 0.5

Le paquet npm devient `@gillevs/nodered2homeassistant`. Dans le dossier utilisateur de Node-RED (`/data` avec Docker), lancer les commandes ci-dessous, puis redémarrer Node-RED. Les flux ne changent pas : les types de nœuds sont les mêmes. Le gestionnaire de palettes ne permet pas cet échange, car il refuse de retirer des nœuds utilisés.

```bash
npm uninstall node-red-contrib-home-assistant-flow-audit
npm install @gillevs/nodered2homeassistant
```

Dans Home Assistant, l’intégration prend son nouveau nom toute seule. L’historique, les réglages, le capteur et les tableaux de bord sont conservés. Recharger la page si la vue « Calendrier » n’apparaît pas.

### Mise à niveau depuis 0.4

Mettre à jour l’intégration et redémarrer. La base est convertie au démarrage. Un retour à la 0.4 n’est ensuite plus possible sans supprimer `nodered2homeassistant.db`. Depuis la 0.4, seules les langues de la palette ont changé.

### Mise à niveau depuis 0.3

Mettre à jour l’intégration et la palette, redémarrer, puis cliquer sur **Activer l’audit des nœuds Action** et déployer. Les 100 bilans existants sont importés. L’état de `sensor.node_red_audit` devient le nombre de bilans sur 24 heures et son attribut `records` se limite aux 20 derniers.

### Mise à niveau depuis 0.1 ou 0.2

Le domaine Home Assistant devient `nodered2homeassistant`. Sauvegarder la configuration, retirer l’ancienne entrée **Node-RED Flow Audit** du domaine `nodered_audit`, installer la nouvelle intégration et l’ajouter depuis **Appareils et services**. Lors d’une installation manuelle, retirer aussi l’ancien dossier `custom_components/nodered_audit`. Le nouveau capteur recharge le même fichier `.storage/nodered_audit.records`. Vérifier l’identifiant d’entité dans le tableau de bord. Le topic MQTT et le nœud d’audit manuel restent compatibles.

## Choisir le volume d’audit

| Périmètre | Tous les résultats | Erreurs et absences de retour |
| --- | --- | --- |
| Nœuds Action Home Assistant (défaut) | Un bilan par appel d’un nœud Action | Erreur signalée ou délai dépassé sur un nœud Action |
| Toutes les sorties | Un bilan par appel d’un nœud Action, publication MQTT ou requête HTTP | Erreur ou délai dépassé sur ces sorties |
| Tous les flux Node-RED | Bilan des branches terminées, sorties MQTT et nœuds Action | Erreurs signalées et traitements sans fin observable avant le délai |

Un parcours commence au premier émetteur observable. Chaque bilan contient le chemin parcouru et le type de sortie. Pour MQTT, il contient le topic d’origine si l’entrée est MQTT et le topic de publication si la sortie est MQTT. Le consommateur réel du message MQTT peut être Home Assistant, un autre service ou aucun abonné. Les données de service ne sont jamais publiées. Le corps du message ne l’est pas non plus, sauf si **Valeurs** est coché : un résumé de 6 champs simples au plus est alors conservé, sans ceux dont le nom évoque un code, une clé ou un mot de passe. Le topic d’audit est réservé au transport des résultats. Les changements de `sensor.node_red_audit` sont ignorés pour éviter une boucle. Si le capteur est renommé, l’exclure des déclencheurs.

La palette observe la livraison sur les fils et les fins de traitement signalées par les nœuds. En mode complet, une étape intermédiaire qui transmet le message laisse la branche suivante produire son bilan. Un filtre qui termine le traitement sans transmettre peut aussi produire un bilan. Un nœud qui recrée le message, comme une Function avec `return {payload: …}`, garde sa trace. L’étape est alors marquée « suivi reconstitué ». Un nœud qui regroupe plusieurs messages peut rattacher le résultat au dernier reçu. Un événement source qui ne livre aucun message reste inobservable.

Le délai est réglable de 1 seconde à 24 heures (30 secondes par défaut). « Sans retour » signifie que le runtime n’a observé ni transmission intermédiaire ni fin dans le délai. Certains nœuds attendent longtemps ou ne signalent jamais leur fin. Choisir le délai en conséquence. Un retour tardif corrige la ligne de la même tentative, même en mode anomalies. Un retour de nœud ne prouve pas l’état physique d’un appareil.

Le périmètre HA évite la construction des parcours sans chemin câblé vers un nœud Action ou un audit manuel. Quand la configuration contient des liaisons dynamiques, des sous-flows ou des gestionnaires Catch/Complete, il conserve le suivi des fils pour garder les origines inter-onglets. Seuls les appels HA produisent alors automatiquement un bilan. Le mode complet observe les fils de tous les onglets actifs.

Chaque parcours est limité à son origine et ses 63 dernières étapes. Le détail des bilans du capteur est exclu de Recorder. Le nœud manuel **Audit HA** reste disponible pour ajouter des observations explicites, indépendantes du filtre global.

## Compatibilité

Node-RED 3.1 ou supérieur et Node.js 18 ou supérieur, avec une version de Node.js prise en charge par les palettes installées. Version 0.6 testée avec Node-RED 5.0.12, `node-red-contrib-home-assistant-websocket` 0.89.1 et Home Assistant 2026.10.4. Tests : `node --test tests/*.test.js`, puis `pip install -r tests/requirements.txt` et `python -m pytest`.


<a href="https://www.buymeacoffee.com/roan7dxbbb"><img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me a Coffee" width="174" height="41"></a>

[Support this project](https://www.buymeacoffee.com/roan7dxbbb)
