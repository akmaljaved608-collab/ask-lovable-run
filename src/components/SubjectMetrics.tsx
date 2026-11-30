import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { format, isBefore, startOfDay } from "date-fns";
import {
  AlertTriangle,
  BookOpen,
  CalendarDays,
  Check,
  ClipboardCheck,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Target,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { calculateTestOutcome, getScorePercent, getWeightedSyllabusPercent } from "@/lib/subjectMetrics";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const ALL_COURSES = "all";
const NO_TEST = "none";

const ISSUE_TYPES = [
  { value: "concept", label: "Concept gap" },
  { value: "time_management", label: "Time management" },
  { value: "presentation", label: "Answer presentation" },
  { value: "calculation", label: "Calculation mistake" },
  { value: "skipped", label: "Skipped questions" },
  { value: "other", label: "Other" },
] as const;

interface SyllabusEntry {
  id: string;
  content: string;
  completed: boolean;
  weightage: number;
}

interface MetricSubject {
  id: string;
  name: string;
  courseId: string;
  courseName: string;
  syllabusItems: SyllabusEntry[];
}

interface MetricCourse {
  id: string;
  name: string;
  subjects: MetricSubject[];
}

interface MetricScore {
  id: string;
  test_series_id: string;
  subject_id: string;
  pass_mark: number;
  max_marks: number;
  score_obtained: number;
  date_taken: string | null;
}

interface MetricTest {
  id: string;
  course_id: string;
  name: string;
  created_at: string;
  aggregate_pass_mark: number;
  aggregate_max_marks: number;
  scores: MetricScore[];
}

interface RecoveryAction {
  id: string;
  subject_id: string;
  test_series_id: string | null;
  topic: string | null;
  issue_type: string;
  notes: string | null;
  revision_action: string;
  retest_date: string | null;
  status: "open" | "completed";
  created_at: string;
}

interface RecoveryActionForm {
  subjectId: string;
  testSeriesId: string;
  topic: string;
  issueType: string;
  notes: string;
  revisionAction: string;
  retestDate: string;
}

const EMPTY_FORM: RecoveryActionForm = {
  subjectId: "",
  testSeriesId: NO_TEST,
  topic: "",
  issueType: "concept",
  notes: "",
  revisionAction: "",
  retestDate: "",
};

function isScoreEntered(score: MetricScore): boolean {
  return score.score_obtained > 0 || Boolean(score.date_taken);
}

function testSortDate(test: MetricTest): number {
  const scoreDates = test.scores
    .map((score) => score.date_taken)
    .filter((date): date is string => Boolean(date))
    .map((date) => new Date(date).getTime());
  return scoreDates.length > 0 ? Math.max(...scoreDates) : new Date(test.created_at).getTime();
}

function issueTypeLabel(issueType: string): string {
  return ISSUE_TYPES.find((issue) => issue.value === issueType)?.label ?? "Other";
}

export function SubjectMetrics() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [courses, setCourses] = useState<MetricCourse[]>([]);
  const [tests, setTests] = useState<MetricTest[]>([]);
  const [actions, setActions] = useState<RecoveryAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedCourseId, setSelectedCourseId] = useState(ALL_COURSES);
  const [selectedTrajectorySubjectId, setSelectedTrajectorySubjectId] = useState("");
  const [actionFilter, setActionFilter] = useState("open");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingAction, setEditingAction] = useState<RecoveryAction | null>(null);
  const [actionToDelete, setActionToDelete] = useState<RecoveryAction | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [form, setForm] = useState<RecoveryActionForm>(EMPTY_FORM);

  const loadMetrics = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const [courseResult, actionResult] = await Promise.all([
        supabase
          .from("courses")
          .select("id, name, subjects(id, name, syllabus_items(id, content, completed, weightage))")
          .eq("user_id", user.id),
        supabase
          .from("subject_recovery_actions")
          .select("*")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false }),
      ]);

      if (courseResult.error || actionResult.error) throw new Error("Unable to load subject metrics.");

      const courseRows = (courseResult.data ?? []) as any[];
      const mappedCourses: MetricCourse[] = courseRows.map((course) => ({
        id: course.id,
        name: course.name,
        subjects: (course.subjects ?? []).map((subject: any) => ({
          id: subject.id,
          name: subject.name,
          courseId: course.id,
          courseName: course.name,
          syllabusItems: (subject.syllabus_items ?? []).map((item: any) => ({
            id: item.id,
            content: item.content,
            completed: Boolean(item.completed),
            weightage: Number(item.weightage) || 0,
          })),
        })),
      }));

      const courseIds = mappedCourses.map((course) => course.id);
      let mappedTests: MetricTest[] = [];

      if (courseIds.length > 0) {
        const { data: testRows, error: testError } = await supabase
          .from("test_series")
          .select("id, course_id, name, created_at, aggregate_pass_mark, aggregate_max_marks")
          .in("course_id", courseIds);
        if (testError) throw new Error("Unable to load test results.");

        const baseTests = testRows ?? [];
        if (baseTests.length > 0) {
          const { data: scoreRows, error: scoreError } = await supabase
            .from("test_series_scores")
            .select("id, test_series_id, subject_id, pass_mark, max_marks, score_obtained, date_taken")
            .in("test_series_id", baseTests.map((test) => test.id));
          if (scoreError) throw new Error("Unable to load subject scores.");

          mappedTests = baseTests.map((test) => ({
            ...test,
            scores: (scoreRows ?? []).filter((score) => score.test_series_id === test.id),
          }));
        }
      }

      setCourses(mappedCourses);
      setTests(mappedTests);
      setActions((actionResult.data ?? []) as RecoveryAction[]);
    } catch {
      toast({
        title: "Subject metrics could not be loaded",
        description: "Please try again in a moment.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [toast, user]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  const allSubjects = useMemo(() => courses.flatMap((course) => course.subjects), [courses]);
  const visibleCourses = useMemo(
    () => selectedCourseId === ALL_COURSES ? courses : courses.filter((course) => course.id === selectedCourseId),
    [courses, selectedCourseId],
  );
  const visibleSubjects = useMemo(() => visibleCourses.flatMap((course) => course.subjects), [visibleCourses]);
  const visibleTests = useMemo(() => {
    const courseIds = new Set(visibleCourses.map((course) => course.id));
    return tests.filter((test) => courseIds.has(test.course_id));
  }, [tests, visibleCourses]);

  useEffect(() => {
    if (visibleSubjects.some((subject) => subject.id === selectedTrajectorySubjectId)) return;
    setSelectedTrajectorySubjectId(visibleSubjects[0]?.id ?? "");
  }, [selectedTrajectorySubjectId, visibleSubjects]);

  const subjectViews = useMemo(() => visibleSubjects.map((subject) => {
    const scoredTests = visibleTests
      .flatMap((test) => test.scores
        .filter((score) => score.subject_id === subject.id && isScoreEntered(score))
        .map((score) => ({ score, test })))
      .sort((a, b) => {
        const dateA = a.score.date_taken ? new Date(a.score.date_taken).getTime() : new Date(a.test.created_at).getTime();
        const dateB = b.score.date_taken ? new Date(b.score.date_taken).getTime() : new Date(b.test.created_at).getTime();
        return dateB - dateA;
      });
    const latest = scoredTests[0] ?? null;
    const syllabusPercent = getWeightedSyllabusPercent(subject.syllabusItems);
    const scorePercent = latest ? getScorePercent(latest.score.score_obtained, latest.score.max_marks) : null;
    const topTopics = subject.syllabusItems
      .filter((item) => !item.completed && item.weightage > 0)
      .sort((a, b) => b.weightage - a.weightage)
      .slice(0, 3);

    return {
      ...subject,
      latest,
      syllabusPercent,
      scorePercent,
      topTopics,
      status: latest ? (latest.score.score_obtained >= latest.score.pass_mark ? "passed" : "below") : "untested",
    };
  }), [visibleSubjects, visibleTests]);

  const readinessCounts = useMemo(() => ({
    total: subjectViews.length,
    below: subjectViews.filter((subject) => subject.status === "below").length,
    passed: subjectViews.filter((subject) => subject.status === "passed").length,
    untested: subjectViews.filter((subject) => subject.status === "untested").length,
  }), [subjectViews]);

  const aggregateSummaries = useMemo(() => visibleCourses.map((course) => {
    const completeTests = tests
      .filter((test) => test.course_id === course.id)
      .filter((test) => test.scores.length > 0 && test.scores.every(isScoreEntered))
      .sort((a, b) => testSortDate(b) - testSortDate(a));
    const latest = completeTests[0];
    if (!latest) return { course, test: null, outcome: null };
    return {
      course,
      test: latest,
      outcome: calculateTestOutcome(latest.scores, latest.aggregate_pass_mark),
    };
  }), [tests, visibleCourses]);

  const selectedTrajectorySubject = visibleSubjects.find((subject) => subject.id === selectedTrajectorySubjectId);
  const trajectoryData = useMemo(() => {
    if (!selectedTrajectorySubject) return [];
    return visibleTests
      .flatMap((test) => test.scores
        .filter((score) => score.subject_id === selectedTrajectorySubject.id && isScoreEntered(score))
        .map((score) => ({ score, test })))
      .sort((a, b) => {
        const dateA = a.score.date_taken ? new Date(a.score.date_taken).getTime() : new Date(a.test.created_at).getTime();
        const dateB = b.score.date_taken ? new Date(b.score.date_taken).getTime() : new Date(b.test.created_at).getTime();
        return dateA - dateB;
      })
      .map(({ score, test }) => {
        const date = score.date_taken ?? test.created_at;
        return {
          label: `${test.name} · ${format(new Date(date), "MMM d")}`,
          scorePercent: getScorePercent(score.score_obtained, score.max_marks),
          passPercent: getScorePercent(score.pass_mark, score.max_marks),
          score: score.score_obtained,
          maxMarks: score.max_marks,
        };
      })
      .filter((point) => point.scorePercent !== null && point.passPercent !== null);
  }, [selectedTrajectorySubject, visibleTests]);

  const visibleActions = useMemo(() => {
    const visibleSubjectIds = new Set(visibleSubjects.map((subject) => subject.id));
    return actions
      .filter((action) => visibleSubjectIds.has(action.subject_id))
      .filter((action) => actionFilter === "all" || action.status === actionFilter)
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === "open" ? -1 : 1;
        if (!a.retest_date) return 1;
        if (!b.retest_date) return -1;
        return a.retest_date.localeCompare(b.retest_date);
      });
  }, [actions, actionFilter, visibleSubjects]);

  const openNewAction = () => {
    const defaultSubject = visibleSubjects.find((subject) => subject.id === selectedTrajectorySubjectId)
      ?? visibleSubjects[0]
      ?? allSubjects[0];
    setEditingAction(null);
    setForm({ ...EMPTY_FORM, subjectId: defaultSubject?.id ?? "" });
    setDialogOpen(true);
  };

  const openEditAction = (action: RecoveryAction) => {
    setEditingAction(action);
    setForm({
      subjectId: action.subject_id,
      testSeriesId: action.test_series_id ?? NO_TEST,
      topic: action.topic ?? "",
      issueType: action.issue_type,
      notes: action.notes ?? "",
      revisionAction: action.revision_action,
      retestDate: action.retest_date ?? "",
    });
    setDialogOpen(true);
  };

  const saveAction = async () => {
    if (!user || !form.subjectId || !form.revisionAction.trim()) return;
    setSaving(true);
    const payload = {
      user_id: user.id,
      subject_id: form.subjectId,
      test_series_id: form.testSeriesId === NO_TEST ? null : form.testSeriesId,
      topic: form.topic.trim() || null,
      issue_type: form.issueType,
      notes: form.notes.trim() || null,
      revision_action: form.revisionAction.trim(),
      retest_date: form.retestDate || null,
      status: editingAction?.status ?? "open",
    };

    const result = editingAction
      ? await supabase.from("subject_recovery_actions").update(payload).eq("id", editingAction.id)
      : await supabase.from("subject_recovery_actions").insert(payload);

    if (result.error) {
      toast({ title: "Action could not be saved", description: "Please check your connection and try again.", variant: "destructive" });
      setSaving(false);
      return;
    }

    toast({ title: editingAction ? "Recovery action updated" : "Recovery action added" });
    setDialogOpen(false);
    setEditingAction(null);
    setForm(EMPTY_FORM);
    setSaving(false);
    await loadMetrics();
  };

  const toggleActionStatus = async (action: RecoveryAction) => {
    setBusyActionId(action.id);
    const nextStatus = action.status === "open" ? "completed" : "open";
    const { error } = await supabase
      .from("subject_recovery_actions")
      .update({ status: nextStatus })
      .eq("id", action.id);
    if (error) {
      toast({ title: "Action could not be updated", description: "Please try again.", variant: "destructive" });
    } else {
      await loadMetrics();
    }
    setBusyActionId(null);
  };

  const deleteAction = async () => {
    if (!actionToDelete) return;
    setBusyActionId(actionToDelete.id);
    const { error } = await supabase
      .from("subject_recovery_actions")
      .delete()
      .eq("id", actionToDelete.id);
    if (error) {
      toast({ title: "Action could not be removed", description: "Please try again.", variant: "destructive" });
    } else {
      setActionToDelete(null);
      await loadMetrics();
    }
    setBusyActionId(null);
  };

  const formSubject = allSubjects.find((subject) => subject.id === form.subjectId);
  const formTests = formSubject
    ? tests.filter((test) => test.course_id === formSubject.courseId)
    : [];

  if (loading) {
    return (
      <div className="flex min-h-64 items-center justify-center" role="status" aria-live="polite">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
        <span className="sr-only">Loading subject metrics</span>
      </div>
    );
  }

  if (courses.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <BookOpen className="mx-auto mb-3 h-8 w-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-medium">Add a course to see subject metrics</p>
          <p className="mt-1 text-sm text-muted-foreground">Your syllabus and entered test scores will appear here.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Subject Metrics</h2>
          <p className="text-sm text-muted-foreground">Compare weighted syllabus coverage with your latest test results.</p>
        </div>
        <div className="w-full sm:max-w-xs">
          <Label htmlFor="metrics-course-filter">Course</Label>
          <Select value={selectedCourseId} onValueChange={setSelectedCourseId}>
            <SelectTrigger id="metrics-course-filter" className="mt-1" aria-label="Filter subject metrics by course">
              <SelectValue placeholder="Choose a course" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_COURSES}>All courses</SelectItem>
              {courses.map((course) => <SelectItem key={course.id} value={course.id}>{course.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricSummary title="Subjects" value={readinessCounts.total} caption="in selected courses" icon={<BookOpen className="h-4 w-4" aria-hidden="true" />} />
        <MetricSummary title="Below pass mark" value={readinessCounts.below} caption="latest scored attempt" icon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />} tone="destructive" />
        <MetricSummary title="Pass mark met" value={readinessCounts.passed} caption="latest scored attempt" icon={<ClipboardCheck className="h-4 w-4" aria-hidden="true" />} tone="primary" />
        <MetricSummary title="No test score yet" value={readinessCounts.untested} caption="enter a subject score to track readiness" icon={<Target className="h-4 w-4" aria-hidden="true" />} />
      </div>

      <section aria-labelledby="subject-readiness-heading" className="space-y-3">
        <div>
          <h3 id="subject-readiness-heading" className="text-lg font-semibold">Readiness by subject</h3>
          <p className="text-sm text-muted-foreground">Pass status uses the pass mark configured for each subject.</p>
        </div>
        {subjectViews.length === 0 ? (
          <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">No subjects are set up in this course yet.</CardContent></Card>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {subjectViews.map((subject) => {
              const statusLabel = subject.status === "untested" ? "No test yet" : subject.status === "passed" ? "Pass mark met" : "Below pass mark";
              const statusVariant = subject.status === "below" ? "destructive" : subject.status === "passed" ? "secondary" : "outline";
              const coverageGap = subject.scorePercent === null ? null : Math.round(subject.syllabusPercent - subject.scorePercent);

              return (
                <Card key={subject.id}>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <CardTitle className="text-base">{subject.name}</CardTitle>
                        {selectedCourseId === ALL_COURSES && <CardDescription className="mt-1">{subject.courseName}</CardDescription>}
                      </div>
                      <Badge variant={statusVariant}>{statusLabel}</Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="text-muted-foreground">Weighted syllabus</span>
                          <span className="font-semibold">{subject.syllabusPercent}%</span>
                        </div>
                        <Progress value={subject.syllabusPercent} aria-label={`${subject.name} weighted syllabus completion ${subject.syllabusPercent}%`} />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-sm">
                          <span className="text-muted-foreground">Latest test</span>
                          <span className="font-semibold">{subject.scorePercent === null ? "—" : `${subject.scorePercent}%`}</span>
                        </div>
                        {subject.latest ? (
                          <p className="text-xs text-muted-foreground">
                            {subject.latest.score.score_obtained}/{subject.latest.score.max_marks} marks · pass at {subject.latest.score.pass_mark}
                            {subject.latest.score.date_taken ? ` · ${format(new Date(subject.latest.score.date_taken), "MMM d, yyyy")}` : ""}
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground">No score has been entered</p>
                        )}
                      </div>
                    </div>

                    {coverageGap !== null && (
                      <p className="text-xs text-muted-foreground">
                        Coverage vs. latest test: {coverageGap > 0
                          ? `syllabus coverage is ${coverageGap} points higher`
                          : coverageGap < 0
                            ? `test score is ${Math.abs(coverageGap)} points higher`
                            : "both are level"}.
                      </p>
                    )}

                    <div className="border-t pt-3">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <p className="text-sm font-medium">Highest-weight unfinished topics</p>
                        <span className="text-xs text-muted-foreground">up to 3</span>
                      </div>
                      {subject.topTopics.length > 0 ? (
                        <ul className="space-y-2">
                          {subject.topTopics.map((topic) => (
                            <li key={topic.id} className="flex items-start justify-between gap-3 text-sm">
                              <span className="min-w-0 break-words">{topic.content}</span>
                              <Badge variant="outline" className="shrink-0">{topic.weightage}%</Badge>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-sm text-muted-foreground">No unfinished weighted topics.</p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Target className="h-5 w-5 text-primary" aria-hidden="true" />Aggregate pass margin</CardTitle>
          <CardDescription>Latest fully scored test in each selected course, measured against its configured aggregate pass mark.</CardDescription>
        </CardHeader>
        <CardContent>
          {aggregateSummaries.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">No completed tests are available for this course selection.</p>
          ) : (
            <ul className="divide-y">
              {aggregateSummaries.map(({ course, test, outcome }) => (
                <li key={course.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">{course.name}</p>
                    {test && <p className="text-sm text-muted-foreground">{test.name} · {format(new Date(testSortDate(test)), "MMM d, yyyy")}</p>}
                  </div>
                  {test && outcome ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-sm tabular-nums">{outcome.scoreTotal}/{test.aggregate_max_marks} · pass at {test.aggregate_pass_mark}</span>
                      <Badge variant={outcome.passed ? "secondary" : "destructive"}>
                        {outcome.passed
                          ? `Passed · +${outcome.aggregateMargin}`
                          : outcome.aggregateMargin < 0
                            ? `Short by ${Math.abs(outcome.aggregateMargin)}`
                            : "Subject pass mark missed"}
                      </Badge>
                    </div>
                  ) : (
                    <Badge variant="outline">Enter all subject scores</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2"><TrendingUp className="h-5 w-5 text-primary" aria-hidden="true" />Subject score trajectory</CardTitle>
            <CardDescription>Compare each scored attempt with that test’s subject pass mark.</CardDescription>
          </div>
          <div className="w-full sm:max-w-xs">
            <Label htmlFor="trajectory-subject">Subject</Label>
            <Select value={selectedTrajectorySubjectId} onValueChange={setSelectedTrajectorySubjectId}>
              <SelectTrigger id="trajectory-subject" className="mt-1" aria-label="Choose a subject for the score trajectory">
                <SelectValue placeholder="Choose a subject" />
              </SelectTrigger>
              <SelectContent>
                {visibleSubjects.map((subject) => (
                  <SelectItem key={subject.id} value={subject.id}>
                    {selectedCourseId === ALL_COURSES ? `${subject.courseName} · ${subject.name}` : subject.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {trajectoryData.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Enter scores for this subject to see its test trend.</p>
          ) : (
            <div className="h-72" role="img" aria-label={`Score trend for ${selectedTrajectorySubject?.name ?? "selected subject"}, with subject pass marks shown for each test`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trajectoryData} margin={{ top: 8, right: 12, bottom: 36, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="label" angle={-12} textAnchor="end" interval="preserveStartEnd" height={58} stroke="hsl(var(--muted-foreground))" fontSize={11} />
                  <YAxis domain={[0, 100]} unit="%" stroke="hsl(var(--muted-foreground))" fontSize={12} />
                  <Tooltip
                    contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px" }}
                    formatter={(value: number, name: string) => [`${value}%`, name === "scorePercent" ? "Test score" : "Pass mark"]}
                  />
                  <Line type="monotone" dataKey="scorePercent" name="Test score" stroke="hsl(var(--primary))" strokeWidth={3} dot={{ r: 4 }} connectNulls />
                  <Line type="monotone" dataKey="passPercent" name="Pass mark" stroke="hsl(var(--destructive))" strokeWidth={2} strokeDasharray="5 5" dot={{ r: 2 }} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-primary" aria-hidden="true" />Weak-area action plan</CardTitle>
            <CardDescription>Turn a low score or recurring mistake into a revision task and retest date.</CardDescription>
          </div>
          <Button onClick={openNewAction} disabled={allSubjects.length === 0}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add action
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{visibleActions.length} {visibleActions.length === 1 ? "action" : "actions"}</p>
            <Select value={actionFilter} onValueChange={setActionFilter}>
              <SelectTrigger className="w-36" aria-label="Filter recovery actions by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="all">All actions</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {visibleActions.length === 0 ? (
            <div className="py-8 text-center">
              <p className="font-medium">{actionFilter === "completed" ? "No completed actions yet" : "No recovery actions yet"}</p>
              <p className="mt-1 text-sm text-muted-foreground">Add a weak topic, the reason it needs work, and your next revision step.</p>
            </div>
          ) : (
            <ul className="divide-y">
              {visibleActions.map((action) => {
                const subject = allSubjects.find((item) => item.id === action.subject_id);
                const test = tests.find((item) => item.id === action.test_series_id);
                const overdue = action.status === "open" && action.retest_date
                  ? isBefore(new Date(`${action.retest_date}T00:00:00`), startOfDay(new Date()))
                  : false;
                const busy = busyActionId === action.id;

                return (
                  <li key={action.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`font-medium ${action.status === "completed" ? "line-through text-muted-foreground" : ""}`}>
                          {action.topic || subject?.name || "Untitled weak area"}
                        </p>
                        <Badge variant={action.status === "completed" ? "secondary" : "outline"}>{action.status === "completed" ? "Completed" : issueTypeLabel(action.issue_type)}</Badge>
                      </div>
                      <p className="text-sm text-muted-foreground">{subject?.courseName} · {subject?.name}{test ? ` · ${test.name}` : ""}</p>
                      <p className="text-sm">{action.revision_action}</p>
                      {action.notes && <p className="text-sm text-muted-foreground">{action.notes}</p>}
                      {action.retest_date && (
                        <p className={`text-xs ${overdue ? "font-medium text-destructive" : "text-muted-foreground"}`}>
                          Retest {overdue ? "was due" : "due"} {format(new Date(`${action.retest_date}T00:00:00`), "MMM d, yyyy")}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
                      <Button variant="ghost" size="icon" onClick={() => void toggleActionStatus(action)} disabled={busy} aria-label={action.status === "open" ? "Mark action completed" : "Reopen action"} title={action.status === "open" ? "Mark complete" : "Reopen"}>
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : action.status === "open" ? <Check className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => openEditAction(action)} aria-label="Edit recovery action" title="Edit action">
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => setActionToDelete(action)} aria-label="Remove recovery action" title="Remove action">
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={(open) => {
        setDialogOpen(open);
        if (!open) {
          setEditingAction(null);
          setForm(EMPTY_FORM);
        }
      }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingAction ? "Edit recovery action" : "Add recovery action"}</DialogTitle>
            <DialogDescription>Record the weak area and the next step you plan to take.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="recovery-subject">Subject</Label>
              <Select value={form.subjectId} onValueChange={(subjectId) => setForm((current) => ({ ...current, subjectId, testSeriesId: NO_TEST }))}>
                <SelectTrigger id="recovery-subject"><SelectValue placeholder="Choose subject" /></SelectTrigger>
                <SelectContent>
                  {allSubjects.map((subject) => <SelectItem key={subject.id} value={subject.id}>{subject.courseName} · {subject.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="recovery-test">Related test <span className="text-muted-foreground">(optional)</span></Label>
              <Select value={form.testSeriesId} onValueChange={(testSeriesId) => setForm((current) => ({ ...current, testSeriesId }))}>
                <SelectTrigger id="recovery-test"><SelectValue placeholder="Choose test" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_TEST}>No test linked</SelectItem>
                  {formTests.map((test) => <SelectItem key={test.id} value={test.id}>{test.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="recovery-topic">Weak topic</Label>
              <Input id="recovery-topic" value={form.topic} onChange={(event) => setForm((current) => ({ ...current, topic: event.target.value }))} placeholder="e.g. Cash flow adjustments" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="recovery-reason">Reason</Label>
              <Select value={form.issueType} onValueChange={(issueType) => setForm((current) => ({ ...current, issueType }))}>
                <SelectTrigger id="recovery-reason"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {ISSUE_TYPES.map((issue) => <SelectItem key={issue.value} value={issue.value}>{issue.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="recovery-action">Revision action</Label>
              <Textarea id="recovery-action" value={form.revisionAction} onChange={(event) => setForm((current) => ({ ...current, revisionAction: event.target.value }))} placeholder="What will you revise or practise?" required />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="recovery-notes">Notes <span className="text-muted-foreground">(optional)</span></Label>
              <Textarea id="recovery-notes" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="What went wrong or needs attention?" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="recovery-date">Retest date <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="recovery-date" type="date" value={form.retestDate} onChange={(event) => setForm((current) => ({ ...current, retestDate: event.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</Button>
            <Button onClick={() => void saveAction()} disabled={saving || !form.subjectId || !form.revisionAction.trim()}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {editingAction ? "Save changes" : "Add action"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(actionToDelete)} onOpenChange={(open) => { if (!open) setActionToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this recovery action?</AlertDialogTitle>
            <AlertDialogDescription>This removes the action from your plan and cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyActionId !== null}>Keep action</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); void deleteAction(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90" disabled={busyActionId !== null}>
              Remove action
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

interface MetricSummaryProps {
  title: string;
  value: number;
  caption: string;
  icon: ReactNode;
  tone?: "primary" | "destructive";
}

function MetricSummary({ title, value, caption, icon, tone }: MetricSummaryProps) {
  const valueTone = tone === "destructive" ? "text-destructive" : tone === "primary" ? "text-primary" : "text-foreground";
  return (
    <Card>
      <CardContent className="flex min-h-28 items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className={`mt-1 text-2xl font-semibold tabular-nums ${valueTone}`}>{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{caption}</p>
        </div>
        <span className="mt-1 text-muted-foreground">{icon}</span>
      </CardContent>
    </Card>
  );
}