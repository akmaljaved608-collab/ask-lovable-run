import { describe, expect, it } from "bun:test";
import { calculateTestOutcome, getWeightedSyllabusPercent } from "../src/lib/subjectMetrics";

describe("subject metric calculations", () => {
  it("passes only when every subject and the aggregate meet their pass marks", () => {
    const outcome = calculateTestOutcome(
      [
        { score_obtained: 45, max_marks: 100, pass_mark: 40 },
        { score_obtained: 55, max_marks: 100, pass_mark: 40 },
      ],
      90,
    );

    expect(outcome.passed).toBe(true);
    expect(outcome.aggregateMargin).toBe(10);
  });

  it("fails when every subject passes but the aggregate does not", () => {
    const outcome = calculateTestOutcome(
      [
        { score_obtained: 40, max_marks: 100, pass_mark: 40 },
        { score_obtained: 40, max_marks: 100, pass_mark: 40 },
      ],
      90,
    );

    expect(outcome.subjectsPassed).toBe(true);
    expect(outcome.aggregatePassed).toBe(false);
    expect(outcome.passed).toBe(false);
  });

  it("fails when the aggregate passes but any subject misses its pass mark", () => {
    const outcome = calculateTestOutcome(
      [
        { score_obtained: 35, max_marks: 100, pass_mark: 40 },
        { score_obtained: 65, max_marks: 100, pass_mark: 40 },
      ],
      90,
    );

    expect(outcome.aggregatePassed).toBe(true);
    expect(outcome.subjectsPassed).toBe(false);
    expect(outcome.passed).toBe(false);
  });

  it("uses exam weightage rather than topic counts when weightage is present", () => {
    expect(
      getWeightedSyllabusPercent([
        { completed: false, weightage: 80 },
        { completed: true, weightage: 20 },
      ]),
    ).toBe(20);
  });
});