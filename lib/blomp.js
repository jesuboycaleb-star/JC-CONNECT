
const crypto = require("crypto");

const {
  initializeApp,
  getApps,
  cert
} = require("firebase-admin/app");

const {
  getAuth
} = require("firebase-admin/auth");

// =====================================
// FIREBASE ADMIN INITIALIZATION
// =====================================

function getFirebaseAdmin() {
  const existingApp = getApps().find(
    app => app.name === "[DEFAULT]"
  );

  if (existingApp) {
    return existingApp;
  }

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  const projectId = process.env.FIREBASE_PROJECT_ID;

  if (!raw || !projectId) {
    throw new Error("Firebase server configuration is missing");
  }

  let serviceAccount;

  try {
    serviceAccount = JSON.parse(raw);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is not valid JSON");
  }

  if (
    !serviceAccount.project_id ||
    !serviceAccount.client_email ||
    !serviceAccount.private_key
  ) {
    throw new Error("Firebase service account credentials are incomplete");
  }

  if (serviceAccount.project_id !== projectId) {
    throw new Error("Firebase project ID does not match service account");
  }

  return initializeApp({
    credential: cert(serviceAccount),
    projectId
  });
}

// =====================================
// FIREBASE TOKEN VERIFICATION
// =====================================

async function verifyFirebaseToken(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    const error = new Error("Sign-in required");
    error.status = 401;
    throw error;
  }

  const app = getFirebaseAdmin();

  try {
    const decoded = await getAuth(app).verifyIdToken(match[1]);
    return decoded;
  } catch (firebaseError) {
    console.error("Firebase ID token verification failed:", {
      name: firebaseError?.name || null,
      code: firebaseError?.code || null,
      message: firebaseError?.message || String(firebaseError),
      stack: firebaseError?.stack || null
    });

    const error = new Error("Invalid or expired sign-in token");
    error.status = 401;
    throw error;
  }
}

// =====================================
// JSON RESPONSE
// =====================================

function sendJson(res, status, data) {
  res.status(status).setHeader("Content-Type", "application/json");
  return res.end(JSON.stringify(data));
}

// =====================================
// CORS
// =====================================

function handleCors(req, res) {
  const origin = req.headers.origin || "";

  const allowed = (
    process.env.JC_ALLOWED_ORIGINS ||
    "https://jc-connect-pi.vercel.app,https://jc-connect.pages.dev"
  )
    .split(",")
    .map(value => value.trim());

  if (allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, OPTIONS"
  );

  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, X-JC-Folder, X-Content-Type, X-File-Size"
  );

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return true;
  }

  return false;
}

// =====================================
// AWS SIGNATURE HELPERS
// =====================================

function awsEncode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, char =>
    "%" + char.charCodeAt(0).toString(16).toUpperCase()
  );
}

function sha256(value) {
  return crypto
    .createHash("sha256")
    .update(value)
    .digest("hex");
}

function hmac(key, value, encoding) {
  return crypto
    .createHmac("sha256", key)
    .update(value)
    .digest(encoding);
}

// =====================================
// BLOMP CONFIGURATION
// =====================================

function getBlompConfig() {
  const endpoint = new URL(
    process.env.BLOMP_S3_ENDPOINT || "https://storage.blomp.com"
  );

  const bucket = process.env.BLOMP_BUCKET;
  const accessKey = process.env.BLOMP_ACCESS_KEY_ID;
  const secretKey = process.env.BLOMP_SECRET_ACCESS_KEY;
  const region = process.env.BLOMP_REGION || "us-east-1";

  if (!bucket || !accessKey || !secretKey) {
    throw new Error("Blomp environment variables are missing");
  }

  if (endpoint.protocol !== "https:") {
    throw new Error("Blomp endpoint must use HTTPS");
  }

  return {
    endpoint,
    bucket,
    accessKey,
    secretKey,
    region
  };
}

// =====================================
// BLOMP PRESIGNED URL
// =====================================

function createPresignedUrl(method, objectKey) {
  const config = getBlompConfig();

  const {
    endpoint,
    bucket,
    accessKey,
    secretKey,
    region
  } = config;

  const keyPath = objectKey
    .split("/")
    .map(awsEncode)
    .join("/");

  const basePath = endpoint.pathname.replace(/\/$/, "");

  const canonicalUri =
    (basePath || "") +
    "/" +
    awsEncode(bucket) +
    "/" +
    keyPath;

  const host = endpoint.host;

  const now = new Date();

  const amzDate = now
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, "");

  const dateStamp = amzDate.slice(0, 8);

  const scope =
    `${dateStamp}/${region}/s3/aws4_request`;

  const query = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${accessKey}/${scope}`,
    "X-Amz-Date": amzDate,
    "X-Amz-Expires": "900",
    "X-Amz-SignedHeaders": "host"
  };

  const canonicalQuery = Object.keys(query)
    .sort()
    .map(key =>
      `${awsEncode(key)}=${awsEncode(query[key])}`
    )
    .join("&");

  const canonicalHeaders = `host:${host}\n`;

  const canonicalRequest = [
    method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD"
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256(canonicalRequest)
  ].join("\n");

  const dateKey = hmac(
    "AWS4" + secretKey,
    dateStamp
  );

  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");

  const signature = hmac(
    signingKey,
    stringToSign,
    "hex"
  );

  const url = new URL(endpoint.origin + canonicalUri);

  url.search =
    canonicalQuery +
    "&X-Amz-Signature=" +
    signature;

  return url.toString();
}

// =====================================
// CREATE BLOMP UPLOAD URL
// =====================================

async function createUploadUrl({
  uid,
  folder,
  contentType,
  size
}) {
  const objectKey =
    `${folder}/${uid}/${crypto.randomUUID()}`;

  const uploadUrl = createPresignedUrl(
    "PUT",
    objectKey
  );

  return {
    uploadUrl,
    objectKey,
    method: "PUT",
    headers: {
      "Content-Type": contentType
    },
    expiresIn: 900
  };
}

// =====================================
// CREATE BLOMP MEDIA URL
// =====================================

async function createMediaUrl(objectKey) {
  if (
    typeof objectKey !== "string" ||
    !/^(posts|stories|profiles)\/[A-Za-z0-9_-]+\/[A-Za-z0-9._-]+$/.test(objectKey)
  ) {
    throw new Error("Invalid Blomp object key");
  }

  return createPresignedUrl("GET", objectKey);
}

// =====================================
// EXPORT FUNCTIONS
// =====================================

module.exports = {
  getFirebaseAdmin,
  verifyFirebaseToken,
  sendJson,
  handleCors,
  createUploadUrl,
  createMediaUrl
};
