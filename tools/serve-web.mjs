// Serve web/ on 127.0.0.1 for testing the storage page in a normal browser.
//   node tools/serve-web.mjs [port]
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web");
const port = Number(process.argv[2] || 8642);
const types = { ".html": "text/html", ".js": "text/javascript" };

http.createServer((req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "storage.html";
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`storage page: http://127.0.0.1:${port}/storage.html`));
