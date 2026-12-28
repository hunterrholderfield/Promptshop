// Settings, keys and the picture library, all inside the app's data folder.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const readJson = (file, fallback) => {
  if (!existsSync(file)) return fallback
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch {
    // Keep a damaged file for rescue instead of overwriting it.
    try { renameSync(file, `${file}.damaged-${Date.now()}`) } catch {}
    return fallback
  }
}
const writeJson = (file, value) => {
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify(value, null, 1), { mode: 0o600 })
  renameSync(temp, file)
}

/** `vault` = { available, encrypt(text) -> Buffer, decrypt(Buffer) -> text } */
export function openStore(dir, vault) {
  const library = path.join(dir, 'library')
  mkdirSync(library, { recursive: true })
  const settingsFile = path.join(dir, 'settings.json')
  const itemsFile = path.join(library, 'items.json')
  // connections: { [provider]: { secret, sealed, account, directModels, paintModels } }
  const settings = { connections: {}, director: null, painter: null, chatgptClient: null, ...readJson(settingsFile, {}) }
  let items = readJson(itemsFile, [])
  const save = () => writeJson(settingsFile, settings)

  return {
    settings, save, library,
    keysProtected: vault.available,

    setCreds(id, creds, rest = {}) {
      const text = JSON.stringify(creds)
      const secret = vault.available ? vault.encrypt(text).toString('base64') : text
      settings.connections[id] = { ...settings.connections[id], ...rest, secret, sealed: vault.available }
      save()
    },
    /** -> creds, or null when they cannot be read any more (for example after a keychain reset). */
    creds(id) {
      const c = settings.connections[id]
      if (!c) return null
      try { return JSON.parse(c.sealed ? vault.decrypt(Buffer.from(c.secret, 'base64')) : c.secret) } catch { return null }
    },
    forget(id) { delete settings.connections[id]; save() },

    items: () => items,
    item: (id) => items.find((i) => i.id === id),
    file: (id) => path.join(library, `${id}.png`),
    addItem(fields, picture, thumb) {
      const item = { id: randomUUID(), createdAt: Date.now(), ...fields }
      writeFileSync(path.join(library, `${item.id}.png`), picture)
      writeFileSync(path.join(library, `${item.id}.jpg`), thumb)
      items = [item, ...items]
      writeJson(itemsFile, items)
      return item
    },
    removeItem(id) {
      const item = items.find((i) => i.id === id)
      if (!item) return
      items = items.filter((i) => i !== item)
      writeJson(itemsFile, items)
      for (const ext of ['png', 'jpg']) rmSync(path.join(library, `${id}.${ext}`), { force: true })
    },
  }
}
