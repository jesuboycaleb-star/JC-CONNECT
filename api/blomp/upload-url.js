
const {
  verifyFirebaseToken,
  sendJson,
  handleCors,
  createUploadUrl
} = require("../../lib/blomp");

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;

  if (req.method !== "POST") {
    return sendJson(res, 405, { error: "Method not allowed" });
  }

  try {
    const user = await verifyFirebaseToken(req);

    const folder = String(req.headers["x-jc-folder"] || "");
    const contentType = String(req.headers["x-content-type"] || "").toLowerCase();
    const size = Number(req.headers["x-file-size"] || 0);

    if (!["posts", "stories"].includes(folder)) {
      return sendJson(res, 400, { error: "Invalid upload folder" });
    }

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "video/mp4",
      "video/webm",
      "video/quicktime"
    ];

    if (!allowedTypes.includes(contentType)) {
      return sendJson(res, 400, { error: "Unsupported photo or video format" });
    }

    const maxSize = contentType.startsWith("video/")
      ? 500 * 1024 * 1024
      : 20 * 1024 * 1024;

    if (!Number.isFinite(size) || size <= 0 || size > maxSize) {
      return sendJson(res, 400, {
        error: contentType.startsWith("video/")
          ? "Video must be no larger than 500 MB"
          : "Photo must be no larger than 20 MB"
      });
    }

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
      error: error.message || "Could not prepare Blomp upload"
    });
  }
};
