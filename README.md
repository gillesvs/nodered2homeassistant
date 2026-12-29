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
4. Sur une branche parallèle au nœud d’action, connecter **ha-flow-audit** à **mqtt out** (topic vide). Saisir le service et la cible dans le nœud d’audit. Pour enregistrer un retour ou une erreur, placer un autre point d’audit après la sortie ou sur une branche Catch. Un retour indique que le nœud a émis un message, sans garantir l’état physique de l’équipement.
5. Créer un tableau de bord Home Assistant vide et coller le contenu de `dashboard/audit.yaml` dans son éditeur de configuration brute. Adapter l’identifiant du capteur si Home Assistant lui attribue un autre nom.

Le premier nœud émetteur fournit l’origine observable (type, nom, identifiant, flux et sujet pour MQTT). Le parcours suit les fils réellement traversés. Les branches issues du même message partagent son identifiant. Un nœud qui recrée entièrement le message doit recopier `_haFlowAudit` pour poursuivre le parcours. La collecte porte sur les actions instrumentées. Pour un service ou une cible dynamique, saisir un chemin tel que `msg.payload.entity_id` dans le champ correspondant. Les contenus des messages ne sont pas publiés.

Le capteur conserve les 100 derniers points d’audit dans le stockage local de Home Assistant. Chaque parcours conserve son origine et ses 63 dernières étapes, avec un compteur des étapes omises. Pour recueillir les événements, Home Assistant doit être connecté au courtier.

## Distribution

Après publication du code sur GitHub, le dépôt peut être ajouté comme dépôt personnalisé de type **Integration** dans HACS. Pour le référencement par défaut, créer une release versionnée, valider le dépôt avec HACS Action et soumettre sa candidature au catalogue hacs/default.

Depuis `palette/`, contrôler le contenu avec `npm pack --dry-run` puis publier la version avec un compte npm autorisé via `npm publish`. Soumettre ensuite le nom du paquet sur https://flows.nodered.org/add afin de le rendre découvrable dans le gestionnaire de palettes.
