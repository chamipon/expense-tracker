# Deploy Hearth

One Vercel project serves both the UI and API. Both approved Google accounts can view and edit the entire database. Dedicate a database to this household. There is no public signup granting ledger access.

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
4. Keep the allowlist empty until import is complete. Then redeploy with the approved IDs and check both accounts. Removing an ID and redeploying revokes its access. Restrict old deployment URLs and remove obsolete deployments that retain old credentials. Use **Household → Account and sign-out** to leave a device.

## 3. Move the ledger once

Stop editing the file ledger during the final transfer. Back up `server/household.local.json` outside the repository. From the repository root run

```sh
pnpm migrate
pnpm migrate --apply
```

The first command validates locally. The second reads the connection and database from `frontend/.env.local` (existing shell variables take precedence). It uses a MongoDB transaction and refuses to merge into nonempty application collections. It preserves IDs, expense versions, repayments, categories, schedules, soft deletions and alerts. Check the counts and balances before switching both users to the hosted URL. The old file stays intact and does not sync. Arrange regular private database backups separately.

## 4. CI and release

The GitHub Actions workflow installs with the frozen lockfile, runs lint, ledger and API tests, builds both packages, then tests the production access gates. Set GitHub Actions repository secrets **VERCEL_ORG_ID**, **VERCEL_PROJECT_ID** and **VERCEL_TOKEN** for the release step. Use the linked project's IDs and a scoped deployment token. The workflow deploys the checked-out main commit only after verification. Automatic Vercel Git deployments for main are disabled in `frontend/vercel.json` to avoid duplicate releases. Other branches can use Vercel previews. Keep production data and secrets out of previews. Configure GitHub branch rules to require verification before merging where available.

The daily job uses the [Vercel cron bearer token](https://vercel.com/docs/cron-jobs/manage-cron-jobs) and the household calendar. The dashboard also catches up missed payments. Browser notifications still require an open session.

## 5. Install on a phone

Visit the production HTTPS address. On iPhone use Safari's Share menu and Add to Home Screen. On Android use the browser's Install app or Add to Home screen option. The service worker returns a reconnect page when offline and never stores financial records for offline access.
