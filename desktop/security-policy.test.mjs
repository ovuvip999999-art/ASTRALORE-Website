import test from "node:test";
import assert from "node:assert/strict";
import policy from "./security-policy.cjs";

const { APP_ORIGIN, isAllowedAppUrl, isSafeExternalUrl } = policy;

test("only the pinned HTTPS ASTRA origin is allowed inside the desktop window", () => {
  assert.equal(isAllowedAppUrl(APP_ORIGIN + "/astra.html"), true);
  assert.equal(isAllowedAppUrl("http://astralore-aeb.pages.dev/astra.html"), false);
  assert.equal(isAllowedAppUrl("https://attacker.example/astra.html"), false);
  assert.equal(isAllowedAppUrl("javascript:alert(1)"), false);
});

test("external navigation accepts credential-free HTTPS URLs only", () => {
  assert.equal(isSafeExternalUrl("https://accounts.google.com/"), true);
  assert.equal(isSafeExternalUrl("http://accounts.google.com/"), false);
  assert.equal(isSafeExternalUrl("https://user:pass@example.com/"), false);
  assert.equal(isSafeExternalUrl("javascript:alert(1)"), false);
});
