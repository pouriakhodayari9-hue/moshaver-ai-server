
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();

app.use(cors());
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = "gemini-3.5-flash-lite";

// آزمون‌های فعال در حافظه موقت سرور
const examStore = new Map();

app.get("/", (req, res) => {
  res.send("AI Server is running!");
});

app.get("/health", (req, res) => {
  res.json({ status: "ok", message: "Server is healthy" });
});

// ارتباط با Gemini
async function askGemini(prompt) {
  if (!GEMINI_API_KEY) {
    throw new Error("Gemini API key is not configured");
  }

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY
      },
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [{ text: prompt }]
        }],
        generationConfig: {
          temperature: 0.7,
          responseMimeType: "application/json"
        }
      }),
      signal: AbortSignal.timeout(90000)
    }
  );

  const data = await response.json();

  if (!response.ok) {
    console.error("Gemini error:", data);
    throw new Error(
      data.error?.message || "Gemini request failed"
    );
  }

  const answer = data.candidates?.[0]?.content?.parts
    ?.map(part => part.text || "")
    .join("")
    .trim();

  if (!answer) {
    throw new Error("Gemini returned an empty response");
  }

  return answer;
}

// استخراج JSON پاسخ Gemini
function parseAIJson(text) {
  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  return JSON.parse(cleaned);
}

// دستیار هوشمند قبلی
app.post("/api/ask", async (req, res) => {
  try {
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

    const answer = await askGemini(message.trim());

    return res.json({ answer });

  } catch (error) {
    console.error("AI ask error:", error);

    return res.status(500).json({
      error: error.message || "Could not process AI request"
    });
  }
});

// تولید آزمون
app.post("/api/exam/generate", async (req, res) => {
  try {
    const {
      field,
      grade,
      subject,
      topic,
      mode,
      difficulty,
      count,
      duration
    } = req.body || {};

    if (!field || !grade || !subject || !topic) {
      return res.status(400).json({
        success: false,
        error: "اطلاعات آزمون کامل نیست."
      });
    }

    const questionCount = Number(count);

    if (
      !Number.isInteger(questionCount) ||
      questionCount < 1 ||
      questionCount > 30
    ) {
      return res.status(400).json({
        success: false,
        error: "تعداد سؤال باید بین ۱ تا ۳۰ باشد."
      });
    }

    const prompt = `
تو یک طراح حرفه‌ای سؤال آزمون‌های آموزشی فارسی هستی.

برای مشخصات زیر آزمون چهارگزینه‌ای بساز:

رشته: ${field}
پایه: ${grade}
درس: ${subject}
مبحث: ${topic}
نوع آزمون: ${mode || "topic"}
سطح دشواری: ${difficulty || "standard"}
تعداد سؤال: ${questionCount}

قوانین:
- تمام سؤال‌ها فارسی و دقیق باشند.
- هر سؤال دقیقاً چهار گزینه داشته باشد.
- فقط یک گزینه صحیح باشد.
- سؤال‌ها تکراری نباشند.
- پاسخ صحیح و توضیح آموزشی هر سؤال را مشخص کن.
- correctIndex عددی بین صفر تا سه باشد.
- سؤال‌ها مرتبط با درس و مبحث انتخابی باشند.

فقط JSON معتبر با این ساختار برگردان:

{
  "questions": [
    {
      "question": "متن سؤال",
      "options": ["گزینه اول", "گزینه دوم", "گزینه سوم", "گزینه چهارم"],
      "correctIndex": 0,
      "explanation": "توضیح پاسخ"
    }
  ]
}
`;

    const aiText = await askGemini(prompt);
    const parsed = parseAIJson(aiText);

    if (
      !Array.isArray(parsed.questions) ||
      parsed.questions.length !== questionCount
    ) {
      throw new Error("تعداد سؤال‌های تولیدشده معتبر نیست.");
    }

    const questions = parsed.questions.map(q => {
      if (
        typeof q.question !== "string" ||
        !Array.isArray(q.options) ||
        q.options.length !== 4 ||
        !Number.isInteger(q.correctIndex) ||
        q.correctIndex < 0 ||
        q.correctIndex > 3
      ) {
        throw new Error("ساختار یکی از سؤال‌ها نامعتبر است.");
      }

      return {
        question: q.question,
        options: q.options.map(String),
        correctIndex: q.correctIndex,
        explanation: String(q.explanation || "")
      };
    });

    const attemptId = crypto.randomUUID();

    examStore.set(attemptId, {
      questions,
      settings: {
        field,
        grade,
        subject,
        topic,
        mode,
        difficulty,
        duration
      },
      createdAt: Date.now(),
      graded: false
    });

    // پاسخ صحیح به مرورگر فرستاده نمی‌شود
    const publicQuestions = questions.map(q => ({
      question: q.question,
      options: q.options
    }));

    return res.json({
      success: true,
      attemptId,
      questions: publicQuestions
    });

  } catch (error) {
    console.error("Exam generation error:", error);

    return res.status(500).json({
      success: false,
      error: error.message || "ساخت آزمون انجام نشد."
    });
  }
});

// تصحیح آزمون
app.post("/api/exam/grade", async (req, res) => {
  try {
    const { attemptId, answers, elapsedMinutes } = req.body || {};

    if (!attemptId || !Array.isArray(answers)) {
      return res.status(400).json({
        success: false,
        error: "اطلاعات پاسخ‌ها معتبر نیست."
      });
    }

    const attempt = examStore.get(attemptId);

    if (!attempt) {
      return res.status(404).json({
        success: false,
        error: "آزمون پیدا نشد یا اعتبار آن پایان یافته است."
      });
    }

    if (attempt.graded) {
      return res.status(409).json({
        success: false,
        error: "این آزمون قبلاً تصحیح شده است."
      });
    }

    const questions = attempt.questions;

    if (answers.length !== questions.length) {
      return res.status(400).json({
        success: false,
        error: "تعداد پاسخ‌ها با تعداد سؤال‌ها مطابقت ندارد."
      });
    }

    let correct = 0;
    let wrong = 0;
    let unanswered = 0;

    const review = questions.map((q, index) => {
      const selected = answers[index];

      const selectedIndex =
        selected === null || selected === undefined
          ? null
          : Number(selected);

      if (
        selectedIndex !== null &&
        (!Number.isInteger(selectedIndex) ||
         selectedIndex < 0 ||
         selectedIndex > 3)
      ) {
        throw new Error("یکی از پاسخ‌ها نامعتبر است.");
      }

      const isCorrect =
        selectedIndex !== null &&
        selectedIndex === q.correctIndex;

      if (selectedIndex === null) {
        unanswered++;
      } else if (isCorrect) {
        correct++;
      } else {
        wrong++;
      }

      return {
        question: q.question,
        options: q.options,
        selectedIndex,
        correctIndex: q.correctIndex,
        isCorrect,
        explanation: q.explanation
      };
    });

    const total = questions.length;
    const percentage = Math.round((correct / total) * 100);

    const result = {
      total,
      correct,
      wrong,
      unanswered,
      percentage,
      standardScore: null,
      review
    };

    attempt.graded = true;
    attempt.result = result;
    attempt.elapsedMinutes = Number(elapsedMinutes) || 0;

    return res.json({
      success: true,
      result
    });

  } catch (error) {
    console.error("Exam grading error:", error);

    return res.status(500).json({
      success: false,
      error: error.message || "تصحیح آزمون انجام نشد."
    });
  }
});

// پاک‌سازی آزمون‌های قدیمی از حافظه
setInterval(() => {
  const expiry = Date.now() - 24 * 60 * 60 * 1000;

  for (const [id, exam] of examStore.entries()) {
    if (exam.createdAt < expiry) {
      examStore.delete(id);
    }
  }
}, 60 * 60 * 1000);

app.listen(PORT, () => {
  console.log("AI Server running on port " + PORT);
});
