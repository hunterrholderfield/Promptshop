// Sets the desktop background on every monitor.
//
// Commands are always started with an argument list, never through a shell. Where a tool insists on parsing its
// argument (GVariant for gsettings, JavaScript for Plasma, sway's own command language) the path is encoded for
// exactly that parser, or the tool is skipped.
import { execFile, spawn } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const BY_HAND = 'Use Save to keep the picture, then set it by hand in your system settings.'

export async function setWallpaper(absPath, { platform = process.platform, env = process.env, run = runCommand } = {}) {
  const paths = platform === 'win32' ? path.win32 : path.posix
  if (typeof absPath !== 'string' || !paths.isAbsolute(absPath) || absPath.includes('\0')) {
    throw new Error('The picture could not be found on this computer.')
  }
  if (platform === 'win32') return windows(absPath, env, run)
  if (platform === 'darwin') return mac(absPath, env, run)
  if (platform === 'linux') return linux(absPath, linuxEnv(env), run)
  throw new Error(`This system does not let the app change the background. ${BY_HAND}`)
}

// ---------------------------------------------------------------- running commands

/** Resolves to { stdout }. Rejects when the program is missing, exits with an error, or takes too long. */
export function runCommand(command, args, { env = process.env, background = false } = {}) {
  return background ? startInBackground(command, args, env) : new Promise((resolve, reject) => {
    execFile(command, args, { env, timeout: 20_000, windowsHide: true, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr }))
      else resolve({ stdout })
    })
  })
}

// For programs that draw the background for as long as they run. They must outlive the app.
function startInBackground(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, detached: true, stdio: 'ignore' })
    const settled = setTimeout(() => {
      child.removeAllListeners('exit')
      child.unref()
      resolve({ stdout: '' })
    }, 700)
    child.once('error', (error) => { clearTimeout(settled); reject(error) })
    child.once('exit', (code) => { clearTimeout(settled); reject(new Error(`${command} stopped with code ${code}`)) })
  })
}

// ---------------------------------------------------------------- Windows

// The path arrives in an environment variable, so nothing in it is ever read as PowerShell.
// SPI_SETDESKWALLPAPER (20) covers every monitor. Style 10 is Fill. Flags 3: save, and tell other programs.
const POWERSHELL_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$desktop = 'HKCU:\\Control Panel\\Desktop'
Set-ItemProperty -LiteralPath $desktop -Name WallpaperStyle -Value '10'
Set-ItemProperty -LiteralPath $desktop -Name TileWallpaper -Value '0'
Add-Type -Namespace BackgroundGenerator -Name Native -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
public static extern bool SystemParametersInfoW(uint action, uint param, string value, uint flags);
'@
if (-not [BackgroundGenerator.Native]::SystemParametersInfoW(20, 0, $env:BG_WALLPAPER_PATH, 3)) { exit 1 }
`

async function windows(file, env, run) {
  const root = env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows'
  const powershell = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const encoded = Buffer.from(POWERSHELL_SCRIPT, 'utf16le').toString('base64')
  try {
    await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { env: { ...env, BG_WALLPAPER_PATH: file } })
  } catch (cause) {
    throw new Error(`Windows did not accept the new background. Your organization may manage it. ${BY_HAND}`, { cause })
  }
}

// ---------------------------------------------------------------- macOS

// NSWorkspace needs no Automation permission, unlike telling System Events or Finder to do it.
// Scaling 3 (proportionally up or down) plus clipping is what System Settings calls Fill Screen.
const JXA_SCRIPT = `
ObjC.import('AppKit')
function run(argv) {
  const url = $.NSURL.fileURLWithPath($(argv[0]))
  const options = $.NSMutableDictionary.alloc.init
  options.setObjectForKey($.NSNumber.numberWithInt(3), $.NSWorkspaceDesktopImageScalingKey)
  options.setObjectForKey($.NSNumber.numberWithBool(true), $.NSWorkspaceDesktopImageAllowClippingKey)
  const screens = $.NSScreen.screens
  const count = Number(screens.count)
  if (count === 0) throw new Error('No screens found')
  for (let i = 0; i < count; i++) {
    const error = Ref()
    const done = $.NSWorkspace.sharedWorkspace.setDesktopImageURLForScreenOptionsError(
      url, screens.objectAtIndex(i), options, error)
    if (!done) throw new Error('Screen ' + (i + 1) + ' refused the picture')
  }
}
`

async function mac(file, env, run) {
  try {
    await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA_SCRIPT, file], { env })
  } catch (cause) {
    throw new Error(`macOS did not accept the new background. ${BY_HAND}`, { cause })
  }
}

// ---------------------------------------------------------------- Linux

async function linux(file, env, run) {
  const go = (command, args, options) => run(command, args, { env, ...options })
  let cause
  for (const method of linuxMethods(env)) {
    try {
      await method(file, go, env)
      return
    } catch (error) {
      cause = error
    }
  }
  throw new Error(`This desktop does not let the app change the background. ${BY_HAND}`, { cause })
}

function linuxMethods(env) {
  // Electron rewrites XDG_CURRENT_DESKTOP on some desktops and keeps the real value under the other name.
  const names = [env.ORIGINAL_XDG_CURRENT_DESKTOP || env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP, env.DESKTOP_SESSION]
    .filter(Boolean).join(':').toLowerCase().split(/[:;]/)
  const is = (...wanted) => names.some((name) => wanted.some((w) => name === w || name.startsWith(`${w}-`)))

  if (is('x-cinnamon', 'cinnamon')) return [cinnamon]
  if (is('mate')) return [mate]
  if (is('kde', 'plasma', 'plasmawayland', 'plasmax11')) return [plasmaTool, plasmaScript]
  if (is('xfce', 'xfce4', 'xubuntu')) return [xfce]
  if (is('lxqt', 'lubuntu')) return [pcmanfmQt, pcmanfm]
  if (is('lxde')) return [pcmanfm, pcmanfmQt]
  if (is('gnome', 'unity', 'budgie', 'pantheon', 'ubuntu', 'pop')) return [gnome]

  const methods = []
  if (env.SWAYSOCK) methods.push(sway)
  if (env.WAYLAND_DISPLAY) {
    methods.push(swww('swww'), swww('awww')) // the project was renamed to awww
    if (env.HYPRLAND_INSTANCE_SIGNATURE || is('hyprland')) methods.push(hyprpaper)
    methods.push(swaybg)
  } else if (env.DISPLAY) {
    methods.push(feh)
  }
  return methods
}

/** An AppImage points library paths at its own files, which breaks the system's tools. Leave those entries out. */
function linuxEnv(env) {
  if (!env.APPDIR) return env
  const clean = { ...env }
  for (const name of ['LD_LIBRARY_PATH', 'PATH', 'XDG_DATA_DIRS', 'GSETTINGS_SCHEMA_DIR']) {
    if (!clean[name]) continue
    clean[name] = clean[name].split(':').filter((entry) => entry && !entry.startsWith(env.APPDIR)).join(':')
    if (!clean[name]) delete clean[name]
  }
  return clean
}

const gvariant = (text) => `'${text.replace(/[\\']/g, '\\$&')}'`
const fileUri = (file) => pathToFileURL(file, { windows: false }).href.replaceAll("'", '%27')

async function gnome(file, go) {
  const schema = 'org.gnome.desktop.background'
  const uri = gvariant(fileUri(file))
  await go('gsettings', ['set', schema, 'picture-options', gvariant('zoom')])
  // The dark-mode key arrived in GNOME 42. Older versions do not have it.
  await go('gsettings', ['set', schema, 'picture-uri-dark', uri]).catch(() => {})
  await go('gsettings', ['set', schema, 'picture-uri', uri])
}

async function cinnamon(file, go) {
  const schema = 'org.cinnamon.desktop.background'
  await go('gsettings', ['set', schema, 'picture-options', gvariant('zoom')])
  await go('gsettings', ['set', schema, 'picture-uri', gvariant(fileUri(file))])
}

async function mate(file, go) {
  const schema = 'org.mate.background'
  await go('gsettings', ['set', schema, 'picture-options', gvariant('zoom')])
  await go('gsettings', ['set', schema, 'picture-filename', gvariant(file)])
}

async function plasmaTool(file, go) {
  if (file.includes("'")) throw new Error('plasma-apply-wallpaperimage refuses single quotes')
  await go('plasma-apply-wallpaperimage', [file])
}

async function plasmaScript(file, go) {
  // FillMode 2 is "scaled and cropped".
  const script = `for (const desktop of desktops()) {
  desktop.wallpaperPlugin = 'org.kde.image'
  desktop.currentConfigGroup = ['Wallpaper', 'org.kde.image', 'General']
  desktop.writeConfig('FillMode', 2)
  desktop.writeConfig('Image', ${JSON.stringify(fileUri(file))})
}`
  const target = ['org.kde.plasmashell', '/PlasmaShell', 'org.kde.PlasmaShell.evaluateScript', script]
  await firstThatWorks([
    ...['qdbus6', 'qdbus-qt6', 'qdbus', 'qdbus-qt5'].map((tool) => () => go(tool, target)),
    () => go('dbus-send', ['--session', '--print-reply', '--type=method_call', '--dest=org.kde.plasmashell',
      '/PlasmaShell', 'org.kde.PlasmaShell.evaluateScript', `string:${script}`]),
  ])
}

async function xfce(file, go) {
  const base = ['-c', 'xfce4-desktop']
  const { stdout } = await go('xfconf-query', [...base, '-l'])
  const found = stdout.split('\n').map((line) => line.trim())
    .filter((line) => line.startsWith('/backdrop/') && line.endsWith('/last-image'))
  const properties = new Set(found)

  // A monitor whose background was never changed has no property yet, so add those too.
  const outputs = await go('xrandr', ['--query']).then((r) => [...r.stdout.matchAll(/^(\S+) connected/gm)].map((m) => m[1]), () => [])
  const workspaces = new Set(['workspace0', ...found.map((p) => p.split('/').at(-2)).filter((name) => /^workspace\d+$/.test(name))])
  for (const output of outputs) {
    for (const workspace of workspaces) properties.add(`/backdrop/screen0/monitor${output}/${workspace}/last-image`)
  }
  if (properties.size === 0) throw new Error('XFCE listed no monitors')

  for (const property of properties) {
    const style = property.replace(/last-image$/, 'image-style')
    await go('xfconf-query', [...base, '-p', style, '-n', '-t', 'int', '-s', '5']) // 5 is Zoomed
    await go('xfconf-query', [...base, '-p', property, '-n', '-t', 'string', '-s', file])
  }
}

const pcmanfmQt = (file, go) => go('pcmanfm-qt', [`--set-wallpaper=${file}`, '--wallpaper-mode=zoom'])
const pcmanfm = (file, go) => go('pcmanfm', [`--set-wallpaper=${file}`, '--wallpaper-mode=crop'])

async function sway(file, go) {
  // Sway expands this argument the way a shell would, so only plain names may go this way.
  if (!/^[\p{L}\p{M}\p{N} _.\/-]+$/u.test(file)) throw new Error('not a plain path')
  await go('swaymsg', ['output', '*', 'bg', `"${file}"`, 'fill'])
}

const swww = (tool) => (file, go) => go(tool, ['img', '--resize', 'crop', file])

async function hyprpaper(file, go) {
  if (file.includes(',')) throw new Error('hyprpaper splits its argument at commas')
  await go('hyprctl', ['hyprpaper', 'preload', file]).catch(() => {}) // newer versions load by themselves
  const { stdout } = await go('hyprctl', ['hyprpaper', 'wallpaper', `,${file}`])
  // hyprctl reports most problems in its output and still exits with 0.
  if (/err|fail|invalid|couldn|can't|not /i.test(stdout.replace(file, ''))) throw new Error(stdout.trim())
}

async function swaybg(file, go) {
  const old = await go('pgrep', ['-x', 'swaybg']).then((r) => r.stdout.split(/\s+/).filter((pid) => /^\d+$/.test(pid)), () => [])
  await go('swaybg', ['-m', 'fill', '-i', file], { background: true })
  if (old.length) await go('kill', old).catch(() => {}) // the new one is up, so the one it replaces can go
}

const feh = (file, go) => go('feh', ['--bg-fill', file])

async function firstThatWorks(attempts) {
  let last
  for (const attempt of attempts) {
    try { return await attempt() } catch (error) { last = error }
  }
  throw last
}
