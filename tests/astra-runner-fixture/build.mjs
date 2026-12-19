import { mkdir, writeFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await writeFile("dist/index.html", "<!doctype html><title>ASTRA runner smoke test</title><h1>Build succeeded</h1>\n");
console.log("ASTRA Node runner fixture built successfully.");
