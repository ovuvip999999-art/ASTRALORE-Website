# NADI durable gateway and pull-based worker agent

## Included

This Worker is a benchmark-only gateway. It accepts a controller-signed synthetic challenge, stores it in a per-worker SQLite-backed Durable Object, lets an authenticated worker poll for that challenge, verifies the worker's signed result, and returns the result to the waiting benchmark controller.

No arbitrary worker URL is accepted or fetched. Workers make outbound HTTPS requests to the gateway, so the design avoids server-side requests to volunteer-supplied addresses and removes the SSRF surface from this path.

The per-worker HMAC secret is encrypted at rest in the Durable Object using AES-GCM with a server-side master key. The admin token and master key are Cloudflare Worker secrets, never repository variables. The secret is not returned by provisioning or status responses. Worker revocation disables further polls/results.

## Preview deployment prerequisites

Set these two secrets on the dedicated preview Worker before provisioning any worker:

- `NADI_ADMIN_TOKEN`: at least 32 random characters; administrator-only bearer token.
- `NADI_MASTER_KEY`: at least 32 random characters; used to derive the AES-GCM key that encrypts per-worker HMAC secrets.

Do not reuse Supabase keys, user passwords, GitHub tokens, or Cloudflare API tokens for either value. Do not put secret values in Git, Wrangler vars, CI logs, chat, or the browser. Configure them with the Cloudflare dashboard's Worker Settings > Variables and Secrets interface or the documented Wrangler secret workflow.

The Wrangler config is intentionally separate: `backend/wrangler.nadi-gateway.toml`. It defines a new SQLite-backed Durable Object namespace. It is not deployed by CI and does not change the existing ASTRA API or consent-preview Worker.

## Provision a worker credential

The administrator generates a unique random HMAC secret locally and securely gives the same value to the worker operator. Then call:

`POST /v1/admin/workers`

JSON body:

```json
{
  "workerId": "worker-unique-id",
  "secret": "<unique-random-secret>",
  "models": [
    {
      "id": "Qwen/Qwen2.5-7B-Instruct",
      "revision": "sha256:<verified-model-revision-digest>"
    }
  ]
}
```

Use `Authorization: Bearer <NADI_ADMIN_TOKEN>`. The gateway encrypts the secret before storage and never returns it. Provisioning is one-time per worker ID; revoke and reprovision with a new ID for key rotation. Do not provision an unverified worker.

The model revision must match the worker's approved control-plane model declaration and the trusted tokenizer registry. A placeholder digest is not valid for real use.

## Worker runtime contract

Use `createNadiWorkerAgent` from `worker-agent.mjs` inside a server-side worker runtime. Supply:

- The public HTTPS gateway origin.
- The exact worker ID, HMAC secret, model ID and model revision.
- A `runModel(prompt)` adapter that runs the locally installed, pinned model.
- A durable local `consumeControllerNonce(nonce, expiresAt)` adapter that atomically rejects duplicate challenge nonces.

The agent sends only the synthetic challenge prompt to the model. It does not access ASTRA identity, user memory, connected apps, tools, conversation history, or credentials. It never accepts a prompt from a user or an inference queue in this milestone.

## Benchmark flow

1. Controller signs a challenge with the worker-specific HMAC secret and POSTs to `/v1/benchmark`.
2. Gateway verifies the HMAC, trusted timestamp, nonce, worker ID, model ID and exact revision.
3. Worker polls `/v1/worker/poll` with a signed one-time poll envelope.
4. Worker verifies the controller-signed challenge, runs the configured local model and signs the result.
5. Gateway verifies the worker result, nonce and exact challenge bindings.
6. Gateway returns the signed result to the controller. The controller still validates the arithmetic challenge and counts tokens with its trusted exact-revision tokenizer before it can record a benchmark.

## Important limitations

- This is a benchmark-only transport. It is not the production inference transport and does not implement arbitrary inference jobs.
- A benchmark requires a real operator-approved worker runtime with the exact model revision already installed and loaded. No worker is enrolled or run by this PR.
- HMAC proves possession of the worker secret, not hardware identity, model honesty, or physical execution. A malicious operator can still fabricate outputs.
- The gateway's Durable Object stores encrypted credentials, replay nonces and short-lived benchmark challenges only. It does not store user prompts, memory, or chat history.
- The first supported model identifier is provisioned explicitly; this PR does not register a tokenizer artifact or assert a model digest. The registry must be populated only after the model and tokenizer files are pinned and verified.
- Dispatch remains disabled. No Nova chat route, Stars accounting, consent receipt, production database, production Worker, or production secret is changed.

## Operational cleanup

Revocation endpoint: `POST /v1/admin/workers/{workerId}/revoke`. Revocation marks the encrypted credential unusable and deletes pending challenges. Durable Object alarms remove expired nonces and challenges.
