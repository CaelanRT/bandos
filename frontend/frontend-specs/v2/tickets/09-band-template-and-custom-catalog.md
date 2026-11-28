# FE-V2-09 — Edit instrumentation and add shared custom instruments

> **Status:** Completed ([Merged PR #128](https://github.com/CaelanRT/bandos/pull/128))
> **Dependencies:** [FE-V2-08](08-create-band-with-instrumentation.md)
> **Created:** 25 November 2026

## Objective

Add Settings instrumentation editing and a small reusable inline custom-instrument action for eligibility/default/event/poll selectors. Consumer tickets wire it into their forms.

## Source specification

[Frontend v2](../00-frontend-spec.md), sections 4, 10; [shared contract](../../../../backend/backend-specs/v2/00-shared-contract.md), sections 4; [delivered runtime API](../../../../backend/backend-specs/v2/02-runtime-api.md). The [sequence and shared delivery rules](00-ticket-sequence.md) and [reconciliation decisions](../01-implementation-reconciliation.md) apply to this ticket.

## Current implementation and scope

BandSettings only supports renaming/deletion. New custom instruments are separate persisted catalog actions, unlike atomic custom names during band creation.

Start with these implementation/contract references; paths for new poll components are implementation choices:

- [frontend/src/features/bands/BandSettings.jsx](../../../../frontend/src/features/bands/BandSettings.jsx)
- [frontend/src/features/bands/api.js](../../../../frontend/src/features/bands/api.js)
- [frontend/src/features/bands/queries.js](../../../../frontend/src/features/bands/queries.js)
- [backend/middleware/validate-band.js](../../../../backend/middleware/validate-band.js)
- [backend/controllers/band.controller.js](../../../../backend/controllers/band.controller.js)

## Acceptance criteria

- [ ] Leader edits 1–50 ordered slots with stable retained slotIds, instrumentId and explicit label; PATCH instrumentation sends {expectedVersion,slots}. New band-template rows omit slotId and do not send event clientKeys.
- [ ] Explain changes affect future starting templates/default applicability and preserve event/poll snapshots. Confirm destructive removals that invalidate defaults; retain clear Save/Cancel and unsaved guard.
- [ ] Inline custom save POST instruments sends {name,expectedVersion} and a key. Consume {instrument,band} together and select the returned band choice; duplicate normalized names reuse the existing choice.
- [ ] Preserve the enclosing local draft and adopt the returned band version for its next band write or event/poll creation, without erasing unrelated conflict handling. Do not automatically refresh/rebase over another actor’s changes.
- [ ] Explain successful custom creation is already saved and remains if the outer form is cancelled. Catalog creation failure keeps entered name and outer values; dialogs restore focus.
- [ ] Nonleaders cannot manage configuration/catalog. Role loss removes controls and inaccessible drafts; rename remains versioned and uses returned band.

## Verification

Test retained/new template identities, snapshot preservation inputs, default-invalidating removal confirmation, separate custom save then outer Cancel, duplicate reuse, updated outer version and unrelated stale rejection. Include dotted row errors and keyboard focus restoration.

Run relevant existing frontend tests, `npm run lint`, `npm run build` and `git diff --check` during implementation. Update affected v1 fixtures to exact v2 shapes without weakening behavioral assertions. Follow the sequence’s definition of done and record actual commands/results; no runtime checks are claimed by this planned ticket.

## Out of scope

Backend feature reimplementation, infrastructure/deployment, v1 data migration, framework replacement and unrelated UI redesign. See the sequence for global exclusions; report any demonstrated contract defect with evidence before expanding this ticket.

## Completion — 28 November 2026

PR #128 was confirmed merged into remote `main` at `02dde62`. Automated verification passed (`npm test` on 5 relevant suites / 125 tests, `npm run lint`, `npm run build`, `git diff --check`, and independent `review-ticket` subagent PASS).
