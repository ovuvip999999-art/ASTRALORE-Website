import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migrationUrl = new URL("./migrations/20261222065938_astra_execution_capacity_20.sql", import.meta.url);
const architectureUrl = new URL("./ASTRA-DISTRIBUTED-EXECUTION-ARCHITECTURE.md", import.meta.url);

test("20-job capacity migration updates the default and existing development capacity row", async () => {
  const sql = await readFile(migrationUrl, "utf8");
  assert.match(sql, /max_active_global set default 20/i);
  assert.match(sql, /set max_active_global\s*=\s*20/i);
  assert.match(sql, /where singleton\s*=\s*true/i);
  assert.match(sql, /max_active_browser\s*=\s*least\(max_active_browser,\s*max_active_global\)/i);
  assert.match(sql, /does not provision or activate runner capacity/i);
});

test("execution architecture documents 20 active jobs without promising unprovisioned compute", async () => {
  const docs = await readFile(architectureUrl, "utf8");
  assert.match(docs, /At most 20 active jobs globally/);
  assert.match(docs, /20 active queue slots are a configured target, not proof of 20 provisioned runner slots/);
  assert.match(docs, /When all 20 active slots are occupied, additional jobs remain queued/);
});
