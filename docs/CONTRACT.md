# bloodfg: contract between the parts

Experimental design editor where a person and any AI edit the same document through the same operations.

```
web/ (browser editor) --WebSocket--> server/ (Node, 127.0.0.1) --calls--> engine/ (Blood -> engine.wasm)
AI CLI (claude, codex, gemini...) --MCP stdio--> server/src/mcp-stdio.mjs --HTTP--> server/
```

The engine in the server is the only authority on document state, with one instance for each open project. The web and the AIs only send commands.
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
| `image` | string | `""`. Only for frame, rect and ellipse: the id of a picture of the project (32 hex characters, see Images in section 4), painted over `fill` and under `gradient`. The engine does not check that it exists |
| `fit` | `"cover" \| "contain"` | `cover`: how `image` fills the box, centered, as in CSS `background-size` |
| `motion` | string | `""`. What the node does when the design is played, see Motion |
| `component` | `"" \| "main" \| "set"` | `""`. Only for frames. `main`: a component. `set`: the group that holds the variants of one, see Components |
| `variant` | string | `""`. Only on a `main` inside a `set`: its combination, `"Estado=activo, Tamaño=grande"` |
| `source` | string | `""`. In an instance: the id of the node of the component that this one follows |
| `overrides` | string | `""`. In an instance: the names of the fields that it changed, separated by spaces |

Tokens: map of name to color, for example `primary` -> `#4f46e5`; used as `"$primary"`. An unknown token is `bad_value`.
Text is measured with Arial/Helvetica advance widths (bold table from weight 600), so the web must draw `Arial, Helvetica, sans-serif`. A bundled font is measured with its own widths and its own ascent and descent; characters it lacks are measured and drawn in Arial. Neither kerning nor ligatures are used.
Limits: 5000 nodes, 64 levels, 6000 ops per call, 10000 characters per text.

### Motion

Up to 8 rules separated by commas: `<when> <what> [<node> | [<variant>]] [<how>] [one] [<n>px] [<a>-<b>%] [<n>ms] [<easing>] [+<n>ms]`, for example `"click go prices left 400ms, hover state [Estado=activo] 150ms out, view up 600ms +80ms"`. The engine checks the grammar (`engine/motion.blood`) and stores it tidied; it does not check that the node or the variant exist. `web/js/motion.js` reads it for the editor and the server.

| When | What |
|---|---|
| `click` | `go <node>` (its screen, and the place of the node in it), `open <frame>` (on top), `close`, `back`, `show <node>` (hides the siblings that other rules show), `state [variant]` (again to go back; `one`: only one of its siblings at a time), `next <row>`, `prev <row>` (carousel), `visit <https://…>` (another tab, without access to this one) |
| `hover`, `press` | `state [variant]`, `lift`, `grow`, `shrink`, `dim` |
| `load`, `view` | `fade`, `up`, `down`, `left`, `right`, `zoom`, `count` (a text counts up to its first number) |
| `loop` | `left`, `right` (endless band of its children), `float`, `pulse`, `spin`, `sway` (rocks from its base), `drift` (sideways, slowly) |
| `mouse` | `follow`, `away` |
| `scroll` | `pin` (stays in the window until its parent ends), `up`, `down`, `left`, `right` (`<n>px`, 80 by default), `grow`, `shrink`, `appear`, `fade`, `words` (a text lights up word by word) |

The rules of `scroll` go with the position of the page, so they have no time but a part of the way, `<a>-<b>%`. Inside something pinned, the way is that of its parent going by; outside, from the moment the layer enters the window until it leaves. `scroll grow 160%` ends at that size and `scroll shrink 160%` starts from it (125% if it does not say). `mouse follow | away [<n>px]` moves the layer up to that far (16) towards the mouse or against it, and does nothing without one. A pinned layer as wide as its parent and at least 560 high takes the height of the window. With reduced motion nothing moves, but `appear`, `fade` and `words` still happen, because they carry content.

`how` (for `go`, `open`, `show`): `none`, `fade`, `left`, `right`, `up`, `down`, `zoom`. Easings: `linear`, `ease`, `in`, `out`, `in-out`, `spring`. An instance follows the field like any other; with one of its own it still has the `state` rules of its component for the moments it says nothing about. A rule that names a layer of a component means, in an instance, the layer that follows it.

### Components

An instance is made of ordinary nodes with ids of their own, so layout, drawing, export, selection and every reading command need to know nothing about it. Each of its nodes has the `source` it follows; the outermost one follows the `main`. After every op the engine copies to the followers all the fields that are not in their `overrides`, and adds, moves or removes layers to match.

- The outermost node never follows `x` and `y`. `w` with `sizeW`, and `h` with `sizeH`, are overridden together. Setting a field to the value of the component makes it follow again.
- What an instance is made of is decided by its component: creating, moving, deleting or duplicating its inner layers is `locked`. A layer is hidden with `visible: false`.
- Components may hold instances of others, never of themselves (`cycle`). A copy of a component, or of a frame that holds it, is an instance of it.
- Deleting a component with instances outside of what is deleted is `in_use`; `"detach": true` turns them into ordinary nodes first, which look the same.
- Variants are mains side by side in a `set`, all with the same property names and each with a different combination. Properties and values are those that the variants have. The set and its variants share one name. A set holds nothing else, and its last variant takes it away.
- Choosing another variant or component keeps the ids and the changed content (`fill`, `visible`, `text`, `icon`, `image`, `fit`, `motion`) of each layer that has a counterpart: **same type and same name** in both components; repeated names are paired in drawing order. Layers left without a pair are paired in that order too when both components have the same number of them of that type. The rest of the changes are dropped. The outermost node keeps its name, visibility, motion and changed size.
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
| `{"cmd":"draft_new","id","label","file"?}` | `id`. Copy of main, or of `file` (what `save` returned when the draft was first made) |
| `{"cmd":"draft_list"}` | `drafts: [{id,label,baseRev,ops}]` (`ops` = count) |
| `{"cmd":"draft_diff","id"}` | `added`, `removed`, `changed` (arrays of node ids, against current main). Inner layers of an instance whose only change is the link are left out |
| `{"cmd":"draft_accept","id"}` | `rev`. Replays the draft's ops on main as one undo step; `conflict` changes nothing and keeps the draft |
| `{"cmd":"draft_discard","id"}` | nothing more |
| `{"cmd":"save"}` | `file`: `{"version":1,"nodes":[...],"tokens":{...}}` (main only) |
| `{"cmd":"load","file":{...}}` | `rev`. Replaces main, clears drafts and history. Validates everything |
| `{"cmd":"export_html","target","id"}` | `html`: that frame as standalone semantic HTML + CSS (flex for auto-layout), all text escaped, without motion; `ids`: the node of each class of the page, `n0` first |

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
Serves `web/`: `/` is the start screen (`home.html`), `/p/<project>` the editor (`index.html`). A project that does not exist goes to `/?falta`.

### Projects

A project has its own document, tokens, images, undo history, drafts and AI conversations. On disk, `data/projects/<id>/`:

| File | What |
|---|---|
| `document.json` | main: what `save` returns (atomic write, debounced, flushed on exit) |
| `assets/` | its images |
| `history.json` | `{"version":1,"past":[{"draft","at","accepted","agents","items"}]}`: what was asked and answered in the last 100 drafts that were accepted or discarded, without the steps (`server/src/history.mjs`). An AI that begins a new draft is told the last three that were accepted |
| `drafts/` | each open draft: `<key>.json` `{"version":1,"id","label","at","base"}`, with the document it started from, and `<key>.jsonl`, to which every `{"ops"}`, `{"talk"}` and `{"agent"}` is added (`server/src/drafts.mjs`) |
| `project.json` | `{"version":1,"name","created","trashed"?,"from"?}`, or `{"erasing":true}`. `trashed` = when it went to the trash. `from` = hash of the old single document it was made of |
| `design.json` | rules and skills of the project: `{"version":1,"guides":[{"id","kind":"rule"|"skill","name","when","text","on"}]}` (`server/src/guides.mjs`). `data/design.json` has the ones of every project. Copied when a project is duplicated |
| `thumb-<key>.webp` | thumbnail; `key` changes with every save of the document |

- Ids are made by the server (`p` and 12 hex characters) and are the only thing that becomes a path (`server/src/projects.mjs`). Names are free text of up to 80 characters and may repeat.
- A new project is written in `.new-<id>` and renamed when it is whole. Leftovers are removed at the next start.
- Deleting is a mark, `trashed`. Only a project with that mark can be erased; an erase that is interrupted goes on at the next start.
- A document that cannot be read is left alone: that project answers `project_damaged` and the others work.
- `server/src/workspace.mjs` opens a project when it is needed and closes it after 30 minutes without pages, runs, unsaved changes or agent sessions. Undo history lives in memory and ends then, or when the server stops. Drafts and what was said in them open again with the project: the same ops on the same base give the same draft. The files of an accepted draft are deleted once main is saved. A run that was going on ends as an error. A draft that cannot be opened stays on disk and is not shown.
- First start with data of the version without projects (`server/src/migrate.mjs`): `data/document.json` and `data/assets` are copied to a project, and then renamed to `document.backup.json` and `assets.backup`. While `document.json` is there, the work is not finished and the next start goes on.

Sending screens (top-level nodes) to another project is in one file, `server/src/transfer.mjs`. It copies every field without knowing them: `$token` and image ids are recognized in any string at any depth, except in the fields that hold free text or names (`FREE`), and `REFS` lists the fields with the id of another node. The components that the screens use and that stay outside are copied beside them, a variant with its whole set; the same component already there (same ids and content) is used instead. When moving, a component that other screens use stays if it is a screen by itself; if it is inside a screen that leaves, its instances in the origin are detached. A token whose name is taken by another color is renamed (`primary-2`), and so is a node id. The destination is saved to disk before anything leaves the origin; leaving is one undo step.

### Access

Security: check `Host` (127.0.0.1/localhost + port) on everything and `Origin` on WebSocket and POST. A random token per start is required:
the browser gets it in a `SameSite=Strict; HttpOnly` cookie with the page; agents get it in the `BLOODFG_TOKEN` environment variable and send `Authorization: Bearer`.

HTTP. The page names the project in the address, `?p=<project>`; a session token belongs to one project, and `p` is ignored.
- `POST /api/engine?p=`: an engine command, returns its response. A Bearer caller has a session token bound to a project and a draft: it may only `apply`, `doc`, `resolve`, `draft_diff` and `export_html` on that draft; the server enforces it.
- `POST /api/projects`, page only: a request about projects, below.
- `POST /api/thumb?p=&k=`, page only: the body is the thumbnail (WebP, 600 KB at most) that the start screen drew of the document `k`; `conflict` if it has changed since. `GET /p/<project>/thumb?k=` returns it.
- `POST /api/mcp-session` `{"project"?}`, page only: a new draft and its token for an AI connected by hand: `{"ok":true,"project":{"id","name"},"draft","token"}`. `project` is an id or a name; without it, the only project there is. If it is not clear which one, `unknown_project` with the list.
- `POST /api/selection`, Bearer only: `{"ok":true,"ids":[...]}`, what the person had selected when they sent the current request.
- `POST /api/share` `{"tasks":[{"name","task","screen"?}|{"agent","task"}],"drawings"?:[ids]}`, Bearer only, for the main agent of a draft while it works (`screen`: a screen, or a section inside one): see Agents of a draft. Returns `{"ok":true,"agents":[{"agent","name"}]}`.
- `POST /api/paint` `{"svg","w","h","name"?,"texture"?,"size"?,"amount"?}` or `{"from","colors"?,"add"?,...}`, Bearer only (`server/src/painting.mjs`, `web/js/svg-paint.js`): the SVG that an AI wrote becomes a WebP of the project, with a texture (`none`, `grain`, `dots`, `brush`, `halftone`). Returns `id`, `look`, a small JPEG, and `colors`, those of the SVG. `from` paints a picture of this project again with other `colors` (`{old: new}`) and an SVG `add`ed on top: the same composition at another hour. Its recipe is kept in `assets/<id>.paint.json`. The SVG is loaded as an `<img>` in the page of `/api/render`, which has no network: it runs no scripts and asks for nothing. Errors: `bad_value`, `no_picture`, `limit`.
- `POST /api/watch` `{"id"}`, Bearer only: the design played in a browser without network and photographed along the scroll, for `play_design`.
- `POST /api/site` `{"url"}`, Bearer only (`server/src/site.mjs`): pictures along the scroll of a site, its fonts, colors and headings. Only a host that the person wrote in the chat of that draft, and only public addresses, also for everything that the page asks for. Its browser has an empty profile that is deleted, and refuses permissions and downloads. Error: `no_site`.
- `POST /api/drawings` `{"drawings":[{"id","name","w","h","what"?}]}`, Bearer only, for an agent while it works: makes room for drawings that several screens show. Returns `made` (ids), `same` (`{"asked","use"}`, the ones that exist already), `sizes` (`{"id","from"}`, new ones that show what `from` shows) and `all`.
- `POST /api/guides` `{"skill"?}`, Bearer only: `{"ok":true,"text"}`, the rules and the list of skills, or what that skill says. An AI can only read them.
- `POST /api/render` `{"id"?}`, Bearer only: pictures of the session's draft, `{"ok":true,"images":[{"x","y","w","h","scale","png"}]}` (`png` in base64, page coordinates, at most 3 pictures of 1400x1500 and 3.5 MB together). Errors: `unknown_node`, `no_picture` (no Chrome or Edge, nothing to see, or it failed). An installed Chrome or Edge without a window, with a temporary profile, runs the editor's `web/js/render.js`; content enters as data painted on a canvas and the page has no network. `BLOODFG_BROWSER` chooses another browser.
- Images. `POST /api/images?p=` from the editor page (cookie and Origin; the body is the file, `x-name` its name URI-encoded): `{"ok":true,"id","name","ext","w","h","bytes"}`, or `bad_value` (not PNG, JPEG or WebP by its bytes) or `limit` (10 MB, 10000 px per side, 40 megapixels; 500 images or 500 MB in all). Files are kept in `assets/<id>.<ext>` of the project, the id being a hash of the content; nothing deletes them. The page writes every picture again as WebP of at most 2400 px before sending it, which also drops the metadata of photos. The same URL with a Bearer token returns what the AI may use: `{"ok":true,"images":[{"id","name","w","h"}],"picture"}` (the newest 24, `picture` = PNG sheet in base64, or `""`). An agent's `apply` with an unknown `image` is `bad_value`.
- `GET /p/<project>/assets/<id>`: the image, only with the cookie of the page.
- `GET /p/<project>/play?screen=<frame>&view=<main or draft>`, only with the cookie: the design as a page that moves, with every screen that can be reached from that one, its fonts and its images inside (`server/src/play.mjs`). Each state is the same screen exported again, in an engine of its own, with those instances swapped to the variant; what differs becomes CSS. `web/js/play-runtime.js` does the rest. Its policy is `sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox` (the last two, for the links of `visit`) with that script as the only one, by hash, and no network: it cannot reach the editor nor its cookie. The export of a frame with motion is this page.
- `export_html` names the fonts and writes each image as `var(--img-<id>,none)`. The editor adds the bundled fonts and the images to the page as `data:` URLs (`web/js/fonts.js`, `embed`); an AI gets the page without them.

WebSocket `/ws?p=<project>`, JSON messages. A connection has one project for as long as it lasts; without `p` it is a start screen, which can only ask for `projects` and `agents`.

Web to server:
- `{"t":"cmd","rid":n,"req":{engine command}}`
- `{"t":"projects","rid":n,"req":{request about projects}}`
- `{"t":"agents","rid":n}`
- `{"t":"talks","rid":n}`: what was said in the drafts of the project, for an editor that comes back: `{"ok":true,"talks":[{"draft","agents":[{"id","name","screen"}],"items":[{"run","agent"?,"at","prompt","parts":[{"id","name"}]?}|{"run","agent"?,"at","ev"}]}],"past":[…]}`, `past` as in `history.json` (`{"t":"past","past":{…}}` is pushed when a draft is closed), without the `progress` events
- `{"t":"agent_run","rid":n,"provider":"claude","model":""?,"prompt":"...","selection":["id"],"attached":true?,"draft":"id"?,"agent":"a1"?,"alone":true?,"task":"components"?}` (`draft` continues that draft, and the conversation with its main agent or with `agent`; `attached`: the person added those nodes to the chat one by one, in that order, so the AI is told their numbers and the chat keeps them; `alone`: it must not share the work; with `task` the request carries the repeated pieces of the selection, or of the whole document, instead of its nodes)
- `{"t":"agent_warm","rid":n,"provider","model"?,"draft"?,"agent"?}`: the person is about to ask. Starts the CLI if it can stay open; sends nothing to the model, answers `{"ok":true}` at once and never fails
- `{"t":"agent_stop","rid":n,"run":"id"}`, or `"draft"` for all its agents

Server to web. All but `project` go only to the editors of that project:
- `{"t":"project","id","project":{...}|null}` to every page, when something that the start screen shows changes (`null` = erased)
- `{"t":"res","rid":n,"res":{...}}` (`res` always has the engine's `ok`/`error` shape)
- `{"t":"changed","target":"main"|draftId,"rev":n}` after any change (the web then asks for `resolve` and `doc`)
- `{"t":"drafts","drafts":[...]}` when the list changes
- `{"t":"team","draft":"id","agents":[{"id","name","screen"}]}` when the main agent of a draft gives work to new ones
- `{"t":"guides","id":"<project>"|""}` when rules or skills change (`""` = the ones of every project)
- `{"t":"agent","run":"id","draft":"id","agent":"a1"?,"ev":{...}}` (without `agent`, the main one) with `ev` one of `{"k":"wait"}` (for its turn), `{"k":"task","text"}` (what the main agent asks it), `{"k":"start","provider"}`, `{"k":"text","text"}`, `{"k":"tool","name","summary"}`, `{"k":"done"}`, `{"k":"error","message"}`, or `{"k":"progress","phase"}` while the model works: `phase` is `"thinking"`, `"writing"` (a text) or `"tool"`, which adds `name` (the tool whose call is being written), `count` (nodes or tokens written so far) and `last` (name of the last one). A CLI that does not stream sends no progress

While a `create_nodes`, `create_instances` or `set_tokens` call is being written, `doc`, `resolve` and `draft_diff` of that draft over the WebSocket already include its finished nodes, and `changed` is sent as they grow, with a fractional `rev` between the draft's own ones. The draft itself, and what the AI reads, change only when the call arrives; what never arrives disappears. Nodes without an `id` are called `live_*` until then.

Response to `agents`: `{"ok":true,"providers":[{"id","name","installed","version","loginHint","models":[...]}]}`.
Response to `agent_run`: `{"ok":true,"run","draft"}`.

Requests about projects. The ones that return a project return `{"ok":true,"project":{"id","name","created","modified","trashed","imported","thumb","fresh","drafts","working","problem"}}` (`imported`: made of the old single document; `thumb`: key of the saved thumbnail, `fresh` if it is of the current document; `working`: AI runs; `problem`: why it could not be opened, or `""`):

| Request | Response, besides `ok` |
|---|---|
| `{"cmd":"list"}` | `projects`, the last changed first, with the trashed ones |
| `{"cmd":"create","name"}`, `{"cmd":"rename","id","name"}`, `{"cmd":"duplicate","id"}` | `project` |
| `{"cmd":"trash","id"}` | `project`. Stops its AIs; its drafts stay with it |
| `{"cmd":"restore","id"}` | `project` |
| `{"cmd":"erase","id"}` | nothing more. Only from the trash; deletes the files |
| `{"cmd":"look","id"}` | `nodes`, `tokens`, `res` (resolved), `key`, `screens: [{"id","name","type","group"}]`; screens that share tokens or images have the same `group`. Does not open the project |
| `{"cmd":"guides","id"?}` | `general` and `project`, lists of rules and skills |
| `{"cmd":"guide_put","id"?,"guide":{"id"?,"kind","name","when"?,"text","on"?}}` | `guide`. New, or with its `id` changed in the fields that come. Of the project `id`, or without it of all. Codes: `bad_value`, `limit`, `duplicate_name`, `unknown_guide`, `guides_damaged` |
| `{"cmd":"guide_drop","id"?,"guide":"id"}` | nothing more |
| `{"cmd":"transfer","from","nodes":[ids],"to"?,"name"?,"move"?}` | `project` (the destination: `to`, or a new one called `name`), `nodes` (ids there), `renamed` (tokens), `layers`, `components` (that came along), `kept` (screens that stayed because they are components in use), `detached` (instances of the origin), `moved` (false if they stayed in the origin) |

Codes of the server: `unknown_project`, `project_trashed`, `project_damaged`, `not_saved` (the destination could not be written; nothing was moved), `forbidden`, `unauthorized`, `not_found`, `internal`, `engine_crash`, and the ones of the engine.

## 5. AI through the user's subscription

The server launches the official CLI, already signed in by the user. It never reads, copies or asks for credentials or tokens.
For each run it removes API key variables from the child's environment (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`...) so that the subscription is used.

Runs, conversations and the CLI that is started ahead belong to one project; they go on when the person leaves it. At most 5 work at the same time, for all of them together; the others wait, up to 24 in all, and what a person asks goes before what an agent asks.
Each run: new draft, session token, empty temporary folder as cwd, only the bloodfg MCP server, no file or shell tools wherever the CLI allows it.
A CLI whose adapter has `say` stays open between the requests of a draft (5 minutes idle, 3 waiting at most) and is started ahead with `agent_warm`; its process and session token end together. Stopping, an error, another model or closing the draft end the process; the next request resumes the conversation.
The request carries the selected nodes, or the ones it names, plus the top-level frames and the tokens (`server/src/context.mjs`). `get_document` without `id` returns an outline above 150 nodes.

### Agents of a draft

A draft has a main agent (`""`) and up to 12 more (`a1`, `a2`...), each with its own CLI, conversation and session token, all in the same draft. When a request needs several screens, the main one lays the base (tokens, components, empty screens) and calls `share_work`; `AgentManager.share` checks the tasks, all or nothing, and starts one agent for each. It decides by `SHARE_GUIDE`, which only it gets. Every request tells an agent who it is, its screen, who the others are and what the person asked in full (`describeTeam`). To avoid clashes their ids start with `a1-`, `a2-`...; that and staying in their own screen are asked, not enforced. The draft is accepted or discarded as a whole. The live preview keeps apart what each one is writing.

A picture that several screens show is drawn once (`server/src/drawings.mjs`). The main agent reserves it with `reserve_drawings`: an empty component in the top-level frame `drawings` ("Dibujos"), over the screens. `share` gives the ones that are still empty to one more agent, first in the queue, whose screen is that frame. The others place instances meanwhile, which fill as it draws. An agent that needs a picture nobody foresaw reserves it too: the same name in the same size gives back the one that exists, whoever asked first; the same name in another size is a new one, to fill with `scale_drawing`. The name decides, and that the agents ask is guidance, not enforced.

### Rules and skills

A rule goes with every request; a skill goes by its name and when to use it, and the AI reads it with `read_skill`. Those of the project win over the general ones, and a skill of the project hides the general one with its name. They are sent once per conversation, and again when they change. An AI connected by hand gets them in the MCP `instructions`.

Any other MCP client can connect too: `npm run mcp-config -- "<project name or id>"` prints the configuration and creates a draft for it.

MCP tools: `get_document`, `get_selection`, `create_nodes`, `update_nodes`, `move_node`, `delete_nodes`, `duplicate_node`, `set_tokens`, `inspect_layout` (compact resolved tree plus warnings: overflow, overlaps, empty or cut text, text at an edge, padding eaten, low contrast), `export_html`, `view_design` (PNG of a frame or the page), `list_images` (the images of the project, with thumbnails), `paint_image` (an SVG with a texture becomes one of them), `play_design` (a screen with its motion, photographed along the scroll), `look_at_site` (only the agents that bloodfg started), `read_skill`, `share_work` (only the main agent of a draft that bloodfg started), `reserve_drawings` and `scale_drawing` (only the agents that bloodfg started), `create_instances`, `make_components` (existing pieces become components and instances, through `convert`; compares the resolved layout before and after and reports what was refused), `edit_components` (swap, reset, detach, variants, properties).
In what the AI reads, a layer of an instance whose source is in the same list only shows its overrides.

## 6. Desktop app

`desktop/main.mjs` (Electron) runs the same server inside its main process and shows the same pages. The pages have no Node, no preload and cannot leave the server's address; other links open in the system's browser.

- Port 4327, or a free one if it is taken; `npm start` keeps 4317. Data in `<userData>/data`. The two never share a data folder: "Traer proyectos de otra carpeta" copies (`Projects.bring`).
- The server's own scripts (MCP server, guard) run with the app as Node: `NODE` in `server/src/proc.mjs` sets `ELECTRON_RUN_AS_NODE`.
- `view_design` draws in a hidden window (`desktop/link.mjs`) through the same `Link` as an installed Chrome.
- `desktop/path.mjs` completes PATH with that of the person's shell, so that the AI programs are found.
- `bloodfg --self-check=<file>` tries the packaged app with temporary data: editor, tools, picture and which AIs there are. The exit code is 0 when all of it works.
