// Write Source 2 compiled resource containers (*_c files).
// Layout: u32 fileSize | u16 headerVersion(12) | u16 typeVersion | u32 8 | u32 blockCount,
// then blockCount x {char[4] type, u32 offset (relative to this field), u32 size},
// then block bodies, each 16-byte aligned (matching what Valve's compiler emits).
import { resourceBlocks } from "./vpk.mjs";

export function writeResource(typeVersion, blocks /* [[type, Buffer]] */) {
  const align = (n) => (n + 15) & ~15;
  const tableStart = 16;
  let cursor = align(tableStart + blocks.length * 12);
  const placed = blocks.map(([type, data]) => {
    const at = cursor;
    cursor = align(at + data.length);
    return { type, data, at };
  });
  const size = placed.length ? placed.at(-1).at + placed.at(-1).data.length : cursor;
  const out = Buffer.alloc(size);
  out.writeUInt32LE(size, 0);
  out.writeUInt16LE(12, 4);
  out.writeUInt16LE(typeVersion, 6);
  out.writeUInt32LE(8, 8);
  out.writeUInt32LE(blocks.length, 12);
  placed.forEach(({ type, data, at }, n) => {
    const p = tableStart + n * 12;
    out.write(type, p, 4, "latin1");
    out.writeUInt32LE(at - (p + 4), p + 4);
    out.writeUInt32LE(data.length, p + 8);
    data.copy(out, at);
  });
  return out;
}

export function typeVersionOf(buf) {
  return buf.readUInt16LE(6);
}

export { resourceBlocks };
