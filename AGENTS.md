# Project architecture rules

- Keep subject recovery actions in a dedicated owner-scoped Supabase table and expose them through a focused Reports view, so diagnostics remain separate from course completion records.