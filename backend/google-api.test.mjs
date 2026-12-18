import test from "node:test";
import assert from "node:assert/strict";
import {searchGoogleMail,listGoogleCalendarEvents} from "./google-api.mjs";
test("Gmail returns bounded metadata and snippets without bodies",async()=>{
 const calls=[];
 const fetchImpl=async(url,init)=>{calls.push({url:String(url),init});if(calls.length===1)return new Response(JSON.stringify({resultSizeEstimate:1,messages:[{id:"m1",threadId:"t1"}]}),{status:200});
 return new Response(JSON.stringify({id:"m1",threadId:"t1",internalDate:"1760000000000",snippet:"Preview",payload:{headers:[{name:"From",value:"Teacher <teacher@example.test>"},{name:"Subject",value:"Exam schedule"},{name:"Date",value:"Mon, 1 Dec 2026"}],body:{data:"must-not-return"}}}),{status:200});};
 const result=await searchGoogleMail({accessToken:"access-token-long-enough",query:"exam schedule",maxResults:4,fetchImpl});
 assert.equal(result.messages[0].subject,"Exam schedule");assert.equal(result.messages[0].snippet,"Preview");
 assert.equal("body" in result.messages[0],false);assert.match(calls[0].url,/maxResults=4/);assert.match(calls[1].url,/format=metadata/);
 assert.ok(calls.every(c=>c.init.headers.Authorization==="Bearer access-token-long-enough"));
});
test("Gmail rejects blank queries and caps result count",async()=>{
 await assert.rejects(()=>searchGoogleMail({accessToken:"access-token-long-enough",query:" ",fetchImpl:async()=>{throw Error("must not fetch");}}));
 let url="";await searchGoogleMail({accessToken:"access-token-long-enough",query:"recent",maxResults:999,fetchImpl:async u=>{url=String(u);return new Response('{"messages":[]}',{status:200});}});
 assert.match(url,/maxResults=8/);
});
test("Calendar returns only a safe event projection",async()=>{
 let url;const result=await listGoogleCalendarEvents({accessToken:"access-token-long-enough",fetchImpl:async u=>{url=new URL(String(u));return new Response(JSON.stringify({items:[{id:"e1",summary:"Biology revision",location:"Library",start:{dateTime:"2026-12-02T10:00:00+05:30"},end:{dateTime:"2026-12-02T11:00:00+05:30"},status:"confirmed",description:"private",attendees:[{email:"x@example.test"}]}]}),{status:200});}});
 assert.equal(result.events[0].title,"Biology revision");assert.equal(result.events[0].location,"Library");
 assert.equal("description" in result.events[0],false);assert.equal("attendees" in result.events[0],false);
 assert.equal(url.searchParams.get("singleEvents"),"true");assert.equal(url.searchParams.get("orderBy"),"startTime");
});

test("Google API failures preserve only safe diagnostic codes", async () => {
  await assert.rejects(
    () => searchGoogleMail({
      accessToken: "access-token-long-enough", query: "recent",
      fetchImpl: async () => new Response(JSON.stringify({
        error: { code: 403, errors: [{ reason: "accessNotConfigured" }] }
      }), { status: 403 })
    }),
    error => error.code === "GOOGLE_API_HTTP_403" &&
      error.httpStatus === 403 && error.reason === "accessNotConfigured"
  );
});

test("unknown Google API reasons are not exposed", async () => {
  await assert.rejects(
    () => listGoogleCalendarEvents({
      accessToken: "access-token-long-enough",
      fetchImpl: async () => new Response(JSON.stringify({
        error: { errors: [{ reason: "privateInternalReason" }] }
      }), { status: 403 })
    }),
    error => error.code === "GOOGLE_API_HTTP_403" && error.reason === "unknown"
  );
});

test("Google API 401 remains refreshable", async () => {
  await assert.rejects(
    () => listGoogleCalendarEvents({
      accessToken: "access-token-long-enough",
      fetchImpl: async () => new Response("{}", { status: 401 })
    }),
    error => error.code === "GOOGLE_API_UNAUTHORIZED"
  );
});


test("creates a Gmail draft without sending it and returns metadata only", async () => {
  const { createGoogleGmailDraft } = await import("./google-api.mjs");
  let request;
  const result = await createGoogleGmailDraft({
    accessToken: "access-token-long-enough", to: "student@example.test",
    subject: "Revision notes", body: "Please review the notes.",
    fetchImpl: async (url, init) => {
      request = { url: String(url), init };
      return new Response(JSON.stringify({ id: "draft-1", message: { threadId: "thread-1" } }), { status: 200 });
    }
  });
  assert.equal(request.url, "https://gmail.googleapis.com/gmail/v1/users/me/drafts");
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers.Authorization, "Bearer access-token-long-enough");
  assert.equal(JSON.parse(request.init.body).message.raw.length > 0, true);
  assert.equal(result.status, "draft_created");
  assert.equal(result.draftId, "draft-1");
  assert.equal("sent" in result, false);
});

test("rejects invalid Gmail draft details before network access", async () => {
  const { createGoogleGmailDraft } = await import("./google-api.mjs");
  await assert.rejects(() => createGoogleGmailDraft({
    accessToken: "access-token-long-enough", to: "not-an-email",
    subject: "Hello", body: "Text", fetchImpl: async () => { throw Error("must not fetch"); }
  }));
});

test("creates a Calendar event without attendees or invitations", async () => {
  const { createGoogleCalendarEvent } = await import("./google-api.mjs");
  let request;
  const startDateTime = new Date(Date.now() + 3600000).toISOString();
  const endDateTime = new Date(Date.now() + 7200000).toISOString();
  const result = await createGoogleCalendarEvent({
    accessToken: "access-token-long-enough", summary: "Study session",
    startDateTime, endDateTime, description: "Biology revision", location: "Home",
    fetchImpl: async (url, init) => {
      request = { url: String(url), init };
      return new Response(JSON.stringify({ id: "event-1", summary: "Study session",
        start: { dateTime: startDateTime }, end: { dateTime: endDateTime }, htmlLink: "https://calendar.google.com/event" }), { status: 200 });
    }
  });
  assert.equal(request.init.method, "POST");
  const event = JSON.parse(request.init.body);
  assert.equal(event.summary, "Study session");
  assert.equal(event.attendees, undefined);
  assert.equal(result.status, "event_created");
  assert.equal(result.eventId, "event-1");
});

test("rejects invalid Calendar event requests before network access", async () => {
  const { createGoogleCalendarEvent } = await import("./google-api.mjs");
  await assert.rejects(() => createGoogleCalendarEvent({
    accessToken: "access-token-long-enough", summary: "Bad time",
    startDateTime: "tomorrow", endDateTime: "later",
    fetchImpl: async () => { throw Error("must not fetch"); }
  }));
});
