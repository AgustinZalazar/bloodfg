# bloodfg

Editor de diseño experimental donde tú y una IA editan el mismo documento. El motor está escrito en [Blood](https://blood-lang.org/) y corre como WebAssembly.

## Abrirlo

    npm install   # solo la primera vez en otra máquina
    npm start

Abre http://127.0.0.1:4317. El documento se guarda en `data/document.json`.

## IAs

- **Claude Code:** usa tu sesión iniciada, sin API key.
- **Codex:** conector escrito, sin probar con el programa real.
- **Otras con MCP:** con bloodfg abierto, `npm run mcp-config` muestra la configuración.

La IA trabaja en un borrador; el original no cambia hasta que lo aceptas.

## Desarrollo

    npm test                    # servidor y lógica del editor
    node web/test/browser.mjs   # editor en Chrome sin ventana
    sh engine/build.sh          # compila y prueba el motor (Git Bash)

El motor ya viene compilado. Para recompilarlo hacen falta Blood 0.0.26 y LLVM en `%LOCALAPPDATA%\bloodfg-tools`.
El diseño técnico está en `docs/CONTRACT.md`.

## Licencia

MIT, ver `LICENSE`. Los íconos y las fuentes incluidos conservan las suyas: ver `licenses/`.
