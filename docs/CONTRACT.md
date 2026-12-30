# bloodfg: contract between the parts

Experimental design editor where a person and any AI edit the same document through the same operations.

```
web/ (browser editor) --WebSocket--> server/ (Node, 127.0.0.1) --calls--> engine/ (Blood -> engine.wasm)
AI CLI (claude, codex, gemini...) --MCP stdio--> server/src/mcp-stdio.mjs --HTTP--> server/
```

The engine in the server is the only authority on document state. The web and the AIs only send commands.
Change this file only through the coordinator (the main agent).

## 1. Engine ABI

`engine/dist/engine.wasm`, target `wasm32-unknown-unknown`, zero imports.

- `__wasm_call_ctors()` once, if exported
- `eng_new() -> u64` handle (0 = failure)
- `eng_call(h: u64, ptr, len) -> u32`: UTF-8 JSON request; returns the response byte length
- `eng_read(h: u64, ptr, len) -> u32`: copies the last response
- `blood_alloc(n, 16)`, `blood_free(ptr, n)`

Every response is `{"ok":true, ...}` or `{"ok":false,"error":{"code":"...","message":"..."}}`.
Bad input must never trap. Messages must tell an AI how to fix its call.
Codes: `bad_json`, `bad_request`, `unknown_node`, `unknown_target`, `duplicate_id`, `bad_parent`, `cycle`, `bad_value`, `conflict`, `limit`, `locked` (the inside of an instance), `in_use` (a component with instances).

## 2. Document

Node (every field is always present in output; all but `type` are optional on input):

| Field | Type | Default / notes |
|---|---|---|
| `id` | string | `[A-Za-z0-9_-]{1,64}`; generated if missing |
| `type` | `"frame" \| "rect" \| "ellipse" \| "text" \| "icon"` | only frames have children |
| `name` | string | defaults to the type |
| `parent` | string | `""` = page root |
| `x`,`y` | number | relative to the parent; ignored inside an auto-layout parent |
| `w`,`h` | number | default 100 (text: 0 = automatic) |
| `sizeW`,`sizeH` | `"fixed" \| "hug" \| "fill"` | default `fixed`, text `hug`. `hug`: auto-layout frame or text. `fill`: only inside auto-layout |
| `fill` | string | `"#rrggbb"`, `"#rrggbbaa"`, `""` = none, or `"$token"`. For text it is the text color. Defaults: frame `#ffffff`, shape `#d9d9d9`, text `#111111` |
| `stroke`, `strokeW` | string, number | `""`, 1 |
| `radius` | number | 0 |
| `opacity` | number | 1 (0..1) |
| `visible` | bool | true |
| `clip` | bool | true for frames, false otherwise |
| `layout` | `"none" \| "row" \| "col"` | `none` |
| `gap`, `padX`, `padY` | number | 0 |
| `align` (cross axis) | `"start" \| "center" \| "end"` | `start` |
| `justify` (main axis) | `"start" \| "center" \| "end" \| "between"` | `start` |
| `text` | string | `""` |
| `fontSize`, `fontWeight`, `lineHeight` | number | 16, 400, 1.4 (multiplier) |
| `textAlign` | `"left" \| "center" \| "right"` | `left` |
| `icon` | string | `""`; required for `icon` nodes and only for them: a name of the set in `engine/icons.blood` (Lucide, 24x24 line paths; the same set is in `web/js/icons.js`). Defaults of an icon: 24x24, `fill` `#111111` (its color), `strokeW` 2 = line weight on the 24 grid. It is drawn centered, as large as fits |
| `gradient` | string | `""`. Linear gradient painted over `fill`, only for frame, rect and ellipse: `"<angle> <color> <color>..."`, 2 to 6 colors (hex or `$token`), each with an optional position in %: `"135 $primary #0ea5e9@80"`. Angles as in CSS: 90 to the right, 180 down |
| `shadow` | string | `""`. Outer shadows, only for frame, rect and ellipse: `"<x> <y> <blur> <spread> <color>"`, up to 4 separated by commas, the first on top, as in CSS `box-shadow`. `spread` may be left out on input |
| `font` | string | `""` = Arial. Only for texts, not inherited: `Inter`, `DM Sans`, `Space Grotesk`, `Bricolage Grotesque`, `Fraunces`, `Playfair Display`, `Lora` or `JetBrains Mono` (`web/fonts`, regular and bold) |
| `image` | string | `""`. Only for frame, rect and ellipse: the id of a picture of the document (32 hex characters, see Images in section 4), painted over `fill` and under `gradient`. The engine does not check that it exists |
| `fit` | `"cover" \| "contain"` | `cover`: how `image` fills the box, centered, as in CSS `background-size` |
| `component` | `"" \| "main" \| "set"` | `""`. Only for frames. `main`: a component. `set`: the group that holds the variants of one, see Components |
| `variant` | string | `""`. Only on a `main` inside a `set`: its combination, `"Estado=activo, Tamaño=grande"` |
| `source` | string | `""`. In an instance: the id of the node of the component that this one follows |
| `overrides` | string | `""`. In an instance: the names of the fields that it changed, separated by spaces |

Tokens: map of name to color, for example `primary` -> `#4f46e5`; used as `"$primary"`. An unknown token is `bad_value`.
Text is measured with Arial/Helvetica advance widths (bold table from weight 600), so the web must draw `Arial, Helvetica, sans-serif`. A bundled font is measured with its own widths and its own ascent and descent; characters it lacks are measured and drawn in Arial. Neither kerning nor ligatures are used.
Limits: 5000 nodes, 64 levels, 500 ops per call, 10000 characters per text.

### Components

An instance is made of ordinary nodes with ids of their own, so layout, drawing, export, selection and every reading command need to know nothing about it. Each of its nodes has the `source` it follows; the outermost one follows the `main`. After every op the engine copies to the followers all the fields that are not in their `overrides`, and adds, moves or removes layers to match.

- The outermost node never follows `x` and `y`. `w` with `sizeW`, and `h` with `sizeH`, are overridden together. Setting a field to the value of the component makes it follow again.
- What an instance is made of is decided by its component: creating, moving, deleting or duplicating its inner layers is `locked`. A layer is hidden with `visible: false`.
- Components may hold instances of others, never of themselves (`cycle`). A copy of a component, or of a frame that holds it, is an instance of it.
- Deleting a component with instances outside of what is deleted is `in_use`; `"detach": true` turns them into ordinary nodes first, which look the same.
- Variants are mains side by side in a `set`, all with the same property names and each with a different combination. Properties and values are those that the variants have. The set and its variants share one name. A set holds nothing else, and its last variant takes it away.
- Choosing another variant or component keeps the ids and the changed content (`fill`, `visible`, `text`, `icon`, `image`, `fit`) of each layer that has a counterpart: **same type and same name** in both components; repeated names are paired in drawing order. The rest of the changes are dropped. The outermost node keeps its name, visibility and changed size.
- `create` accepts the four fields, so that the nodes of `doc` can be created again elsewhere. Links that do not hold there (the component is missing, layers are missing) are left out and the nodes are ordinary; in `load` they are an error. What the node looks like always wins: a difference with the source becomes an override.
- Documents saved before components existed open unchanged.

## 3. Engine commands

`target` is `"main"` (default) or a draft id.

| Request | Response, besides `ok` |
|---|---|
| `{"cmd":"apply","target","label","ops":[...]}` | `rev`, `ids` (id touched by each op, in order). Atomic: one bad op applies nothing and the message includes its index |
| `{"cmd":"doc","target"}` | `rev`, `nodes` (raw nodes, parents before children, siblings in z-order bottom to top), `tokens` |
| `{"cmd":"resolve","target"}` | `rev`, `nodes`: visible nodes in paint order, see below |
| `{"cmd":"undo"}` / `{"cmd":"redo"}` | `rev`, `done` (bool), `label`. Main only |
| `{"cmd":"draft_new","id","label"}` | `id`. Copy of main |
| `{"cmd":"draft_list"}` | `drafts: [{id,label,baseRev,ops}]` (`ops` = count) |
| `{"cmd":"draft_diff","id"}` | `added`, `removed`, `changed` (arrays of node ids, against current main). Inner layers of an instance whose only change is the link are left out |
| `{"cmd":"draft_accept","id"}` | `rev`. Replays the draft's ops on main as one undo step; `conflict` changes nothing and keeps the draft |
| `{"cmd":"draft_discard","id"}` | nothing more |
| `{"cmd":"save"}` | `file`: `{"version":1,"nodes":[...],"tokens":{...}}` (main only) |
| `{"cmd":"load","file":{...}}` | `rev`. Replaces main, clears drafts and history. Validates everything |
| `{"cmd":"export_html","target","id"}` | `html`: that frame as standalone semantic HTML + CSS (flex for auto-layout), all text escaped |

Ops:
- `{"op":"create","node":{...},"index":n?}`. `index` is the position among siblings, default on top. A later op in the same call may use this node's `id`
- `{"op":"update","id","set":{...}}`: any fields except `id`, `type`, `parent`
- `{"op":"move","id","parent","index"?}`
- `{"op":"delete","id","detach"?}`: includes descendants
- `{"op":"duplicate","id","newId"?,"dx"?,"dy"?}`: deep; descendants get generated ids
- `{"op":"token_set","name","value"}`, `{"op":"token_delete","name"}` (`bad_value` if in use)
- `{"op":"component","id","name"?}`: a frame becomes a component
- `{"op":"instance","component","variant"?,"id"?,"parent"?,"index"?,"x"?,"y"?,"set"?,"overrides"?}`: `component` is a main, a set (its first variant) or an instance (its component). `set` changes the instance itself; `overrides` is `{"<id of a node of the component>":{fields}}`
- `{"op":"swap","id","component"?,"variant"?}`: another component, another variant (`variant` names only the properties that change) or both
- `{"op":"reset","id"}`: forgets the changes of an instance, or of one of its layers and what is inside
- `{"op":"detach","id"}`: an instance, or a component without instances, becomes ordinary nodes; the variants of a set become separate components
- `{"op":"convert","id","component"}`: existing nodes become an instance, with their differences as overrides. Layers that only the component has are added hidden; one that only the piece has, or a result that would not look exactly the same (the resolved trees are compared), is `bad_value`
- `{"op":"variants","ids":[...],"id"?,"name"?,"values"?:["Estado=normal",...]}`: mains become variants in a new set at the right of the page, or in the existing set `id`. One that was inside a design leaves an instance in its place. Without `values`: property `Variante`, valued with their names
- `{"op":"variant_new","from","id"?,"variant"}`: a copy of a variant with another combination
- `{"op":"property","id":set,"name","value"?,"to"?,"delete"?,"detach"?}`: `name`+`value` adds a property; `name`+`to` renames it; `name`+`value`+`to` renames a value; `name`+`delete` removes the property; `name`+`value`+`delete` removes the variants with that value

Generated ids: `n1`, `n2`... on main; `<draftId>_1`, `<draftId>_2`... in a draft. They never repeat an existing id, and replaying a draft yields the same ids.
The new layers of an instance get theirs from the instance and the layer they follow, in the same way.
`rev` rises on every change to that target.

Resolved node: `id`, `parent`, `type`, `name`, absolute `x`,`y`,`w`,`h`, `fill` and `stroke` with tokens replaced, `strokeW`, `radius`, `opacity` (multiplied by its ancestors), `clips` (list of `[x,y,w,h,radius]`, outermost first: the boxes of its clipping ancestors, with the radius they are drawn with; the node only shows inside all of them, and those that cannot cut anything are left out), `clipRect` (`null` or `[x,y,w,h]`, the intersection of those boxes without the round corners), and for text `lines: [{"text","x","y"}]` (absolute; `x` = left edge of the line, `y` = baseline), `fontSize`, `fontWeight`, and `font` when it is not Arial; for icons `icon`. When set, `gradient` is `{"angle","stops":[["#rrggbb",0..1],...]}` and `shadow` is `[[x,y,blur,spread,"#rrggbbaa"],...]`, with tokens replaced. `image` comes with `fit`, also only when set.
Strokes are drawn inside the node's box, like a CSS border, so a clipping parent never cuts them.

## 4. Server

Node 22 ESM, plain JavaScript with JSDoc types. Starts with `npm start`, port 4317 (`PORT`), binds only 127.0.0.1.
Serves `web/`. Saves main to `data/document.json` (atomic write, debounced, flushed on exit).

Security: check `Host` (127.0.0.1/localhost + port) on everything and `Origin` on WebSocket and POST. A random token per start is required:
the browser gets it in a `SameSite=Strict; HttpOnly` cookie with the page; agents get it in the `BLOODFG_TOKEN` environment variable and send `Authorization: Bearer`.

HTTP:
- `POST /api/engine`: an engine command, returns its response. A Bearer caller has a session token bound to a draft: it may only `apply`, `doc`, `resolve`, `draft_diff` and `export_html` on that draft; the server enforces it.
- `POST /api/selection`, Bearer only: `{"ok":true,"ids":[...]}`, what the person had selected when they sent the current request.
- `POST /api/render` `{"id"?}`, Bearer only: pictures of the session's draft, `{"ok":true,"images":[{"x","y","w","h","scale","png"}]}` (`png` in base64, page coordinates, at most 3 pictures of 1400x1500 and 3.5 MB together). Errors: `unknown_node`, `no_picture` (no Chrome or Edge, nothing to see, or it failed). An installed Chrome or Edge without a window, with a temporary profile, runs the editor's `web/js/render.js`; content enters as data painted on a canvas and the page has no network. `BLOODFG_BROWSER` chooses another browser.
- Images. `POST /api/images` from the editor page (cookie and Origin; the body is the file, `x-name` its name URI-encoded): `{"ok":true,"id","name","ext","w","h","bytes"}`, or `bad_value` (not PNG, JPEG or WebP by its bytes) or `limit` (10 MB, 10000 px per side, 40 megapixels; 500 images or 500 MB in all). Files are kept in `data/assets/<id>.<ext>`, the id being a hash of the content; nothing deletes them. The page writes every picture again as WebP of at most 2400 px before sending it, which also drops the metadata of photos. The same URL with a Bearer token returns what the AI may use: `{"ok":true,"images":[{"id","name","w","h"}],"picture"}` (the newest 24, `picture` = PNG sheet in base64, or `""`). An agent's `apply` with an unknown `image` is `bad_value`.
- `GET /assets/<id>`: the image, only with the cookie of the page.
- `export_html` names the fonts and writes each image as `var(--img-<id>,none)`. The editor adds the bundled fonts and the images to the page as `data:` URLs (`web/js/fonts.js`, `embed`); an AI gets the page without them.

WebSocket `/ws`, JSON messages.

Web to server:
- `{"t":"cmd","rid":n,"req":{engine command}}`
- `{"t":"agents","rid":n}`
- `{"t":"agent_run","rid":n,"provider":"claude","model":""?,"prompt":"...","selection":["id"],"draft":"id"?,"task":"components"?}` (`draft` continues that draft and conversation; with `task` the request carries the repeated pieces of the selection, or of the whole document, instead of its nodes)
- `{"t":"agent_warm","rid":n,"provider","model"?,"draft"?}`: the person is about to ask. Starts the CLI if it can stay open; sends nothing to the model, answers `{"ok":true}` at once and never fails
- `{"t":"agent_stop","rid":n,"run":"id"}`

Server to web:
- `{"t":"res","rid":n,"res":{...}}` (`res` always has the engine's `ok`/`error` shape)
- `{"t":"changed","target":"main"|draftId,"rev":n}` after any change, to every client (the web then asks for `resolve` and `doc`)
- `{"t":"drafts","drafts":[...]}` when the list changes
- `{"t":"agent","run":"id","draft":"id","ev":{...}}` with `ev` one of `{"k":"start","provider"}`, `{"k":"text","text"}`, `{"k":"tool","name","summary"}`, `{"k":"done"}`, `{"k":"error","message"}`, or `{"k":"progress","phase"}` while the model works: `phase` is `"thinking"`, `"writing"` (a text) or `"tool"`, which adds `name` (the tool whose call is being written), `count` (nodes or tokens written so far) and `last` (name of the last one). A CLI that does not stream sends no progress

While a `create_nodes`, `create_instances` or `set_tokens` call is being written, `doc`, `resolve` and `draft_diff` of that draft over the WebSocket already include its finished nodes, and `changed` is sent as they grow, with a fractional `rev` between the draft's own ones. The draft itself, and what the AI reads, change only when the call arrives; what never arrives disappears. Nodes without an `id` are called `live_*` until then.

Response to `agents`: `{"ok":true,"providers":[{"id","name","installed","version","loginHint","models":[...]}]}`.
Response to `agent_run`: `{"ok":true,"run","draft"}`.

## 5. AI through the user's subscription

The server launches the official CLI, already signed in by the user. It never reads, copies or asks for credentials or tokens.
For each run it removes API key variables from the child's environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`...) so that the subscription is used.

Each run: new draft, session token, empty temporary folder as cwd, only the bloodfg MCP server, no file or shell tools wherever the CLI allows it.
A CLI whose adapter has `say` stays open between the requests of a draft (5 minutes idle, 3 waiting at most) and is started ahead with `agent_warm`; its process and session token end together. Stopping, an error, another model or closing the draft end the process; the next request resumes the conversation.
The request carries the selected nodes, or the ones it names, plus the top-level frames and the tokens (`server/src/context.mjs`). `get_document` without `id` returns an outline above 150 nodes.
Any other MCP client can connect too: `npm run mcp-config` prints the configuration and creates a draft for it.

MCP tools: `get_document`, `get_selection`, `create_nodes`, `update_nodes`, `move_node`, `delete_nodes`, `duplicate_node`, `set_tokens`, `inspect_layout` (compact resolved tree plus warnings: overflow, overlaps, empty or cut text, text at an edge, padding eaten, low contrast), `export_html`, `view_design` (PNG of a frame or the page), `list_images` (the person's images, with thumbnails), `create_instances`, `make_components` (existing pieces become components and instances, through `convert`; compares the resolved layout before and after and reports what was refused), `edit_components` (swap, reset, detach, variants, properties).
In what the AI reads, a layer of an instance whose source is in the same list only shows its overrides.
