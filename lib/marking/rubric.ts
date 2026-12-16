/**
 * The marking rubrics, versioned (plan: "Marking engine", pass 2).
 *
 * A compact paraphrase, written per band, of the public IELTS Writing band
 * descriptors (Task 1, May 2023 revision):
 * https://ielts.org/cdn/ielts-downloadable-assets/ielts-guidance-and-support/ielts-guides/ielts-writing-band-descriptors.pdf
 *
 * RUBRIC_VERSION is saved with every evaluation. Change the text, change the
 * version: an old band then still says which wording produced it.
 */
import type { Criterion } from "./bands";

export const RUBRIC_VERSION = "task1-academic-2026-12-16";

export const TASK1_RUBRIC: Readonly<Record<Criterion, readonly string[]>> = {
  task_achievement: [
    "9: All requirements fully and appropriately satisfied; extremely rare lapses in content.",
    "8: Covers all requirements appropriately, relevantly and sufficiently. Key features skilfully selected, clearly presented, highlighted and illustrated. Occasional omissions or lapses in content.",
    "7: Covers the requirements. Content relevant and accurate, with a few omissions or lapses. Key features selected and clearly presented; a clear overview with the main trends, differences or stages identified. Could be more fully or appropriately illustrated or extended.",
    "6: Focuses on the requirements. Key features adequately highlighted and a relevant overview attempted. Information appropriately selected and supported with figures. Some irrelevant, inappropriate or inaccurate detail; some details missing or excessive.",
    "5: Generally addresses the requirements. Key features not adequately covered; recounting of detail is mainly mechanical, with no clear overview. May lack supporting data. Irrelevant, inappropriate or inaccurate material in key areas detracts.",
    "4: An attempt to address the task. Few key features selected; those presented may be irrelevant, repetitive, inaccurate or inappropriate.",
    "3: Does not address the requirements; key features largely misunderstood or misrepresented. Very limited relevant information.",
    "2: Barely related to the task.",
    "1: Unrelated to the task.",
  ],
  coherence_cohesion: [
    "9: Message followed effortlessly; cohesion attracts no attention. Paragraphing skilfully managed.",
    "8: Information and ideas logically sequenced; cohesion well managed. Occasional lapses. Paragraphing used sufficiently and appropriately.",
    "7: Logically organised with clear progression throughout; a few lapses. A range of cohesive devices, including reference and substitution, used flexibly with some inaccuracy or over- or under-use. Paragraphing generally effective.",
    "6: Generally arranged coherently with clear overall progression. Cohesive devices used to some good effect, but cohesion within or between sentences may be faulty or mechanical. Reference and substitution may lack flexibility or clarity, causing some repetition. Paragraphing not always logical.",
    "5: Organisation evident but not wholly logical; may lack overall progression. Relationships between ideas can be followed but sentences are not fluently linked. Limited or overused cohesive devices, with some inaccuracy; repetition from lack of referencing. Paragraphing may be absent or inadequate.",
    "4: Information and ideas evident but not arranged coherently; no clear progression. Basic cohesive devices, inaccurate or repetitive. Paragraphing absent or confusing.",
    "3: No apparent logical organisation; ideas discernible but difficult to relate. Minimal use of sequencers or cohesive devices.",
    "2: Little relevant message, or the whole is repetitive. Little control of organisational features.",
    "1: Fails to communicate any message.",
  ],
  lexical_resource: [
    "9: Full flexibility and precision; wide range used accurately and appropriately with very natural and sophisticated control. Minor errors extremely rare.",
    "8: Wide resource used fluently and flexibly to convey precise meaning. Skilful use of uncommon or idiomatic items despite occasional inaccuracy in word choice and collocation. Occasional spelling or word-formation errors with minimal impact.",
    "7: Sufficient range for some flexibility and precision. Some ability to use less common or idiomatic items; awareness of style and collocation, though inappropriacies occur. A few spelling or word-formation errors that do not detract from clarity.",
    "6: Generally adequate and appropriate; meaning generally clear despite a restricted range or lack of precision. Risk-taking causes some errors in word choice or collocation. Some spelling or word-formation errors that do not impede communication.",
    "5: Limited but minimally adequate; simple vocabulary may be accurate but the range allows little variation. Frequent lapses in appropriacy; frequent simplification and repetition. Spelling or word-formation errors may be noticeable and cause some difficulty.",
    "4: Limited and inadequate, or unrelated to the task. Basic vocabulary used repetitively. Limited control of word formation and spelling; errors may strain the reader.",
    "3: Inadequate resource; possible over-dependence on memorised language. Control of word formation and spelling very limited; errors severely impede meaning.",
    "2: Extremely limited resource with few recognisable strings, apart from memorised phrases.",
    "1: No resource apparent, except a few isolated words.",
  ],
  grammatical_range_accuracy: [
    "9: Wide range of structures used with full flexibility and control. Punctuation and grammar appropriate throughout. Minor errors extremely rare.",
    "8: Wide range of structures used flexibly and accurately. Most sentences error-free; punctuation well managed. Occasional non-systematic errors with minimal impact.",
    "7: A variety of complex structures used with some flexibility and accuracy. Grammar and punctuation generally well controlled; error-free sentences are frequent. A few errors persist without impeding communication.",
    "6: A mix of simple and complex sentence forms, but flexibility limited. Complex structures less accurate than simple ones. Errors in grammar and punctuation occur but rarely impede communication.",
    "5: Range limited and rather repetitive. Complex sentences attempted but tend to be faulty; most accuracy on simple sentences. Grammatical errors may be frequent and cause some difficulty. Punctuation may be faulty.",
    "4: Very limited range; subordinate clauses rare and simple sentences predominate. Some accurate structures, but errors are frequent and may impede meaning. Punctuation often faulty or inadequate.",
    "3: Sentence forms attempted, but errors in grammar and punctuation predominate and prevent most meaning coming through.",
    "2: Little or no evidence of sentence forms, except in memorised phrases.",
    "1: No rateable language evident.",
  ],
};

/**
 * Task 2 (Phase 4). Task Response replaces Task Achievement; the public
 * descriptors word Coherence and Cohesion, Lexical Resource and Grammatical
 * Range and Accuracy the same way for both tasks, so those lines are shared.
 * The stored key stays `task_achievement` for both tasks (one criteria
 * shape); only the label differs (lib/marking/bands.ts, criterionLabels).
 */
export const TASK2_RUBRIC_VERSION = "task2-academic-2026-12-16";

export const TASK2_RUBRIC: Readonly<Record<Criterion, readonly string[]>> = {
  ...TASK1_RUBRIC,
  task_achievement: [
    "9: The prompt is appropriately addressed and explored in depth. A clear, fully developed position directly answers the question(s). Ideas relevant, fully extended and well supported; lapses in content or support extremely rare.",
    "8: The prompt is appropriately and sufficiently addressed. A clear, well-developed position in response to the question(s). Ideas relevant, well extended and supported; occasional omissions or lapses in content.",
    "7: The main parts of the prompt are appropriately addressed. A clear and developed position. Main ideas extended and supported, but a tendency to over-generalise or a lack of focus and precision in supporting ideas.",
    "6: The main parts of the prompt are addressed, though some more fully than others. Appropriate format. A relevant position is presented, but conclusions may be unclear, unjustified or repetitive. Main ideas relevant, but some insufficiently developed or unclear; some support less relevant or inadequate.",
    "5: The main parts of the prompt are incompletely addressed. Format may be inappropriate in places. A position is expressed but its development is not always clear. Some main ideas, but limited and not sufficiently developed, and/or irrelevant detail; some repetition.",
    "4: The prompt is tackled minimally, or the answer is tangential, possibly from misunderstanding. A position is discernible but the reader must look for it. Main ideas hard to identify and may lack relevance, clarity or support; large parts may be repetitive.",
    "3: No part of the prompt is adequately addressed, or it is misunderstood. No relevant position, and/or little direct response to the question(s). Few ideas, possibly irrelevant or undeveloped.",
    "2: Content barely related to the prompt. No position can be identified; glimpses of one or two ideas without development.",
    "1: Content wholly unrelated to the prompt, or 20 words or fewer.",
  ],
};

/** The rubric as one block of text for the scoring prompt. */
export function rubricText(
  labels: Readonly<Record<Criterion, string>>,
  rubric: Readonly<Record<Criterion, readonly string[]>> = TASK1_RUBRIC,
): string {
  return (Object.keys(rubric) as Criterion[])
    .map((c) => `${labels[c]} (${c}):\n${rubric[c].map((line) => `  ${line}`).join("\n")}`)
    .join("\n\n");
}
