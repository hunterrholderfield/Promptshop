import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, safeStorage, screen, session, shell } from 'electron'
import { existsSync } from 'node:fs'
import { copyFile, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { providers, ProviderError } from './providers/index.js'
import * as local from './local/index.js'
import * as image from './desktop/image.js'
import { setWallpaper } from './desktop/wallpaper.js'
import { openStore } from './store.js'
import { edit, generate } from './generate.js'
import { createUpdater } from './update.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const page = pathToFileURL(path.join(here, 'ui', 'index.html')).href
const byId = Object.fromEntries(providers.map((p) => [p.id, p]))

protocol.registerSchemesAsPrivileged([{ scheme: 'bgfile', privileges: { standard: true, secure: true } }])
app.commandLine.appendSwitch('disable-component-update') // no background calls to Google
// Tests use a folder of their own. The app was called Background Generator until 0.2.0, and people who had it keep
// that folder: it holds their pictures, the key that unlocks their saved keys, and the 7 GB on-device model.
const formerData = path.join(app.getPath('appData'), 'Background Generator')
if (process.env.PROMPTSHOP_DATA) app.setPath('userData', path.resolve(process.env.PROMPTSHOP_DATA))
else if (existsSync(path.join(formerData, 'settings.json')) || existsSync(path.join(formerData, 'engine'))) app.setPath('userData', formerData)

let window, store, updater
const CHECK_EVERY = 6 * 60 * 60 * 1000
const jobs = { connect: null, install: null, generate: null, update: null }
const say = (message) => new ProviderError('failed', message)
const send = (event, data) => { if (window && !window.isDestroyed()) window.webContents.send(event, data) }

/** Runs one cancellable job of a kind at a time. */
async function job(kind, busy, work) {
  if (jobs[kind]) throw say(busy)
  const control = jobs[kind] = new AbortController()
  try { return await work(control.signal) } finally { jobs[kind] = null }
}

// ---------- state

const connected = async (id) => (id === 'local' ? (await local.status()).installed : Boolean(store.settings.connections[id]))
const localModels = async () => (await local.localProvider.verify({}).catch(() => ({ paintModels: [] }))).paintModels
const modelsOf = async (id, role) => (id === 'local'
  ? (role === 'painter' ? localModels() : [])
  : store.settings.connections[id]?.[role === 'painter' ? 'paintModels' : 'directModels'] ?? [])

/** Drops choices that no longer exist and fills empty ones from what is connected. */
async function settle(preferred) {
  const s = store.settings
  for (const role of ['painter', 'director']) {
    const now = s[role]
    if (now && now !== 'none' && !(await modelsOf(now.provider, role)).some((m) => m.id === now.model)) s[role] = null
    if (s[role]) continue // 'none' is the person's own choice to go without a director
    for (const id of [preferred, ...providers.map((p) => p.id)]) {
      const first = id && (await modelsOf(id, role))[0]
      if (first) { s[role] = { provider: id, model: first.id }; break }
    }
  }
  store.save()
}

function screens() {
  const primary = screen.getPrimaryDisplay().id
  return screen.getAllDisplays().map((d, i) => {
    // Physical pixels. Rounding hides the small errors that fractional scaling brings.
    const real = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : null
    const width = real?.width ?? Math.round(d.bounds.width * d.scaleFactor)
    const height = real?.height ?? Math.round(d.bounds.height * d.scaleFactor)
    return { id: String(d.id), label: d.label || `Screen ${i + 1}`, width, height, primary: d.id === primary }
  })
}

const forWindow = (item) => ({ ...item, url: `bgfile://library/${item.id}.png`, thumbUrl: `bgfile://library/${item.id}.jpg` })

async function state() {
  const s = store.settings
  const list = await Promise.all(providers.map(async (p) => ({
    id: p.id, name: p.name, tagline: p.tagline, auth: p.auth, keyHint: p.keyHint, can: p.can, redraws: Boolean(p.redraws),
    connected: await connected(p.id), account: s.connections[p.id]?.account,
    directModels: await modelsOf(p.id, 'director'), paintModels: await modelsOf(p.id, 'painter'),
  })))
  return {
    providers: list, local: await local.status(),
    director: s.director === 'none' ? null : s.director, painter: s.painter,
    screens: screens(), items: store.items().map(forWindow), keysProtected: store.keysProtected,
    update: updater?.view() ?? null,
  }
}

function credsFor(id) {
  if (id === 'local') return {}
  const creds = store.creds(id)
  if (!creds) throw say(`The saved key for ${byId[id].name} can no longer be read. Disconnect it and connect it again.`)
  if (creds.tokens) creds.onTokens = (tokens) => { if (store.settings.connections[id]) store.setCreds(id, { ...creds, onTokens: undefined, tokens }) }
  return creds
}

function role(choice) {
  if (!choice || choice === 'none') return null
  return { def: byId[choice.provider], model: choice.model, creds: credsFor(choice.provider) }
}

// ---------- what the window can ask for

const need = (id) => store.item(String(id)) ?? (() => { throw say('That background is no longer in your history.') })()

const actions = {
  state,

  connect: ({ provider, key, baseUrl }) => job('connect', 'Another connection is still being checked.', async (signal) => {
    const def = byId[provider]
    if (!def || def.auth === 'local') throw say('That service is not available.')
    let creds, account
    if (def.auth === 'oauth') {
      const done = await def.signIn({ openExternal: (url) => shell.openExternal(url), signal, previous: store.settings.chatgptClient ?? undefined })
      creds = { tokens: done.tokens }
      account = done.account
      store.settings.chatgptClient = { client_id: done.tokens.client_id, host_id: done.tokens.host_id }
      creds.onTokens = (tokens) => { creds.tokens = tokens }
    } else {
      creds = { key: key?.trim() || undefined, baseUrl: baseUrl?.trim() || undefined }
      if (def.auth === 'key' && !creds.key) throw say('Paste your key first.')
    }
    const { directModels, paintModels } = await def.verify(creds, { signal })
    if (signal.aborted) throw new ProviderError('aborted', 'Stopped.')
    if (!directModels.length && !paintModels.length) throw say(`${def.name} is reachable, but this account has no models that the app can use.`)
    const { onTokens, ...plain } = creds
    store.setCreds(provider, plain, { account, directModels, paintModels })
    await settle(provider)
    return state()
  }),
  cancelConnect: () => jobs.connect?.abort(),

  async disconnect(id) {
    const def = byId[id]
    if (def?.signOut) { const creds = store.creds(id); if (creds) await Promise.race([def.signOut(creds), new Promise((r) => setTimeout(r, 4000))]) }
    store.forget(id)
    await settle()
    return state()
  },

  async choose(choice) {
    for (const r of ['director', 'painter']) {
      const c = choice[r]
      if (c === undefined) continue
      if (c && !(await modelsOf(c.provider, r)).some((m) => m.id === c.model)) throw say('That model is not available any more.')
      store.settings[r] = c ? { provider: c.provider, model: c.model } : r === 'director' ? 'none' : null
    }
    store.save()
    return state()
  },

  installLocal: () => job('install', 'The picture maker is already being downloaded.', async (signal) => {
    await local.install({ signal, onProgress: (p) => send('install', p) })
    await settle('local')
    return state()
  }),
  cancelInstall: () => jobs.install?.abort(),
  async removeLocal() { await local.remove(); await settle(); return state() },

  generate: ({ prompt, look, screenId }) => job('generate', 'A background is already being made.', async (signal) => {
    if (!prompt?.trim()) throw say('Describe a place first.')
    const painter = role(store.settings.painter)
    if (!painter) throw say('Connect a model that makes pictures first.')
    const director = role(store.settings.director)
    const all = screens()
    const { width, height } = all.find((s) => s.id === screenId) ?? all.find((s) => s.primary) ?? all[0]
    look = look === 'render' ? 'render' : 'photo'
    const made = await generate({ prompt: prompt.trim().slice(0, 4000), look, width, height, director, painter, image, signal, onProgress: (p) => send('progress', p) })
    return forWindow(store.addItem({
      prompt: prompt.trim(), brief: made.brief, look, width, height,
      painter: store.settings.painter, director: director && store.settings.director,
    }, made.data, made.thumb))
  }),
  /** Changes a finished picture. The original stays, and the new one remembers it as its parent. */
  edit: ({ id, change }) => job('generate', 'A background is already being made.', async (signal) => {
    const item = need(id)
    change = change?.trim().slice(0, 2000)
    if (!change) throw say('Say what should change first.')
    const painter = role(store.settings.painter)
    if (!painter) throw say('Connect a model that makes pictures first.')
    const director = painter.def.redraws ? role(store.settings.director) : null
    const picture = await readFile(store.file(item.id)).catch(() => { throw say('This picture could not be opened. The file may have been moved or deleted.') })
    const made = await edit({ item, picture, change, director, painter, image, signal, onProgress: (p) => send('progress', p) })
    return forWindow(store.addItem({
      prompt: item.prompt, change, parent: item.id, brief: made.brief, look: item.look, width: item.width, height: item.height,
      painter: store.settings.painter, director: director && store.settings.director,
    }, made.data, made.thumb))
  }),
  cancel: () => jobs.generate?.abort(),

  setWallpaper: (id) => setWallpaper(store.file(need(id).id)),
  async saveAs(id) {
    const item = need(id)
    const name = (item.change ? `${item.change} ${item.prompt}` : item.prompt).replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Background'
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath: path.join(app.getPath('pictures'), `${name}.png`), filters: [{ name: 'PNG picture', extensions: ['png'] }],
    })
    if (canceled || !filePath) return null
    await copyFile(store.file(item.id), filePath)
    return filePath
  },
  reveal: (id) => shell.showItemInFolder(store.file(need(id).id)),
  async remove(id) { store.removeItem(String(id)); return state() },
  async openKeyPage(id) { const url = byId[id]?.keyUrl; if (url) await shell.openExternal(url) },

  downloadUpdate: () => job('update', 'The update is already being downloaded.', (signal) => updater.download(signal)),
  installUpdate: () => job('update', 'The update is already being installed.', async () => {
    if (jobs.connect || jobs.install || jobs.generate) throw say('Something is still running. Update when it is done.')
    await updater.install()
    app.quit()
  }),
  async openRelease() { const url = updater?.page(); if (url) await shell.openExternal(url) },
}

ipcMain.handle('bg', async (event, name, arg) => {
  if (event.senderFrame?.url.split(/[?#]/)[0] !== page || !Object.hasOwn(actions, name)) return { error: 'Not allowed.' }
  try { return { value: (await actions[name](arg)) ?? null } } catch (e) {
    console.error(`${name}: ${e?.message}`)
    return { error: e?.message || 'Something went wrong. Try again.' }
  }
})

// ---------- window

function open() {
  window = new BrowserWindow({
    width: 1200, height: 800, minWidth: 860, minHeight: 600, show: false, title: 'Promptshop',
    icon: process.platform === 'linux' ? path.join(here, 'ui', 'icon.png') : undefined,
    webPreferences: { preload: path.join(here, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (e) => e.preventDefault())
  window.on('closed', () => { window = null })
  window.loadURL(page)
}

function start() {
  const backend = process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : 'system'
  store = openStore(app.getPath('userData'), {
    available: safeStorage.isEncryptionAvailable() && !['basic_text', 'unknown'].includes(backend),
    encrypt: (t) => safeStorage.encryptString(t), decrypt: (b) => safeStorage.decryptString(b),
  })
  local.configure({ dir: process.env.PROMPTSHOP_ENGINE || path.join(app.getPath('userData'), 'engine'), fetch: (...a) => net.fetch(...a) })
  session.defaultSession.setSpellCheckerEnabled(false) // it would fetch dictionaries from Google
  session.defaultSession.setPermissionRequestHandler((_w, _p, done) => done(false))
  protocol.handle('bgfile', (request) => {
    const m = /^bgfile:\/\/library\/([0-9a-f-]{36})\.(png|jpg)$/.exec(request.url)
    return m ? net.fetch(pathToFileURL(path.join(store.library, `${m[1]}.${m[2]}`)).href) : new Response(null, { status: 404 })
  })
  Menu.setApplicationMenu(process.platform === 'darwin'
    ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null)
  open()
  if (app.isPackaged) {
    updater = createUpdater({ version: app.getVersion(), dir: path.join(app.getPath('userData'), 'updates'), fetch: (...a) => net.fetch(...a), onChange: (u) => send('update', u) })
    updater.check()
    setInterval(() => updater.check(), CHECK_EVERY)
  }
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (!window) return; if (window.isMinimized()) window.restore(); window.focus() })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  app.on('activate', () => { if (!window && store) open() })
  app.on('before-quit', () => { for (const j of Object.values(jobs)) j?.abort(); local.stop() })
  app.whenReady().then(start).catch((e) => { dialog.showErrorBox('Promptshop could not start', e.message); app.exit(1) })
}
