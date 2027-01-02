# Evidence for the 2026-11-19 diagnoses

These are the specialists' seeded demonstration scripts and their captured output, kept as **records**, not
project code. The scripts are stored as `.ts.txt` so the type checker, ESLint and the Vercel build do not compile
them: they import from the diagnosis-time read copy (`../render/lib/...`, a snapshot of `a63199e`), which is not in
this repository.

To re-run one: copy it to a scratch folder as `<name>.ts`, change its `../render/lib/...` imports to the repository's
`@/lib/...` (or a relative path to `lib/`), and run `npx tsx --tsconfig tsconfig.json <path>` from the repository root.
Numbers were measured on the `a63199e` fixtures; later weekly data refreshes will move fixture-based figures.
`*.out`, `exec-out_*.txt` and the `exec-*.json` files are the captured outputs.
