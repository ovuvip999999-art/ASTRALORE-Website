import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("enabled skills are retrieved only for the authenticated owner", async () => {
  const worker = await read("./worker.js");
  const loaderStart = worker.indexOf("async function loadEnabledSkills");
  const loaderEnd = worker.indexOf("\nasync function reserveCreativeUsage", loaderStart);
  assert.notEqual(loaderStart, -1, "Worker must define the skill loader");
  assert.notEqual(loaderEnd, -1, "Skill loader boundary must remain identifiable");
  const loader = worker.slice(loaderStart, loaderEnd);

  assert.match(loader, /user_id:\s*"eq\."\s*\+\s*userId/);
  assert.match(loader, /enabled:\s*"eq\.true"/);
  assert.match(loader, /"Authorization":\s*authorization/);
  assert.match(loader, /limit:\s*"5"/);
  assert.match(worker, /loadEnabledSkills\(env, authorization, authenticatedUser\.id\)/);
});

test("skill management requires a signed-in user and supports enable/disable", async () => {
  const ui = await read("../astra-skills.js");
  assert.match(ui, /client\.auth\.getUser\(\)/);
  assert.match(ui, /toggle\.checked = !!skill\.enabled/);
  assert.match(ui, /updateSkill\(skill\.id, \{ enabled: toggle\.checked \}\)/);
  assert.match(ui, /\.update\(\{ \.\.\.changes, updated_at:/);
  assert.match(ui, /Only 5 skills can be enabled at once/);
});

test("skill table migration enforces per-user row-level security", async () => {
  const migration = await read("./migrations/0006_astra_user_skills.sql");
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /auth\.uid\(\)\s*=\s*user_id/i);
  assert.match(migration, /with check\s*\(\s*auth\.uid\(\)\s*=\s*user_id\s*\)/i);
});

test("creative routes fail closed and require an explicitly selected provider", async () => {
  const worker = await read("./worker.js");
  const providers = await read("./creative-providers.js");
  const config = await read("./wrangler.toml");

  assert.match(worker, /createCreativeProviderRegistry/);
  assert.match(worker, /No approved image provider is configured/);
  assert.match(worker, /No approved video provider is configured/);
  assert.match(worker, /moderateCreativePrompt\(env, prompt\)/);
  assert.match(worker, /moderateGeneratedImage\(env, generated\)/);
  assert.match(worker, /if \(creativeAction && !isCreativeOwner\)/);
  assert.match(worker, /ASTRA_FIRST_IMAGE_TEST_PROMPT/);
  const ownerGate = worker.indexOf("Image generation is restricted to the ASTRA project owner account.");
  const promptCheck = worker.indexOf("The private first-image pilot only accepts its fixed, safe space prompt.");
  const imageRoute = worker.indexOf('creativeAction?.operation === "generate-image"', ownerGate);
  const videoRoute = worker.indexOf('creativeAction?.operation === "generate-video"', imageRoute);
  assert.ok(ownerGate >= 0 && imageRoute > ownerGate && promptCheck > imageRoute && videoRoute > promptCheck);
  assert.match(providers, /ASTRA_IMAGE_PROVIDER/);
  assert.match(providers, /ASTRA_VIDEO_PROVIDER/);
  assert.match(providers, /return adapters\[configuredId\.trim\(\)\] \|\| null/);
  assert.match(config, /ASTRA_CREATIVE_ENABLED = "false"/);
  assert.doesNotMatch(config, /ASTRA_IMAGE_PROVIDER\s*=\s*"cloudflare-workers-ai"/);
  assert.doesNotMatch(config, /ASTRA_IMAGE_PROVIDER\s*=/);
  assert.match(config, /ASTRA_VIDEO_ENABLED = "false"/);
});

test("creative prompts are validated and failed model calls keep their reservation", async () => {
  const worker = await read("./worker.js");
  const studio = await read("../astra-creative-studio.js");
  const html = await read("../astra.html");

  assert.match(worker, /generate-image/);
  assert.match(worker, /generate-video/);
  assert.match(worker, /ASTRA video generation failed/);
  assert.match(worker, /ASTRA image generation or safety review failed/);
  assert.match(html, /GENERATE FIRST TEST IMAGE/);
  assert.match(html, /private first-image pilot/i);
  assert.match(html, /id="astraImagePrompt"[^>]*readonly/);
  assert.doesNotMatch(html, /id="astraImageGenerate"[^>]*disabled/);
  assert.match(html, /VIDEO GENERATION DISABLED/);
  assert.match(html, /id="astraVideoGenerate"[^>]*disabled/);
  assert.match(html, /No video model requests are currently sent/i);
  assert.match(studio, /prompt/i);
});

test("image pilot checks owner, fixed prompt, quota, prompt safety, and output safety before returning output", async () => {
  const worker = await read("./worker.js");
  const ownerCheck = worker.indexOf("Image generation is restricted to the ASTRA project owner account.");
  const fixedPromptCheck = worker.indexOf("The private first-image pilot only accepts its fixed, safe space prompt.");
  const promptSafety = worker.indexOf("moderateCreativePrompt(env, prompt)");
  const quota = worker.indexOf('reserveCreativeUsage(env, authorization, authenticatedUser.id, "image")', promptSafety);
  const imageGeneration = worker.indexOf("provider.generateImage(");
  const imageSafety = worker.indexOf("moderateGeneratedImage(env, generated)");
  const successResponse = worker.indexOf("remainingToday: quota.remaining", imageSafety);

  assert.ok(ownerCheck >= 0);
  assert.ok(fixedPromptCheck > ownerCheck);
  assert.ok(promptSafety > fixedPromptCheck);
  assert.ok(quota > promptSafety);
  assert.ok(imageGeneration > promptSafety);
  assert.ok(imageSafety > imageGeneration);
  assert.ok(successResponse > imageSafety);
});

test("first-image pilot quota is limited to one image per UTC day", async () => {
  const migration = await read("./migrations/0022_astra_first_image_pilot_limit.sql");
  assert.match(migration, /if p_kind = 'image' then[\s\S]*?v_limit := 1;/);
  assert.match(migration, /images_generated < 1/);
  assert.match(migration, /estimated_spend_usd \+ v_cost <= 0\.30/);
  assert.match(migration, /auth\.uid\(\) <> p_user_id/);
});
