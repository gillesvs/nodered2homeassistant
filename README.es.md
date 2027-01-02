# node-red to home-assistant full audit trail

[English](README.md) | [Français](README.fr.md) | [Deutsch](README.de.md) | Español

Sigue todo lo que actúa en tu casa: flujos de Node-RED, automatizaciones y scripts de Home Assistant, o cualquier combinación de ellos. La paleta publica los resultados de Node-RED por MQTT. La integración lee por sí misma las automatizaciones y los scripts. Conserva todo durante 7 días de forma predeterminada y ofrece tres tarjetas que responden a la pregunta «¿por qué se ha encendido esta luz?».

![Tarjeta con el flujo de Node-RED](docs/why-card.en.png)

## Instalación

[![Abrir en Home Assistant Marketplace o HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=gillesvs&repository=nodered2homeassistant&category=integration)

Si solo te interesan las automatizaciones y los scripts, bastan los pasos 2 y 5: no hacen falta ni MQTT ni Node-RED.

1. Conecta Node-RED y la integración MQTT de Home Assistant al mismo bróker. Permite que Node-RED publique en `nodered_audit/v1/records` y que Home Assistant lea este topic.
2. En HACS, busca **nodered2homeassistant**, descárgalo y reinicia Home Assistant. Después añade **nodered2homeassistant** en **Dispositivos y servicios**. Si HACS no lo encuentra, añade primero [este repositorio](https://github.com/gillesvs/nodered2homeassistant) como repositorio personalizado de tipo **Integración**. Para instalarlo a mano, copia `custom_components/nodered2homeassistant` en la carpeta `custom_components` de tu configuración.
3. Instala **@gillesvs/nodered2homeassistant** desde el gestor de paletas de Node-RED. Sus nodos aparecen en la categoría del mismo nombre. Añade un único nodo **Global HA audit** conectado a un nodo **mqtt out** con el topic vacío.
4. En el colector, elige el alcance, el filtro y el tiempo de espera. Haz clic en **Enable Action node audit** para capturar el servicio y los destinos resueltos de los nodos Action de Home Assistant, y luego despliega. Vuelve a usar este botón después de añadir o importar nodos Action. Las salidas existentes se conservan y los conflictos se notifican.
5. Añade a un panel las tarjetas **nodered2homeassistant: audit journal** y **nodered2homeassistant: explain an entity**. La integración las carga por sí misma: no hay que declarar ningún recurso. Para tener una página dedicada, pega [la vista de auditoría](dashboard/audit.yaml) en el editor de configuración sin procesar de un panel vacío.

### Configuración de Node-RED

Un único colector, conectado a un nodo **mqtt out** con el topic vacío, cubre todas las pestañas. Tus flujos se quedan como están:

![Editor de Node-RED con el nodo Global HA audit conectado a un nodo mqtt out, encima de un flujo corriente](docs/node-red-flow.en.png)

Haz doble clic en el nodo **Global HA audit** para ajustar sus opciones:

![Opciones del nodo Global HA audit, tras hacer clic en Enable Action node audit](docs/node-red-collector.en.png)

| Opción | Función |
| --- | --- |
| **Scope** | Qué genera un registro: los nodos Action de Home Assistant (predeterminado), todas las salidas (HA, MQTT, HTTP) o todos los flujos. Consulta [Elegir cuánto auditar](#elegir-cuánto-auditar) |
| **Results** | Todos los resultados (predeterminado), o solo los errores y las respuestas que faltan |
| **Timeout (s)** | Tiempo sin respuesta antes de mostrar «No reply», de 1 a 86 400 segundos (30 de forma predeterminada) |
| **Values** | Registra un breve resumen del valor que activó el flujo y de la regla seguida. Desactivado de forma predeterminada |
| **Enable Action node audit** | Prepara los nodos Action para poder vincular cada cambio con su llamada. Despliega después, y vuelve a hacer clic cuando añadas nodos Action |

Para estudiar las causas, elige el alcance **All outputs** y marca **Values**, como en la imagen.

### Notificar cualquier otra acción: el nodo HA audit

El nodo global encuentra las acciones por sí mismo, pero solo las que reconoce: nodos Action de Home Assistant, MQTT y HTTP. El nodo **HA audit**, con una entrada y una salida, notifica todo lo demás con tus propias palabras: un SMS, una copia de seguridad, un dispositivo controlado por TCP o KNX, una línea de comandos. Home Assistant no necesita conocer ese dispositivo.

| | Global HA audit | HA audit |
| --- | --- | --- |
| Número | Uno para todo Node-RED | Uno por cada acción que quieras notificar |
| Qué notifica | Las acciones que reconoce | Lo que tú escribas |
| Filtros del nodo global | Los respeta | Los ignora: siempre se registra |

También funciona sin el nodo global, para seguir solo unos pocos puntos.

![Dos flujos: un SMS enviado por una fuga de agua y una puerta de garaje controlada por TCP, con sus nodos HA audit](docs/node-red-report-flow.en.png)

- **Entrada**: conéctalo después de la acción para notificar su resultado, en paralelo para notificar la petición, o después de un nodo **Catch** para notificar un fallo.
- **Salida**: conéctalo al nodo **mqtt out** con el topic vacío. La salida solo transporta el registro de auditoría, no tu mensaje: nunca coloques este nodo en medio de un flujo.

![Opciones del nodo HA audit: una descripción y ninguna entidad](docs/node-red-report-node.en.png)

| Opción | Función |
| --- | --- |
| **Description** | Qué hace el flujo, en texto libre. Vacío: el nombre del nodo |
| **HA entity** | Opcional. Solo si la acción cambia una entidad de Home Assistant. Separa varias entidades con comas |
| **Observation** | Qué ha ocurrido en este punto: petición, respuesta del nodo o error |

**Description** y **HA entity** también aceptan una propiedad del mensaje, como `msg.payload.name`. El nodo no ejecuta nada: solo notifica.

![Diario con el SMS fallido a la izquierda y la puerta de garaje explicada a la derecha](docs/node-red-report-card.en.png)

- **Sin entidad**, como en el caso del SMS, la acción aparece en el diario con todo su recorrido, bajo el tipo de evento **Reported actions**.
- **Con entidad**, como en el caso de la puerta de garaje, también puede explicar un cambio en la otra tarjeta. El vínculo se queda en «Likely»: la orden no pasó por Home Assistant, que no puede demostrarla.

Las tarjetas y la paleta están en francés o en inglés. Las tarjetas siguen el idioma de Home Assistant, y la paleta, el del editor de Node-RED. Por eso esta guía cita sus textos en inglés.

## Diario de auditoría

![Tarjeta con el diario de auditoría de Node-RED](docs/journal-card.en.png)

`custom:nodered-audit-card` recorre todo el historial, sea cual sea su tamaño:

- **Periodo**: 24 horas, 7 días, 30 días o dos fechas. Toca una barra del gráfico para ampliar ese día y, después, esas horas.
- **Filtros**: habitación o planta entera, motor (Node-RED, automatizaciones, scripts o mixto), tipo de evento, origen (MQTT, HTTP, Home Assistant, inject), flujo, resultado y búsqueda libre. Cada opción muestra cuántos eventos coinciden.
- **Calendario**: la vista «Calendar» sustituye el gráfico por una cuadrícula de días y franjas de dos horas. Toca una franja para ver sus eventos. Las franjas rojas contienen un problema.
- **Secuencia**: toca un evento para ver cómo se desarrolló, desde su origen hasta la casa, con la hora de cada paso. Las flechas permiten pasar de una ejecución a otra de la misma secuencia.

![Vista de calendario](docs/calendar-card.en.png)

«Confirmed change» significa que Home Assistant atribuye un cambio de estado a la llamada. «No change seen» significa que el nodo Action respondió sin cambiar nada, a menudo porque la entidad ya estaba en el estado solicitado.

Opciones: `title`, `hours` (24, 168 o 720), `view` (`bars` o `calendar`), `area` (habitación mostrada al principio), `flow` (flujo mostrado al principio), `topics` (ver más abajo) y `node_red_url`.

El diario contiene la actividad de Node-RED, de las automatizaciones y de los scripts. Para explicar también los cambios que vienen de otra parte, usa la tarjeta [Explicar una entidad](#explicar-una-entidad).

## Explorador de auditoría, para pantallas grandes

![Explorador de auditoría: habitaciones a lo largo del tiempo, quién actúa, registro de auditoría y detalle de un evento](docs/explorer.en.png)

`custom:nodered-explorer-card` lo muestra todo en paralelo en un ordenador. Colócala sola en una vista de tipo **Panel**, en una pantalla de al menos 1000 píxeles de ancho:

- **Dónde y cuándo**: una línea por habitación, una columna por franja de tiempo. Haz clic en una celda para ver lo que ocurrió allí, en una habitación para quedarte solo con ella, o en una barra para ampliar. Una celda roja contiene un problema.
- **Quién actúa**: la proporción de Node-RED, automatizaciones y scripts, y los más activos. Haz clic en uno para filtrar.
- **Registro de auditoría**: hora, habitación, acción, autor, desencadenante y resultado de cada evento. Las flechas arriba y abajo del teclado pasan de un evento al siguiente.
- **Detalle**: toda la cadena dibujada como un flujo y, después, cada paso con su hora al milisegundo, la entidad, el topic MQTT y la duración. Las flechas permiten pasar de una ejecución a otra de la misma secuencia.

Opciones: `title`, `hours` (24, 168 o 720), `area`, `topics` y `node_red_url`.

### Filtros del explorador

Tiene los filtros del diario y cinco más. Todos se combinan:

| Filtro | Qué conserva |
| --- | --- |
| **Show: Unexplained changes** | Cambios de estado que ninguna acción registrada explica. Ver más abajo |
| **Time of day** | Noche, mañana, tarde, final del día o tus propias horas, todos los días del periodo |
| **Person** | Lo que una cuenta de Home Assistant inició directamente, como un script, y todo lo que vino después |
| **Repeat** | Entidades sobre las que se actúa con demasiada frecuencia: 3 veces en 1 minuto, 4 veces en 10 minutos o 10 veces en 1 hora |
| **Duration** | Acciones que tardan más de 1 segundo a 5 minutos, desde el desencadenante hasta el resultado o hasta el primer cambio. Las esperas que pide el flujo, como un nodo delay, no cuentan |

Aquí, **Night** y **4 times in 10 min** juntos revelan una luz de jardín que no deja de encenderse y apagarse:

![Explorador filtrado por la noche y por acciones repetidas: una luz de jardín se enciende y se apaga seis veces en diez minutos](docs/explorer-filters.en.png)

### Cambios sin explicación

![Cambios sin explicación: habitaciones a lo largo del tiempo, origen indicado por el registro y detalle de un cambio](docs/explorer-changes.en.png)

Esta vista compara el registro de actividad de Home Assistant con las acciones registradas y conserva lo que nada explica: un interruptor de pared, la aplicación de un fabricante, un panel, un temporizador interno. Cuando el registro de actividad nombra una cuenta o una automatización, se muestra como origen y se le aplica el filtro **Person**. El detalle enumera las acciones registradas en la misma habitación en los dos minutos anteriores.

Abarca aquello sobre lo que se puede actuar: luces, interruptores, persianas, cerraduras, alarma, climatización, ventiladores, válvulas, reproductores multimedia, aspiradoras, sirenas, humidificadores y entradas booleanas (`input_boolean`), pero no los sensores. Se remonta hasta donde llega el recorder de Home Assistant, 10 días de forma predeterminada, y no incluye las entidades excluidas de él.

### Habitaciones

Las habitaciones y las plantas son las áreas de Home Assistant, definidas en la entidad o en su dispositivo. Un evento pertenece a las habitaciones de las entidades a las que se dirigía o que cambió. «No room» reúne el resto: entidades sin área, mensajes y copias de seguridad. Las órdenes MQTT directas siguen a la entidad que Home Assistant conoce por el descubrimiento MQTT, como con Zigbee2MQTT. Para las demás, vincula sus topics a una entidad con la opción `topics`.

## Explicar una entidad

`custom:nodered-flow-card` parte de una entidad. Cuatro filtros te ayudan a encontrarla:

- **Habitación**: una habitación o una planta entera. Solo aparecen las habitaciones con alguna acción en el periodo.
- **Familia**: luces, interruptores, persianas, alarma, etc. Solo aparecen las familias con alguna acción en el periodo. También limita la cronología y la lista.
- **Motor**: lo que hizo Node-RED, una automatización, un script o una combinación de ellos.
- **Entidad o topic**: escribe parte de un nombre, de una habitación o de un identificador, sin acentos y en cualquier orden. Las entidades más activas aparecen primero. Las entidades sin ninguna acción también aparecen en cuanto escribes.

La cronología muestra cuándo estuvo activa cada entidad y cuándo se realizó una acción. Toca una fila para aislar la entidad. Toca un evento para ver su recorrido: desencadenante, ramas tomadas, esperas, acción y cambio resultante. Cada cambio de estado lleva un nivel de confianza:

| Nivel | Significado |
| --- | --- |
| Certain | Home Assistant atribuye el cambio a la acción (mismo contexto) |
| Likely | Una acción se dirigió a la entidad en el mismo momento, sin pruebas. Es el caso de las órdenes MQTT directas |
| No action seen | La tarjeta consulta el registro de actividad: usuario u origen desconocido |

Para Node-RED, un vínculo seguro requiere la paleta 0.4 o posterior, un nuevo clic en **Enable Action node audit** y después un despliegue.

| Opción | Función |
| --- | --- |
| `family` | Familia mostrada al principio, como dominio: `light`, `cover`… Vacío: todas |
| `area` | Habitación mostrada al principio, como identificador de un área. Vacío: todas |
| `entity` | Entidad mostrada al principio. Vacío: todas |
| `hours` | Periodo: 1, 6, 24 o 168 |
| `topics` | Para entidades sin descubrimiento MQTT. Topics de órdenes por entidad, para vincular las órdenes MQTT directas. Ejemplo: `light.hallway: [zigbee2mqtt/hallway/set]` |
| `node_red_url` | Añade un enlace al nodo en el editor |
| `max_lanes` | Número de filas de la cronología (8) |
| `tolerance` | Diferencia aceptada para un vínculo probable, en segundos (5) |

## Automatizaciones, scripts y flujos mixtos

La integración sigue todas las automatizaciones y todos los scripts. Cada acción genera un registro con su desencadenante, las condiciones, la rama tomada, las esperas, los scripts llamados por el camino y los cambios que causó. La acción aparece en unos segundos, aunque la automatización espere después una hora.

Cuando un motor inicia otro, el detalle muestra toda la cadena, por ejemplo Node-RED, luego un script y luego una automatización. El vínculo nunca se adivina: sigue los contextos de Home Assistant.

| De | A | Vínculo |
| --- | --- | --- |
| Node-RED (nodo Action) | Script o automatización que se llama, o automatización activada por el cambio | Sí, con la auditoría de los nodos Action activada |
| Automatización o script | Flujo de Node-RED iniciado por un cambio de estado o un evento | Sí, con la paleta 0.7 o posterior |
| Cualquiera de los dos | El otro, mediante un mensaje MQTT o un webhook | No: estos mensajes no llevan contexto. Las dos ejecuciones aparecen por separado |

Límites:

- Una automatización escrita en YAML sin `id`, o con `stored_traces: 0`, no tiene traza: solo se registran su desencadenante y sus acciones.
- Una ejecución detenida por sus condiciones, o que no realiza ninguna acción, no se registra salvo que falle.
- En un bucle, solo es seguro ver las últimas 20 pasadas de cada paso.
- Los datos de las acciones y las plantillas nunca se guardan. Los mensajes de error sí, sin el valor que los causó.

La opción **Follow Home Assistant automations and scripts** desactiva este seguimiento.

## Alertas y estado de la auditoría

Cada error o falta de respuesta lanza el evento `nodered2homeassistant_problem`. Úsalo para enviar una notificación:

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

El evento también incluye `stage` (`error` o `timeout`), `engine`, `action`, `entities`, `topic`, `observed` y `record`. Una misma secuencia lanza como máximo un evento por minuto, y lo que reacciona al evento nunca lanza otro.

- **Causa de un error**: el registro conserva la primera línea del mensaje de Node-RED. Se ocultan los textos entre comillas, los códigos, las direcciones de correo, los identificadores largos y el final de las direcciones web, pero un mensaje redactado de forma poco habitual aún puede contener una palabra privada.
- **Colector en silencio**: `binary_sensor.node_red_audit_collector` se apaga cuando el colector no ha enviado nada durante unos tres minutos, y las tarjetas lo indican. Necesita la paleta 0.13, y el estado es «desconocido» hasta la primera señal. Si dejas de usar Node-RED, desactiva este sensor y recarga la integración.
- **Disco lleno**: los registros que no se pueden escribir permanecen en memoria, hasta 5.000, y se escriben en cuanto es posible. Un reinicio los pierde.
- **Diagnóstico**: el menú de la integración, en **Dispositivos y servicios**, descarga un archivo con versiones y recuentos, sin ningún nombre ni valor.

## Historial

Las opciones de la integración definen cuánto tiempo se conservan los registros, de 1 a 90 días. Se guardan en `nodered2homeassistant.db`, junto a tu configuración, con un máximo de 200 000 registros. Las copias de seguridad de Home Assistant incluyen este archivo: la escritura se detiene durante la copia y después se reanuda sin pérdidas. Al eliminar la integración también se borra este historial. Solo los administradores pueden leerlo, igual que las trazas de Home Assistant: las tarjetas muestran un mensaje a los demás usuarios. `sensor.node_red_audit`, visible para todos, solo indica el número de registros en 24 horas.

## Actualización

- **Desde 0.12**: actualiza la integración y la paleta, reinicia ambas y recarga las páginas. Las órdenes MQTT recibidas a partir de ese momento se vinculan a su entidad mediante el descubrimiento MQTT. Los errores indican ahora su causa.
- **Desde 0.11**: el paquete npm pasa de `@gillevs` a `@gillesvs` para corregir una errata en el nombre. En el directorio de usuario de Node-RED (`/data` con Docker), ejecuta los comandos siguientes, reinicia Node-RED y recarga el editor. Tus flujos no cambian: los tipos de nodo son los mismos. Elimina primero el paquete antiguo: no se pueden instalar los dos a la vez. La integración de Home Assistant no ha cambiado.

  ```bash
  npm uninstall @gillevs/nodered2homeassistant
  npm install @gillesvs/nodered2homeassistant
  ```
- **Desde 0.9.1**: actualiza la integración, reinicia y recarga la página. La paleta no ha cambiado. La base de datos se convierte al arrancar: después no puedes volver a 0.9 sin borrar `nodered2homeassistant.db`. Para probar la tarjeta grande, añade una vista de tipo **Panel** con `custom:nodered-explorer-card`.
- **Desde 0.9.0**: actualiza la integración, reinicia y recarga la página. El historial queda reservado a los administradores, y `sensor.node_red_audit` ya no tiene el atributo `records`. La paleta no ha cambiado.
- **Desde 0.8**: actualiza la integración y la paleta, reinicia ambas y recarga las páginas. Tus nodos **HA audit** siguen funcionando tal como están: **HA action** ahora se llama **Description**, y **Target** se llama **HA entity**.
- **Desde 0.7**: actualiza la integración, reinicia y recarga la página. La paleta no ha cambiado.
- **Desde 0.6**: actualiza la integración y reinicia. A partir de ese momento se siguen las automatizaciones y los scripts. Actualiza también la paleta para vincular las automatizaciones con los flujos de Node-RED que inician. La base de datos se convierte al arrancar: después no puedes volver a 0.6 sin borrar `nodered2homeassistant.db`. Si añades MQTT más tarde, recarga la integración.
- **Desde 0.5**: el paquete npm pasa a llamarse `@gillesvs/nodered2homeassistant`. En el directorio de usuario de Node-RED (`/data` con Docker), ejecuta los comandos siguientes y reinicia Node-RED. Tus flujos no cambian: los tipos de nodo son los mismos. El gestor de paletas no puede hacer este cambio, porque se niega a eliminar nodos en uso.

  ```bash
  npm uninstall node-red-contrib-home-assistant-flow-audit
  npm install @gillesvs/nodered2homeassistant
  ```

  En Home Assistant, la integración adopta su nuevo nombre por sí misma. Se conservan el historial, los ajustes, el sensor y los paneles. Recarga la página si no aparece la vista «Calendar».
- **Desde 0.4**: actualiza la integración y reinicia. La base de datos se convierte al arrancar. Después no puedes volver a 0.4 sin borrar `nodered2homeassistant.db`. Desde 0.4, solo han cambiado los idiomas de la paleta.
- **Desde 0.3**: actualiza la integración y la paleta, reinicia, haz clic en **Enable Action node audit** y despliega. Se importan los 100 registros existentes. El estado de `sensor.node_red_audit` pasa a ser el número de registros en 24 horas.
- **Desde 0.1 o 0.2**: el dominio de Home Assistant pasa a ser `nodered2homeassistant`. Haz una copia de seguridad de tu configuración, elimina la antigua entrada **Node-RED Flow Audit** del dominio `nodered_audit`, instala la nueva integración y añádela desde **Dispositivos y servicios**. Tras una instalación manual, borra también la antigua carpeta `custom_components/nodered_audit`. Los registros existentes se importan. El topic MQTT y el nodo de auditoría manual siguen siendo compatibles.

## Elegir cuánto auditar

| Alcance | Todos los resultados | Errores y respuestas que faltan |
| --- | --- | --- |
| Nodos Action de Home Assistant (predeterminado) | Un registro por cada llamada de un nodo Action | Error notificado o tiempo de espera agotado en un nodo Action |
| Todas las salidas | Un registro por cada llamada de un nodo Action, publicación MQTT o petición HTTP | Error o tiempo de espera agotado en estas salidas |
| Todos los flujos de Node-RED | Ramas terminadas, salidas MQTT y nodos Action | Errores notificados y procesos sin un final visible antes de agotarse el tiempo de espera |

Un recorrido empieza en el primer emisor que se puede observar. Cada registro contiene la ruta y el tipo de salida. En el caso de MQTT, contiene el topic de origen cuando la entrada es MQTT y el topic de destino cuando la salida es MQTT. El consumidor real de un mensaje MQTT puede ser Home Assistant, otro servicio o nadie.

Los datos de servicio nunca se publican. Tampoco el cuerpo del mensaje, salvo que **Values** esté marcado: en ese caso se conserva un resumen de 6 campos simples como máximo, sin aquellos cuyo nombre sugiera un código, una clave o una contraseña. El topic de auditoría está reservado para transportar los resultados. Los cambios de `sensor.node_red_audit` se ignoran para evitar un bucle. Si cambias el nombre de este sensor, exclúyelo de tus desencadenantes.

La paleta observa las entregas en los cables y las finalizaciones que notifican los nodos. En el modo completo, un paso intermedio que transmite el mensaje deja que la rama siguiente genere su registro. Un filtro que termina el proceso sin transmitir nada también puede generar uno. Un nodo que construye un mensaje nuevo, como una Function con `return {payload: …}`, conserva su traza: el paso se marca entonces como «trace rebuilt». Un nodo que agrupa varios mensajes puede asociar el resultado al último recibido. Un evento de origen que no entrega ningún mensaje no se puede observar.

El tiempo de espera va de 1 segundo a 24 horas (30 segundos de forma predeterminada). «No reply» significa que el entorno de ejecución no vio a tiempo ni una entrega intermedia ni un final. Algunos nodos esperan mucho tiempo o nunca notifican su final: elige el tiempo de espera en consecuencia. Una respuesta tardía corrige el mismo intento, incluso en el modo que solo registra problemas. La respuesta de un nodo no demuestra el estado físico de un dispositivo.

El alcance de Home Assistant no construye los recorridos que no tienen ninguna conexión por cable con un nodo Action o con una auditoría manual. Cuando la configuración contiene enlaces dinámicos, subflujos o nodos Catch/Complete, sigue recorriendo los cables para conservar los orígenes entre pestañas. En ese caso, solo las llamadas a HA generan un registro automáticamente. El modo completo observa los cables de todas las pestañas activas.

Cada recorrido se limita a su origen y a sus últimos 63 pasos. El nodo manual **HA audit** sigue disponible para añadir observaciones explícitas, sea cual sea el filtro global.

## Compatibilidad

Node-RED 3.1 o posterior y Node.js 18 o posterior, con una versión de Node.js compatible con tus paletas. La versión 0.10 se probó con Home Assistant 2026.10.4, la versión 0.9 con Node-RED 5.0.12 y la versión 0.6 con `node-red-contrib-home-assistant-websocket` 0.89.1. Pruebas: `node --test tests/*.test.js`, luego `pip install -r tests/requirements.txt` y `python -m pytest`.

<a href="https://www.buymeacoffee.com/roan7dxbbb"><img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me a Coffee" width="174" height="41"></a>

[Apoyar este proyecto](https://www.buymeacoffee.com/roan7dxbbb)
