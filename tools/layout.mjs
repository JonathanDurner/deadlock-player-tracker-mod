// Compile a Panorama layout (.xml) into the AST that current Deadlock builds
// store in the "LaCo" block of a .vxml_c, mirroring Valve's compiler output:
//   ROOT -> STYLES/SCRIPTS -> INCLUDE -> REFERENCE_COMPILED, and PANEL -> PANEL_ATTRIBUTE.
// A node with one child uses `child`, with several `vecChildren`; attributes come first.
// Supports what our overrides need: elements, attributes, <styles>/<scripts> includes.

function parseXml(text) {
  let i = 0, line = 1, col = 1;
  const adv = (n) => {
    for (let k = 0; k < n; k++) {
      if (text[i] === "\n") { line++; col = 1; } else col++;
      i++;
    }
  };
  const skipWs = () => { while (i < text.length && /\s/.test(text[i])) adv(1); };
  const root = { tag: "#doc", attrs: [], children: [] };
  const stack = [root];
  while (i < text.length) {
    if (text.startsWith("<!--", i)) { adv(text.indexOf("-->", i) + 3 - i); continue; }
    if (text.startsWith("<?", i)) { adv(text.indexOf("?>", i) + 2 - i); continue; }
    if (text.startsWith("</", i)) {
      const end = text.indexOf(">", i);
      const tag = text.slice(i + 2, end).trim();
      const top = stack.pop();
      if (top.tag !== tag) throw new Error(`layout: </${tag}> closes <${top.tag}> at line ${line}`);
      adv(end + 1 - i);
      continue;
    }
    if (text[i] === "<") {
      const at = [line, col + 1];
      adv(1);
      const tag = /^[A-Za-z_][\w.-]*/.exec(text.slice(i))[0];
      adv(tag.length);
      const el = { tag, attrs: [], children: [], at };
      for (;;) {
        skipWs();
        if (text.startsWith("/>", i)) { adv(2); stack.at(-1).children.push(el); break; }
        if (text[i] === ">") { adv(1); stack.at(-1).children.push(el); stack.push(el); break; }
        const name = /^[^\s=/>]+/.exec(text.slice(i))[0];
        adv(name.length);
        skipWs();
        if (text[i] !== "=") throw new Error(`layout: attribute ${name} without value at line ${line}`);
        adv(1);
        skipWs();
        const q = text[i];
        const end = text.indexOf(q, i + 1);
        const value = text.slice(i + 1, end)
          .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
        adv(end + 1 - i);
        el.attrs.push([name, value]);
      }
      continue;
    }
    adv(1); // text content is ignored (layouts use attributes)
  }
  if (stack.length !== 1) throw new Error(`layout: <${stack.at(-1).tag}> not closed`);
  return root;
}

const pos = (el) => [BigInt(el.at[0]), BigInt(el.at[1])];

function withChildren(node, kids) {
  if (kids.length === 1) node.child = kids[0];
  else if (kids.length > 1) node.vecChildren = kids;
  return node;
}

function refName(src) {
  return src.replace(/^s2r:\/\//, "").replace(/_c$/, "");
}

function includeBlock(el, eType, refs) {
  const kids = el.children.map((inc) => {
    if (inc.tag !== "include") throw new Error(`layout: <${el.tag}> may only contain <include>`);
    const src = Object.fromEntries(inc.attrs).src;
    refs.push(refName(src));
    return {
      eType: "INCLUDE",
      child: { eType: "REFERENCE_COMPILED", name: refName(src) },
      sourceLineColumn: pos(inc),
    };
  });
  return { ...withChildren({ eType }, kids), sourceLineColumn: pos(el) };
}

function panel(el) {
  const kids = [
    ...el.attrs.map(([name, value]) => ({
      eType: "PANEL_ATTRIBUTE",
      name,
      child: { eType: "PANEL_ATTRIBUTE_VALUE", name: value },
    })),
    ...el.children.map(panel),
  ];
  return { ...withChildren({ eType: "PANEL", name: el.tag }, kids), sourceLineColumn: pos(el) };
}

export function compileLayout(xmlText) {
  const doc = parseXml(xmlText);
  const root = doc.children.find((c) => c.tag === "root");
  if (!root) throw new Error("layout: missing <root>");
  const refs = [];
  const kids = root.children.map((el) => {
    if (el.tag === "styles") return includeBlock(el, "STYLES", refs);
    if (el.tag === "scripts") return includeBlock(el, "SCRIPTS", refs);
    if (el.tag === "snippets") throw new Error("layout: <snippets> not supported by this compiler");
    return panel(el);
  });
  const rootNode = { ...withChildren({ eType: "ROOT" }, kids), sourceLineColumn: [] };
  return { ast: { m_AST: { m_pRoot: rootNode } }, references: refs };
}
