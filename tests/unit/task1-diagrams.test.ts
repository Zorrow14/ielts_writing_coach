/**
 * Phase 3: process diagrams and maps.
 *
 * Done-when items covered here:
 *   - "Renderer tests cover bounds and overlaps": processLayout and mapLayout
 *     (the only source of positions for components/ProcessDiagram.tsx and
 *     components/MapView.tsx) keep every shape and label inside the drawing,
 *     and boxes and labels clear of each other; validation rejects features
 *     outside the grid and overlapping buildings.
 *   - "Marking works with the stage list or change list as ground truth": the
 *     evidence pass is given the stage list, or both maps plus the change list
 *     that code computed.
 * The ten-prompt live check is `npm run live:visuals`.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateMap, generateProcess } from "../../lib/task1/diagrams";
import { generateTask1 } from "../../lib/task1/generate";
import {
  CELL,
  compareMaps,
  mapLayout,
  segmentHitsBox,
  validateMap,
  type MapFeature,
  type MapSpec,
  type PxRect,
} from "../../lib/task1/map";
import {
  BADGE_R,
  BOX_H,
  LABEL_CHARS_PER_LINE,
  DETAIL_CHARS_PER_LINE,
  UPLOAD_DETAIL_MAX_CHARS,
  UPLOAD_LABEL_MAX_CHARS,
  UPLOAD_LABEL_MAX_WORDS,
  processBoxHeight,
  processKeyFeatures,
  processLayout,
  validateProcess,
  wrapForBox,
  wrapWords,
  type ProcessLayout,
  type ProcessSpec,
} from "../../lib/task1/process";
import { MAX_REPAIRS, VisualRejectedError } from "../../lib/task1/repair";
import { groundTruthText, task1KeyFeatures, validateTask1 } from "../../lib/task1/visual";
import { coachTask1, markTask1 } from "../../lib/marking/task1";
import { MAP, PROCESS_CYCLE, PROCESS_LINEAR, PROCESS_UPLOAD_LONG, cloneMap } from "./task1-diagram-fixtures";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type Rect = { x: number; y: number; w: number; h: number };

function inside(r: Rect, width: number, height: number): boolean {
  return r.x >= 0 && r.y >= 0 && r.x + r.w <= width && r.y + r.h <= height;
}

function overlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function onEdge(p: { x: number; y: number }, r: Rect): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
  const withinX = p.x >= r.x - 0.5 && p.x <= r.x + r.w + 0.5;
  const withinY = p.y >= r.y - 0.5 && p.y <= r.y + r.h + 0.5;
  return ((near(p.x, r.x) || near(p.x, r.x + r.w)) && withinY) || ((near(p.y, r.y) || near(p.y, r.y + r.h)) && withinX);
}

/** A process of n stages with labels and details as long as validation allows. */
function longProcess(n: number, layout: "linear" | "cycle"): ProcessSpec {
  return {
    kind: "process",
    title: `A long process of ${n} stages`,
    layout,
    stages: Array.from({ length: n }, (_, i) => ({
      label: `Material ${i + 1} thoroughly washed`,
      detail: i % 2 === 0 ? "with water at about forty degrees" : "",
    })),
  };
}

function checkProcessLayout(layout: ProcessLayout, where: string) {
  for (const box of layout.boxes) {
    assert.ok(inside(box, layout.width, layout.height), `${where}: box ${box.number} is outside the drawing`);
    // The number badge is centred on the box's top-left corner.
    assert.ok(box.x - BADGE_R >= 0 && box.y - BADGE_R >= 0, `${where}: badge ${box.number} is cut off`);
    for (const y of [...box.labelY, ...box.detailY]) {
      assert.ok(y > box.y && y < box.y + box.h, `${where}: text of box ${box.number} spills out of it`);
    }
    for (const line of box.labelLines) assert.ok(line.length <= LABEL_CHARS_PER_LINE, `${where}: label line too wide`);
    for (const line of box.detailLines) assert.ok(line.length <= DETAIL_CHARS_PER_LINE, `${where}: detail line too wide`);
  }
  for (let i = 0; i < layout.boxes.length; i += 1) {
    for (let j = i + 1; j < layout.boxes.length; j += 1) {
      assert.ok(!overlap(layout.boxes[i], layout.boxes[j]), `${where}: boxes ${i + 1} and ${j + 1} overlap`);
    }
  }
  for (const [a, arrow] of layout.arrows.entries()) {
    for (const p of arrow.points) {
      assert.ok(p.x >= 0 && p.y >= 0 && p.x <= layout.width && p.y <= layout.height, `${where}: arrow ${a} leaves the drawing`);
    }
    const first = arrow.points[0];
    const last = arrow.points[arrow.points.length - 1];
    const from = layout.boxes.find((b) => onEdge(first, b));
    const to = layout.boxes.find((b) => b !== from && onEdge(last, b));
    assert.ok(from && to, `${where}: arrow ${a} does not run from one box edge to another`);
    // No arrow crosses a box it does not connect.
    for (const box of layout.boxes) {
      if (box === from || box === to) continue;
      const shrunk = { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 };
      for (let k = 1; k < arrow.points.length; k += 1) {
        assert.ok(!segmentHitsBox(arrow.points[k - 1], arrow.points[k], shrunk), `${where}: arrow ${a} crosses box ${box.number}`);
      }
    }
  }
}

function shapeBox(shape: ReturnType<typeof mapLayout>["shapes"][number]): Rect {
  switch (shape.shape) {
    case "rect":
      return shape;
    case "ellipse":
      return { x: shape.cx - shape.rx, y: shape.cy - shape.ry, w: shape.rx * 2, h: shape.ry * 2 };
    case "circle":
      return { x: shape.cx - shape.r, y: shape.cy - shape.r, w: shape.r * 2, h: shape.r * 2 };
    case "path": {
      const xs = shape.points.map((p) => p.x);
      const ys = shape.points.map((p) => p.y);
      return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    }
  }
}

function checkMapLayout(spec: MapSpec, where: string) {
  for (const state of [spec.before, spec.after]) {
    const layout = mapLayout(spec, state);
    assert.equal(layout.width, spec.width * CELL);
    assert.equal(layout.height, spec.height * CELL);
    for (const shape of layout.shapes) {
      assert.ok(inside(shapeBox(shape), layout.width, layout.height), `${where} ${state.label}: a ${shape.part} shape is outside the map`);
    }
    assert.equal(layout.labels.length, state.features.length, `${where} ${state.label}: one label per feature`);
    const boxes: PxRect[] = [layout.compass, ...layout.labels.map((l) => l.box)];
    for (const box of boxes) assert.ok(inside(box, layout.width, layout.height), `${where} ${state.label}: a label is outside the map`);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        assert.ok(!overlap(boxes[i], boxes[j]), `${where} ${state.label}: labels ${i} and ${j} overlap`);
      }
    }
    const buildings = state.features.filter((f) => f.type === "building").length;
    assert.equal(layout.shapes.filter((s) => s.part === "building").length, buildings, `${where}: every building is drawn once`);
  }
}

function spec(before: MapFeature[], after: MapFeature[]): MapSpec {
  return { kind: "map", title: "Test map, 1990 and 2020", width: 20, height: 14, before: { label: "1990", features: before }, after: { label: "2020", features: after } };
}

// ---------------------------------------------------------------------------
// Process: validation, key features, layout
// ---------------------------------------------------------------------------

describe("validateProcess", () => {
  it("accepts the fixtures", () => {
    assert.deepEqual(validateProcess(PROCESS_LINEAR), []);
    assert.deepEqual(validateProcess(PROCESS_CYCLE), []);
  });

  it("needs 5 to 9 stages", () => {
    assert.match(validateProcess({ ...PROCESS_CYCLE, stages: PROCESS_CYCLE.stages.slice(0, 4) }).join(" "), /4 stages; it needs 5 to 9/);
    const ten = Array.from({ length: 10 }, (_, i) => ({ label: `Step ${i + 1}`, detail: "" }));
    assert.match(validateProcess({ ...PROCESS_LINEAR, stages: ten }).join(" "), /10 stages/);
  });

  it("labels have at most four words, fit their box and are unique", () => {
    const stages = [...PROCESS_LINEAR.stages];
    stages[0] = { label: "Paper is collected from homes", detail: "" };
    assert.match(validateProcess({ ...PROCESS_LINEAR, stages }).join(" "), /5 words; use at most 4/);
    stages[0] = { label: "Electrochemicalpurification process", detail: "" };
    assert.match(validateProcess({ ...PROCESS_LINEAR, stages }).join(" "), /too long to fit/);
    stages[0] = { label: "Sorting by grade", detail: "" };
    assert.match(validateProcess({ ...PROCESS_LINEAR, stages }).join(" "), /appears twice/);
  });

  it("a detail must fit in two lines", () => {
    const stages = [...PROCESS_LINEAR.stages];
    stages[1] = { label: "Sorting by grade", detail: "by hand and by machine in a large building near the port" };
    assert.match(validateProcess({ ...PROCESS_LINEAR, stages }).join(" "), /detail .* too long/);
  });

  it("an upload keeps a real paper's wording: 8 to 12 word labels pass, the generated limit still refuses them", () => {
    for (const stage of PROCESS_UPLOAD_LONG.stages) {
      const words = stage.label.split(/\s+/).length;
      assert.ok(words >= 8 && words <= 12, `fixture label has ${words} words`);
    }
    assert.deepEqual(validateProcess(PROCESS_UPLOAD_LONG, { upload: true }), []);
    assert.match(validateProcess(PROCESS_UPLOAD_LONG).join(" "), /words; use at most 4/);
    assert.match(validateTask1([PROCESS_UPLOAD_LONG], "process").join(" "), /use at most 4/, "the generator's gate is unchanged");
  });

  it(`an upload label may have up to ${UPLOAD_LABEL_MAX_WORDS} words and ${UPLOAD_LABEL_MAX_CHARS} characters; a note up to ${UPLOAD_DETAIL_MAX_CHARS}`, () => {
    const at = (label: string, detail = "") => {
      const stages = [...PROCESS_UPLOAD_LONG.stages];
      stages[0] = { label, detail };
      return validateProcess({ ...PROCESS_UPLOAD_LONG, stages }, { upload: true }).join(" ");
    };
    const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
    assert.equal(at(words(UPLOAD_LABEL_MAX_WORDS)), "");
    assert.match(at(words(UPLOAD_LABEL_MAX_WORDS + 1)), /16 words; use at most 15/);
    assert.match(at("x".repeat(UPLOAD_LABEL_MAX_CHARS + 1)), /characters long; keep it to 120/);
    assert.match(at("Beans are picked", "y".repeat(UPLOAD_DETAIL_MAX_CHARS + 1)), /note is 201 characters long/);
    assert.match(at(""), /empty label/);
  });
});

describe("processKeyFeatures: written by code from the stage list", () => {
  it("linear: the overall shape, the start, the middle in order, the end", () => {
    const text = processKeyFeatures(PROCESS_LINEAR, 0).map((f) => f.text);
    assert.match(text[0], /linear process of 7 stages, from "Paper is collected" to "Packing and delivery"/);
    assert.match(text[1], /begins with stage 1\. Paper is collected \(from homes and offices\)/);
    assert.match(text[2], /2\. Sorting by grade; 3\. Pulping with water/);
    assert.match(text[3], /ends with stage 7\. Packing and delivery/);
  });

  it("cycle: says where it loops back", () => {
    const text = processKeyFeatures(PROCESS_CYCLE, 0).map((f) => f.text);
    assert.match(text[0], /continuous cycle of 5 stages; after "Adult beetle emerges" it returns to "Eggs laid in mud"/);
    assert.match(text[3], /leads back to the first/);
  });
});

describe("processLayout: bounds and overlaps", () => {
  it("wrapWords never splits a word and keeps lines within the limit when words allow", () => {
    assert.deepEqual(wrapWords("Larvae feed underwater", 18), ["Larvae feed", "underwater"]);
    assert.deepEqual(wrapWords("Pupa forms", 18), ["Pupa forms"]);
  });

  for (const layout of ["linear", "cycle"] as const) {
    for (const columns of [1, 2] as const) {
      it(`${layout}, ${columns} column(s): every box, badge, text line and arrow stays inside, nothing overlaps (5 to 9 stages)`, () => {
        for (let n = 5; n <= 9; n += 1) {
          const process = longProcess(n, layout);
          assert.deepEqual(validateProcess(process), [], `the long ${n}-stage fixture should be valid`);
          const drawn = processLayout(process, columns);
          assert.equal(drawn.boxes.length, n);
          checkProcessLayout(drawn, `${layout} ${columns}col n=${n}`);
        }
      });
    }
  }

  it("generated diagrams keep the usual box size, even at the longest text validation allows", () => {
    for (let n = 5; n <= 9; n += 1) {
      for (const layout of ["linear", "cycle"] as const) {
        const process = longProcess(n, layout);
        assert.equal(processBoxHeight(process), BOX_H);
        for (const box of processLayout(process, 2).boxes) assert.equal(box.h, BOX_H);
      }
    }
    assert.equal(processBoxHeight(PROCESS_LINEAR), BOX_H);
    assert.equal(processBoxHeight(PROCESS_CYCLE), BOX_H);
  });

  it("wrapForBox breaks only a word wider than the line, with a hyphen", () => {
    assert.deepEqual(wrapForBox("Larvae feed underwater", 18), ["Larvae feed", "underwater"]);
    const lines = wrapForBox("Electrochemicalpurificationprocess begins", 18);
    assert.ok(lines.every((l) => l.length <= 18), lines.join("|"));
    assert.equal(lines.join("").replace(/-/g, "").replace(/\s/g, ""), "Electrochemicalpurificationprocessbegins");
  });

  for (const layout of ["linear", "cycle"] as const) {
    for (const columns of [1, 2] as const) {
      it(`long upload labels, ${layout}, ${columns} column(s): taller boxes hold every line, nothing is cut or overlaps`, () => {
        const process = { ...PROCESS_UPLOAD_LONG, layout };
        const drawn = processLayout(process, columns);
        checkProcessLayout(drawn, `upload ${layout} ${columns}col`);
        assert.ok(drawn.boxes[0].h > BOX_H, "the boxes grew");
        assert.ok(new Set(drawn.boxes.map((b) => b.h)).size === 1, "one height for every box");
        assert.deepEqual(
          drawn.boxes.map((b) => b.labelLines.join(" ")),
          process.stages.map((s) => s.label),
          "every label is drawn in full, word for word",
        );
        assert.deepEqual(
          drawn.boxes.map((b) => b.detailLines.join(" ")),
          process.stages.map((s) => s.detail),
          "every note is drawn in full",
        );
      });
    }
  }

  it("a label with a word wider than its box is broken, never drawn outside it", () => {
    const stages = [...PROCESS_UPLOAD_LONG.stages];
    stages[0] = { label: "Coffee goes through electrochemicalpurificationprocessing first", detail: "" };
    const process = { ...PROCESS_UPLOAD_LONG, stages };
    assert.deepEqual(validateProcess(process, { upload: true }), []);
    for (const columns of [1, 2] as const) checkProcessLayout(processLayout(process, columns), `long word ${columns}col`);
  });

  it("draws the stages in order, one arrow between each pair, plus the loop for a cycle", () => {
    const linear = processLayout(PROCESS_LINEAR, 2);
    assert.deepEqual(linear.boxes.map((b) => b.number), [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(linear.arrows.length, 6);
    assert.equal(processLayout(PROCESS_CYCLE, 2).arrows.length, 5);
    assert.equal(processLayout(PROCESS_CYCLE, 1).arrows.length, 5);
    assert.deepEqual(
      linear.boxes.map((b) => b.labelLines.join(" ")),
      PROCESS_LINEAR.stages.map((s) => s.label),
      "every label is drawn, word for word",
    );
  });
});

// ---------------------------------------------------------------------------
// Map: validation
// ---------------------------------------------------------------------------

describe("validateMap", () => {
  it("accepts the fixture", () => {
    assert.deepEqual(validateMap(MAP), []);
  });

  it("rejects an area outside the grid", () => {
    const m = cloneMap();
    m.after.features.push({ type: "building", label: "Kiosk", x: 19, y: 0, w: 2, h: 1 });
    assert.match(validateMap(m).join(" "), /"Kiosk" .* is outside the grid/);
  });

  it("rejects a line point outside the grid, or not on whole cells", () => {
    const m = cloneMap();
    m.before.features[0] = { type: "road", label: "Main Road", points: [{ x: 0, y: 7 }, { x: 21, y: 7 }] };
    assert.match(validateMap(m).join(" "), /point \(21, 7\) is outside the grid/);
    m.before.features[0] = { type: "road", label: "Main Road", points: [{ x: 0, y: 7.5 }, { x: 20, y: 7 }] };
    assert.match(validateMap(m).join(" "), /whole numbers/);
  });

  it("rejects overlapping buildings, and a building in a lake", () => {
    const m = cloneMap();
    m.after.features.push({ type: "building", label: "Shop", x: 4, y: 4, w: 1, h: 1 });
    assert.match(validateMap(m).join(" "), /building "Town Hall" .* overlaps building "Shop"/);
    const n = cloneMap();
    n.after.features.push({ type: "building", label: "Boathouse", x: 16, y: 2, w: 1, h: 1 });
    assert.match(validateMap(n).join(" "), /building "Boathouse" .* stands in lake "Willow Lake"/);
  });

  it("rejects a road through a building or a lake, but allows one along an edge", () => {
    const m = cloneMap();
    m.before.features.push({ type: "road", label: "Mill Lane", points: [{ x: 4, y: 0 }, { x: 4, y: 6 }] });
    assert.match(validateMap(m).join(" "), /road "Mill Lane" runs through building "Town Hall"/);
    const n = cloneMap();
    n.before.features.push({ type: "road", label: "Lake Lane", points: [{ x: 17, y: 0 }, { x: 17, y: 5 }] });
    assert.match(validateMap(n).join(" "), /road "Lake Lane" runs through lake "Willow Lake"/);
    const edge = cloneMap();
    edge.before.features.push({ type: "road", label: "Hall Lane", points: [{ x: 3, y: 0 }, { x: 3, y: 6 }] });
    assert.doesNotMatch(validateMap(edge).join(" "), /runs through/);
  });

  it("a bridge must cross a river", () => {
    const m = cloneMap();
    for (const state of [m.before, m.after]) {
      state.features = state.features.map((f) => (f.label === "Ash Bridge" ? { ...f, x: 1, y: 1 } : f));
    }
    assert.match(validateMap(m).join(" "), /bridge "Ash Bridge" .* does not cross a river/);
  });

  it("labels are unique within a map, and types come from the fixed vocabulary", () => {
    const m = cloneMap();
    m.after.features.push({ type: "park", label: "town hall", x: 0, y: 0, w: 1, h: 1 });
    assert.match(validateMap(m).join(" "), /"town hall" is used twice/);
    const n = cloneMap();
    n.after.features.push({ type: "castle" as "park", label: "Keep", x: 0, y: 0, w: 1, h: 1 });
    assert.match(validateMap(n).join(" "), /type "castle"; use one of road, building/);
  });

  it("needs 3 to 6 changes and at least 2 unchanged features", () => {
    const same = cloneMap();
    same.after = JSON.parse(JSON.stringify(same.before));
    same.after.label = "2025";
    assert.match(validateMap(same).join(" "), /gives 0 changes; there must be 3 to 6/);

    const all = cloneMap();
    all.after.features = [
      { type: "building", label: "A1", x: 0, y: 0, w: 1, h: 1 },
      { type: "building", label: "A2", x: 2, y: 0, w: 1, h: 1 },
      { type: "building", label: "A3", x: 4, y: 0, w: 1, h: 1 },
      { type: "building", label: "A4", x: 0, y: 2, w: 1, h: 1 },
    ];
    const errors = validateMap(all).join(" ");
    assert.match(errors, /there must be 3 to 6/);
    assert.match(errors, /Only 0 features are identical/);
    // The repair message lists what code found, so Gemini can see the mismatch.
    assert.match(errors, /The changes found were: .*Removed: Main Road/);
  });
});

// ---------------------------------------------------------------------------
// Map: the change list, computed by comparing the states
// ---------------------------------------------------------------------------

describe("compareMaps: the change list comes from code", () => {
  it("the fixture: two replacements, an enlargement and an addition", () => {
    const { changes, unchanged } = compareMaps(MAP);
    assert.deepEqual(
      changes.map((c) => `${c.type} ${c.label}`).sort(),
      ["added Library", "enlarged Green Park", "replaced Riverside Flats", "replaced Sports Centre"],
    );
    assert.deepEqual(unchanged, ["Main Road", "River Ash", "Ash Bridge", "Town Hall", "Willow Lake"]);
    assert.match(changes.find((c) => c.label === "Riverside Flats")!.text, /Old Mill \(a building, in the south-east\) was replaced by Riverside Flats/);
    assert.match(changes.find((c) => c.label === "Library")!.text, /Added: Library \(a building, in the south\)/);
  });

  it("removed, added, moved, reduced", () => {
    const hall = { type: "building" as const, label: "Hall", x: 1, y: 1, w: 2, h: 2 };
    const park = { type: "park" as const, label: "Park", x: 8, y: 5, w: 4, h: 4 };
    const shed = { type: "building" as const, label: "Shed", x: 15, y: 1, w: 1, h: 1 };
    const { changes } = compareMaps(
      spec([hall, park, shed], [{ ...hall, x: 16, y: 10 }, { ...park, w: 2, h: 2 }, { type: "building", label: "Cafe", x: 1, y: 11, w: 1, h: 1 }]),
    );
    const byLabel = Object.fromEntries(changes.map((c) => [c.label, c]));
    assert.equal(byLabel.Hall.type, "moved");
    assert.match(byLabel.Hall.text, /from the north-west to the south-east/);
    assert.equal(byLabel.Park.type, "reduced");
    assert.equal(byLabel.Shed.type, "removed");
    assert.equal(byLabel.Cafe.type, "added");
  });

  it("roads: extended, shortened, rerouted", () => {
    const short = { type: "road" as const, label: "High Street", points: [{ x: 0, y: 7 }, { x: 10, y: 7 }] };
    const long = { type: "road" as const, label: "High Street", points: [{ x: 0, y: 7 }, { x: 20, y: 7 }] };
    const moved = { type: "road" as const, label: "High Street", points: [{ x: 0, y: 3 }, { x: 20, y: 3 }] };
    assert.equal(compareMaps(spec([short], [long])).changes[0].type, "extended");
    assert.equal(compareMaps(spec([long], [short])).changes[0].type, "shortened");
    assert.equal(compareMaps(spec([long], [moved])).changes[0].type, "rerouted");
  });

  it("the same label with a new type is a replacement", () => {
    const before = { type: "farmland" as const, label: "Hill Farm", x: 2, y: 2, w: 4, h: 3 };
    const change = compareMaps(spec([before], [{ ...before, type: "park" }])).changes[0];
    assert.equal(change.type, "replaced");
    assert.match(change.text, /Hill Farm \(farmland, in the north-west\) became a park/);
  });
});

// ---------------------------------------------------------------------------
// Map: layout
// ---------------------------------------------------------------------------

describe("mapLayout: bounds and overlaps", () => {
  it("the fixture: every shape and label is inside each map, and no labels overlap", () => {
    checkMapLayout(MAP, "fixture");
  });

  it("features against the grid edges still draw inside the map", () => {
    const edges = spec(
      [
        { type: "road", label: "Edge Road", points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 14 }] },
        { type: "building", label: "Corner House", x: 0, y: 12, w: 2, h: 2 },
        { type: "lake", label: "East Pond", x: 16, y: 5, w: 4, h: 3 },
        { type: "trees", label: "Pines", x: 0, y: 1, w: 3, h: 3 },
        { type: "farmland", label: "Fields", x: 6, y: 9, w: 6, h: 5 },
      ],
      [
        { type: "road", label: "Edge Road", points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 14 }] },
        { type: "building", label: "Corner House", x: 0, y: 12, w: 2, h: 2 },
        { type: "beach", label: "Sands", x: 14, y: 11, w: 5, h: 3 },
      ],
    );
    checkMapLayout(edges, "edges");
  });

  it("each lake is drawn as an ellipse inside its own cells", () => {
    const lake = { x: 15, y: 1, w: 4, h: 3 }; // Willow Lake in the fixture
    const drawn = mapLayout(MAP, MAP.before).shapes.find((s) => s.part === "lake")!;
    assert.equal(drawn.shape, "ellipse");
    if (drawn.shape === "ellipse") {
      assert.deepEqual(
        [drawn.cx, drawn.cy, drawn.rx, drawn.ry],
        [(lake.x + lake.w / 2) * CELL, (lake.y + lake.h / 2) * CELL, (lake.w / 2) * CELL, (lake.h / 2) * CELL],
      );
    }
  });
});

// ---------------------------------------------------------------------------
// One visual type for everything: answer key, ground truth
// ---------------------------------------------------------------------------

describe("visual.ts: key features and ground truth for every kind", () => {
  it("a map's key features are the overall picture plus one per computed change", () => {
    const features = task1KeyFeatures([MAP]);
    assert.deepEqual(features.map((f) => f.id), ["k1", "k2", "k3", "k4", "k5"]);
    assert.equal(features[0].type, "map_overall");
    assert.deepEqual(features.slice(1).map((f) => f.text), compareMaps(MAP).changes.map((c) => c.text));
  });

  it("the ground truth holds both states and the change list for a map, the stage list for a process", () => {
    const map = groundTruthText([MAP]);
    assert.match(map, /Map 1, 1995:\n- Main Road: a road, running from the west to the east/);
    assert.match(map, /Map 2, 2025:/);
    for (const change of compareMaps(MAP).changes) assert.ok(map.includes(change.text));
    const process = groundTruthText([PROCESS_CYCLE]);
    assert.match(process, /Stage 3\. Larvae feed underwater\n/);
    assert.match(process, /returns to stage 1/);
  });

  it("validateTask1 holds a subtype to its own kind of visual", () => {
    assert.deepEqual(validateTask1([MAP], "map"), []);
    assert.deepEqual(validateTask1([PROCESS_LINEAR], "process"), []);
    assert.match(validateTask1([PROCESS_LINEAR], "map").join(" "), /exactly one pair of maps/);
    assert.match(validateTask1([MAP], "bar").join(" "), /charts only/);
  });
});

// ---------------------------------------------------------------------------
// Generators: the repair loop, with a scripted Gemini
// ---------------------------------------------------------------------------

function scripted(replies: unknown[]) {
  const prompts: string[] = [];
  const generate = async (options: { prompt: string }) => {
    prompts.push(options.prompt);
    return { data: replies[Math.min(prompts.length - 1, replies.length - 1)], model: "fake-model" };
  };
  return { prompts, generate: generate as never };
}

const rawFeature = (f: MapFeature) =>
  "points" in f ? { ...f, x: 0, y: 0, w: 0, h: 0 } : { ...f, points: [] };

const rawMapReply = (m: MapSpec) => ({
  topic: "Westbrook village",
  description: "The maps show changes to the village of Westbrook between 1995 and 2025.",
  map: {
    title: m.title,
    beforeLabel: m.before.label,
    afterLabel: m.after.label,
    before: m.before.features.map(rawFeature),
    after: m.after.features.map(rawFeature),
  },
});

const rawProcessReply = (p: ProcessSpec) => ({
  topic: "Marsh beetle",
  description: "The diagram shows the life cycle of the marsh beetle.",
  process: { title: p.title, layout: p.layout, stages: p.stages },
});

describe("process and map generators", () => {
  it("a process with too few stages is sent back once and accepted when repaired", async () => {
    const bad = rawProcessReply({ ...PROCESS_CYCLE, stages: PROCESS_CYCLE.stages.slice(0, 4) });
    const { prompts, generate } = scripted([bad, rawProcessReply(PROCESS_CYCLE)]);
    const result = await generateProcess({ topic: null, avoidTopics: [] }, { generate, random: () => 0 });
    assert.equal(result.repairs, 1);
    assert.match(prompts[1], /4 stages; it needs 5 to 9/);
    assert.deepEqual(result.specs[0], PROCESS_CYCLE);
  });

  it("a valid map comes back as the stored spec, with coordinates rounded to whole cells", async () => {
    const reply = rawMapReply(MAP);
    (reply.map.after[3] as { x: number }).x = 3.2; // Town Hall, nearly unchanged
    const { generate } = scripted([reply]);
    const result = await generateMap({ topic: "a village", avoidTopics: [] }, { generate, random: () => 0 });
    assert.equal(result.repairs, 0);
    assert.deepEqual(result.specs[0], MAP);
  });

  it(`a map that never validates is rejected after ${MAX_REPAIRS} repairs`, async () => {
    const same = cloneMap();
    same.after = { ...JSON.parse(JSON.stringify(same.before)), label: "2025" };
    const { prompts, generate } = scripted([rawMapReply(same)]);
    await assert.rejects(
      generateMap({ topic: null, avoidTopics: [] }, { generate, random: () => 0 }),
      (error: unknown) => error instanceof VisualRejectedError && /0 changes/.test(error.problems.join(" ")),
    );
    assert.equal(prompts.length, MAX_REPAIRS + 1);
  });

  it("generateTask1 sends process and map to their own generators", async () => {
    const process = await generateTask1(
      { subtype: "process", topic: null, avoidTopics: [] },
      { generate: scripted([rawProcessReply(PROCESS_LINEAR)]).generate, random: () => 0 },
    );
    assert.equal(process.specs[0].kind, "process");
    const map = await generateTask1(
      { subtype: "map", topic: null, avoidTopics: [] },
      { generate: scripted([rawMapReply(MAP)]).generate, random: () => 0 },
    );
    assert.equal(map.specs[0].kind, "map");
  });
});

// ---------------------------------------------------------------------------
// Marking against a stage list or a change list
// ---------------------------------------------------------------------------

describe("markTask1 with a process or a map as ground truth", () => {
  const criterion = { band: 6, evidence: ["a quote"], why_not_next_band: "Because." };
  const scoring = {
    task_achievement: criterion,
    coherence_cohesion: criterion,
    lexical_resource: criterion,
    grammatical_range_accuracy: criterion,
  };

  function recorder(evidence: unknown) {
    const prompts: string[] = [];
    const replies = [evidence, scoring];
    const generate = async (options: { prompt: string }) => {
      prompts.push(options.prompt);
      return { data: replies[prompts.length - 1], model: "fake-model" };
    };
    return { prompts, generate: generate as never };
  }

  it("a map: the evidence pass gets both maps and the computed change list; a wrong change is kept as such", async () => {
    const evidence = {
      claims: [{ quote: "the library was demolished", verdict: "wrong_trend", explanation: "The library was added, not removed." }],
      overview: { present: true, quote: "Overall, the village became more built up." },
      keyFeatures: [{ id: "k5", covered: false, quote: "" }],
    };
    const { prompts, generate } = recorder(evidence);
    const result = await markTask1(
      {
        question: "The maps show Westbrook.",
        specs: [MAP],
        keyFeatures: task1KeyFeatures([MAP]),
        essay: "The maps show Westbrook. Overall, the village became more built up. The library was demolished.",
        timeLimitSec: 1200,
        timeUsedSec: 600,
      },
      { generate },
    );
    assert.match(prompts[0], /Changes between the maps \(computed by comparing them; this list is the ground truth\):/);
    for (const change of compareMaps(MAP).changes) assert.ok(prompts[0].includes(change.text), `missing: ${change.text}`);
    assert.match(prompts[0], /These are two maps of one place/);
    assert.equal(result.claimCheck.claims[0].verdict, "wrong_trend");
    assert.equal(result.claimCheck.keyFeatures.length, 5);
  });

  it("a process: the evidence pass gets the stage list in order", async () => {
    const evidence = {
      claims: [{ quote: "the pupa hatches first", verdict: "wrong_trend", explanation: "Eggs come first." }],
      overview: { present: false, quote: "" },
      keyFeatures: [],
    };
    const { prompts, generate } = recorder(evidence);
    const result = await markTask1(
      {
        question: "The diagram shows a beetle.",
        specs: [PROCESS_CYCLE],
        keyFeatures: task1KeyFeatures([PROCESS_CYCLE]),
        essay: "The pupa hatches first.",
        timeLimitSec: null,
        timeUsedSec: null,
      },
      { generate },
    );
    assert.match(prompts[0], /Stage 1\. Eggs laid in mud \(in early spring\)\nStage 2\. Larvae hatch/);
    assert.match(prompts[0], /This is a process diagram/);
    // No overview: the cap applies to a process too.
    assert.equal(result.criteria.task_achievement.band, 5);
  });

  it("an uploaded process with long labels: marking and coaching get every stage's full wording as ground truth", async () => {
    const specs = [PROCESS_UPLOAD_LONG];
    const keyFeatures = task1KeyFeatures(specs);
    const evidence = {
      claims: [{ quote: "the beans are roasted before they are dried", verdict: "wrong_trend", explanation: "Drying comes first." }],
      overview: { present: true, quote: "Overall, there are eight stages." },
      keyFeatures: [],
    };
    const { prompts, generate } = recorder(evidence);
    await markTask1(
      {
        question: "The diagram shows how instant coffee is produced.",
        specs,
        keyFeatures,
        essay: "Overall, there are eight stages. The beans are roasted before they are dried.",
        timeLimitSec: 1200,
        timeUsedSec: 900,
      },
      { generate },
    );
    // Pass 1, the evidence pass, reads the ground truth: every label in full, in order, with its note.
    PROCESS_UPLOAD_LONG.stages.forEach((stage, i) => {
      const line = `Stage ${i + 1}. ${stage.label}${stage.detail ? ` (${stage.detail})` : ""}`;
      assert.ok(prompts[0].includes(line), `evidence pass is missing: ${line}`);
    });
    // The answer key the upload route stores is written from the same full labels.
    const features = keyFeatures.map((f) => f.text).join("\n");
    assert.ok(features.includes(`"${PROCESS_UPLOAD_LONG.stages[0].label}"`));
    assert.ok(features.includes(PROCESS_UPLOAD_LONG.stages[7].label));
    for (const stage of PROCESS_UPLOAD_LONG.stages) assert.ok(prompts[0].includes(stage.label));

    // Pass 3, coaching, writes the model answer from the same full stage list.
    const coachPrompts: string[] = [];
    const coachGenerate = async (options: { prompt: string }) => {
      coachPrompts.push(options.prompt);
      return {
        data: {
          topFixes: ["Keep the stages in order."],
          corrections: [],
          paragraphRewrite: { original: "", rewritten: "" },
          vocabulary: [],
          modelAnswer: "word ".repeat(200).trim(),
        },
        model: "fake-model",
      };
    };
    const sixes = Object.fromEntries(
      ["task_achievement", "coherence_cohesion", "lexical_resource", "grammatical_range_accuracy"].map((c) => [
        c,
        { band: 6, modelBand: 6, evidence: [], whyNotNextBand: "x" },
      ]),
    ) as never;
    await coachTask1(
      { targetBand: "7.0", question: "The diagram shows how instant coffee is produced.", specs, essay: "Overall, there are eight stages.", criteria: sixes },
      { generate: coachGenerate as never },
    );
    for (const stage of PROCESS_UPLOAD_LONG.stages) {
      assert.ok(coachPrompts[0].includes(stage.label), `coaching is missing: ${stage.label}`);
      if (stage.detail) assert.ok(coachPrompts[0].includes(stage.detail), `coaching is missing: ${stage.detail}`);
    }
  });
});
