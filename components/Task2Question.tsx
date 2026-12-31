/**
 * A Task 2 question as the learner reads it, with the parts checklist the
 * marker uses (plan: "a question-parts checklist"). Exam mode hides the
 * checklist, as it hides every other hint.
 *
 * `exact` is for the learner's own pasted question: one block with every line
 * break and space kept. Either way the text is a plain React text node.
 */
import type { Task2Part } from "@/lib/task2/spec";

export default function Task2Question({
  questionText,
  parts,
  showParts,
  exact = false,
}: {
  questionText: string;
  parts: Task2Part[];
  showParts: boolean;
  exact?: boolean;
}) {
  return (
    <div className="t2-question">
      <div className="t1-question">
        {exact ? (
          <p className="t2-question__exact">{questionText}</p>
        ) : (
          questionText.split(/\n\s*\n/).map((para, i) => <p key={i}>{para}</p>)
        )}
      </div>
      {showParts && parts.length > 0 ? (
        <div className="panel t2-parts">
          <h3 className="eyebrow">Answer every part</h3>
          <ol className="t2-parts__list">
            {parts.map((p) => (
              <li key={p.id}>{p.text}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
