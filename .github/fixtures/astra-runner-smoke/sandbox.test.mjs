import test from "node:test";
import assert from "node:assert/strict";
import { writeFile, readFile } from "node:fs/promises";

test("runs as the unprivileged runner user", () => {
  assert.equal(process.getuid?.(), 10001);
});

test("workspace is writable", async () => {
  await writeFile("/workspace/sandbox-write-check.txt", "ok");
  assert.equal(await readFile("/workspace/sandbox-write-check.txt", "utf8"), "ok");
});

test("container root filesystem is read-only", async () => {
  await assert.rejects(
    writeFile("/astra-root-write-check.txt", "must not be writable"),
    error => ["EROFS", "EACCES", "EPERM"].includes(error.code)
  );
});

test("sandbox has no outbound network", async () => {
  await assert.rejects(
    fetch("https://example.com", { signal: AbortSignal.timeout(2000) })
  );
});
