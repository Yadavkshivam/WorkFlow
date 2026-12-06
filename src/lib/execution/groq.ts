import { logger } from "@/lib/logger";

// Groq retires models regularly; override with GROQ_VISION_MODEL / GROQ_TEXT_MODEL.
const VISION_MODEL_PREFERENCES = [
  process.env.GROQ_VISION_MODEL,
  "qwen/qwen3.8-27b",
].filter((m): m is string => !!m);

const TEXT_MODEL_PREFERENCES = [
  process.env.GROQ_TEXT_MODEL,
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
].filter((m): m is string => !!m);

export async function executeGroq(prompt: string, imageBase64?: string | string[]) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error("GROQ_API_KEY is not configured in .env");
  }

  const images = Array.isArray(imageBase64)
    ? imageBase64
    : imageBase64 ? [imageBase64] : [];

  const validImages = images.filter(
    (img): img is string => typeof img === "string" && img.startsWith("data:image/")
  );

  const hasImages = validImages.length > 0;
  const modelsToTry = hasImages ? VISION_MODEL_PREFERENCES : TEXT_MODEL_PREFERENCES;

  logger.info(`Using Groq API... (hasImages: ${hasImages})`);

  let lastError: any = null;
  const attemptSummaries: string[] = [];

  for (const modelName of modelsToTry) {
    try {
      const messages: any[] = [];
      
      let content: any = prompt;
      if (hasImages) {
        content = [
          { type: "text", text: prompt },
          ...validImages.map((image) => ({
            type: "image_url",
            image_url: { url: image }
          }))
        ];
      }

      messages.push({
        role: "user",
        content: content
      });

      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: modelName,
          messages,
          temperature: 0.7,
          max_tokens: 1024,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        const errorMessage = errorData.error?.message || response.statusText;
        const err = new Error(errorMessage) as any;
        err.status = response.status;
        throw err;
      }

      const data = await response.json();
      const text = data.choices?.[0]?.message?.content;

      if (!text) {
        throw new Error("Empty response from Groq");
      }

      logger.info(`Successfully used model: ${modelName}`);
      return text;
    } catch (error: any) {
      lastError = error;
      const status = error.status;
      const message = error.message || "";
      const summary = `${modelName}${status ? ` (${status})` : ''}: ${(typeof message === "string" ? message : String(message)).split("\n")[0]}`;
      attemptSummaries.push(summary);

      if (status === 404) {
        logger.warn(`Model ${modelName} not available: ${(typeof message === "string" ? message : String(message)).split("\n")[0]}`);
      } else if (status === 429) {
        logger.warn(`Model ${modelName} quota exceeded: ${(typeof message === "string" ? message : String(message)).split("\n")[0]}`);
        break; // Don't try other models if quota is exceeded
      } else {
        logger.warn(`Model ${modelName} failed: ${(typeof message === "string" ? message : String(message)).split("\n")[0]}`);
      }
    }
  }

  const errorMsg = lastError?.message || "Unknown error";
  const status = lastError?.status;

  if (status === 404) {
    throw new Error(
      `Groq API models not found or not accessible. ` +
      `Error: ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}`
    );
  } else if (status === 429) {
    throw new Error(
      `Groq API quota exceeded. You've hit rate limits. ` +
      `Error: ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}`
    );
  } else if (status === 401 || status === 403) {
    throw new Error(
      `Groq API authentication failed. Check your GROQ_API_KEY in .env. ` +
      `Error: ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}`
    );
  } else {
    throw new Error(
      `All Groq models failed. ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}${attemptSummaries.length > 0 ? ` | Attempts: ${attemptSummaries.join(' | ')}` : ''}`
    );
  }
}
