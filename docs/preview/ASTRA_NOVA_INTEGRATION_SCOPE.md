# ASTRA + Nova consolidated preview scope

This branch is an isolated preview candidate assembled from the existing Nova Stars branch.

## Included source history

- ASTRA full-agent workspace UI from PR #229 (`feature/astra-full-agent-workspace-v2`).
- Nova V2 coding-agent and fair-use foundation from PRs #248–#250.
- Static project recovery and chat diagnostics foundations from PRs #255–#258.
- Provider-capacity countdown from PR #259.
- Per-account Free/Paid Stars allowances and cooldowns from PR #260.

The selected head is commit `2865686b648bf11afa4efc46a0030bca8d7e1941`. GitHub ancestry comparison confirms it descends from the PR #229 UI head and the preview integration base `5b5cd5b582c5f4c2a16a5053f4323217281ead68`.

## Deliberately excluded

- PRs #261–#263 provider diagnostics/failover and TryFlama preset. These remain separate pending compatibility and eligibility review; no external provider is enabled.
- PRs #265–#269 local-model inference experiments. These are excluded from the default assistant path because prior device tests showed unsuitable speed/quality or unavailable WebGPU.
- NADI community-worker dispatch. It remains disabled; consent-preview work is not wired into this preview candidate.
- Production secrets, migrations, deployments, or configuration changes.

## Validation gate

This is a preview integration candidate, not a release. GitHub Actions must pass on this branch, and the resulting Cloudflare Pages preview must be checked end-to-end before the candidate is considered verified. No merge to production is authorized by this document.
