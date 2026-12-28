import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createUpdater, installKind, isNewer, LATEST, pick } from '../src/update.js'

const DATA = Buffer.from('a new version of the app')
const sha256 = createHash('sha256').update(DATA).digest('hex')
const asset = (name, more) => ({ name, state: 'uploaded', size: DATA.length, digest: `sha256:${sha256}`, browser_download_url: `https://github.com/o/r/releases/download/v2.1.0/${name}`, ...more })
const names = ['linux-amd64.deb', 'linux-arm64.AppImage', 'linux-arm64.deb', 'linux-x86_64.AppImage', 'mac-arm64.dmg', 'mac-arm64.zip', 'mac-x64.dmg', 'mac-x64.zip', 'win-arm64.exe', 'win-x64.exe'].map((n) => `Promptshop-2.1.0-${n}`)
const release = (more) => ({ tag_name: 'v2.1.0', draft: false, prerelease: false, html_url: 'https://github.com/o/r/releases/tag/v2.1.0', assets: names.map((n) => asset(n)), ...more })

let dir
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), 'update-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

function updater({ body = release(), data = DATA, kind = 'nsis', install = async () => {}, version = '2.0.0' } = {}) {
  const seen = []
  const fetch = async (url) => {
    if (url === LATEST) { if (body instanceof Error) throw body; return Response.json(body) }
    return new Response(data)
  }
  const u = createUpdater({ version, dir, fetch, kind, install, arch: 'x64', onChange: (v) => seen.push(v) })
  return { ...u, seen }
}

test('compares versions by number', () => {
  assert.ok(isNewer('v2.0.10', '2.0.9'))
  assert.ok(isNewer('10.0.0', '9.9.9'))
  for (const v of ['2.0.0', '1.9.9', 'v2.0', 'nightly', '2.1.0-beta', undefined]) assert.ok(!isNewer(v, '2.0.0'), String(v))
})

test('picks the package of the same kind and processor', () => {
  const name = (kind, arch) => pick(release(), { version: '2.0.0', kind, arch })?.file.name.replace('Promptshop-2.1.0-', '')
  assert.equal(name('nsis', 'x64'), 'win-x64.exe')
  assert.equal(name('nsis', 'arm64'), 'win-arm64.exe')
  assert.equal(name('mac', 'arm64'), 'mac-arm64.zip')
  assert.equal(name('mac', 'x64'), 'mac-x64.zip')
  assert.equal(name('appimage', 'x64'), 'linux-x86_64.AppImage')
  assert.equal(name('deb', 'x64'), 'linux-amd64.deb')
  assert.equal(name('deb', 'riscv64'), undefined)
})

test('offers nothing that could not be installed safely', () => {
  const on = { version: '2.0.0', kind: 'nsis', arch: 'x64' }
  const only = (more) => release({ assets: [asset('Promptshop-2.1.0-win-x64.exe', more)] })
  assert.ok(pick(only(), on))
  assert.equal(pick(release({ assets: [] }), on), null) // published, but still being built
  assert.equal(pick(only({ state: 'starter' }), on), null)
  assert.equal(pick(only({ digest: null }), on), null)
  assert.equal(pick(only({ name: '../../x-win-x64.exe' }), on), null)
  assert.equal(pick(only({ browser_download_url: 'https://example.com/a.exe' }), on), null)
  assert.equal(pick(release({ draft: true }), on), null)
  assert.equal(pick(release({ prerelease: true }), on), null)
  assert.equal(pick(release(), { ...on, version: '2.1.0' }), null)
  assert.equal(pick(release(), { ...on, kind: 'manual' }).file, null)
})

test('tells how the app was installed', async () => {
  const none = async () => { throw new Error('not found') }
  const kind = (platform, exe, more) => installKind({ platform, exe, env: {}, exists: () => false, command: none, ...more })
  assert.equal(await kind('win32', 'C:\\Apps\\Promptshop\\Promptshop.exe', { exists: (f) => f === 'C:\\Apps\\Promptshop\\Uninstall Promptshop.exe' }), 'nsis')
  assert.equal(await kind('win32', 'C:\\Apps\\Promptshop\\Promptshop.exe'), 'manual')
  assert.equal(await kind('darwin', '/Applications/Promptshop.app/Contents/MacOS/Promptshop'), 'mac')
  assert.equal(await kind('darwin', '/Volumes/Promptshop/Promptshop.app/Contents/MacOS/Promptshop'), 'manual')
  assert.equal(await kind('darwin', '/private/var/folders/a/T/AppTranslocation/B/d/Promptshop.app/Contents/MacOS/Promptshop'), 'manual')
  const env = { APPIMAGE: '/home/a/P.AppImage', APPDIR: '/tmp/.mount_P' }
  assert.equal(await kind('linux', '/tmp/.mount_P/promptshop', { env }), 'appimage')
  assert.equal(await kind('linux', '/opt/Promptshop/promptshop', { env, command: async () => {} }), 'deb') // started from another AppImage
  assert.equal(await kind('linux', '/home/a/promptshop'), 'manual')
})

test('downloads, checks and installs', async () => {
  let installed
  const u = updater({ install: async (file) => { installed = await readFile(file) } })
  await u.check()
  assert.deepEqual(u.view(), { version: '2.1.0', manual: false, phase: 'available', percent: 0 })
  await assert.rejects(u.install(), /not downloaded/)
  await u.download()
  assert.equal(u.view().phase, 'ready')
  await u.install()
  assert.deepEqual(installed, DATA)
  assert.deepEqual([...new Set(u.seen.map((v) => v.phase))], ['available', 'downloading', 'ready', 'installing'])
})

test('never installs a file that differs from the release', async () => {
  const u = updater({ data: Buffer.from('a new version of the ape'), install: () => assert.fail('installed') })
  await u.check()
  await assert.rejects(u.download(), /checksum/)
  assert.equal(u.view().phase, 'available')
  await assert.rejects(u.install(), /not downloaded/)
  assert.deepEqual(await readdir(dir), [])
})

test('can try again after the system refused', async () => {
  let refuse = true
  const u = updater({ install: async () => { if (refuse) throw new Error('no') } })
  await u.check()
  await u.download()
  await assert.rejects(u.install(), /no/)
  assert.equal(u.view().phase, 'ready')
  refuse = false
  await u.install()
})

test('stays quiet without a connection or a new version, and clears old downloads', async () => {
  const off = updater({ body: new Error('offline') })
  await off.check()
  assert.equal(off.view(), null)
  await writeFile(path.join(dir, 'Promptshop-2.1.0-win-x64.exe'), 'old')
  const same = updater({ version: '2.1.0' })
  await same.check()
  assert.equal(same.view(), null)
  assert.deepEqual(await readdir(dir), [])
  assert.deepEqual(same.seen, [])
})
