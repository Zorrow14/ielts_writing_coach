/** Valid chart specs of every kind, shared by the Task 1 tests. */
import type { ChartSpec } from "../../lib/task1/spec";

export const LINE: ChartSpec = {
  kind: "line",
  title: "Household water use in three cities, 2000 to 2020",
  unit: "litres per person per day",
  categoryLabel: "Year",
  seriesLabel: "City",
  categories: ["2000", "2005", "2010", "2015", "2020"],
  series: [
    { name: "Northport", values: [180, 172, 160, 151, 140] },
    { name: "Easton", values: [120, 135, 158, 166, 175] },
    { name: "Westfield", values: [95, 99, 104.5, 110, 112.25] },
  ],
};

export const BAR: ChartSpec = {
  kind: "bar",
  title: "Weekly hours of sport by age group, 2024",
  unit: "hours",
  categoryLabel: "Age group",
  seriesLabel: "Gender",
  categories: ["16-24", "25-44", "45-64", "65+"],
  series: [
    { name: "Men", values: [6.5, 4.2, 3.1, 2.4] },
    { name: "Women", values: [5.1, 3.9, 3.3, 2.9] },
  ],
};

export const PIE: ChartSpec = {
  kind: "pie",
  title: "Sources of electricity in Rivania, 2005 and 2025",
  unit: "%",
  categoryLabel: "Source",
  seriesLabel: "Year",
  categories: ["Coal", "Gas", "Wind", "Solar", "Hydro"],
  series: [
    { name: "2005", values: [48, 30, 6, 2, 14] },
    { name: "2025", values: [18, 27, 26, 17, 12] },
  ],
};

export const TABLE: ChartSpec = {
  kind: "table",
  title: "Cinema tickets sold in four countries",
  unit: "million tickets",
  categoryLabel: "Year",
  seriesLabel: "Country",
  categories: ["2010", "2015", "2020"],
  series: [
    { name: "Arland", values: [12.4, 14.1, 6.2] },
    { name: "Belmar", values: [30, 28.75, 11] },
    { name: "Corvia", values: [1250, 1310.5, 640] },
    { name: "Dunmore", values: [8, 9.5, 3.25] },
  ],
};

/** The five Phase 2 subtypes, as stored in prompts.visual_spec. */
export const STORED: Record<"line" | "bar" | "pie" | "table" | "mixed", ChartSpec[]> = {
  line: [LINE],
  bar: [BAR],
  pie: [PIE],
  table: [TABLE],
  mixed: [BAR, PIE],
};
