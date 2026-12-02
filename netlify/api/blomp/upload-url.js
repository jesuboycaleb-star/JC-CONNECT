
const { getFirebaseAdmin, verifyFirebaseToken, sendJson, handleCors } = require("../../lib/blomp");

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;

  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  try {
    const user = await verifyFirebaseToken(req);
    const contentType = req.headers["x-content-type"] || req.headers["content-type"];
    const folder = String(req.headers["x-jc-folder"] || "posts").toLowerCase();

    const allowedFolders = ["posts", "stories", "profiles"];
    if (!allowedFolders.includes(folder)) {
      return sendJson(res, 400, { error: "Invalid upload folder" });
    }

    const allowedTypes = [
      "image/jpeg", "image/png", "image/webp", "image/gif",
      "video/mp4", "video/webm", "video/quicktime"
    ];

    if (!allowedTypes.includes(contentType)) {
      return sendJson(res, 400, { error: "Unsupported media type" });
    }

    const maxSize = contentType.startsWith("video/") ? 500 * 1024 * 1024 : 20 * 1024 * 1024;
    const size = Number(req.headers["x-file-size"]);

    if (!Number.isFinite(size) || size <= 0 || size > maxSize) {
      return sendJson(res, 400, { error: "Invalid file size" });
    }

    const { createUploadUrl } = require("../../lib/blomp");
    const result = await createUploadUrl({
      uid: user.uid,
      folder,
      contentType,
      size
    });

    return sendJson(res, 200, result);
  } catch (error) {
    console.error("Blomp upload URL error:", error);
    return sendJson(res, error.status || 500, {
      error: error.message || "Could not prepare upload"
    });
  }
};
                                 
