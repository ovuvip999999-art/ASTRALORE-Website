# ASTRA Cloud dashboard

A standalone, account-scoped file manager at `/cloud/`.

## Features
- Reuses the existing ASTRA Supabase sign-in session.
- Reads quota and owner-scoped file metadata through the authenticated ASTRA Worker routes.
- Uploads through the existing resumable 5 MiB chunk browser client.
- Shows Free/Premium account allowance and per-file limits returned/enforced by the Worker.
- Downloads stored files and requires explicit confirmation before deletion.
- Refreshes storage data after sign-in, upload, and returning to the tab.
- Links from Live Workspace to the standalone Cloud page.

## Configuration and security
The page loads the public browser configuration from `astra-config.js` and uses `astra-storage-client.js`. It never contains the Storage Node HMAC secret or calls the native storage node directly. The Worker remains responsible for session verification, plan checks, account quota enforcement, and signing service-to-service requests.

## Availability boundary
This is the dashboard UI, not a hosted storage server. It displays live files only when the authenticated Worker storage routes are connected to a reachable, persistent ASTRA Storage Node. The native node is currently a self-hosted Node.js service requiring persistent disk, HTTPS/reverse proxy, backups, monitoring, and an always-on host. The laptop-only development launcher is not a public host. This change does not configure a host, apply database migrations, deploy Workers/Pages, or enable paid services.

The account quota and per-file values shown here are the current application policy: Free 1 GB total / 70 MB per file; Premium 10 GB total / 500 MB per file. They do not guarantee physical capacity is available.
