# FE-V2-11 — Save, repair and clear optional default lineups

> **Status:** Completed ([Merged PR #131](https://github.com/CaelanRT/bandos/pull/131))
> **Dependencies:** [FE-V2-10](10-member-instrument-eligibility.md)
> **Created:** 25 November 2026

## Objective

Add a leader Settings default-lineup editor. Ticket 12 owns explicit local Apply in event forms and ticket 19 its poll integration.

## Source specification

[Frontend v2](../00-frontend-spec.md), sections 4, 10; [shared contract](../../../../backend/backend-specs/v2/00-shared-contract.md), sections 4; [delivered runtime API](../../../../backend/backend-specs/v2/02-runtime-api.md). The [sequence and shared delivery rules](00-ticket-sequence.md) and [reconciliation decisions](../01-implementation-reconciliation.md) apply to this ticket.

## Current implementation and scope

The backend delivers optional defaults and recomputed invalidReasons; there is no default editor or local application UI.

Start with these implementation/contract references; paths for new poll components are implementation choices:

- [frontend/src/features/bands/BandSettings.jsx](../../../../frontend/src/features/bands/BandSettings.jsx)
- [frontend/src/features/bands/queries.js](../../../../frontend/src/features/bands/queries.js)
- [backend/controllers/band.controller.js](../../../../backend/controllers/band.controller.js)
- [backend/test/member-defaults.integration.test.js](../../../../backend/test/member-defaults.integration.test.js)

## Acceptance criteria

- [ ] Show one select per current template slot, using eligible current members and excluding users already selected elsewhere. Save requires every slot filled exactly once.
- [ ] PUT default-lineup sends {expectedVersion,assignments:[{slotId,userId}]} using band.version and keyed intent, not defaultLineup.version. DELETE clear sends {expectedVersion} and consumes {band}.
- [ ] Show no-default empty state without blocking event creation. Display server isApplicable and MISSING_SLOT/MEMBER_UNAVAILABLE/INSTRUMENT_INELIGIBLE reasons; preserve identifiable invalid/missing choices for repair.
- [ ] Template/eligibility/member changes update applicability from authoritative responses; never silently replace musicians or repair the default by copying a prior event.
- [ ] Save/clear updates band/default caches and version; failure or stale conflict retains local edits until explicit reload. Ordinary members do not get management controls.
- [ ] Integrate custom instrument control from ticket 09 where catalog choices are offered; it remains a separately saved configuration action and does not implicitly alter the template or assignments.

## Verification

Test complete/duplicate/incomplete default validation, save/clear bodies, independent default versus band version, invalid default repair after template/member changes and absence of invitation/event calls. Smoke long names, empty state and keyboard selects.

Run relevant existing frontend tests, `npm run lint`, `npm run build` and `git diff --check` during implementation. Update affected v1 fixtures to exact v2 shapes without weakening behavioral assertions. Follow the sequence’s definition of done and record actual commands/results; no runtime checks are claimed by this planned ticket.

## Out of scope

Backend feature reimplementation, infrastructure/deployment, v1 data migration, framework replacement and unrelated UI redesign. See the sequence for global exclusions; report any demonstrated contract defect with evidence before expanding this ticket.

## Completion — 1 December 2026

PR #131 was confirmed merged into remote `main` at `01cae05`. Automated verification passed (`npm test` on 7 relevant suites / 123 tests, `npm run lint`, `npm run build`, `git diff --check`, and independent `review-ticket` subagent PASS).
