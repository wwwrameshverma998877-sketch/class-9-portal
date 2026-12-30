# Northstar Class 9 Study Portal

Northstar is a static, mobile-first student portal for class notes, questions and answers, polls, quizzes, notices, profiles, and owner/admin tools. The repository uses npm workspaces: the deployable website lives in `apps/portal`, and the Android/Capacitor project remains at the repository root.

## Requirements

- Node.js 22.12 or newer
- npm 10 or newer

## Local development

From the repository root:

```sh
npm install
npm run dev
```

Vite prints a local URL (normally `http://localhost:5173`). Build and preview the production static site with:

```sh
npm run build
npm run preview
```

The production files are written to `apps/portal/dist`. Tailwind CSS is compiled at build time through the Vite plugin; the deployed site does not load Tailwind from a CDN.

## Deployment

The Vercel project should use the repository root as its Root Directory. `vercel.json` runs `npm run build` and publishes `apps/portal/dist`; `index.html`, `privacy.html`, `terms.html`, the manifest, service worker, and static assets are emitted as ordinary static files. No server runtime or API rewrite is required.

## Android / Capacitor

The existing Capacitor configuration keeps the portal's hosted URL (`https://class-9-portal.vercel.app`) for native app launches and points its local web bundle at the workspace build output. Build the web app and synchronize it into Android with:

```sh
npm run android:sync
```

The Android project is generated/ignored in this repository. Open `android/` in Android Studio to build an APK after syncing.

## Supabase setup

Run `supabase/migrations/20261122000000_add_credentials_division.sql` in the Supabase SQL Editor before using division-aware login and account creation. Set existing accounts' `division` to `Karma` or `Shraddha`; the app does not infer a division from a roll number.

Then run `supabase/migrations/20261122000001_allow_two_device_sessions.sql` to enable up to two concurrent device sessions per Division + Roll Number account. The login flow uses the `claim_credentials_session` and `release_credentials_session` RPC functions created by this migration.

Apply the remaining Supabase migrations in filename order to install verified answers, the multi-notice schema/behavior, and the Northstar Coin wallets and transaction ledger. Coins use the existing Division + Roll Number identity and the device-session token registered during login; the access code is not sent to coin endpoints or stored in coin records. Row-level policies restrict reads and inserts to the matching active student session, while database triggers enforce fixed reward values, daily limits, idempotency, and wallet updates. No service-role key or coin RPC is used.

After the coin migration, run `supabase/migrations/20261224000001_add_study_vault.sql`. It creates the selectable `vault_items` metadata catalog and per-student `vault_unlocks` records; the portal has no uploader and does not insert vault rows. `unlock_vault_item(p_item_id)` validates the active student session, checks and debits the coin wallet, and returns JSONB with `status`, `item_id`, `balance`, `required_coins`, and `coins_spent`. `status` is `unlocked`, `already_unlocked`, or `insufficient_coins`; insufficient funds are returned as a normal result (not a SQL error), so callers should inspect `data.status`. Invalid sessions and unknown item IDs return RPC errors.

## Workspace map

```text
apps/portal/
  index.html                Portal shell
  privacy.html, terms.html  Static legal pages
  src/main.js               Bundled entry point and Supabase client setup
  src/styles.css            Tailwind entry point and refreshed design tokens
  src/styles/legacy.css     Existing component selectors retained during migration
  public/scripts/           Ordered domain-focused feature modules
  public/sw.js              Static app-shell/offline cache
  public/                   Manifest and static assets
```

The ES-module entry point bundles Supabase and the stylesheet, then loads the domain-focused browser modules in a fixed order. They retain the existing session and business logic while keeping the legacy shared scope explicit during this migration.
