import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
function reject(message) { throw Object.assign(new Error(message), { code: "RUNTIME_IDENTITY_MISMATCH" }); }
/** Verify the image-baked runtime record against the live process; the host separately pins the OCI image digest. */
export async function verifyRunnerRuntimeIdentity({
  descriptorPath = "/opt/astra-runner/runtime.json",
  nodeExecutable = process.execPath,
  nodeVersion = process.version,
  uid = typeof process.getuid === "function" ? process.getuid() : null,
  platform = process.platform,
  architecture = process.arch,
  ownerUid = 0
} = {}) {
  let descriptor, metadata, executable;
  try {
    [descriptor, metadata, executable] = await Promise.all([
      readFile(descriptorPath, "utf8").then(JSON.parse), stat(descriptorPath), readFile(nodeExecutable)
    ]);
  } catch { reject("Trusted runtime identity record or Node executable is unavailable."); }
  const digest = createHash("sha256").update(executable).digest("hex");
  if (!descriptor || descriptor.nodeVersion !== nodeVersion || descriptor.nodeBinarySha256 !== digest ||
      descriptor.platform !== platform || descriptor.architecture !== architecture ||
      descriptor.uid !== uid || uid !== 10001 || platform !== "linux" ||
      !["x64", "arm64"].includes(architecture) || metadata.uid !== ownerUid || (metadata.mode & 0o222) !== 0) {
    reject("The sandbox runtime identity does not match its immutable image record.");
  }
  return Object.freeze({ nodeVersion, nodeBinarySha256: digest, platform, architecture, uid });
}
