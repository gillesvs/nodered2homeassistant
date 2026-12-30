# nodered2homeassistant

Suivre dans Home Assistant les parcours Node-RED, leurs sorties MQTT, les actions domotiques et les anomalies. La palette publie les résultats sur MQTT. L’intégration Home Assistant conserve les 100 derniers dans son stockage local.

## Installation

1. Connecter Node-RED et l’intégration MQTT de Home Assistant au même courtier. Autoriser Node-RED à publier sur `nodered_audit/v1/records` et Home Assistant à lire ce topic.
2. Dans HACS, ajouter [ce dépôt](https://github.com/gillesvs/nodered2homeassistant) comme dépôt personnalisé de type **Integration**, télécharger et redémarrer Home Assistant. Ajouter ensuite **Node-RED Flow Audit** dans **Appareils et services**. L’installation manuelle consiste à copier `custom_components/nodered2homeassistant` dans le dossier `custom_components` de la configuration.
3. Installer **node-red-contrib-home-assistant-flow-audit** dans le gestionnaire de palettes Node-RED. Ajouter un seul **Audit HA global** relié à **mqtt out** avec le champ topic vide.
4. Dans le collecteur, choisir le périmètre, le filtre et le délai. Cliquer sur **Activer l’audit des actions** pour récupérer le service et les cibles résolues des nœuds Action HA, puis déployer. Réutiliser ce bouton après un ajout ou un import d’actions. Les sorties existantes sont conservées et les conflits sont signalés.
5. Pour afficher les résultats, coller [la vue d’audit](dashboard/audit.yaml) dans l’éditeur de configuration brute d’un tableau de bord vide. Adapter `sensor.node_red_audit` à l’identifiant attribué si nécessaire.

### Mise à niveau depuis 0.1 ou 0.2

Le domaine Home Assistant devient `nodered2homeassistant`. Sauvegarder la configuration, retirer l’ancienne entrée **Node-RED Flow Audit** du domaine `nodered_audit`, installer la nouvelle intégration et l’ajouter depuis **Appareils et services**. Lors d’une installation manuelle, retirer aussi l’ancien dossier `custom_components/nodered_audit`. Le nouveau capteur recharge le même fichier `.storage/nodered_audit.records`. Vérifier l’identifiant d’entité dans le tableau de bord. Le topic MQTT et le nœud d’audit manuel restent compatibles.

## Choisir le volume d’audit

| Périmètre | Tous les résultats | Erreurs et absences de retour |
| --- | --- | --- |
| Actions Home Assistant (défaut) | Un bilan par appel Action | Erreur signalée ou délai dépassé sur Action |
| Tous les flux Node-RED | Bilan des branches terminées, sorties MQTT et actions HA | Erreurs signalées et traitements sans fin observable avant le délai |

Un parcours commence au premier émetteur observable. Chaque bilan contient le chemin parcouru et le type de sortie. Pour MQTT, il contient le topic d’origine si l’entrée est MQTT et le topic de publication si la sortie est MQTT. Le consommateur réel du message MQTT peut être Home Assistant, un autre service ou aucun abonné. Le corps du message et les données de service ne sont pas publiés. Le topic d’audit est réservé au transport des résultats. Si un flow écoute les changements d’état de HA, exclure le capteur d’audit de ses déclencheurs pour éviter une boucle.

La palette observe la livraison sur les fils et les fins de traitement signalées par les nœuds. En mode complet, une étape intermédiaire qui transmet le message laisse la branche suivante produire son bilan. Un filtre qui termine le traitement sans transmettre peut aussi produire un bilan. Un nœud qui recrée le message doit conserver `_haFlowAudit` et `_haAuditHop` pour poursuivre la trace et associer la transmission à l’étape précédente. Un événement source qui ne livre aucun message reste inobservable.

Le délai est réglable de 1 seconde à 24 heures (30 secondes par défaut). « Sans retour » signifie que le runtime n’a observé ni transmission intermédiaire ni fin dans le délai. Certains nœuds attendent longtemps ou ne signalent jamais leur fin. Choisir le délai en conséquence. Un retour tardif corrige la ligne de la même tentative, même en mode anomalies. Un retour de nœud ne prouve pas l’état physique d’un appareil.

Le périmètre HA évite la construction des parcours sans chemin câblé vers une Action HA ou un audit manuel. Quand la configuration contient des liaisons dynamiques, des sous-flows ou des gestionnaires Catch/Complete, il conserve le suivi des fils pour garder les origines inter-onglets. Seuls les appels HA produisent alors automatiquement un bilan. Le mode complet observe les fils de tous les onglets actifs.

Chaque parcours est limité à son origine et ses 63 dernières étapes. Le détail des 100 bilans du capteur est exclu de Recorder. Le nœud manuel **Audit HA** reste disponible pour ajouter des observations explicites, indépendantes du filtre global.

## Compatibilité

Node-RED 3.1 ou supérieur et Node.js 18 ou supérieur, avec une version de Node.js prise en charge par les palettes installées. Propriétés de sortie HA testées avec `node-red-contrib-home-assistant-websocket` 0.87.0. Pour les tests de régression de la palette, exécuter `node --test tests/*.test.js`.
