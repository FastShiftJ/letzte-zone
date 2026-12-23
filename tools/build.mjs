// Stellt die auszuliefernden Dateien in dist/ zusammen. Das Spiel selbst braucht keinen Übersetzungsschritt;
// der Ordner hält nur Werkzeuge, Tests und Vermittler von der öffentlichen Seite fern.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'dist');

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT);
for (const name of ['index.html', 'css', 'js']) await cp(join(ROOT, name), join(OUT, name), { recursive: true });
console.log('dist/ ist fertig');
