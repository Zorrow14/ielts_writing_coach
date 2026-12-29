/**
 * The only module that talks to Gemini. Server-only by construction: it reads
 * GEMINI_API_KEY, and the guard below fails loudly if it is ever pulled into a
 * client bundle.
 *
 * Every call asks for structured JSON (the Interactions API's
 * `response_format` with a JSON Schema) and is validated with Zod before the
 * result is trusted. Gemini ignores some JSON Schema keywords (minLength,
 * uniqueItems and others), so the Zod schema is the real gate and the JSON
 * Schema only steers the model.
 *
 * On invalid output the call is retried exactly once, then gives up with a
 * GeminiOutputError. Quota errors are never retried.
 *
 * Pattern from the speaking app's lib/gemini/index.ts, which has run against
 * the live API. Call shape checked against
 * https://ai.google.dev/gemini-api/docs/structured-output on 15 Dec 2026.
 *
 * IMPORT RULE: this file is also loaded by scripts/smoke.mts on Node's native
 * type stripping, which cannot resolve extensionless relative imports. Import
 * packages only, and `import type` for anything relative.
 */
import { GoogleGenAI } from "@google/genai";
import type * as z from "zod";

if (typeof window !== "undefined") {
  throw new Error(
    "lib/gemini is server-only: it holds the API key and must never be imported into a client component.",
  );
}

/** Thrown when Gemini is reachable but its answer cannot be trusted. */
export class GeminiOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiOutputError";
  }
}

/**
 * Why a Gemini call failed, mapped to something the caller can act on.
 *
 * `quota` is deliberately separate from `overloaded`: retrying an overloaded
 * model may work, retrying a quota error cannot, and burning a second request
 * to confirm that is exactly what the daily cap exists to prevent.
 */
export type GeminiFailureKind =
  | "quota"
  | "overloaded"
  | "timeout"
  | "safety"
  | "bad_request"
  | "auth"
  | "unknown";

export class GeminiCallError extends Error {
  readonly kind: GeminiFailureKind;
  readonly status?: number;

  constructor(kind: GeminiFailureKind, message: string, status?: number) {
    super(message);
    this.name = "GeminiCallError";
    this.kind = kind;
    this.status = status;
  }

  /** True when a second attempt could plausibly succeed. */
  get retryable(): boolean {
    return this.kind === "overloaded";
  }
}

/** How long to wait for one Gemini call before giving up. */
export const GEMINI_TIMEOUT_MS = 55_000;

/** Pause before the one retry of an overloaded call. */
export const OVERLOAD_RETRY_DELAY_MS = 2_000;

/** Temperature for marking and validation passes: a mark wants no creativity. */
export const LOW_TEMPERATURE = 0.2;

/** Turns an SDK rejection into a classified error. Never includes the key. */
export function classifyGeminiError(cause: unknown): GeminiCallError {
  const status =
    typeof cause === "object" && cause !== null && "status" in cause
      ? Number((cause as { status: unknown }).status)
      : undefined;
  const raw = cause instanceof Error ? cause.message : String(cause);
  // Lower-cased for matching only; the raw text is never sent to the client.
  const text = raw.toLowerCase();

  if (cause instanceof Error && cause.name === "TimeoutError") {
    return new GeminiCallError("timeout", "Gemini did not respond in time.");
  }
  if (
    text.includes("aborted") ||
    text.includes("timed out") ||
    text.includes("timeout")
  ) {
    return new GeminiCallError("timeout", "Gemini did not respond in time.");
  }
  if (status === 429 || text.includes("rate limit") || text.includes("quota")) {
    return new GeminiCallError(
      "quota",
      "Gemini refused the request: rate limit or quota reached.",
      status,
    );
  }
  if (status === 503 || status === 500 || text.includes("high demand")) {
    return new GeminiCallError(
      "overloaded",
      "Gemini is overloaded right now.",
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new GeminiCallError("auth", "Gemini rejected the API key.", status);
  }
  if (text.includes("safety") || text.includes("blocked")) {
    return new GeminiCallError(
      "safety",
      "Gemini blocked the content of that request.",
      status,
    );
  }
  if (status === 400 || status === 404 || status === 422) {
    return new GeminiCallError(
      "bad_request",
      "Gemini rejected the shape of the request.",
      status,
    );
  }
  return new GeminiCallError("unknown", "Gemini call failed.", status);
}

let cached: GoogleGenAI | undefined;

function client(): GoogleGenAI {
  if (!cached) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY is not set. Add it to .env.local (and to the Vercel project).",
      );
    }
    cached = new GoogleGenAI({ apiKey });
  }
  return cached;
}

/** The text model, from GEMINI_TEXT_MODEL. Saved with every evaluation. */
export function modelName(): string {
  const model = process.env.GEMINI_TEXT_MODEL?.trim();
  if (!model) {
    throw new Error(
      "GEMINI_TEXT_MODEL is not set. See .env.example for a suggested value.",
    );
  }
  return model;
}

export type GenerationConfig = {
  temperature?: number;
  seed?: number;
  /**
   * How much the model reasons before it answers. Left out, the model's own
   * default applies (minimal on Flash-Lite). low, medium and high are the
   * levels current Flash models share
   * (https://ai.google.dev/gemini-api/docs/thinking, 29 Dec 2026).
   */
  thinking_level?: "low" | "medium" | "high";
};

/** Raw image bytes and their checked type: PNG, JPEG or WebP. */
export type InlineImage = { data: Uint8Array; mimeType: "image/png" | "image/jpeg" | "image/webp" };

export type JsonResult<T> = {
  data: T;
  /** The model the API reports it used, falling back to the requested one. */
  model: string;
};

/** Reads the model id off a response without trusting its shape. */
function reportedModel(interaction: unknown): string | undefined {
  if (typeof interaction !== "object" || interaction === null) return undefined;
  const value = (interaction as { model?: unknown }).model;
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/**
 * One Gemini call that must come back as schema-valid JSON, with a single
 * retry. `store: false` keeps Google from retaining the request for later
 * retrieval: requests carry the user's essays.
 *
 * At most two attempts in total, shared between transport failures and
 * validation failures. A quota (or any non-retryable) error ends the loop
 * immediately.
 *
 * The Task 1 visual generator's repair loop (send the validation error back,
 * at most twice) is a separate layer built on top of this in Phase 2, because
 * it changes the prompt between attempts rather than repeating it.
 */
export async function generateJson<T extends z.ZodTypeAny>(options: {
  systemInstruction: string;
  prompt: string;
  jsonSchema: object;
  validator: T;
  generationConfig?: GenerationConfig;
  /**
   * An uploaded image (Phase 6), sent inline as base64 and never stored:
   * `store: false` below, and the bytes live only in this request's memory.
   */
  image?: InlineImage;
}): Promise<JsonResult<z.infer<T>>> {
  // The Interactions API takes a list of steps, not bare content parts: the
  // prompt (and any image) goes inside one `user_input` step. The docs ask for
  // the text before a single image
  // (https://ai.google.dev/gemini-api/docs/image-understanding, 16 Dec 2026).
  const input = [
    {
      type: "user_input" as const,
      content: [
        { type: "text" as const, text: options.prompt },
        ...(options.image
          ? [
              {
                type: "image" as const,
                data: Buffer.from(options.image.data).toString("base64"),
                mime_type: options.image.mimeType,
                // Chart labels and small figures need the finer tiling.
                resolution: "high" as const,
              },
            ]
          : []),
      ],
    },
  ];

  let lastProblem = "";

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let interaction;
    try {
      interaction = await client().interactions.create(
        {
          model: modelName(),
          system_instruction: options.systemInstruction,
          input,
          store: false,
          ...(options.generationConfig
            ? { generation_config: options.generationConfig }
            : {}),
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: options.jsonSchema,
          },
        },
        {
          timeout_ms: GEMINI_TIMEOUT_MS,
          // Retries are handled here, once, and never for quota errors - the
          // SDK's own backoff would quietly spend extra quota.
          retries: { strategy: "none" },
        },
      );
    } catch (cause) {
      const error = classifyGeminiError(cause);
      if (!error.retryable || attempt === 2) throw error;
      lastProblem = error.message;
      // An overloaded model often recovers within a second or two; an
      // immediate retry usually meets the same overload.
      await new Promise((resolve) => setTimeout(resolve, OVERLOAD_RETRY_DELAY_MS));
      continue;
    }

    const text = interaction.output_text;
    if (!text) {
      lastProblem = "Gemini returned an empty response.";
      continue;
    }

    let candidate: unknown;
    try {
      candidate = JSON.parse(text);
    } catch {
      lastProblem = "Gemini returned text that is not valid JSON.";
      continue;
    }

    const parsed = options.validator.safeParse(candidate);
    if (parsed.success) {
      return {
        data: parsed.data,
        model: reportedModel(interaction) ?? modelName(),
      };
    }

    lastProblem = parsed.error.issues
      .slice(0, 3)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
  }

  throw new GeminiOutputError(
    `Gemini did not return usable output after one retry. Last problem: ${lastProblem}`,
  );
}
