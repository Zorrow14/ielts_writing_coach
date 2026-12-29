"use client";

/**
 * The confirm form for one uploaded map: its features, each of which can be
 * marked as a proposed site, then the comparisons, all editable
 * (components/Task1Upload.tsx). It names any site that no comparison
 * mentions, because the answer is marked against exactly what is confirmed.
 */
import Icon from "./Icon";
import { mapSites, unmentionedSites, type MapSingleFeature, type MapSingleSpec } from "@/lib/task1/map-single";

export default function MapSingleFields({ map, onChange }: { map: MapSingleSpec; onChange: (next: MapSingleSpec) => void }) {
  const set = (patch: Partial<MapSingleSpec>) => onChange({ ...map, ...patch });
  const setFeature = (f: number, patch: Partial<MapSingleFeature>) =>
    set({ features: map.features.map((old, i) => (i === f ? { ...old, ...patch } : old)) });
  const unmentioned = unmentionedSites(map);

  return (
    <>
      <div className="field">
        <label htmlFor="up-single-title" className="field__label">
          Title
        </label>
        <input id="up-single-title" value={map.title} onChange={(e) => set({ title: e.target.value })} />
      </div>

      <fieldset className="upload-visual">
        <legend className="upload-visual__legend">On the map</legend>
        <p className="field__hint">
          Keep each name exactly as printed. Tick &ldquo;Proposed site&rdquo; for a location the task asks you to compare.
        </p>
        <ol className="upload-stages">
          {map.features.map((feature, f) => {
            const name = feature.label.trim() || `feature ${f + 1}`;
            return (
              <li key={f} className="upload-stage upload-stage--pair">
                <div className="field">
                  <label htmlFor={`up-single-${f}`} className="field__label">
                    Feature {f + 1}
                  </label>
                  <input
                    id={`up-single-${f}`}
                    value={feature.label}
                    onChange={(e) => setFeature(f, { label: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`up-single-${f}-place`} className="field__label">
                    Where it is
                  </label>
                  <textarea
                    id={`up-single-${f}-place`}
                    className="upload-stage__text"
                    rows={1}
                    value={feature.place}
                    onChange={(e) => setFeature(f, { place: e.target.value })}
                  />
                </div>
                <button
                  type="button"
                  className="icon-button upload-stage__remove"
                  aria-label={`Remove ${name} from the map`}
                  onClick={() => set({ features: map.features.filter((_, i) => i !== f) })}
                >
                  <Icon name="close" />
                </button>
                <label htmlFor={`up-single-${f}-site`} className="upload-stage__check">
                  <input
                    id={`up-single-${f}-site`}
                    type="checkbox"
                    checked={feature.site}
                    onChange={(e) => setFeature(f, { site: e.target.checked })}
                  />
                  Proposed site<span className="visually-hidden">: {name}</span>
                </label>
              </li>
            );
          })}
        </ol>
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            onClick={() => set({ features: [...map.features, { label: "", place: "", site: false }] })}
          >
            Add a feature
          </button>
        </div>
      </fieldset>

      <fieldset className="upload-visual">
        <legend className="upload-visual__legend">How the sites compare</legend>
        <p id="up-single-comparisons-hint" className="field__hint">
          Check this list most carefully: distances, sides of the river, and which road or railway goes where. Your answer
          is marked against exactly these comparisons.
        </p>
        <ol className="upload-stages">
          {map.comparisons.map((comparison, c) => (
            <li key={c} className="upload-stage upload-stage--single">
              <div className="field">
                <label htmlFor={`up-single-comparison-${c}`} className="field__label">
                  Comparison {c + 1}
                </label>
                <textarea
                  id={`up-single-comparison-${c}`}
                  className="upload-stage__text"
                  rows={2}
                  aria-describedby="up-single-comparisons-hint"
                  value={comparison}
                  onChange={(e) => set({ comparisons: map.comparisons.map((old, i) => (i === c ? e.target.value : old)) })}
                />
              </div>
              <button
                type="button"
                className="icon-button upload-stage__remove"
                aria-label={`Remove comparison ${c + 1}`}
                onClick={() => set({ comparisons: map.comparisons.filter((_, i) => i !== c) })}
              >
                <Icon name="close" />
              </button>
            </li>
          ))}
        </ol>
        <div className="button-row">
          <button
            type="button"
            className="button button--secondary"
            onClick={() => set({ comparisons: [...map.comparisons, ""] })}
          >
            Add a comparison
          </button>
        </div>
        {unmentioned.length > 0 ? (
          <p>
            <strong>In no comparison above:</strong> {unmentioned.join(", ")}. Add how it compares with the others.
          </p>
        ) : null}
        {mapSites(map).length === 0 ? (
          <p>
            <strong>No proposed site is ticked.</strong> If your task asks about proposed locations, tick them in the list
            above.
          </p>
        ) : null}
      </fieldset>
    </>
  );
}
