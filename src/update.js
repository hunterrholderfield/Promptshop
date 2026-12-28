// Finds a newer release on GitHub, downloads its package and puts it in place of the running app.
// Electron's own updater is no use here: on a Mac it only accepts apps signed with an Apple certificate.
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, copyFile, mkdir, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { linuxEnv } from './desktop/wallpaper.js'
import { download } from './local/download.js'

// The number stays the same when the repository is renamed.
export const LATEST = 'https://api.github.com/repositories/1515149541/releases/latest'

const SUFFIX = {
  nsis: { x64: '-win-x64.exe', arm64: '-win-arm64.exe' },
  mac: { x64: '-mac-x64.zip', arm64: '-mac-arm64.zip' },
  appimage: { x64: '-linux-x86_64.AppImage', arm64: '-linux-arm64.AppImage' },
  deb: { x64: '-linux-amd64.deb', arm64: '-linux-arm64.deb' },
}

const numbers = (version) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number)
export function isNewer(version, than) {
  const [a, b] = [numbers(version), numbers(than)]
  if (!a || !b) return false
  const at = a.findIndex((n, i) => n !== b[i])
  return at >= 0 && a[at] > b[at]
}

/**
 * The update that a GitHub release holds for this computer, or null. A release is published minutes before its files
 * are built, so one without a finished file for this computer does not count yet.
 */
export function pick(release, { version, kind, arch }) {
  if (!release || release.draft || release.prerelease || !isNewer(release.tag_name, version)) return null
  if (!release.html_url?.startsWith('https://github.com/') || !release.assets?.length) return null
  const update = { version: release.tag_name.replace(/^v/, ''), page: release.html_url, file: null }
  if (kind === 'manual') return update
  const suffix = SUFFIX[kind]?.[arch]
  const asset = release.assets.find((a) => suffix && a.name.endsWith(suffix) && a.state === 'uploaded')
  if (!asset || !/^[\w.-]+$/.test(asset.name) || !/^sha256:[0-9a-f]{64}$/.test(asset.digest ?? '')) return null
  if (!asset.browser_download_url?.startsWith('https://github.com/')) return null
  return { ...update, file: { name: asset.name, url: asset.browser_download_url, size: asset.size, sha256: asset.digest.slice(7) } }
}

const run = promisify(execFile)
const macBundle = (exe) => path.posix.resolve(exe, '../../..')

/** How this copy was installed. 'manual' means that the app cannot replace itself, only point to the download. */
export async function installKind({ platform, exe, env, exists = existsSync, command = run }) {
  if (platform === 'win32') return exists(path.win32.join(path.win32.dirname(exe), 'Uninstall Promptshop.exe')) ? 'nsis' : 'manual'
  if (platform === 'darwin') {
    // macOS runs an app that was never moved out of Downloads from a hidden read-only copy.
    const app = macBundle(exe)
    return app.endsWith('.app') && !app.includes('/AppTranslocation/') && !app.startsWith('/Volumes/') ? 'mac' : 'manual'
  }
  // APPIMAGE alone could come from another program that started this one.
  if (env.APPIMAGE && env.APPDIR && exe.startsWith(`${env.APPDIR}/`)) return 'appimage'
  return command('dpkg-query', ['-S', exe]).then(() => 'deb', () => 'manual')
}

const fail = (message, cause) => new Error(message, { cause })
// These stand next to a link to the download page, in a small space.
const NOT_ALLOWED = 'The app cannot replace itself where it is installed.'
const refused = (e) => ['EACCES', 'EPERM', 'EROFS'].includes(e.code)

/** Starts a program that outlives the app. Resolves once it runs. */
const launch = (command, args, env) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { env, detached: true, stdio: 'ignore' })
  child.once('error', reject)
  child.once('spawn', () => { child.unref(); resolve() })
})

/** Runs a shell command as soon as this process has ended. Values go in as $1, $2 and so on. */
const afterExit = (script, values, env) => launch('/bin/sh', ['-c',
  `while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; ${script}`, String(process.pid), ...values], env)

const installers = {
  // The installer closes what is left of the app, replaces it and starts it again.
  async nsis(file, { env }) {
    await launch(file, ['/S', '--updated', '--force-run'], env).catch((e) => {
      throw fail('Windows did not let the update start.', e)
    })
  },

  async mac(file, { exe, env }) {
    const app = macBundle(exe)
    const work = path.join(path.dirname(app), '.promptshop-update') // on the same disk, so that the swap is a plain rename
    const old = path.join(work, 'old.app')
    try {
      await rm(work, { recursive: true, force: true })
      await mkdir(work)
      await run('/usr/bin/ditto', ['-x', '-k', file, path.join(work, 'new')])
      const name = (await readdir(path.join(work, 'new'))).find((n) => n.endsWith('.app'))
      if (!name) throw fail('The update does not hold an app.')
      const fresh = path.join(work, 'new', name)
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', fresh])
      await rename(app, old)
      await rename(fresh, app).catch(async (e) => { await rename(old, app); throw e })
    } catch (e) {
      if (existsSync(app)) await rm(work, { recursive: true, force: true }).catch(() => {})
      throw fail(refused(e) ? NOT_ALLOWED : 'The update could not be installed. Your version is unchanged.', e)
    }
    await afterExit('rm -rf "$1"; exec /usr/bin/open "$2"', [work, app], env)
  },

  async appimage(file, { env }) {
    const target = env.APPIMAGE
    const fresh = `${target}.new`
    try {
      await copyFile(file, fresh) // it may live on another disk
      await chmod(fresh, 0o755)
      await rename(fresh, target)
    } catch (e) {
      await rm(fresh, { force: true }).catch(() => {})
      throw fail(refused(e) ? NOT_ALLOWED : 'The update could not be installed. Your version is unchanged.', e)
    }
    const { APPIMAGE, APPDIR, ARGV0, OWD, ...clean } = linuxEnv(env)
    await afterExit('exec "$1"', [target], clean)
  },

  // Installing a system package needs an administrator, so the desktop asks for the password.
  async deb(file, { exe, env }) {
    await run('pkexec', ['apt-get', 'install', '--yes', file], { env, maxBuffer: 1 << 24 }).catch((e) => {
      if (e.code === 126) throw fail('The update needs your password. Nothing was changed.', e)
      throw fail('Your system did not install the update.', e)
    })
    await afterExit('exec "$1"', [exe], env)
  },
}

/**
 * onChange(view) gets { version, phase, percent?, manual } whenever it changes.
 * phase: 'available' | 'downloading' | 'ready' | 'installing'
 */
export function createUpdater({ version, dir, fetch, onChange = () => {}, platform = process.platform, arch = process.arch, exe = process.execPath, env = process.env, kind, install }) {
  let found = null
  let phase = 'available'
  let percent = 0
  const target = () => path.join(dir, found.file.name)
  const view = () => found && { version: found.version, manual: kind === 'manual', phase, percent }
  const set = (next, pct = 0) => {
    if (next === phase && pct === percent) return
    phase = next; percent = pct
    onChange(view())
  }

  return {
    view,
    page: () => found?.page,

    /** Never throws: no connection only means that there is nothing to offer now. */
    async check() {
      if (phase !== 'available') return
      try {
        kind ??= await installKind({ platform, exe, env })
        const res = await fetch(LATEST, { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30_000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const next = pick(await res.json(), { version, kind, arch })
        if (phase !== 'available') return // the person started the download meanwhile
        const changed = next?.version !== found?.version
        found = next
        // Keep only what this update can carry on from.
        for (const name of await readdir(dir).catch(() => [])) {
          if (!found?.file || ![found.file.name, `${found.file.name}.part`].includes(name)) await rm(path.join(dir, name), { force: true }).catch(() => {})
        }
        if (changed) onChange(view())
      } catch (e) { console.error(`update check: ${e.message}`) }
    },

    async download(signal) {
      if (!found?.file) throw fail('There is no update to download.')
      set('downloading')
      try {
        await download(found.file, target(), { fetch, signal, onBytes: (n) => set('downloading', Math.floor(n / found.file.size * 100)) })
        set('ready')
      } catch (e) {
        set('available')
        throw e.code === 'network' ? fail('The download was interrupted. Check your connection and try again.', e) : e
      }
    },

    /** Resolves when the app has to quit for the new version to start. */
    async install() {
      if (phase !== 'ready') throw fail('The update is not downloaded yet.')
      set('installing')
      try { await (install ?? installers[kind])(target(), { exe, env }) } catch (e) { set('ready'); throw e }
    },
  }
}
