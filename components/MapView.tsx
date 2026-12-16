"use client";

/**
 * Draws a Task 1 map pair from its stored spec: the earlier and the later
 * state on the same grid, with fixed symbols, labels, a north arrow and a
 * key (plan, "Rules for process and map visuals"). Every shape and label
 * position comes from mapLayout in lib/task1/map.ts, which the tests check
 * for bounds and overlaps; nothing is placed here.
 *
 * Features are told apart by shape and label as well as colour (a lake is an
 * ellipse, trees are circles, farmland has furrows, a road has a centre
 * line). Screen readers get the description and the text version, which
 * lists both states and the change list computed by code.
 */
import {
  compareMaps,
  describeMap,
  legendTypes,
  mapLayout,
  stateLines,
  TYPE_LEGEND,
  type MapFeatureType,
  type MapLayout,
  type MapShape,
  type MapShapePart,
  type MapSpec,
} from "@/lib/task1/map";

const PART_CLASS: Readonly<Record<MapShapePart, string>> = {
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
};

function Shape({ shape }: { shape: MapShape }) {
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
        <polyline
          points={shape.points.map((p) => `${p.x},${p.y}`).join(" ")}
          strokeWidth={shape.width}
          className={className}
        />
      );
  }
}

function Drawing({ layout }: { layout: MapLayout }) {
  const { width, height, compass } = layout;
  const cx = compass.x + compass.w / 2;
  return (
    <svg className="t1-map__svg" viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      <rect x={0} y={0} width={width} height={height} className="map-ground" />
      {layout.shapes.map((shape, i) => (
        <Shape key={i} shape={shape} />
      ))}
      <g>
        <polygon
          points={`${cx},${compass.y + 4} ${cx + 7},${compass.y + 22} ${cx},${compass.y + 18} ${cx - 7},${compass.y + 22}`}
          className="map-compass"
        />
        <text x={cx} y={compass.y + 36} textAnchor="middle" className="map-compass__n">
          N
        </text>
      </g>
      {layout.labels.map((label, i) => (
        <text key={i} x={label.x} y={label.y} textAnchor="middle" className="map-label">
          {label.text}
        </text>
      ))}
      <rect x={0.5} y={0.5} width={width - 1} height={height - 1} className="map-frame" />
    </svg>
  );
}

function Swatch({ type }: { type: MapFeatureType }) {
  return (
    <svg className="map-legend__swatch" viewBox="0 0 28 18" aria-hidden="true" focusable="false">
      {type === "road" ? (
        <>
          <polyline points="1,9 27,9" strokeWidth={8} className="map-road" />
          <polyline points="1,9 27,9" strokeWidth={1.5} className="map-road-centre" />
        </>
      ) : type === "river" ? (
        <polyline points="1,9 27,9" strokeWidth={10} className="map-river" />
      ) : type === "lake" ? (
        <ellipse cx={14} cy={9} rx={12} ry={7} className="map-water" />
      ) : type === "trees" ? (
        <>
          <circle cx={8} cy={9} r={6} className="map-tree" />
          <circle cx={20} cy={9} r={6} className="map-tree" />
        </>
      ) : type === "farmland" ? (
        <>
          <rect x={1} y={1} width={26} height={16} className="map-farmland" />
          <polyline points="3,6 25,6" strokeWidth={1} className="map-furrow" />
          <polyline points="3,12 25,12" strokeWidth={1} className="map-furrow" />
        </>
      ) : type === "building" ? (
        <rect x={5} y={2} width={18} height={14} rx={1} className="map-building" />
      ) : type === "park" ? (
        <rect x={1} y={1} width={26} height={16} rx={4} className="map-park" />
      ) : type === "beach" ? (
        <rect x={1} y={1} width={26} height={16} rx={3} className="map-beach" />
      ) : (
        <rect x={6} y={3} width={16} height={12} rx={2} className="map-bridge" />
      )}
    </svg>
  );
}

export default function MapView({ spec, index }: { spec: MapSpec; index?: number }) {
  const descriptionId = `t1-desc-${index ?? 0}`;
  const { changes, unchanged } = compareMaps(spec);
  return (
    <figure className="t1-visual" aria-describedby={descriptionId}>
      <figcaption className="t1-visual__title">{spec.title}</figcaption>
      <p id={descriptionId} className="visually-hidden">
        {describeMap(spec)}
      </p>
      <div className="t1-maps">
        {[spec.before, spec.after].map((state, i) => (
          <div key={i} className="t1-map">
            <p className="t1-map__label">{state.label}</p>
            <Drawing layout={mapLayout(spec, state)} />
          </div>
        ))}
      </div>
      <ul className="map-legend" aria-label="Key to the map symbols">
        {legendTypes(spec).map((type) => (
          <li key={type} className="map-legend__item">
            <Swatch type={type} />
            {TYPE_LEGEND[type]}
          </li>
        ))}
      </ul>
      <details className="disclosure t1-visual__data">
        <summary>Show the maps as text</summary>
        {[spec.before, spec.after].map((state, i) => (
          <div key={i}>
            <h3 className="t1-map__text-title">{state.label}</h3>
            <ul className="bullets bullets--tight">
              {stateLines(spec, state).map((line, j) => (
                <li key={j}>{line}</li>
              ))}
            </ul>
          </div>
        ))}
        <h3 className="t1-map__text-title">What changed</h3>
        <ul className="bullets bullets--tight">
          {changes.map((change, i) => (
            <li key={i}>{change.text}</li>
          ))}
        </ul>
        <p className="muted">Unchanged: {unchanged.join(", ") || "nothing"}.</p>
      </details>
    </figure>
  );
}
