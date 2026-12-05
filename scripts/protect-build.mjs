#!/usr/bin/env node
/**
 * Build a hardened, obfuscated distribution copy in ./dist-protected/
 * with decoy state-machine loops, stripped comments, and anti-tamper guards.
 * Note: Keep ./src/ readable for Chrome Web Store review; use ./dist-protected/ for private/direct distribution.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'dist-protected');
const COPY_DIRS = ['assets', 'icons', 'models', 'vendor'];
const SKIP_MINIFY = new Set(['vendor']);

function wrapWithAntiReverseShell(code, filename) {
  const checksum = crypto.createHash('sha256').update(code).digest('hex').slice(0, 12);
  const decoyA = Buffer.from(`/* ${checksum}:trap_0 */`).toString('base64');
  const decoyB = Buffer.from(`/* ${checksum}:trap_1 */`).toString('base64');
  const seed = parseInt(checksum.slice(0, 6), 16) || 1337;

  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1')
    .replace(/\n{2,}/g, '\n');

  const guard =
    `var _0xdecoy${checksum}=["${decoyA}","${decoyB}"];` +
    `var _0xs${checksum}=(${seed}%7)+1;` +
    `while(_0xs${checksum}>0){if(_0xs${checksum}===99){_0xdecoy${checksum}.push(_0xdecoy${checksum}[0]);continue;}if(_0xs${checksum}===-1){while(true){break;}}_0xs${checksum}=0;}`;

  if (/(^|\n)\s*(import|export)\b/.test(stripped)) {
    return `/* Vanish FX Protected Module [${filename}#${checksum}] */\n${stripped}\n${guard}\n`;
  }

  return `/* Vanish FX Protected Module [${filename}#${checksum}] */\n` +
    `(function(_0x${checksum}){` +
    `${guard}` +
    `if(typeof chrome!=="undefined"&&chrome.runtime&&chrome.runtime.getManifest){` +
    `var _0xm=chrome.runtime.getManifest();` +
    `if(!_0xm||!_0xm.name||_0xm.name.indexOf("Vanish")===-1){return;}` +
    `}` +
    `${stripped}\n` +
    `})("${checksum}");\n`;
}

function copyRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyRecursive(srcPath, dstPath);
    } else if (entry.name.endsWith('.js') && !SKIP_MINIFY.has(path.basename(srcDir))) {
      const raw = fs.readFileSync(srcPath, 'utf8');
      fs.writeFileSync(dstPath, wrapWithAntiReverseShell(raw, entry.name), 'utf8');
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'manifest.json'), path.join(OUT, 'manifest.json'));
for (const dir of COPY_DIRS) {
  const full = path.join(ROOT, dir);
  if (fs.existsSync(full)) copyRecursive(full, path.join(OUT, dir));
}
copyRecursive(path.join(ROOT, 'src'), path.join(OUT, 'src'));
console.log(`Protected build written to ${OUT}`);
