# nodered2homeassistant
nodered2homeassistant aimed at giving audit trail to event in HA triggered by nodered flows.

## Prérequis

- Node.js 18 ou ultérieur et Node-RED 3.1 ou ultérieur, avec une version de Node.js prise en charge par votre version de Node-RED. Flux de démonstration testé sous Node-RED 4.1.20.
- Home Assistant avec prise en charge des intégrations personnalisées. Capteur testé avec Home Assistant Core 2025.1.4.
- Un courtier MQTT commun, accessible depuis les deux applications. Node-RED doit pouvoir publier et Home Assistant doit pouvoir lire le sujet `nodered_audit/v1/records`.

## Installation de développement

1. Configurer l’intégration MQTT dans Home Assistant et connecter Node-RED au même courtier. Restreindre la publication sur `nodered_audit/v1/records` au compte Node-RED et autoriser la lecture au compte Home Assistant.
2. Copier `custom_components/nodered_audit` dans le dossier `custom_components` de la configuration Home Assistant. Redémarrer puis ajouter **Node-RED Flow Audit** dans Appareils et services.
3. Dans le répertoire utilisateur Node-RED, exécuter `npm install /chemin/vers/nodered2homeassistant/palette` puis redémarrer Node-RED.
4. Placer un seul **Audit HA global** dans un onglet actif, relié à **mqtt out** avec le champ topic vide. Dans le collecteur, cliquer sur **Activer l’audit des actions**, valider et déployer. Pour une installation depuis npm, utiliser `node-red-contrib-home-assistant-flow-audit` dans le gestionnaire de palettes.
5. Créer un tableau de bord Home Assistant vide et coller le contenu de `dashboard/audit.yaml` dans son éditeur de configuration brute. Adapter l’identifiant du capteur si Home Assistant lui attribue un autre nom.

## Audit global des actions

Le collecteur observe les nœuds Action (`api-call-service`) de tous les onglets, même sans fil en sortie. La configuration des sorties est prévue pour `node-red-contrib-home-assistant-websocket` 0.87.0. Le bouton ajoute une propriété de sortie aux actions du projet et préserve leurs autres sorties. Le réutiliser après un ajout ou un import. Les conflits sur le champ réservé `msg._haFlowAuditCall` et les anciens nœuds nécessitant une migration sont signalés dans l’éditeur.

À l’entrée d’une action, le collecteur publie `requested` avec un identifiant de tentative et le parcours. La fin du traitement produit `returned` ou `error` avec le même identifiant. Un retour contient le service et les identifiants de cibles résolus par Action, y compris les cibles calculées en amont et les sélections multiples. Une action sans la propriété de sortie fournit uniquement le parcours et l’étape. Une erreur conserve sa classe. Une tentative sans retour observé garde un résultat inconnu, par exemple lors d’une coupure. Un retour du service ne garantit pas l’état physique de l’équipement.

Le premier émetteur fournit l’origine observable et, pour MQTT, le topic. Les branches d’un message partagent sa trace, chaque passage dans Action a sa propre tentative. Un nœud qui recrée entièrement le message doit recopier `_haFlowAudit` pour poursuivre le parcours. Seuls les identifiants de cible sont extraits des données de l’appel. Le contenu métier des messages et les autres paramètres de service ne sont pas publiés.

Le nœud manuel **Audit HA** reste disponible pour ajouter des observations personnalisées.

Le capteur conserve les 100 derniers points d’audit dans le stockage local de Home Assistant. Chaque parcours conserve son origine et ses 63 dernières étapes, avec un compteur des étapes omises. Pour recueillir les événements, Home Assistant doit être connecté au courtier.

## Distribution

Après publication du code sur GitHub, le dépôt peut être ajouté comme dépôt personnalisé de type **Integration** dans HACS. Pour le référencement par défaut, créer une release versionnée, valider le dépôt avec HACS Action et soumettre sa candidature au catalogue hacs/default.

Depuis `palette/`, contrôler le contenu avec `npm pack --dry-run` puis publier la version avec un compte npm autorisé via `npm publish`. Soumettre ensuite le nom du paquet sur https://flows.nodered.org/add afin de le rendre découvrable dans le gestionnaire de palettes.
