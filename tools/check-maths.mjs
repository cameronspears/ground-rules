// Keeps the browser's own Math.sin, cos, atan2, hypot, exp, pow (and the ** operator) out of every file the rules or
// the map can run in. Each browser rounds those its own way, so one stray call makes the same match play differently
// on two devices; src/dmath.ts has versions that come out the same everywhere. Files that only make pictures or sound
// are listed in LOOKS and may use anything. A new file is checked unless it's added there.
//   node tools/check-maths.mjs        prints "0 strays" when clean
import { readFileSync, readdirSync } from 'node:fs';

const LOOKS = ['art', 'audio', 'bake', 'voxel', 'hills', 'hills.worker', 'look', 'surface', 'sprites', 'shade', 'font', 'models', 'paint.worker', 'dmath', 'west/', 'records', 'career']; // (records, career: the service record, on the page only)
const BAD = [/\bMath\.(sin|cos|tan|asin|acos|atan2?|sinh|cosh|tanh|asinh|acosh|atanh|hypot|exp|expm1|log|log1p|log2|log10|pow|cbrt)\b/, /[\w)\]]\s*\*\*\s*[\w(.]/];
const root = new URL('../src/', import.meta.url);
const strays = [];
for (const f of readdirSync(root, { recursive: true })) {
  if (!f.endsWith('.ts') || LOOKS.some((l) => f === `${l}.ts` || (l.endsWith('/') && f.startsWith(l)))) continue;
  readFileSync(new URL(f, root), 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, ''); // (a // inside a string would hide the rest of its line: none do today)
    if (BAD.some((re) => re.test(code))) strays.push(`src/${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
}
console.log(`${strays.length} strays${strays.length ? ' (use src/dmath.ts instead):\n' + strays.join('\n') : ''}`);
process.exitCode = strays.length ? 1 : 0;
