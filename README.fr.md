# nodered2homeassistant

[English](README.md) | Français | [Deutsch](README.de.md) | [Español](README.es.md)

Suivre ce qui agit sur la maison : flux Node-RED, automatisations et scripts Home Assistant, ou un mélange des deux. La palette publie les résultats de Node-RED sur MQTT. L’intégration lit elle-même les automatisations et les scripts. Elle conserve le tout 7 jours par défaut et fournit trois cartes qui répondent à « pourquoi cette lumière s’est allumée ? ».

![Carte Flux Node-RED](docs/why-card.fr.png)

## Installation

[![Ouvrir dans le Marketplace Home Assistant ou HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=gillesvs&repository=nodered2homeassistant&category=integration)

Pour les automatisations et scripts seuls, les étapes 2 et 5 suffisent : ni MQTT ni Node-RED ne sont nécessaires.

1. Connecter Node-RED et l’intégration MQTT de Home Assistant au même courtier. Autoriser Node-RED à publier sur `nodered_audit/v1/records` et Home Assistant à lire ce topic.
2. Dans HACS, rechercher **nodered2homeassistant**, télécharger et redémarrer Home Assistant. Ajouter ensuite **nodered2homeassistant** dans **Appareils et services**. Si HACS ne le trouve pas, ajouter d’abord [ce dépôt](https://github.com/gillesvs/nodered2homeassistant) comme dépôt personnalisé de type **Integration**. L’installation manuelle consiste à copier `custom_components/nodered2homeassistant` dans le dossier `custom_components` de la configuration.
3. Installer **@gillesvs/nodered2homeassistant** dans le gestionnaire de palettes Node-RED. Ses nœuds apparaissent dans la catégorie du même nom. Ajouter un seul **Audit HA global** relié à **mqtt out** avec le champ topic vide.
4. Dans le collecteur, choisir le périmètre, le filtre et le délai. Cliquer sur **Activer l’audit des nœuds Action** pour récupérer le service et les cibles résolues des nœuds Action de Home Assistant, puis déployer. Réutiliser ce bouton après un ajout ou un import de nœuds Action. Les sorties existantes sont conservées et les conflits sont signalés.
5. Ajouter les cartes **nodered2homeassistant : journal d’audit** et **nodered2homeassistant : explication d’une entité** à un tableau de bord. L’intégration les charge elle-même, sans ressource à déclarer. Pour une page dédiée, coller [la vue d’audit](dashboard/audit.yaml) dans l’éditeur de configuration brute d’un tableau de bord vide.

### Configuration de Node-RED

Un seul collecteur, relié à un nœud **mqtt out** au topic vide, couvre tous les onglets. Les flux existants ne changent pas :

![Éditeur Node-RED avec le nœud Audit HA global relié à un nœud mqtt out, au-dessus d’un flux ordinaire](docs/node-red-flow.fr.png)

Un double-clic sur le nœud **Audit HA global** ouvre ses options :

![Options du nœud Audit HA global, après un clic sur Activer l’audit des nœuds Action](docs/node-red-collector.fr.png)

| Option | Rôle |
| --- | --- |
| **Périmètre** | Ce qui donne un bilan : nœuds Action Home Assistant (par défaut), toutes les sorties (HA, MQTT, HTTP) ou tous les flux. Voir [Choisir le volume d’audit](#choisir-le-volume-daudit) |
| **Résultats** | Tous les résultats (par défaut), ou seulement les erreurs et absences de retour |
| **Délai (s)** | Temps sans retour avant « Sans retour », de 1 à 86 400 secondes (30 par défaut) |
| **Valeurs** | Enregistre un court résumé de la valeur du déclencheur et la règle suivie. Désactivé par défaut |
| **Activer l’audit des nœuds Action** | Prépare les nœuds Action, pour relier chaque changement à son appel. Déployer ensuite, et recliquer après l’ajout de nœuds Action |

Pour étudier les causes, choisir le périmètre **Toutes les sorties** et cocher **Valeurs**, comme sur l’image.

### Signaler toute autre action : le nœud Audit HA

Le nœud global trouve les actions tout seul, mais seulement celles qu’il reconnaît : nœuds Action Home Assistant, MQTT et HTTP. Le nœud **Audit HA**, avec une entrée et une sortie, signale tout le reste avec vos propres mots : un SMS, une sauvegarde, un appareil commandé en TCP ou en KNX, une ligne de commande. Home Assistant n’a pas besoin de connaître cet appareil.

| | Audit HA global | Audit HA |
| --- | --- | --- |
| Nombre | Un seul pour tout Node-RED | Un par action à signaler |
| Ce qu’il signale | Les actions qu’il reconnaît | Ce que vous écrivez |
| Filtres du nœud global | Les suit | Les ignore : toujours enregistré |

Il fonctionne aussi sans le nœud global, pour ne suivre que quelques points.

![Deux flux : un SMS envoyé en cas de fuite d’eau, et un garage commandé en TCP, avec leurs nœuds Audit HA](docs/node-red-report-flow.fr.png)

- **Entrée** : la relier après l’action pour signaler son résultat, à côté pour signaler la demande, ou après un nœud **Catch** pour signaler un échec.
- **Sortie** : la relier au nœud **mqtt out** au topic vide. Elle ne transporte que le bilan d’audit, pas le message d’origine : ne jamais placer ce nœud au milieu d’un flux.

![Options du nœud Audit HA : une description, sans entité](docs/node-red-report-node.fr.png)

| Option | Rôle |
| --- | --- |
| **Description** | Ce que fait le flux, en texte libre. Vide : le nom du nœud |
| **Entité HA** | Facultatif. Seulement si l’action modifie une entité de Home Assistant. Séparer plusieurs entités par des virgules |
| **Observation** | Ce qui s’est passé à cet endroit : demande, retour du nœud ou erreur |

**Description** et **Entité HA** acceptent aussi une propriété du message, par exemple `msg.payload.nom`. Le nœud n’exécute rien : il signale seulement.

![Journal avec l’échec du SMS à gauche, et l’ouverture du garage expliquée à droite](docs/node-red-report-card.fr.png)

- **Sans entité**, comme pour le SMS, l’action apparaît dans le journal avec tout son parcours, sous le type d’événement **Actions signalées**.
- **Avec une entité**, comme pour le garage, elle peut aussi expliquer un changement dans l’autre carte. Le lien reste « Probable » : la commande n’est pas passée par Home Assistant, qui ne peut pas la prouver.

Les cartes et la palette existent en français et en anglais. Les cartes suivent la langue de Home Assistant, la palette celle de l’éditeur Node-RED.

## Journal d’audit

![Carte Journal d’audit Node-RED](docs/journal-card.fr.png)

`custom:nodered-audit-card` parcourt tout l’historique conservé, sans limite de nombre :

- **Période** : 24 heures, 7 jours, 30 jours ou deux dates. Toucher une barre de l’histogramme zoome sur ce jour, puis sur ces heures.
- **Filtres** : pièce ou étage entier, moteur (Node-RED, automatisations, scripts ou mixte), type d’événement, origine (MQTT, HTTP, Home Assistant, inject), flux, résultat et recherche libre. Chaque choix indique le nombre d’événements correspondants.
- **Calendrier** : la vue « Calendrier » remplace l’histogramme par une grille de jours et de tranches de deux heures. Toucher une case liste ses événements. Les cases rouges contiennent une anomalie.
- **Séquence** : toucher un événement affiche son déroulé, de l’origine à la maison, avec l’heure de chaque étape. Les flèches passent d’une exécution à l’autre de la même séquence.

![Vue calendrier](docs/calendar-card.fr.png)

Résultat « Changement confirmé » : Home Assistant attribue un changement d’état à l’appel. « Sans changement constaté » : le nœud Action a répondu sans rien changer, souvent parce que l’entité était déjà dans l’état demandé.

Options : `title`, `hours` (24, 168 ou 720), `view` (`bars` ou `calendar`), `area` (pièce affichée à l’ouverture), `flow` (flux affiché à l’ouverture), `topics` (voir plus bas) et `node_red_url`.

Le journal contient l’activité de Node-RED, des automatisations et des scripts. Pour expliquer aussi les changements venus d’ailleurs, utiliser la carte suivante.

## Explorateur d’audit, pour grand écran

![Explorateur d’audit : pièces dans le temps, qui agit, piste d’audit et détail d’un événement](docs/explorer.fr.png)

`custom:nodered-explorer-card` montre tout côte à côte sur un ordinateur. La placer seule dans une vue de type **Panneau**, sur un écran d’au moins 1 000 pixels de large :

- **Où et quand** : une ligne par pièce, une colonne par tranche de temps. Cliquer sur une case pour lister ce qui s’y est passé, sur une pièce pour ne garder qu’elle, ou sur une barre pour zoomer. Une case rouge contient une anomalie.
- **Qui agit** : la part de Node-RED, des automatisations et des scripts, et les plus actifs. Un clic filtre.
- **Piste d’audit** : heure, pièce, action, auteur, déclencheur et résultat de chaque événement. Les flèches haut et bas du clavier passent d’un événement à l’autre.
- **Détail** : toute la chaîne dessinée comme un flux, puis chaque étape avec son heure à la milliseconde, l’entité, le topic MQTT et la durée. Les flèches passent d’une exécution à l’autre de la même séquence.

Options : `title`, `hours` (24, 168 ou 720), `area`, `topics` et `node_red_url`.

### Filtres de l’explorateur

Il a les filtres du journal, et cinq de plus. Tous se combinent :

| Filtre | Ce qu’il garde |
| --- | --- |
| **Afficher : Changements inexpliqués** | Les changements d’état qu’aucune action enregistrée n’explique. Voir plus bas |
| **Heure de la journée** | Nuit, matin, après-midi, soirée, ou vos propres heures, chaque jour de la période |
| **Personne** | Ce qu’un compte Home Assistant a lancé directement, par exemple un script, et tout ce qui a suivi |
| **Répétition** | Les entités trop souvent sollicitées : 3 fois en 1 minute, 4 fois en 10 minutes ou 10 fois en 1 heure |
| **Durée** | Les actions de plus de 1 seconde à 5 minutes, du déclencheur au résultat ou au premier changement. Les attentes voulues par le flux, comme un nœud delay, ne comptent pas |

Ici, **Nuit** et **4 fois en 10 min** révèlent ensemble une lumière de jardin qui s’allume et s’éteint sans cesse :

![Explorateur filtré sur la nuit et les répétitions : une lumière de jardin change six fois en dix minutes](docs/explorer-filters.fr.png)

### Changements inexpliqués

![Changements inexpliqués : pièces dans le temps, origine d’après le journal et détail d’un changement](docs/explorer-changes.fr.png)

Cette vue compare le journal de Home Assistant aux actions enregistrées, et garde ce que rien n’explique : un interrupteur mural, l’application d’un fabricant, un tableau de bord, un délai interne. Quand le journal nomme un compte ou une automatisation, c’est l’origine affichée, et le filtre **Personne** s’y applique. Le détail liste les actions enregistrées dans la même pièce dans les deux minutes précédentes.

Elle couvre ce qui se commande : lumières, interrupteurs, volets, serrures, alarme, chauffage, ventilation, vannes, multimédia, aspirateurs, sirènes, humidificateurs et entrées virtuelles, pas les capteurs. Elle remonte aussi loin que l’enregistreur de Home Assistant, 10 jours par défaut, et ignore les entités qui en sont exclues.

### Pièces

Les pièces et les étages sont ceux de Home Assistant, définis sur l’entité ou sur son appareil. Un événement appartient aux pièces des entités qu’il visait ou qu’il a changées. « Sans pièce » regroupe le reste : entités sans pièce, messages, sauvegardes. Les commandes MQTT directes suivent l’entité que Home Assistant connaît par la découverte MQTT, comme avec Zigbee2MQTT. Pour les autres, relier leurs topics à une entité avec l’option `topics`.

## Expliquer une entité

`custom:nodered-flow-card` part d’une entité. Quatre filtres aident à la trouver :

- **Pièce** : une pièce ou un étage entier. Seules les pièces où une action a eu lieu sur la période sont proposées.
- **Famille** : lumières, interrupteurs, volets, alarme, etc. Seules les familles ayant agi sur la période sont proposées. Ce filtre réduit aussi la frise et la liste.
- **Moteur** : ce qu’a fait Node-RED, une automatisation, un script ou un mélange des deux.
- **Entité ou topic** : saisir une partie du nom, une pièce ou de l’identifiant, sans accents et dans n’importe quel ordre. Les entités les plus actives viennent en premier. Celles sans aucune action apparaissent aussi dès la saisie.

La frise montre quand chaque entité était active et quand une action a eu lieu. Toucher une ligne isole l’entité. Toucher un événement affiche le parcours : déclencheur, branches suivies, attentes, action et changement obtenu. Chaque changement d’état porte un niveau de confiance :

| Niveau | Signification |
| --- | --- |
| Certain | Home Assistant attribue le changement à l’action (même contexte) |
| Probable | Une action visait l’entité au même moment, sans preuve. Cas des commandes MQTT directes |
| Pas d’action observée | La carte interroge le journal : utilisateur ou origine inconnue |

Pour Node-RED, le lien certain demande la palette 0.4 et un nouveau clic sur **Activer l’audit des nœuds Action**, puis un déploiement.

| Option | Rôle |
| --- | --- |
| `family` | Famille affichée à l’ouverture, sous forme de domaine : `light`, `cover`… Vide : toutes |
| `area` | Pièce affichée à l’ouverture, sous forme d’identifiant de pièce. Vide : toutes |
| `entity` | Entité affichée à l’ouverture. Vide : toutes |
| `hours` | Période : 1, 6, 24 ou 168 |
| `topics` | Pour les entités sans découverte MQTT. Topics de commande par entité, pour relier les commandes MQTT directes. Exemple : `light.couloir: [zigbee2mqtt/couloir/set]` |
| `node_red_url` | Ajoute un lien vers le nœud dans l’éditeur |
| `max_lanes` | Nombre de lignes de la frise (8) |
| `tolerance` | Écart accepté pour un lien probable, en secondes (5) |

## Automatisations, scripts et flux mixtes

L’intégration suit chaque automatisation et chaque script. Chaque action donne un bilan, avec le déclencheur, les conditions, la branche suivie, les attentes, les scripts appelés en chemin et les changements obtenus. L’action apparaît en quelques secondes, même si l’automatisation attend ensuite une heure.

Quand un moteur en lance un autre, le détail montre toute la chaîne, par exemple Node-RED, puis un script, puis une automatisation. Le lien n’est jamais deviné : il suit les contextes de Home Assistant.

| De | Vers | Lien |
| --- | --- | --- |
| Node-RED (nœud Action) | Script ou automatisation appelés, ou automatisation déclenchée par le changement | Oui, si l’audit des nœuds Action est activé |
| Automatisation ou script | Flux Node-RED lancé par un changement d’état ou un événement | Oui, avec la palette 0.7 ou supérieure |
| L’un ou l’autre | L’autre, par un message MQTT ou un webhook | Non : ces messages ne portent pas de contexte. Les deux exécutions apparaissent séparément |

Limites :

- Une automatisation écrite en YAML sans `id`, ou avec `stored_traces: 0`, n’a pas de trace : seuls son déclencheur et ses actions sont enregistrés.
- Une exécution arrêtée par ses conditions, ou qui ne fait aucune action, n’est pas enregistrée, sauf en cas d’erreur.
- Dans une boucle, seuls les 20 derniers passages de chaque étape sont garantis.
- Les données des actions et les modèles ne sont jamais conservés. Les messages d’erreur le sont, sans la valeur en cause.

L’option **Suivre les automatisations et scripts Home Assistant** permet de désactiver ce suivi.

## Alertes et état de l’audit

Chaque erreur ou absence de retour déclenche l’événement `nodered2homeassistant_problem`. Il permet d’envoyer une notification :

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

L’événement donne aussi `stage` (`error` ou `timeout`), `engine`, `action`, `entities`, `topic`, `observed` et `record`. Une même séquence déclenche au plus un événement par minute, et ce qui réagit à l’événement n’en déclenche jamais un autre.

- **Cause d’une erreur** : le bilan garde la première ligne du message donné par Node-RED. Les textes entre guillemets, les codes, les adresses e-mail, les identifiants longs et la fin des adresses web sont masqués, mais un message rédigé de façon inhabituelle peut encore contenir un mot privé.
- **Collecteur muet** : `binary_sensor.node_red_audit_collector` passe à l’arrêt quand le collecteur n’a rien envoyé depuis environ trois minutes, et les cartes l’indiquent. La palette 0.13 est nécessaire, et l’état reste « inconnu » jusqu’au premier signal. Si Node-RED n’est plus utilisé, désactiver ce capteur et recharger l’intégration.
- **Disque plein** : les bilans impossibles à écrire restent en mémoire, jusqu’à 5 000, et sont écrits dès que possible. Un redémarrage les perd.
- **Diagnostic** : le menu de l’intégration, dans **Appareils et services**, télécharge un fichier avec les versions et les nombres, sans aucun nom ni valeur.

## Historique

La durée de conservation se règle de 1 à 90 jours dans les options de l’intégration. Les bilans sont dans `nodered2homeassistant.db`, à côté de la configuration, avec un plafond de 200 000. Le fichier est inclus dans les sauvegardes de Home Assistant : les écritures sont suspendues pendant la copie, puis reprennent sans perte. Supprimer l’intégration efface aussi cet historique. Seuls les administrateurs peuvent le lire, comme les traces de Home Assistant : les cartes affichent un message aux autres utilisateurs. `sensor.node_red_audit`, visible de tous, ne donne que le nombre de bilans sur 24 heures.

### Mise à niveau depuis 0.12

Mettre à jour l’intégration et la palette, redémarrer les deux, puis recharger les pages. Les commandes MQTT reçues à partir de là sont reliées à leur entité grâce à la découverte MQTT. Les erreurs indiquent maintenant leur cause.

### Mise à niveau depuis 0.11

Le paquet npm passe de `@gillevs` à `@gillesvs`, pour corriger une coquille dans le nom. Dans le dossier utilisateur de Node-RED (`/data` avec Docker), lancer les commandes ci-dessous, puis redémarrer Node-RED et recharger l’éditeur. Les flux ne changent pas : les types de nœuds sont les mêmes. Retirer d’abord l’ancien paquet : les deux ne peuvent pas être installés ensemble. L’intégration Home Assistant n’a pas changé.

```bash
npm uninstall @gillevs/nodered2homeassistant
npm install @gillesvs/nodered2homeassistant
```

### Mise à niveau depuis 0.10.1

Mettre à jour l’intégration, redémarrer, puis recharger la page. Le premier démarrage est un peu plus long, le temps de préparer la base pour accélérer les cartes. La palette n’a pas changé.

### Mise à niveau depuis 0.9.0

Mettre à jour l’intégration, redémarrer, puis recharger la page. L’historique est maintenant réservé aux administrateurs et `sensor.node_red_audit` n’a plus d’attribut `records`. La palette n’a pas changé.

### Mise à niveau depuis 0.9

Mettre à jour l’intégration, redémarrer, puis recharger la page. La palette n’a pas changé. La base est convertie au démarrage : le retour à 0.9 demande ensuite de supprimer `nodered2homeassistant.db`. Pour essayer la grande carte, ajouter une vue de type **Panneau** avec `custom:nodered-explorer-card`.

### Mise à niveau depuis 0.8

Mettre à jour l’intégration et la palette, redémarrer les deux, puis recharger les pages. Les nœuds **Audit HA** en place fonctionnent sans modification : **Action HA** s’appelle maintenant **Description**, et **Cible** s’appelle **Entité HA**.

### Mise à niveau depuis 0.7

Mettre à jour l’intégration, redémarrer, puis recharger la page. La palette n’a pas changé.

### Mise à niveau depuis 0.6

Mettre à jour l’intégration et redémarrer. Les automatisations et scripts sont suivis à partir de ce moment. Mettre aussi à jour la palette, pour relier les automatisations aux flux Node-RED qu’elles lancent. La base est convertie au démarrage : le retour à 0.6 demande ensuite de supprimer `nodered2homeassistant.db`. Si MQTT est ajouté plus tard, recharger l’intégration.

### Mise à niveau depuis 0.5

Le paquet npm devient `@gillesvs/nodered2homeassistant`. Dans le dossier utilisateur de Node-RED (`/data` avec Docker), lancer les commandes ci-dessous, puis redémarrer Node-RED. Les flux ne changent pas : les types de nœuds sont les mêmes. Le gestionnaire de palettes ne permet pas cet échange, car il refuse de retirer des nœuds utilisés.

```bash
npm uninstall node-red-contrib-home-assistant-flow-audit
npm install @gillesvs/nodered2homeassistant
```

Dans Home Assistant, l’intégration prend son nouveau nom toute seule. L’historique, les réglages, le capteur et les tableaux de bord sont conservés. Recharger la page si la vue « Calendrier » n’apparaît pas.

### Mise à niveau depuis 0.4

Mettre à jour l’intégration et redémarrer. La base est convertie au démarrage. Un retour à la 0.4 n’est ensuite plus possible sans supprimer `nodered2homeassistant.db`. Depuis la 0.4, seules les langues de la palette ont changé.

### Mise à niveau depuis 0.3

Mettre à jour l’intégration et la palette, redémarrer, puis cliquer sur **Activer l’audit des nœuds Action** et déployer. Les 100 bilans existants sont importés. L’état de `sensor.node_red_audit` devient le nombre de bilans sur 24 heures.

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

Chaque parcours est limité à son origine et ses 63 dernières étapes. Le nœud manuel **Audit HA** reste disponible pour ajouter des observations explicites, indépendantes du filtre global.

## Compatibilité

Node-RED 3.1 ou supérieur et Node.js 18 ou supérieur, avec une version de Node.js prise en charge par les palettes installées. Version 0.10 testée avec Home Assistant 2026.10.4, version 0.9 avec Node-RED 5.0.12, et version 0.6 avec `node-red-contrib-home-assistant-websocket` 0.89.1. Tests : `node --test tests/*.test.js`, puis `pip install -r tests/requirements.txt` et `python -m pytest`.


<a href="https://www.buymeacoffee.com/roan7dxbbb"><img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me a Coffee" width="174" height="41"></a>

[Support this project](https://www.buymeacoffee.com/roan7dxbbb)
