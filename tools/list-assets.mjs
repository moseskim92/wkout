// Rewrites the ASSETS list in sw.js from the files in this folder.
// Run after adding or removing files:  node tools/list-assets.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const keep = /\.(html|css|js|json|webmanifest|png|svg|ico)$/;
const skip = new Set(["sw.js", "README.md", "schema.sql"]);
const skipDirs = new Set([".git", ".claude", "docs", "tools", "node_modules"]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = path.relative(root, path.join(dir, entry.name)).split(path.sep).join("/");
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (keep.test(entry.name) && !skip.has(rel)) out.push(rel);
  }
  return out;
}

const files = walk(root).sort();
const swPath = path.join(root, "sw.js");
const sw = fs.readFileSync(swPath, "utf8");
const block = `/* ASSETS:START */\nconst ASSETS = ${JSON.stringify(files, null, 2)};\n/* ASSETS:END */`;
const next = sw.replace(/\/\* ASSETS:START \*\/[\s\S]*?\/\* ASSETS:END \*\//, () => block);
if (next === sw && !sw.includes(block)) throw new Error("ASSETS markers not found in sw.js");
fs.writeFileSync(swPath, next);
console.log(`sw.js: ${files.length} files listed`);
