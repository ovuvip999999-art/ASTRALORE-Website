# ASTRA — Nova-only AI backend

ASTRA uses the Nova OpenAI-compatible inference adapter as its sole language-model route. Cloudflare Workers AI is not a runtime provider and must not be restored as a fallback.

## Nova preview configuration

Configure these values only in the preview Worker environment:

- `ASTRA_NOVA_API_URL`: HTTPS OpenAI-compatible chat-completions endpoint.
- `ASTRA_NOVA_API_KEY`: server-side Worker secret; never commit or expose it.
- `ASTRA_NOVA_MODEL`: exact model identifier accepted by the endpoint.
- Optional task profiles: `ASTRA_NOVA_MODEL_FAST`, `ASTRA_NOVA_MODEL_REASONING`, `ASTRA_NOVA_MODEL_CODE`, and `ASTRA_NOVA_MODEL_RESEARCH`.

Do not configure an endpoint until its zero-cost terms, model licence, privacy, limits, and availability have been verified. No paid API, subscription, credit, billing fallback, or production secret is permitted. If Nova is not configured, ASTRA must fail closed with a clear unavailable status; it must never silently route to another provider.

A passing mock test proves adapter behavior only. It does not prove a real model host, model quality, sustained throughput, or public capacity. The 10,000 online-session and 1,000 simultaneous-generation goals remain unmeasured targets.

## Original PDF storage setup

Before testing the visual PDF editor, apply the SQL migrations in the Supabase SQL Editor in this order:
1. `backend/migrations/0004_astra_original_pdf_storage.sql`
2. `backend/migrations/0005_astra_pdf_editor_state.sql`

These create a private Storage bucket for original PDFs (10 MB limit, PDF only), owner-scoped Storage policies, and a JSON column for editor annotations. Do not make this bucket public. The browser uploads originals using the signed-in user's Supabase session; the Worker stores only the private object path and extracted text.

Existing documents uploaded before this setup remain text-only. Upload those PDFs again after the migrations to retain their original binary.

## Deploy
1. Have a parent/guardian review and oversee creation or use of the Cloudflare account and its settings.
2. Install Node.js on the computer if it is not already installed.
3. Open a terminal in this `backend` folder.
4. Run `npx wrangler login` and complete Cloudflare authorization with the account owner.
5. For an explicitly approved preview release, deploy only the isolated `astralore-astra-api-preview` Worker with `npx wrangler deploy --env preview`. Do not deploy production as part of feature work.
6. The website (Cloudflare Pages) and the AI Worker are separate deployments. A successful Pages preview does NOT automatically deploy the Worker. The preview website's `astra-config.js` must point to the preview Worker URL; production must point to the production Worker URL.
7. Keep the production Worker untouched while testing the feature branch. After the preview Worker has been deployed, test PDF upload, visual page rendering, text/cover annotations, cloud save, reload/restore, PDF export, and follow-up questions before merging the pull request.

Nova's API key is a server-side preview secret. Never place it in source control, browser code, or logs. Keep the project at zero spend; do not add billing or paid fallbacks.

## Security and limitations
- The Worker accepts requests only from the ASTRALORE GitHub Pages origin and common local development origins.
- Request size and message lengths are capped; response length is limited.
- No third-party API key is stored in the repository or browser.
- This is a starter backend, not a complete abuse-prevention system. Public launch should include rate limiting and monitoring.
- The model answers from its model knowledge and conversation context. The preview research pipeline now automatically searches factual and educational questions when the user's network.read permission is available; Google Search Grounding requires the separate server-side GOOGLE_GEMINI_API_KEY secret, with Tavily keyless search as a fallback.
- Do not send personal or sensitive information to ASTRA.

Official setup guide: https://developers.cloudflare.com/workers-ai/get-started/workers-wrangler/
