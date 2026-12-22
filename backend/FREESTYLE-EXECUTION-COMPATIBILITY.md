# ASTRA Freestyle compatibility assessment

## Scope

This is a code-only compatibility preflight for the existing ASTRA durable execution queue. It does not provision a Freestyle account, create a VM, send user source to a provider, enable execution, or change production.

## Confirmed API fit

- Freestyle requires an explicit VM firewall configuration. An empty `firewall.rules` list is documented as a valid deny-all configuration for ordinary VM ingress/egress.
- `vm.exec()` has a documented maximum call timeout of five minutes. ASTRA's current runner command budget is four minutes.
- VM lifecycle supports `ttlSeconds`, `maxRunSeconds`, and `autoDeleteSeconds: 0`; the compatibility profile makes each job VM disposable.
- Free plan documentation currently lists up to 10 concurrent VMs, 200 vCPU-hours/month, 400 GiB-hours/month, and 50 GB/month transfer. Free allowances are hard stops, not paid overage. ASTRA must treat provider saturation or exhausted free allowances as queue backpressure, never as a build failure.

## Implemented preflight

`freestyle-execution-profile.mjs` maps a validated ASTRA build/test job envelope to a conservative VM create request:
- one VM slug per ASTRA job;
- explicit empty firewall rules;
- ephemeral VM deletion;
- finite VM lifetime and run budget;
- no guest environment variables or provider secrets;
- mandatory, explicitly configured Node.js 22 snapshot.

The accompanying tests are mocked contract tests. They do not call Freestyle and do not prove live API acceptance, Node.js runtime availability, account quotas, or end-to-end job execution.

## Blocking verification gates

1. **Node.js 22 image:** Freestyle's documented public base snapshots list BusyBox and Ubuntu images; they do not establish a ready-to-use Node.js 22 image. A trusted, pinned, offline Node.js 22 snapshot must be built and independently verified before this provider can run ASTRA jobs.
2. **Filesystem/output contract:** ASTRA must validate the exact Freestyle SDK/API methods for writing source files, collecting bounded output files, and deleting VMs after success, failure, timeout, and cancellation.
3. **Terms and multi-tenant permission:** public docs describe multi-tenant usage patterns, but this assessment does not establish contractual permission for ASTRA to execute arbitrary end-user-submitted workloads. Obtain written confirmation from Freestyle before any public workload.
4. **Free-plan consistency:** the marketing pricing page and detailed pricing documentation disagree about whether persistent VMs are included on Free. This adapter deliberately avoids persistence, but the discrepancy and current free allowance policy should be confirmed before live testing.
5. **Account and credentials:** no account, API key, payment method, or provider-side resource has been created. Any account/legal setup must be handled by an eligible adult with the account owner; do not add a card or enable paid overage.
6. **Security review:** Freestyle offers full Linux VMs and control-plane firewall rules. ASTRA still needs a threat-model review, tenant ownership mapping, secret isolation, egress verification, cancellation/cleanup tests, abuse controls, and load testing before public activation.

## Activation policy

Keep `ASTRA_EXECUTION_QUEUE_ENABLED=false` and `ASTRA_EXECUTION_RUNNER_READY=false`. Do not set `ASTRA_EXECUTION_PROVIDER=freestyle` or route user jobs to Freestyle until every blocking gate is independently verified. The current profile is a compatibility test fixture, not a production runner adapter.
