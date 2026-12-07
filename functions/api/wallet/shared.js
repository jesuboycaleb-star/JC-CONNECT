
const APP_ORIGIN = "https://jc-connect.pages.dev";

export function cors(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Vary": "Origin"
  };
  if (origin === APP_ORIGIN) headers["Access-Control-Allow-Origin"] = APP_ORIGIN;
  return headers;
}

export function json(request, data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: cors(request) });
}

export function preflight(request) {
  return new Response(null, { status: 204, headers: cors(request) });
}

export function originAllowed(request) {
  return (request.headers.get("Origin") || "") === APP_ORIGIN;
}

export async function bodyJson(request) {
  try { return await request.json(); } catch { return {}; }
}

export function getBearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

export async function authenticate(token, env) {
  if (!env.FIREBASE_API_KEY) throw new Error("FIREBASE_API_KEY is missing");
  const r = await fetch("https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(env.FIREBASE_API_KEY), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken: token })
  });
  const d = await r.json().catch(() => ({}));
  const u = d.users && d.users[0];
  if (!r.ok || !u || !u.localId) throw new Error("Sign-in verification failed");
  return { uid: u.localId, email: u.email || "", name: u.displayName || "JC CONNECT member" };
}

function decodeBase64(value) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64url(value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function serviceAccount(env) {
  const raw = env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is missing");
  let text = raw.trim();
  if (!text.startsWith("{")) text = new TextDecoder().decode(decodeBase64(text));
  const account = JSON.parse(text);
  if (!account.client_email || !account.private_key || !account.project_id) throw new Error("Firebase service account is incomplete");
  account.private_key = account.private_key.replace(/\\n/g, "\n");
  const projectId = env.FIREBASE_PROJECT_ID || account.project_id;
  if (projectId !== account.project_id) throw new Error("Firebase project configuration mismatch");
  return { ...account, project_id: projectId };
}

async function importPrivateKey(pem) {
  const clean = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\s/g, "");
  return crypto.subtle.importKey("pkcs8", decodeBase64(clean), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

export async function googleAccessToken(env) {
  const account = serviceAccount(env);
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/datastore",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + payload;
  const key = await importPrivateKey(account.private_key);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + "." + base64url(new Uint8Array(signature));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) throw new Error("Firebase service account authorization failed");
  return { accessToken: d.access_token, projectId: account.project_id };
}

export function firestoreBase(projectId) {
  return "https://firestore.googleapis.com/v1/projects/" + encodeURIComponent(projectId) + "/databases/(default)/documents";
}

export function docUrl(base, path) {
  return base + "/" + path.split("/").map(encodeURIComponent).join("/");
}

export function firestoreHeaders(token) {
  return { Authorization: "Bearer " + token, "Content-Type": "application/json" };
}

export function fieldValue(field) {
  if (!field) return null;
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.doubleValue !== undefined) return Number(field.doubleValue);
  if (field.timestampValue !== undefined) return field.timestampValue;
  if (field.booleanValue !== undefined) return field.booleanValue;
  return null;
}

export function num(field) {
  const n = Number(fieldValue(field) || 0);
  return Number.isFinite(n) ? n : 0;
}

export const str = value => ({ stringValue: String(value ?? "") });
export const integer = value => ({ integerValue: String(value) });
export const decimal = value => ({ doubleValue: Number(value) });
export const timestamp = value => ({ timestampValue: value });

export async function readDoc(url, headers) {
  const r = await fetch(url, { headers });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("Firestore record could not be read");
  return r.json();
    }
