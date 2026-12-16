/**
 * `npm run smoke` - one live Gemini call with a JSON Schema (plan Phase 1).
 *
 * Goes through lib/gemini/index.ts, the same function every route uses, so a
 * pass means the key, the model id in GEMINI_TEXT_MODEL, the Interactions API
 * call shape and the Zod gate all work together. Run it before each deploy:
 * Google changes model names and free-tier limits without much notice.
 *
 * Reads GEMINI_API_KEY and GEMINI_TEXT_MODEL from .env.local (or the
 * environment). Prints the model id and the parsed answer, never the key.
 *
 * Exit codes: 0 passed, 1 the call or the validation failed, 2 not configured.
 * Spends one request of the key's quota (two if the first answer is invalid).
 */
import * as z from "zod";
import {
  GeminiCallError,
  GeminiOutputError,
  LOW_TEMPERATURE,
  generateJson,
} from "../lib/gemini/index.ts";

try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local: fall back to whatever is already in the environment.
}

if (!process.env.GEMINI_API_KEY?.trim() || !process.env.GEMINI_TEXT_MODEL?.trim()) {
  console.error(
    "smoke: GEMINI_API_KEY and GEMINI_TEXT_MODEL must both be set (in .env.local or the environment).",
  );
  process.exit(2);
}

// A tiny Task 1-shaped request: enough structure (an enum, an array of
// objects, numbers) to prove the schema is honoured, small enough to be cheap.
const SmokeSchema = z.object({
  chartType: z.enum(["line", "bar", "pie"]),
  title: z.string().min(3),
  unit: z.string().min(1),
  points: z
    .array(z.object({ label: z.string().min(1), value: z.number().positive() }))
    .min(3)
    .max(4),
});

const smokeJsonSchema = {
  type: "object",
  properties: {
    chartType: { type: "string", enum: ["line", "bar", "pie"] },
    title: { type: "string" },
    unit: { type: "string" },
    points: {
      type: "array",
      minItems: 3,
      maxItems: 4,
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          value: { type: "number" },
        },
        required: ["label", "value"],
      },
    },
  },
  required: ["chartType", "title", "unit", "points"],
};

const started = Date.now();
try {
  const result = await generateJson({
    systemInstruction:
      "You produce small, original datasets for IELTS Academic Writing Task 1 practice. Reply with JSON only.",
    prompt:
      "Invent a bar chart of 3 or 4 categories on any everyday topic, with a realistic unit and positive values.",
    jsonSchema: smokeJsonSchema,
    validator: SmokeSchema,
    generationConfig: { temperature: LOW_TEMPERATURE },
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`\n  smoke: passed in ${seconds}s`);
  console.log(`  model accepted: ${result.model}`);
  console.log(`  requested:      ${process.env.GEMINI_TEXT_MODEL}`);
  console.log(`  output:         ${JSON.stringify(result.data)}\n`);
  // exitCode, not process.exit(): exiting with a socket still closing trips a
  // libuv assertion on Windows (seen 16 Dec 2026).
  process.exitCode = 0;
} catch (error) {
  if (error instanceof GeminiCallError) {
    console.error(`\n  smoke: FAILED (${error.kind}${error.status ? `, HTTP ${error.status}` : ""}): ${error.message}\n`);
  } else if (error instanceof GeminiOutputError) {
    console.error(`\n  smoke: FAILED (invalid output): ${error.message}\n`);
  } else {
    // The name only: a raw message could in principle echo request details.
    console.error(`\n  smoke: FAILED (${error instanceof Error ? error.name : "error"})\n`);
  }
  process.exitCode = 1;
}
