import { task } from "@trigger.dev/sdk/v3";
import Groq from "groq-sdk";

const GROQ_MODELS = [
  process.env.GROQ_TEXT_MODEL,
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
].filter((m): m is string => !!m);

async function executeGroqWithFallback(
  prompt: string,
  systemPrompt?: string,
  visionImages?: string[]
): Promise<string> {
  if (!process.env.GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is not configured.");
  }

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  let lastError: any = null;
  const attemptSummaries: string[] = [];

  for (const modelName of GROQ_MODELS) {
    try {
      const messages: any[] = [];

      if (systemPrompt) {
        messages.push({ role: "system", content: systemPrompt });
      }

      // Groq vision support (only on llava or future vision models)
      if (visionImages && visionImages.length > 0) {
        const contentParts: any[] = [{ type: "text", text: prompt }];
        for (const image of visionImages) {
          contentParts.push({
            type: "image_url",
            image_url: { url: image },
          });
        }
        messages.push({ role: "user", content: contentParts });
      } else {
        messages.push({ role: "user", content: prompt });
      }

      const response = await groq.chat.completions.create({
        model: modelName,
        messages,
        temperature: 0.7,
        max_tokens: 1024,
      });

      const result = response.choices[0]?.message?.content ?? "";
      console.log(`[Groq Task] Successfully used model: ${modelName}`);
      return result;
    } catch (error: any) {
      lastError = error;
      const status = error.status ?? error?.error?.status;
      const message = error.message ?? "";
      const summary = `${modelName}${status ? ` (${status})` : ''}: ${(typeof message === "string" ? message : String(message)).split("\n")[0]}`;
      attemptSummaries.push(summary);

      console.warn(`[Groq Task] Model ${modelName} failed:`, (typeof message === "string" ? message : String(message)).split("\n")[0]);

      if (status === 429) {
        break; // Quota exceeded — stop trying other models
      }
    }
  }

  const errorMsg = lastError?.message ?? "Unknown error";
  if (errorMsg.includes("401") || errorMsg.includes("Unauthorized")) {
    throw new Error(`Groq API key is invalid or unauthorised. ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}`);
  } else if (errorMsg.includes("429")) {
    throw new Error(`Groq API quota exceeded. Please retry later. ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}`);
  } else {
    throw new Error(`Groq models failed: ${(typeof errorMsg === "string" ? errorMsg : String(errorMsg)).split("\n")[0]}${attemptSummaries.length > 0 ? ` | Attempts: ${attemptSummaries.join(' | ')}` : ''}`);
  }
}

export const groqTask = task({
  id: "groq-inference",
  maxDuration: 300,
  run: async (payload: {
    prompt: string;
    systemPrompt?: string;
    visionImages?: string[];
  }) => {
    const result = await executeGroqWithFallback(
      payload.prompt,
      payload.systemPrompt,
      payload.visionImages
    );

    return {
      output: result,
      Response: result,
      result,
    };
  },
});
