/**
 * One uploaded map as words (lib/task1/map-single.ts): its features, and the
 * proposed sites apart from them. There is no drawing, because positions read
 * from a photo are unreliable and the photo itself is never stored; the
 * learner writes with their own picture beside them.
 *
 * The comparisons give the answer away, so they appear only when a page asks
 * for them, once the answer is handed in.
 */
import { mapListFeatureLine } from "@/lib/task1/map-list";
import { mapSites, type MapSingleSpec } from "@/lib/task1/map-single";

export default function MapSingleView({ spec, showComparisons }: { spec: MapSingleSpec; showComparisons: boolean }) {
  const sites = mapSites(spec);
  const lists = [
    { title: "On the map", features: spec.features.filter((f) => !f.site) },
    { title: "Proposed sites", features: sites },
  ].filter((list) => list.features.length > 0);

  return (
    <figure className="t1-visual">
      <figcaption className="t1-visual__title">{spec.title}</figcaption>
      <p className="muted">
        Your picture is not stored, so keep the original beside you. These are the features you confirmed.
      </p>
      <div className="t1-maps">
        {lists.map((list) => (
          <div key={list.title} className="t1-map">
            <h3 className="t1-map__text-title">{list.title}</h3>
            <ul className="bullets bullets--tight">
              {list.features.map((feature, i) => (
                <li key={i}>{mapListFeatureLine(feature)}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {showComparisons ? (
        <details className="disclosure t1-visual__data">
          <summary>Show the comparisons</summary>
          <ul className="bullets bullets--tight">
            {spec.comparisons.map((comparison, i) => (
              <li key={i}>{comparison}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </figure>
  );
}
