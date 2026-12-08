import {
  json, preflight, originAllowed, getBearer, authenticate, bodyJson,
  googleAccessToken, firestoreBase, docUrl, firestoreHeaders
} from "../wallet/_shared.js";

const OWNER_UID = "QssdDimBbcc4ohioUkOuICV3Dlw2";

function value(field) {
  if (!field) return "";
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.integerValue !== undefined) return Number(field.integerValue);
  if (field.timestampValue !== undefined) return field.timestampValue;
  return "";
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);
  if (!["GET", "POST"].includes(request.method)) {
    return json(request, { success: false, error: "Method not allowed." }, 405);
  }
  if (!originAllowed(request)) {
    return json(request, { success: false, error: "Origin not allowed." }, 403);
  }

  try {
    const token = getBearer(request);
    if (!token) return json(request, { success: false, error: "Sign-in required." }, 401);
    const admin = await authenticate(token, env);
    if (admin.uid !== OWNER_UID) {
      return json(request, { success: false, error: "Owner access is required." }, 403);
    }

    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);

    if (request.method === "POST") {
      const body = await bodyJson(request);
      const action = String(body.action || "");
      const announcementId = String(body.announcementId || "");
      const sentCount = Number(body.sentCount);

      if (action !== "announcement.published" ||
          !/^JCA_[a-f0-9]{32}$/i.test(announcementId) ||
          !Number.isSafeInteger(sentCount) || sentCount < 0) {
        return json(request, { success: false, error: "Invalid audit event." }, 400);
      }

      const id = "JCAD_" + crypto.randomUUID().replace(/-/g, "");
      const now = new Date().toISOString();
      const record = {
        fields: {
          action: { stringValue: action },
          details: { stringValue: `Published announcement to ${sentCount} member notification inboxes.` },
          announcementId: { stringValue: announcementId },
          sentCount: { integerValue: String(sentCount) },
          actorUid: { stringValue: admin.uid },
          actorEmail: { stringValue: admin.email || "" },
          createdAt: { timestampValue: now }
        }
      };
      const url = docUrl(base, "adminAuditLogs/" + id) + "?currentDocument.exists=false";
      const saved = await fetch(url, {
        method: "PATCH",
        headers,
        body: JSON.stringify(record)
      });
      if (!saved.ok) {
        console.error("Admin audit write failed:", saved.status, (await saved.text()).slice(0, 300));
        return json(request, { success: false, error: "Action completed, but its audit record could not be saved." }, 502);
      }
      return json(request, { success: true, id });
    }

    const response = await fetch(base + "/adminAuditLogs?pageSize=100", { headers });
    const data = await response.json().catch(() => ({}));
    if (response.status === 404) return json(request, { success: true, logs: [] });
    if (!response.ok) {
      console.error("Admin audit read failed:", response.status, JSON.stringify(data).slice(0, 300));
      return json(request, { success: false, error: "Activity log could not be read." }, 502);
    }

    const logs = (data.documents || []).map(doc => {
      const f = doc.fields || {};
      return {
        id: doc.name.split("/").pop(),
        action: value(f.action),
        details: value(f.details),
        announcementId: value(f.announcementId),
        sentCount: value(f.sentCount),
        actorUid: value(f.actorUid),
        actorEmail: value(f.actorEmail),
        createdAt: value(f.createdAt)
      };
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 50);

    return json(request, { success: true, logs });
  } catch (error) {
    console.error("Admin audit endpoint error:", error.message);
    return json(request, { success: false, error: "Admin activity service failed. Check Cloudflare Pages function logs." }, 500);
  }
}

