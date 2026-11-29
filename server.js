
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/", (req, res) => {
  res.send("AI Server is running!");
});

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    message: "Server is healthy"
  });
});

app.post("/api/ask", async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(500).json({
        error: "Gemini API key is not configured"
      });
    }

    const message =
      req.body?.message ||
      req.body?.prompt ||
      req.body?.text ||
      "";

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        error: "Please provide a message"
      });
    }

    if (message.length > 6000) {
      return res.status(400).json({
        error: "Message is too long"
      });
    }

    const response = await fetch(
     "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          contents: [{
            role: "user",
            parts: [{ text: message.trim() }]
          }]
        }),
        signal: AbortSignal.timeout(60000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini API error:", data);

      return res.status(502).json({
        error: "AI service request failed",
        status: response.status,
        details: data.error?.message || "Unknown Gemini error"
      });
    }

    const answer = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!answer) {
      return res.status(502).json({
        error: "AI returned an empty response"
      });
    }

    return res.json({ answer });

  } catch (error) {
    console.error("AI request failed:", error);

    return res.status(500).json({
      error: "Could not process AI request",
      details: error.message
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("AI Server running on port " + PORT);
});
