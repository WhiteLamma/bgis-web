# Web dashboard ↔ mobile app parity

The mobile app (`../gurukul`, Expo) owns the database and ships features first.
This file is where the web dashboard records how far behind it is. Update it
whenever a feature is ported or a new app change lands.

Reviewed up to the app commit in `.app-sync.json` (now `fe905d3`, re-checked 2026-12-01):
every app change up to there is either ported or listed as a gap below.
To catch up, run `/sync-app` (or follow `.claude/skills/sync-app/SKILL.md`).

## 1. Screens and features

| App screen / feature | Web | Gap |
|---|---|---|
| Login, Pending (waiting for approval) | ✅ | — |
| Register (self sign-up, `RegisterScreen`) | ✅ | Sign-in page → “Request access” dialog: files the request, then `signUp` (as the app) |
| Forgot password → redeem reset code (036) | ✅ | Sign-in page → “Forgot password?” dialog, `redeemResetCode` in `lib/passwords.js` |
| Choose your password (048) | ✅ | — |
| Dashboard | ✅ | — |
| Duties list, Duty marking | ✅ | Upstream web has YDIV, mark all, remarks (040–042) |
| Gate desk + teacher sign-out from register (039, 047) | ✅ | — |
| Notifications inbox (047) | ✅ | — |
| Holidays | ✅ | — |
| School timetable (043) | ✅ | Web "Timings" page |
| Activity | ✅ | — |
| Records / ClassDay (class teacher's day view) | ✅ | Web page `/dashboard/records`, using the shared `classRecords.js` (teachers see only their class) |
| Account: change own password | ✅ | Account → Password panel (`ChangePassword.jsx`, `changeOwnPassword`) |
| Roster → Staff: add with login, temp passwords, reset code (048) | ✅ | — |
| Roster → Staff: deactivate / reactivate, former staff (036) | ✅ | Staff → member → Deactivate (with hand-over when they have duties or a class); Former staff list with Reactivate |
| Roster → Students: add a student (037) | ✅ | Roll numbers now 1–9999 (052) |
| Bulk add students from .xlsx / .csv (052, `BulkAddStudentsScreen`) | ✅ | Web page `/dashboard/students/import`, opened from Students → Bulk add and Account (teachers). Adds drag-and-drop of the file |
| Report opens on screen + “Email a teacher” (`ReportPreview`, app 24cbefa) | ✅ | Web Reports page shows the sheet inline; email opens a `mailto:` without the PDF (a browser cannot attach), as the app does on its web build. No “Send report” share sheet on the web |
| Checkpoints: add / switch off checkpoints, defaults (036, 038) | ✅ | Web page `/dashboard/checkpoints`: by checkpoint and by class, add / edit / switch off / remove |
| Group editor: recurring groups, hand-picked members, several classes (036, 046) | ✅ | `GroupEditorDialog.jsx`, opened from Checkpoints; live count from `resolveGroup` |
| Coordinator trial-window checks | n/a | App `54f7968` changed migration 036 only; nothing for the web |
| Student display names (`displayName`) | ✅ | Dashboard alert cards, Resolve dialog and Records |
| Duty reminders / phone notifications | n/a | Phone only |
| App 3a63da7: offline cache, soft refresh, save-PDF-to-folder, tab bar/Account layout | n/a | Phone only; web has its own caching and batches marks via `lib/attendanceBatch.js` |
| App 3a63da7: notifications ignore empty realtime rows, refetch instead | ✅ | `NotificationsContext.jsx` refetches and rings only genuinely new notices |
| Migrations 049 (YDIV label), 050 (RLS initplan), 051 (duty without marker) | ✅ | Database only; no web change |
| App fe905d3: Roster as its own stack, scroll memory, tab-bar pill fix, Holidays bottom inset, web-build background fix | n/a | Phone navigation and layout only |

## 2. Shared rule and data files

The lists live in `scripts/sync-app.mjs`; `npm run sync:check` reports drift.

- **SHARED — identical to the app, never edited here** (`npm run sync:pull`):
  `domain/alerts, classGroups, duties, houses, roles, studentImport`,
  `lib/classRecords, duties, errors, notifications, reportData, reportHtml, roster, statusBoard, students`,
  `utils/csv, format, xlsx` (xlsx needs `fflate`). Web-only code goes in its own file (e.g. `lib/attendanceBatch.js`).
- **WATCH — same job, web version kept by hand** (the web's cache, browser APIs):
  `lib/access, alerts, audit, avatars, clock, haptics, history, holidays, leave, passwords, report, staff, studentHistory, studentImport, supabase`, and `context/`.
- **Web only:** `domain/nav.js`, `domain/status.js`, `lib/cache.js`, `lib/clipboard.js`, `lib/drafts.js`, `lib/timings.js`, `lib/attendanceBatch.js`.

Fixed on 2026-11-10 by the first `sync:pull`: hand-picked groups now resolve
to the right children (`resolveGroup`, migration 036/046), and the database's
plain-English refusals reach the user (`isExplained` in `errors.js`).

## 3. How to port an app change

Run `/sync-app`. In short: pull both repos → `npm run sync:check` →
`npm run sync:pull` → port WATCH and UI changes by hand → build → update this
map → `npm run sync:mark`.
