# Motor de bloodfg

El motor del documento, escrito en [Blood](https://blood-lang.org/) y compilado a `dist/engine.wasm`.
Guarda el documento, valida y aplica las operaciones, calcula el auto-layout y lleva el historial y los borradores.
El formato de los comandos está en `../docs/CONTRACT.md` (secciones 1 a 3).

## Uso

```sh
sh engine/build.sh          # pruebas de Blood, compila, prueba el wasm y, si todo pasa, reemplaza dist/engine.wasm
node engine/test/wasm.mjs   # solo las pruebas del wasm (unos 30 s)
cd engine && sh ../scripts/blood.sh test    # solo las pruebas de Blood
```

`test/abi.mjs` es un ejemplo mínimo de cómo llamar al motor desde Node.

## Archivos

| Archivo | Contenido |
|---|---|
| `model.blood` | Nodo, validación de campos y su JSON |
| `tree.blood` | Árbol; cada cambio devuelve su inverso, y con eso funcionan deshacer, rehacer y la reversión de un `apply` fallido |
| `ops.blood` | Operaciones de `apply` y carga de archivos |
| `links.blood` | Componentes e instancias: seguir al principal, cambios propios, cambiar, separar, convertir |
| `variants.blood` | Variantes: grupos, propiedades y valores |
| `text.blood`, `widths.blood` | Medición y corte de texto con los anchos de Arial (tabla generada) |
| `fonts.blood`, `icons.blood` | Fuentes e iconos incluidos (generados por `scripts/make-fonts.mjs` y `scripts/make-icons.mjs`) |
| `paint.blood` | Degradados y sombras |
| `motion.blood` | Reglas de movimiento: las valida y las ordena; las reproduce la web |
| `layout.blood` | Auto-layout y árbol resuelto |
| `html.blood` | Exportación a HTML |
| `engine.blood` | Comandos, historial, borradores y ABI |

## Reglas que el contrato no fija

- Coordenadas entre -1000000 y 1000000; tamaños, `gap` y relleno entre 0 y 1000000; `fontSize` de 1 a 10000; `lineHeight` de 0 a 100.
- Hasta 8 MB de ids, nombres y textos por documento, 1000 tokens, 32 borradores y 8 MB de operaciones por borrador.
- Se pueden deshacer 200 pasos, o menos si juntos superan 32 MB.
- El id de un borrador tiene hasta 48 caracteres. En `ids`, las operaciones de tokens devuelven `""`.
- Las claves desconocidas en una operación o un nodo se rechazan con `bad_request`.
- Un texto `hug` ignora `w` y `h`. Para que corte líneas necesita `sizeW` `fixed` (con `w` mayor que 0) o `fill`.
- `hug` y `fill` se validan al asignarlos. Si después cambia el layout y dejan de tener sentido, actúan como `fixed`.
- Los nodos ocultos no ocupan lugar en el auto-layout.
- Una instancia está hecha de nodos comunes que siguen a los de su componente (`source`). Después de cada operación, `follow` pone al día las instancias de los componentes tocados, primero los que están dentro de otros. Por eso el auto-layout, la exportación y el dibujo no distinguen una instancia.
- Los ids de las capas nuevas de una instancia salen de pares `instancia/capa`, así un borrador aceptado da los mismos ids aunque el documento haya cambiado.
- `convert` compara el árbol resuelto antes y después, y falla si algo cambiaría. Acepta piezas de hasta 400 nodos.

Límite conocido: si un marco `fill` se queda sin espacio, el motor lo reduce a 0, pero el HTML exportado conserva su relleno.
