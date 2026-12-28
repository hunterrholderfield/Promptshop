// The free picture maker that runs on the user's own computer.
// stable-diffusion.cpp (a small native program) runs Z-Image-Turbo. Everything lives in one folder:
//   models/   weights      engine/<id>/   program files      tmp/   one folder per picture, removed after
import { spawn } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ENGINES, MODEL, WEIGHTS } from './manifest.js';
import { download, sizeOf } from './download.js';
import { unzip } from './unzip.js';
import { ProviderError } from '../providers/errors.js';

const GB = 1e9;
const MIN_RAM = 7 * 2 ** 30; // an "8 GB" computer reports a little less than 8
const SPARE_DISK = 1.5 * GB; // room to unpack the engine, plus some air
export const STEPS = 8;
export const EDIT_STRENGTH = 0.55;

const real = () => ({
  dir: null,
  fetch: (...a) => globalThis.fetch(...a),
  platform: process.platform,
  arch: process.arch,
  release: os.release(),
  cpuModel: os.cpus()[0]?.model ?? '',
  totalmem: os.totalmem(),
  glibc: process.platform === 'linux' ? process.report?.getReport?.().header.glibcVersionRuntime : undefined,
  systemRoot: process.env.SystemRoot ?? 'C:\\Windows',
  exists: existsSync,
  freeDisk: async (dir) => { const s = await statfs(dir); return s.bavail * s.bsize; },
  weights: WEIGHTS,
  engines: ENGINES,
});
let env;

/** `dir` is required. `fetch` may be Electron's net.fetch, so downloads follow the system proxy. The rest is for tests. */
export function configure(options) {
  env = { ...real(), ...options };
  picked = null;
}

const need = () => {
  if (!env?.dir) throw new Error('The local engine has no folder yet.');
  return env;
};

// ---------- what this computer can run

const newer = (version, min) => {
  const [a, b] = [version, min].map((v) => String(v).split('.').map(Number));
  return a[0] !== b[0] ? a[0] > b[0] : (a[1] ?? 0) >= (b[1] ?? 0);
};

/** -> { engines } or { reason } */
export function platformSupport(e = need()) {
  const { platform, arch } = e;
  if (platform === 'darwin') {
    // An Intel build of the app running on Apple silicon still sees an Apple processor.
    if (arch !== 'arm64' && !/apple/i.test(e.cpuModel)) {
      return { reason: 'Painting on this computer needs a Mac with Apple silicon (M1 or later). Connect an image service instead.' };
    }
    const kernel = parseInt(e.release, 10); // macOS 15 is Darwin 24, macOS 26 is Darwin 25
    if (kernel < 24) return { reason: 'Painting on this computer needs macOS 15 or later. Update macOS, or connect an image service instead.' };
    return { engines: e.engines[kernel >= 25 ? 'darwin-arm64-26' : 'darwin-arm64-15'] };
  }
  const engines = e.engines[`${platform}-${arch}`];
  if (!engines) return { reason: 'There is no version of the picture maker for this type of processor yet. Connect an image service instead.' };
  if (platform === 'linux' && !newer(e.glibc ?? '0', '2.38')) {
    return { reason: 'Painting on this computer needs a newer Linux, such as Ubuntu 24.04, Debian 13 or Fedora 39. Connect an image service instead.' };
  }
  if (platform === 'win32') {
    const missing = ['vcruntime140_1.dll', 'msvcp140.dll', 'msvcp140_codecvt_ids.dll', 'vcomp140.dll']
      .some((dll) => !e.exists(path.win32.join(e.systemRoot, 'System32', dll)));
    if (missing) {
      return { reason: 'Windows is missing the free Microsoft Visual C++ runtime. Install it from https://aka.ms/vs/17/release/vc_redist.x64.exe, then open this app again.' };
    }
  }
  return { engines };
}

// ---------- files

const modelPath = (w) => path.join(need().dir, 'models', w.file);
const engineDir = (spec) => path.join(need().dir, 'engine', spec.id);
const zipPath = (spec) => path.join(need().dir, 'engine', spec.file);
const binary = (spec) => path.join(engineDir(spec), need().platform === 'win32' ? 'sd-cli.exe' : 'sd-cli');

/** Bytes on disk for one item, counting a half-finished download. */
async function have(target, size) {
  return Math.min(size, Math.max(await sizeOf(target), await sizeOf(`${target}.part`)));
}

async function inventory(engines) {
  const items = [
    ...engines.map((spec) => ({ ...spec, spec, target: zipPath(spec) })),
    ...Object.values(need().weights).map((w) => ({ ...w, target: modelPath(w) })),
  ];
  for (const it of items) {
    // An engine folder appears in one rename after a full unpack, so its presence means it is complete.
    it.ready = it.spec ? existsSync(binary(it.spec)) : await sizeOf(it.target) === it.size;
    it.have = it.ready ? it.size : await have(it.target, it.size);
  }
  return items;
}

const gb = (n) => (n / GB).toFixed(n < 10 * GB ? 1 : 0);

export async function status() {
  const e = need();
  const { engines, reason } = platformSupport(e);
  const base = { supported: false, installed: false, bytesNeeded: 0, bytesHave: 0, model: MODEL.name };
  if (!engines) return { ...base, reason };
  const items = await inventory(engines);
  const sizes = {
    installed: items.every((i) => i.ready),
    bytesNeeded: items.reduce((n, i) => n + i.size, 0),
    bytesHave: items.reduce((n, i) => n + i.have, 0),
  };
  if (e.totalmem < MIN_RAM) {
    return { ...base, ...sizes, reason: `Painting on this computer needs at least 8 GB of memory, and this one has ${gb(e.totalmem)} GB. Connect an image service instead.` };
  }
  if (!sizes.installed) {
    await mkdir(e.dir, { recursive: true });
    const wanted = sizes.bytesNeeded - sizes.bytesHave + SPARE_DISK;
    const free = await e.freeDisk(e.dir).catch(() => Infinity);
    if (free < wanted) {
      return { ...base, ...sizes, reason: `Not enough free disk space. The picture maker needs ${gb(wanted)} GB, and ${gb(free)} GB is free.` };
    }
  }
  return { ...base, ...sizes, supported: true };
}

// ---------- install and remove

let installing = null;

/** Progress is for the whole install: done and total count every file. */
export async function install({ onProgress = () => {}, signal } = {}) {
  if (installing) throw new Error('The picture maker is already being downloaded.');
  installing = (async () => {
    const e = need();
    const s = await status();
    if (!s.supported) throw new Error(s.reason);
    const items = await inventory(platformSupport(e).engines);
    const total = s.bytesNeeded;
    let last = 0;
    const report = (file, force) => {
      const now = Date.now();
      if (!force && now - last < 200) return;
      last = now;
      onProgress({ file, done: items.reduce((n, i) => n + i.have, 0), total });
    };
    for (const it of items) {
      signal?.throwIfAborted();
      if (it.ready) continue;
      report(it.label, true);
      await download(it, it.target, {
        fetch: e.fetch, signal, retryMs: e.retryMs,
        onBytes: (n) => { it.have = n; report(it.label, n === it.size); },
      });
      if (it.spec) await unpack(it.spec);
    }
    picked = null;
    report('Ready', true);
  })();
  try {
    await installing;
  } catch (e) {
    if (signal?.aborted) throw Object.assign(new Error('Download stopped. It will carry on from here next time.', { cause: e }), { code: 'aborted' });
    throw e;
  } finally {
    installing = null;
  }
}

async function unpack(spec) {
  const zip = zipPath(spec);
  const fresh = `${engineDir(spec)}.new`;
  await rm(fresh, { recursive: true, force: true });
  // The web server program and its start scripts are not needed.
  await unzip(await readFile(zip), fresh, (name) => !/^(sd-server|start-server)/.test(name));
  await rm(engineDir(spec), { recursive: true, force: true });
  await rename(fresh, engineDir(spec));
  await rm(zip, { force: true });
}

export async function remove() {
  if (installing) throw new Error('Stop the download first.');
  stop();
  await Promise.allSettled([...running].map((r) => r.closed));
  for (const sub of ['models', 'engine', 'tmp']) {
    await rm(path.join(need().dir, sub), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  picked = null;
}

// ---------- running the engine

const running = new Set();

export function stop() {
  for (const r of running) r.kill();
}
process.on('exit', stop);

/** Runs the engine with no shell. -> { code, signal, tail, spawnError } */
function run(spec, args, { signal, onText = () => {}, timeout } = {}) {
  return new Promise((resolve) => {
    let tail = '';
    let settled = false;
    // Paths are passed relative to the folder, so accents in a user name cannot trip the engine up.
    const child = spawn(binary(spec), args, { cwd: need().dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const entry = { kill: () => { entry.killed = true; child.kill('SIGKILL'); } };
    entry.closed = new Promise((r) => { entry.done = r; });
    running.add(entry);
    const timer = timeout && setTimeout(entry.kill, timeout);
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', entry.kill);
      running.delete(entry);
      entry.done();
      resolve({ ...result, tail, killed: Boolean(entry.killed) });
    };
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text) => { tail = (tail + text).slice(-20_000); onText(text); });
    }
    child.on('error', (spawnError) => finish({ code: null, spawnError }));
    child.on('close', (code, sig) => finish({ code, signal: sig }));
    if (signal?.aborted) entry.kill();
    else signal?.addEventListener('abort', entry.kill, { once: true });
  });
}

/** "Vulkan0<TAB>NVIDIA GeForce RTX 4060" -> the real graphics devices only. */
export function parseDevices(text) {
  return text.split(/\r?\n/)
    .map((line) => /^(\S+)\t(.*)$/.exec(line))
    .filter((m) => m && !/^(cpu|blas|accelerate)/i.test(m[1]) && !/llvmpipe|lavapipe|swiftshader|software|basic render/i.test(m[2]))
    .map((m) => ({ id: m[1], name: m[2].trim() }));
}

let picked = null;

/** Ways to paint on this computer, best first: [{ spec, gpu }]. */
async function attempts(signal) {
  if (picked) return picked;
  const { engines, reason } = platformSupport();
  if (!engines) throw fail('unsupported', reason);
  const list = [];
  let last;
  for (const spec of engines) {
    const r = await run(spec, ['--list-devices'], { signal, timeout: 60_000 });
    signal?.throwIfAborted();
    last = r;
    if (r.code !== 0) continue; // for example the Vulkan build on a computer with no Vulkan driver
    if (spec.gpu && parseDevices(r.tail).length) list.push({ spec, gpu: true });
    if (!spec.gpu || engines.length === 1) list.push({ spec, gpu: false });
  }
  if (!list.length) throw explain(last);
  return (picked = list);
}

/** Largest good size near the screen's shape: about 2 megapixels, 1.5 with less memory, 1 on the processor alone. */
export function chooseSize(width, height, { totalmem, gpu }) {
  const shape = Math.min(3, Math.max(1 / 3, width / height || 16 / 9));
  const pixels = !gpu ? 1.05e6 : totalmem >= 12 * 2 ** 30 ? 2.09e6 : 1.5e6;
  let best;
  for (let w = 512; w <= 3072; w += 16) {
    const h = Math.round(w / shape / 16) * 16;
    if (h < 512) continue;
    // Shape matters most, because anything off is cropped away. Then how near we are to the wanted size.
    const score = Math.abs(Math.log(w / h / shape)) * 4 + Math.abs(Math.log((w * h) / pixels));
    if (!best || score < best.score) best = { width: w, height: h, score };
  }
  return { width: best.width, height: best.height };
}

/** The engine reads brackets, <...> and BREAK as commands. People write them as plain text. */
export function plainPrompt(text) {
  return text
    .replace(/<\|[^|]*\|>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\\/g, '/')
    .replace(/[()[\]]/g, '\\$&')
    .replace(/\bBREAK\b/g, 'break')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Feeds on raw engine output, calls onStatus with plain sentences. */
export function progressReader(onStatus, { steps = STEPS, slow = false } = {}) {
  let buffer = '';
  let said = '';
  let phase = 'load'; // then 'paint', then 'decode', whose tiles are counted with the same kind of bar
  const say = (text) => { if (text !== said) onStatus(said = text); };
  return (text) => {
    buffer += text;
    const lines = buffer.split(/[\r\n]+/);
    buffer = lines.pop();
    for (const line of [...lines, buffer]) {
      if (phase === 'load' && /sampling (started|using)/i.test(line)) {
        phase = 'paint';
        steps = Number(/steps=(\d+)/.exec(line)?.[1]) || steps; // an edit takes fewer
        say(`Painting, step 1 of ${steps}`);
      }
      if (phase !== 'paint') continue;
      const m = /(\d+)\/(\d+)\s+-\s+([\d.]+)\s*(s\/it|it\/s)/.exec(line);
      if (m && Number(m[2]) === steps) {
        const step = Number(m[1]);
        const each = m[4] === 's/it' ? Number(m[3]) : 1 / Number(m[3]);
        const minutes = Math.ceil(((steps - step) * each) / 60);
        if (step >= steps) { phase = 'decode'; say('Developing the picture'); } else say(`Painting, step ${step + 1} of ${steps}${slow && step && minutes > 1 ? `, about ${minutes} minutes left` : ''}`);
      }
    }
  };
}

function fail(code, message, cause) {
  return new ProviderError(code, message, { cause });
}

/** Turns the end of the engine's log into one plain sentence. */
export function explain({ tail = '', code, signal, spawnError } = {}) {
  const detail = new Error(`engine exit ${code ?? signal ?? spawnError?.code}\n${tail.slice(-3000)}`);
  if (/out of memory|failed to allocate|alloc(ation)? (of .* )?failed|bad_alloc|OutOfDeviceMemory|OutOfHostMemory|insufficient memory|cannot fit/i.test(tail) || signal === 'SIGKILL') {
    return fail('failed', 'Your computer ran out of memory while painting. Close some other apps and try again.', detail);
  }
  if (spawnError?.code === 'ENOENT') return fail('failed', 'The picture maker is missing some files. Remove it and download it again.', detail);
  if (['EACCES', 'EPERM'].includes(spawnError?.code)) return fail('failed', 'Your computer blocked the picture maker. Allow it in your security software and try again.', detail);
  if (code === 0xc0000135 || /error while loading shared libraries|Library not loaded/i.test(tail)) {
    return fail('failed', 'The picture maker could not start because a system library is missing. Update your system and try again.', detail);
  }
  if (code === 0xc000001d || signal === 'SIGILL') return fail('unsupported', 'This processor is too old for the picture maker. Connect an image service instead.', detail);
  if (/DeviceLost|device lost/i.test(tail)) return fail('failed', 'The graphics card stopped responding. Update its driver and try again.', detail);
  if (/no space left|failed to save|save.*failed/i.test(tail)) return fail('failed', 'The picture could not be saved. Check that the disk is not full.', detail);
  if (/failed to (load|open|read)|(load|open).*failed|invalid gguf/i.test(tail)) return fail('failed', 'A picture maker file looks damaged. Remove it and download it again.', detail);
  return fail('failed', 'The picture maker stopped unexpectedly. Try again.', detail);
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

async function paint(_creds, { prompt, source, width, height, signal, onStatus = () => {} }) {
  const e = need();
  const id = randomUUID();
  const work = path.join(e.dir, 'tmp', id);
  try {
    signal?.throwIfAborted();
    if (!(await status()).installed) throw fail('unsupported', 'The picture maker is not downloaded yet.');
    if (!plainPrompt(prompt ?? '')) throw fail('failed', 'Describe the picture first.');
    onStatus('Getting the picture maker ready');
    const ways = await attempts(signal);
    // Leftovers from a crash. Only one picture is painted at a time.
    if (!running.size) await rm(path.join(e.dir, 'tmp'), { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    await writeFile(path.join(work, 'prompt.txt'), plainPrompt(prompt));
    const init = source && (source.mime === 'image/png' ? 'in.png' : 'in.jpg');
    if (init) await writeFile(path.join(work, init), source.data);
    const seed = randomInt(2 ** 31 - 1);

    let error;
    for (const [i, { spec, gpu }] of ways.entries()) {
      if (i) onStatus('The graphics card could not finish this. Trying again on the processor, which is slower');
      const size = chooseSize(width, height, { totalmem: e.totalmem, gpu });
      const r = await run(spec, engineArgs(spec, { gpu, seed, init, ...size, rel: `tmp/${id}` }), {
        signal,
        onText: progressReader(onStatus, { slow: !gpu }),
      });
      signal?.throwIfAborted();
      if (r.killed) throw fail('aborted', 'Stopped.');
      const data = await readFile(path.join(work, 'out.png')).catch(() => null);
      if (r.code === 0 && data?.subarray(0, 4).equals(PNG)) return { data, mime: 'image/png' };
      error = explain(r);
    }
    throw error;
  } catch (err) {
    if (signal?.aborted) throw fail('aborted', 'Stopped.', err);
    if (err instanceof ProviderError) throw err;
    if (err.code === 'ENOSPC') throw fail('failed', 'The disk is full. Free some space and try again.', err);
    throw fail('failed', 'The picture maker could not finish. Try again.', err);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

export function engineArgs(spec, { gpu, seed, init, width, height, rel }) {
  const w = need().weights;
  const tile = (gpu ? 768 : 512) / spec.tileUnit;
  return [
    '--diffusion-model', `models/${w.diffusion.file}`,
    '--llm', `models/${w.encoder.file}`,
    '--vae', `models/${w.vae.file}`,
    '--prompt-file', `${rel}/prompt.txt`,
    '--output', `${rel}/out.png`,
    '--width', String(width), '--height', String(height),
    // An edit starts from the picture partly turned to noise. More strength follows the change better but moves more of the scene.
    ...(init ? ['--init-img', `${rel}/${init}`, '--strength', String(EDIT_STRENGTH)] : []),
    '--steps', String(STEPS), '--cfg-scale', '1', '--sampling-method', 'euler',
    '--seed', String(seed),
    '--vae-tiling', '--vae-tile-size', `${tile}x${tile}`,
    '--disable-image-metadata',
    // Mapping the files keeps the weights out of the app's own memory: 2 GB instead of 7 GB, at the same speed.
    ...(gpu ? [] : ['--backend', 'cpu', '--mmap']),
    ...(spec.args ?? []),
  ];
}

export const localProvider = {
  id: 'local',
  name: 'This computer',
  tagline: 'Free and private. Paints on your own computer after one download.',
  auth: 'local',
  can: { direct: false, paint: true },
  redraws: true, // its model paints from a full description, it does not follow instructions about a picture
  async verify() {
    const s = await status();
    if (!s.installed) throw fail('unsupported', s.reason ?? 'The picture maker is not downloaded yet.');
    return { directModels: [], paintModels: [{ ...MODEL }] };
  },
  paint,
};
