// Minimal ZIP reader for Phase 0 golden structural comparisons (no external dependencies).
// Supports stored (0) and deflate (8) entries, which covers DOCX/XLSX/ZIP outputs of the unchanged app.
import fsp from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

export function readZip(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  // Locate End of Central Directory (EOCD) from the end (comment <= 65535 bytes).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a ZIP file (EOCD not found)');
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOff = buf.readUInt32LE(eocd + 16);
  if (cdOff + cdSize > buf.length) throw new Error('ZIP central directory out of range');
  const entries = [];
  let p = cdOff;
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`Bad ZIP central directory signature at ${p}`);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const nameBuf = buf.subarray(p + 46, p + 46 + nameLen);
    const name = nameBuf.toString(flags & 0x0800 ? 'utf8' : 'latin1');
    if (buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error(`Bad ZIP local signature for ${name}`);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(comp);
    else if (method === 8) data = inflateRawSync(comp);
    else throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    if (data.length !== size) throw new Error(`ZIP size mismatch for ${name}: ${data.length} != ${size}`);
    entries.push({ name, method, crc, compSize, size, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

export async function readZipFile(file) {
  return readZip(await fsp.readFile(file));
}

/** Build a plain object name -> Buffer in archive order. */
export function zipMap(entries) {
  const out = {};
  for (const e of entries) out[e.name] = e.data;
  return out;
}

/** Entries are usually sorted in a stable order; preserve archive order for structural summaries. */
export function entryList(entries) {
  return entries.map(e => ({ name: e.name, size: e.size, crc: e.crc }));
}
