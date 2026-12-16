const GMAIL_API="https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR_API="https://www.googleapis.com/calendar/v3/calendars/primary/events";
const MAX_RESULTS=8;
function boundedCount(v){return Number.isInteger(v)?Math.min(Math.max(v,1),MAX_RESULTS):5;}
function safeString(v,n){return typeof v==="string"?v.replace(/[\u0000-\u001f\u007f]/g," ").trim().slice(0,n):"";}
async function apiJson(response,service){
 if(!response.ok){const e=new Error(service+" API request failed.");e.code=response.status===401?"GOOGLE_API_UNAUTHORIZED":"GOOGLE_API_ERROR";throw e;}
 return response.json();
}
export async function searchGoogleMail({accessToken,query,maxResults=5,fetchImpl=fetch,signal}){
 if(typeof accessToken!=="string"||accessToken.length<10)throw Error("Google access token is unavailable.");
 const q=safeString(query,180);if(!q)throw Error("A Gmail search query is required.");
 const count=boundedCount(maxResults),listUrl=new URL(GMAIL_API+"/messages");
 listUrl.search=new URLSearchParams({q,maxResults:String(count)}).toString();
 const list=await apiJson(await fetchImpl(listUrl,{headers:{Authorization:"Bearer "+accessToken,Accept:"application/json"},signal}),"Gmail");
 const messages=Array.isArray(list.messages)?list.messages.slice(0,count):[],results=[];
 for(const item of messages){
  if(!item||typeof item.id!=="string"||item.id.length>256)continue;
  const detailUrl=new URL(GMAIL_API+"/messages/"+encodeURIComponent(item.id));
  detailUrl.search=new URLSearchParams([["format","metadata"],["metadataHeaders","From"],["metadataHeaders","Subject"],["metadataHeaders","Date"]]).toString();
  const detail=await apiJson(await fetchImpl(detailUrl,{headers:{Authorization:"Bearer "+accessToken,Accept:"application/json"},signal}),"Gmail");
  const headers=Array.isArray(detail.payload?.headers)?detail.payload.headers:[];
  const header=name=>safeString(headers.find(h=>String(h?.name||"").toLowerCase()===name.toLowerCase())?.value,240);
  const internalDate=Number(detail.internalDate);
  results.push({id:safeString(detail.id||item.id,128),threadId:safeString(detail.threadId||item.threadId,128),
   from:safeString(header("From"),160),subject:safeString(header("Subject"),160),
   date:safeString(header("Date")||(Number.isFinite(internalDate)&&internalDate>0?new Date(internalDate).toISOString():""),100),
   snippet:safeString(detail.snippet,240)});
 }
 return {service:"gmail",query:q,estimatedTotal:Number.isInteger(list.resultSizeEstimate)?list.resultSizeEstimate:results.length,messages:results};
}
export async function listGoogleCalendarEvents({accessToken,maxResults=5,fetchImpl=fetch,signal}){
 if(typeof accessToken!=="string"||accessToken.length<10)throw Error("Google access token is unavailable.");
 const now=Date.now(),start=new Date(now).toISOString(),end=new Date(now+30*86400000).toISOString();
 const count=boundedCount(maxResults),url=new URL(CALENDAR_API);
 url.search=new URLSearchParams({timeMin:start,timeMax:end,maxResults:String(count),singleEvents:"true",orderBy:"startTime"}).toString();
 const data=await apiJson(await fetchImpl(url,{headers:{Authorization:"Bearer "+accessToken,Accept:"application/json"},signal}),"Calendar");
 const events=Array.isArray(data.items)?data.items.slice(0,count):[];
 return {service:"google_calendar",timeMin:start,timeMax:end,events:events.filter(e=>e&&typeof e.id==="string").map(e=>({
  id:safeString(e.id,256),title:safeString(e.summary||"Untitled event",180),
  start:safeString(e.start?.dateTime||e.start?.date,80),end:safeString(e.end?.dateTime||e.end?.date,80),
  location:safeString(e.location,180),status:["confirmed","tentative","cancelled"].includes(e.status)?e.status:"unknown"
 }))};
}


const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const PEOPLE_API = "https://people.googleapis.com/v1/people:searchContacts";

export async function searchGoogleDriveFiles({ accessToken, query, maxResults = 5, fetchImpl = fetch, signal }) {
  if (typeof accessToken !== "string" || accessToken.length < 10) throw Error("Google access token is unavailable.");
  const term = safeString(query, 120);
  if (term.length < 2) throw Error("A Google Drive file search needs at least two characters.");
  const count = boundedCount(maxResults);
  const escaped = term.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const url = new URL(DRIVE_API);
  url.search = new URLSearchParams({
    q: "trashed = false and name contains '" + escaped + "'",
    pageSize: String(count),
    orderBy: "modifiedTime desc",
    fields: "files(id,name,mimeType,modifiedTime,webViewLink)"
  }).toString();
  const data = await apiJson(await fetchImpl(url, {
    headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" }, signal
  }), "Google Drive");
  return {
    service: "google_drive",
    query: term,
    files: (Array.isArray(data.files) ? data.files : []).slice(0, count).map(file => ({
      id: safeString(file.id, 160),
      name: safeString(file.name, 180),
      mimeType: safeString(file.mimeType, 120),
      modifiedTime: safeString(file.modifiedTime, 60),
      url: safeString(file.webViewLink, 500)
    })).filter(file => file.id && file.name)
  };
}

export async function searchGoogleContacts({ accessToken, query, maxResults = 5, fetchImpl = fetch, signal }) {
  if (typeof accessToken !== "string" || accessToken.length < 10) throw Error("Google access token is unavailable.");
  const term = safeString(query, 120);
  if (term.length < 2) throw Error("A Google Contacts search needs at least two characters.");
  const count = boundedCount(maxResults);
  const url = new URL(PEOPLE_API);
  url.search = new URLSearchParams({
    query: term,
    readMask: "names,emailAddresses,organizations",
    pageSize: String(count)
  }).toString();
  const data = await apiJson(await fetchImpl(url, {
    headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" }, signal
  }), "Google Contacts");
  return {
    service: "google_contacts",
    query: term,
    contacts: (Array.isArray(data.results) ? data.results : []).slice(0, count).map(result => {
      const person = result?.person || {};
      const name = Array.isArray(person.names) ? person.names.find(item => item?.displayName)?.displayName : "";
      const email = Array.isArray(person.emailAddresses) ? person.emailAddresses.find(item => item?.value)?.value : "";
      const organization = Array.isArray(person.organizations) ? person.organizations.find(item => item?.name)?.name : "";
      return {
        name: safeString(name, 160),
        email: safeString(email, 180),
        organization: safeString(organization, 160)
      };
    }).filter(contact => contact.name || contact.email)
  };
}
