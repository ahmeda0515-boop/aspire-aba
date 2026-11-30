# Aspire build-out plan

What a Minnesota EIDBI/ABA clinic needs that Portia does not have yet, in the
order it pays off. Each item is a separate branch and pull request.

## 1. Billing worksheet: done on `feature/billing-worksheet`

`/app/reports/billing` (BCBA/admin). For a date range of up to 93 days it lists
every session note as a billing line, matches it to the learner's service
authorization, works out units (the authorization's unit length, and a partial
unit is billed once half of it is delivered), and flags what would get the
claim denied:

- note not submitted, unsigned, or missing documentation
- no duration, no billing code, or several codes on one note
- no active authorization for that learner, code and date
- authorization already used past its approved units

The clinic downloads the ready lines as CSV for the biller. Nothing is sent
anywhere.

**For the owner to confirm:** that the half-unit rounding matches how MN
Medicaid and your biller count EIDBI units.

## 2. Learner payer and compliance profile: done on `feature/learner-profile`

Learners now carry MA member ID, primary and secondary payer, guardian
contact, preferred language (English, Somali, Spanish, other), CMDE date and
provider, ITP effective or last review date, and consent date
(migration `0023_learner_profile.sql`, additive and nullable).

- The edit page has Guardian, Insurance and EIDBI compliance sections.
- The learner page shows guardian contact, insurance, and each compliance
  item as ok, due within 30 days, overdue, or missing.
- The home page lists every learner with something overdue, missing, or due
  soon (BCBA/admin).
- The billing worksheet adds MA member ID and payer columns and blocks lines
  for learners with no MA ID.
- Payer fields are removed from API responses for RBTs.

**For the owner to confirm:** CMDE every 3 years and ITP progress review every
6 months (`artifacts/api-server/src/lib/learnerCompliance.ts`).

## 3. 1:16 supervision mandate from real hours: done on `feature/supervision-hours`

Each RBT's direct hours on the EIDBI Mandate page now come from their
submitted (and legacy) session notes billed as 97153 or 97154, the same notes
the billing worksheet uses. Draft notes are shown as "not counted" so a
supervisor can chase them. A manual entry for the period still works and
replaces the note total, for services documented outside Portia; the page
shows the note total beside it so mismatches are visible. Expanding a
practitioner lists the sessions behind the hours, linked to each note.

The summary keeps its `directHours` field, so the mobile Supervision tab
works unchanged.

**For the owner to confirm:** that 97153 and 97154 are the right codes to
count toward the 1:16 ratio (`DIRECT_SERVICE_CODES` in
`artifacts/api-server/src/lib/eidbiMandate.ts`), and delete old manual entries
for months that are fully documented in session notes, or they will keep
overriding the note totals.

## 4. Staff hours and payroll export

A per-pay-period export of each staff member's session, supervision and
drive time from notes and appointments, for payroll (Gusto or whoever runs it).

## 5. Family portal

Read-only access for guardians: upcoming appointments, their child's goals and
progress graphs, and a place to sign consents. Clerk already handles sign-in;
it needs a `guardian` role scoped to one learner.

## 6. Repository housekeeping

- `attached_assets/` was left out of the GitHub copy, so the marketing pages
  (`Features.tsx` and others) cannot build from GitHub alone. Either commit the
  images or move them into `artifacts/portia-site/public/`.
- `replit.md` still has the template placeholders for name, product and repo map.
- The promo video artifact (`portia-video`) fails typecheck because its
  tsconfig is missing the DOM library.
- The six API test files that need a real database can't run without
  `DATABASE_URL`. A disposable local Postgres would let them run on every change.
