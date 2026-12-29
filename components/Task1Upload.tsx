"use client";

/**
 * Your own Task 1 image (plan Phase 6): upload a photo or screenshot of a
 * chart, table, process diagram or map (one, or a pair), check what was read from it,
 * then write and be marked as usual.
 *
 *   1. The photo is shrunk here (canvas, at most 2000 px, JPEG) and sent once
 *      to /api/prompts/extract, which reads it and keeps nothing.
 *   2. The draft comes back as editable fields. Every change is checked
 *      against the same rules the server uses (lib/task1/upload.ts). A chart
 *      is redrawn from the corrected figures. A process is not: its labels
 *      keep a real paper's full wording (up to 15 words), so the photo beside
 *      the stage list is the check, and later pages draw it in taller boxes.
 *      Maps are lists of words and are never drawn (map-list.ts for a
 *      pair, map-single.ts for one).
 *   3. "Save and start" sends only the confirmed figures to
 *      /api/prompts/upload, then starts an attempt.
 *
 * The photo never leaves this page's memory except for that one request: it
 * is decoded with createImageBitmap (no blob: URL, which the CSP would block
 * anyway), and the preview is a data: URL held in state. Nothing goes to
 * localStorage or sessionStorage.
 */
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import ErrorReference from "./ErrorReference";
import Icon from "./Icon";
import MapListFields from "./MapListFields";
import MapSingleFields from "./MapSingleFields";
import Task1Visual from "./Task1Visual";
import { referenceFrom } from "@/lib/error-reference";
import { CHART_KINDS, KIND_NAME, type ChartKind } from "@/lib/task1/spec";
import {
  draftFromForm,
  formFromDraft,
  UPLOAD_MAX_BYTES,
  UPLOAD_MAX_DIMENSION,
  validateUpload,
  type ChartForm,
  type UploadDraft,
  type UploadForm,
  type VisualForm,
} from "@/lib/task1/upload";
import { UPLOAD_LABEL_MAX_WORDS, type ProcessSpec } from "@/lib/task1/process";
import { isMapList, isMapSingle, isProcess } from "@/lib/task1/visual";

type Failure = { message: string; reference: string | null };
type Busy = "reading" | "practice" | "exam" | null;

function messageFrom(body: unknown, fallback: string): string {
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" && error.trim() !== "" ? error : fallback;
}

/** Decodes, shrinks and re-encodes the photo. Throws when the browser cannot decode it. */
async function prepareImage(file: File): Promise<{ blob: Blob; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, UPLOAD_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no canvas");
  // A transparent PNG becomes white, not black, as a JPEG.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.92, 0.8, 0.65]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= UPLOAD_MAX_BYTES) {
      return { blob, preview: canvas.toDataURL("image/jpeg", 0.7) };
    }
  }
  throw new Error("too large");
}

// ---------------------------------------------------------------------------
// Editing one chart: a grid of categories (columns) and series (rows)
// ---------------------------------------------------------------------------

function ChartFields({
  chart,
  index,
  onChange,
}: {
  chart: ChartForm;
  index: number;
  onChange: (next: ChartForm) => void;
}) {
  const id = (name: string) => `up-${index}-${name}`;
  const set = (patch: Partial<ChartForm>) => onChange({ ...chart, ...patch });
  const setCategory = (c: number, value: string) =>
    set({ categories: chart.categories.map((old, i) => (i === c ? value : old)) });
  const setName = (r: number, name: string) =>
    set({ series: chart.series.map((s, i) => (i === r ? { ...s, name } : s)) });
  const setValue = (r: number, c: number, value: string) =>
    set({
      series: chart.series.map((s, i) => (i === r ? { ...s, values: s.values.map((v, j) => (j === c ? value : v)) } : s)),
    });
  const addCategory = () =>
    set({ categories: [...chart.categories, ""], series: chart.series.map((s) => ({ ...s, values: [...s.values, ""] })) });
  const removeCategory = (c: number) =>
    set({
      categories: chart.categories.filter((_, i) => i !== c),
      series: chart.series.map((s) => ({ ...s, values: s.values.filter((_, i) => i !== c) })),
    });
  const addSeries = () => set({ series: [...chart.series, { name: "", values: chart.categories.map(() => "") }] });
  const removeSeries = (r: number) => set({ series: chart.series.filter((_, i) => i !== r) });

  const rowName = (r: number) => chart.series[r].name.trim() || `row ${r + 1}`;
  const columnName = (c: number) => chart.categories[c].trim() || `column ${c + 1}`;

  return (
    <fieldset className="upload-visual">
      <legend className="upload-visual__legend">{index === 0 ? "First visual" : "Second visual"}</legend>
      <div className="upload-fields">
        <div className="field">
          <label htmlFor={id("kind")} className="field__label">
            Type
          </label>
          <select id={id("kind")} value={chart.kind} onChange={(e) => set({ kind: e.target.value as ChartKind })}>
            {CHART_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_NAME[kind]}
              </option>
            ))}
          </select>
        </div>
        <div className="field upload-fields__wide">
          <label htmlFor={id("title")} className="field__label">
            Title
          </label>
          <input id={id("title")} value={chart.title} onChange={(e) => set({ title: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={id("unit")} className="field__label">
            Unit
          </label>
          <input id={id("unit")} value={chart.unit} onChange={(e) => set({ unit: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={id("cat-label")} className="field__label">
            Columns are
          </label>
          <input id={id("cat-label")} value={chart.categoryLabel} onChange={(e) => set({ categoryLabel: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor={id("series-label")} className="field__label">
            Rows are
          </label>
          <input id={id("series-label")} value={chart.seriesLabel} onChange={(e) => set({ seriesLabel: e.target.value })} />
        </div>
      </div>

      <div className="table-scroll" role="region" tabIndex={0} aria-label={`Figures for ${chart.title || "this visual"}`}>
        <table className="data-table upload-grid">
          <caption>
            Figures, one row per {chart.seriesLabel.trim().toLowerCase() || "series"}. Values in {chart.unit.trim() || "the unit above"}.
          </caption>
          <thead>
            <tr>
              <th scope="col">{chart.seriesLabel.trim() || "Rows"}</th>
              {chart.categories.map((category, c) => (
                <th key={c} scope="col">
                  <span className="upload-grid__head">
                    <input
                      aria-label={`Column ${c + 1} name`}
                      className="input upload-grid__input"
                      value={category}
                      onChange={(e) => setCategory(c, e.target.value)}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove column ${columnName(c)}`}
                      onClick={() => removeCategory(c)}
                    >
                      <Icon name="close" />
                    </button>
                  </span>
                </th>
              ))}
              <th scope="col">
                <span className="visually-hidden">Remove row</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {chart.series.map((series, r) => (
              <tr key={r}>
                <th scope="row">
                  <input
                    aria-label={`Row ${r + 1} name`}
                    className="input upload-grid__input"
                    value={series.name}
                    onChange={(e) => setName(r, e.target.value)}
                  />
                </th>
                {series.values.map((value, c) => (
                  <td key={c}>
                    <input
                      aria-label={`${rowName(r)}, ${columnName(c)}`}
                      className="input upload-grid__input upload-grid__num"
                      inputMode="decimal"
                      value={value}
                      onChange={(e) => setValue(r, c, e.target.value)}
                    />
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Remove row ${rowName(r)}`}
                    onClick={() => removeSeries(r)}
                  >
                    <Icon name="close" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="button-row">
        <button type="button" className="button button--secondary" onClick={addCategory}>
          Add a column
        </button>
        <button type="button" className="button button--secondary" onClick={addSeries}>
          Add a row
        </button>
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// Editing a process: the stages in order
// ---------------------------------------------------------------------------

/** Enough rows to show a stage's text in full at a narrow width; CSS grows it further where supported. */
function rowsFor(text: string): number {
  return Math.min(6, Math.max(1, Math.ceil(text.length / 40)));
}

function ProcessFields({ process, onChange }: { process: ProcessSpec; onChange: (next: ProcessSpec) => void }) {
  const set = (patch: Partial<ProcessSpec>) => onChange({ ...process, ...patch });
  const setStage = (s: number, patch: Partial<ProcessSpec["stages"][number]>) =>
    set({ stages: process.stages.map((stage, i) => (i === s ? { ...stage, ...patch } : stage)) });

  return (
    <fieldset className="upload-visual">
      <legend className="upload-visual__legend">Process diagram</legend>
      <div className="upload-fields">
        <div className="field upload-fields__wide">
          <label htmlFor="up-process-title" className="field__label">
            Title
          </label>
          <input id="up-process-title" value={process.title} onChange={(e) => set({ title: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="up-process-layout" className="field__label">
            Shape
          </label>
          <select
            id="up-process-layout"
            value={process.layout}
            onChange={(e) => set({ layout: e.target.value === "cycle" ? "cycle" : "linear" })}
          >
            <option value="linear">A line, start to finish</option>
            <option value="cycle">A cycle, back to the start</option>
          </select>
        </div>
      </div>
      <p id="up-stage-hint" className="field__hint">
        Copy each stage&rsquo;s full wording from your picture, up to {UPLOAD_LABEL_MAX_WORDS} words. Your answer is
        marked against exactly these words.
      </p>
      <ol className="upload-stages">
        {process.stages.map((stage, s) => (
          <li key={s} className="upload-stage">
            <div className="field">
              <label htmlFor={`up-stage-${s}`} className="field__label">
                Stage {s + 1}
              </label>
              {/* A text area, so a long label is shown in full and wraps as it is edited. */}
              <textarea
                id={`up-stage-${s}`}
                className="upload-stage__text"
                rows={rowsFor(stage.label)}
                aria-describedby="up-stage-hint"
                value={stage.label}
                onChange={(e) => setStage(s, { label: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`up-stage-${s}-detail`} className="field__label">
                Note (optional)
              </label>
              <textarea
                id={`up-stage-${s}-detail`}
                className="upload-stage__text"
                rows={rowsFor(stage.detail)}
                value={stage.detail}
                onChange={(e) => setStage(s, { detail: e.target.value })}
              />
            </div>
            <button
              type="button"
              className="icon-button upload-stage__remove"
              aria-label={`Remove stage ${s + 1}`}
              onClick={() => set({ stages: process.stages.filter((_, i) => i !== s) })}
            >
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ol>
      <div className="button-row">
        <button
          type="button"
          className="button button--secondary"
          onClick={() => set({ stages: [...process.stages, { label: "", detail: "" }] })}
        >
          Add a stage
        </button>
      </div>
    </fieldset>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

export default function Task1Upload() {
  const router = useRouter();
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [form, setForm] = useState<UploadForm | null>(null);

  const draft: UploadDraft | null = useMemo(() => (form ? draftFromForm(form) : null), [form]);
  const problems = useMemo(() => (draft ? validateUpload(draft) : []), [draft]);

  async function read(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("image");
    if (!(file instanceof File) || file.size === 0) {
      setFailure({ message: "Choose an image first.", reference: null });
      return;
    }
    setBusy("reading");
    setFailure(null);
    try {
      let prepared: { blob: Blob; preview: string };
      try {
        prepared = await prepareImage(file);
      } catch {
        setFailure({
          message: "This browser could not open that image. Use a PNG, JPEG or WebP picture.",
          reference: null,
        });
        return;
      }
      const body = new FormData();
      body.append("image", prepared.blob, "visual.jpg");
      const response = await fetch("/api/prompts/extract", { method: "POST", body });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFailure({
          message: messageFrom(json, "Could not read your image. Try again."),
          reference: referenceFrom(json, response.headers.get("x-request-id")),
        });
        return;
      }
      setPreview(prepared.preview);
      setForm(formFromDraft((json as { draft: UploadDraft }).draft));
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
    } finally {
      setBusy(null);
    }
  }

  function setVisual(index: number, next: VisualForm) {
    setForm((old) => (old ? { ...old, visuals: old.visuals.map((v, i) => (i === index ? next : v)) } : old));
  }

  async function start(mode: "practice" | "exam") {
    if (!draft || problems.length > 0) return;
    setBusy(mode);
    setFailure(null);
    try {
      const saved = await fetch("/api/prompts/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const savedBody: unknown = await saved.json().catch(() => null);
      if (!saved.ok) {
        setFailure({
          message: messageFrom(savedBody, "Could not save your visual. Try again."),
          reference: referenceFrom(savedBody, saved.headers.get("x-request-id")),
        });
        setBusy(null);
        return;
      }
      const { promptId } = savedBody as { promptId: string };
      const response = await fetch("/api/attempts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ promptId, mode }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setFailure({
          message: messageFrom(body, "Could not start writing. Try again."),
          reference: referenceFrom(body, response.headers.get("x-request-id")),
        });
        setBusy(null);
        return;
      }
      router.push(`/write/${(body as { attemptId: string }).attemptId}`);
    } catch {
      setFailure({ message: "Could not reach the server. Check your connection and try again.", reference: null });
      setBusy(null);
    }
  }

  return (
    <div className="t1-gen">
      <form className="card t1-gen__form" onSubmit={read}>
        <div className="field">
          <label htmlFor="upload-image" className="field__label">
            Image of a chart, table, process diagram or map
          </label>
          <input id="upload-image" name="image" type="file" accept="image/png,image/jpeg,image/webp" />
          <p className="field__hint">
            A photo or screenshot, PNG, JPEG or WebP. It is read once to copy out what it shows and is never stored. For
            before and after maps, use one picture that shows both.
          </p>
        </div>
        <div className="button-row">
          <button type="submit" className="button" disabled={busy !== null}>
            {busy === "reading" ? "Reading the image…" : form ? "Read another image" : "Read the image"}
          </button>
          {busy === "reading" ? (
            <span className="muted" role="status">
              This takes about 10 to 30 seconds.
            </span>
          ) : null}
        </div>
        <p className="muted">Each image read counts as one request towards your daily limit.</p>
      </form>

      {failure ? (
        <div className="alert" role="alert">
          <span>{failure.message}</span>
          <ErrorReference reference={failure.reference} />
        </div>
      ) : null}

      {form && draft ? (
        <section className="card t1-gen__result" aria-labelledby="upload-check-title">
          <h2 id="upload-check-title">Check what was read</h2>
          <p className="muted">
            The AI copied this from your image and can misread it. Compare it with your picture and fix anything that is
            wrong. Your answer will be marked against what you confirm here.
          </p>
          <div className="upload-check">
            {preview ? (
              <figure className="upload-check__image">
                {/* A data: URL in memory; next/image cannot take it, and nothing is fetched. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={preview} alt="Your uploaded image" />
                <figcaption className="muted">Your image (not saved)</figcaption>
              </figure>
            ) : null}
            <div className="upload-check__fields">
              <div className="field">
                <label htmlFor="upload-description" className="field__label">
                  Task sentence
                </label>
                <textarea
                  id="upload-description"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
                <p className="field__hint">
                  The first line of the question, such as &ldquo;The chart below shows…&rdquo;. The usual instruction is
                  added after it.
                </p>
              </div>
              {form.visuals.map((visual, i) =>
                visual.kind === "process" ? (
                  <ProcessFields key={i} process={visual} onChange={(next) => setVisual(i, next)} />
                ) : visual.kind === "map_list" ? (
                  <MapListFields key={i} maps={visual} onChange={(next) => setVisual(i, next)} />
                ) : visual.kind === "map_single" ? (
                  <MapSingleFields key={i} map={visual} onChange={(next) => setVisual(i, next)} />
                ) : (
                  <ChartFields key={i} chart={visual} index={i} onChange={(next) => setVisual(i, next)} />
                ),
              )}
            </div>
          </div>

          {problems.length > 0 ? (
            <div className="notice">
              <div>
                <p>Fix these before you start:</p>
                <ul className="upload-problems">
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : draft.specs.some(isProcess) ? (
            // A real diagram's labels can be long: your own picture beside the stage list is the
            // check, so it is not redrawn here. Later pages draw it with boxes tall enough for them.
            <p className="muted">
              Your picture and the stage list above are what you will write about. Pages after this one draw the stages
              as numbered boxes, from these words.
            </p>
          ) : draft.specs.some(isMapList) ? (
            <p className="muted">
              While you write you will see both feature lists, but not the changes. Your picture is not saved, so keep the
              original beside you.
            </p>
          ) : draft.specs.some(isMapSingle) ? (
            <p className="muted">
              While you write you will see the features and sites, but not the comparisons. Your picture is not saved, so
              keep the original beside you.
            </p>
          ) : (
            <>
              <h3>How it will look</h3>
              <Task1Visual specs={draft.specs} />
            </>
          )}

          <div className="button-row">
            <button
              type="button"
              className="button"
              disabled={busy !== null || problems.length > 0}
              onClick={() => void start("practice")}
            >
              {busy === "practice" ? "Starting…" : "Save and start practice"}
            </button>
            <button
              type="button"
              className="button button--secondary"
              disabled={busy !== null || problems.length > 0}
              onClick={() => void start("exam")}
            >
              {busy === "exam" ? "Starting…" : "Save and start exam mode"}
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
