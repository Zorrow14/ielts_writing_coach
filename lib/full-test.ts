/**
 * Full-test constants and arithmetic (Phase 4), shared by the server and the
 * browser. Pure: no server code.
 */
import { writingBand } from "./marking/bands";

/** Task 1 and Task 2 together, as in the exam. */
export const FULL_TEST_TIME_LIMIT_SEC = 60 * 60;

/** The exam's advice: about 20 minutes on Task 1 and 40 on Task 2. */
export const SUGGESTED_TASK1_SEC = 20 * 60;

/**
 * The Writing band for a full test, or null until both tasks have a band.
 * Computed in code from the two task bands, never asked of the model.
 */
export function fullTestWritingBand(task1Band: number | null, task2Band: number | null): number | null {
  if (task1Band === null || task2Band === null) return null;
  return writingBand(task1Band, task2Band);
}
