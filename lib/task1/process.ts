/**
 * Task 1 process diagrams: spec, validation, key features and layout.
 *
 * Plan, "Rules for process and map visuals": five to nine stages, each with a
 * label of up to four words and an optional one-line detail, laid out as a
 * line or a cycle. Code checks the count and the label length.
 *
 * Uploaded diagrams (Phase 6) are copied from real papers, whose stage labels
 * are often whole sentences, so validateProcess(spec, { upload: true }) allows
 * up to UPLOAD_LABEL_MAX_WORDS words and longer notes. Generated diagrams keep
 * the short limits, so they always fit the standard box.
 *
 * The layout is computed here, not in the component, so the tests can check
 * that every box and every line of text stays inside the drawing and that no
 * two boxes overlap. The component only draws what processLayout returns.
 * Boxes grow taller when a label or note needs more lines than usual; nothing
 * is ever cut off.
 *
 * Pure: no server code, no React. Relative imports only (tests run compiled).
 */
import type { KeyFeature } from "./spec";

export type ProcessLayoutKind = "linear" | "cycle";

export type ProcessStage = {
  /** Up to four words, e.g. "Grapes are crushed" (up to 15 in an upload). */
  label: string;
  /** One optional line of detail; "" when there is none. */
  detail: string;
};

export type ProcessSpec = {
  kind: "process";
  title: string;
  layout: ProcessLayoutKind;
  stages: ProcessStage[];
};

export const PROCESS_STAGES: readonly [number, number] = [5, 9];
export const STAGE_LABEL_MAX_WORDS = 4;

/** Uploads keep a real paper's full wording: a stage label up to 15 words, a note up to about 30. */
export const UPLOAD_LABEL_MAX_WORDS = 15;
export const UPLOAD_LABEL_MAX_CHARS = 120;
export const UPLOAD_DETAIL_MAX_CHARS = 200;

// ---------------------------------------------------------------------------
// Text wrapping: shared by validation and layout, so a valid spec always fits
// ---------------------------------------------------------------------------

/** Characters per line inside a box: label at 15px, detail at 12.5px. */
export const LABEL_CHARS_PER_LINE = 18;
export const DETAIL_CHARS_PER_LINE = 26;
export const MAX_LABEL_LINES = 2;
export const MAX_DETAIL_LINES = 2;

/**
 * Greedy word wrap. A word longer than the line is kept whole on its own line
 * (and then reported by validation as too long, so it never reaches a drawing).
 */
export function wrapWords(text: string, perLine: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= perLine) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function fits(text: string, perLine: number, maxLines: number): boolean {
  const lines = wrapWords(text, perLine);
  return lines.length <= maxLines && lines.every((l) => l.length <= perLine);
}

/**
 * Wrap for drawing: like wrapWords, but a word longer than the line is broken
 * with a hyphen, so no line is ever wider than its box. Only uploaded labels
 * can hold such a word; validation keeps generated ones to words that fit.
 */
export function wrapForBox(text: string, perLine: number): string[] {
  const pieces = text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word) => {
      if (word.length <= perLine) return [word];
      const parts: string[] = [];
      let rest = word;
      while (rest.length > perLine) {
        parts.push(`${rest.slice(0, perLine - 1)}-`);
        rest = rest.slice(perLine - 1);
      }
      return [...parts, rest];
    });
  return wrapWords(pieces.join(" "), perLine);
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/**
 * Every problem with a process spec, as sentences Gemini (or the learner, for
 * an upload) can repair from. Empty when valid. `upload` allows the longer
 * labels and notes of a real paper; the drawing then uses taller boxes.
 */
export function validateProcess(spec: ProcessSpec, options: { upload?: boolean } = {}): string[] {
  const upload = options.upload === true;
  const errors: string[] = [];
  if (spec.title.trim().length < 5 || spec.title.length > 140) {
    errors.push("The process title must be 5 to 140 characters.");
  }
  if (spec.layout !== "linear" && spec.layout !== "cycle") {
    errors.push('layout must be "linear" or "cycle".');
  }
  const [min, max] = PROCESS_STAGES;
  if (spec.stages.length < min || spec.stages.length > max) {
    errors.push(`The process has ${spec.stages.length} stages; it needs ${min} to ${max}.`);
  }
  const seen = new Set<string>();
  spec.stages.forEach((stage, i) => {
    const n = i + 1;
    const label = stage.label.trim();
    const words = label.split(/\s+/).filter(Boolean).length;
    const detail = stage.detail.trim();
    if (!label) errors.push(`Stage ${n} has an empty label.`);
    else if (upload) {
      if (words > UPLOAD_LABEL_MAX_WORDS) {
        errors.push(`Stage ${n} label has ${words} words; use at most ${UPLOAD_LABEL_MAX_WORDS}.`);
      } else if (label.length > UPLOAD_LABEL_MAX_CHARS) {
        errors.push(`Stage ${n} label is ${label.length} characters long; keep it to ${UPLOAD_LABEL_MAX_CHARS}.`);
      }
    } else if (words > STAGE_LABEL_MAX_WORDS) {
      errors.push(`Stage ${n} label "${label}" has ${words} words; use at most ${STAGE_LABEL_MAX_WORDS}.`);
    } else if (!fits(label, LABEL_CHARS_PER_LINE, MAX_LABEL_LINES)) {
      errors.push(`Stage ${n} label "${label}" is too long to fit its box; use shorter words (about 30 characters at most).`);
    }
    if (seen.has(label.toLowerCase())) errors.push(`Stage label "${label}" appears twice; every stage needs its own label.`);
    seen.add(label.toLowerCase());
    if (upload) {
      if (detail.length > UPLOAD_DETAIL_MAX_CHARS) {
        errors.push(`Stage ${n} note is ${detail.length} characters long; keep it to ${UPLOAD_DETAIL_MAX_CHARS}.`);
      }
    } else if (detail && !fits(detail, DETAIL_CHARS_PER_LINE, MAX_DETAIL_LINES)) {
      errors.push(`Stage ${n} detail "${detail.slice(0, 30)}..." is too long; keep it under about 45 characters.`);
    }
  });
  return errors;
}

// ---------------------------------------------------------------------------
// Key features: written by code from the stage list
// ---------------------------------------------------------------------------

function stageText(stage: ProcessStage, n: number): string {
  const detail = stage.detail.trim();
  return `${n}. ${stage.label.trim()}${detail ? ` (${detail})` : ""}`;
}

export function processKeyFeatures(spec: ProcessSpec, chart: number): Omit<KeyFeature, "id">[] {
  const n = spec.stages.length;
  const first = spec.stages[0];
  const last = spec.stages[n - 1];
  const middle = spec.stages.slice(1, -1).map((s, i) => stageText(s, i + 2));
  return [
    {
      chart,
      type: "process_overall",
      text:
        spec.layout === "cycle"
          ? `Overall: a continuous cycle of ${n} stages; after "${last.label}" it returns to "${first.label}".`
          : `Overall: a linear process of ${n} stages, from "${first.label}" to "${last.label}".`,
    },
    { chart, type: "process_start", text: `It begins with stage ${stageText(first, 1)}.` },
    { chart, type: "process_middle", text: `The stages in between, in order: ${middle.join("; ")}.` },
    {
      chart,
      type: "process_end",
      text:
        spec.layout === "cycle"
          ? `The last stage, ${stageText(last, n)}, leads back to the first.`
          : `It ends with stage ${stageText(last, n)}.`,
    },
  ];
}

/** The stage list as the marker reads it: the ground truth for a process. */
export function processText(spec: ProcessSpec, index: number): string {
  return [
    `Visual ${index + 1} (process diagram, ${spec.layout === "cycle" ? "a continuous cycle" : "linear, one way"}): ${spec.title}.`,
    `${spec.stages.length} stages, in order:`,
    ...spec.stages.map((s, i) => `Stage ${stageText(s, i + 1)}`),
    ...(spec.layout === "cycle" ? [`After stage ${spec.stages.length} the cycle returns to stage 1.`] : []),
  ].join("\n");
}

export function describeProcess(spec: ProcessSpec): string {
  const kind = spec.layout === "cycle" ? "a continuous cycle" : "a linear process";
  return `A process diagram: ${spec.title}. It shows ${kind} of ${spec.stages.length} stages, from "${spec.stages[0]?.label}" to "${spec.stages[spec.stages.length - 1]?.label}". Every stage is listed under "Show the stages as a list".`;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export type Rect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

export type ProcessBox = Rect & {
  number: number;
  labelLines: string[];
  detailLines: string[];
  /** Baselines, in drawing units. */
  labelY: number[];
  detailY: number[];
  centreX: number;
};

export type ProcessArrow = { points: Point[] };

export type ProcessLayout = { width: number; height: number; boxes: ProcessBox[]; arrows: ProcessArrow[] };

export const BOX_W = 200;
/** The usual box height; every generated diagram fits it. Longer upload text makes all boxes taller. */
export const BOX_H = 100;
/**
 * Space above and below the text in a box that has grown taller. The most
 * text a generated stage may hold (2 label lines, 2 detail lines: 72) plus
 * twice this is exactly BOX_H, so generated diagrams never change size.
 */
const BOX_PAD_Y = 14;
const GAP_X = 80;
const GAP_Y = 48;
const PAD = 24;
/** The narrow cycle's return path runs in this lane to the right of the boxes. */
const LANE = 36;
const LABEL_LINE = 18;
const DETAIL_LINE = 15;
const TEXT_GAP = 6;
/** The stage number sits in a circle centred on the box's top-left corner. */
export const BADGE_R = 13;

/** Every line of a stage's text, wrapped to its box. Nothing is dropped. */
function stageLines(stage: ProcessStage): { labelLines: string[]; detailLines: string[]; textH: number } {
  const labelLines = wrapForBox(stage.label, LABEL_CHARS_PER_LINE);
  const detailLines = stage.detail.trim() ? wrapForBox(stage.detail, DETAIL_CHARS_PER_LINE) : [];
  const textH =
    labelLines.length * LABEL_LINE + (detailLines.length > 0 ? TEXT_GAP + detailLines.length * DETAIL_LINE : 0);
  return { labelLines, detailLines, textH };
}

/** One height for every box, so rows and arrows stay regular: the usual one, or taller for long text. */
export function processBoxHeight(spec: ProcessSpec): number {
  const tallest = Math.max(0, ...spec.stages.map((stage) => stageLines(stage).textH));
  return Math.max(BOX_H, Math.ceil(tallest + BOX_PAD_Y * 2));
}

function box(spec: ProcessSpec, index: number, x: number, y: number, h: number): ProcessBox {
  const { labelLines, detailLines, textH } = stageLines(spec.stages[index]);
  const top = y + (h - textH) / 2;
  // Baselines sit about 0.75 of a line below each line's top.
  const labelY = labelLines.map((_, i) => top + i * LABEL_LINE + LABEL_LINE * 0.75);
  const detailTop = top + labelLines.length * LABEL_LINE + TEXT_GAP;
  const detailY = detailLines.map((_, i) => detailTop + i * DETAIL_LINE + DETAIL_LINE * 0.75);
  return { x, y, w: BOX_W, h, number: index + 1, labelLines, detailLines, labelY, detailY, centreX: x + BOX_W / 2 };
}

function centre(r: Rect): Point {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** Where the ray from r's centre towards `to` leaves r. */
function edgePoint(r: Rect, to: Point): Point {
  const c = centre(r);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const sx = dx === 0 ? Infinity : r.w / 2 / Math.abs(dx);
  const sy = dy === 0 ? Infinity : r.h / 2 / Math.abs(dy);
  const s = Math.min(sx, sy);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** A straight arrow from box a to box b, starting and ending on their edges. */
function link(a: Rect, b: Rect): ProcessArrow {
  return { points: [edgePoint(a, centre(b)), edgePoint(b, centre(a))] };
}

/**
 * columns = 2: linear stages snake (left to right, then right to left); a
 *   cycle runs down the left column and back up the right one, so the loop
 *   closes across the top.
 * columns = 1: one stage per row; a cycle's return path runs up a lane on
 *   the right.
 */
export function processLayout(spec: ProcessSpec, columns: 1 | 2): ProcessLayout {
  const n = spec.stages.length;
  const boxes: ProcessBox[] = [];
  const arrows: ProcessArrow[] = [];
  const h = processBoxHeight(spec);
  const colX = (c: number) => PAD + c * (BOX_W + GAP_X);
  const rowY = (r: number) => PAD + r * (h + GAP_Y);

  if (columns === 1) {
    for (let i = 0; i < n; i += 1) boxes.push(box(spec, i, PAD, rowY(i), h));
    for (let i = 1; i < n; i += 1) arrows.push(link(boxes[i - 1], boxes[i]));
    const width = PAD * 2 + BOX_W + (spec.layout === "cycle" ? LANE : 0);
    if (spec.layout === "cycle" && n > 1) {
      const last = boxes[n - 1];
      const first = boxes[0];
      const laneX = PAD + BOX_W + LANE - 8;
      arrows.push({
        points: [
          { x: last.x + last.w, y: last.y + last.h / 2 },
          { x: laneX, y: last.y + last.h / 2 },
          { x: laneX, y: first.y + first.h / 2 },
          { x: first.x + first.w, y: first.y + first.h / 2 },
        ],
      });
    }
    return { width, height: rowY(n - 1) + h + PAD, boxes, arrows };
  }

  if (spec.layout === "linear") {
    for (let i = 0; i < n; i += 1) {
      const row = Math.floor(i / 2);
      const leftToRight = row % 2 === 0;
      const col = leftToRight ? i % 2 : 1 - (i % 2);
      boxes.push(box(spec, i, colX(col), rowY(row), h));
    }
    for (let i = 1; i < n; i += 1) arrows.push(link(boxes[i - 1], boxes[i]));
    const rows = Math.ceil(n / 2);
    return { width: colX(1) + BOX_W + PAD, height: rowY(rows - 1) + h + PAD, boxes, arrows };
  }

  // Cycle on two columns: down the left, up the right. With an odd count the
  // left column is one longer and the right column is aligned to the bottom.
  const left = Math.ceil(n / 2);
  for (let i = 0; i < n; i += 1) {
    if (i < left) boxes.push(box(spec, i, colX(0), rowY(i), h));
    else {
      const k = i - left; // 0 = bottom of the right column
      boxes.push(box(spec, i, colX(1), rowY(left - 1 - k), h));
    }
  }
  for (let i = 1; i < n; i += 1) arrows.push(link(boxes[i - 1], boxes[i]));
  if (n > 1) arrows.push(link(boxes[n - 1], boxes[0]));
  return { width: colX(1) + BOX_W + PAD, height: rowY(left - 1) + h + PAD, boxes, arrows };
}
