import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const mobileDir = path.resolve(scriptDir, '..');
const androidDir = path.join(mobileDir, 'android');
const configPath = path.join(mobileDir, 'admob-config.json');

if (!fs.existsSync(configPath)) {
  throw new Error(`Missing AdMob configuration: ${configPath}`);
}
if (!fs.existsSync(androidDir)) {
  throw new Error('Android project has not been generated. Run npx cap add android first.');
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const appId = String(config.androidAppId || '').trim();

if (!/^ca-app-pub-\d+~\d+$/.test(appId)) {
  throw new Error('Invalid Android AdMob App ID. Expected ca-app-pub-...~...');
}

const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const valuesDir = path.join(androidDir, 'app', 'src', 'main', 'res', 'values');
const stringsPath = path.join(valuesDir, 'strings.xml');

if (!fs.existsSync(manifestPath)) {
  throw new Error(`AndroidManifest.xml not found: ${manifestPath}`);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
const metadataName = 'com.google.android.gms.ads.APPLICATION_ID';

if (manifest.includes(metadataName)) {
  manifest = manifest.replace(
    new RegExp(`<meta-data\\s+android:name=["']${metadataName}["'][\\s\\S]*?/>`),
    `<meta-data\n            android:name="${metadataName}"\n            android:value="@string/admob_app_id" />`
  );
} else {
  const applicationClose = manifest.lastIndexOf('</application>');
  if (applicationClose < 0) throw new Error('Could not find </application> in AndroidManifest.xml');
  manifest = manifest.slice(0, applicationClose) +
    `    <meta-data\n            android:name="${metadataName}"\n            android:value="@string/admob_app_id" />\n` +
    manifest.slice(applicationClose);
}
fs.writeFileSync(manifestPath, manifest);

fs.mkdirSync(valuesDir, { recursive: true });
let strings = fs.existsSync(stringsPath)
  ? fs.readFileSync(stringsPath, 'utf8')
  : '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n</resources>\n';

const appIdEntry = `<string name="admob_app_id">${appId}</string>`;
if (/<string\s+name=["']admob_app_id["']/.test(strings)) {
  strings = strings.replace(/<string\s+name=["']admob_app_id["'][^>]*>[\s\S]*?<\/string>/, appIdEntry);
} else {
  const resourcesClose = strings.lastIndexOf('</resources>');
  if (resourcesClose < 0) throw new Error('Could not find </resources> in strings.xml');
  strings = strings.slice(0, resourcesClose) + `    ${appIdEntry}\n` + strings.slice(resourcesClose);
}
fs.writeFileSync(stringsPath, strings);

console.log('JC CONNECT Android AdMob App ID configured successfully.');
