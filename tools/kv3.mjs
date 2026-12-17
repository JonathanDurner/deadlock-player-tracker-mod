// KeyValues3: parse the text form (as printed by Source2Viewer-CLI) and
// encode the legacy uncompressed binary form ("VKV\x03"), which Source 2
// resource loaders accept inside compiled resource blocks.
//
// Values map to JS like this:
//   object -> plain object (key order kept)    array -> JS array
//   string -> string, or {flag, value} when prefixed (resource_name:"...")
//   integer -> BigInt   double -> number   true/false -> boolean   null -> null

const FLAGS = { resource: 1, resource_name: 2, panorama: 3, soundevent: 4, subclass: 5 };

export class Flagged {
  constructor(flag, value) {
    this.flag = flag;
    this.value = value;
  }
}

export function parseKV3Text(text) {
  let i = 0;
  const ws = () => {
    for (;;) {
      while (i < text.length && /\s/.test(text[i])) i++;
      if (text.startsWith("<!--", i)) i = text.indexOf("-->", i) + 3;
      else if (text.startsWith("//", i)) i = text.indexOf("\n", i) + 1 || text.length;
      else return;
    }
  };
  const ident = () => {
    const m = /^[A-Za-z0-9_.:]+/.exec(text.slice(i, i + 256));
    if (!m) throw new Error(`KV3: expected identifier at ${i}: ${text.slice(i, i + 30)}`);
    i += m[0].length;
    return m[0];
  };
  const str = () => {
    if (text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      const s = text.slice(i + 3, end).replace(/^\r?\n/, "").replace(/\r?\n$/, "");
      i = end + 3;
      return s;
    }
    i++; // opening quote
    let s = "";
    while (text[i] !== '"') {
      if (text[i] === "\\") {
        const c = text[++i];
        s += c === "n" ? "\n" : c === "t" ? "\t" : c;
      } else s += text[i];
      i++;
    }
    i++;
    return s;
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = {};
      for (;;) {
        ws();
        if (text[i] === "}") { i++; return obj; }
        const key = text[i] === '"' ? str() : ident();
        ws();
        if (text[i] !== "=") throw new Error(`KV3: expected = after ${key}`);
        i++;
        obj[key] = value();
      }
    }
    if (c === "[") {
      i++;
      const arr = [];
      for (;;) {
        ws();
        if (text[i] === "]") { i++; return arr; }
        arr.push(value());
        ws();
        if (text[i] === ",") i++;
      }
    }
    if (c === '"') return str();
    const word = ident();
    if (text[i] === '"' && word.endsWith(":")) {
      const flag = word.slice(0, -1);
      if (!(flag in FLAGS)) throw new Error(`KV3: unknown flag ${flag}`);
      return new Flagged(flag, str());
    }
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    if (/^-?\d+$/.test(word)) return BigInt(word);
    if (/^-?[\d.]+(e[-+]?\d+)?$/i.test(word)) return Number(word);
    throw new Error(`KV3: unexpected token ${word}`);
  };
  const root = value();
  return root;
}

// .NET Guid byte order (first three groups little-endian).
function guidBytes(g) {
  const h = g.replace(/[{}-]/g, "");
  const b = Buffer.from(h, "hex");
  return Buffer.concat([
    Buffer.from(b.subarray(0, 4)).reverse(),
    Buffer.from(b.subarray(4, 6)).reverse(),
    Buffer.from(b.subarray(6, 8)).reverse(),
    b.subarray(8),
  ]);
}

const ENCODING_BINARY_UNCOMPRESSED = "1B860500-F7D8-40C1-AD82-75A48267E714";
const FORMAT_GENERIC = "7412167C-06E9-4698-AFF2-E63EB59037E7";

const T = {
  NULL: 1, BOOLEAN: 2, INT64: 3, DOUBLE: 5, STRING: 6, ARRAY: 8, OBJECT: 9,
};

export function encodeKV3Binary(root) {
  const strings = [];
  const index = new Map();
  const sid = (s) => {
    if (!index.has(s)) { index.set(s, strings.length); strings.push(s); }
    return index.get(s);
  };
  const body = [];
  const u8 = (n) => body.push(Buffer.from([n]));
  const i32 = (n) => { const b = Buffer.alloc(4); b.writeInt32LE(n); body.push(b); };

  const write = (v) => {
    let flag = 0;
    if (v instanceof Flagged) { flag = FLAGS[v.flag]; v = v.value; }
    const type = (t) => { if (flag) { u8(t | 0x80); u8(flag); } else u8(t); };
    if (v === null) return type(T.NULL);
    if (typeof v === "boolean") { type(T.BOOLEAN); return u8(v ? 1 : 0); }
    if (typeof v === "bigint") {
      type(T.INT64);
      const b = Buffer.alloc(8); b.writeBigInt64LE(v); return body.push(b);
    }
    if (typeof v === "number") {
      type(T.DOUBLE);
      const b = Buffer.alloc(8); b.writeDoubleLE(v); return body.push(b);
    }
    if (typeof v === "string") { type(T.STRING); return i32(v === "" ? -1 : sid(v)); }
    if (Array.isArray(v)) {
      type(T.ARRAY); i32(v.length);
      for (const e of v) write(e);
      return;
    }
    type(T.OBJECT);
    const keys = Object.keys(v);
    i32(keys.length);
    for (const k of keys) { i32(sid(k)); write(v[k]); }
  };
  write(root);

  const head = [Buffer.from("VKV\x03", "latin1"), guidBytes(ENCODING_BINARY_UNCOMPRESSED), guidBytes(FORMAT_GENERIC)];
  const count = Buffer.alloc(4); count.writeUInt32LE(strings.length);
  const strs = strings.map((s) => Buffer.concat([Buffer.from(s, "utf8"), Buffer.from([0])]));
  const trailer = Buffer.from([0xff, 0xff, 0xff, 0xff]);
  return Buffer.concat([...head, count, ...strs, ...body, trailer]);
}
