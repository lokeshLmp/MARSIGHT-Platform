## Project Change Summary

- **What was changed?**
  <!-- Concise description of the changes. -->
- **Why was it necessary?**
  <!-- Problem, defect, or planned milestone addressed. -->
- **Which functionality is affected?**
  <!-- e.g., MarsGlobe, MissionPlanner, TerrainExplorer, ResourceCatalogue, Science API, Docs, CI. -->

## Verification

Check all checks run (note any skipped or not-applicable items honestly):

- [ ] Frontend tests (`npm --prefix frontend test`)
- [ ] Backend tests (`python -m unittest discover -s backend/tests -t . -v`)
- [ ] TypeScript check (`npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json`)
- [ ] Production build (`npm --prefix frontend run build`)
- [ ] Diff hygiene (`git diff --check`)

## Visual QA *(if UI or CSS changed)*

- [ ] Dark Mode verified
- [ ] Light Mode verified
- [ ] Desktop viewport verified
- [ ] Mobile viewport verified
- [ ] `prefers-reduced-motion` verified (where animation/scroll/camera motion changed)

## Scientific Integrity *(if data, terrain, routing, ephemeris, or labels changed)*

- [ ] Data provenance preserved
- [ ] Missing, truncated, and unavailable data handled honestly (never treated as absence)
- [ ] Unknown product classification remains fail-closed (`dtm` / `optical_observation` / `unknown`)
- [ ] No fabricated observations, metrics, or fallback values introduced
- [ ] Units, CRS references, and timestamps verified
- [ ] Uncertainty and coverage limitations remain visible and disclosed

## Release Safety

- [ ] No secrets, `.env` files, or credentials added
- [ ] No unnecessary dependencies added or changed
- [ ] No unintended Render configuration or environment changes
- [ ] No modifications outside `MARSIGHT-Platform`
