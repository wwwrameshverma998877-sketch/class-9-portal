# Northstar Coin System Security Review

**Scope:** Frontend coin rewards (`apps/portal/public/scripts/55-coins.js` and `60-quizzes.js`) and the Supabase coin migration (`supabase/migrations/20261224000000_add_northstar_coins.sql`).

## Findings

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|
| 1 | 🟡 MEDIUM | `supabase/migrations/20261224000000_add_northstar_coins.sql` | 37–39, 183–189, 226–231 | Client roles can insert coin transactions, and quiz completion/mastery validation checks only that the quiz exists; `note_open` checks only that the note exists. A valid student session can directly claim these rewards without a persisted quiz attempt/score or server-verifiable note access. | 9/10 |
| 2 | 🟡 MEDIUM | `apps/portal/public/scripts/55-coins.js`; `supabase/migrations/20261224000000_add_northstar_coins.sql` | `55-coins.js`: 64–68; migration: 122–125, 166–175, 234–256 | Daily caps are enforced in the database, but the activity date is validated using caller-controlled `x-northstar-timezone`. A student can change the timezone header to alter the date bucket and weaken daily-cap/check-in protections. | 9/10 |

## Access, Replay, and Limits

- `anon` and `authenticated` do **not** receive direct `UPDATE` access to `coin_wallets`; the migration revokes table privileges and grants `SELECT` only for that table.
- `anon` and `authenticated` **do** receive direct `INSERT` access to `coin_transactions` (migration lines 37–39), subject to row-level security and the `apply_northstar_coin_transaction()` trigger.
- The unique constraint `coin_transactions_claim_unique` on `(division, roll_number, reason, ref_id)` prevents duplicate claims for the same student, reward reason, and reference. The per-student advisory transaction lock makes daily-cap checks serialize, preventing concurrent requests from racing past those caps.
- Division/roll headers alone cannot impersonate another student: policies and the trigger also require the device token to match the student's current or secondary session token. That token is a bearer value. The timezone header is the unchecked client-controlled input identified above.
- Server-side daily caps cover one daily check-in, three answers, two questions, and five note opens per activity date (`apply_northstar_coin_transaction()`, lines 234–256). Quiz and poll rewards have no daily cap, but same-reason/same-reference rewards are deduplicated by the unique constraint.

## Recommended Fixes

1. **Validate reward-eligible activity server-side.** Revoke direct transaction inserts and route rewards through narrow claim RPCs:

   ```sql
   REVOKE INSERT ON public.coin_transactions FROM anon, authenticated;
   ```

   Quiz claim RPCs should verify a persisted attempt and calculate the score server-side; they must not trust a client-supplied score, amount, or reward reason. Remove or redesign `note_open` rewards unless note access can be recorded through a server-controlled flow. Preserve idempotency in the server-side claim functions.

2. **Use a trusted timezone for daily limits.** Stop deriving the activity date from `x-northstar-timezone`. Use a fixed server-side policy timezone (for example, `Asia/Kolkata`) or read a timezone from a protected profile/credential row. Derive and validate the activity date from that trusted value in Postgres.
