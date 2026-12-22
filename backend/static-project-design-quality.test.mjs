import test from "node:test";
import assert from "node:assert/strict";
import { auditStaticProjectDesign } from "./static-project-design-quality.mjs";

const polishedFiles = [
  { path: "index.html", content: '<!doctype html><html><head><link rel="stylesheet" href="styles.css"></head><body><main><header><h1>Invitation</h1></header><section><p>Welcome</p></section></main></body></html>' },
  { path: "styles.css", content: ':root { --ink: #24212a; --paper: #fffaf2; --space: 1rem; } body { font-family: Georgia, serif; line-height: 1.6; } main { display: grid; gap: var(--space); } .card { border-radius: 1.5rem; box-shadow: 0 1rem 3rem rgba(0,0,0,.12); } .hero::before { content: ""; background: radial-gradient(circle, #d8b56d, transparent); } @media (max-width: 700px) { main { display: flex; flex-direction: column; } }' }
];

test("accepts a cohesive responsive visual design system", () => {
  const result = auditStaticProjectDesign(polishedFiles);
  assert.equal(result.ok, true);
  assert.equal(result.score, 100);
});

test("flags visually generic CSS and returns actionable design feedback", () => {
  const result = auditStaticProjectDesign([
    { path: "index.html", content: '<html><head><link rel="stylesheet" href="styles.css"></head><body><h1>Hello</h1></body></html>' },
    { path: "styles.css", content: "body { color: #333; font-family: Arial; }" }
  ]);
  assert.equal(result.ok, false);
  assert.match(result.feedback, /responsive rules/);
});

test("skips source-only artifacts that do not contain a styled HTML page", () => {
  const result = auditStaticProjectDesign([{ path: "README.md", content: "# Notes" }]);
  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});
