# Code review repairs implementation plan

1. Add failing frontend renderer and reminder-navigation regression tests.
2. Add failing memory-store, MySQL projection, and HTTP-card project ownership tests.
3. Fix the notification and work-log row renderers.
4. Add `project_id` to reminder projections and the HTTP card.
5. Make reminder navigation switch projects and open the task drawer.
6. Extend `.gitignore` for generated workspace output only.
7. Run focused tests, all frontend and Go tests, `go vet`, and a real browser smoke test.

