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
  assert.match(worker, /No approved video provider is configured/);
  assert.match(worker, /moderateCreativePrompt\(env, prompt\)/);
  assert.match(worker, /forwardQueueAction\(queueCreateAction/);
  assert.match(worker, /if \(creativeAction && !isCreativeOwner\)/);
  assert.match(worker, /buildImageQueueAction\(/);
  const ownerGate = worker.indexOf("Image generation is restricted to the ASTRA project owner account.");
  const videoRoute = worker.indexOf('creativeAction?.operation === "generate-video"', ownerGate);
  const imageRoute = worker.indexOf('creativeAction?.operation === "generate-image"', ownerGate);
  assert.ok(ownerGate >= 0 && videoRoute > ownerGate && imageRoute > ownerGate);
  const imageStudioRoute = worker.slice(imageRoute, worker.indexOf("\n    if (documentAction)", imageRoute));
  assert.match(imageStudioRoute, /moderateCreativePrompt\(env, prompt\)/);
  assert.match(imageStudioRoute, /buildImageQueueAction\(/);
  assert.match(imageStudioRoute, /reserveCreativeUsage\(env, authorization, authenticatedUser\.id, "image"\)/);
  assert.match(imageStudioRoute, /forwardQueueAction\(queueCreateAction/);
  assert.doesNotMatch(imageStudioRoute, /provider\.generateImage\(/);
  assert.doesNotMatch(imageStudioRoute, /moderateGeneratedImage\(/);
  assert.match(providers, /ASTRA_IMAGE_PROVIDER/);
  assert.doesNotMatch(providers, /cloudflare-workers-ai|black-forest-labs\/flux/);
  assert.match(providers, /ASTRA_VIDEO_PROVIDER/);
  assert.match(providers, /return adapters\[configuredId\.trim\(\)\] \|\| null/);
  assert.match(config, /ASTRA_CREATIVE_ENABLED = "false"/);
  assert.doesNotMatch(config, /ASTRA_IMAGE_PROVIDER\s*=\s*"cloudflare-workers-ai"/);
  assert.doesNotMatch(config, /ASTRA_IMAGE_PROVIDER\s*=/);
  assert.match(config, /ASTRA_VIDEO_ENABLED = "false"/);
});

test("creative prompts are validated and Image Studio uses the private queue", async () => {
  const worker = await read("./worker.js");
  const studio = await read("../astra-creative-studio.js");
  const html = await read("../astra.html");

  assert.match(worker, /generate-image/);
  assert.match(worker, /generate-video/);
  assert.match(worker, /ASTRA video generation failed/);
  assert.match(worker, /ASTRA Image Studio prompt moderation unavailable/);
  assert.match(html, /GENERATE IMAGE/);
  assert.match(html, /private GPU queue/i);
  assert.doesNotMatch(html, /id="astraImagePrompt"[^>]*readonly/);
  assert.match(html, /option value="9:16"/);
  assert.match(html, /option value="16:9"/);
  assert.match(studio, /createQueueClient/);
  assert.match(studio, /verifyPrivateImageBackend/);
  const page = await read("../astra-page.js");
  assert.match(studio, /health\/creative/);
  assert.match(studio, /payload\.enabled !== true/);
  assert.match(page, /payload\.enabled !== true/);
  assert.match(studio, /waitForCompletion\(jobId/);
  assert.match(studio, /ASTRA PRIVATE GPU/);
  assert.match(page, /isClearImageGenerationRequest/);
  assert.match(page, /directPrompt/);
  assert.match(page, /health\/creative/);
  assert.match(studio, /localStorage\.setItem/);
  assert.match(studio, /resumePendingImageJob/);
  assert.doesNotMatch(html, /id="astraImageGenerate"[^>]*disabled/);
  assert.match(html, /VIDEO GENERATION DISABLED/);
  assert.match(html, /id="astraVideoGenerate"[^>]*disabled/);
  assert.match(html, /No video model requests are currently sent/i);
  assert.match(studio, /prompt/i);
});

test("Image Studio submits owner-authenticated, moderated image jobs through the private queue", async () => {
  const worker = await read("./worker.js");
  const ownerCheck = worker.indexOf("Image generation is restricted to the ASTRA project owner account.");
  const imageRoute = worker.indexOf('creativeAction?.operation === "generate-image"', ownerCheck);
  const imageRouteEnd = worker.indexOf("\n    if (documentAction)", imageRoute);
  const promptSafety = worker.indexOf("moderateCreativePrompt(env, prompt)", imageRoute);
  const modelValidation = worker.indexOf("buildImageQueueAction({", promptSafety);
  const quota = worker.indexOf('reserveCreativeUsage(env, authorization, authenticatedUser.id, "image")', modelValidation);
  const queue = worker.indexOf("forwardQueueAction(queueCreateAction", quota);
  const accepted = worker.indexOf("queueJob: queued.body", queue);

  assert.ok(ownerCheck >= 0);
  assert.ok(imageRoute > ownerCheck);
  assert.ok(imageRouteEnd > imageRoute);
  assert.ok(promptSafety > imageRoute);
  assert.ok(modelValidation > promptSafety);
  assert.ok(quota > modelValidation);
  assert.ok(queue > quota);
  assert.ok(accepted > queue);
  assert.doesNotMatch(worker.slice(imageRoute, imageRouteEnd), /provider\.generateImage\(/);
});

test("ASTRA allows up to ten images per UTC day while preserving the shared spend cap", async () => {
  const migration = await read("./migrations/0028_astra_ten_daily_image_allowance.sql");
  assert.match(migration, /if p_kind = 'image' then[\s\S]*?v_limit := 10;/);
  assert.match(migration, /images_generated < 10/);
  assert.match(migration, /estimated_spend_usd \+ v_cost <= 0\.30/);
  assert.match(migration, /auth\.uid\(\) <> p_user_id/);
  assert.match(migration, /v_limit := 1;/);
});
