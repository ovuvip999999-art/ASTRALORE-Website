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
test("Google Drive search returns bounded file metadata only", async () => {
  const { searchGoogleDriveFiles } = await import("./google-api.mjs");
  let requestUrl;
  const result = await searchGoogleDriveFiles({ accessToken: "access-token-long-enough", query: "biology notes", maxResults: 4,
    fetchImpl: async url => { requestUrl = new URL(String(url)); return new Response(JSON.stringify({ files: [{
      id: "file-1", name: "Biology notes", mimeType: "application/pdf", modifiedTime: "2026-12-01T10:00:00Z",
      webViewLink: "https://drive.google.com/file/d/file-1/view", description: "private", owners: [{ emailAddress: "private@example.test" }]
    }] }), { status: 200 }); }
  });
  assert.equal(requestUrl.origin, "https://www.googleapis.com");
  assert.equal(requestUrl.pathname, "/drive/v3/files");
  assert.match(requestUrl.searchParams.get("q"), /name contains/);
  assert.equal(result.files[0].name, "Biology notes");
  assert.equal("description" in result.files[0], false);
  assert.equal("owners" in result.files[0], false);
});
test("Google Contacts search returns a limited contact projection", async () => {
  const { searchGoogleContacts } = await import("./google-api.mjs");
  let requestUrl;
  const result = await searchGoogleContacts({ accessToken: "access-token-long-enough", query: "teacher", maxResults: 3,
    fetchImpl: async url => { requestUrl = new URL(String(url)); return new Response(JSON.stringify({ results: [{ person: {
      names: [{ displayName: "Biology Teacher" }], emailAddresses: [{ value: "teacher@example.test" }],
      organizations: [{ name: "School" }], phoneNumbers: [{ value: "+10000000000" }]
    } }] }), { status: 200 }); }
  });
  assert.equal(requestUrl.origin, "https://people.googleapis.com");
  assert.equal(requestUrl.searchParams.get("readMask"), "names,emailAddresses,organizations");
  assert.equal(result.contacts[0].name, "Biology Teacher");
  assert.equal(result.contacts[0].email, "teacher@example.test");
  assert.equal("phoneNumbers" in result.contacts[0], false);
});