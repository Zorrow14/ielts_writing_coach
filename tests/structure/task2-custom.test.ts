/**
 * Rules of the learner's own Task 2 question that live in the source: reading
 * saves nothing, saving calls no model and changes nothing, and every page
 * shows the text as pasted without raw HTML.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

const read = (rel: string) => readFileSync(join(process.cwd(), ...rel.split("/")), "utf8");
const noComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/[^\n]*/g, " ");

const READ = noComments(read("app/api/prompts/task2/read/route.ts"));
const SAVE = noComments(read("app/api/prompts/task2/custom/route.ts"));
const FORM = noComments(read("components/Task2Custom.tsx"));

describe("a learner's own Task 2 question", () => {
  it("the reading route saves nothing, and logs no text", () => {
    assert.doesNotMatch(READ, /@\/lib\/db["/]|\binsert\w*\(|\bgetDb\b/);
    const notes = [...READ.matchAll(/log\.note\([^;]*\);/g)].map((m) => m[0]);
    assert.equal(notes.length, 1);
    assert.doesNotMatch(notes[0], /questionText/);
  });

  it("the length is checked before the allowance, and the allowance before Gemini", () => {
    const check = READ.search(/questionTextProblems\(questionText\)/);
    const allowance = READ.search(/\bconsumeDailyAllowance\(userId/);
    const gemini = READ.search(/\breadQuestion\(questionText\)/);
    assert.ok(check > 0 && allowance > check && gemini > allowance);
  });

  it("the save route calls no model, spends no allowance and stores the text as sent, for the signed-in user", () => {
    assert.doesNotMatch(SAVE, /gemini|readQuestion|consumeDailyAllowance/i);
    assert.match(SAVE, /insertTask2Prompt\(userId, \{/);
    assert.match(SAVE, /questionText: draft\.questionText,/);
    assert.match(SAVE, /validateCustom\(draft\)/);
    assert.doesNotMatch(SAVE, /\.trim\(|task2QuestionText|TASK2_REASONS/);
  });

  it("the form never cuts, trims or edits the pasted text", () => {
    assert.doesNotMatch(FORM, /maxLength|localStorage|sessionStorage/);
    assert.match(FORM, /questionText: form\.questionText/);
    assert.doesNotMatch(FORM, /text\.trim\(|questionText: e\.target/);
  });

  it("the editor, results and history show it exactly as pasted", () => {
    for (const file of ["app/write/[attemptId]/page.tsx", "app/results/[attemptId]/page.tsx", "app/history/[attemptId]/page.tsx"]) {
      assert.match(read(file), /<Task2Question[^>]*exact=\{prompt\.answerKey\.origin === "custom"\}/, file);
    }
    const view = noComments(read("components/Task2Question.tsx"));
    assert.match(view, /<p className="t2-question__exact">\{questionText\}<\/p>/);
    assert.doesNotMatch(view + FORM, /dangerouslySetInnerHTML/);
    assert.match(read("app/styles/writing.css"), /\.t2-question__exact \{\s*white-space: pre-wrap;/);
  });
});
