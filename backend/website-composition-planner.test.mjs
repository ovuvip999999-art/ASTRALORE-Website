import test from "node:test";
import assert from "node:assert/strict";
import { buildWebsiteCompositionPlan, auditWebsiteComposition, applyWebsiteCompositionStyles } from "./website-composition-planner.mjs";

test("different website intents select distinct semantic composition systems", () => {
  const prompts = [
    ["wedding", "Create a luxury wedding invitation website with RSVP and ceremony details."],
    ["dashboard", "Create an analytics dashboard with metrics, reports and activity tracking."],
    ["ecommerce", "Create an online store with product collections and shopping."],
    ["portfolio", "Create a photographer portfolio with selected work and case studies."],
    ["restaurant", "Create a restaurant website with menu, chef story and reservations."],
    ["education", "Create an online learning platform with courses and curriculum."]
  ];
  const plans = prompts.map(([, prompt]) => buildWebsiteCompositionPlan(prompt, "stable-seed"));
  assert.deepEqual(plans.map(plan => plan.category), prompts.map(([category]) => category));
  assert.equal(new Set(plans.map(plan => plan.architecture)).size, plans.length);
  for (const plan of plans) {
    assert.ok(plan.sectionOrder.length >= 5);
    assert.match(plan.prompt, new RegExp("Selected layout architecture: " + plan.architecture));
    assert.match(plan.prompt, /Do not reuse a generic hero/);
  }
});

test("the same prompt receives a new structural candidate for a new generation seed", () => {
  const prompt = "Create a premium wedding invitation website for Aarav and Meera.";
  const plans = ["generation-1", "generation-2", "generation-3", "generation-4"]
    .map(seed => buildWebsiteCompositionPlan(prompt, seed));
  assert.equal(new Set(plans.map(plan => plan.architecture)).size, 4);
  assert.notDeepEqual(plans[0].sectionOrder, plans[1].sectionOrder);
});

test("semantic composition audit compares actual HTML structure rather than CSS or colour", () => {
  const plan = buildWebsiteCompositionPlan("Create a wedding invitation website", "audit-seed");
  const html = '<main data-site-archetype="wedding" data-layout-archetype="' + plan.architecture + '" data-composition-signature="' + plan.blueprint.signature + '">' +
    plan.sectionOrder.map(role => '<section data-section-role="' + role + '"><h2>' + role + '</h2></section>').join("") + '</main>';
  const css = ':root{--astra-composition-signature:"' + plan.blueprint.signature + '"}main{display:grid;grid-template-columns:repeat(12,minmax(0,1fr))}main section{position:relative}';
  const audit = auditWebsiteComposition([{ path: "index.html", content: html }, { path: "styles.css", content: css }], plan);
  assert.equal(audit.ok, true);
  assert.equal(audit.archetype, plan.architecture);
  assert.equal(audit.sectionRoles.length, plan.sectionOrder.length);
  const generic = auditWebsiteComposition([{ path: "index.html", content: "<main><h1>Hello</h1><div class='cards'>one two three</div></main>" }, { path: "styles.css", content: ".cards{display:flex}" }], plan);
  assert.equal(generic.ok, false);
  assert.ok(generic.checks.some(check => check.id === "section-hierarchy" && !check.passed));
});

test("blueprints vary independent layout dimensions and reject marker-only imitation", () => {
  const prompt = "Create a premium wedding invitation website.";
  const plans = ["blueprint-a", "blueprint-b", "blueprint-c", "blueprint-d", "blueprint-e"]
    .map(seed => buildWebsiteCompositionPlan(prompt, seed));
  assert.ok(new Set(plans.map(plan => plan.blueprint.signature)).size > 1);
  assert.ok(new Set(plans.map(plan => plan.blueprint.topology)).size > 1);
  const plan = plans[0];
  const html = '<main data-site-archetype="wedding" data-layout-archetype="' + plan.architecture + '" data-composition-signature="' + plan.blueprint.signature + '">' +
    plan.sectionOrder.map(role => '<section data-section-role="' + role + '"><h2>' + role + '</h2></section>').join("") + '</main>';
  const markerOnly = auditWebsiteComposition([{ path: "index.html", content: html }, { path: "styles.css", content: '/* --astra-composition-signature: ' + plan.blueprint.signature + ' */' }], plan);
  assert.equal(markerOnly.ok, false);
  assert.ok(markerOnly.checks.some(item => item.id === "layout-geometry" && !item.passed));
});

test("deterministic composition renderer writes real topology CSS for the selected website plan", () => {
  const prompt = "Create a premium travel discovery website with destinations, curated journeys, field notes and planning.";
  const plans = ["render-a","render-b","render-c","render-d","render-e","render-f","render-g"]
    .map(seed => buildWebsiteCompositionPlan(prompt, seed));
  const outputs = plans.map(plan => {
    const html = '<!doctype html><html><head><title>Travel</title><link rel="stylesheet" href="styles.css"></head><body><main data-site-archetype="' +
      plan.category + '" data-layout-archetype="' + plan.architecture + '" data-composition-signature="' + plan.blueprint.signature + '">' +
      plan.sectionOrder.map(role => '<section data-section-role="' + role + '"><h2>' + role + '</h2></section>').join("") +
      '</main></body></html>';
    const files = [{ path: "index.html", content: html }, { path: "styles.css", content: ":root{--accent:#a56b4f;--surface:#fff;--line:#ddd}main{display:grid;gap:1rem}" }];
    const composed = applyWebsiteCompositionStyles(files, plan);
    const css = composed.find(file => file.path === "styles.css").content;
    const audit = auditWebsiteComposition(composed, plan);
    assert.equal(audit.ok, true, JSON.stringify(audit.checks.filter(check => !check.passed)));
    assert.ok(css.includes("ASTRA COMPOSITION ENGINE START"));
    assert.ok(css.includes("ASTRA COMPOSITION ENGINE END"));
    assert.ok(css.includes(plan.blueprint.signature));
    assert.ok(css.includes(plan.blueprint.topology));
    assert.match(css, /@media\(max-width:760px\)/);
    return css;
  });
  assert.ok(new Set(plans.map(plan => plan.blueprint.topology)).size >= 4);
  assert.ok(new Set(outputs).size >= 4, "Different topology plans must yield genuinely different CSS layouts");
});

test("composition rendering is idempotent and preserves existing project code", () => {
  const plan = buildWebsiteCompositionPlan("Create a restaurant website with a menu, chef story and reservations.", "idempotent-seed");
  const html = '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><main data-site-archetype="' +
    plan.category + '" data-layout-archetype="' + plan.architecture + '" data-composition-signature="' + plan.blueprint.signature + '">' +
    plan.sectionOrder.map(role => '<section data-section-role="' + role + '"><h2>' + role + '</h2></section>').join("") +
    '</main></body></html>';
  const originalCss = "body{font-family:Georgia,serif}.custom-button{transition:transform .2s}";
  const files = [{ path: "index.html", content: html }, { path: "styles.css", content: originalCss }, { path: "app.js", content: 'document.querySelector(".custom-button")?.addEventListener("click",()=>{});' }];
  const once = applyWebsiteCompositionStyles(files, plan);
  const twice = applyWebsiteCompositionStyles(once, plan);
  const css = twice.find(file => file.path === "styles.css").content;
  assert.equal((css.match(/ASTRA COMPOSITION ENGINE START/g) || []).length, 1);
  assert.ok(css.includes("body{font-family:Georgia,serif}"));
  assert.ok(css.includes(".custom-button{transition:transform .2s}"));
  assert.equal(twice.find(file => file.path === "app.js").content, files[2].content);
});
