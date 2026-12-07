
const crypto = require("crypto");

const APP_ORIGIN = "https://jc-connect.pages.dev";
const OWNER_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";

function send(res, status, data) {
  res.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  return res.status(status).json(data);
}

function b64url(value) {
  return Buffer.from(value)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("Missing FIREBASE_SERVICE_ACCOUNT");

  const value = raw.trim().startsWith("{")
    ? raw
    : Buffer.from(raw, "base64").toString("utf8");

  return JSON.parse(value);
}

async function getGoogleToken(account) {
  const now = Math.floor(Date.now() / 1000);

  const unsigned =
    b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) +
    "." +
    b64url(JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    }));

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();

  const assertion =
    unsigned + "." + signer.sign(account.private_key, "base64url");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });

  const data = await response.json();

  if (!response.ok || !data.access_token) {
    throw new Error("Google service authentication failed");
  }

  return data.access_token;
}

async function verifyAdmin(idToken) {
  const key = process.env.FIREBASE_API_KEY;

  if (!key) throw new Error("Missing FIREBASE_API_KEY");

  const response = await fetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
      encodeURIComponent(key),
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ idToken })
    }
  );

  const data = await response.json();

  if (!response.ok || !data.users || !data.users[0]) {
    return false;
  }

  return data.users[0].localId === OWNER_UID;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", APP_ORIGIN);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return send(res, 405, {
      success: false,
      error: "Method not allowed"
    });
  }

  try {
    if (req.headers.origin && req.headers.origin !== APP_ORIGIN) {
      return send(res, 403, {
        success: false,
        error: "Origin not allowed"
      });
    }

    const match = String(req.headers.authorization || "")
      .match(/^Bearer\s+(.+)$/i);

    if (!match) {
      return send(res, 401, {
        success: false,
        error: "Sign in required"
      });
    }

    if (!await verifyAdmin(match[1])) {
      return send(res, 403, {
        success: false,
        error: "Admin access required"
      });
    }

    const title = String((req.body && req.body.title) || "").trim();
    const body = String((req.body && req.body.body) || "").trim();

    if (!title || !body) {
      return send(res, 400, {
        success: false,
        error: "Enter an announcement title and message"
      });
    }

    if (title.length > 120 || body.length > 3000) {
      return send(res, 400, {
        success: false,
        error: "Title or message is too long"
      });
    }

    const account = getServiceAccount();
    const projectId =
      process.env.FIREBASE_PROJECT_ID || account.project_id;

    if (
      !projectId ||
      (account.project_id && account.project_id !== projectId)
    ) {
      throw new Error(
        "Firebase project ID is missing or does not match the service account"
      );
    }

    const token = await getGoogleToken(account);

    const base =
      "https://firestore.googleapis.com/v1/projects/" +
      encodeURIComponent(projectId) +
      "/databases/(default)/documents";

    const announcementId =
      "announcement_" +
      Date.now() +
      "_" +
      crypto.randomBytes(4).toString("hex");

    let pageToken = "";
    let sentCount = 0;

    do {
      const listUrl =
        base +
        "/User?pageSize=1000" +
        (pageToken
          ? "&pageToken=" + encodeURIComponent(pageToken)
          : "");

      const listResponse = await fetch(listUrl, {
        headers: {
          Authorization: "Bearer " + token
        }
      });

      const listData = await listResponse.json();

      if (!listResponse.ok) {
        throw new Error("Could not read JC CONNECT members from Firestore");
      }

      for (const member of (listData.documents || [])) {
        const uid = member.name.split("/").pop();
        if (!uid) continue;

        const notification = {
          fields: {
            type: { stringValue: "announcement" },
            fromName: { stringValue: "JC CONNECT" },
            text: { stringValue: title + ": " + body },
            title: { stringValue: title },
            body: { stringValue: body },
            announcementId: { stringValue: announcementId },
            read: { booleanValue: false },
            createdAt: {
              timestampValue: new Date().toISOString()
            }
          }
        };

        const createUrl =
          base +
          "/User/" +
          encodeURIComponent(uid) +
          "/notifications?documentId=" +
          encodeURIComponent(announcementId);

        const write = await fetch(createUrl, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(notification)
        });

        if (write.ok) {
          sentCount++;
        } else if (write.status !== 409) {
          throw new Error(
            "Could not create a member notification (HTTP " +
            write.status +
            ")"
          );
        }
      }

      pageToken = listData.nextPageToken || "";
    } while (pageToken);

    return send(res, 200, {
      success: true,
      announcementId,
      sentCount
    });

  } catch (error) {
    console.error("JC CONNECT announcement error:", error);

    return send(res, 500, {
      success: false,
      error: error.message || "Announcement service failed"
    });
  }
};
