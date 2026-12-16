const GRAPH = "https://graph.microsoft.com/v1.0";
const NOTION = "https://api.notion.com/v1";
const SLACK = "https://slack.com/api";
function text(value, max = 240) { return typeof value === "string" ? value.slice(0, max) : ""; }
function count(value, fallback = 5) { return Number.isInteger(value) ? Math.min(Math.max(value, 1), 8) : fallback; }
function token(value) {
  if (typeof value !== "string" || value.length < 10 || value.length > 16000) throw new Error("Provider access token is unavailable.");
  return value;
}
async function requestJson(url, init, label, fetchImpl) {
  const response = await fetchImpl(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error || data.ok === false) {
    const error = new Error(label + " request failed.");
    error.code = response.status === 401 ? "PROVIDER_UNAUTHORIZED" : "PROVIDER_API_ERROR";
    throw error;
  }
  return data;
}
function authHeaders(accessToken) {
  return { Authorization: "Bearer " + token(accessToken), Accept: "application/json" };
}
export async function searchMicrosoftMail({ accessToken, query, maxResults = 5, fetchImpl = fetch, signal }) {
  const term = text(query, 120).trim();
  if (term.length < 2) throw new Error("Outlook search needs at least two characters.");
  const url = new URL(GRAPH + "/me/messages");
  url.searchParams.set("$search", '"' + term.replace(/["\\]/g, " ") + '"');
  url.searchParams.set("$top", String(count(maxResults)));
  url.searchParams.set("$select", "id,subject,from,receivedDateTime,webLink,bodyPreview");
  const data = await requestJson(url, { headers: authHeaders(accessToken), signal }, "Outlook", fetchImpl);
  return { service: "outlook_mail", query: term, messages: (data.value || []).slice(0, count(maxResults)).map(item => ({
    id: text(item.id, 180), subject: text(item.subject, 240),
    from: text(item.from?.emailAddress?.name || item.from?.emailAddress?.address, 180),
    receivedAt: text(item.receivedDateTime, 60), url: text(item.webLink, 500),
    preview: text(item.bodyPreview, 320)
  })).filter(item => item.id) };
}
export async function listMicrosoftCalendarEvents({ accessToken, startDateTime, endDateTime, maxResults = 5, fetchImpl = fetch, signal }) {
  const start = typeof startDateTime === "string" ? startDateTime : new Date().toISOString();
  const end = typeof endDateTime === "string" ? endDateTime : new Date(Date.now() + 7 * 86400000).toISOString();
  if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(end) <= Date.parse(start) || Date.parse(end) - Date.parse(start) > 31 * 86400000) {
    throw new Error("Calendar range must be valid and no longer than 31 days.");
  }
  const url = new URL(GRAPH + "/me/calendarView");
  url.search = new URLSearchParams({ startDateTime: start, endDateTime: end, "$top": String(count(maxResults)),
    "$select": "id,subject,start,end,location,webLink" }).toString();
  const data = await requestJson(url, { headers: { ...authHeaders(accessToken), Prefer: 'outlook.timezone="UTC"' }, signal }, "Microsoft Calendar", fetchImpl);
  return { service: "microsoft_calendar", events: (data.value || []).slice(0, count(maxResults)).map(item => ({
    id: text(item.id, 180), title: text(item.subject, 240), start: text(item.start?.dateTime, 80),
    end: text(item.end?.dateTime, 80), location: text(item.location?.displayName, 180), url: text(item.webLink, 500)
  })).filter(item => item.id) };
}
export async function searchOneDriveFiles({ accessToken, query, maxResults = 5, fetchImpl = fetch, signal }) {
  const term = text(query, 120).trim();
  if (term.length < 2) throw new Error("OneDrive search needs at least two characters.");
  const url = new URL(GRAPH + "/me/drive/root/search(q='" + term.replace(/['\\]/g, " ") + "')");
  url.searchParams.set("$top", String(count(maxResults)));
  url.searchParams.set("$select", "id,name,mimeType,lastModifiedDateTime,webUrl");
  const data = await requestJson(url, { headers: authHeaders(accessToken), signal }, "OneDrive", fetchImpl);
  return { service: "onedrive", query: term, files: (data.value || []).slice(0, count(maxResults)).map(item => ({
    id: text(item.id, 180), name: text(item.name, 180), mimeType: text(item.file?.mimeType, 120),
    modifiedAt: text(item.lastModifiedDateTime, 60), url: text(item.webUrl, 500)
  })).filter(item => item.id && item.name) };
}
export async function searchNotionPages({ accessToken, query, maxResults = 5, fetchImpl = fetch, signal }) {
  const term = text(query, 120).trim();
  if (term.length < 2) throw new Error("Notion search needs at least two characters.");
  const data = await requestJson(NOTION + "/search", {
    method: "POST", headers: { ...authHeaders(accessToken), "Content-Type": "application/json", "Notion-Version": "2022-06-28" },
    body: JSON.stringify({ query: term, page_size: count(maxResults), sort: { direction: "descending", timestamp: "last_edited_time" } }), signal
  }, "Notion", fetchImpl);
  return { service: "notion_workspace", query: term, pages: (data.results || []).slice(0, count(maxResults)).map(item => ({
    id: text(item.id, 180), title: text((item.title || item.properties?.title?.title || item.properties?.Name?.title || []).map?.(part => part.plain_text || "").join("") || item.url, 240),
    url: text(item.url, 500), lastEditedAt: text(item.last_edited_time, 60), object: text(item.object, 30)
  })).filter(item => item.id) };
}
export async function searchSlackMessages({ accessToken, query, maxResults = 5, fetchImpl = fetch, signal }) {
  const term = text(query, 120).trim();
  if (term.length < 2) throw new Error("Slack search needs at least two characters.");
  const url = new URL(SLACK + "/search.messages");
  url.search = new URLSearchParams({ query: term, count: String(count(maxResults)), sort: "timestamp", sort_dir: "desc" }).toString();
  const data = await requestJson(url, { headers: authHeaders(accessToken), signal }, "Slack", fetchImpl);
  const matches = Array.isArray(data.messages?.matches) ? data.messages.matches : [];
  return { service: "slack_workspace", query: term, messages: matches.slice(0, count(maxResults)).map(item => ({
    channel: text(item.channel?.name, 120), user: text(item.username, 120), timestamp: text(item.ts, 40),
    text: text(item.text, 360), url: text(item.permalink, 500)
  })).filter(item => item.text || item.url) };
}
