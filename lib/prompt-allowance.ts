/**
 * Today's "new prompts" allowance (the `visual` usage kind: one Task 1 visual
 * or one Task 2 question), for the pages that generate prompts. Server only.
 */
import { usageToday } from "./rate-limit";

/** A count, "admin" (no daily limit), or null when it could not be loaded. */
export type PromptAllowance = { used: number; cap: number } | "admin" | null;

export async function promptAllowance(userId: string, admin: boolean): Promise<PromptAllowance> {
  if (admin) return "admin";
  try {
    return (await usageToday(userId)).visuals;
  } catch {
    // Generation still works; the page just cannot show the count.
    return null;
  }
}
