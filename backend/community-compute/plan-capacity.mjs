import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ASTRA_CAPACITY_TARGETS, calculateCapacityPlan } from "./capacity.mjs";

async function main() {
  const inputPaths = process.argv.slice(2);
  if (inputPaths.length === 0) {
    throw new Error("Usage: node backend/community-compute/plan-capacity.mjs <benchmark.json> [benchmark.json ...]");
  }

  const plans = [];
  for (const inputPath of inputPaths) {
    const resolvedPath = path.resolve(inputPath);
    const artifact = JSON.parse(await readFile(resolvedPath, "utf8"));
    plans.push({
      artifact: resolvedPath,
      plan: calculateCapacityPlan(artifact)
    });
  }

  console.log(JSON.stringify({
    planningTargets: ASTRA_CAPACITY_TARGETS,
    plans,
    important: "Model-worker estimates do not prove 10,000 connected-session capacity. Validate the API, database, queue and multi-worker fleet separately."
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error("ASTRA capacity planning failed:", error.message);
    process.exitCode = 1;
  });
}
