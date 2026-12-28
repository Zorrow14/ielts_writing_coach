"use client";

/**
 * Draws a Task 1 process diagram from its stored spec: numbered boxes and
 * arrows (plan, "Rules for process and map visuals"). Every position comes
 * from processLayout in lib/task1/process.ts, which the tests check for
 * bounds and overlaps; nothing is placed here. An uploaded diagram's long
 * labels make every box taller (processBoxHeight); no text is cut.
 *
 * Two drawings of the same layout are rendered, two columns and one column,
 * and a container query shows the one that fits. Both are hidden from screen
 * readers, which get the description and the stage list instead.
 */
import { useId } from "react";
import {
  BADGE_R,
  describeProcess,
  processLayout,
  type ProcessLayout,
  type ProcessSpec,
} from "@/lib/task1/process";

function Drawing({ layout, columns }: { layout: ProcessLayout; columns: 1 | 2 }) {
  // useId's characters vary by React version; keep the ones a url(#id) reference accepts.
  const arrowId = `p${useId().replace(/[^a-zA-Z0-9_-]/g, "")}-arrow`;
  return (
    <svg
      className={columns === 2 ? "t1-process__svg t1-process__svg--two" : "t1-process__svg t1-process__svg--one"}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <marker
          id={arrowId}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 z" className="t1-process__head" />
        </marker>
      </defs>
      {layout.arrows.map((arrow, i) => (
        <polyline
          key={i}
          points={arrow.points.map((p) => `${p.x},${p.y}`).join(" ")}
          className="t1-process__arrow"
          markerEnd={`url(#${arrowId})`}
        />
      ))}
      {layout.boxes.map((box) => (
        <g key={box.number}>
          <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={8} className="t1-process__box" />
          <circle cx={box.x} cy={box.y} r={BADGE_R} className="t1-process__badge" />
          <text x={box.x} y={box.y + 4.5} textAnchor="middle" className="t1-process__num">
            {box.number}
          </text>
          {box.labelLines.map((line, i) => (
            <text key={`l${i}`} x={box.centreX} y={box.labelY[i]} textAnchor="middle" className="t1-process__label">
              {line}
            </text>
          ))}
          {box.detailLines.map((line, i) => (
            <text key={`d${i}`} x={box.centreX} y={box.detailY[i]} textAnchor="middle" className="t1-process__detail">
              {line}
            </text>
          ))}
        </g>
      ))}
    </svg>
  );
}

export default function ProcessDiagram({ spec, index }: { spec: ProcessSpec; index?: number }) {
  const descriptionId = `t1-desc-${index ?? 0}`;
  return (
    <figure className="t1-visual" aria-describedby={descriptionId}>
      <figcaption className="t1-visual__title">{spec.title}</figcaption>
      <p id={descriptionId} className="visually-hidden">
        {describeProcess(spec)}
      </p>
      <div className="t1-process">
        <Drawing layout={processLayout(spec, 2)} columns={2} />
        <Drawing layout={processLayout(spec, 1)} columns={1} />
      </div>
      <details className="disclosure t1-visual__data">
        <summary>Show the stages as a list</summary>
        <ol className="t1-stage-list">
          {spec.stages.map((stage, i) => (
            <li key={i}>
              {stage.label}
              {stage.detail ? <span className="muted"> ({stage.detail})</span> : null}
            </li>
          ))}
        </ol>
        {spec.layout === "cycle" ? <p className="muted">After the last stage the cycle starts again at stage 1.</p> : null}
      </details>
    </figure>
  );
}
