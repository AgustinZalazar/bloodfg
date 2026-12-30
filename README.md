# bloodfg

Editor de diseño experimental donde tú y una IA editan el mismo documento. El motor está escrito en [Blood](https://blood-lang.org/) y corre como WebAssembly.

## Abrirlo

    npm install   # solo la primera vez en otra máquina
    npm start

Abre http://127.0.0.1:4317 y elige o crea un proyecto.

## Proyectos

Cada proyecto tiene su documento, sus colores, sus imágenes, sus borradores y sus conversaciones con la IA. Se guardan en `data/projects/`; para una copia de seguridad, copia la carpeta `data`.

- **Cambiar de proyecto:** el nombre, arriba a la izquierda. Cada uno tiene su dirección, así que puedes abrir dos en dos pestañas.
- **Dividir:** «Dividir en proyectos…» propone un proyecto por diseño. Para enviar solo una pantalla, selecciónala y usa el botón de enviar del panel de propiedades.
- **Papelera:** nada se borra del disco hasta que lo eliminas también de ella.
- **Si vienes de la versión de un solo documento:** se convierte en tu primer proyecto al abrir. El archivo anterior queda en `data/document.backup.json`.

Los borradores y el historial de deshacer viven en memoria: se pierden al cerrar bloodfg.

## IAs

- **Claude Code:** usa tu sesión iniciada, sin API key.
- **Codex:** conector escrito, sin probar con el programa real.
- **Otras con MCP:** con bloodfg abierto, `npm run mcp-config -- "nombre del proyecto"` muestra la configuración.

La IA trabaja en un borrador; el original no cambia hasta que lo aceptas.

## Desarrollo

    npm test                    # servidor y lógica del editor
    node web/test/browser.mjs   # editor en Chrome sin ventana
    sh engine/build.sh          # compila y prueba el motor (Git Bash)

El motor ya viene compilado. Para recompilarlo hacen falta Blood 0.0.26 y LLVM en `%LOCALAPPDATA%\bloodfg-tools`.
El diseño técnico está en `docs/CONTRACT.md`.

## Licencia

MIT, ver `LICENSE`. Los íconos y las fuentes incluidos conservan las suyas: ver `licenses/`.
