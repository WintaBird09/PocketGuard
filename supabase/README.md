# supabase

Supabase migrations, seed data, and server-side logic live here.

## Account deletion deployment

Apply `migrations/20261209010000_delete_account.sql` before releasing the account deletion UI.
The authenticated RPC deletes the caller's private households and auth user in one transaction;
it refuses households with other members. Run `scripts/verify_account_deletion.sql` against a
disposable project after applying all migrations. The script rolls its test data back.

The app must be online to delete the server account. It clears this device's account database,
photo and scheduled notifications after server confirmation, and retains a recovery marker until
cleanup finishes. If the server outcome is uncertain and the original session can no longer be
verified, manual support is required; do not assume deletion succeeded. Other devices' offline
copies, user-exported files and independently managed backups are not erased by this operation.
The Android MoMo pending queue, alert history and capture preferences are device-wide and cannot
be attributed to an individual account, so deletion leaves them intact.

## Voice parsing deployment

The `parse-expense` Edge Function requires the voice quota migration and two server-side
secrets. Review and apply `migrations/20261025010004_voice_parse_usage.sql` before deploying the
function. Verify quota isolation with `scripts/verify_voice_parse_usage.sql` in the Supabase SQL
editor; the script rolls back its test data.

Set the Anthropic credentials only as Supabase function secrets (never as `EXPO_PUBLIC_*` values):

```sh
supabase secrets set ANTHROPIC_API_KEY=<Anthropic API key> ANTHROPIC_MODEL=<model name>
supabase functions deploy parse-expense
```

The function reads `SUPABASE_URL` and `SUPABASE_ANON_KEY` from the Edge Function environment. It
validates the user's bearer token, consumes the per-user UTC daily quota through the authenticated
RPC, and calls Anthropic with a 10-second timeout.

After deployment, configure the app's existing `EXPO_PUBLIC_SUPABASE_URL` and
`EXPO_PUBLIC_SUPABASE_ANON_KEY` values and sign in. The opt-in 25-phrase live accuracy check can be
run from the app directory with:

```sh
VOICE_PARSE_URL=https://<project-ref>.supabase.co/functions/v1/parse-expense \
EXPO_PUBLIC_SUPABASE_ANON_KEY=<public-anon-key> \
VOICE_TEST_JWT=<short-lived-user-access-token> \
npx vitest run src/voice/parseHandler.live.test.ts
```

The live check requires a deployment and an authenticated test session; it is intentionally skipped
when those variables are absent.

## Insights guidance deployment

Cloud guidance uses a separate per-user quota of 20 requests per UTC day. Apply
`migrations/20261104030000_insights_advice_usage.sql` before deploying the function. The app sends
the user's question and summarized financial figures; raw transactions, transaction notes, and
account identifiers are not sent. Offline or when this endpoint is unavailable, the app uses its
on-device guidance instead.

Set the Anthropic credentials as server-side function secrets and deploy:

```sh
supabase secrets set ANTHROPIC_API_KEY=<Anthropic API key> ANTHROPIC_MODEL=<model name>
supabase functions deploy insights-advice
```

The function validates the signed-in user, consumes the dedicated quota through the authenticated
RPC, validates summarized request and model-response schemas, and calls Anthropic with a 10-second
timeout. Never place the Anthropic API key in app configuration or an `EXPO_PUBLIC_*` variable.
