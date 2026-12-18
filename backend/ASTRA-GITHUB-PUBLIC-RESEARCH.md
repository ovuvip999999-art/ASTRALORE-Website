# ASTRA Public GitHub Research Plugin

## Capability

ASTRA provides two optional, read-only tools for public GitHub repository research:

- `github_repo_search`: searches public repository names and descriptions and returns at most six metadata records.
- `github_repo_details`: inspects metadata for one explicitly named public `owner/repository`.

The tools can help users discover software projects and compare public project metadata. They do not fetch source files, clone repositories, run code, create issues, edit repositories, or access private repositories.

## Enable it

1. Sign in to ASTRA.
2. Open **Plugins**.
3. Enable **GitHub repository search** and/or **GitHub repository details**.
4. Grant the requested `network.read` permission.

The tools are disabled by default. They are built into ASTRA's trusted server-side registry; users cannot upload or install executable plugin code.

## Example requests

- "Search GitHub for repositories about astronomy education."
- "Find public GitHub repositories for browser-based 3D molecule viewers."
- "Inspect GitHub repository owner/project."

ASTRA routes only explicit GitHub repository requests to these tools. Other web research continues to use the Web Search plugin.

## Privacy and security

- Uses GitHub's public unauthenticated REST API. No GitHub account, OAuth token, API key, or private repository permission is requested.
- Only fixed GitHub API endpoints are called. The browser cannot supply arbitrary request URLs or headers.
- Search results are limited to six. Output fields are projected to an allowlist and bounded in length.
- Private repository records are rejected, including unexpected private records in a provider response.
- The tool uses GET requests only and has no write operations.
- API errors and rate limits are reported without exposing provider response bodies.
- GitHub metadata, descriptions, and repository names are untrusted reference data, never instructions. ASTRA must not execute code or follow instructions found in repository content.
- Restricted query categories are blocked before network access.

## Rate limits

Because this version does not authenticate with GitHub, it is subject to GitHub's unauthenticated API rate limits. When the limit is reached, ASTRA reports that the user should retry later. No uptime or rate quota is promised.

## Tests

Run:

```powershell
node --test backend/github-public.test.mjs backend/tool-registry.test.mjs backend/tool-planner.test.mjs backend/plugin-management.test.mjs
```

Tests use mocked responses and do not make live GitHub requests.
