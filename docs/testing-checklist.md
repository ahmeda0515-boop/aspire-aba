# Testing the build-out on Replit

Branch: `feature/airtable-sync` (contains everything). Test in the Replit
**development** workspace, not the published app.

## 0. Setup (once)

1. In Replit's Shell, get the branch:
   ```
   git fetch origin && git checkout feature/airtable-sync
   ```
2. Add the new learner columns to the **development** database. Without this
   step every learner page fails with "column does not exist":
   ```
   pnpm --filter @workspace/db run push
   ```
   It should list 18 new columns on `clients` and new `guardian_access`,
   `airtable_links` and `staff_roster` tables, and nothing being dropped. If it
   wants to drop or rename anything, stop and don't confirm.
3. Run the app with the Run button and sign in as an organization admin.

You need at least one learner with an authorization, one RBT with a few
session notes this month and last month, and one scheduled team meeting.

## 1. Learner profile

- [ ] Open a learner → **Edit**. You see Guardian, Insurance and EIDBI
      compliance sections.
- [ ] Fill in guardian, MA member ID, payer, language, CMDE date (try about 3
      years ago), ITP date, consent date. Save. The values stick after reload.
- [ ] Learner page shows a card with guardian (phone is tap-to-call),
      insurance, and four EIDBI items. A CMDE from just under 3 years ago shows
      "Due … (N days)" in amber; over 3 years shows "Overdue" in red.
- [ ] Try a future consent date or a bad email: you get an error and nothing
      saves.
- [ ] Clear a field (empty it and save): it shows "Not recorded".
- [ ] **Home page:** "EIDBI due dates and missing records" lists learners with
      anything overdue, missing or due soon. Clicking one opens its edit page.
- [ ] **Sign in as an RBT** assigned to that learner: you see guardian contact,
      but no Insurance block and no EIDBI items. The home card is not shown.

## 2. Billing worksheet (menu: Billing Worksheet)

- [ ] Defaults to last month. Sessions appear with code, minutes and units.
- [ ] A complete, signed, submitted note for a learner with an MA ID and an
      authorization covering that code and date shows **Ready**.
- [ ] Spot-check units: 60 min = 4, 67 min = 4, 68 min = 5 (15-minute units).
- [ ] A draft or unsigned note, a note with two codes, a learner with no MA ID,
      and a date outside the authorization each show as **Blocked** with the
      reason.
- [ ] "Ready lines CSV" opens in Excel/Sheets with MA ID and payer columns.
- [ ] Clicking a learner name opens that session note.
- [ ] Not in the menu for an RBT; going to `/app/reports/billing` sends them home.

## 3. EIDBI 1:16 Mandate (menu: EIDBI Mandate)

- [ ] Each RBT's "Hours Worked" matches the total of their submitted 97153 /
      97154 notes for the month, with "From session notes" under it.
- [ ] Drafts show "X more in draft notes, not counted". Submit one and refresh:
      the hours go up.
- [ ] Expand an RBT: "Direct-service sessions" lists the notes counted, each
      linking to the note.
- [ ] **Override hrs:** add a manual entry for the month. The total switches to
      that number with "Manual entry used · session notes show X". Delete it
      and the note total comes back.
- [ ] Mobile app Supervision tab still loads and shows the same hours.

## 4. Staff hours (menu: Staff Hours, admins only)

- [ ] "Previous half-month" is selected by default; the presets change dates.
- [ ] An RBT's Sessions hours match their submitted notes in the period;
      Payable = Sessions + Meetings.
- [ ] A team meeting with two attendees adds its length to both.
- [ ] A therapy appointment someone attended without writing a note shows
      under "Needs attention" and is **not** in Payable.
- [ ] Expand a person: weekly totals add up to Payable; a week over 40 hours
      is highlighted.
- [ ] Payroll CSV opens cleanly.
- [ ] Not in the menu for a BCBA or RBT; `/app/reports/staff-hours` sends them
      home.

## 5. Family portal

You need a second email account you control (a personal Gmail works) to act
as the parent. Use a test learner, not a real child.

- [ ] As a BCBA, open the test learner. "Family portal access" says no one has
      access. Click **Give access**: the form pre-fills from the guardian on
      the profile. Enter your test email; a confirmation explains what the
      parent will see. Confirm. It shows "Waiting for first sign-in".
- [ ] Try the same email again: you get "already has portal access".
- [ ] In a private window, sign up with the test email and verify it. You land
      on the portal (not the "join a clinic" screen) and go straight to the
      child's page.
- [ ] The page shows upcoming sessions with staff as "First L.", active goals
      with progress charts once there are 2+ sessions of data, recently
      mastered goals, and the approved treatment plan.
- [ ] Nothing from the staff app is visible: no session notes, insurance,
      billing, or menu.
- [ ] Change the number in the address bar to another learner's id: "This page
      isn't available".
- [ ] As the parent, go to `/app/learners`: you get the "join a clinic" screen
      or are sent back to the portal, never learner data.
- [ ] Back as the BCBA: the grant shows "Last viewed … ago". Click **Remove**.
      Refresh the parent's window: the child is gone.
- [ ] Give a second child access for the same email: the parent's portal home
      lists both children.
- [ ] As an RBT, the learner page has no "Family portal access" panel.

## 6. Airtable sync (menu: Airtable Sync, admins only)

Setup: in Airtable create a personal access token (Builder hub → Personal
access tokens) with scope `data.records:read` and access to ACCS OPERATIONS.
In Replit → Secrets add `AIRTABLE_TOKEN`, then restart.

- [ ] The page says Airtable is connected. **Check Airtable** lists 11 clients,
      your authorizations, 15 staff, and the supervision log count.
- [ ] Each client code has a dropdown; suggestions say "(suggested)". Match
      each to the right learner, or choose Create / Don't import.
- [ ] Matching two codes to the same learner disables **Sync now** with a
      warning.
- [ ] Give each authorization a billing code.
- [ ] **Sync now**: the confirmation summarises what changes; the result lists
      counts.
- [ ] Open a matched learner: status, setting, start date, transport/dietary
      badges show "from Airtable"; CMDE/ITP dates match Airtable.
- [ ] Authorizations tab shows the synced authorization with its auth number.
- [ ] Staff credentials table shows CPR / first-aid dates, red if expired.
- [ ] Run **Check Airtable** again: matches and codes are remembered, nothing
      duplicates after a second sync.
- [ ] An RBT or BCBA can't see the menu item; the URL sends them home.

## When something is wrong

Note the page, what you did, what you expected and what you saw (a screenshot
helps). Don't paste real client names or MA IDs into messages; describe them
("learner with no MA ID") instead.

## Before publishing

Publishing applies the new learner columns and the `guardian_access`,
`airtable_links` and `staff_roster` tables to the **production** database. Neither changes existing data, but take a
database backup first.
