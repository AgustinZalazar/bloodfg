# bloodfg

Editor de diseño experimental donde tú y una IA editan el mismo documento. El motor está escrito en [Blood](https://blood-lang.org/) y corre como WebAssembly.

## Instalarlo

Hay app para Windows (`.exe`), Linux (`.AppImage` y `.deb`) y Mac (`.dmg`, Apple Silicon e Intel). No necesita Node ni Chrome. Para pedirle cosas a la IA hace falta Claude Code instalado y con la sesión iniciada.

Las apps no están firmadas, así que el sistema avisa la primera vez:

- **Windows:** «Más información» y luego «Ejecutar de todas formas».
- **Mac:** ábrela una vez y después ve a Ajustes del Sistema, Privacidad y seguridad, «Abrir igualmente».
- **Linux:** al `.AppImage` dale permiso de ejecución.

La app guarda sus proyectos en una carpeta propia. Para copiar los de otra, usa «Archivo», «Traer proyectos de otra carpeta…» (en Windows y Linux, el menú aparece con Alt).

Para crear los instaladores de tu sistema: `npm install` y `npm run dist`; quedan en `dist/`. El flujo «Instaladores» de GitHub Actions crea los de los tres.

## Abrirlo sin instalar

    npm install --omit=dev   # solo la primera vez en otra máquina
    npm start

Abre http://127.0.0.1:4317 y elige o crea un proyecto.

## Proyectos

Cada proyecto tiene su documento, sus colores, sus imágenes, sus borradores y sus conversaciones con la IA. Se guardan en `data/projects/`; para una copia de seguridad, copia la carpeta `data`.

- **Cambiar de proyecto:** el nombre, arriba a la izquierda. Cada uno tiene su dirección, así que puedes abrir dos en dos pestañas.
- **Dividir:** «Dividir en proyectos…» propone un proyecto por diseño. Para enviar solo una pantalla, selecciónala y usa el botón de enviar del panel de propiedades.
- **Papelera:** nada se borra del disco hasta que lo eliminas también de ella.
- **Si vienes de la versión de un solo documento:** se convierte en tu primer proyecto al abrir. El archivo anterior queda en `data/document.backup.json`.

Los borradores y lo hablado con la IA se guardan y siguen ahí al volver a abrir. La conversación también queda en el chat después de aceptar o descartar un borrador. El historial de deshacer no: se pierde al cerrar bloodfg.

## Movimiento

En las propiedades de una capa, «Movimiento» dice qué hace: ir a otra pantalla, abrir un menú, cambiar de variante al pasar el mouse, aparecer al bajar, contar, moverse sin parar, abrir un enlace. **Con el scroll** una escena puede quedarse fija mientras la página pasa, y lo que tiene adentro se mueve, aparece o cambia; un texto puede encenderse palabra por palabra. Las capas también pueden mecerse, ir y venir despacio o seguir al mouse, para que una ilustración tenga vida. También puedes pedírselo a la IA. «Reproducir» (P) muestra el diseño funcionando, y al exportar una pantalla con movimiento el HTML se mueve igual.

## IAs

- **Claude Code:** usa tu sesión iniciada, sin API key.
- **Codex:** conector escrito, sin probar con el programa real.
- **Otras con MCP:** con bloodfg abierto, `npm run mcp-config -- "nombre del proyecto"` muestra la configuración.

La IA trabaja en un borrador; el original no cambia hasta que lo aceptas.

**Señalar lo que quieres cambiar.** Selecciona una capa y toca «Agregar al chat» (o Mayús+A). Queda en el chat como una ficha, y puedes sumar varias: llevan un número, así que alcanza con pedir «la 1 más grande y la 2 en verde». También sirve dentro de un borrador.

**Una web de referencia.** Pega el enlace de una web en el pedido y el agente la mira antes de diseñar: su composición, sus letras y sus colores, para llegar a ese nivel sin copiarla. Solo abre las webs que tú escribes en el chat.

**Ilustraciones.** El agente pinta escenas, objetos y fondos con textura (puntos, pinceladas, trama o grano) y quedan como imágenes del proyecto.

**Varios agentes a la vez.** Si pides varias pantallas, el agente principal arma la base (colores, componentes) y reparte el resto: cada agente dibuja su pantalla al mismo tiempo que los demás. En el panel ves qué hace cada uno; toca uno para hablar con él y pedirle cambios sobre lo suyo. Las ilustraciones que aparecen en más de una pantalla las hace un solo agente, «Dibujos», y todas usan la misma: si la cambias, cambia donde esté en ese tamaño, y los otros tamaños se los pides a «Dibujos». Trabajan cinco a la vez y los demás esperan su turno. Termina antes, pero gasta más de tu suscripción; se apaga en el menú del agente, «Repartir lo grande entre varios agentes».

**Reglas y skills.** En «Reglas», arriba del panel, escribes lo que la IA tiene que respetar, en todos los proyectos o solo en uno. Una regla va con cada pedido. Una skill es una guía más larga que la IA lee solo cuando le sirve; puedes importar archivos SKILL.md. Se guardan en `data/design.json` y en la carpeta de cada proyecto.

## Desarrollo

    npm install                 # también lo necesario para desarrollar
    npm test                    # servidor y lógica del editor
    npm run app                 # la app de escritorio sin empaquetar
    node web/test/browser.mjs   # editor en Chrome sin ventana
    node web/test/play.mjs      # diseños en marcha, igual
    sh engine/build.sh          # compila y prueba el motor (Git Bash)

El motor ya viene compilado. Para recompilarlo hacen falta Blood 0.0.26 y LLVM en `%LOCALAPPDATA%\bloodfg-tools`.
El diseño técnico está en `docs/CONTRACT.md`.

## Licencia

MIT, ver `LICENSE`. Los íconos y las fuentes incluidos conservan las suyas: ver `licenses/`.
