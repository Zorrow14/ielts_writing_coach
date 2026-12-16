/**
 * Splits an essay into plain and corrected pieces for the annotated view.
 * Pure: the result page renders the pieces, tests check them.
 *
 * Each correction's `original` is found case-insensitively with any run of
 * whitespace matching any other, the first time it occurs that does not
 * overlap one already placed. A correction that cannot be placed is left out
 * of the essay view (it still shows in the corrections list).
 */
export type Annotatable = { original: string; correction: string; category: string; reason: string };

export type Piece = { text: string; note?: Annotatable; index?: number };

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pattern(original: string): RegExp | null {
  const words = original.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  return new RegExp(words.map(escapeRegExp).join("\\s+"), "gi");
}

export function annotate(essay: string, corrections: readonly Annotatable[]): Piece[] {
  const spans: Array<{ start: number; end: number; index: number }> = [];

  corrections.forEach((note, index) => {
    const re = pattern(note.original);
    if (!re) return;
    for (const match of essay.matchAll(re)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (spans.every((s) => end <= s.start || start >= s.end)) {
        spans.push({ start, end, index });
        return;
      }
    }
  });

  spans.sort((a, b) => a.start - b.start);
  const pieces: Piece[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) pieces.push({ text: essay.slice(cursor, span.start) });
    pieces.push({ text: essay.slice(span.start, span.end), note: corrections[span.index], index: span.index });
    cursor = span.end;
  }
  if (cursor < essay.length) pieces.push({ text: essay.slice(cursor) });
  return pieces;
}
