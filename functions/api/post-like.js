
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
  readDoc
} from "./wallet/_shared.js";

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
    const token = getBearer(request);

    if (!token) {
      return json(request, { error: "Please sign in." }, 401);
    }

    const user = await authenticate(token, env);
    const body = await request.json().catch(() => ({}));

    const postId = String(body.postId || "").trim();
    const action = String(body.action || "").trim();

    if (!/^[a-zA-Z0-9_-]{1,150}$/.test(postId)) {
      return json(request, { error: "Invalid post ID." }, 400);
    }

    if (!["like", "unlike"].includes(action)) {
      return json(request, { error: "Invalid like action." }, 400);
    }

    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);

    const postPath = "post/" + postId;
    const postUrl = docUrl(base, postPath);
    const post = await readDoc(postUrl, headers);

    if (!post) {
      return json(request, { error: "Post not found." }, 404);
    }

    const likeUrl = docUrl(
      base,
      postPath + "/likes/" + user.uid
    );

    if (action === "like") {
      const existing = await readDoc(likeUrl, headers);

      if (!existing) {
        const response = await fetch(likeUrl, {
          method: "PATCH",
          headers,
          body: JSON.stringify({
            fields: {
              userId: { stringValue: user.uid },
              createdAt: {
                timestampValue: new Date().toISOString()
              }
            }
          })
        });

        if (!response.ok) {
          throw new Error("Like could not be saved.");
        }
      }
    } else {
      const response = await fetch(likeUrl, {
        method: "DELETE",
        headers
      });

      if (!response.ok && response.status !== 404) {
        throw new Error("Like could not be removed.");
      }
    }

    return json(request, {
      success: true,
      liked: action === "like",
      message: action === "like"
        ? "Post liked."
        : "Like removed."
    });

  } catch (error) {
    console.error("JC post like error:", error);

    return json(
      request,
      { error: error.message || "Like action failed." },
      500
    );
  }
    }
