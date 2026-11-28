# Subject Metrics & Recovery Planner

## What will change
Add a Subject Metrics view within Reports that turns existing syllabus and test data into a practical study overview, while leaving the current Progress, Course Analysis, Test Progress, and course/test workflows intact.

## Experience
- Show subject readiness from each subject's configured pass mark and latest scored test; clearly distinguish subjects with no scores.
- Compare weighted syllabus completion with the latest test percentage, and surface up to three highest-weightage unfinished topics per subject.
- Show the latest test's aggregate pass margin or deficit using its configured aggregate threshold.
- Add a subject score trajectory chart across scored tests, with course and subject filters.
- Add a recovery-action tracker for weak topics, including a reason category, revision action, retest date, and open/completed state.

## Technical approach
- Build a focused Subject Metrics view and pure metric helpers; reuse existing Supabase course, syllabus, and test-series data rules.
- Store recovery actions in a new owner-scoped Supabase table with grants and RLS; add its generated client type.
- Keep charts consistent with the existing Recharts setup and semantic theme tokens. Add tests for the two-part subject/aggregate pass rule.
- Verify builds, tests, and the visible view; authenticated data behavior will be reported honestly if a signed-in test session is unavailable.
