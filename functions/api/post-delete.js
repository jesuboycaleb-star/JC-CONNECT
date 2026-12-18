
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

async function listDocuments(url, headers) {
  const documents = [];
  let nextPageToken = "";

  do {
    const pageUrl = new URL(url);
    pageUrl.searchParams.set("pageSize", "100");
    if (nextPageToken) {
      pageUrl.searchParams.set("pageToken", nextPageToken);
    }

    const response = await fetch(pageUrl, { headers });
    if (!response.ok) {
      throw new Error("Could not read post activity.");
    }

    const data = await response.json();
    documents.push(...(data.documents || []));
    nextPageToken = data.nextPageToken || "";
  } while (nextPageToken);

  return documents;
}

async function deleteDocument(url, headers) {
  const response = await fetch(url, {
    method: "DELETE",
    headers
  });

  if (!response.ok && response.status !== 404) {
    throw new Error("Could not delete post activity.");
  }
}

async function deleteCollection(base, headers, path) {
  const collectionUrl = docUrl(base, path);
  const documents = await listDocuments(collectionUrl, headers);

  for (const document of documents) {
    const name = document.name;
    const documentUrl = "https://firestore.googleapis.com/v1/" + name;

    // Remove nested comment likes before deleting each comment.
    if (path.split("/").length === 2 &&
        path.endsWith("/comments")) {
      const commentId = name.split("/").pop();
      await deleteCollection(
        base,
        headers,
        path + "/" + commentId + "/likes"
      );
    }

    await deleteDocument(documentUrl, headers);
  }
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
    const token = getBearer(request);
    if (!token) {
      return json(request, { error: "Please sign in." }, 401);
    }

    const user = await authenticate(token, env);
    const body = await request.json().catch(() => ({}));
    const postId = String(body.postId || "").trim();

    if (!/^[a-zA-Z0-9_-]{1,150}$/.test(postId)) {
      return json(request, { error: "Invalid post ID." }, 400);
    }

    const google = await googleAccessToken(env);
    const base = firestoreBase(google.projectId);
    const headers = firestoreHeaders(google.accessToken);

    const postUrl = docUrl(base, "post/" + postId);
    const post = await readDoc(postUrl, headers);

    if (!post) {
      return json(request, { error: "Post not found." }, 404);
    }

    const ownerId = post.fields?.userId?.stringValue || "";

    if (ownerId !== user.uid) {
      return json(
        request,
        { error: "You can only delete your own post." },
        403
      );
    }

    // Delete nested activity before deleting the parent post.
    await deleteCollection(
      base,
      headers,
      "post/" + postId + "/likes"
    );

    await deleteCollection(
      base,
      headers,
      "post/" + postId + "/comments"
    );

    await deleteDocument(postUrl, headers);

    return json(request, {
      success: true,
      message: "Post deleted successfully."
    });
  } catch (error) {
    console.error("JC post deletion error:", error);
    return json(
      request,
      { error: error.message || "Post deletion failed." },
      500
    );
  }
      }
  
