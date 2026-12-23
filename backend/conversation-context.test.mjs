import test from "node:test";
import assert from "node:assert/strict";
import { isDocumentFollowUpMessage } from "./conversation-context.mjs";

test("does not restore an old document for a generic thank-you after Gmail draft creation", () => {
  const history = [
    { role: "user", content: "Create a Gmail draft to my connected address." },
    { role: "assistant", content: "Your Gmail draft was created successfully. It has not been sent." }
  ];
  assert.equal(isDocumentFollowUpMessage("Thanks for creating it.", history), false);
});

test("restores document context for a follow-up to a document discussion", () => {
  const history = [
    { role: "user", content: "Please analyse the attached bug test.txt file." },
    { role: "assistant", content: "The bug test.txt file contains two JavaScript functions." }
  ];
  assert.equal(isDocumentFollowUpMessage("What did it say about the first function?", history), true);
});

test("does not restore document context for an unrelated self-contained question", () => {
  const history = [
    { role: "user", content: "Please analyse bug test.txt." },
    { role: "assistant", content: "The file contains two JavaScript functions." }
  ];
  assert.equal(isDocumentFollowUpMessage("What is the capital of Japan?", history), false);
});

test("does not treat an old document mention as the active topic after a Gmail exchange", () => {
  const history = [
    { role: "user", content: "Please analyse bug test.txt." },
    { role: "assistant", content: "The file contains two JavaScript functions." },
    { role: "user", content: "Create a Gmail draft." },
    { role: "assistant", content: "Your Gmail draft was created successfully." }
  ];
  assert.equal(isDocumentFollowUpMessage("Thanks for creating it.", history), false);
});
