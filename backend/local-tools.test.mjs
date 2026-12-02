import test from "node:test";
import assert from "node:assert/strict";
import { analyzeText, calculateExpression } from "./local-tools.mjs";

test("calculator respects arithmetic precedence and parentheses", () => {
  assert.equal(calculateExpression("2+3*4").result, 14);
  assert.equal(calculateExpression("(2+3)*4").result, 20);
  assert.equal(calculateExpression("2^3^2").result, 512);
  assert.equal(calculateExpression("-5+8").result, 3);
});

test("calculator rejects malformed, excessive and zero-division expressions", () => {
  assert.equal(calculateExpression("2/0").ok, false);
  assert.equal(calculateExpression("2+process.exit()").ok, false);
  assert.equal(calculateExpression("9".repeat(121)).ok, false);
});

test("text analysis counts characters, words, sentences and paragraphs", () => {
  assert.deepEqual(analyzeText("One two.\n\nThree!"), {
    characters: 16, words: 3, sentences: 2, paragraphs: 2
  });
  assert.equal(analyzeText("x".repeat(5001)), null);
});
