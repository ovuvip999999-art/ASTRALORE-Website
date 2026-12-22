import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { verifyRunnerRuntimeIdentity } from "./runtime-identity.mjs";
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "astra-runtime-identity-"));
  const descriptorPath = join(directory, "runtime.json");
  const nodeBytes = Buffer.from("trusted-node-binary-fixture");
  const nodeExecutable = join(directory, "node");
  await writeFile(nodeExecutable, nodeBytes, { mode: 0o500 });
  const descriptor = { nodeVersion: "v22.14.0", nodeBinarySha256: createHash("sha256").update(nodeBytes).digest("hex"), platform: "linux", architecture: "x64", uid: 10001 };
  await writeFile(descriptorPath, JSON.stringify(descriptor), { mode: 0o444 });
  await chmod(descriptorPath, 0o444);
  return { directory, descriptorPath, nodeExecutable, descriptor };
}
test("runtime identity accepts exact Node binary, platform, architecture and non-root UID", async () => {
  const f = await fixture();
  try {
    const result = await verifyRunnerRuntimeIdentity({ descriptorPath: f.descriptorPath, nodeExecutable: f.nodeExecutable, nodeVersion: f.descriptor.nodeVersion, uid: 10001, platform: "linux", architecture: "x64", ownerUid: process.getuid() });
    assert.equal(result.uid, 10001);
    assert.equal(result.nodeBinarySha256, f.descriptor.nodeBinarySha256);
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});
test("runtime identity fails closed for version, executable, root UID or writable record mismatch", async () => {
  const f = await fixture();
  try {
    const base = { descriptorPath: f.descriptorPath, nodeExecutable: f.nodeExecutable, nodeVersion: f.descriptor.nodeVersion, uid: 10001, platform: "linux", architecture: "x64", ownerUid: process.getuid() };
    await assert.rejects(verifyRunnerRuntimeIdentity({ ...base, nodeVersion: "v22.15.0" }), e => e.code === "RUNTIME_IDENTITY_MISMATCH");
    await assert.rejects(verifyRunnerRuntimeIdentity({ ...base, nodeExecutable: process.execPath }), e => e.code === "RUNTIME_IDENTITY_MISMATCH");
    await assert.rejects(verifyRunnerRuntimeIdentity({ ...base, uid: 0 }), e => e.code === "RUNTIME_IDENTITY_MISMATCH");
    await chmod(f.descriptorPath, 0o644);
    await assert.rejects(verifyRunnerRuntimeIdentity(base), e => e.code === "RUNTIME_IDENTITY_MISMATCH");
  } finally { await rm(f.directory, { recursive: true, force: true }); }
});
