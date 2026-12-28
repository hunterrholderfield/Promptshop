import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import os from 'node:os';
import path from 'node:path';
import {
  chooseSize, configure, engineArgs, explain, install, localProvider, parseDevices, plainPrompt,
  platformSupport, progressReader, remove, status, stop,
} from '../src/local/index.js';
import { ENGINES, WEIGHTS } from '../src/local/manifest.js';
import { safeName, unzip } from '../src/local/unzip.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const noWindows = { skip: process.platform === 'win32' && 'the fake engine is a Unix script' };

function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data, mode = 0o100755, crc } of files) {
    const body = deflateRawSync(data);
    const n = Buffer.from(name);
    const sum = crc ?? crc32(data);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(sum, 14);
    l.writeUInt32LE(body.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(sum, 16);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE((mode << 16) >>> 0, 38); c.writeUInt32LE(offset, 42);
    locals.push(l, n, body); central.push(c, n);
    offset += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// Behaves like sd-cli. The first line of the prompt picks what happens.
const engineScript = (device) => `#!${process.execPath}
const fs = require('node:fs');
const a = process.argv.slice(2);
const at = (k) => a[a.indexOf(k) + 1];
if (a.includes('--list-devices')) { console.log(${JSON.stringify(device)}); console.log('CPU\\tSome CPU'); process.exit(0); }
fs.writeFileSync('last-args.json', JSON.stringify(a));
fs.appendFileSync('runs.txt', a.includes('cpu') ? 'cpu\\n' : 'gpu\\n');
const prompt = fs.readFileSync(at('--prompt-file'), 'utf8');
if (prompt.startsWith('oom') || (prompt.startsWith('gpufail') && !a.includes('cpu'))) {
  console.error('ggml_vulkan: vk::Device::allocateMemory: ErrorOutOfDeviceMemory'); process.exit(1);
}
console.log('[I] sampling started: method=euler, steps=8');
process.stdout.write('\\r  |====>    | 1/8 -  1.00s/it - ETA 00:07\\x1b[K');
if (prompt.startsWith('hang')) setInterval(() => {}, 1000);
else {
  for (let i = 2; i <= 8; i++) process.stdout.write('\\r  |====>    | ' + i + '/8 -  2.50it/s\\x1b[K');
  fs.writeFileSync(at('--output'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
}
`;

let dir; let server; let base; let files; let requests; let behave;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'local-engine-'));
  requests = [];
  behave = null;
  files = {};
  server = createServer((req, res) => {
    const name = req.url.slice(1);
    requests.push({ name, range: req.headers.range });
    if (behave?.(name, req, res)) return;
    const data = files[name];
    const m = /^bytes=(\d+)-$/.exec(req.headers.range ?? '');
    if (!m) { res.writeHead(200, { 'content-length': data.length }); res.end(data); return; }
    const from = Number(m[1]);
    res.writeHead(206, { 'content-range': `bytes ${from}-${data.length - 1}/${data.length}` });
    res.end(data.subarray(from));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/`;
});

afterEach(async () => {
  stop();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await rm(dir, { recursive: true, force: true });
});

/** A full fake install: three small weights and two engine builds. */
function setup({ device = 'Vulkan0\tFast Card', ...options } = {}) {
  const item = (name, data) => {
    files[name] = data;
    return { file: name, label: name, url: base + name, size: data.length, sha256: sha(data) };
  };
  const build = (id, dev, gpu) => ({
    ...item(`${id}.zip`, zip([
      { name: 'sd-cli', data: Buffer.from(engineScript(dev)) },
      { name: 'sd-server', data: Buffer.from('unused') },
    ])), id, gpu, tileUnit: 1,
  });
  const engines = [build('vulkan', device, true), build('cpu', 'CPU\tSame', false)];
  const weights = {
    diffusion: item('d.gguf', Buffer.alloc(300_000, 'd')),
    encoder: item('e.gguf', Buffer.alloc(200_000, 'e')),
    vae: item('v.safetensors', Buffer.alloc(100_000, 'v')),
  };
  configure({
    dir, platform: 'linux', arch: 'x64', glibc: '2.39', totalmem: 16 * 2 ** 30, retryMs: 1,
    freeDisk: async () => 100e9, engines: { 'linux-x64': engines }, weights, ...options,
  });
  return { weights, engines };
}

const paint = (prompt, more = {}) => localProvider.paint({}, { prompt, width: 1920, height: 1080, ...more });
const isCode = (code) => (e) => e.name === 'ProviderError' && e.code === code && !/[\u2013\u2014]/.test(e.message);

// ---------- install

test('install downloads, checks, unpacks and reports one overall progress', async () => {
  setup();
  const before = await status();
  assert.equal(before.supported, true);
  assert.equal(before.installed, false);
  assert.equal(before.bytesHave, 0);
  const seen = [];
  await install({ onProgress: (p) => seen.push(p) });
  const after = await status();
  assert.equal(after.installed, true);
  assert.equal(after.bytesHave, after.bytesNeeded);
  assert.ok(seen.every((p, i) => p.total === after.bytesNeeded && (!i || p.done >= seen[i - 1].done)));
  assert.equal(seen.at(-1).done, after.bytesNeeded);
  assert.deepEqual(await readdir(path.join(dir, 'engine')), ['cpu', 'vulkan']);
  assert.deepEqual(await readdir(path.join(dir, 'engine', 'cpu')), ['sd-cli']); // no server program
  if (process.platform !== 'win32') assert.ok((await stat(path.join(dir, 'engine', 'cpu', 'sd-cli'))).mode & 0o100);
  requests.length = 0;
  await install();
  assert.equal(requests.length, 0); // nothing is fetched twice
});

test('a cut connection resumes from the .part file with Range', async () => {
  const { weights } = setup();
  let cuts = 0;
  behave = (name, req, res) => {
    if (name !== 'd.gguf' || cuts) return false;
    cuts++;
    res.writeHead(200, { 'content-length': files[name].length });
    res.write(files[name].subarray(0, 120_000), () => setTimeout(() => res.destroy(), 20));
    return true;
  };
  await install();
  const tries = requests.filter((r) => r.name === 'd.gguf');
  assert.equal(tries.length, 2);
  assert.equal(tries[0].range, undefined);
  const from = Number(/bytes=(\d+)-/.exec(tries[1].range)[1]);
  assert.ok(from > 0 && from <= 120_000);
  assert.equal(sha(await readFile(path.join(dir, 'models', 'd.gguf'))), weights.diffusion.sha256);
});

test('a server that ignores Range starts the file over instead of corrupting it', async () => {
  const { weights } = setup();
  await mkdir(path.join(dir, 'models'), { recursive: true });
  await writeFile(path.join(dir, 'models', 'd.gguf.part'), Buffer.alloc(50_000, 'x'));
  assert.equal((await status()).bytesHave, 50_000);
  behave = (name, req, res) => { res.writeHead(200); res.end(files[name]); return true; };
  await install();
  assert.equal(sha(await readFile(path.join(dir, 'models', 'd.gguf'))), weights.diffusion.sha256);
});

test('a file with the wrong hash is deleted and never installed', async () => {
  setup();
  const good = files['e.gguf'];
  files['e.gguf'] = Buffer.alloc(good.length, 'z');
  await assert.rejects(install(), /checksum/);
  assert.equal(existsSync(path.join(dir, 'models', 'e.gguf')), false);
  assert.equal(existsSync(path.join(dir, 'models', 'e.gguf.part')), false);
  assert.equal((await status()).installed, false);
  files['e.gguf'] = good;
  await install();
  assert.equal((await status()).installed, true);
});

test('gives up in plain words when the server keeps failing', async () => {
  setup();
  behave = (name, req, res) => { res.writeHead(503); res.end(); return true; };
  await assert.rejects(install(), /Check your internet connection/);
});

test('cancel stops the download and keeps what arrived', async () => {
  setup();
  behave = (name, req, res) => {
    if (name !== 'd.gguf' || req.headers.range) return false;
    res.writeHead(200, { 'content-length': files[name].length });
    res.write(files[name].subarray(0, 100_000)); // then silence
    return true;
  };
  const stopIt = new AbortController();
  const p = install({ signal: stopIt.signal });
  setTimeout(() => stopIt.abort(), 400);
  const began = Date.now();
  await assert.rejects(p, (e) => e.code === 'aborted');
  assert.ok(Date.now() - began < 5000); // at once, not after the stall timeout
  assert.ok((await stat(path.join(dir, 'models', 'd.gguf.part'))).size > 0);
  await install();
  assert.match(requests.filter((r) => r.name === 'd.gguf').at(-1).range, /^bytes=\d+-$/);
  assert.equal((await status()).installed, true);
});

test('remove deletes only its own folders', async () => {
  setup();
  await install();
  await writeFile(path.join(dir, 'mine.txt'), 'keep');
  await remove();
  assert.deepEqual(await readdir(dir), ['mine.txt']);
  assert.equal((await status()).installed, false);
});

// ---------- zip safety

test('an archive that reaches outside its folder writes nothing', async () => {
  const out = path.join(dir, 'x', 'y');
  for (const name of ['../evil', 'a/../../evil', '/etc/evil', 'C:evil', '..\\evil']) {
    await assert.rejects(unzip(zip([{ name: 'ok', data: Buffer.from('ok') }, { name, data: Buffer.from('no') }]), out), /unsafe/);
  }
  await assert.rejects(unzip(zip([{ name: 'link', data: Buffer.from('/etc'), mode: 0o120777 }]), out), /unsafe/);
  assert.equal(existsSync(out), false);
  await assert.rejects(unzip(zip([{ name: 'ok', data: Buffer.from('ok'), crc: 1 }]), out), /checksum/);
  assert.equal(safeName('a/b.so.1'), 'a/b.so.1');
});

// ---------- support

test('says plainly why a computer cannot paint', async () => {
  setup();
  const on = (o) => platformSupport({ engines: ENGINES, exists: () => true, systemRoot: 'C:\\Windows', cpuModel: 'Intel', ...o });
  assert.match(on({ platform: 'darwin', arch: 'x64', release: '25.1.0' }).reason, /Apple silicon/);
  assert.match(on({ platform: 'darwin', arch: 'arm64', release: '23.6.0' }).reason, /macOS 15/);
  assert.match(on({ platform: 'darwin', arch: 'arm64', release: '24.6.0' }).engines[0].file, /macOS-15/);
  assert.match(on({ platform: 'darwin', arch: 'x64', cpuModel: 'VirtualApple @ 2.50GHz', release: '25.1.0' }).engines[0].file, /macOS-26/);
  assert.match(on({ platform: 'linux', arch: 'x64', glibc: '2.35' }).reason, /newer Linux/);
  assert.equal(on({ platform: 'linux', arch: 'x64', glibc: '2.39' }).engines.length, 2);
  assert.match(on({ platform: 'linux', arch: 'arm64', glibc: '2.39' }).reason, /processor/);
  assert.match(on({ platform: 'win32', arch: 'x64', exists: () => false }).reason, /Visual C\+\+/);
  assert.equal(on({ platform: 'win32', arch: 'x64' }).engines.length, 2);

  setup({ totalmem: 4e9 });
  assert.match((await status()).reason, /8 GB of memory, and this one has 4\.0 GB/);
  setup({ freeDisk: async () => 1e9 });
  const s = await status();
  assert.equal(s.supported, false);
  assert.match(s.reason, /1\.0 GB is free/);
  await assert.rejects(install(), /disk space/);
});

test('every download is pinned to an exact version, size and hash', () => {
  for (const f of [...Object.values(WEIGHTS), ...Object.values(ENGINES).flat()]) {
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(Number.isInteger(f.size) && f.size > 1e7);
    assert.match(f.url, /^https:\/\/(huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\/|github\.com\/.+\/releases\/download\/master-\d+-[0-9a-f]{7}\/)/);
  }
});

// ---------- small pure parts

test('size follows the shape of the screen, the memory and the hardware', () => {
  const big = { totalmem: 32 * 2 ** 30, gpu: true };
  for (const [w, h] of [[1920, 1080], [2560, 1440], [3840, 2160], [2560, 1600], [3440, 1440], [1080, 1920], [3024, 1964]]) {
    for (const how of [big, { ...big, totalmem: 8 * 2 ** 30 }, { ...big, gpu: false }]) {
      const s = chooseSize(w, h, how);
      assert.ok(s.width % 16 === 0 && s.height % 16 === 0);
      assert.ok(Math.abs(s.width / s.height / (w / h) - 1) < 0.02, `${w}x${h} -> ${s.width}x${s.height}`);
    }
  }
  const area = (o) => { const s = chooseSize(3840, 2160, o); return s.width * s.height / 1e6; };
  assert.ok(Math.abs(area(big) - 2.09) < 0.15);
  assert.ok(Math.abs(area({ ...big, totalmem: 8 * 2 ** 30 }) - 1.5) < 0.15);
  assert.ok(Math.abs(area({ ...big, gpu: false }) - 1.05) < 0.12);
});

test('progress lines become plain sentences, across broken chunks', () => {
  const said = [];
  const read = progressReader((m) => said.push(m), { slow: true });
  read('  |####| 8/8 -   2.94GB/s\n'); // loading files
  read('[I] sampling started: method=euler, steps=8\n');
  read('\r  |=> | 1/8 -  60.0');
  read('0s/it - ETA 07:00\x1b[K');
  read('\r  |=> | 2/8 -  30.00s/it\x1b[K');
  read('\r  |=> | 7/8 -  30.00s/it\x1b[K\r  |=>| 8/8 - 30.00s/it\x1b[K\n');
  read('  |=> | 3/8 -  2.00s/it\n'); // decoder tiles
  assert.deepEqual(said, [
    'Painting, step 1 of 8',
    'Painting, step 2 of 8, about 7 minutes left',
    'Painting, step 3 of 8, about 3 minutes left',
    'Painting, step 8 of 8',
    'Developing the picture',
  ]);
});

test('an edit counts its own, fewer steps', () => {
  const said = [];
  const read = progressReader((m) => said.push(m));
  read('  |==| 2/2 -  8.99s/it\n'); // encoding the old picture
  read('[I] sampling started: method=euler, steps=6 --- sampling.cpp:59\n');
  read('\r  |=> | 1/6 -  2.00s/it\x1b[K\r  |=>| 6/6 - 2.00s/it\x1b[K\n');
  assert.deepEqual(said, ['Painting, step 1 of 6', 'Painting, step 2 of 6', 'Developing the picture']);
});

test('only real graphics devices count', () => {
  const list = parseDevices('load_backend: loaded\nVulkan0\tNVIDIA GeForce RTX 4060\r\nVulkan1\tllvmpipe (LLVM 17)\nCPU\tIntel\nBLAS\tAccelerate\n');
  assert.deepEqual(list, [{ id: 'Vulkan0', name: 'NVIDIA GeForce RTX 4060' }]);
});

test('prompt text cannot act as engine commands', () => {
  assert.equal(plainPrompt('a (red:1.4) [door]\n<lora:x:1> BREAK c:\\d'), 'a \\(red:1.4\\) \\[door\\] lora:x:1 break c:/d');
});

test('tile size is in the unit each engine release expects', () => {
  setup();
  const tile = (spec, gpu) => { const a = engineArgs(spec, { gpu, seed: 1, width: 1, height: 1, rel: 'tmp/x' }); return a[a.indexOf('--vae-tile-size') + 1]; };
  assert.equal(tile({ tileUnit: 1 }, true), '768x768');
  assert.equal(tile({ tileUnit: 8 }, true), '96x96');
});

// ---------- painting with the fake engine

test('an edit starts from the picture', noWindows, async () => {
  setup();
  await install();
  await paint('a lake in snow', { source: { data: Buffer.from('old picture'), mime: 'image/jpeg' } });
  const args = JSON.parse(await readFile(path.join(dir, 'last-args.json'), 'utf8'));
  assert.match(args[args.indexOf('--init-img') + 1], /^tmp\/.+\/in\.jpg$/);
  assert.equal(args[args.indexOf('--strength') + 1], '0.55');
  await paint('a lake');
  assert.ok(!JSON.parse(await readFile(path.join(dir, 'last-args.json'), 'utf8')).includes('--init-img'));
});

test('paints on the graphics card, reports steps, cleans up', noWindows, async () => {
  setup();
  await assert.rejects(paint('a lake'), isCode('unsupported')); // not downloaded yet
  await install();
  assert.deepEqual((await localProvider.verify()).paintModels, [{ id: 'z-image-turbo', name: 'Z-Image Turbo' }]);
  const said = [];
  const nasty = 'a lake "; touch hacked; $(touch hacked) `touch hacked`';
  const r = await paint(nasty, { onStatus: (m) => said.push(m) });
  assert.equal(r.mime, 'image/png');
  assert.equal(r.data[0], 0x89);
  assert.equal(said[0], 'Getting the picture maker ready');
  assert.ok(said.includes('Painting, step 3 of 8'));
  assert.equal(said.at(-1), 'Developing the picture');
  assert.equal(await readFile(path.join(dir, 'runs.txt'), 'utf8'), 'gpu\n');
  assert.deepEqual(await readdir(path.join(dir, 'tmp')), []);
  assert.equal(existsSync(path.join(dir, 'hacked')), false);
});

test('falls back to the processor when the graphics card fails', noWindows, async () => {
  setup();
  await install();
  const said = [];
  await paint('gpufail', { onStatus: (m) => said.push(m) });
  assert.equal(await readFile(path.join(dir, 'runs.txt'), 'utf8'), 'gpu\ncpu\n');
  assert.ok(said.some((m) => /on the processor/.test(m)));
});

test('uses the processor when the graphics build cannot start or has no card', noWindows, async () => {
  setup({ device: 'Vulkan0\tllvmpipe (LLVM)' });
  await install();
  await paint('a lake');
  assert.equal(await readFile(path.join(dir, 'runs.txt'), 'utf8'), 'cpu\n');

  setup();
  const cli = path.join(dir, 'engine', 'vulkan', 'sd-cli');
  await writeFile(cli, '#!/bin/sh\necho "error while loading shared libraries: libvulkan.so.1" >&2\nexit 127\n');
  await chmod(cli, 0o755);
  await paint('a lake');
  assert.equal(await readFile(path.join(dir, 'runs.txt'), 'utf8'), 'cpu\ncpu\n');
});

test('cancel kills the engine at once and cleans up', noWindows, async () => {
  setup();
  await install();
  const c = new AbortController();
  const p = paint('hang', { signal: c.signal, onStatus: (m) => { if (/step 2/.test(m)) c.abort(); } });
  await assert.rejects(p, isCode('aborted'));
  assert.deepEqual(await readdir(path.join(dir, 'tmp')), []);
  const again = paint('hang', { onStatus: (m) => { if (/step 2/.test(m)) stop(); } });
  await assert.rejects(again, isCode('aborted'));
});

test('running out of memory is explained', noWindows, async () => {
  setup();
  await install();
  await assert.rejects(paint('oom'), (e) => isCode('failed')(e) && /out of memory/.test(e.message));
  assert.match(explain({ code: null, signal: 'SIGKILL' }).message, /out of memory/);
  assert.match(explain({ code: 0xc0000135 }).message, /system library/);
  assert.match(explain({ code: 3, tail: 'whatever' }).message, /unexpectedly/);
});
