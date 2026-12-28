// Minimal zip reader for the engine archives. Reads the central directory, refuses anything that could
// land outside the target folder, and checks every CRC.
import { inflateRawSync, crc32 } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const MAX_ENTRY = 512 * 1024 * 1024;

const bad = (why) => new Error(`The engine archive is damaged (${why}).`);

export function safeName(name) {
  if (!name || name.includes('\0') || name.includes('\\') || name.includes(':')) return null;
  if (name.startsWith('/')) return null;
  const parts = name.split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '..' || p === '.')) return null;
  return parts.join('/');
}

export function listZip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw bad('no directory');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw bad('bad directory');
    const nameLen = buf.readUInt16LE(p + 28);
    entries.push({
      name: buf.toString('utf8', p + 46, p + 46 + nameLen),
      method: buf.readUInt16LE(p + 10),
      crc: buf.readUInt32LE(p + 16),
      packed: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      mode: buf.readUInt32LE(p + 38) >>> 16,
      offset: buf.readUInt32LE(p + 42),
    });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return entries;
}

/** Extracts into `dir` (which should be new and empty). `want(name)` picks entries. */
export async function unzip(buf, dir, want = () => true) {
  const root = path.resolve(dir);
  const entries = listZip(buf);
  // Check every name first, so a hostile archive writes nothing at all.
  for (const e of entries) {
    if (!safeName(e.name) || (e.mode & S_IFMT) === S_IFLNK) throw bad('unsafe file name');
  }
  await mkdir(root, { recursive: true });
  for (const e of entries) {
    const name = safeName(e.name);
    if (e.name.endsWith('/') || !want(name)) continue;
    if (e.size > MAX_ENTRY) throw bad('file too large');
    if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw bad('bad entry');
    const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
    const raw = buf.subarray(start, start + e.packed);
    let data;
    if (e.method === 0) data = raw;
    else if (e.method === 8) data = inflateRawSync(raw, { maxOutputLength: Math.max(1, e.size) });
    else throw bad('unknown compression');
    if (data.length !== e.size || crc32(data) !== e.crc) throw bad('checksum');
    const target = path.join(root, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, data, { mode: 0o755 });
  }
}
