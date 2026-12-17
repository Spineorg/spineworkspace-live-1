// Finishes the compiled dist so it works wherever it is installed:
//  1. copies CSS and image assets next to the compiled modules, so dist mirrors src;
//  2. gives every relative import an explicit file (./x -> ./x.js, ./dir -> ./dir/index.js). tsc keeps the
//     extensionless specifiers of the source, which bundlers accept but Node ESM (and Vite SSR) do not.
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const out = join(root, "dist");
const STATIC = /\.(css|svg|png|jpe?g|webp|woff2?)$/;
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{1,2}\/[^"']*)\2/g;

function walk(dir, visit) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, visit);
    else visit(path, name);
  }
}

walk(src, (path, name) => {
  if (STATIC.test(name)) cpSync(path, join(out, relative(src, path)));
});

let rewritten = 0;
walk(out, (path, name) => {
  if (!/\.(js|d\.ts)$/.test(name)) return;
  const text = readFileSync(path, "utf8");
  const next = text.replace(SPECIFIER, (match, lead, quote, spec) => {
    if (/\.(js|mjs|cjs|json|css|svg|png)$/.test(spec)) return match;
    const target = resolve(dirname(path), spec);
    const fixed = existsSync(`${target}.js`)
      ? `${spec}.js`
      : existsSync(join(target, "index.js"))
        ? `${spec}/index.js`
        : null;
    if (!fixed) throw new Error(`${relative(out, path)}: cannot resolve ${spec}`);
    rewritten += 1;
    return `${lead}${quote}${fixed}${quote}`;
  });
  if (next !== text) writeFileSync(path, next);
});
process.stdout.write(`design-system dist: ${rewritten} relative imports given explicit files\n`);
