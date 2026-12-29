/**
 * Phase 6, your own Task 1 image: the rules in lib/task1/upload.ts and the
 * extraction in lib/task1/extract.ts, with a fake Gemini.
 *
 * Done-when "Upload, confirm and mark works" is checked end to end against a
 * running server (see the Phase 6 notes); these tests pin the pieces: the
 * image type is read from its bytes, the draft the model returns becomes an
 * editable form and back without loss, the learner's corrections are checked
 * with the upload limits, and the confirmed draft carries no image.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractVisual, confirmedDraftSchema, draftFrom, extractionSchema, UnsupportedImageError } from "../../lib/task1/extract";
import type { Generate } from "../../lib/task1/repair";
import { validateSpec, type ChartSpec } from "../../lib/task1/spec";
import {
  draftFromForm,
  figureText,
  formFromDraft,
  parseFigure,
  sniffImage,
  uploadSubtype,
  uploadTopic,
  validateUpload,
  type ChartForm,
  type UploadDraft,
} from "../../lib/task1/upload";
import type { VisualSpec } from "../../lib/task1/visual";
import { MAP, PROCESS_LINEAR, PROCESS_UPLOAD_LONG } from "./task1-diagram-fixtures";
import { BAR, LINE, PIE, TABLE } from "./task1-fixtures";

const SENTENCE = "The graph below shows household water use in three cities between 2000 and 2020.";

const draft = (...specs: VisualSpec[]): UploadDraft => ({ description: SENTENCE, specs });

describe("sniffImage reads the type from the bytes, not the name", () => {
  const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

  it("knows PNG, JPEG and WebP", () => {
    assert.equal(sniffImage(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), "image/png");
    assert.equal(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0)), "image/jpeg");
    assert.equal(sniffImage(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50)), "image/webp");
  });

  it("refuses GIF, SVG, PDF, a RIFF that is not WebP, and too few bytes", () => {
    assert.equal(sniffImage(bytes(0x47, 0x49, 0x46, 0x38)), null);
    assert.equal(sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
    assert.equal(sniffImage(new TextEncoder().encode("%PDF-1.7")), null);
    assert.equal(sniffImage(bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45)), null);
    assert.equal(sniffImage(new Uint8Array([0xff, 0xd8])), null);
  });
});

describe("validateUpload: the learner's corrected draft", () => {
  it("accepts every generated chart kind, a pair of charts and a process", () => {
    for (const spec of [LINE, BAR, PIE, TABLE]) assert.deepEqual(validateUpload(draft(spec)), [], spec.kind);
    assert.deepEqual(validateUpload(draft(BAR, PIE)), []);
    assert.deepEqual(validateUpload(draft(BAR, BAR)), [], "two charts of one kind are fine in a real paper");
    assert.deepEqual(validateUpload(draft(PROCESS_LINEAR)), []);
  });

  it("uses the looser upload limits: two lines and a zero or negative figure are fine", () => {
    const twoLines: ChartSpec = { ...LINE, series: LINE.series.slice(0, 2) };
    assert.ok(validateSpec(twoLines).length > 0, "a generated line graph needs three lines");
    assert.deepEqual(validateUpload(draft(twoLines)), []);

    const celsius: ChartSpec = { ...LINE, unit: "°C", series: [{ name: "Oslo", values: [-4, -2, 0, 3, 6] }] };
    assert.deepEqual(validateUpload(draft(celsius)), []);
  });

  it("still refuses what cannot be drawn or marked", () => {
    const negativeSlice: ChartSpec = { ...PIE, series: [{ name: "2005", values: [110, -10, 0, 0, 0] }] };
    assert.ok(validateUpload(draft(negativeSlice)).some((e) => /negative slice/.test(e)));

    const notANumber: ChartSpec = { ...LINE, series: [{ name: "A", values: [1, Number.NaN, 3, 4, 5] }, ...LINE.series.slice(1)] };
    assert.ok(validateUpload(draft(notANumber)).some((e) => /not a number/.test(e)));

    const ragged: ChartSpec = { ...BAR, series: [{ name: "Men", values: [1, 2] }] };
    assert.ok(validateUpload(draft(ragged)).some((e) => /must match/.test(e)));

    const sevenLines: ChartSpec = {
      ...LINE,
      series: Array.from({ length: 7 }, (_, i) => ({ name: `City ${i}`, values: [1, 2, 3, 4, 5 + i] })),
    };
    assert.ok(validateUpload(draft(sevenLines)).some((e) => /7 series/.test(e)), "six colours, so six lines at most");

    assert.ok(validateUpload(draft(LINE, BAR, PIE)).some((e) => /at most two charts/.test(e)));
    assert.ok(validateUpload(draft(PROCESS_LINEAR, BAR)).some((e) => /on its own/.test(e)));
    assert.ok(validateUpload(draft(MAP)).some((e) => /Only charts, tables, process diagrams and map lists/.test(e)));
    assert.ok(validateUpload(draft()).some((e) => /no visual/.test(e)));
    assert.ok(validateUpload({ description: "Short", specs: [LINE] }).some((e) => /task sentence/.test(e)));
  });

  it("checks a process for 5 to 9 stages (labels use the longer upload limits)", () => {
    const short = { ...PROCESS_LINEAR, stages: PROCESS_LINEAR.stages.slice(0, 3) };
    assert.ok(validateUpload(draft(short)).some((e) => /3 stages/.test(e)));
  });
});

describe("uploadSubtype and uploadTopic", () => {
  it("saves one chart as its kind, two as mixed, a process as process", () => {
    assert.equal(uploadSubtype([LINE]), "line");
    assert.equal(uploadSubtype([TABLE]), "table");
    assert.equal(uploadSubtype([BAR, PIE]), "mixed");
    assert.equal(uploadSubtype([PROCESS_LINEAR]), "process");
    assert.throws(() => uploadSubtype([MAP]));
  });

  it("uses the first title as the topic, cut to 60 characters", () => {
    assert.equal(uploadTopic([LINE]), LINE.title);
    const long = uploadTopic([{ ...LINE, title: "A".repeat(80) }]);
    assert.ok(long.length <= 60 && long.endsWith("..."));
  });
});

describe("the confirm form: figures are typed as text", () => {
  it("parseFigure reads grouping, a percent sign and signs, and rejects anything else", () => {
    assert.equal(parseFigure("1,234.5"), 1234.5);
    assert.equal(parseFigure(" 45% "), 45);
    assert.equal(parseFigure("-3"), -3);
    assert.equal(parseFigure(".5"), 0.5);
    for (const bad of ["", "n/a", "1.2.3", "12abc", "-"]) assert.ok(Number.isNaN(parseFigure(bad)), bad);
  });

  it("a draft survives the form and back unchanged", () => {
    for (const d of [draft(LINE), draft(BAR, PIE), draft(PROCESS_LINEAR)]) {
      assert.deepEqual(draftFromForm(formFromDraft(d)), d);
    }
  });

  it("the form does not share arrays with the draft, so editing one cannot change the other", () => {
    const d = draft(LINE);
    const form = formFromDraft(d);
    (form.visuals[0] as ChartForm).categories[0] = "1999";
    assert.equal((d.specs[0] as ChartSpec).categories[0], "2000");
  });

  it("an edited figure is validated after parsing", () => {
    const form = formFromDraft(draft(LINE));
    (form.visuals[0] as ChartForm).series[0].values[2] = "abc";
    assert.ok(validateUpload(draftFromForm(form)).some((e) => /not a number/.test(e)));
    assert.equal(figureText(104.5), "104.5");
    assert.equal(figureText(1 / 3), "0.3333");
  });

  it("a grid map cannot become a form (an uploaded map is a list: map-list.test.ts)", () => {
    assert.throws(() => formFromDraft(draft(MAP)));
  });
});

describe("draftFrom: the model's reply as a draft", () => {
  const chart = {
    kind: "line" as const,
    title: "  Water use  ",
    unit: "percent",
    categoryLabel: "Year",
    seriesLabel: "City",
    categories: ["2000", "2010", "2020"],
    series: [{ name: "A", values: [1, 2] }, { name: "B", values: [1, 2, 3, 4] }],
  };

  it("trims labels, normalises the unit, and makes every series one value per category", () => {
    const d = draftFrom({ visual: "chart", description: ` ${SENTENCE} `, charts: [chart] });
    const spec = d.specs[0] as ChartSpec;
    assert.equal(d.description, SENTENCE);
    assert.equal(spec.title, "Water use");
    assert.equal(spec.unit, "%");
    assert.deepEqual(spec.series.map((s) => s.values), [[1, 2, 0], [1, 2, 3]]);
  });

  it("a pie is always in percent; only the first two charts are kept", () => {
    const pie = { ...chart, kind: "pie" as const, unit: "people" };
    const d = draftFrom({ visual: "chart", description: SENTENCE, charts: [pie, chart, chart] });
    assert.equal(d.specs.length, 2);
    assert.equal((d.specs[0] as ChartSpec).unit, "%");
  });

  it("a process keeps its stages in order", () => {
    const d = draftFrom({
      visual: "process",
      description: SENTENCE,
      charts: [],
      process: { title: "Making tea", layout: "linear", stages: [{ label: " Boil water ", detail: "" }] },
    });
    assert.deepEqual(d.specs, [{ kind: "process", title: "Making tea", layout: "linear", stages: [{ label: "Boil water", detail: "" }] }]);
  });

  it("a map without its lists, an unknown picture, or an empty answer is refused", () => {
    const reason = (fn: () => unknown) => {
      try {
        fn();
      } catch (error) {
        return error instanceof UnsupportedImageError ? error.reason : "wrong error";
      }
      return "no error";
    };
    assert.equal(reason(() => draftFrom({ visual: "map", description: SENTENCE, charts: [] })), "map");
    assert.equal(reason(() => draftFrom({ visual: "other", description: SENTENCE, charts: [] })), "other");
    assert.equal(reason(() => draftFrom({ visual: "chart", description: SENTENCE, charts: [] })), "other");
    assert.equal(reason(() => draftFrom({ visual: "process", description: SENTENCE, charts: [], process: null })), "other");
  });
});

describe("extractVisual sends the image once, at low temperature, and keeps nothing", () => {
  it("passes the bytes and type through to Gemini and returns the draft", async () => {
    const calls: Array<Parameters<Generate>[0]> = [];
    const generate: Generate = async (options) => {
      calls.push(options);
      return {
        model: "fake",
        data: {
          visual: "chart",
          description: SENTENCE,
          charts: [{ ...LINE, series: LINE.series.map((s) => ({ ...s })) }],
        },
      };
    };
    const image = { data: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mimeType: "image/jpeg" as const };
    const { draft: d, model } = await extractVisual(image, { generate });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].image, image);
    assert.ok((calls[0].generationConfig?.temperature ?? 1) <= 0.3);
    assert.equal(calls[0].validator, extractionSchema);
    assert.equal(model, "fake");
    assert.deepEqual(d, draft(LINE));
  });
});

describe("confirmedDraftSchema: what the save route accepts", () => {
  it("accepts a chart pair and a process", () => {
    assert.ok(confirmedDraftSchema.safeParse(draft(BAR, PIE)).success);
    assert.ok(confirmedDraftSchema.safeParse(draft(PROCESS_LINEAR)).success);
  });

  it("drops anything that is not the spec, so no image can be stored with it", () => {
    const parsed = confirmedDraftSchema.parse({
      ...draft({ ...LINE, image: "data:image/jpeg;base64,AAAA" } as unknown as ChartSpec),
      image: "data:image/jpeg;base64,AAAA",
    });
    assert.equal(JSON.stringify(parsed).includes("base64"), false);
  });

  it("refuses a grid map, a missing figure (NaN arrives as null), and three visuals", () => {
    assert.equal(confirmedDraftSchema.safeParse(draft(MAP)).success, false);
    const nan = JSON.parse(JSON.stringify(draft({ ...LINE, series: [{ name: "A", values: [1, Number.NaN, 3, 4, 5] }] })));
    assert.equal(confirmedDraftSchema.safeParse(nan).success, false);
    assert.equal(confirmedDraftSchema.safeParse(draft(LINE, BAR, PIE)).success, false);
  });
});

describe("an uploaded process keeps every stage's full wording", () => {
  const LONG = draft(PROCESS_UPLOAD_LONG);

  it("8 to 12 word stage labels pass validation, round-trip through the form, and are accepted by the save route", () => {
    assert.deepEqual(validateUpload(LONG), []);
    assert.deepEqual(draftFromForm(formFromDraft(LONG)), LONG, "the confirm form shows and returns every word");
    const parsed = confirmedDraftSchema.parse(JSON.parse(JSON.stringify(LONG)));
    assert.deepEqual(parsed.specs[0], PROCESS_UPLOAD_LONG);
  });

  it("the extraction asks for the full wording and keeps it as read", async () => {
    const calls: Array<Parameters<Generate>[0]> = [];
    const generate: Generate = async (options) => {
      calls.push(options);
      return {
        model: "fake",
        data: {
          visual: "process",
          description: "The diagram shows how instant coffee is produced.",
          charts: [],
          process: {
            title: PROCESS_UPLOAD_LONG.title,
            layout: "linear",
            stages: PROCESS_UPLOAD_LONG.stages.map((s) => ({ label: `  ${s.label} `, detail: s.detail })),
          },
        },
      };
    };
    const image = { data: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), mimeType: "image/jpeg" as const };
    const { draft: d } = await extractVisual(image, { generate });
    assert.deepEqual(d.specs[0], PROCESS_UPLOAD_LONG, "labels come back in full, only trimmed");
    assert.match(calls[0].prompt, /Keep the full wording of every stage label exactly as printed/);
    const schema = JSON.stringify(calls[0].jsonSchema);
    assert.match(schema, /full label, copied word for word as printed \(up to 15 words\)/);
    assert.doesNotMatch(schema, /at most four words/);
  });
});
