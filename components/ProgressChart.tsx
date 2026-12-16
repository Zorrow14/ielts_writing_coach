"use client";

/**
 * One progress chart: bands over time on a single 1 to 9 axis (Recharts).
 *
 * Deliberately one y axis, never two: every series is a band on the same
 * scale, so a second axis would invent a comparison (the speaking app's
 * ProgressCharts rule). Each line also gets its own dash pattern and marker,
 * so colour is never the only cue. The chart is hidden from screen readers;
 * the page puts the same numbers in a table beside it, which is the
 * accessible version (plan: every chart has a data-table alternative).
 */
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

export type ProgressSeries = { key: string; label: string; emphasis?: boolean };
export type ProgressRow = { label: string } & Record<string, number | string>;

const COLOURS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)", "var(--chart-6)"];
const DASHES = ["6 4", "2 3", "10 4 2 4", "1 5", "", "12 6"];
const MARKERS = ["square", "diamond", "triangle", "cross", "circle", "star"] as const;

const AXIS_TICK = { fill: "var(--color-text-muted)", fontSize: 12 };
const TOOLTIP_STYLE = {
  background: "var(--color-surface)",
  border: "1px solid var(--color-border)",
  borderRadius: 8,
  color: "var(--color-text)",
};
const BAND_TICKS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export default function ProgressChart({ rows, series }: { rows: ProgressRow[]; series: ProgressSeries[] }) {
  return (
    <div className="chart" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart accessibilityLayer={false} data={rows} margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
          <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
          <XAxis dataKey="label" tick={AXIS_TICK} stroke="var(--color-border-strong)" />
          <YAxis
            domain={[(min: number) => Math.max(0, Math.floor(min) - 1), 9]}
            ticks={BAND_TICKS}
            allowDecimals={false}
            tick={AXIS_TICK}
            stroke="var(--color-border-strong)"
            width={32}
          />
          <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(value) => Number(value).toFixed(1)} />
          <Legend />
          {series.map((s, i) => (
            <Line
              key={s.key}
              type="linear"
              dataKey={s.key}
              name={s.label}
              stroke={s.emphasis ? "var(--color-text)" : COLOURS[i % COLOURS.length]}
              strokeWidth={s.emphasis ? 3 : 2}
              strokeDasharray={s.emphasis ? "" : DASHES[i % DASHES.length]}
              dot={{ r: s.emphasis ? 4 : 3 }}
              legendType={s.emphasis ? "circle" : MARKERS[i % MARKERS.length]}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
