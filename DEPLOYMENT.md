# Deploy Hearth

One Vercel project serves both the UI and API. Both approved Google accounts can view and edit the shared Google household. Dedicate a database to this household. There is no public signup granting ledger access.

## 1. Private configuration

Copy `frontend/.env.example` to `frontend/.env.local` if the latter is absent. The local file is ignored by Git. Keep secrets out of chat, screenshots, Git, public environment variables and preview deployments.

- **MONGODB_URI** should use the new Atlas database user. Grant read/write access only to the dedicated database. Permit the migration host and the deployment's outbound network in Atlas. Confirm connectivity before switching. Vercel's default outbound addresses can change. Review [Vercel networking](https://vercel.com/docs/connectivity) before broadening any network access.
- **HEARTH_DB** selects the database independently of the URI. Use `hearth` or another name starting with hearth. Use a separate database for testing.
- **HEARTH_TIME_ZONE** defaults here to `America/Toronto` for Eastern time. Change it if the household uses another calendar.
- **AUTH_SECRET** and **CRON_SECRET** need independent random values. Run `node -e "console.log(require('node:crypto').randomBytes(40).toString('hex'))"` separately for each. Keep local and production secrets separate.
- **AUTH_URL** is the canonical origin without a path or trailing slash. Use `http://localhost:3000` with `pnpm dev`, and the stable HTTPS domain in production.

## 2. Create the project and sign-in client

1. Import the personal GitHub repository into a new Vercel Hobby project. Choose Next.js, **Root Directory** `frontend`, Node 22, and include source files outside the root directory. Use the workspace lockfile, install from the repository root with `cd .. && pnpm install --frozen-lockfile` and run `pnpm build` in frontend. No second Express deployment is required. An unconfigured build displays a locked page.
2. In [Google Auth Platform](https://console.cloud.google.com/auth/clients), configure branding and audience, and create a Web application client. For a testing audience add the two Google accounts as test users. Register the exact redirect URIs `https://YOUR-DOMAIN/api/auth/callback/google` and `http://localhost:3000/api/auth/callback/google`. Use only basic OpenID profile and email access. Set **AUTH_GOOGLE_ID** and **AUTH_GOOGLE_SECRET**.
3. Set the environment variables in Vercel's **Production** environment. Initially leave **HEARTH_GOOGLE_IDS** blank. Redeploy after changing variables. Each person signs in at `/signin` to see their own permanent Google subject ID. Verify each ID with the intended person directly. Store one or two comma-separated IDs in **HEARTH_GOOGLE_IDS**. Blank or malformed lists deny access. [Google describes why subjects are stable](https://developers.google.com/identity/openid-connect/openid-connect).
4. Redeploy with the approved IDs. Removing an ID and redeploying revokes access but keeps its ledger history. Restrict old deployment URLs that retain old credentials. Open the profile photo menu to sign out on a shared device.

## 3. Household membership

The first approved visit creates Our home with one member. The second approved member joins on their first visit and defaults change to 50/50. Adjust percentages under Household. Profile names and pictures synchronize from Google sessions. A stable Google subject identifies each member even if their name changes. A third person cannot replace an existing member automatically.

Sessions renew for 30 days when you open the dashboard or return to the tab. Google controls any account selection or consent requests. Install the app from the canonical HTTPS domain so the browser uses the right session.

The local file mode still supports manual member entry. Local ledgers and legacy imports are separate from the Google household. The migration script does not link those records to Google accounts.

## 4. CI and release

The GitHub Actions workflow installs with the frozen lockfile, runs lint, ledger and API tests, builds both packages, then tests the production access gates. Set GitHub Actions repository secrets **VERCEL_ORG_ID**, **VERCEL_PROJECT_ID** and **VERCEL_TOKEN** for the release step. Use the linked project's IDs and a scoped deployment token. The workflow deploys the checked-out main commit only after verification. Automatic Vercel Git deployments for main are disabled in `frontend/vercel.json` to avoid duplicate releases. Other branches can use Vercel previews. Keep production data and secrets out of previews. Configure GitHub branch rules to require verification before merging where available.

The daily job uses the [Vercel cron bearer token](https://vercel.com/docs/cron-jobs/manage-cron-jobs) and the household calendar. The dashboard also catches up missed payments. Browser notifications still require an open session.

## 5. Install on a phone

Visit the production HTTPS address. On iPhone use Safari's Share menu and Add to Home Screen. On Android use the browser's Install app or Add to Home screen option. The service worker returns a reconnect page when offline and never stores financial records for offline access.

## 6. CSV statements

In hosted mode, use the selector under Hearth to switch between Shared expenses and Finances. The selection is stored per member on this device. The same statement records power both workspaces. Existing imports need no copy or re-import. Accounts without visibility settings are private, and the account type initially displays as Chequing. Adjust it under Finances → Accounts.

Finances counts the full CAD transaction once, including purchases excluded from household splitting. Positive stored cents represent money going out. Classify incoming credits as income, refunds or transfers. Refunds reduce spending. Unclassified credits and transfers do not affect net income. Confirm opposite amounts across your accounts within seven days to pair transfers. Unpairing retains both transfer classifications. Financial allocations and merchant rules are independent of household shares and split rules.

Only account owners can edit their records. Shared totals exposes the account name, type and monthly summary. Shared additionally exposes merchant, date, amount, classification and allocations, including history. The review queue, rules and CSV mapping stay with the owner. All visibility changes apply to future reads. Closing access cannot recall information already seen.

MongoDB stores one document per financial account, transaction and merchant rule in `financial_accounts`, `financial_transactions` and `merchant_rules`. A small `finance_state` document per owner tracks revisions and import ordering. Shared expenses remain in `expenses`. Monthly reads return the selected month's transactions and navigation metadata. Deleting a financial account also removes its manual transactions. Keep source statements separately.

Sign in and open **Expenses → Import CSV & inbox → Import CSV**. Use a separate nickname for each CAD account. The signed-in member owns that account and pays its purchases. Choose the same account for later files to reuse the column mapping and detect overlaps. The unauthenticated local ledger has no private inbox.

Use a UTF-8 file up to 4 MB with at most 3,000 transactions. Choose comma, semicolon or tab, set the header option and date order, then map the description and amounts. Dates need a four-digit year. Confirm that charges appear as purchases and deposits as credits before importing. Invalid rows require explicit confirmation to skip.

The browser parses the file. Hearth sends mapped rows for duplicate preview and again on approval. Never include card or account numbers in nicknames or expense titles. Only the approved shared portion enters the ledger. Removing an account clears its mapping and transaction history, including duplicate detection and refund undo information. It leaves household expenses and personal merchant rules intact.

Overlaps use date, normalized description, amount and occurrence count per account. If two purchases are indistinguishable across separate files, import a statement containing both. Match suggestions consider the payer, amount, merchant, posting dates within five days and recurring entries. Review scheduled items before creating another expense. Link existing purchases without duplicating them. Unlinking leaves the expense intact. Refunds adjust the original purchase and can be undone from Reconciled if the purchase has not been edited since.

Personal merchant rules can suggest a category and percentage, request review, check for recurring charges or exclude future rows. Restore excluded items from Excluded. Bulk review supports up to 30 selected suggestions at once.

### Moving legacy statement inboxes

Run from the project root using Node 22 with the intended Atlas configuration in `frontend/.env.local`. Run preparation even for a new database to create the unique and lookup indexes.

```sh
node --experimental-strip-types --env-file=frontend/.env.local scripts/migrate-finances.cjs --check
node --experimental-strip-types --env-file=frontend/.env.local scripts/migrate-finances.cjs --prepare
```

Preparation creates the collections and indexes, copies each owner's data in a transaction, checks every field and aborts the copy. Once the old deployment has stopped accepting writes, run the following commands. The new API blocks writes for unmigrated legacy owners until the migration commits.

```sh
node --experimental-strip-types --env-file=frontend/.env.local scripts/migrate-finances.cjs --apply
node --experimental-strip-types --env-file=frontend/.env.local scripts/migrate-finances.cjs --verify
```

The original `statement_inboxes` documents remain as a point-in-time backup. Rerunning checks the source revision and never overwrites later edits. Full equality is verified at migration and while the destination is still at that revision. A changed legacy revision requires manual reconciliation. After new transactions are recorded, restore from a consistent backup of all collections if needed. Deploying the old version alone would hide those later changes.
