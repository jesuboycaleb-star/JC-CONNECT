import { cp, copyFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(scriptDir, '..');
const repoRoot = path.resolve(mobileDir, '..');
const webDir = path.join(mobileDir, 'www');

const requiredFiles = ['app.html', 'manifest.webmanifest', 'sw.js'];

for (const file of requiredFiles) {
  try {
    await access(path.join(repoRoot, file));
  } catch {
    throw new Error(`Required JC CONNECT root file is missing: ${file}`);
  }
}

await mkdir(webDir, { recursive: true });
await copyFile(path.join(repoRoot, 'app.html'), path.join(webDir, 'index.html'));
await copyFile(path.join(repoRoot, 'app.html'), path.join(webDir, 'app.html'));
await copyFile(path.join(repoRoot, 'manifest.webmanifest'), path.join(webDir, 'manifest.webmanifest'));
await copyFile(path.join(repoRoot, 'sw.js'), path.join(webDir, 'sw.js'));

try {
  await cp(path.join(repoRoot, 'icons'), path.join(webDir, 'icons'), { recursive: true });
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.warn('No root icons/ directory found; continuing without copied icons.');
}

console.log('JC CONNECT member app web assets prepared in mobile/www.');
console.log('The public website index.html is intentionally not copied.');
