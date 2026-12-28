// Resumable, hash-checked download into `<target>.part`, then an atomic rename.
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const STALL_MS = 60_000;
const MAX_TRIES = 6; // in a row without a single new byte

export const sizeOf = (file) => stat(file).then((s) => s.size, () => 0);

export async function sha256File(file, signal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20, signal })) hash.update(chunk);
  return hash.digest('hex');
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', stop); };
  const stop = () => { done(); reject(signal.reason); };
  const t = setTimeout(() => { done(); resolve(); }, ms);
  signal?.addEventListener('abort', stop, { once: true });
});

/**
 * onBytes(n) gets the number of bytes of this file now on disk.
 * Throws Error with .code 'network' | 'corrupt' | 'disk', or the abort reason.
 */
export async function download({ url, size, sha256 }, target, { fetch = globalThis.fetch, signal, onBytes = () => {}, retryMs = 1000 } = {}) {
  if (await sizeOf(target) === size) { onBytes(size); return; }
  const part = `${target}.part`;
  await mkdir(path.dirname(target), { recursive: true });

  let tries = 0;
  let lastError;
  for (;;) {
    signal?.throwIfAborted();
    let have = await sizeOf(part);
    if (have > size) { await rm(part, { force: true }); have = 0; }
    onBytes(have);
    if (have === size) break;
    if (tries >= MAX_TRIES) {
      throw Object.assign(new Error('The download keeps getting interrupted. Check your internet connection and try again. It will carry on from where it stopped.', { cause: lastError }), { code: 'network' });
    }
    if (tries) await sleep(Math.min(30_000, retryMs * 2 ** (tries - 1)), signal);
    const before = have;
    try {
      have = await transfer(url, part, have, size, { fetch, signal, onBytes });
    } catch (e) {
      signal?.throwIfAborted();
      if (e.code === 'ENOSPC') throw Object.assign(new Error('The disk is full. Free some space and try again.', { cause: e }), { code: 'disk' });
      if (['EACCES', 'EPERM', 'EROFS'].includes(e.code)) throw Object.assign(new Error('The app is not allowed to write to its own folder.', { cause: e }), { code: 'disk' });
      lastError = e;
      have = await sizeOf(part);
    }
    tries = have > before ? 1 : tries + 1;
  }

  if (await sha256File(part, signal) !== sha256) {
    await rm(part, { force: true });
    throw Object.assign(new Error('A downloaded file did not match its checksum, so it was deleted. Try again.'), { code: 'corrupt' });
  }
  await rename(part, target);
}

async function transfer(url, part, have, size, { fetch, signal, onBytes }) {
  const stall = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stall.abort(new Error('stalled')), STALL_MS); };
  alive();
  let file;
  try {
    const res = await fetch(url, {
      headers: { 'accept-encoding': 'identity', ...(have ? { range: `bytes=${have}-` } : {}) },
      redirect: 'follow',
      signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
    });
    if (have && res.status === 206) {
      const from = /^bytes (\d+)-/.exec(res.headers.get('content-range') ?? '');
      if (!from || Number(from[1]) !== have) { await rm(part, { force: true }); throw new Error('wrong range'); }
    } else if (res.status === 200) {
      have = 0; // no resume support, or a fresh start
    } else {
      if (res.status === 416) await rm(part, { force: true });
      throw new Error(`HTTP ${res.status}`);
    }
    if (!res.body) throw new Error('empty reply');
    file = await open(part, have ? 'a' : 'w');
    for await (const chunk of res.body) {
      if (have + chunk.length > size) { await file.truncate(0); throw new Error('longer than expected'); }
      await file.writeFile(chunk);
      have += chunk.length;
      alive();
      onBytes(have);
    }
    return have;
  } finally {
    clearTimeout(timer);
    await file?.close();
    stall.abort(); // frees the connection when we left early
  }
}
