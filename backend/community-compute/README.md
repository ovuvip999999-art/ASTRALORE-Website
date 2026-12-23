# ASTRA Community Compute Capacity Proof

This is an offline/preview engineering toolset. It does not register public workers, dispatch user prompts, change the model router, alter queue limits, or activate a provider.

## Fixed planning inputs

The initial engineering targets are:

- 10,000 connected sessions.
- 1,000 simultaneous AI generations.
- 10 output tokens/second per active generation as a provisional stream-quality target.
- 10,000 aggregate output tokens/second before headroom.
- 1.25x fleet headroom, making the initial measured-throughput target 12,500 output tokens/second.
- ₹0 spend. No paid API, subscription, GPU rental, or automatic billing.

The 10 tokens/second figure is a planning assumption, not a user-visible SLA. Change it only through an explicit product decision. Connected sessions and active generations are separate capacity dimensions.

## 1. Benchmark one worker you own or are authorized to test

The benchmark targets a local OpenAI-compatible endpoint by default:

~~~powershell
$env:ASTRA_BENCHMARK_API_URL = "http://127.0.0.1:8080/v1/chat/completions"
$env:ASTRA_BENCHMARK_MODEL = "your-local-model-id"
$env:ASTRA_BENCHMARK_API_KEY = "your-local-server-key"
$env:ASTRA_BENCHMARK_HARDWARE = "CPU/GPU model and memory"
$env:ASTRA_BENCHMARK_CONCURRENCY = "4"
$env:ASTRA_BENCHMARK_REQUESTS = "12"
$env:ASTRA_BENCHMARK_MAX_TOKENS = "128"
$env:ASTRA_BENCHMARK_OUTPUT_PATH = ".\\benchmark-results\\worker-4.json"
node .\\backend\\community-compute\\benchmark.mjs
~~~

Run the benchmark only against a machine or endpoint you own or are explicitly authorized to test. The CLI:
- defaults to loopback (127.0.0.1);
- blocks remote URLs unless ASTRA_BENCHMARK_ALLOW_REMOTE=true is explicitly set;
- requires HTTPS for remote endpoints;
- rejects URLs containing credentials, query parameters or fragments;
- caps one run at 32 concurrent requests, 64 total requests and 512 requested output tokens;
- uses synthetic prompts and never records response text or the API key;
- measures completion tokens divided by total request latency, including prefill and network time (a conservative end-to-end rate, not true streaming decode speed);
- requires provider-reported completion-token usage instead of guessing token counts.

The benchmark itself is a bounded experiment, not a 1,000-request load test. Do not point it at a shared free API or volunteer network unless its operator explicitly permits load testing. Start with concurrency 1, then repeat at 2, 4, 8, 16 and 32 only when the machine operator has approved that load. Use a separate output file for each run.

A result is suitable for fleet planning only when at least 99% of its requests succeed and its p10 end-to-end effective output rate meets the 10 tokens/second planning target.

## 2. Estimate worker count from measured output

~~~powershell
node .\\backend\\community-compute\\plan-capacity.mjs .\\benchmark-results\\worker-4.json
~~~

The calculator sizes identical workers against both:
- active generation slots; and
- aggregate output tokens/second.

It applies 25% headroom. It deliberately refuses to size a fleet from a worker result that has less than 99% success or a p10 end-to-end effective output rate below target. The estimate is not a streaming-capacity measurement.

The worker count is an estimate only. It assumes independent workers and linear scaling. Network saturation, request routing, shared storage, model warmup, memory pressure, correlated volunteer departures, and scheduler/database contention can all invalidate linear scaling. A multi-worker sustained load test is required.

## 3. What a volunteer worker must eventually satisfy

A production community worker is not just an arbitrary public URL. The eventual worker agent must use an outbound authenticated connection to ASTRA's control plane and must:

- be explicitly installed and enabled by the machine owner;
- declare the exact model, model revision, quantization, serving runtime and license;
- declare CPU/GPU type, available VRAM/RAM, and a tested maximum concurrency;
- pass a signed benchmark challenge and periodic health checks;
- expose only leased inference capacity, never a general shell or arbitrary code execution API;
- run inference in an isolated process/container with no access to the host's unrelated files, secrets or other jobs;
- accept cancellation and promptly return capacity when disconnected;
- receive no ASTRA tool credentials, Supabase service-role key, user session token, or connected-app credentials;
- be revocable by the operator at any time.

The control plane must treat all volunteer workers and their outputs as untrusted. Worker registration metadata must never establish capacity by itself; only fresh heartbeats and completed benchmark results count.

## 4. Privacy boundary

A volunteer operator may be able to inspect prompts and generated responses processed by their machine. Therefore:
- never send private memories, connected-app contents, credentials, uploaded documents, or sensitive conversation history to an untrusted volunteer worker by default;
- route community inference only for content the user explicitly consents to send, with clear disclosure;
- support local device inference for private workloads where the device can run the selected model;
- keep ASTRA tool execution, permission checks, memory retrieval and connected-app actions in ASTRA's trusted backend;
- treat model output as untrusted input and validate it before any ASTRA action.

Encryption in transit does not prevent a worker operator from seeing plaintext after inference. Do not claim otherwise.

## 5. Capacity acceptance gates

Nova V2 is not public-capacity-ready until all of these are independently measured:

1. Model worker: sustained measured per-worker inference at the exact model and concurrency to be deployed.
2. Fleet: 1,000 simultaneous streaming generations, each meeting the selected minimum stream speed, with 25% spare capacity. The current non-streaming benchmark does not validate this gate.
3. Sessions: 10,000 authenticated connected sessions against the real API/control plane.
4. Recovery: worker loss, stale lease expiry, duplicate completion, cancellation and reconnect tests.
5. Privacy and isolation: account isolation, consent enforcement, worker sandboxing, and no secrets or private memory exposed to workers.
6. Zero spend: billing-disabled configuration and a review proving no paid provider or metered resource is reachable.

Passing a unit test or a single-worker benchmark does not pass the fleet or session gates.

## 6. Current scope

This proof-of-concept does not:
- provision or discover free GPUs automatically;
- guarantee volunteer availability or public inference permissions;
- change the current 4-slot ASTRA inference queue;
- change Cloudflare Workers AI or Nova provider routing;
- create a public worker enrollment endpoint;
- send real ASTRA user requests to a community worker;
- deploy or change production.

The next engineering milestone, after real hardware benchmark artifacts exist, is an authenticated outbound worker-agent protocol and a scheduler designed for measured worker capacity. Until then, a volunteer network is a capacity source to investigate, not an available production fleet.
