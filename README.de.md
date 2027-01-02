# node-red to home-assistant full audit trail

[English](README.md) | [Français](README.fr.md) | Deutsch | [Español](README.es.md)

Verfolge, was in deinem Zuhause etwas auslöst: Node-RED-Flows, Automatisierungen und Skripte von Home Assistant oder eine beliebige Mischung daraus. Die Palette veröffentlicht die Ergebnisse von Node-RED über MQTT. Die Integration liest die Automatisierungen und Skripte selbst aus. Sie bewahrt standardmäßig alles 7 Tage lang auf und stellt drei Karten bereit, die die Frage „Warum ist dieses Licht angegangen?“ beantworten.

![Karte mit dem Node-RED-Flow](docs/why-card.en.png)

## Installation

[![In Home Assistant Marketplace oder HACS öffnen](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=gillesvs&repository=nodered2homeassistant&category=integration)

Nur für Automatisierungen und Skripte genügen Schritt 2 und Schritt 5: Weder MQTT noch Node-RED ist dann nötig.

1. Verbinde Node-RED und die MQTT-Integration von Home Assistant mit demselben Broker. Erlaube Node-RED, auf `nodered_audit/v1/records` zu veröffentlichen, und Home Assistant, dieses Topic zu lesen.
2. Suche in HACS nach **nodered2homeassistant**, lade es herunter und starte Home Assistant neu. Füge dann **nodered2homeassistant** unter **Geräte & Dienste** hinzu. Falls HACS es nicht findet, füge zuerst [dieses Repository](https://github.com/gillesvs/nodered2homeassistant) als benutzerdefiniertes Repository vom Typ **Integration** hinzu. Für eine manuelle Installation kopiere `custom_components/nodered2homeassistant` in den Ordner `custom_components` deiner Konfiguration.
3. Installiere **@gillesvs/nodered2homeassistant** über die Palettenverwaltung von Node-RED. Die Nodes erscheinen in der gleichnamigen Kategorie. Füge einen einzigen Node **Global HA audit** hinzu und verbinde ihn mit einem Node **mqtt out**, dessen Topic leer ist.
4. Wähle im Sammel-Node den Umfang, den Filter und das Zeitlimit. Klicke auf **Enable Action node audit**, um den Dienst und die aufgelösten Ziele der Action-Nodes von Home Assistant zu erfassen, und führe dann ein Deploy aus. Verwende diese Schaltfläche erneut, nachdem du Action-Nodes hinzugefügt oder importiert hast. Vorhandene Ausgaben bleiben erhalten, Konflikte werden gemeldet.
5. Füge einem Dashboard die Karten **nodered2homeassistant: audit journal** und **nodered2homeassistant: explain an entity** hinzu. Die Integration lädt sie selbst: Es muss keine Ressource eingetragen werden. Für eine eigene Seite füge [die Audit-Ansicht](dashboard/audit.yaml) in den Raw-Konfigurationseditor eines leeren Dashboards ein.

### Node-RED konfigurieren

Ein einziger Sammel-Node, verbunden mit einem Node **mqtt out** mit leerem Topic, deckt alle Tabs ab. Deine Flows bleiben, wie sie sind:

![Node-RED-Editor mit dem Node Global HA audit, verbunden mit einem Node mqtt out, über einem gewöhnlichen Flow](docs/node-red-flow.en.png)

Doppelklicke auf den Node **Global HA audit**, um seine Optionen einzustellen:

![Optionen des Nodes Global HA audit nach einem Klick auf Enable Action node audit](docs/node-red-collector.en.png)

| Option | Zweck |
| --- | --- |
| **Scope** | Was einen Eintrag erzeugt: Action-Nodes von Home Assistant (Standard), alle Ausgaben (HA, MQTT, HTTP) oder alle Flows. Siehe [Umfang des Audits wählen](#umfang-des-audits-wählen) |
| **Results** | Alle Ergebnisse (Standard) oder nur Fehler und ausbleibende Antworten |
| **Timeout (s)** | Zeit ohne Antwort bis „No reply“, von 1 bis 86.400 Sekunden (Standard: 30) |
| **Values** | Zeichnet eine kurze Zusammenfassung des auslösenden Werts und der angewendeten Regel auf. Standardmäßig aus |
| **Enable Action node audit** | Bereitet die Action-Nodes vor, damit jede Änderung ihrem Aufruf zugeordnet werden kann. Führe danach ein Deploy aus und klicke erneut, wenn du Action-Nodes hinzugefügt hast |

Um Ursachen zu untersuchen, wähle den Umfang **All outputs** und aktiviere **Values**, wie im Bild.

### Jede andere Aktion melden: der Node HA audit

Der globale Node findet Aktionen von selbst, aber nur solche, die er erkennt: Action-Nodes von Home Assistant, MQTT und HTTP. Der Node **HA audit** mit einem Eingang und einem Ausgang meldet alles andere in deinen eigenen Worten: eine SMS, ein Backup, ein über TCP oder KNX gesteuertes Gerät, einen Befehl auf der Kommandozeile. Home Assistant muss dieses Gerät nicht kennen.

| | Global HA audit | HA audit |
| --- | --- | --- |
| Anzahl | Einer für ganz Node-RED | Einer für jede zu meldende Aktion |
| Was er meldet | Die Aktionen, die er erkennt | Was du schreibst |
| Filter des globalen Nodes | Hält sich daran | Ignoriert sie: wird immer aufgezeichnet |

Er funktioniert auch ohne den globalen Node, wenn du nur einige wenige Punkte verfolgen willst.

![Zwei Flows: eine SMS bei einem Wasserleck und ein über TCP gesteuertes Garagentor, mit ihren Nodes HA audit](docs/node-red-report-flow.en.png)

- **Eingang**: Verbinde ihn hinter der Aktion, um ihr Ergebnis zu melden, parallel dazu, um die Anforderung zu melden, oder hinter einem Node **Catch**, um einen Fehler zu melden.
- **Ausgang**: Verbinde ihn mit dem Node **mqtt out** mit leerem Topic. Der Ausgang überträgt nur den Audit-Eintrag, nicht deine Nachricht: Setze diesen Node niemals mitten in einen Flow.

![Optionen des Nodes HA audit: eine Beschreibung und keine Entität](docs/node-red-report-node.en.png)

| Option | Zweck |
| --- | --- |
| **Description** | Was der Flow tut, als freier Text. Leer: der Name des Nodes |
| **HA entity** | Optional. Nur wenn die Aktion eine Entität von Home Assistant ändert. Trenne mehrere Entitäten durch Kommas |
| **Observation** | Was an dieser Stelle geschehen ist: Anforderung, Antwort des Nodes oder Fehler |

**Description** und **HA entity** akzeptieren auch eine Eigenschaft der Nachricht, etwa `msg.payload.name`. Der Node führt nichts aus: Er meldet nur.

![Journal mit der fehlgeschlagenen SMS links und dem erklärten Garagentor rechts](docs/node-red-report-card.en.png)

- **Ohne Entität**, wie bei der SMS, erscheint die Aktion im Journal mit ihrem gesamten Weg, unter dem Ereignistyp **Reported actions**.
- **Mit Entität**, wie beim Garagentor, kann sie außerdem eine Änderung in der anderen Karte erklären. Die Verknüpfung bleibt „Likely“: Der Befehl lief nicht über Home Assistant, das ihn daher nicht belegen kann.

Die Karten und die Palette gibt es auf Französisch oder Englisch. Die Karten richten sich nach der Sprache von Home Assistant, die Palette nach der des Node-RED-Editors. Deshalb nennt diese Anleitung ihre Bezeichnungen auf Englisch.

## Audit-Journal

![Karte mit dem Node-RED-Audit-Journal](docs/journal-card.en.png)

`custom:nodered-audit-card` durchsucht den gesamten Verlauf, unabhängig von seiner Größe:

- **Zeitraum**: 24 Stunden, 7 Tage, 30 Tage oder zwei Datumsangaben. Tippe auf einen Balken des Diagramms, um in diesen Tag und dann in diese Stunden hineinzuzoomen.
- **Filter**: Raum oder ganze Etage, Engine (Node-RED, Automatisierungen, Skripte oder gemischt), Ereignistyp, Ursprung (MQTT, HTTP, Home Assistant, inject), Flow, Ergebnis und freie Suche. Jede Auswahl zeigt, wie viele Ereignisse passen.
- **Kalender**: Die Ansicht „Calendar“ ersetzt das Diagramm durch ein Raster aus Tagen und Zwei-Stunden-Feldern. Tippe auf ein Feld, um seine Ereignisse aufzulisten. Rote Felder enthalten ein Problem.
- **Ablauf**: Tippe auf ein Ereignis, um zu sehen, wie es ablief, vom Ursprung bis ins Zuhause, mit der Uhrzeit jedes Schritts. Die Pfeile wechseln zwischen den Durchläufen desselben Ablaufs.

![Kalenderansicht](docs/calendar-card.en.png)

„Confirmed change“ bedeutet, dass Home Assistant dem Aufruf eine Zustandsänderung zuordnet. „No change seen“ bedeutet, dass der Action-Node geantwortet hat, ohne etwas zu ändern, oft weil die Entität bereits im gewünschten Zustand war.

Optionen: `title`, `hours` (24, 168 oder 720), `view` (`bars` oder `calendar`), `area` (zuerst angezeigter Raum), `flow` (zuerst angezeigter Flow), `topics` (siehe unten) und `node_red_url`.

Das Journal enthält die Aktivität von Node-RED, Automatisierungen und Skripten. Um auch Änderungen anderer Herkunft zu erklären, verwende die Karte [Eine Entität erklären](#eine-entität-erklären).

## Audit-Explorer für große Bildschirme

![Audit-Explorer: Räume im Zeitverlauf, wer handelt, Audit-Trail und Details eines Ereignisses](docs/explorer.en.png)

`custom:nodered-explorer-card` zeigt auf einem Computer alles nebeneinander. Setze sie allein in eine Ansicht vom Typ **Panel**, auf einem mindestens 1.000 Pixel breiten Bildschirm:

- **Wo und wann**: eine Zeile pro Raum, eine Spalte pro Zeitabschnitt. Klicke auf eine Zelle, um aufzulisten, was dort geschah, auf einen Raum, um nur diesen zu behalten, oder auf einen Balken, um hineinzuzoomen. Eine rote Zelle enthält ein Problem.
- **Wer handelt**: der Anteil von Node-RED, Automatisierungen und Skripten sowie die aktivsten davon. Klicke auf einen Eintrag, um danach zu filtern.
- **Audit-Trail**: Uhrzeit, Raum, Aktion, Urheber, Auslöser und Ergebnis jedes Ereignisses. Die Pfeiltasten nach oben und unten wechseln von einem Ereignis zum nächsten.
- **Details**: die ganze Kette, gezeichnet wie ein Flow, dann jeder Schritt mit seiner Uhrzeit auf die Millisekunde genau, der Entität, dem MQTT-Topic und der Dauer. Die Pfeile wechseln zwischen den Durchläufen desselben Ablaufs.

Optionen: `title`, `hours` (24, 168 oder 720), `area`, `topics` und `node_red_url`.

### Filter des Explorers

Er hat die Filter des Journals und fünf weitere. Alle lassen sich kombinieren:

| Filter | Was er behält |
| --- | --- |
| **Show: Unexplained changes** | Zustandsänderungen, die keine aufgezeichnete Aktion erklärt. Siehe unten |
| **Time of day** | Nacht, Morgen, Nachmittag, Abend oder eigene Uhrzeiten, an jedem Tag des Zeitraums |
| **Person** | Was ein Konto von Home Assistant direkt gestartet hat, etwa ein Skript, und alles, was daraus folgte |
| **Repeat** | Entitäten, auf die zu oft eingewirkt wurde: 3-mal in 1 Minute, 4-mal in 10 Minuten oder 10-mal in 1 Stunde |
| **Duration** | Aktionen, die länger als 1 Sekunde bis 5 Minuten dauern, vom Auslöser bis zum Ergebnis oder bis zur ersten Änderung. Vom Flow gewollte Wartezeiten, etwa durch einen delay-Node, zählen nicht |

Hier decken **Night** und **4 times in 10 min** zusammen eine Gartenleuchte auf, die sich ständig ein- und ausschaltet:

![Explorer, gefiltert nach der Nacht und nach wiederholten Aktionen: Eine Gartenleuchte schaltet sich in zehn Minuten sechsmal ein und aus](docs/explorer-filters.en.png)

### Unerklärte Änderungen

![Unerklärte Änderungen: Räume im Zeitverlauf, vom Logbuch angegebener Ursprung und Details einer Änderung](docs/explorer-changes.en.png)

Diese Ansicht vergleicht das Logbuch von Home Assistant mit den aufgezeichneten Aktionen und behält, was nichts erklärt: einen Wandschalter, eine Hersteller-App, ein Dashboard, einen internen Timer. Nennt das Logbuch ein Konto oder eine Automatisierung, wird dies als Ursprung angezeigt, und der Filter **Person** gilt dafür. Die Details listen die Aktionen auf, die in den zwei Minuten davor im selben Raum aufgezeichnet wurden.

Sie umfasst alles, was sich steuern lässt: Lichter, Schalter, Abdeckungen, Schlösser, Alarm, Klima, Ventilatoren, Ventile, Mediaplayer, Staubsauger, Sirenen, Luftbefeuchter und boolesche Eingaben (`input_boolean`), jedoch keine Sensoren. Sie reicht so weit zurück wie der Recorder von Home Assistant, standardmäßig 10 Tage, und enthält keine Entitäten, die davon ausgeschlossen sind.

### Räume

Räume und Etagen sind die Bereiche von Home Assistant, festgelegt an der Entität oder an ihrem Gerät. Ein Ereignis gehört zu den Räumen der Entitäten, auf die es zielte oder die es geändert hat. „No room“ fasst die übrigen zusammen: Entitäten ohne Bereich, Nachrichten und Backups. Direkte MQTT-Befehle folgen der Entität, die Home Assistant über die MQTT-Discovery kennt, wie bei Zigbee2MQTT. Für die übrigen verknüpfe ihre Topics über die Option `topics` mit einer Entität.

## Eine Entität erklären

`custom:nodered-flow-card` geht von einer Entität aus. Vier Filter helfen dir, sie zu finden:

- **Raum**: ein Raum oder eine ganze Etage. Nur Räume mit einer Aktion im Zeitraum werden aufgeführt.
- **Familie**: Lichter, Schalter, Abdeckungen, Alarm und so weiter. Nur Familien mit einer Aktion im Zeitraum werden aufgeführt. Der Filter schränkt auch die Zeitleiste und die Liste ein.
- **Engine**: was Node-RED, eine Automatisierung, ein Skript oder eine Mischung daraus getan hat.
- **Entität oder Topic**: Gib einen Teil eines Namens, eines Raums oder einer Kennung ein, ohne Akzente und in beliebiger Reihenfolge. Die aktivsten Entitäten stehen zuerst. Auch Entitäten ohne Aktion erscheinen, sobald du tippst.

Die Zeitleiste zeigt, wann jede Entität aktiv war und wann eine Aktion ausgeführt wurde. Tippe auf eine Zeile, um die Entität allein anzuzeigen. Tippe auf ein Ereignis, um seinen Weg zu sehen: Auslöser, genommene Zweige, Wartezeiten, Aktion und daraus folgende Änderung. Jede Zustandsänderung trägt eine Vertrauensstufe:

| Stufe | Bedeutung |
| --- | --- |
| Certain | Home Assistant ordnet die Änderung der Aktion zu (gleicher Kontext) |
| Likely | Eine Aktion zielte im selben Moment auf die Entität, ohne Beleg. Das ist bei direkten MQTT-Befehlen der Fall |
| No action seen | Die Karte fragt das Logbuch: Benutzer oder unbekannter Ursprung |

Für Node-RED braucht eine sichere Verknüpfung die Palette ab Version 0.4, einen neuen Klick auf **Enable Action node audit** und danach ein Deploy.

| Option | Zweck |
| --- | --- |
| `family` | Zuerst angezeigte Familie, als Domain: `light`, `cover`… Leer: alle |
| `area` | Zuerst angezeigter Raum, als Kennung eines Bereichs. Leer: alle |
| `entity` | Zuerst angezeigte Entität. Leer: alle |
| `hours` | Zeitraum: 1, 6, 24 oder 168 |
| `topics` | Für Entitäten ohne MQTT-Discovery. Befehls-Topics je Entität, um direkte MQTT-Befehle zuzuordnen. Beispiel: `light.hallway: [zigbee2mqtt/hallway/set]` |
| `node_red_url` | Fügt einen Link zum Node im Editor hinzu |
| `max_lanes` | Anzahl der Zeilen der Zeitleiste (8) |
| `tolerance` | Zulässiger Abstand für eine wahrscheinliche Verknüpfung, in Sekunden (5) |

## Automatisierungen, Skripte und gemischte Flows

Die Integration verfolgt jede Automatisierung und jedes Skript. Jede Aktion ergibt einen Eintrag mit ihrem Auslöser, den Bedingungen, dem genommenen Zweig, den Wartezeiten, den unterwegs aufgerufenen Skripten und den verursachten Änderungen. Die Aktion erscheint innerhalb von Sekunden, selbst wenn die Automatisierung danach eine Stunde wartet.

Startet eine Engine eine andere, zeigen die Details die ganze Kette, zum Beispiel Node-RED, dann ein Skript, dann eine Automatisierung. Die Verknüpfung wird nie erraten: Sie folgt den Kontexten von Home Assistant.

| Von | Nach | Verknüpfung |
| --- | --- | --- |
| Node-RED (Action-Node) | Aufgerufenes Skript, aufgerufene Automatisierung oder durch die Änderung ausgelöste Automatisierung | Ja, mit aktiviertem Audit der Action-Nodes |
| Automatisierung oder Skript | Node-RED-Flow, der durch eine Zustandsänderung oder ein Ereignis gestartet wurde | Ja, mit der Palette ab Version 0.7 |
| Eines von beiden | Das jeweils andere, über eine MQTT-Nachricht oder einen Webhook | Nein: Diese Nachrichten tragen keinen Kontext. Beide Durchläufe erscheinen getrennt |

Einschränkungen:

- Eine in YAML geschriebene Automatisierung ohne `id` oder mit `stored_traces: 0` hat keinen Trace: Nur ihr Auslöser und ihre Aktionen werden aufgezeichnet.
- Ein Durchlauf, der an seinen Bedingungen endet oder keine Aktion ausführt, wird nicht aufgezeichnet, es sei denn, er schlägt fehl.
- In einer Schleife sind nur die letzten 20 Durchgänge jedes Schritts sicher sichtbar.
- Aktionsdaten und Templates werden nie gespeichert. Fehlermeldungen schon, ohne den Wert, der sie verursacht hat.

Die Option **Follow Home Assistant automations and scripts** schaltet dies ab.

## Warnungen und Zustand des Audits

Jeder Fehler und jede ausbleibende Antwort löst das Ereignis `nodered2homeassistant_problem` aus. Damit kannst du eine Benachrichtigung senden:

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

Das Ereignis enthält außerdem `stage` (`error` oder `timeout`), `engine`, `action`, `entities`, `topic`, `observed` und `record`. Derselbe Ablauf löst höchstens ein Ereignis pro Minute aus, und was auf das Ereignis reagiert, löst nie ein weiteres aus.

- **Ursache eines Fehlers**: Der Eintrag behält die erste Zeile der Meldung von Node-RED. Texte in Anführungszeichen, Codes, E-Mail-Adressen, lange Kennungen und das Ende von Webadressen werden ausgeblendet. Eine ungewöhnlich formulierte Meldung kann dennoch ein privates Wort enthalten.
- **Stummer Kollektor**: `binary_sensor.node_red_audit_collector` schaltet aus, wenn der Kollektor seit etwa drei Minuten nichts gesendet hat, und die Karten weisen darauf hin. Dafür ist die Palette 0.13 nötig. Bis zur ersten Meldung bleibt der Zustand „unbekannt“. Wenn du Node-RED nicht mehr verwendest, deaktiviere diesen Sensor und lade die Integration neu.
- **Volle Festplatte**: Einträge, die nicht geschrieben werden können, bleiben im Speicher, höchstens 5.000, und werden so bald wie möglich geschrieben. Bei einem Neustart gehen sie verloren.
- **Diagnose**: Das Menü der Integration unter **Geräte & Dienste** lädt eine Datei mit Versionen und Anzahlen herunter, ohne Namen oder Werte.

## Verlauf

Die Optionen der Integration legen fest, wie lange Einträge aufbewahrt werden, von 1 bis 90 Tagen. Sie liegen in `nodered2homeassistant.db` neben deiner Konfiguration, mit einer Obergrenze von 200.000 Einträgen. Backups von Home Assistant enthalten diese Datei: Schreibvorgänge pausieren während der Kopie und laufen danach ohne Verlust weiter. Das Entfernen der Integration löscht auch diesen Verlauf. Nur Administratoren können ihn lesen, wie bei den Traces von Home Assistant: Anderen Benutzern zeigen die Karten eine Meldung an. `sensor.node_red_audit`, für alle sichtbar, gibt nur die Anzahl der Einträge der letzten 24 Stunden an.

## Aktualisierung

- **Von 0.12**: Aktualisiere die Integration und die Palette, starte beide neu und lade dann die Seiten neu. Ab dann empfangene MQTT-Befehle werden über die MQTT-Discovery mit ihrer Entität verknüpft. Fehler nennen jetzt ihre Ursache.
- **Von 0.11**: Das npm-Paket wechselt von `@gillevs` zu `@gillesvs`, um einen Tippfehler im Namen zu beheben. Führe im Benutzerverzeichnis von Node-RED (`/data` bei Docker) die folgenden Befehle aus, starte dann Node-RED neu und lade den Editor neu. Deine Flows ändern sich nicht: Die Node-Typen sind dieselben. Entferne zuerst das alte Paket: Beide können nicht gleichzeitig installiert sein. Die Home-Assistant-Integration hat sich nicht geändert.

  ```bash
  npm uninstall @gillevs/nodered2homeassistant
  npm install @gillesvs/nodered2homeassistant
  ```
- **Von 0.9.1**: Aktualisiere die Integration, starte neu und lade dann die Seite neu. Die Palette hat sich nicht geändert. Die Datenbank wird beim Start konvertiert: Danach kannst du nicht zu 0.9 zurückkehren, ohne `nodered2homeassistant.db` zu löschen. Um die große Karte auszuprobieren, füge eine Ansicht vom Typ **Panel** mit `custom:nodered-explorer-card` hinzu.
- **Von 0.9.0**: Aktualisiere die Integration, starte neu und lade dann die Seite neu. Der Verlauf ist jetzt nur noch für Administratoren zugänglich, und `sensor.node_red_audit` hat kein Attribut `records` mehr. Die Palette hat sich nicht geändert.
- **Von 0.8**: Aktualisiere die Integration und die Palette, starte beide neu und lade dann die Seiten neu. Deine Nodes **HA audit** funktionieren unverändert weiter: **HA action** heißt jetzt **Description**, und **Target** heißt **HA entity**.
- **Von 0.7**: Aktualisiere die Integration, starte neu und lade dann die Seite neu. Die Palette hat sich nicht geändert.
- **Von 0.6**: Aktualisiere die Integration und starte neu. Ab dann werden Automatisierungen und Skripte verfolgt. Aktualisiere auch die Palette, um Automatisierungen mit den Node-RED-Flows zu verknüpfen, die sie starten. Die Datenbank wird beim Start konvertiert: Danach kannst du nicht zu 0.6 zurückkehren, ohne `nodered2homeassistant.db` zu löschen. Wenn du MQTT später hinzufügst, lade die Integration neu.
- **Von 0.5**: Das npm-Paket heißt jetzt `@gillesvs/nodered2homeassistant`. Führe im Benutzerverzeichnis von Node-RED (`/data` bei Docker) die folgenden Befehle aus und starte dann Node-RED neu. Deine Flows ändern sich nicht: Die Node-Typen sind dieselben. Die Palettenverwaltung kann diesen Wechsel nicht vornehmen, da sie sich weigert, verwendete Nodes zu entfernen.

  ```bash
  npm uninstall node-red-contrib-home-assistant-flow-audit
  npm install @gillesvs/nodered2homeassistant
  ```

  In Home Assistant übernimmt die Integration ihren neuen Namen von selbst. Verlauf, Einstellungen, Sensor und Dashboards bleiben erhalten. Lade die Seite neu, falls die Ansicht „Calendar“ nicht erscheint.
- **Von 0.4**: Aktualisiere die Integration und starte neu. Die Datenbank wird beim Start konvertiert. Danach kannst du nicht zu 0.4 zurückkehren, ohne `nodered2homeassistant.db` zu löschen. Seit 0.4 haben sich nur die Sprachen der Palette geändert.
- **Von 0.3**: Aktualisiere die Integration und die Palette, starte neu, klicke dann auf **Enable Action node audit** und führe ein Deploy aus. Die 100 vorhandenen Einträge werden importiert. Der Zustand von `sensor.node_red_audit` ist nun die Anzahl der Einträge der letzten 24 Stunden.
- **Von 0.1 oder 0.2**: Die Domain in Home Assistant heißt jetzt `nodered2homeassistant`. Sichere deine Konfiguration, entferne den alten Eintrag **Node-RED Flow Audit** der Domain `nodered_audit`, installiere die neue Integration und füge sie unter **Geräte & Dienste** hinzu. Lösche nach einer manuellen Installation auch den alten Ordner `custom_components/nodered_audit`. Vorhandene Einträge werden importiert. Das MQTT-Topic und der manuelle Audit-Node bleiben kompatibel.

## Umfang des Audits wählen

| Umfang | Alle Ergebnisse | Fehler und ausbleibende Antworten |
| --- | --- | --- |
| Action-Nodes von Home Assistant (Standard) | Ein Eintrag pro Aufruf eines Action-Nodes | Gemeldeter Fehler oder Zeitüberschreitung bei einem Action-Node |
| Alle Ausgaben | Ein Eintrag pro Aufruf eines Action-Nodes, MQTT-Veröffentlichung oder HTTP-Anfrage | Fehler oder Zeitüberschreitung bei diesen Ausgaben |
| Alle Node-RED-Flows | Abgeschlossene Zweige, MQTT-Ausgaben und Action-Nodes | Gemeldete Fehler und Verarbeitungen ohne sichtbares Ende vor Ablauf des Zeitlimits |

Ein Weg beginnt beim ersten beobachtbaren Sender. Jeder Eintrag enthält den Pfad und den Typ der Ausgabe. Bei MQTT enthält er das Quell-Topic, wenn der Eingang MQTT ist, und das Ziel-Topic, wenn die Ausgabe MQTT ist. Der tatsächliche Empfänger einer MQTT-Nachricht kann Home Assistant, ein anderer Dienst oder niemand sein.

Dienstdaten werden nie veröffentlicht. Der Inhalt der Nachricht ebenso wenig, es sei denn, **Values** ist aktiviert: Dann wird eine Zusammenfassung von höchstens 6 einfachen Feldern aufbewahrt, ohne jene, deren Name auf einen Code, einen Schlüssel oder ein Passwort hindeutet. Das Audit-Topic ist der Übertragung der Ergebnisse vorbehalten. Änderungen von `sensor.node_red_audit` werden ignoriert, um eine Schleife zu vermeiden. Wenn du diesen Sensor umbenennst, schließe ihn von deinen Auslösern aus.

Die Palette beobachtet die Zustellungen auf den Verbindungen und die Abschlüsse, die die Nodes melden. Im vollständigen Modus überlässt ein Zwischenschritt, der die Nachricht weitergibt, dem nächsten Zweig das Erzeugen des Eintrags. Auch ein Filter, der die Verarbeitung beendet, ohne etwas weiterzugeben, kann einen erzeugen. Ein Node, der eine neue Nachricht baut, etwa eine Function mit `return {payload: …}`, behält seine Spur: Der Schritt wird dann mit „trace rebuilt“ gekennzeichnet. Ein Node, der mehrere Nachrichten zusammenfasst, kann das Ergebnis der zuletzt empfangenen zuordnen. Ein Quellereignis, das keine Nachricht liefert, kann nicht beobachtet werden.

Das Zeitlimit reicht von 1 Sekunde bis 24 Stunden (Standard: 30 Sekunden). „No reply“ bedeutet, dass die Laufzeitumgebung weder eine Zwischenzustellung noch ein rechtzeitiges Ende gesehen hat. Manche Nodes warten lange oder melden ihr Ende nie: Wähle das Zeitlimit entsprechend. Eine späte Antwort berichtigt denselben Versuch, auch im Modus, der nur Probleme erfasst. Die Antwort eines Nodes beweist nicht den physischen Zustand eines Geräts.

Der Umfang für Home Assistant erstellt keine Wege, die keine Verbindung zu einem Action-Node oder einem manuellen Audit haben. Enthält die Konfiguration dynamische Links, Subflows oder Catch-/Complete-Nodes, folgt er den Verbindungen weiter, um die Ursprünge über Tabs hinweg zu bewahren. Automatisch erzeugen dann nur HA-Aufrufe einen Eintrag. Der vollständige Modus beobachtet die Verbindungen aller aktiven Tabs.

Jeder Weg ist auf seinen Ursprung und seine letzten 63 Schritte begrenzt. Der manuelle Node **HA audit** steht weiterhin bereit, um ausdrückliche Beobachtungen hinzuzufügen, unabhängig vom globalen Filter.

## Kompatibilität

Node-RED 3.1 oder neuer und Node.js 18 oder neuer, mit einer Node.js-Version, die deine Paletten unterstützen. Version 0.10 wurde mit Home Assistant 2026.10.4 getestet, Version 0.9 mit Node-RED 5.0.12 und Version 0.6 mit `node-red-contrib-home-assistant-websocket` 0.89.1. Tests: `node --test tests/*.test.js`, dann `pip install -r tests/requirements.txt` und `python -m pytest`.

<a href="https://www.buymeacoffee.com/roan7dxbbb"><img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me a Coffee" width="174" height="41"></a>

[Dieses Projekt unterstützen](https://www.buymeacoffee.com/roan7dxbbb)
