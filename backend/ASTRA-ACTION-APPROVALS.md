# ASTRA Action Approvals

## What this adds

ASTRA now has a server-enforced approval path for future side-effecting built-in tools. A side-effecting tool must not be called directly from a model-generated plan. The user must first receive a short, trusted summary of the exact normalized action, then explicitly confirm it.

## Approval lifecycle

1. A trusted server-side tool definition marks itself `sideEffect: true` and provides `approvalSummary(input)`. It remains disabled by default and declares only its minimum permissions.
2. The authenticated Worker validates the requested tool input, normalizes it through the tool's validator, creates a five-minute approval draft, and stores the exact normalized input plus a SHA-256 action fingerprint.
3. The Plugins dialog lists only the signed-in user's unexpired pending approvals. The browser receives the tool name, trusted summary, and expiry—not the private action payload or fingerprint.
4. The user chooses **REVIEW & CONFIRM**, sees a second confirmation prompt containing the exact summary, and explicitly confirms.
5. The Worker claims the row using one conditional PostgREST update from `pending` to `consumed`. Only the request that receives the updated row can continue.
6. The Worker verifies owner, tool ID, expiry, consumed state, and action fingerprint, reloads current plugin permissions, and calls the registry with the exact one-time approval object.
7. The registry validates and normalizes the input again. It independently recomputes the action fingerprint and refuses generic booleans such as `approved: true`.

Cancel transitions a pending row to `cancelled`. Action fields are immutable after insertion. Approval lifetime is capped at five minutes.

## Worker endpoints

- `GET /approvals` — list up to ten unexpired pending approvals for the authenticated user.
- `POST /approvals` — request approval for a registered, enabled side-effect tool using `{ "toolId": "...", "input": { ... } }`. This creates a pending request only; it does not execute the tool.
- `POST /approvals/:id/confirm` — atomically consume the request, verify it, and execute the exact action once.
- `POST /approvals/:id/cancel` — cancel a pending request.

Every endpoint requires a valid Supabase user session. Database ownership is enforced again with RLS.

## Supabase setup

Apply `backend/migrations/20261203_astra_action_approvals.sql` to the ASTRALORE Supabase project before enabling a side-effecting tool. The migration:

- Creates `public.astra_action_approvals` with a short expiry, JSON input size bound, SHA-256 fingerprint, and explicit status constraints.
- Enables RLS and restricts rows to `auth.uid() = user_id`.
- Grants only the authenticated table operations required by the Worker and revokes anonymous access.
- Uses a trigger to make action details immutable and allow only a one-way pending → consumed/cancelled transition.

The current project uses the public schema through the Supabase Data API. The migration includes explicit table grants. If the project's Data API is disabled or the public schema is not exposed in API settings, enable the intended API exposure before testing the Worker routes.

**The migration has not been applied by this repository change.** No hosted schema was modified.

## Current limitations

- No side-effecting tool is registered in ASTRA yet. Existing Gmail and Calendar integrations are read-only. The approval panel therefore normally shows no pending requests.
- This PR establishes the mandatory guardrail before a reviewed write-capable provider tool is added. It does not claim that sending mail, creating calendar events, or other external writes are live.
- A future tool must be added to trusted server code with a strict validator, a safe summary, minimal permission declarations, idempotency protection where the provider supports it, and disabled-by-default settings.
- Model plans continue to reject side-effecting tools. They cannot create or approve their own actions.
- No service-role key, paid service, production deployment, or hosted database migration is used by this change.
