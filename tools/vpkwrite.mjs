// Write a single-file VPK v2 (all data in the _dir file, archive index 0x7fff).
// files: { "path/inside/vpk.ext": Buffer }
import zlib from "node:zlib";
import crypto from "node:crypto";

export function writeVpk(files) {
  // Group by extension, then directory, as the format requires.
  const tree = new Map();
  for (const [p, data] of Object.entries(files)) {
    const norm = p.replace(/\\/g, "/").toLowerCase();
    const slash = norm.lastIndexOf("/");
    const dir = slash >= 0 ? norm.slice(0, slash) : " ";
    const file = norm.slice(slash + 1);
    const dot = file.lastIndexOf(".");
    const ext = dot >= 0 ? file.slice(dot + 1) : " ";
    const name = dot >= 0 ? file.slice(0, dot) : file;
    if (!tree.has(ext)) tree.set(ext, new Map());
    const dirs = tree.get(ext);
    if (!dirs.has(dir)) dirs.set(dir, []);
    dirs.get(dir).push({ name, data });
  }

  const treeParts = [];
  const dataParts = [];
  let offset = 0;
  const cstr = (s) => treeParts.push(Buffer.from(s + "\0", "utf8"));
  for (const [ext, dirs] of tree) {
    cstr(ext);
    for (const [dir, entries] of dirs) {
      cstr(dir);
      for (const { name, data } of entries) {
        cstr(name);
        const e = Buffer.alloc(18);
        e.writeUInt32LE(zlib.crc32(data), 0);
        e.writeUInt16LE(0, 4); // preload bytes
        e.writeUInt16LE(0x7fff, 6); // data lives in this file
        e.writeUInt32LE(offset, 8);
        e.writeUInt32LE(data.length, 12);
        e.writeUInt16LE(0xffff, 16);
        treeParts.push(e);
        dataParts.push(data);
        offset += data.length;
      }
      cstr("");
    }
    cstr("");
  }
  cstr("");

  const treeBuf = Buffer.concat(treeParts);
  const header = Buffer.alloc(28);
  header.writeUInt32LE(0x55aa1234, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(treeBuf.length, 8);
  header.writeUInt32LE(offset, 12); // file data section size
  header.writeUInt32LE(0, 16); // archive MD5 section: empty (no _NNN.vpk chunk files)
  header.writeUInt32LE(48, 20); // other MD5 section: tree, archive-section and whole-file MD5
  header.writeUInt32LE(0, 24); // signature section: unsigned, like community mods

  // The engine checks these; without them it treats the pack as corrupt content,
  // fails file reads and crashes on startup (then Steam verifies the game).
  const md5 = (...bufs) => {
    const h = crypto.createHash("md5");
    for (const b of bufs) h.update(b);
    return h.digest();
  };
  const body = Buffer.concat([header, treeBuf, ...dataParts]);
  const treeMd5 = md5(treeBuf);
  const archiveMd5 = md5(Buffer.alloc(0));
  const wholeMd5 = md5(body, treeMd5, archiveMd5);
  return Buffer.concat([body, treeMd5, archiveMd5, wholeMd5]);
}
