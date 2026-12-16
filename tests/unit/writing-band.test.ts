/**
 * Phase 4 done-when: "Unit tests cover the rounding at .25 and .75", and the
 * Writing band is (T1 + 2 x T2) / 3, rounded to the nearest half band.
 *
 * Every case is checked against a reference written in integers only (no
 * floating point), so float noise in the real function cannot hide.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CRITERIA, roundHalfBand, taskBand, writingBand, type Criterion } from "../../lib/marking/bands";
import { fullTestWritingBand } from "../../lib/full-test";

/** The rounding rule on the exact fraction num/den: floor(2v + 1/2) / 2, in integers. */
function exactRound(num: number, den: number): number {
  return Math.floor((4 * num + den) / (2 * den)) / 2;
}

const HALF_BANDS = Array.from({ length: 19 }, (_, i) => i / 2); // 0, 0.5, ... 9

describe("rounding at .25 and .75", () => {
  it("every quarter from 0 to 9: .25 rounds up to .5, .75 up to the next whole band", () => {
    for (let q = 0; q <= 36; q += 1) {
      const value = q / 4;
      const expected = exactRound(q, 4);
      assert.equal(roundHalfBand(value), expected, `roundHalfBand(${value})`);
      const frac = value - Math.floor(value);
      if (frac === 0.25) assert.equal(expected, Math.floor(value) + 0.5, `${value} -> .5`);
      if (frac === 0.75) assert.equal(expected, Math.floor(value) + 1, `${value} -> next whole band`);
    }
  });

  it("just under a quarter rounds down, a quarter itself rounds up", () => {
    assert.equal(roundHalfBand(6.24), 6);
    assert.equal(roundHalfBand(6.25), 6.5);
    assert.equal(roundHalfBand(6.74), 6.5);
    assert.equal(roundHalfBand(6.75), 7);
  });

  it("thirds and sixths (what the Writing formula produces) round to the nearest half", () => {
    assert.equal(roundHalfBand(6 + 1 / 6), 6); // 6.17
    assert.equal(roundHalfBand(6 + 1 / 3), 6.5); // 6.33
    assert.equal(roundHalfBand(6 + 2 / 3), 6.5); // 6.67
    assert.equal(roundHalfBand(6 + 5 / 6), 7); // 6.83
  });

  it("the task band, over every combination of four whole criterion bands, matches the exact mean rounded", () => {
    let quarters = 0;
    let threeQuarters = 0;
    for (let a = 0; a <= 9; a += 1)
      for (let b = 0; b <= 9; b += 1)
        for (let c = 0; c <= 9; c += 1)
          for (let d = 0; d <= 9; d += 1) {
            const bands = Object.fromEntries(CRITERIA.map((k, i) => [k, [a, b, c, d][i]])) as Record<Criterion, number>;
            const sum = a + b + c + d;
            assert.equal(taskBand(bands), exactRound(sum, 4), `taskBand(${a},${b},${c},${d})`);
            if (sum % 4 === 1) quarters += 1;
            if (sum % 4 === 3) threeQuarters += 1;
          }
    // The loop really did cross both rounding points.
    assert.ok(quarters > 0 && threeQuarters > 0);
  });

  it("6, 6, 6, 7 (mean 6.25) is 6.5; 6, 7, 7, 7 (mean 6.75) is 7", () => {
    const b = (ta: number, cc: number, lr: number, gra: number) =>
      taskBand({ task_achievement: ta, coherence_cohesion: cc, lexical_resource: lr, grammatical_range_accuracy: gra });
    assert.equal(b(6, 6, 6, 7), 6.5);
    assert.equal(b(6, 7, 7, 7), 7);
    assert.equal(b(8, 8, 8, 9), 8.5);
    assert.equal(b(4, 5, 5, 5), 5);
  });
});

describe("Writing band = (T1 + 2 x T2) / 3", () => {
  it("matches the exact formula, rounded, for every pair of half-band task bands", () => {
    for (const t1 of HALF_BANDS) {
      for (const t2 of HALF_BANDS) {
        // T1 = a/2 and T2 = b/2, so (T1 + 2 T2) / 3 = (a + 2b) / 6 exactly.
        const expected = exactRound(t1 * 2 + 2 * (t2 * 2), 6);
        assert.equal(writingBand(t1, t2), expected, `writingBand(${t1}, ${t2})`);
      }
    }
  });

  it("Task 2 counts twice: swapping the tasks changes the band", () => {
    assert.equal(writingBand(5, 7), 6.5); // 19/3 = 6.33
    assert.equal(writingBand(7, 5), 5.5); // 17/3 = 5.67
  });

  it("worked examples", () => {
    assert.equal(writingBand(6, 6), 6);
    assert.equal(writingBand(6, 6.5), 6.5); // 6.33
    assert.equal(writingBand(6.5, 6), 6); // 6.17
    assert.equal(writingBand(6, 7), 6.5); // 6.67
    assert.equal(writingBand(5.5, 7), 6.5); // 6.5
    assert.equal(writingBand(7, 7.5), 7.5); // 7.33
    assert.equal(writingBand(6.5, 7.5), 7); // 7.17
    assert.equal(writingBand(8, 7.5), 7.5); // 7.67
    assert.equal(writingBand(9, 8.5), 8.5); // 8.67
  });

  it("is always a half band within the two task bands", () => {
    for (const t1 of HALF_BANDS) {
      for (const t2 of HALF_BANDS) {
        const w = writingBand(t1, t2);
        assert.equal(w * 2, Math.round(w * 2), `${w} is a half band`);
        assert.ok(w >= Math.min(t1, t2) && w <= Math.max(t1, t2), `${w} lies between ${t1} and ${t2}`);
      }
    }
  });
});

describe("a full test's Writing band", () => {
  it("is the formula once both tasks have a band", () => {
    assert.equal(fullTestWritingBand(6, 7), 6.5);
    assert.equal(fullTestWritingBand(7, 6), 6.5); // 19/3 = 6.33
  });

  it("is null until both tasks are marked", () => {
    assert.equal(fullTestWritingBand(null, 7), null);
    assert.equal(fullTestWritingBand(6, null), null);
    assert.equal(fullTestWritingBand(null, null), null);
  });
});
