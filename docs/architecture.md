# Architecture

Electron 45, plain ESM JavaScript, no bundler, no framework. Only runtime dependency: `@anthropic-ai/sdk`.
All network, keys and files live in the main process. The renderer is sandboxed and only sees `window.bg`.
A generation has two steps: a **director** (any chat model, optional) turns the user's words into a detailed
photographic brief, then a **painter** (image model, required) makes the picture. Claude cannot generate images,
and a ChatGPT-plan sign-in is text only, so those two are director-only.

## Where things are

| Path | What it does |
|---|---|
| `src/main.js`, `src/preload.cjs` | Main process, and the bridge to the window |
| `src/generate.js`, `src/director.js` | From your words to a brief to a finished picture |
| `src/store.js` | Settings, encrypted keys and past backgrounds |
| `src/update.js` | Finds, downloads and installs a new release |
| `src/providers/` | One adapter for each AI service |
| `src/local/` | The free engine that runs on your own computer |
| `src/desktop/` | Fits the picture to the screen and sets it as the background |
| `src/ui/` | The window. `motion.js` plays the looping day shown while a picture is being made, and `scenes/` holds its places |
| `build/`, `electron-builder.yml` | Icons and packaging |

## Provider registry: `src/providers/index.js`
```js
export const providers = [ProviderDef]
/* ProviderDef = {
  id, name, tagline,              // tagline: one plain sentence for the connect screen
  auth: 'key' | 'oauth' | 'endpoint' | 'local',
  keyUrl, keyHint,                // page where the user makes a key; placeholder such as "sk-..."
  can: { direct: bool, paint: bool },
  verify(creds, {signal}) -> { directModels:[{id,name}], paintModels:[{id,name}] },   // best first; throws ProviderError
  direct?(creds, { model, system, user, signal }) -> string,
  redraws?: bool,                 // its painter needs a full description for an edit, not an instruction
  paint?(creds, { model, prompt, source?, width, height, signal, onStatus }) -> { data: Buffer, mime: 'image/png'|'image/jpeg' }
} 
creds = { key?, baseUrl?, tokens? }   // plain values, already decrypted
source = { data: Buffer, mime } is the picture to change, for an edit. Throw 'unsupported' if the model cannot take one.
width/height = the screen's real pixels. The adapter picks the largest supported size at the nearest aspect
ratio (the app crops and resizes to the exact pixels afterwards). Never return webp. */
export class ProviderError extends Error { code: 'auth'|'quota'|'blocked'|'network'|'unsupported'|'aborted'|'failed' }
// message is shown to the user as is: plain words, says what to do next, never contains the key.
```
ids: `openai`, `chatgpt` (oauth, director only), `claude` (director only), `gemini`, `openrouter`, `xai`, `bfl`, `fal`,
`custom` (OpenAI-compatible endpoint, key optional), `local` (def exported by `src/local/index.js`).
`chatgpt` also has `signIn({ openExternal, signal }) -> { tokens, account:{ email? } }` and, when it refreshes a token,
calls `creds.onTokens(tokens)`.

## Local engine: `src/local/index.js`
```js
export const localProvider /* ProviderDef, id 'local', auth 'local', paint only */
export function configure({ dir })                       // where binaries and weights are kept
export async function status() -> { supported, reason?, installed, bytesNeeded, bytesHave, model }
export async function install({ onProgress({ file, done, total }), signal })   // resumable, sha256 checked
export async function remove()
export function stop()                                    // kill any running engine
```

## Desktop
```js
// src/desktop/wallpaper.js
export async function setWallpaper(absPath, { platform, env, run }?) -> void   // throws Error with a plain message
// src/desktop/image.js  (uses electron nativeImage; no native modules)
export function fitToScreen(buffer, width, height) -> { data: Buffer /*PNG*/, width, height }  // cover-crop, high quality resize
export function forEditing(buffer) -> { data: Buffer /*JPEG, up to 4 megapixels*/, mime }
export function thumbnail(buffer, width) -> Buffer /*JPEG*/
```

## `window.bg` (preload; every call returns a promise; rejects with Error(message) that is ready to show)
```js
state() -> State
connect({ provider, key?, baseUrl? }) -> State        // verifies first. For oauth it opens the browser and resolves when done
cancelConnect() -> void
disconnect(provider) -> State
choose({ director?: {provider, model}|null, painter?: {provider, model} }) -> State
installLocal() -> State ; cancelInstall() ; removeLocal() -> State
generate({ prompt, look: 'photo'|'render', screenId }) -> Item     // one at a time
edit({ id, change }) -> Item           // a new item made from an old one. Shares the one-at-a-time rule and cancel()
cancel() -> void
setWallpaper(itemId) -> void ; saveAs(itemId) -> path|null ; reveal(itemId) ; remove(itemId) -> State
openKeyPage(providerId) -> void
downloadUpdate() -> void ; installUpdate() -> void    // the second one quits the app and starts the new version
openRelease() -> void                  // the release's page in the browser
on(event, fn) -> unsubscribe
// events: 'progress' { stage: 'directing'|'painting'|'finishing', message, brief? }, 'install' { file, done, total }, 'update' Update
State = {
  providers: [{ id, name, tagline, auth, keyHint, can, connected, account?, directModels, paintModels }],
  local: { supported, reason?, installed, bytesNeeded, bytesHave, model },
  director: {provider, model}|null, painter: {provider, model}|null,
  screens: [{ id, label, width, height, primary }],
  update: Update | null,               // { version, manual, phase: 'available'|'downloading'|'ready'|'installing', percent }
  items: [Item], keysProtected: bool   // false when the OS has no keychain
}
Item = { id, prompt, change?, parent?, brief,   // change and parent (an item id) are set on edits. brief always describes the whole picture
          look, width, height, createdAt, painter, director, url, thumbUrl }  // url: bgfile://... usable in <img>
```
