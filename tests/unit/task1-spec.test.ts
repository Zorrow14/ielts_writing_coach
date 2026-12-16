/**
 * Task 1 specs: validation, the key features code computes, and the Phase 2
 * done-when test, "each rendered chart's data equals its stored spec".
 *
 * components/Task1Visual.tsx draws only what categoryRows, pieSlices and
 * dataTable return (tests/structure/writing-routes.test.ts pins that). So if
 * the spec can be rebuilt exactly from those three, after a round trip through
 * JSON as it is stored in jsonb, the picture shows the stored data.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  categoryRows,
  dataTable,
  describeSpec,
  keyFeatures,
  pieSlices,
  seriesKey,
  task1Question,
  validateSpec,
  validateVisuals,
  type ChartSpec,
} from "../../lib/task1/spec";
import { BAR, LINE, PIE, STORED, TABLE } from "./task1-fixtures";

function stored(specs: ChartSpec[]): ChartSpec[] {
  return JSON.parse(JSON.stringify(specs)) as ChartSpec[];
}

/** The spec as the renderer sees it: rebuilt from the adapters' output only. */
function rebuiltFromRender(spec: ChartSpec): Pick<ChartSpec, "categories" | "series"> {
  if (spec.kind === "pie") {
    const pies = spec.series.map((_, pie) => pieSlices(spec, pie));
    return {
      categories: pies[0].map((slice) => slice.name),
      series: pies.map((slices, pie) => ({ name: spec.series[pie].name, values: slices.map((s) => s.value) })),
    };
  }
  if (spec.kind === "table") {
    const table = dataTable(spec);
    return {
      categories: table.headers.slice(1),
      series: table.rows.map((row) => ({
        name: row.name,
        values: row.cells.map((cell) => Number(cell.replace(/,/g, ""))),
      })),
    };
  }
  const rows = categoryRows(spec);
  return {
    categories: rows.map((row) => String(row.category)),
    series: spec.series.map((s, i) => ({ name: s.name, values: rows.map((row) => Number(row[seriesKey(i)])) })),
  };
}

describe("done-when: each rendered chart's data equals its stored spec", () => {
  for (const [subtype, specs] of Object.entries(STORED)) {
    it(`${subtype}: the drawn data rebuilds the stored spec exactly`, () => {
      for (const spec of stored(specs)) {
        assert.deepEqual(rebuiltFromRender(spec), { categories: spec.categories, series: spec.series });
      }
    });

    it(`${subtype}: the data-table alternative shows every stored value`, () => {
      for (const spec of stored(specs)) {
        const table = dataTable(spec);
        assert.deepEqual(table.headers, [spec.seriesLabel, ...spec.categories]);
        assert.deepEqual(
          table.rows.map((r) => ({ name: r.name, values: r.cells.map((c) => Number(c.replace(/,/g, ""))) })),
          spec.series.map((s) => ({ name: s.name, values: s.values })),
        );
      }
    });
  }

  it("line and bar rows use positional keys, so a series name with a dot cannot become a path", () => {
    const spec: ChartSpec = { ...BAR, series: [{ name: "U.K.", values: [1, 2, 3, 4] }] };
    assert.deepEqual(categoryRows(spec)[0], { category: "16-24", s0: 1 });
  });

  it("every chart has a screen-reader description naming its title", () => {
    for (const spec of [LINE, BAR, PIE, TABLE]) assert.match(describeSpec(spec), new RegExp(spec.title));
  });
});

describe("validateSpec", () => {
  it("accepts the fixtures", () => {
    for (const spec of [LINE, BAR, PIE, TABLE]) assert.deepEqual(validateSpec(spec), [], spec.kind);
  });

  it("rejects a series whose length does not match the categories", () => {
    const bad = { ...LINE, series: [{ name: "A", values: [1, 2] }, ...LINE.series.slice(1)] };
    assert.match(validateSpec(bad).join(" "), /has 2 values but there are 5 categories/);
  });

  it("rejects zero and negative values", () => {
    const bad = { ...BAR, series: [{ name: "Men", values: [1, 0, -2, 3] }] };
    assert.match(validateSpec(bad).join(" "), /every value must be positive/);
  });

  it("rejects a pie that does not sum to about 100", () => {
    const bad = { ...PIE, series: [{ name: "2005", values: [40, 30, 6, 2, 14] }] };
    assert.match(validateSpec(bad).join(" "), /sums to 92/);
    const rounding = { ...PIE, series: [{ name: "2005", values: [48.4, 30, 6, 2, 14] }] };
    assert.deepEqual(validateSpec(rounding), []);
  });

  it("enforces 3 to 6 compared items", () => {
    const two = { ...LINE, series: LINE.series.slice(0, 2) };
    assert.match(validateSpec(two).join(" "), /has 2 series; it needs 3 to 6/);
    const sevenBars = { ...BAR, categories: ["a", "b", "c", "d", "e", "f", "g"], series: [{ name: "x", values: [1, 2, 3, 4, 5, 6, 7] }] };
    assert.match(validateSpec(sevenBars).join(" "), /has 7 categories; it needs 3 to 6/);
  });

  it("rejects duplicate labels, ignoring case", () => {
    const bad = { ...BAR, categories: ["16-24", "25-44", "16-24", "65+"] };
    assert.match(validateSpec(bad).join(" "), /appears twice/);
  });

  it("rejects data with no variation", () => {
    const flat = { ...TABLE, series: TABLE.series.map((s) => ({ ...s, values: [5, 5, 5] })) };
    assert.match(validateSpec(flat).join(" "), /identical/);
  });

  it("a mixed prompt needs two charts of different kinds", () => {
    assert.deepEqual(validateVisuals([BAR, PIE], "mixed"), []);
    assert.match(validateVisuals([BAR, BAR], "mixed").join(" "), /different kinds/);
    assert.match(validateVisuals([BAR], "mixed").join(" "), /exactly two/);
    assert.match(validateVisuals([PIE], "bar").join(" "), /exactly one bar chart/);
  });
});

describe("keyFeatures: computed by code from the numbers", () => {
  it("line: highest, lowest, trend, biggest rise and fall, crossovers", () => {
    const features = keyFeatures([LINE]);
    const text = features.map((f) => f.text);
    assert.ok(text.includes("Highest: Northport, 2000 (180 litres per person per day)."));
    assert.ok(text.includes("Lowest: Westfield, 2000 (95 litres per person per day)."));
    assert.ok(text.includes("From 2000 to 2020, 2 of the 3 lines rose and 1 fell."));
    assert.ok(text.some((t) => t.startsWith("Biggest increase, 2000 to 2020: Easton")));
    assert.ok(text.some((t) => t.startsWith("Biggest decrease, 2000 to 2020: Northport")));
    assert.ok(text.includes("Easton overtook Northport between 2010 and 2015."));
    assert.deepEqual(
      features.map((f) => f.id),
      features.map((_, i) => `k${i + 1}`),
    );
  });

  it("pie: largest and smallest share of each pie, and the biggest change between them", () => {
    const text = keyFeatures([PIE]).map((f) => f.text);
    assert.ok(text.includes("Largest share in 2005: Coal (48%)."));
    assert.ok(text.includes("Smallest share in 2025: Hydro (12%)."));
    assert.ok(text.includes("Biggest rise from 2005 to 2025: Wind (+20 percentage points)."));
    assert.ok(text.includes("Biggest fall from 2005 to 2025: Coal (-30 percentage points)."));
  });

  it("bar with several series: the widest gap", () => {
    const text = keyFeatures([BAR]).map((f) => f.text);
    assert.ok(text.includes("Widest gap between gender values: 16-24 (Men 6.5 hours, Women 5.1 hours)."));
  });

  it("mixed: features carry the index of their chart", () => {
    const features = keyFeatures(STORED.mixed);
    assert.ok(features.some((f) => f.chart === 0));
    assert.ok(features.some((f) => f.chart === 1));
  });
});

describe("the task instruction is a fixed template", () => {
  it("adds the standard instruction and word minimum to the generated sentence", () => {
    assert.equal(
      task1Question("The chart below shows water use."),
      "The chart below shows water use.\n\nSummarise the information by selecting and reporting the main features, and make comparisons where relevant.\n\nWrite at least 150 words.",
    );
  });
});
