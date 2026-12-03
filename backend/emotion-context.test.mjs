import test from "node:test";
import assert from "node:assert/strict";
import {
  buildEmotionalContinuityContext,
  deriveEmotionalState
} from "./emotion-context.mjs";

test("derives temporary emotional signals from the active conversation", () => {
  const state = deriveEmotionalState([
    { role: "user", content: "I'm frustrated with these bugs." },
    { role: "assistant", content: "Let's inspect the error." },
    { role: "user", content: "I'm still exhausted after debugging." }
  ]);
  assert.deepEqual(state, [
    { emotion: "exhaustion", weight: 1 },
    { emotion: "frustration", weight: 0.58 }
  ]);
});

test("decays old signals and drops them below the relevance threshold", () => {
  const history = [
    { role: "user", content: "I'm exhausted." },
    { role: "assistant", content: "Take it one step at a time." },
    { role: "user", content: "The build failed." },
    { role: "assistant", content: "Let's inspect it." },
    { role: "user", content: "The tests still fail." },
    { role: "assistant", content: "Here is the log." },
    { role: "user", content: "One more failure." }
  ];
  assert.deepEqual(deriveEmotionalState(history), []);
});

test("ignores assistant messages and unrelated conversations", () => {
  assert.deepEqual(deriveEmotionalState([
    { role: "assistant", content: "You sound frustrated." },
    { role: "user", content: "What is the boiling point of water?" }
  ]), []);
});

test("returns bounded, non-persistent prompt context only when a signal remains relevant", () => {
  const context = buildEmotionalContinuityContext([
    { role: "user", content: "I'm exhausted after the long debugging session." }
  ]);
  assert.match(context, /SHORT-LIVED CONVERSATIONAL TONE CONTEXT/);
  assert.match(context, /must never be written into permanent user memory/);
  assert.equal(buildEmotionalContinuityContext([]), "");
});
