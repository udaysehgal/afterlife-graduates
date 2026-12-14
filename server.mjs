// Local server: static files plus the /api/token function, same as on Vercel.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import handler from "./api/token.mjs";

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };
const root = process.cwd();
const port = Number(process.env.PORT || 3000);

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/token") return handler(req, res);
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, "");
  if (!path || path.endsWith("/")) path += "index.html";
  if (!/^(index\.html|og\.png|favicon\.svg|lib\/[\w.]+\.mjs|public\/[\w.-]+|data\/cohort\.json)$/.test(path)) {
    res.statusCode = 404;
    return res.end("Not found");
  }
  try {
    const body = await readFile(join(root, path));
    res.setHeader("content-type", types[extname(path)] || "application/octet-stream");
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end("Not found");
  }
}).listen(port, () => console.log(`Afterlife on http://localhost:${port}`));
