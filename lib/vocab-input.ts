/**
 * The vocabulary entry a request may send, shared by POST /api/vocab and
 * PATCH /api/vocab/[id]. Trimmed; an empty meaning or example is stored as
 * null. Pure, relative imports only, so unit tests run it directly.
 */
import * as z from "zod";

export const PHRASE_MAX = 120;
export const MEANING_MAX = 300;
export const EXAMPLE_MAX = 400;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : null));

export const vocabInputSchema = z.object({
  phrase: z.string().trim().min(1).max(PHRASE_MAX),
  meaning: optionalText(MEANING_MAX),
  example: optionalText(EXAMPLE_MAX),
});

export type VocabRequest = z.infer<typeof vocabInputSchema>;
