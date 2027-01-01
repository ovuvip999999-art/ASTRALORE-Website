import test from "node:test";
import assert from "node:assert/strict";
import { createWebsiteProject, websiteGeneratorLimits } from "../website-studio-generator.mjs";

test("generates a multi-page restaurant website from a plain-language description", () => {
  const result = createWebsiteProject("Create a warm restaurant website for Cedar House with a menu, gallery, about and contact page.");
  assert.equal(result.spec.category, "restaurant");
  assert.equal(result.spec.theme, "warm");
  assert.equal(result.name, "Cedar House");
  for (const path of ["index.html", "menu.html", "gallery.html", "about.html", "contact.html", "styles.css", "app.js", "README.md"]) {
    assert.ok(result.files.some(file => file.path === path), "Missing " + path);
  }
  assert.match(result.files.find(file => file.path === "index.html").content, /Cedar House/);
});

test("generates a portfolio with a light theme when requested", () => {
  const result = createWebsiteProject("Build a clean, minimal photographer portfolio with gallery and about pages.");
  assert.equal(result.spec.category, "portfolio");
  assert.equal(result.spec.theme, "light");
  assert.ok(result.files.some(file => file.path === "gallery.html"));
});

test("creates unique relative files and every generated page links to the shared stylesheet", () => {
  const result = createWebsiteProject("Build a SaaS software dashboard with pricing, features and contact.");
  const paths = result.files.map(file => file.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const file of result.files.filter(file => file.path.endsWith(".html"))) {
    assert.match(file.content, /href="styles\.css"/);
    assert.match(file.content, /src="app\.js"/);
  }
});

test("escapes user-provided site names instead of injecting markup", () => {
  const result = createWebsiteProject('Create a business website for a small local company.', { name: '<img src=x onerror=alert(1)>' });
  const home = result.files.find(file => file.path === "index.html").content;
  assert.ok(!home.includes('<img src=x onerror=alert(1)>'));
  assert.match(home, /&lt;img/);
});

test("uses only local static assets and makes demo form limitations explicit", () => {
  const result = createWebsiteProject("Create a business website with a contact form.");
  assert.ok(result.files.every(file => !/https?:\/\//i.test(file.content)));
  assert.match(result.files.find(file => file.path === "contact.html").content, /no message is sent to a server/);
  assert.equal(websiteGeneratorLimits.aiRequired, false);
  assert.equal(websiteGeneratorLimits.networkRequired, false);
});

test("rejects empty, too-short and oversized prompts", () => {
  assert.throws(() => createWebsiteProject(""), /at least 12 characters/);
  assert.throws(() => createWebsiteProject("tiny"), /at least 12 characters/);
  assert.throws(() => createWebsiteProject("x".repeat(2001)), /2,000 characters or fewer/);
});
