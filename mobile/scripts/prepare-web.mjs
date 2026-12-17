
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(scriptDir, '..');
const projectRoot = path.resolve(mobileDir, '..');
const webDir = path.join(mobileDir, 'www');

const requiredFiles = [
  'app.html',
  'manifest.webmanifest',
  'sw.js'
];

console.log('Preparing JC CONNECT mobile app...');

// Check required source files.
for (const file of requiredFiles) {
  const source = path.join(projectRoot, file);

  if (!fs.existsSync(source)) {
    throw new Error(`Required file is missing: ${file}`);
  }
}

// Recreate the mobile web folder.
fs.rmSync(webDir, { recursive: true, force: true });
fs.mkdirSync(webDir, { recursive: true });

// The member app becomes the mobile app entry point.
fs.copyFileSync(
  path.join(projectRoot, 'app.html'),
  path.join(webDir, 'index.html')
);

fs.copyFileSync(
  path.join(projectRoot, 'app.html'),
  path.join(webDir, 'app.html')
);

// Copy PWA support files.
for (const file of ['manifest.webmanifest', 'sw.js']) {
  fs.copyFileSync(
    path.join(projectRoot, file),
    path.join(webDir, file)
  );
}

// Copy app icons when the repository has an icons folder.
const iconsSource = path.join(projectRoot, 'icons');
const iconsDestination = path.join(webDir, 'icons');

if (fs.existsSync(iconsSource)) {
  fs.cpSync(iconsSource, iconsDestination, {
    recursive: true
  });
  console.log('App icons copied.');
} else {
  console.log('No root icons folder found; skipping icons.');
}

console.log('JC CONNECT mobile web files prepared successfully.');
console.log(`Output folder: ${webDir}`);
