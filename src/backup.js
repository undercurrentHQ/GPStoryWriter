// A dated zip of the game's text files (project.json, ui-text.json, tool/, conversations/), as they are open here, to keep
// outside Drive before big changes. Pictures and sounds stay in Drive's media/ (they rarely change in bulk). The zip has
// the folder layout of FORMAT.md.
import { h, toast } from "./dom.js";

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Stored (uncompressed) zip: [{ name, bytes }] → Blob. UTF-8 names (flag bit 11).
export function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, f.bytes.length, true);
    local.setUint32(22, f.bytes.length, true);
    local.setUint16(26, name.length, true);
    parts.push(local, name, f.bytes);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(12, time, true);
    c.setUint16(14, date, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, f.bytes.length, true);
    c.setUint32(24, f.bytes.length, true);
    c.setUint16(28, name.length, true);
    c.setUint32(42, offset, true);
    central.push(c, name);
    offset += 30 + name.length + f.bytes.length;
  }
  const size = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: "application/zip" });
}

export async function downloadBackup(ctx) {
  const { data, session } = ctx;
  if (session?.pending) await session.flush().catch(() => {});
  const enc = new TextEncoder();
  const json = (v) => enc.encode(JSON.stringify(v, null, 2) + "\n");
  const files = [
    { name: "project.json", bytes: json(data.project) },
    { name: "ui-text.json", bytes: json(data.uiText) },
    { name: "tool/planning.json", bytes: json(data.planning) },
    ...data.conversations.map((c) => ({ name: "conversations/" + c.file.name, bytes: json(c.data) })),
  ];
  const stamp = new Date().toLocaleString("sv").replace(/[: ]/g, (c) => (c === " " ? "_" : "-")).slice(0, 16);
  const a = h("a", { href: URL.createObjectURL(zip(files)), download: `${data.project.game} ${stamp}.zip` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`Saved a copy of ${files.length} files (pictures and sounds stay in Drive).`);
}
