import { getEnv } from "@/lib/env";
import {
  type ChatMessage,
  buildExtractionMessages,
  buildRepairMessages,
} from "@/lib/ai/prompt";
import { type ExtractedTask, extractionResultSchema } from "@/lib/ai/schema";

/**
 * AI task extraction against an OpenAI-compatible chat-completions API.
 *
 * - Plain fetch, no SDK; the chat function is injectable for tests.
 * - One repair retry when the model output is not valid JSON / schema.
 * - Per-attempt timeout; failures are classified (timeout / provider error /
 *   invalid output / unconfigured) and never throw to the caller.
 * - The API key stays server-side; only the bounded clean body is sent.
 */

export const AI_TIMEOUT_MS = 15_000;
export const AI_MAX_ATTEMPTS = 2;
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
const RAW_OUTPUT_MAX_CHARS = 20_000;

export type ChatFn = (
  messages: ChatMessage[],
  options: {
    model: string;
    baseUrl: string;
    apiKey: string;
    timeoutMs: number;
  },
) => Promise<{ content: string | null }>;

export type ExtractionInput = { subject: string | null; body: string };

export type ExtractionOutcome =
  | {
      kind: "ok";
      tasks: ExtractedTask[];
      model: string;
      attempts: number;
      rawOutput: string;
    }
  | {
      kind: "error";
      reason: "unconfigured" | "timeout" | "provider_error" | "invalid_output";
      message: string;
      model: string;
      attempts: number;
      rawOutput: string | null;
    };

export class ProviderHttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "ProviderHttpError";
  }
}

export async function defaultChat(
  messages: ChatMessage[],
  options: {
    model: string;
    baseUrl: string;
    apiKey: string;
    timeoutMs: number;
  },
): Promise<{ content: string | null }> {
  const response = await fetch(
    `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${options.apiKey}`,
      },
      body: JSON.stringify({ model: options.model, messages, temperature: 0 }),
      signal: AbortSignal.timeout(options.timeoutMs),
    },
  );

  if (!response.ok) {
    throw new ProviderHttpError(
      `provider returned HTTP ${response.status}`,
      response.status,
    );
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  return { content: data.choices?.[0]?.message?.content ?? null };
}

/** Extracts the JSON object from a model reply (strips fences / prose). */
export function extractJsonObject(text: string): unknown {
  let candidate = text.trim();

  const fence = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) candidate = fence[1].trim();

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("no JSON object found in model output");
  }

  return JSON.parse(candidate.slice(start, end + 1));
}

function classifyError(error: unknown): "timeout" | "provider_error" {
  if (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return "timeout";
  }
  return "provider_error";
}

export async function extractTasks(
  input: ExtractionInput,
  options: { chat?: ChatFn; now?: Date } = {},
): Promise<ExtractionOutcome> {
  const env = getEnv();
  const apiKey = env.OPENAI_API_KEY;
  const model = env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
  const baseUrl = env.OPENAI_BASE_URL || "https://api.openai.com/v1";

  if (!apiKey) {
    return {
      kind: "error",
      reason: "unconfigured",
      message: "OPENAI_API_KEY is not configured",
      model,
      attempts: 0,
      rawOutput: null,
    };
  }

  const chat = options.chat ?? defaultChat;
  const baseMessages = buildExtractionMessages({
    subject: input.subject,
    body: input.body,
    ...(options.now ? { now: options.now } : {}),
  });
  let lastRaw: string | null = null;

  for (let attempt = 1; attempt <= AI_MAX_ATTEMPTS; attempt += 1) {
    let content: string | null;
    try {
      const messages =
        attempt === 1
          ? baseMessages
          : buildRepairMessages(baseMessages, lastRaw ?? "");
      const result = await chat(messages, {
        model,
        baseUrl,
        apiKey,
        timeoutMs: AI_TIMEOUT_MS,
      });
      content = result.content;
    } catch (error) {
      return {
        kind: "error",
        reason: classifyError(error),
        message:
          error instanceof Error
            ? error.message.slice(0, 500)
            : "unknown error",
        model,
        attempts: attempt,
        rawOutput: lastRaw,
      };
    }

    if (content) lastRaw = content;

    if (!content) continue; // empty reply → invalid output, retry with repair

    try {
      const parsed = extractionResultSchema.parse(extractJsonObject(content));
      return {
        kind: "ok",
        tasks: parsed.tasks,
        model,
        attempts: attempt,
        rawOutput: content.slice(0, RAW_OUTPUT_MAX_CHARS),
      };
    } catch {
      // Invalid JSON or schema violation → repair retry next iteration.
    }
  }

  return {
    kind: "error",
    reason: "invalid_output",
    message: "model output failed JSON/schema validation after repair retry",
    model,
    attempts: AI_MAX_ATTEMPTS,
    rawOutput: lastRaw?.slice(0, RAW_OUTPUT_MAX_CHARS) ?? null,
  };
}
