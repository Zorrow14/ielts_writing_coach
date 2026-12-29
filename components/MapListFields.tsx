"use client";

/**
 * The confirm form for an uploaded pair of maps: the features of each map,
 * then the changes, all editable (components/Task1Upload.tsx). Under the
 * changes it names what to look at again, worked out by code from the lists:
 * the reading most often misses a feature that only grew, shrank or was
 * extended, and the answer is marked against exactly what is confirmed here.
 */
import Icon from "./Icon";
import { reviewMapList, type MapListFeature, type MapListSpec, type MapListState } from "@/lib/task1/map-list";

function StateFields({
  state,
  which,
  onChange,
}: {
  state: MapListState;
  which: "first" | "second";
  onChange: (next: MapListState) => void;
}) {
  const setFeature = (f: number, patch: Partial<MapListFeature>) =>
    onChange({ ...state, features: state.features.map((old, i) => (i === f ? { ...old, ...patch } : old)) });

  return (
    <fieldset className="upload-visual">
      <legend className="upload-visual__legend">{which === "first" ? "First map" : "Second map"}</legend>
      <div className="field">
        <label htmlFor={`up-map-${which}-label`} className="field__label">
          Year or name of this map
        </label>
        <input
          id={`up-map-${which}-label`}
          value={state.label}
          onChange={(e) => onChange({ ...state, label: e.target.value })}
        />
      </div>
      <ol className="upload-stages">
        {state.features.map((feature, f) => (
          <li key={f} className="upload-stage upload-stage--pair">
            <div className="field">
              <label htmlFor={`up-map-${which}-${f}`} className="field__label">
                Feature {f + 1}
              </label>
              <input
                id={`up-map-${which}-${f}`}
                value={feature.label}
                onChange={(e) => setFeature(f, { label: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`up-map-${which}-${f}-place`} className="field__label">
                Where it is
              </label>
              <textarea
                id={`up-map-${which}-${f}-place`}
                className="upload-stage__text"
                rows={1}
                value={feature.place}
                onChange={(e) => setFeature(f, { place: e.target.value })}
              />
            </div>
            <button
              type="button"
              className="icon-button upload-stage__remove"
              aria-label={`Remove ${feature.label.trim() || `feature ${f + 1}`} from the ${which} map`}
              onClick={() => onChange({ ...state, features: state.features.filter((_, i) => i !== f) })}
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
          onClick={() => onChange({ ...state, features: [...state.features, { label: "", place: "" }] })}
        >
          Add a feature to the {which} map
        </button>
      </div>
    </fieldset>
  );
}

export default function MapListFields({ maps, onChange }: { maps: MapListSpec; onChange: (next: MapListSpec) => void }) {
  const set = (patch: Partial<MapListSpec>) => onChange({ ...maps, ...patch });
  const { unchanged, unexplained } = reviewMapList(maps);

  return (
    <>
      <div className="field">
        <label htmlFor="up-map-title" className="field__label">
          Title
        </label>
        <input id="up-map-title" value={maps.title} onChange={(e) => set({ title: e.target.value })} />
      </div>
      <StateFields which="first" state={maps.before} onChange={(before) => set({ before })} />
      <StateFields which="second" state={maps.after} onChange={(after) => set({ after })} />
      <fieldset className="upload-visual">
        <legend className="upload-visual__legend">What changed</legend>
        <p id="up-map-changes-hint" className="field__hint">
          Check this list most carefully: the AI can miss something that only grew, shrank, moved or was extended. Your
          answer is marked against exactly these changes.
        </p>
        <ol className="upload-stages">
          {maps.changes.map((change, c) => (
            <li key={c} className="upload-stage upload-stage--single">
              <div className="field">
                <label htmlFor={`up-map-change-${c}`} className="field__label">
                  Change {c + 1}
                </label>
                <textarea
                  id={`up-map-change-${c}`}
                  className="upload-stage__text"
                  rows={2}
                  aria-describedby="up-map-changes-hint"
                  value={change}
                  onChange={(e) => set({ changes: maps.changes.map((old, i) => (i === c ? e.target.value : old)) })}
                />
              </div>
              <button
                type="button"
                className="icon-button upload-stage__remove"
                aria-label={`Remove change ${c + 1}`}
                onClick={() => set({ changes: maps.changes.filter((_, i) => i !== c) })}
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
            onClick={() => set({ changes: [...maps.changes, ""] })}
          >
            Add a change
          </button>
        </div>
        {unexplained.length > 0 ? (
          <p>
            <strong>On one map only, but in no change above:</strong> {unexplained.join(", ")}. Add what happened to each.
          </p>
        ) : null}
        {unchanged.length > 0 ? (
          <p>
            <strong>Will count as unchanged:</strong> {unchanged.join(", ")}. If any of these differs in size, length or
            position in your picture, add a change for it.
          </p>
        ) : null}
      </fieldset>
    </>
  );
}
