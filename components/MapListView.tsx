/**
 * An uploaded pair of maps as words (lib/task1/map-list.ts): what stands
 * where on each map, side by side. There is no drawing, because positions
 * read from a photo are unreliable and the photo itself is never stored; the
 * learner writes with their own picture beside them.
 *
 * The change list gives the answer away, so it appears only when a page asks
 * for it, once the answer is handed in.
 */
import { mapListFeatureLine, reviewMapList, type MapListSpec } from "@/lib/task1/map-list";

export default function MapListView({ spec, showChanges }: { spec: MapListSpec; showChanges: boolean }) {
  return (
    <figure className="t1-visual">
      <figcaption className="t1-visual__title">{spec.title}</figcaption>
      <p className="muted">
        Your picture is not stored, so keep the original beside you. These are the features you confirmed.
      </p>
      <div className="t1-maps">
        {[spec.before, spec.after].map((state, i) => (
          <div key={i} className="t1-map">
            <h3 className="t1-map__text-title">{state.label}</h3>
            <ul className="bullets bullets--tight">
              {state.features.map((feature, j) => (
                <li key={j}>{mapListFeatureLine(feature)}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {showChanges ? (
        <details className="disclosure t1-visual__data">
          <summary>Show what changed</summary>
          <ul className="bullets bullets--tight">
            {spec.changes.map((change, i) => (
              <li key={i}>{change}</li>
            ))}
          </ul>
          <p className="muted">
            On both maps with no change listed: {reviewMapList(spec).unchanged.join(", ") || "nothing"}.
          </p>
        </details>
      ) : null}
    </figure>
  );
}
