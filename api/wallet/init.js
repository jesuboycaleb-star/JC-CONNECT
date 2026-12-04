const crypto = require("crypto");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function send(res, status, data) {
  return res
    .status(status)
    .setHeader("Content-Type", "application/json")
    .setHeader("Access-Control-Allow-Origin", "*")
    .setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
    .setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization")
    .json(data);
}

function base64url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;

  if (!raw) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT is missing");
  }

  let json;

  try {
    json = raw.trim().startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8");
  } catch {
    throw new Error("Invalid service account format");
  }

  const account = JSON.parse(json);

  if (!account.client_email || !account.private_key) {
    throw new Error("Service account credentials are incomplete");
  }

  account.private_key = account.private_key.replace(/\\n/g, "\n");

  return account;
}

async function verifyFirebaseUser(idToken) {
  const apiKey = process.env.FIREBASE_API_KEY;

  if (!apiKey) {
    throw new Error("FIREBASE_API_KEY is missing");
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ idToken })
    }
  );

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    const firebaseError =
      errorData?.error?.message || "Unknown Firebase authentication error";

    // Safe diagnostic: never log the API key or member ID token.
    console.error("Firebase authentication diagnostic:", {
      status: response.status,
      message: firebaseError
    });

    throw new Error(
      `Firebase authentication failed (${response.status}): ${firebaseError}`
    );
  }

  const data = await response.json();
  const user = data.users && data.users[0];

  if (!user || !user.localId) {
    throw new Error("Authenticated user not found");
  }

  return user.localId;
}

async function getGoogleAccessToken(account) {
  const now = Math.floor(Date.now() / 1000);

  const header = base64url(
    JSON.stringify({
      alg: "RS256",
      typ: "JWT"
    })
  );

  const payload = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    })
  );

  const unsignedToken = `${header}.${payload}`;

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedToken);
  signer.end();

  const signature = signer.sign(account.private_key, "base64url");
  const assertion = `${unsignedToken}.${signature}`;

  const response = await fetch(
    "https://oauth2.googleapis.com/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        grant_type:
          "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion
      })
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok || !data.access_token) {
    console.error("Firebase service account authorization failed:", {
      status: response.status,
      message: data?.error_description || data?.error || "Unknown error"
    });

    throw new Error("Could not authorize Firebase service account");
  }

  return data.access_token;
}

module.exports = async function handler(req, res) {
  Object.entries(corsHeaders).forEach(([key, value]) => {
    res.setHeader(key, value);
  });

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      error: "Method not allowed"
    });
  }

  try {
    const authorization = req.headers.authorization || "";

    const idToken = authorization.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!idToken) {
      return send(res, 401, {
        error: "Sign-in required"
      });
    }

    // UID comes only from Firebase-verified authentication.
    const uid = await verifyFirebaseUser(idToken);

    const account = getServiceAccount();

    const projectId =
      process.env.FIREBASE_PROJECT_ID || account.project_id;

    if (!projectId || account.project_id !== projectId) {
      throw new Error("Firebase project configuration mismatch");
    }

    const accessToken = await getGoogleAccessToken(account);

    const documentUrl =
      `https://firestore.googleapis.com/v1/projects/` +
      `${encodeURIComponent(projectId)}/databases/(default)/documents/` +
      `wallets/${encodeURIComponent(uid)}?currentDocument.exists=false`;

    const now = new Date().toISOString();

    const walletDocument = {
      fields: {
        coinBalance: {
          integerValue: "0"
        },
        creatorEarningsNaira: {
          integerValue: "0"
        },
        advertisingBalanceNaira: {
          integerValue: "0"
        },
        country: {
          stringValue: ""
        },
        currency: {
          stringValue: ""
        },
        createdAt: {
          timestampValue: now
        },
        updatedAt: {
          timestampValue: now
        }
      }
    };

    const response = await fetch(documentUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(walletDocument)
    });

    if (response.ok) {
      return send(res, 200, {
        success: true,
        status: "created"
      });
    }

    const details = await response.text();

    // Existing wallet: never overwrite it.
    if (
      response.status === 409 ||
      details.includes("FAILED_PRECONDITION") ||
      details.includes("ALREADY_EXISTS")
    ) {
      return send(res, 200, {
        success: true,
        status: "alreadyExists"
      });
    }

    console.error("Wallet initialization failed:", {
      status: response.status,
      message: details.slice(0, 500)
    });

    return send(res, 500, {
      error: "Wallet could not be initialized"
    });

  } catch (error) {
    console.error("Wallet initializer error:", error.message);

    return send(res, 500, {
      error: "Wallet initialization failed. Check server logs."
    });
  }
};
  
