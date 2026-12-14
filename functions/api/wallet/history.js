
import {
  json,
  preflight,
  originAllowed,
  getBearer,
  authenticate,
  googleAccessToken,
  firestoreBase,
  docUrl,
  firestoreHeaders,
  fieldValue,
  num
} from "./_shared.js";

async function listRecords(base, headers, path, kind) {
  const response = await fetch(docUrl(base, path) + "?pageSize=50", { headers });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error("Could not read " + kind + " history.");

  const result = await response.json().catch(() => ({}));
  return (result.documents || []).map(doc => {
    const fields = doc.fields || {};
    const get = key => fieldValue(fields[key]);
    return {
      id: doc.name.split("/").pop(),
      kind,
      reference: String(get("reference") || get("giftId") || doc.name.split("/").pop()),
      status: String(get("status") || "confirmed"),
      amountNaira: num(fields.amountNaira || fields.grossNaira),
      amountKobo: num(fields.amountKobo),
      coins: num(fields.coins),
      currency: String(get("currency") || "NGN"),
      giftName: String(get("giftName") || ""),
      emoji: String(get("emoji") || ""),
      senderName: String(get("senderName") || ""),
      recipientName: String(get("recipientName") || ""),
      createdAt: get("createdAt") || get("updatedAt") || null
    };
  });
}

export async function onRequest({ request, env }) {
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "POST") {
    return json(request, { success: false, error: "Method not allowed." }, 405);
  }
  if (!originAllowed(request)) {
    return json(request, { success: false, error: "Origin not allowed." }, 403);
  }

  try {
    const token = getBearer(request);
    if (!token) return json(request, { success: false, error: "Please sign in first." }, 401);

    const user = await authenticate(token, env);
    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);
    const root = "wallets/" + user.uid;

    const groups = await Promise.all([
      listRecords(base, headers, root + "/transactions", "funding"),
      listRecords(base, headers, root + "/sentGifts", "gifts"),
      listRecords(base, headers, root + "/receivedGifts", "received_gifts"),
      listRecords(base, headers, root + "/withdrawals", "withdrawals")
    ]);

    const transactions = groups.flat().sort((a, b) =>
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
    ).slice(0, 100);

    return json(request, { success: true, transactions });
  } catch (error) {
    console.error("Wallet history error:", error.message);
    return json(request, {
      success: false,
      error: error.message || "Wallet history could not be loaded."
    }, 500);
  }
}
