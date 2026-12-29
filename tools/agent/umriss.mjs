#!/usr/bin/env node
// Spart Tokens: zeigt Gliederung statt ganzer Dateien.
//   umriss.mjs <datei>...   Funktionen/Klassen mit Zeilenbereich
//   umriss.mjs <ordner>     Dateien mit Zeilenzahl und erster Kommentarzeile
//   umriss.mjs -f <Name>    Quelltext der Funktion/Methode aus src/
import fs from 'node:fs';
import path from 'node:path';

const DEF = /^(\s*)(?:export\s+(?:default\s+)?)?(?:(?:async\s+)?function\s*\*?\s*([\w$]+)|class\s+([\w$]+)|(?:const|let)\s+([\w$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>|Object\.freeze\(|[[{]$)|(?:(?:static|async|get|set)\s+)*(#?[\w$]+)\s*\([^)]*\)\s*\{\s*$)/;
const SKIP = new Set(['if', 'for', 'while', 'switch', 'catch', 'function']);

const walk = (p) => fs.statSync(p).isDirectory()
  ? fs.readdirSync(p).flatMap((n) => walk(path.join(p, n)))
  : /\.(c|m)?js$/.test(p) && !/Data\.js$/.test(p) ? [p] : [];

function defs(lines) {
  const out = [];
  lines.forEach((line, i) => {
    const m = DEF.exec(line);
    const name = m && (m[2] || m[3] || m[4] || m[5]);
    if (!name || SKIP.has(name) || m[1].length > 4) return;
    let end = i;
    if (/[([{]\s*$/.test(line)) {
      const close = new RegExp(`^\\s{${m[1].length}}[\\])}]`);
      for (let j = i + 1; j < lines.length; j++) if (close.test(lines[j])) { end = j; break; }
    }
    out.push({ name, indent: m[1].length, start: i, end });
  });
  return out;
}

const args = process.argv.slice(2);
const read = (f) => fs.readFileSync(f, 'utf8').split('\n');

if (args[0] === '-f') {
  let found = 0;
  for (const f of walk('src')) {
    const lines = read(f);
    for (const d of defs(lines).filter((x) => x.name === args[1])) {
      found++;
      console.log(`== ${f}:${d.start + 1}-${d.end + 1}`);
      console.log(lines.slice(d.start, d.end + 1).join('\n'));
    }
  }
  if (!found) console.log('nicht gefunden');
} else {
  for (const target of args.length ? args : ['src']) {
    if (fs.statSync(target).isDirectory()) {
      for (const f of walk(target)) {
        const lines = read(f);
        const doc = lines.slice(0, 30).map((l) => /^\s*(?:\/\/|\/?\*+)\s*([A-ZÄÖÜ].*)/.exec(l)?.[1]).find(Boolean) ?? '';
        console.log(`${f} (${lines.length}) ${doc.slice(0, 80)}`);
      }
    } else {
      console.log(`== ${target}`);
      for (const d of defs(read(target))) console.log(`${' '.repeat(d.indent / 2)}${d.name} ${d.start + 1}-${d.end + 1}`);
    }
  }
}
