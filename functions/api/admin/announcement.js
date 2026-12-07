
import {
  json,
  preflight,
  originAllowed,
  getBearer,
  authenticate,
  bodyJson,
  googleAccessToken,
  firestoreBase,
  firestoreHeaders
} from "../wallet/_shared.js";

const OWNER_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";

const MAX_TITLE = 100;
const MAX_BODY = 3000;

function fsString(value) {
  return { stringValue: String(value ?? "") };
}

function fsBool(value) {
  return { booleanValue: Boolean(value) };
}

function fsTime(value) {
  return { timestampValue: value };
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") {
    return preflight(request);
  }

  if (request.method !== "POST") {
    return json(request, { error: "Method not allowed" }, 405);
  }

  if (!originAllowed(request)) {
    return json(request, { error: "Origin not allowed" }, 403);
  }

  try {
    const idToken = getBearer(request);

    if (!idToken) {
      return json(request, {
        error: "Please sign in as the JC CONNECT owner."
      }, 401);
    }

    const admin = await authenticate(idToken, env);

    if (admin.uid !== OWNER_UID) {
      return json(request, {
        error: "Owner access is required."
      }, 403);
    }

    const body = await bodyJson(request);

    const title = String(body.title || "").trim();
    const message = String(body.body || "").trim();

    if (
      !title ||
      title.length > MAX_TITLE ||
      !message ||
      message.length > MAX_BODY
    ) {
      return json(request, {
        error: "Enter a title (max 100 characters) and message (max 3,000 characters)."
      }, 400);
    }

    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);

    const announcementId =
      "JCA_" + crypto.randomUUID().replace(/-/g, "");

    const createdAt = new Date().toISOString();

    // Load registered JC CONNECT members.
    const userIds = [];
    let pageToken = "";

    do {
      const url = new URL(base + "/User");

      url.searchParams.set("pageSize", "1000");

      if (pageToken) {
        url.searchParams.set("pageToken", pageToken);
      }

      const page = await fetch(url.toString(), { headers });
      const data = await page.json().catch(() => ({}));

      if (!page.ok) {
        throw new Error("Could not load members from Firestore.");
      }

      for (const doc of (data.documents || [])) {
        const id = doc.name.split("/").pop();

        if (id) userIds.push(id);
      }

      pageToken = data.nextPageToken || "";

    } while (pageToken);

    if (!userIds.length) {
      return json(request, {
        error: "No registered member profiles were found."
      }, 404);
    }

    // Send an announcement notification to each member.
    let sentCount = 0;

    for (let start = 0; start < userIds.length; start += 400) {
      const batch = userIds.slice(start, start + 400);

      const writes = batch.map(uid => ({
        update: {
          name:
            `${base}/User/${encodeURIComponent(uid)}/notifications/${announcementId}`,

          fields: {
            type: fsString("announcement"),
            fromName: fsString("JC CONNECT"),
            text: fsString(`${title}: ${message}`),
            title: fsString(title),
            body: fsString(message),
            announcementId: fsString(announcementId),
            read: fsBool(false),
            createdAt: fsTime(createdAt)
          }
        }
      }));

      const committed = await fetch(base + ":commit", {
        method: "POST",
        headers,
        body: JSON.stringify({ writes })
      });

      if (!committed.ok) {
        console.error(
          "Announcement batch failed:",
          committed.status,
          await committed.text()
        );

        return json(request, {
          error: `Publishing stopped after ${sentCount} of ${userIds.length} members. Check Cloudflare logs before retrying.`
        }, 502);
      }

      sentCount += batch.length;
    }

    return json(request, {
      success: true,
      announcementId,
      sentCount
    });

  } catch (error) {
    console.error("Admin announcement error:", error.message);

    return json(request, {
      error: "Announcement service failed. Check Cloudflare settings and function logs."
    }, 500);
  }
}
