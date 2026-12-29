"use client";

/**
 * Draws a generated map of proposed sites from its stored spec: the map, a
 * key like an exam paper's (railway solid, roads dashed) and a list of what is
 * on it. Every shape and label position comes from sitesLayout in
 * lib/task1/map-sites.ts, which the tests check for bounds and overlaps;
 * nothing is placed here.
 *
 * The drawing is hidden from screen readers, which get the description and
 * the list of where everything is. The comparisons are computed by code and
 * give the answer away, so they appear only when a page asks for them, once
 * the answer is handed in.
 */
import {
  compareSites,
  describeSites,
  featureNames,
  sitesLayout,
  sitesLegend,
  SITE_LEGEND,
  toMapSingle,
  type MapSitesSpec,
  type SiteFeatureType,
  type SiteShape,
  type SiteShapePart,
} from "@/lib/task1/map-sites";
import { mapListFeatureLine } from "@/lib/task1/map-list";

const PART_CLASS: Readonly<Record<SiteShapePart, string>> = {
  farmland: "map-farmland",
  furrow: "map-furrow",
  beach: "map-beach",
  park: "map-park",
  tree: "map-tree",
  lake: "map-water",
  river: "map-river",
  road: "map-road",
  "road-centre": "map-road-centre",
  bridge: "map-bridge",
  building: "map-building",
  centre: "map-centre",
  housing: "map-housing",
  business: "map-business",
  site: "map-site",
  railway: "map-railway",
  "road-dashed": "map-road-dashed",
};

function Shape({ shape }: { shape: SiteShape }) {
  const className = PART_CLASS[shape.part];
  switch (shape.shape) {
    case "rect":
      return <rect x={shape.x} y={shape.y} width={shape.w} height={shape.h} rx={shape.r} className={className} />;
    case "ellipse":
      return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} className={className} />;
    case "circle":
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} className={className} />;
    case "path":
      return (
        <polyline points={shape.points.map((p) => `${p.x},${p.y}`).join(" ")} strokeWidth={shape.width} className={className} />
      );
  }
}

/** Swatches use the drawing's own classes, so the key always matches the map. */
function Swatch({ type }: { type: SiteFeatureType }) {
  const line = (part: SiteShapePart, width: number) => (
    <polyline points="1,9 27,9" strokeWidth={width} className={PART_CLASS[part]} />
  );
  return (
    <svg className="map-legend__swatch" viewBox="0 0 28 18" aria-hidden="true" focusable="false">
      {type === "railway" ? (
        line("railway", 5)
      ) : type === "road" ? (
        line("road-dashed", 4)
      ) : type === "river" ? (
        line("river", 10)
      ) : type === "lake" ? (
        <ellipse cx={14} cy={9} rx={12} ry={7} className="map-water" />
      ) : type === "trees" ? (
        <circle cx={14} cy={9} r={7} className="map-tree" />
      ) : (
        <rect x={2} y={2} width={24} height={14} rx={2} className={PART_CLASS[type]} />
      )}
    </svg>
  );
}

export default function MapSitesView({
  spec,
  index,
  showComparisons,
}: {
  spec: MapSitesSpec;
  index?: number;
  showComparisons: boolean;
}) {
  const descriptionId = `t1-desc-${index ?? 0}`;
  const { width, height, shapes, labels, compass } = sitesLayout(spec);
  const cx = compass.x + compass.w / 2;
  return (
    <figure className="t1-visual" aria-describedby={descriptionId}>
      <figcaption className="t1-visual__title">{spec.title}</figcaption>
      <p id={descriptionId} className="visually-hidden">
        {describeSites(spec)}
      </p>
      <svg className="t1-map__svg" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
        <rect x={0} y={0} width={width} height={height} className="map-ground" />
        {shapes.map((shape, i) => (
          <Shape key={i} shape={shape} />
        ))}
        <polygon
          points={`${cx},${compass.y + 4} ${cx + 7},${compass.y + 22} ${cx},${compass.y + 18} ${cx - 7},${compass.y + 22}`}
          className="map-compass"
        />
        <text x={cx} y={compass.y + 36} textAnchor="middle" className="map-compass__n">
          N
        </text>
        {labels.map((label, i) => (
          <text key={i} x={label.x} y={label.y} textAnchor="middle" className={label.site ? "map-label map-label--site" : "map-label"}>
            {label.text}
          </text>
        ))}
        <rect x={0.5} y={0.5} width={width - 1} height={height - 1} className="map-frame" />
      </svg>
      <ul className="map-legend" aria-label="Key to the map symbols">
        {sitesLegend(spec).map((type) => (
          <li key={type} className="map-legend__item">
            <Swatch type={type} />
            {SITE_LEGEND[type]}
          </li>
        ))}
      </ul>
      <div>
        <h3 className="t1-map__text-title">On the map</h3>
        <ul className="bullets bullets--tight">
          {featureNames(spec).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <details className="disclosure t1-visual__data">
        <summary>Show where everything is</summary>
        <ul className="bullets bullets--tight">
          {toMapSingle(spec).features.map((feature) => (
            <li key={feature.label}>{mapListFeatureLine(feature)}</li>
          ))}
        </ul>
      </details>
      {showComparisons ? (
        <details className="disclosure t1-visual__data">
          <summary>Show the comparisons</summary>
          <ul className="bullets bullets--tight">
            {compareSites(spec).map((comparison) => (
              <li key={comparison}>{comparison}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </figure>
  );
}
