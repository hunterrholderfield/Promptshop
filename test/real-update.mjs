// Starts an installed older build, clicks its update button and checks that the live
// release took its place and is running. Used by .github/workflows/update-check.yml.
//   node test/real-update.mjs nsis|mac|appimage|deb <the program to start>
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const [kind, exe] = process.argv.slice(2)
const PORT = 9333
const text = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim()
const installed = {
  nsis: () => text('powershell', '-NoProfile', '-Command', `(Get-Item '${exe}').VersionInfo.ProductVersion`).split('.').slice(0, 3).join('.'),
  mac: () => text('defaults', 'read', path.resolve(exe, '../../Info.plist'), 'CFBundleShortVersionString'),
  appimage: () => createHash('sha256').update(readFileSync(exe)).digest('hex'),
  deb: () => text('dpkg-query', '-W', '-f', '${Version}', 'promptshop'),
}[kind]
// From the start of the command line, because this script has the program's path in its own.
const PROGRAM = {
  mac: '^/Applications/Promptshop.app/Contents/MacOS/Promptshop',
  appimage: '^/tmp/\\.mount_[^/]+/promptshop( |$)',
  deb: '^/opt/Promptshop/promptshop( |$)',
}
const processes = () => {
  if (kind === 'nsis') return text('powershell', '-NoProfile', '-Command', "(Get-Process Promptshop -ErrorAction SilentlyContinue).Id -join ' '").split(' ').filter(Boolean).map(Number)
  try { return text('pgrep', '-f', PROGRAM[kind]).split('\n').map(Number) } catch { return [] }
}
async function until(what, seconds, test) {
  for (let i = 0; i < seconds; i++) {
    try { const value = await test(); if (value) return value } catch {}
    await sleep(1000)
  }
  throw new Error(`Waited ${seconds} seconds for: ${what}`)
}

// GitHub allows few requests an hour without an account, and these machines share their addresses with many others. So
// the app's question goes through this relay, which passes it on with the workflow's token and returns the real answer.
const dir = mkdtempSync(path.join(os.tmpdir(), 'relay-'))
const [key, cert] = ['key.pem', 'cert.pem'].map((f) => path.join(dir, f))
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=api.github.com', '-keyout', key, '-out', cert], { stdio: 'ignore' })
const relay = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
  const answer = await fetch(`https://api.github.com${req.url}`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}` } })
  console.log(`relay: ${req.url} ${answer.status}`)
  res.writeHead(answer.status, { 'content-type': 'application/json' }).end(await answer.text())
}).listen(0, '127.0.0.1')
await once(relay, 'listening')

const before = installed()
const app = spawn(exe, [`--remote-debugging-port=${PORT}`, '--ignore-certificate-errors',
  `--host-resolver-rules=MAP api.github.com:443 127.0.0.1:${relay.address().port}`], { stdio: 'inherit', env: { ...process.env, GH_TOKEN: '' } })
const browser = await until('the app', 60, () => chromium.connectOverCDP(`http://127.0.0.1:${PORT}`))
const page = await until('the window', 30, () => browser.contexts()[0].pages()[0])
const button = page.locator('#update .btn')
await button.waitFor({ timeout: 60_000 })
const label = await button.textContent()
const version = /^Update to (\d+\.\d+\.\d+)$/.exec(label)?.[1]
assert.ok(version, `the button says "${label}"`)
console.log(`installed: ${before}. ${label}`)

let problem = ''
let gone = false
app.once('exit', () => { gone = true })
await button.click()
await until('the old version to close', 300, async () => {
  if (gone) return true
  problem = await Promise.race([page.locator('#update .bad').textContent({ timeout: 900 }).catch(() => ''), sleep(1000, '')])
  return problem
})
assert.equal(problem, '')
await browser.close().catch(() => {})

const wanted = kind === 'appimage'
  ? (await (await fetch(`https://github.com/hunterrholderfield/background-generator/releases/download/v${version}/SHA256SUMS-Linux`)).text()).split('\n').find((l) => l.endsWith('linux-x86_64.AppImage')).split(' ')[0]
  : version
await until(`version ${version} in place`, 180, () => installed() === wanted)
await until('the new version to start', 60, () => processes().some((id) => id !== app.pid))
await sleep(5000)
const running = processes().filter((id) => id !== app.pid)
assert.ok(running.length, 'the new version stopped by itself')
console.log(`updated to ${version} and running again`)
for (const id of running) try { process.kill(id) } catch {}
process.exit(0)
