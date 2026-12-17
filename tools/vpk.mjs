// Minimal Valve VPK v2 reader + Source 2 compiled-resource (_c) unpacker.
// No dependencies. Used to inspect the game's stock Panorama files.
//
//   node tools/vpk.mjs list    <pak01_dir.vpk> [filter]
//   node tools/vpk.mjs extract <pak01_dir.vpk> <filter> <outDir>
//
// `extract` writes the raw _c file and, for vjs_c / vcss_c / vxml_c,
// a decoded text file next to it (DATA block contents).
import fs from "node:fs";
import path from "node:path";

export function readVpkTree(dirPath) {
  const buf = fs.readFileSync(dirPath);
  if (buf.readUInt32LE(0) !== 0x55aa1234) throw new Error("not a VPK");
  const version = buf.readUInt32LE(4);
  const treeSize = buf.readUInt32LE(8);
  const headerSize = version === 2 ? 28 : 12;
  const dataStart = headerSize + treeSize;
  let o = headerSize;
  const str = () => {
    const end = buf.indexOf(0, o);
    const s = buf.toString("utf8", o, end);
    o = end + 1;
    return s;
  };
  const entries = [];
  for (;;) {
    const ext = str();
    if (!ext) break;
    for (;;) {
      const dir = str();
      if (!dir) break;
      for (;;) {
        const name = str();
        if (!name) break;
        const crc = buf.readUInt32LE(o);
        const preload = buf.readUInt16LE(o + 4);
        const archive = buf.readUInt16LE(o + 6);
        const offset = buf.readUInt32LE(o + 8);
        const length = buf.readUInt32LE(o + 12);
        o += 18;
        const preloadData = buf.subarray(o, o + preload);
        o += preload;
        const full = (dir === " " ? "" : dir + "/") + name + "." + ext;
        entries.push({ path: full, crc, archive, offset, length, preloadData });
      }
    }
  }
  return { dirPath, buf, dataStart, entries };
}

export function readEntry(vpk, e) {
  let body = Buffer.alloc(0);
  if (e.length) {
    if (e.archive === 0x7fff) {
      const s = vpk.dataStart + e.offset;
      body = vpk.buf.subarray(s, s + e.length);
    } else {
      const arch = vpk.dirPath.replace(/_dir\.vpk$/, `_${String(e.archive).padStart(3, "0")}.vpk`);
      const fd = fs.openSync(arch, "r");
      body = Buffer.alloc(e.length);
      fs.readSync(fd, body, 0, e.length, e.offset);
      fs.closeSync(fd);
    }
  }
  return Buffer.concat([e.preloadData, body]);
}

// Source 2 resource container: header, then block table of {type, relOffset, size}.
export function resourceBlocks(buf) {
  const blockOffset = buf.readUInt32LE(8);
  const count = buf.readUInt32LE(12);
  const blocks = {};
  let p = 8 + blockOffset;
  for (let i = 0; i < count; i++, p += 12) {
    const type = buf.toString("latin1", p, p + 4);
    const off = p + 4 + buf.readUInt32LE(p + 4);
    const size = buf.readUInt32LE(p + 8);
    blocks[type] = buf.subarray(off, off + size);
  }
  return blocks;
}

export function decodePanorama(file, buf) {
  const data = resourceBlocks(buf).DATA;
  if (!data) return null;
  if (/\.v(js|ts)_c$/.test(file)) return data.toString("utf8");
  if (file.endsWith(".vcss_c")) return data.subarray(6).toString("utf8");
  // vxml_c is binary KV3 in current builds: dump printable runs so it can be grepped.
  return data.toString("latin1").match(/[\x20-\x7e\r\n\t]{4,}/g)?.join("\n") ?? "";
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  const [cmd, vpkPath, filter = "", outDir] = process.argv.slice(2);
  const vpk = readVpkTree(vpkPath);
  const hits = vpk.entries.filter((e) => e.path.includes(filter));
  if (cmd === "list") {
    for (const e of hits) console.log(e.path, e.length + e.preloadData.length);
  } else if (cmd === "extract") {
    for (const e of hits) {
      const raw = readEntry(vpk, e);
      const out = path.join(outDir, e.path);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, raw);
      const text = /\.v(js|ts|css|xml)_c$/.test(e.path) ? decodePanorama(e.path, raw) : null;
      if (text != null) fs.writeFileSync(out.replace(/_c$/, ".txt"), text);
    }
    console.log(`extracted ${hits.length} files to ${outDir}`);
  } else {
    console.error("usage: list|extract <vpk> [filter] [outDir]");
    process.exit(1);
  }
}
