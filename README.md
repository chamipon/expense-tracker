# Hearth

Shared CAD household expenses. Production runs one Next.js app with Route Handlers, Auth.js, Mongoose and a daily Vercel cron. Express remains available for local file mode. Use Node 22.14+ and pnpm 11. Install dependencies with `pnpm install`.

## Start locally

Run `pnpm dev:local` from the repository root and visit [Hearth](http://127.0.0.1:3000). The API listens on 127.0.0.1:3001. The first person sets up the household and default shares. The local server saves to `server/household.local.json` unless you set LEDGER_FILE to an absolute path. Back this file up and run only one API process per file. Restart after server code changes.

For hosted mode, follow [Deployment](DEPLOYMENT.md), set the private configuration in `frontend/.env.local` and run `pnpm dev`. The two modes use independent data stores. Switching does not migrate data. MongoDB startup stops on connection failure. Existing households without saved membership infer participants from expense history. If there is just one empty household, existing users are offered as members. Review these under Household. Renaming a member updates the shared user record.

File mode has no sign-in and must stay on loopback. Use the authenticated hosted mode to share the ledger across devices. Open pages refresh when refocused and every 30 seconds while visible outside forms.

## Daily use

- Enter a name or choose a previous purchase. Matching is case insensitive and prioritizes frequent names. Suggestions reuse the most recent matching expense by expense date, including its payer, category and percentages. Duplicating also copies the amount and notes.
- Change the split per expense or under Household. Two-person splits automatically fill the other share. Rounded equal defaults divide cents evenly. Other splits assign leftover cents by largest fractional remainder. Set a share to zero to exclude a member. History keeps its original shares.
- Open a row to edit or delete it. Legacy multi-payer rows are read-only. The interface shows CAD expenses only.
- Overview shows monthly spending and all-time balances. Balances simplifies net debts across members. Record partial or full payments after money changes hands. You can undo a repayment from its history.

## Checks

Run `pnpm test` for ledger calculations, `pnpm --filter server test` for the temporary file API, `pnpm --filter frontend lint` and `pnpm build`. After building, run `node scripts/verify-hosted.cjs` to check the production access boundary and install manifest.

## Recurring payments

Use **Add expense** and set **Repeat**, or open **Recurring** and choose **New schedule**. Choose the first due date (today or later), the frequency, and an optional inclusive end date. Each due date creates a CAD expense using the saved amount, payer, category, notes and split. These are ledger entries only. Hearth does not transfer funds.

File mode checks dates every minute. Hosted mode runs daily at 06:15 UTC and catches up on household refresh using HEARTH_TIME_ZONE. If it was offline, it records missed expenses using their original due dates. A payment due on the 31st falls on the last day of shorter months and returns to the 31st when possible. Run one scheduler process per ledger.

Edit a schedule to change future payments. Pausing skips dates before the day you resume. Stopping removes the schedule and keeps past expenses. Editing or deleting an individual posted expense leaves the schedule unchanged.

## Household balance alerts

Open the bell in the header, enable alerts and save a CAD amount. The initial suggested value is $100. Alerts are off until enabled. The setting is shared across the household. Saving checks current balances, and subsequent changes include repayments, edits, deletions and recurring expenses.

Each member's total outstanding CAD debt is checked separately. A balance exactly equal to the threshold does not trigger an alert. Once above the threshold, the balance must return to or below it before another crossing can trigger an alert.

Everyone viewing the same household gets the banner and shared inbox. Each browser tracks its own unread count. Open the bell to read recent alerts or opt into browser notifications on that device. Browser notifications require permission and browser support. Leave Hearth open. Other sessions normally update within 30 seconds outside forms, though background tabs may refresh more slowly. Alerts are still available in Hearth on the next visit.
