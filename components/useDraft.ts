"use client";

/**
 * One attempt's draft in the browser: the text, and autosave to the database
 * every few seconds (never to browser storage). Shared by the single-task
 * editor and the full test, which keeps one draft per task.
 *
 * `elapsedRef` is read when saving, so the stored time used is current
 * without restarting the timer.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

export const AUTOSAVE_MS = 5_000;

export type SaveState = "saved" | "saving" | "unsaved" | "error";

export function saveLabel(state: SaveState): string {
  if (state === "saving") return "Saving…";
  if (state === "error") return "Not saved, retrying";
  if (state === "unsaved") return "Unsaved changes";
  return "Saved";
}

export function useDraft(attemptId: string, initialText: string, elapsedRef: RefObject<number>) {
  const [text, setTextState] = useState(initialText);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const textRef = useRef(initialText);
  const savedTextRef = useRef(initialText);
  /** Set once the answer is handed in: a late autosave must never follow the submit. */
  const lockedRef = useRef(false);

  /** Saves when the text changed (or always, with force). True when the stored draft is current. */
  const save = useCallback(
    async (force = false): Promise<boolean> => {
      if (lockedRef.current) return true;
      const draft = textRef.current;
      if (!force && draft === savedTextRef.current) return true;
      setSaveState("saving");
      try {
        const response = await fetch(`/api/attempts/${attemptId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draftText: draft, timeUsedSec: elapsedRef.current }),
        });
        if (response.ok) {
          savedTextRef.current = draft;
          setSaveState(textRef.current === draft ? "saved" : "unsaved");
          return true;
        }
        setSaveState("error");
        return false;
      } catch {
        setSaveState("error");
        return false;
      }
    },
    [attemptId, elapsedRef],
  );

  useEffect(() => {
    const timer = window.setInterval(() => void save(), AUTOSAVE_MS);
    return () => window.clearInterval(timer);
  }, [save]);

  const setText = useCallback((value: string) => {
    textRef.current = value;
    setTextState(value);
    setSaveState("unsaved");
  }, []);

  const lock = useCallback((locked: boolean) => {
    lockedRef.current = locked;
  }, []);

  return { text, setText, saveState, save, textRef, lock };
}
