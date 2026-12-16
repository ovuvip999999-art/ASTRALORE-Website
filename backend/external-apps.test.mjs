import test from "node:test";
import assert from "node:assert/strict";
import { searchMicrosoftMail, listMicrosoftCalendarEvents, searchOneDriveFiles, searchNotionPages, searchSlackMessages } from "./external-apps.mjs";

const token = "provider-access-token-12345";
test("Outlook search returns a bounded message projection", async () => {
  let url;
  const result = await searchMicrosoftMail({ accessToken: token, query: "biology", maxResults: 2, fetchImpl: async input => {
    url = new URL(String(input));
    return new Response(JSON.stringify({ value: [{ id: "m1", subject: "Biology revision", from: { emailAddress: { name: "Teacher" } },
      receivedDateTime: "2026-12-01T10:00:00Z", bodyPreview: "Review chapter 5", secretField: "private" }] }), { status: 200 });
  }});
  assert.equal(url.origin, "https://graph.microsoft.com");
  assert.equal(url.pathname, "/v1.0/me/messages");
  assert.equal(result.messages[0].subject, "Biology revision");
  assert.equal("secretField" in result.messages[0], false);
});

test("Microsoft Calendar rejects broad ranges and maps only event fields", async () => {
  await assert.rejects(() => listMicrosoftCalendarEvents({ accessToken: token, startDateTime: "2026-01-01", endDateTime: "2026-04-01" }));
  const result = await listMicrosoftCalendarEvents({ accessToken: token, startDateTime: "2026-12-01T00:00:00Z", endDateTime: "2026-12-03T00:00:00Z",
    fetchImpl: async () => new Response(JSON.stringify({ value: [{ id: "e1", subject: "Study", start: { dateTime: "2026-12-01T09:00:00" }, location: { displayName: "Library" }, secret: "x" }] }), { status: 200 })
  });
  assert.equal(result.events[0].title, "Study");
  assert.equal(result.events[0].location, "Library");
  assert.equal("secret" in result.events[0], false);
});

test("OneDrive search returns safe file metadata only", async () => {
  let url;
  const result = await searchOneDriveFiles({ accessToken: token, query: "notes", fetchImpl: async input => {
    url = new URL(String(input));
    return new Response(JSON.stringify({ value: [{ id: "f1", name: "Notes.pdf", file: { mimeType: "application/pdf" }, webUrl: "https://example.test/file", owner: "private" }] }), { status: 200 });
  }});
  assert.equal(url.origin, "https://graph.microsoft.com");
  assert.equal(result.files[0].name, "Notes.pdf");
  assert.equal("owner" in result.files[0], false);
});

test("Notion search uses versioned read-only search and safe page projection", async () => {
  let request;
  const result = await searchNotionPages({ accessToken: token, query: "biology", fetchImpl: async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ results: [{ id: "p1", object: "page", url: "https://notion.so/p1", last_edited_time: "2026-12-01",
      properties: { Name: { title: [{ plain_text: "Biology Notes" }] } }, private: "x" }] }), { status: 200 });
  }});
  assert.equal(request.url, "https://api.notion.com/v1/search");
  assert.equal(request.init.headers["Notion-Version"], "2022-06-28");
  assert.equal(result.pages[0].title, "Biology Notes");
  assert.equal("private" in result.pages[0], false);
});

test("Slack search uses the authorized user token and bounded message results", async () => {
  let url, auth;
  const result = await searchSlackMessages({ accessToken: token, query: "biology", fetchImpl: async (input, init) => {
    url = new URL(String(input)); auth = init.headers.Authorization;
    return new Response(JSON.stringify({ ok: true, messages: { matches: [{ channel: { name: "study" }, username: "Aarav", ts: "123.4",
      text: "Biology revision starts today", permalink: "https://slack.test/msg", secret: "x" }] } }), { status: 200 });
  }});
  assert.equal(url.pathname, "/api/search.messages");
  assert.equal(auth, "Bearer " + token);
  assert.equal(result.messages[0].channel, "study");
  assert.equal("secret" in result.messages[0], false);
});

test("provider API errors are surfaced as typed authorization failures", async () => {
  await assert.rejects(() => searchSlackMessages({ accessToken: token, query: "hello", fetchImpl: async () =>
    new Response(JSON.stringify({ ok: false, error: "invalid_auth" }), { status: 401 })
  }), error => error.code === "PROVIDER_UNAUTHORIZED");
});
