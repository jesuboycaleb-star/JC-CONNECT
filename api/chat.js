
const GEMINI_MODEL = "gemini-3.8-flash";

function sendJson(res, status, data) {
  return res.status(status).json(data);
}

function setCors(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Vary", "Origin");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }

  return false;
}

module.exports = async function handler(req, res) {
  if (setCors(req, res)) return;

  if (req.method !== "POST") {
    return sendJson(res, 405, {
      error: "Method not allowed"
    });
  }

  try {
    const firebaseApiKey = process.env.FIREBASE_API_KEY;
    const geminiApiKey = process.env.GEMINI_API_KEY;

    if (!firebaseApiKey || !geminiApiKey) {
      return sendJson(res, 500, {
        error: "JC AI configuration is incomplete"
      });
    }

    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";

    if (!token) {
      return sendJson(res, 401, {
        error: "Please sign in again"
      });
    }

    // Verify Firebase ID token without Firebase Admin.
    const verifyResponse = await fetch(
      "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" +
        encodeURIComponent(firebaseApiKey),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          idToken: token
        })
      }
    );

    const verifiedUser = await verifyResponse.json();
    if (!verifyResponse.ok) {
  console.error("Firebase token verification failed:", verifiedUser.error);
    }
    
    if (
      !verifyResponse.ok ||
      !Array.isArray(verifiedUser.users) ||
      !verifiedUser.users.length
    ) {
      return sendJson(res, 401, {
        error: "Your session is invalid. Please sign in again."
      });
    }

    let body = req.body;

    if (typeof body === "string") {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }

    const messages = Array.isArray(body?.messages)
      ? body.messages
      : [];

    const contents = messages
      .filter(item =>
        item &&
        typeof item.content === "string" &&
        ["user", "assistant"].includes(item.role)
      )
      .slice(-20)
      .map(item => ({
        role: item.role === "assistant" ? "model" : "user",
        parts: [{
          text: item.content.slice(0, 4000)
        }]
      }));

    if (
      !contents.length ||
      contents[contents.length - 1].role !== "user"
    ) {
      return sendJson(res, 400, {
        error: "Please send a message"
      });
    }

    const geminiResponse = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        GEMINI_MODEL +
        ":generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": geminiApiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "You are JC AI, the helpful AI assistant inside JC CONNECT. Be friendly, accurate, clear and respectful. Give useful answers."
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 2048
          }
        })
      }
    );

    const result = await geminiResponse.json();

    if (!geminiResponse.ok) {
      console.error("JC AI generation error:", result);

      return sendJson(res, 502, {
        error: "JC AI could not generate a response"
      });
    }

    const reply = result.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return sendJson(res, 502, {
        error: "JC AI returned an empty response"
      });
    }

    return sendJson(res, 200, {
      reply
    });

  } catch (error) {
    console.error("JC AI server error:", error);

    return sendJson(res, 500, {
      error: "JC AI server error"
    });
  }
};
