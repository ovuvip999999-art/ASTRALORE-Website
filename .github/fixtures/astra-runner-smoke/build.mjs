import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

assert.equal(process.getuid?.(), 10001, "fixture must run as the unprivileged runner user");
await mkdir("dist", { recursive: true });
await writeFile("dist/build-marker.txt", "ASTRA gVisor build smoke test passed\n");
process.stdout.write("ASTRA gVisor build fixture passed\n");
