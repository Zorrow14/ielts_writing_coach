"use client";

/**
 * Draws a Task 1 visual from its stored spec (plan: "Task 1 visuals:
 * spec-driven"). The picture, the stored data and the marker's ground truth
 * are the same object: everything drawn here comes through the adapters in
 * lib/task1/spec.ts (categoryRows, pieSlices, dataTable), and
 * tests/unit/task1-spec.test.ts proves those adapters give back the spec
 * exactly.
 *
 * Every chart has a screen-reader description and a data-table alternative.
 * A "table" visual is the table itself. Process diagrams and maps are drawn
 * by ProcessDiagram and MapView from layouts computed in lib/task1. An
 * uploaded pair of maps, or a single map, is lists of words (MapListView,
 * MapSingleView); a generated map of proposed sites is drawn by MapSitesView
 * with its comparisons hidden. Pass showChanges only once the answer is handed in, because
 * the changes or comparisons give it away.
 */
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  categoryRows,
  dataTable,
  describeSpec,
  formatValue,
  pieSlices,
  seriesKey,
  type ChartSpec,
} from "@/lib/task1/spec";
import { isMap, isMapList, isMapSingle, isMapSites, isProcess, type VisualSpec } from "@/lib/task1/visual";
import MapListView from "./MapListView";
import MapSingleView from "./MapSingleView";
import MapSitesView from "./MapSitesView";
import MapView from "./MapView";
import ProcessDiagram from "./ProcessDiagram";

/** Series colours are tokens; lines also get a dash pattern, so colour is never the only cue. */
const COLOURS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];
const DASHES = ["", "6 4", "2 3", "10 4 2 4", "1 5", "12 6"];
const MARKERS = ["circle", "square", "diamond", "triangle", "cross", "star"] as const;

const AXIS_TICK = { fill: "var(--color-text-muted)", fontSize: 12 };
const TOOLTIP_STYLE = {
  background: "var(--color-surface)",
  border: "1px solid var(--color-border)",
  borderRadius: 8,
  color: "var(--color-text)",
};

export function DataTableView({ spec, captionPrefix }: { spec: ChartSpec; captionPrefix?: string }) {
  const table = dataTable(spec);
  return (
    <div className="table-scroll" role="region" tabIndex={0} aria-label={`Data for ${spec.title}`}>
      <table className="data-table">
        <caption>
          {captionPrefix}
          {table.caption}
        </caption>
        <thead>
          <tr>
            {table.headers.map((header, i) => (
              <th key={i} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.name}>
              <th scope="row">{row.name}</th>
              {row.cells.map((cell, i) => (
                <td key={i} className="data-table__num">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LineView({ spec }: { spec: ChartSpec }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart accessibilityLayer={false} data={categoryRows(spec)} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
        <XAxis dataKey="category" tick={AXIS_TICK} stroke="var(--color-border-strong)" />
        <YAxis tick={AXIS_TICK} stroke="var(--color-border-strong)" width={56} />
        <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => formatValue(Number(value), spec.unit)} />
        <Legend />
        {spec.series.map((s, i) => (
          <Line
            key={seriesKey(i)}
            type="linear"
            dataKey={seriesKey(i)}
            name={s.name}
            stroke={COLOURS[i]}
            strokeWidth={2}
            strokeDasharray={DASHES[i]}
            dot={{ r: 3 }}
            legendType={MARKERS[i]}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

function BarView({ spec }: { spec: ChartSpec }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart accessibilityLayer={false} data={categoryRows(spec)} margin={{ top: 8, right: 16, bottom: 8, left: 8 }}>
        <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="category" tick={AXIS_TICK} stroke="var(--color-border-strong)" />
        <YAxis tick={AXIS_TICK} stroke="var(--color-border-strong)" width={56} />
        <Tooltip
          contentStyle={TOOLTIP_STYLE}
          cursor={{ fill: "var(--color-surface-2)" }}
          formatter={(value) => formatValue(Number(value), spec.unit)}
        />
        {spec.series.length > 1 ? <Legend /> : null}
        {spec.series.map((s, i) => (
          <Bar key={seriesKey(i)} dataKey={seriesKey(i)} name={s.name} fill={COLOURS[i]} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

function PieView({ spec }: { spec: ChartSpec }) {
  return (
    <div className="t1-pies">
      {spec.series.map((s, pie) => (
        <figure key={pie} className="t1-pie">
          {spec.series.length > 1 ? <figcaption className="t1-pie__title">{s.name}</figcaption> : null}
          <div className="chart" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart accessibilityLayer={false}>
                <Pie
                  data={pieSlices(spec, pie)}
                  dataKey="value"
                  rootTabIndex={-1}
                  nameKey="name"
                  outerRadius="75%"
                  label={({ value }) => formatValue(Number(value), "%")}
                  stroke="var(--color-surface)"
                  isAnimationActive={false}
                >
                  {spec.categories.map((category, i) => (
                    <Cell key={category} fill={COLOURS[i]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => formatValue(Number(value), "%")} />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </figure>
      ))}
    </div>
  );
}

export function ChartView({ spec, index }: { spec: ChartSpec; index?: number }) {
  const descriptionId = `t1-desc-${index ?? 0}`;
  return (
    <figure className="t1-visual" aria-describedby={descriptionId}>
      <figcaption className="t1-visual__title">{spec.title}</figcaption>
      {spec.kind !== "pie" && spec.kind !== "table" ? (
        <p className="t1-visual__unit muted">Unit: {spec.unit}</p>
      ) : null}
      <p id={descriptionId} className="visually-hidden">
        {describeSpec(spec)}
      </p>
      {spec.kind === "table" ? (
        <DataTableView spec={spec} />
      ) : (
        <>
          {spec.kind === "pie" ? (
            <PieView spec={spec} />
          ) : (
            <div className="chart" aria-hidden="true">
              {spec.kind === "line" ? <LineView spec={spec} /> : <BarView spec={spec} />}
            </div>
          )}
          <details className="disclosure t1-visual__data">
            <summary>Show the data as a table</summary>
            <DataTableView spec={spec} />
          </details>
        </>
      )}
    </figure>
  );
}

export default function Task1Visual({ specs, showChanges = false }: { specs: VisualSpec[]; showChanges?: boolean }) {
  return (
    <div className="t1-visuals">
      {specs.map((spec, i) =>
        isProcess(spec) ? (
          <ProcessDiagram key={i} spec={spec} index={i} />
        ) : isMap(spec) ? (
          <MapView key={i} spec={spec} index={i} />
        ) : isMapList(spec) ? (
          <MapListView key={i} spec={spec} showChanges={showChanges} />
        ) : isMapSingle(spec) ? (
          <MapSingleView key={i} spec={spec} showComparisons={showChanges} />
        ) : isMapSites(spec) ? (
          <MapSitesView key={i} spec={spec} index={i} showComparisons={showChanges} />
        ) : (
          <ChartView key={i} spec={spec} index={i} />
        ),
      )}
    </div>
  );
}
