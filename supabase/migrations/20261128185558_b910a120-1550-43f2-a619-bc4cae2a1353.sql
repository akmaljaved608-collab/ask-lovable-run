CREATE TABLE public.subject_recovery_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  subject_id uuid NOT NULL REFERENCES public.subjects(id) ON DELETE CASCADE,
  test_series_id uuid REFERENCES public.test_series(id) ON DELETE SET NULL,
  topic text,
  issue_type text NOT NULL DEFAULT 'concept',
  notes text,
  revision_action text NOT NULL,
  retest_date date,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT subject_recovery_actions_issue_type_check CHECK (issue_type IN ('concept', 'time_management', 'presentation', 'calculation', 'skipped', 'other')),
  CONSTRAINT subject_recovery_actions_status_check CHECK (status IN ('open', 'completed'))
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.subject_recovery_actions TO authenticated;
GRANT ALL ON public.subject_recovery_actions TO service_role;
ALTER TABLE public.subject_recovery_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Learners manage recovery actions in their own courses"
  ON public.subject_recovery_actions
  FOR ALL
  TO authenticated
  USING (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.subjects s
      JOIN public.courses c ON c.id = s.course_id
      WHERE s.id = subject_recovery_actions.subject_id
        AND c.user_id = auth.uid()
        AND (
          subject_recovery_actions.test_series_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.test_series ts
            WHERE ts.id = subject_recovery_actions.test_series_id
              AND ts.course_id = s.course_id
          )
        )
    )
  )
  WITH CHECK (
    user_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.subjects s
      JOIN public.courses c ON c.id = s.course_id
      WHERE s.id = subject_recovery_actions.subject_id
        AND c.user_id = auth.uid()
        AND (
          subject_recovery_actions.test_series_id IS NULL
          OR EXISTS (
            SELECT 1 FROM public.test_series ts
            WHERE ts.id = subject_recovery_actions.test_series_id
              AND ts.course_id = s.course_id
          )
        )
    )
  );
CREATE INDEX subject_recovery_actions_user_status_retest_idx
  ON public.subject_recovery_actions (user_id, status, retest_date);
CREATE TRIGGER update_subject_recovery_actions_updated_at
  BEFORE UPDATE ON public.subject_recovery_actions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();