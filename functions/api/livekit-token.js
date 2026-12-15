/**
 * JC CONNECT — Cloudflare Pages LiveKit token endpoint
 * Route: POST /api/livekit-token
 *
 * Required Cloudflare Pages variables/secrets:
 *   FIREBASE_PROJECT_ID       (variable; jc-social-app)
 *   FIREBASE_WEB_API_KEY      (secret or variable; Firebase Web API key)
 *   LIVEKIT_API_KEY           (secret)
 *   LIVEKIT_API_SECRET        (secret)
 *   LIVEKIT_URL               (variable; wss://... LiveKit server URL)
 *   JC_ALLOWED_ORIGINS        (optional comma-separated origins)
 *
 * This endpoint validates Firebase ID tokens with Firebase Auth, reads the
 * relevant live session/guest authorization documents through Firestore REST,
 * and signs LiveKit HS256 access tokens using Web Crypto.
 */

const DEFAULT_ALLOWED_ORIGINS = ["https://jc-connect.pages.dev"];

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function corsHeaders(origin, env) {
  const configured = String(env.JC_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = configured.length ? configured : DEFAULT_ALLOWED_ORIGINS;
  const headers = {
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "Authorization, Content-Type",
    "access-control-max-age": "86400",
    "vary": "Origin",
  };
  if (origin && allowed.includes(origin)) {
    headers["access-control-allow-origin"] = origin;
  }
  return headers;
}

function b64url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJson(value) {
  return b64url(new TextEncoder().encode(JSON.stringify(value)));
}

async function signLiveKitJwt(apiKey, apiSecret, uid, roomName, canPublish, role, displayName) {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeJson({ alg: "HS256", typ: "JWT" });
  const payload = encodeJson({
    iss: apiKey,
    sub: uid,
    name: displayName || "JC Member",
    metadata: JSON.stringify({ role }),
    nbf: now - 5,
    iat: now,
    exp: now + 3600,
    video: {
      roomJoin: true,
      room: roomName,
      canPublish,
      canSubscribe: true,
      canPublishData: canPublish,
    },
  });
  const unsigned = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${b64url(new Uint8Array(signature))}`;
}

async function validateFirebaseIdToken(idToken, env) {
  if (!env.FIREBASE_WEB_API_KEY) {
    throw new Error("Cloudflare is missing FIREBASE_WEB_API_KEY.");
  }
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken }),
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(data.users) || !data.users[0]?.localId) {
    throw new HttpError(401, "Firebase sign-in token is invalid or expired. Sign in again.");
  }
  return data.users[0].localId;
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function firestoreValue(value) {
  if (!value || typeof value !== "object") return undefined;
  if ("stringValue" in value) return value.stringValue;
  if ("booleanValue" in value) return value.booleanValue;
  if ("integerValue" in value) return Number(value.integerValue);
  if ("doubleValue" in value) return Number(value.doubleValue);
  if ("timestampValue" in value) return value.timestampValue;
  if ("nullValue" in value) return null;
  return undefined;
}

function decodeDocument(doc) {
  const result = {};
  for (const [key, value] of Object.entries(doc?.fields || {})) {
    result[key] = firestoreValue(value);
  }
  return result;
}

async function readFirestoreDocument(projectId, documentPath, idToken) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${documentPath
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${idToken}` },
  });
  if (response.status === 404) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const status = response.status === 403 ? 403 : 502;
    const detail = data?.error?.message || "Firestore document could not be read.";
    throw new HttpError(status, `Firestore access failed (${response.status}): ${detail}`);
  }
  return decodeDocument(data);
}

export async function onRequestOptions({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  const headers = corsHeaders(origin, env);
  if (origin && !headers["access-control-allow-origin"]) {
    return json({ success: false, error: "Origin not allowed." }, 403, headers);
  }
  return new Response(null, { status: 204, headers });
}

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  const headers = corsHeaders(origin, env);
  if (origin && !headers["access-control-allow-origin"]) {
    return json({ success: false, error: "Origin not allowed." }, 403, headers);
  }

  try {
    const projectId = env.FIREBASE_PROJECT_ID;
    const apiKey = env.LIVEKIT_API_KEY;
    const apiSecret = env.LIVEKIT_API_SECRET;
    const livekitUrl = env.LIVEKIT_URL;

    if (!projectId || !env.FIREBASE_WEB_API_KEY) {
      throw new HttpError(500, "Cloudflare Firebase configuration is incomplete.");
    }
    if (!apiKey || !apiSecret || !livekitUrl || !/^wss:\/\//i.test(livekitUrl)) {
      throw new HttpError(500, "Cloudflare LiveKit configuration is incomplete or LIVEKIT_URL is invalid.");
    }

    const authorization = request.headers.get("Authorization") || "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) throw new HttpError(401, "Firebase authentication is required.");

    const idToken = match[1];
    const uid = await validateFirebaseIdToken(idToken, env);

    let body;
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "Request body must be valid JSON.");
    }

    const roomName = typeof body?.roomName === "string" ? body.roomName.trim() : "";
    const role = typeof body?.role === "string" ? body.role.trim().toLowerCase() : "";

    if (!/^jc-live-[a-zA-Z0-9_-]{1,80}$/.test(roomName)) {
      throw new HttpError(400, "Invalid livestream room name.");
    }
    if (!["host", "guest", "viewer"].includes(role)) {
      throw new HttpError(400, "Invalid livestream role.");
    }

    const session = await readFirestoreDocument(
      projectId,
      `liveSessions/${roomName}`,
      idToken,
    );
    if (!session) throw new HttpError(404, "Livestream session was not found.");

    if (session.roomName !== roomName || !["starting", "live"].includes(session.status)) {
      throw new HttpError(403, "Livestream is not active.");
    }

    let canPublish = false;

    if (role === "host") {
      if (session.hostId !== uid) {
        throw new HttpError(403, "Only the livestream host can broadcast.");
      }
      canPublish = true;
    } else if (role === "guest") {
      const [invite, joinRequest, control] = await Promise.all([
        readFirestoreDocument(projectId, `liveSessions/${roomName}/guestInvites/${uid}`, idToken),
        readFirestoreDocument(projectId, `liveSessions/${roomName}/joinRequests/${uid}`, idToken),
        readFirestoreDocument(projectId, `liveSessions/${roomName}/guestControls/${uid}`, idToken),
      ]);

      if (control?.action === "remove") {
        throw new HttpError(403, "The host removed you from this livestream.");
      }
      const invited = invite?.status === "accepted";
      const approved = joinRequest?.status === "approved";
      if (!invited && !approved) {
        throw new HttpError(403, "Guest access has not been approved by the host.");
      }
      canPublish = true;
    } else if (role === "viewer" && session.status !== "live") {
      throw new HttpError(409, "The creator's broadcast is not live yet.");
    }

const profile = await readFirestoreDocument(
  projectId,
  `User/${uid}`,
  idToken
).catch(() => null);

const displayName =
  profile?.displayName ||
  profile?.profileName ||
  profile?.name ||
  profile?.fullName ||
  profile?.username ||
  "JC Member";

const token = await signLiveKitJwt(
  apiKey,
  apiSecret,
  uid,
  roomName,
  canPublish,
  role,
  displayName
);
    return json({
      success: true,
      token,
      url: livekitUrl,
      roomName,
      role,
    }, 200, headers);
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : 500;
    const message = error?.message || "Unable to create livestream access.";
    return json({ success: false, error: message }, status, headers);
  }
}

export async function onRequest({ request, env }) {
  const origin = request.headers.get("Origin") || "";
  const headers = corsHeaders(origin, env);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }
  return json(
    { success: false, error: "Method not allowed. Use POST." },
    405,
    { ...headers, allow: "POST, OPTIONS" },
  );
    }
    
