import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { setWallpaper, runCommand } from '../src/desktop/wallpaper.js'

const PLAIN = '/home/ann/Pictures/bg-1.png'
const TRICKY = `/home/Zoë O'Neil/My "best" $(touch x) \`y\`/日本 %20 #1.png`

/** A stand-in for running programs. `answers` maps a program name to its output, or to an Error. */
function fake(answers = {}) {
  const calls = []
  const run = async (command, args, options) => {
    calls.push({ command, args, ...options })
    const answer = answers[command]
    if (answer === undefined) throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' })
    if (answer instanceof Error) throw answer
    return { stdout: typeof answer === 'function' ? answer(args) : answer }
  }
  const of = (command) => calls.filter((c) => c.command === command).map((c) => c.args)
  return { calls, run, of }
}

const onLinux = (file, env, machine) => setWallpaper(file, { platform: 'linux', env, run: machine.run })

describe('Windows', () => {
  const file = `C:\\Users\\Zoë O'Neil\\日本 $(calc) "x".png`

  test('passes the path only through the environment', async () => {
    const m = fake({ 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe': '' })
    await setWallpaper(file, { platform: 'win32', env: { SystemRoot: 'D:\\Win' }, run: m.run })
    assert.equal(m.calls.length, 1)
    const { args, env } = m.calls[0]
    assert.equal(env.BG_WALLPAPER_PATH, file)
    assert.ok(!args.join(' ').includes('Zoë'))
    const script = Buffer.from(args.at(-1), 'base64').toString('utf16le')
    assert.ok(!script.includes('Zoë'))
    assert.match(script, /SystemParametersInfoW\(20, 0, \$env:BG_WALLPAPER_PATH, 3\)/)
    assert.match(script, /WallpaperStyle -Value '10'/)
    assert.match(script, /TileWallpaper -Value '0'/)
    assert.match(script, /HKCU:\\Control Panel\\Desktop/)
  })

  test('explains a refusal in plain words', async () => {
    const m = fake()
    await assert.rejects(setWallpaper(file, { platform: 'win32', env: {}, run: m.run }), /Use Save/)
  })
})

describe('macOS', () => {
  test('passes the path as an argument, not inside the script', async () => {
    const m = fake({ '/usr/bin/osascript': '' })
    await setWallpaper(TRICKY, { platform: 'darwin', env: {}, run: m.run })
    const [args] = m.of('/usr/bin/osascript')
    assert.deepEqual(args.slice(0, 3), ['-l', 'JavaScript', '-e'])
    assert.equal(args[4], TRICKY)
    assert.ok(!args[3].includes('Zoë'))
    assert.match(args[3], /setDesktopImageURLForScreenOptionsError/)
    new Function(args[3]) // the script at least parses
  })

  test('explains a refusal in plain words', async () => {
    await assert.rejects(setWallpaper(PLAIN, { platform: 'darwin', env: {}, run: fake().run }), /Use Save/)
  })
})

describe('GNOME family', () => {
  for (const desktop of ['GNOME', 'ubuntu:GNOME', 'Unity:Unity7:ubuntu', 'Budgie:GNOME', 'Pantheon', 'GNOME-Flashback:GNOME', 'pop:GNOME']) {
    test(desktop, async () => {
      const m = fake({ gsettings: '' })
      await onLinux(TRICKY, { XDG_CURRENT_DESKTOP: desktop }, m)
      const set = Object.fromEntries(m.of('gsettings').map(([, schema, key, value]) => [`${schema} ${key}`, value]))
      const uri = set['org.gnome.desktop.background picture-uri']
      assert.equal(uri, set['org.gnome.desktop.background picture-uri-dark'])
      assert.equal(set['org.gnome.desktop.background picture-options'], "'zoom'")
      assert.match(uri, /^'file:\/\/\/[^' ]+'$/)
      assert.equal(fileURLToPath(uri.slice(1, -1), { windows: false }), TRICKY)
    })
  }

  test('works on versions without a dark-mode key', async () => {
    const m = fake({ gsettings: (args) => { if (args[2] === 'picture-uri-dark') throw new Error('No such key'); return '' } })
    await onLinux(PLAIN, { XDG_CURRENT_DESKTOP: 'GNOME' }, m)
    assert.equal(m.of('gsettings').at(-1)[2], 'picture-uri')
  })

  test('trusts the original desktop name over the one Electron sets', async () => {
    const m = fake({ gsettings: '', 'plasma-apply-wallpaperimage': '' })
    await onLinux(PLAIN, { XDG_CURRENT_DESKTOP: 'Unity', ORIGINAL_XDG_CURRENT_DESKTOP: 'KDE' }, m)
    assert.deepEqual(m.calls.map((c) => c.command), ['plasma-apply-wallpaperimage'])
  })
})

test('Cinnamon', async () => {
  const m = fake({ gsettings: '' })
  await onLinux(PLAIN, { XDG_CURRENT_DESKTOP: 'X-Cinnamon' }, m)
  assert.deepEqual(m.of('gsettings'), [
    ['set', 'org.cinnamon.desktop.background', 'picture-options', "'zoom'"],
    ['set', 'org.cinnamon.desktop.background', 'picture-uri', `'file://${PLAIN}'`],
  ])
})

test('MATE takes a file name and escapes it', async () => {
  const m = fake({ gsettings: '' })
  await onLinux("/a/it's \\ here.png", { XDG_CURRENT_DESKTOP: 'MATE' }, m)
  assert.deepEqual(m.of('gsettings').at(-1), ['set', 'org.mate.background', 'picture-filename', "'/a/it\\'s \\\\ here.png'"])
})

describe('KDE Plasma', () => {
  const env = { XDG_CURRENT_DESKTOP: 'KDE' }

  test('uses its own tool first', async () => {
    const m = fake({ 'plasma-apply-wallpaperimage': '' })
    await onLinux('/home/Zoë B/日本.png', env, m)
    assert.deepEqual(m.calls.map((c) => [c.command, c.args]), [['plasma-apply-wallpaperimage', ['/home/Zoë B/日本.png']]])
  })

  test('falls back to a script that reaches every desktop', async () => {
    const m = fake({ qdbus: '' })
    await onLinux(TRICKY, env, m)
    const script = m.of('qdbus')[0].at(-1)
    const desktops = [1, 2].map(() => ({ config: {}, writeConfig(k, v) { this.config[k] = v } }))
    new Function('desktops', script)(() => desktops)
    for (const d of desktops) {
      assert.equal(fileURLToPath(d.config.Image, { windows: false }), TRICKY)
      assert.equal(d.config.FillMode, 2)
      assert.equal(d.wallpaperPlugin, 'org.kde.image')
    }
  })

  test('falls back to dbus-send without qdbus', async () => {
    const m = fake({ 'dbus-send': '' })
    await onLinux(PLAIN, env, m)
    assert.match(m.of('dbus-send')[0].at(-1), /^string:for /)
  })
})

describe('XFCE', () => {
  const list = '/backdrop/screen0/monitorDP-1/workspace0/last-image\n/backdrop/screen0/monitorDP-1/workspace1/last-image\n/backdrop/screen0/monitorDP-1/workspace0/color-style\n/desktop-icons/style\n'
  const images = (m) => m.of('xfconf-query').filter((a) => a.includes('string')).map((a) => [a[a.indexOf('-p') + 1], a.at(-1)])

  test('sets every last-image property and new monitors', async () => {
    const m = fake({ 'xfconf-query': (a) => (a.includes('-l') ? list : ''), xrandr: 'DP-1 connected primary 1x1\nHDMI-1 connected 1x1\nDP-2 disconnected\n' })
    await onLinux(TRICKY, { XDG_CURRENT_DESKTOP: 'XFCE' }, m)
    assert.deepEqual(images(m), [
      ['/backdrop/screen0/monitorDP-1/workspace0/last-image', TRICKY],
      ['/backdrop/screen0/monitorDP-1/workspace1/last-image', TRICKY],
      ['/backdrop/screen0/monitorHDMI-1/workspace0/last-image', TRICKY],
      ['/backdrop/screen0/monitorHDMI-1/workspace1/last-image', TRICKY],
    ])
  })

  test('does without xrandr', async () => {
    const m = fake({ 'xfconf-query': (a) => (a.includes('-l') ? list : '') })
    await onLinux(PLAIN, { XDG_CURRENT_DESKTOP: 'XFCE' }, m)
    assert.equal(images(m).length, 2)
  })

  test('fails when there is nothing to set', async () => {
    await assert.rejects(onLinux(PLAIN, { XDG_CURRENT_DESKTOP: 'XFCE' }, fake({ 'xfconf-query': '' })), /Use Save/)
  })
})

test('LXQt and LXDE', async () => {
  const qt = fake({ 'pcmanfm-qt': '' })
  await onLinux(TRICKY, { XDG_CURRENT_DESKTOP: 'LXQt' }, qt)
  assert.deepEqual(qt.of('pcmanfm-qt'), [[`--set-wallpaper=${TRICKY}`, '--wallpaper-mode=zoom']])
  const gtk = fake({ pcmanfm: '' })
  await onLinux(TRICKY, { XDG_CURRENT_DESKTOP: 'LXDE' }, gtk)
  assert.deepEqual(gtk.of('pcmanfm'), [[`--set-wallpaper=${TRICKY}`, '--wallpaper-mode=crop']])
})

describe('wlroots and Hyprland', () => {
  const swayEnv = { XDG_CURRENT_DESKTOP: 'sway', SWAYSOCK: '/run/s', WAYLAND_DISPLAY: 'wayland-1' }
  const hyprEnv = { XDG_CURRENT_DESKTOP: 'Hyprland', HYPRLAND_INSTANCE_SIGNATURE: 'x', WAYLAND_DISPLAY: 'wayland-1' }

  test('sway sets every output itself', async () => {
    const m = fake({ swaymsg: '' })
    await onLinux('/home/Zoë B/日本.png', swayEnv, m)
    assert.deepEqual(m.of('swaymsg'), [['output', '*', 'bg', '"/home/Zoë B/日本.png"', 'fill']])
  })

  test('sway never sees a path that it would expand', async () => {
    const m = fake({ swaymsg: '', swaybg: '', pgrep: '41\n42\n', kill: '' })
    await onLinux(TRICKY, swayEnv, m)
    assert.deepEqual(m.of('swaymsg'), [])
    const started = m.calls.find((c) => c.command === 'swaybg')
    assert.deepEqual(started.args, ['-m', 'fill', '-i', TRICKY])
    assert.equal(started.background, true)
    assert.deepEqual(m.of('kill'), [['41', '42']])
  })

  test('swww under either name', async () => {
    for (const tool of ['swww', 'awww']) {
      const m = fake({ [tool]: '' })
      await onLinux(TRICKY, hyprEnv, m)
      assert.deepEqual(m.of(tool), [['img', '--resize', 'crop', TRICKY]])
    }
  })

  test('hyprpaper', async () => {
    const m = fake({ hyprctl: 'ok' })
    await onLinux(TRICKY, hyprEnv, m)
    assert.deepEqual(m.of('hyprctl'), [['hyprpaper', 'preload', TRICKY], ['hyprpaper', 'wallpaper', `,${TRICKY}`]])
  })

  test('notices hyprctl errors that exit with 0', async () => {
    const m = fake({ hyprctl: "Couldn't connect to hyprpaper", swaybg: '' })
    await onLinux(PLAIN, hyprEnv, m)
    assert.equal(m.of('swaybg').length, 1)
  })
})

test('feh on a bare X11 window manager', async () => {
  const m = fake({ feh: '' })
  await onLinux(TRICKY, { XDG_CURRENT_DESKTOP: 'i3', DISPLAY: ':0' }, m)
  assert.deepEqual(m.calls.map((c) => [c.command, c.args]), [['feh', ['--bg-fill', TRICKY]]])
})

test('AppImage library paths do not reach system tools', async () => {
  const m = fake({ gsettings: '' })
  await onLinux(PLAIN, {
    XDG_CURRENT_DESKTOP: 'GNOME', APPDIR: '/tmp/.mount_x', LD_LIBRARY_PATH: '/tmp/.mount_x/usr/lib', PATH: '/tmp/.mount_x/usr/sbin:/usr/bin',
  }, m)
  assert.equal(m.calls[0].env.LD_LIBRARY_PATH, undefined)
  assert.equal(m.calls[0].env.PATH, '/usr/bin')
})

test('says what to do when nothing works', async () => {
  await assert.rejects(onLinux(PLAIN, {}, fake()), /Use Save/)
  await assert.rejects(onLinux(PLAIN, { XDG_CURRENT_DESKTOP: 'GNOME' }, fake()), /Use Save/)
  await assert.rejects(setWallpaper(PLAIN, { platform: 'freebsd', env: {}, run: fake().run }), /Use Save/)
  await assert.rejects(setWallpaper('relative.png', { platform: 'linux', env: {}, run: fake().run }), /could not be found/)
})

describe('running real programs', { skip: process.platform === 'win32' }, () => {
  test('hands arguments over untouched', async () => {
    const { stdout } = await runCommand(process.execPath, ['-e', 'console.log(process.argv[1])', TRICKY])
    assert.equal(stdout.trimEnd(), TRICKY)
  })
  test('rejects when a background program stops at once', async () => {
    await assert.rejects(runCommand(process.execPath, ['-e', 'process.exit(3)'], { background: true }), /code 3/)
    await assert.rejects(runCommand('no-such-program', [], { background: true }), /ENOENT/)
  })
})

// nativeImage only exists inside Electron, so this part runs there. It needs a display, or xvfb-run.
describe('fitting pictures to the screen', () => {
  let electron = null
  try { electron = createRequire(import.meta.url)('electron') } catch {}
  const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
  const canRun = electron && existsSync(electron) && (!xvfb || ['/usr/bin/xvfb-run', '/usr/local/bin/xvfb-run'].some(existsSync))
  for (const scale of ['1', '2']) {
    test(`at display scale ${scale}`, { skip: !canRun }, () => {
      const args = ['--no-sandbox', `--force-device-scale-factor=${scale}`, fileURLToPath(new URL('./fixtures/image-check.mjs', import.meta.url))]
      const [command, all] = xvfb ? ['xvfb-run', ['-a', electron, ...args]] : [electron, args]
      const env = { ...process.env }
      delete env.ELECTRON_RUN_AS_NODE
      const out = execFileSync(command, all, { env, encoding: 'utf8', timeout: 90_000, stdio: ['ignore', 'pipe', 'pipe'] })
      assert.match(out, /image checks passed/)
    })
  }
})
