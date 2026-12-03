import test from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin } from "./origin-policy.mjs";

test("accepts explicitly configured production, local, and existing preview origins", () => {
  for (const origin of [
    "https://astralore-website.pages.dev",
    "https://ovuvip999999-art.github.io",
    "https://feature-astra-ai-pwa-app.astralore-website.pages.dev",
    "https://feature-astra-creative-skill.astralore-aeb.pages.dev",
    "http://localhost:5500",
    "http://127.0.0.1:5500"
  ]) assert.equal(isAllowedOrigin(origin), true, origin);
});

test("accepts branch and deployment-hash previews only on the two ASTRALORE Pages projects", () => {
  for (const origin of [
    "https://feature-astra-evidence-first.astralore-website.pages.dev",
    "https://feature-astra-pages-preview-origin-policy.astralore-website.pages.dev",
    "https://d0a659e0.astralore-website.pages.dev",
    "https://feature-new-branch.astralore-aeb.pages.dev",
    "https://86d63a08.astralore-aeb.pages.dev"
  ]) assert.equal(isAllowedOrigin(origin), true, origin);
});

test("rejects lookalike domains, insecure origins, and origin strings with paths or credentials", () => {
  for (const origin of [
    "https://astralore-website.pages.dev.attacker.example",
    "https://evilastralore-website.pages.dev",
    "https://feature-test.astralore-website.pages.dev.attacker.example",
    "http://feature-test.astralore-website.pages.dev",
    "https://feature-test.astralore-website.pages.dev/path",
    "https://user@feature-test.astralore-website.pages.dev",
    "https://feature_test.astralore-website.pages.dev",
    "https://feature--test.astralore-website.pages.dev",
    "null",
    "",
    null,
    42
  ]) assert.equal(isAllowedOrigin(origin), false, String(origin));
});
