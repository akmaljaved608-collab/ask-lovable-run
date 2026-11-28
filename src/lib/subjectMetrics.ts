export interface SubjectTestScore {
  score_obtained: number;
  max_marks: number;
  pass_mark: number;
}

export interface WeightedSyllabusEntry {
  completed: boolean;
  weightage: number;
}

export interface TestOutcome {
  scoreTotal: number;
  maxTotal: number;
  aggregatePassed: boolean;
  subjectsPassed: boolean;
  passed: boolean;
  aggregateMargin: number;
}

export function calculateTestOutcome(
  scores: SubjectTestScore[],
  aggregatePassMark: number,
): TestOutcome {
  const scoreTotal = scores.reduce((total, score) => total + score.score_obtained, 0);
  const maxTotal = scores.reduce((total, score) => total + score.max_marks, 0);
  const aggregatePassed = scores.length > 0 && scoreTotal >= aggregatePassMark;
  const subjectsPassed = scores.length > 0 && scores.every((score) => score.score_obtained >= score.pass_mark);

  return {
    scoreTotal,
    maxTotal,
    aggregatePassed,
    subjectsPassed,
    passed: aggregatePassed && subjectsPassed,
    aggregateMargin: scoreTotal - aggregatePassMark,
  };
}

export function getWeightedSyllabusPercent(entries: WeightedSyllabusEntry[]): number {
  if (entries.length === 0) return 0;

  const totalWeightage = entries.reduce((total, entry) => total + Math.max(0, entry.weightage), 0);
  if (totalWeightage > 0) {
    const completedWeightage = entries.reduce(
      (total, entry) => total + (entry.completed ? Math.max(0, entry.weightage) : 0),
      0,
    );
    return Math.round((completedWeightage / totalWeightage) * 100);
  }

  const completedCount = entries.filter((entry) => entry.completed).length;
  return Math.round((completedCount / entries.length) * 100);
}

export function getScorePercent(score: number, maxMarks: number): number | null {
  if (maxMarks <= 0) return null;
  return Math.round((score / maxMarks) * 1000) / 10;
}