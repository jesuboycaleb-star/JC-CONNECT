
const {
  verifyFirebaseToken,
  sendJson,
  handleCors
} = require("../lib/blomp");

module.exports = async function handler(req, res) {
  if (handleCors(req, res)) return;

  if (req.method !== "POST") {
    return sendJson(res, 405, {
      error: "Method not allowed"
    });
  }

  try {
    await verifyFirebaseToken(req);

    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return sendJson(res, 500, {
        error: "JC AI API key is not configured"
      });
    }

    const messages = Array.isArray(req.body?.messages)
      ? req.body.messages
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
        parts: [{ text: item.content.slice(0, 4000) }]
      }));

    if (!contents.length || contents[contents.length - 1].role !== "user") {
      return sendJson(res, 400, {
        error: "Please send a message"
      });
    }

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=" +
        encodeURIComponent(apiKey),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "You are JC AI, the helpful AI assistant inside JC CONNECT. Be friendly, accurate, and clear."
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

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", data);
      return sendJson(res, 502, {
        error: "JC AI could not generate a response"
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return sendJson(res, 502, {
        error: "JC AI returned an empty response"
      });
    }

    return sendJson(res, 200, { reply });

  } catch (error) {
    console.error("JC AI server error:", error);

    return sendJson(
      res,
      error.status || 500,
      {
        error: error.status === 401
          ? "Please sign in again"
          : "JC AI server error"
      }
    );
  }
};
          
