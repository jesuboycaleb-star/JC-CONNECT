
import { json, preflight, originAllowed, getBearer, authenticate, googleAccessToken, firestoreBase, docUrl, firestoreHeaders } from "./_shared.js";

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  if (!originAllowed(request)) return json(request, { error: "Origin not allowed" }, 403);

  try {
    const token = getBearer(request);
    if (!token) return json(request, { error: "Sign-in required" }, 401);

    const user = await authenticate(token, env);
    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const url = docUrl(base, "wallets/" + user.uid) + "?currentDocument.exists=false";
    const now = new Date().toISOString();

    const r = await fetch(url, {
      method: "PATCH",
      headers: firestoreHeaders(google.accessToken),
      body: JSON.stringify({
        fields: {
          coinBalance: { integerValue: "0" },
          creatorEarningsNaira: { integerValue: "0" },
          advertisingBalanceNaira: { integerValue: "0" },
          country: { stringValue: "" },
          currency: { stringValue: "" },
          createdAt: { timestampValue: now },
          updatedAt: { timestampValue: now }
        }
      })
    });

    if (r.ok) return json(request, { success: true, status: "created" });

    const detail = await r.text();
    if (r.status === 409 || detail.includes("ALREADY_EXISTS") || detail.includes("FAILED_PRECONDITION")) {
      return json(request, { success: true, status: "alreadyExists" });
    }

    console.error("Wallet init Firestore error", r.status, detail.slice(0, 400));
    return json(request, { error: "Wallet could not be initialized" }, 500);
  } catch (e) {
    console.error("Wallet init error", e.message);
    return json(request, { error: "Wallet initialization failed. Check Cloudflare function logs." }, 500);
  }
      }
