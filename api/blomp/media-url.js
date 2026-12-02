
const {
  verifyFirebaseToken,
  sendJson,
  handleCors,
  createMediaUrl
} = require("../../lib/blomp");

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;

  if (req.method !== "GET") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  try {
    await verifyFirebaseToken(req);

    const key = String(req.query.key || "");

    if (
      !key ||
      key.length > 1024 ||
      key.startsWith("/") ||
      key.includes("..")
    ) {
      return sendJson(res, 400, { error: "Invalid media key" });
    }

    const url = await createMediaUrl(key);

    return sendJson(res, 200, {
      url,
      expiresIn: 900
    });
  } catch (error) {
    console.error("Blomp media URL error:", error);

    return sendJson(res, error.status || 500, {
      error: error.message || "Could not retrieve media"
    });
  }
};
