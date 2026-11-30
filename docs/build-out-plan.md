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

## 4. Staff hours and payroll export: done on `feature/staff-hours`

`/app/reports/staff-hours`, organization administrators only. For a pay
period of up to 62 days (with this half-month, previous half-month and last
month presets) it adds up each person's time:

- **Payable** = submitted session note time + team meetings and other
  appointments with no learner that they attended. Each hour is counted once.
- **Shown but not paid**: draft notes, client appointments they attended with
  no session note of theirs, and notes missing a duration, so these can be
  fixed before payroll.
- **Reference only**: supervision given and received, which usually overlaps
  a session.
- Weekly totals (Monday to Sunday) with weeks over 40 hours flagged.

Downloads as a payroll CSV. Drive time is not tracked anywhere yet.

**For the owner to confirm:** the payroll workweek (the page assumes Monday to
Sunday) and whether non-client time other than team meetings should be paid.

## 5. Family portal: done on `feature/family-portal`

Read-only portal at `/portal` for parents and guardians.

- **Access model.** Guardians are not clinic members, so every staff route
  still rejects them. A BCBA or admin gives a specific email access to a
  specific learner from the learner page ("Family portal access"), and can
  remove it any time. Table `guardian_access`, migration
  `0024_guardian_access.sql`.
- **Sign-in.** The parent signs up or signs in with that email. The first time,
  the server asks Clerk to confirm the email is verified and matches, then
  binds the grant to that account; it never moves to another account. Grants
  in suspended or archived organizations stop working.
- **What parents see.** Upcoming sessions (next 60 days, staff shown as first
  name and last initial), active goals and goals mastered in the last 6 months
  with a progress chart, and the current approved treatment plan.
- **What they never see.** Session notes, billing, insurance, staff contact
  details, other children, or anything in the staff app. Asking for a child
  they have no access to returns "not found".
- Staff can see whether each grant is still waiting for first sign-in and when
  it was last viewed.

**Not built yet:** e-signing consents, messaging the clinic, email
notifications to parents, the mobile app.

## 6. Repository housekeeping: done on `chore/repo-cleanup`

- The root TypeScript build now includes `lib/integrations-openai-ai-server`,
  so `pnpm run typecheck` passes on a fresh clone (it used to fail in the API
  until that library happened to be built).
- The promo video project gets DOM types and typechecks.
- Codegen fixes up Orval's zod 4 `uuid()` output automatically.
- `replit.md` describes the product, repo layout, roles, and the gotchas above.

**Still needs the owner:** commit `attached_assets/` (three images) from the
Replit workspace so the marketing site builds from GitHub. The six
database-backed test files still need a `DATABASE_URL` to run.

## 7. Airtable sync: done on `feature/airtable-sync`

Admin-only page `/app/settings/airtable` (menu: Airtable Sync). Reads the
ACCS OPERATIONS base and, on "Sync now", brings in:

- **Clients** → learners: status (active / intake / on hold / discharged),
  payer, service start date, setting, transportation and dietary-form flags,
  latest completed CMDE and ITP / progress-review dates. Airtable only has
  client codes, so each code is matched to a Portia learner once (with a
  name-based suggestion), created as a new learner, or skipped. Matches are
  remembered.
- **Staff** → staff roster with role, status, hire date, background study,
  CPR / first-aid expiry and training hours, shown on the sync page. Matched to
  Portia accounts by email; people without an account get an Invite button.
  Assigned staff and primary QSP on a client become BT assignments for RBTs who
  have accounts (added, never removed).
- **Authorizations** → service authorizations (auth number, dates, units).
  Airtable has no billing code, so it is chosen once per authorization.
- **Supervision log** → EIDBI supervision entries, once both people have
  Portia accounts.

Airtable stays the source: the sync never writes to Airtable and never deletes
anything in Portia. Records are linked (`airtable_links`, migration
`0025_airtable_sync.sql`) so repeated syncs update instead of duplicating.

**Not synced:** the Schedule table (empty; Portia's scheduler is used
instead), Referrals, Recruiting, Time Entries, Family & Transport Requests, and
Documents / file attachments.

**Setup:** an Airtable personal access token with `data.records:read` on the
base, saved in Replit Secrets as `AIRTABLE_TOKEN`.

**Watch out:** once synced, keep logging supervision in Airtable only; entries
typed into Portia directly would be counted twice.
