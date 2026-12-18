const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const MAX_RESULTS = 8;

function boundedCount(value) {
  return Number.isInteger(value) ? Math.min(Math.max(value, 1), MAX_RESULTS) : 5;
}

function safeString(value, limit) {
  return typeof value === 'string'
    ? value.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, limit)
    : '';
}

const SAFE_GOOGLE_REASONS = new Set([
  'accessNotConfigured', 'insufficientPermissions', 'authError',
  'dailyLimitExceeded', 'userRateLimitExceeded', 'rateLimitExceeded',
  'quotaExceeded', 'backendError', 'notFound', 'forbidden'
]);

async function apiJson(response, service) {
  if (!response.ok) {
    let payload = {};
    try { payload = await response.json(); } catch {}
    const apiError = payload && payload.error && typeof payload.error === 'object' ? payload.error : {};
    const errors = Array.isArray(apiError.errors) ? apiError.errors : [];
    const rawReason = (errors.find(item => item && typeof item.reason === 'string') || {}).reason ||
      (typeof apiError.status === 'string' ? apiError.status : '');
    const reason = SAFE_GOOGLE_REASONS.has(rawReason) ? rawReason : 'unknown';
    const error = new Error(service + ' API request failed.');
    error.code = response.status === 401 ? 'GOOGLE_API_UNAUTHORIZED' : 'GOOGLE_API_HTTP_' + response.status;
    error.httpStatus = response.status;
    error.reason = reason;
    throw error;
  }
  return response.json();
}

export async function searchGoogleMail({ accessToken, query, maxResults = 5, fetchImpl = fetch }) {
  if (typeof accessToken !== 'string' || accessToken.length < 10) throw new Error('Google access token is unavailable.');
  const q = safeString(query, 180);
  if (!q) throw new Error('A Gmail search query is required.');
  const count = boundedCount(maxResults);
  const listUrl = new URL(GMAIL_API + '/messages');
  listUrl.search = new URLSearchParams({ q: q, maxResults: String(count) }).toString();
  const listResponse = await fetchImpl(listUrl, {
    headers: { 'Authorization': 'Bearer ' + accessToken, 'Accept': 'application/json' }
  });
  const list = await apiJson(listResponse, 'Gmail');
  const messages = Array.isArray(list.messages) ? list.messages.slice(0, count) : [];
  const results = [];
  for (const item of messages) {
    if (!item || typeof item.id !== 'string' || item.id.length > 256) continue;
    const detailUrl = new URL(GMAIL_API + '/messages/' + encodeURIComponent(item.id));
    detailUrl.search = new URLSearchParams([
      ['format', 'metadata'], ['metadataHeaders', 'From'],
      ['metadataHeaders', 'Subject'], ['metadataHeaders', 'Date']
    ]).toString();
    const detailResponse = await fetchImpl(detailUrl, {
      headers: { 'Authorization': 'Bearer ' + accessToken, 'Accept': 'application/json' }
    });
    const detail = await apiJson(detailResponse, 'Gmail');
    const headers = Array.isArray(detail.payload && detail.payload.headers) ? detail.payload.headers : [];
    const header = name => safeString(
      (headers.find(item => String(item && item.name || '').toLowerCase() === name.toLowerCase()) || {}).value, 240
    );
    const internalDate = Number(detail.internalDate);
    results.push({
      id: safeString(detail.id || item.id, 128),
      threadId: safeString(detail.threadId || item.threadId, 128),
      from: safeString(header('From'), 160),
      subject: safeString(header('Subject'), 160),
      date: safeString(header('Date') || (Number.isFinite(internalDate) && internalDate > 0
        ? new Date(internalDate).toISOString() : ''), 100),
      snippet: safeString(detail.snippet, 240)
    });
  }
  return {
    service: 'gmail', query: q,
    estimatedTotal: Number.isInteger(list.resultSizeEstimate) ? list.resultSizeEstimate : results.length,
    messages: results
  };
}

export async function listGoogleCalendarEvents({ accessToken, maxResults = 5, fetchImpl = fetch }) {
  if (typeof accessToken !== 'string' || accessToken.length < 10) throw new Error('Google access token is unavailable.');
  const now = Date.now();
  const start = new Date(now).toISOString();
  const end = new Date(now + 30 * 86400000).toISOString();
  const count = boundedCount(maxResults);
  const url = new URL(CALENDAR_API);
  url.search = new URLSearchParams({
    timeMin: start, timeMax: end, maxResults: String(count),
    singleEvents: 'true', orderBy: 'startTime'
  }).toString();
  const response = await fetchImpl(url, {
    headers: { 'Authorization': 'Bearer ' + accessToken, 'Accept': 'application/json' }
  });
  const data = await apiJson(response, 'Calendar');
  const events = Array.isArray(data.items) ? data.items.slice(0, count) : [];
  return {
    service: 'google_calendar', timeMin: start, timeMax: end,
    events: events.filter(item => item && typeof item.id === 'string').map(item => ({
      id: safeString(item.id, 256),
      title: safeString(item.summary || 'Untitled event', 180),
      start: safeString(item.start && (item.start.dateTime || item.start.date), 80),
      end: safeString(item.end && (item.end.dateTime || item.end.date), 80),
      location: safeString(item.location, 180),
      status: ['confirmed', 'tentative', 'cancelled'].includes(item.status) ? item.status : 'unknown'
    }))
  };
}


function base64UrlUtf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function createGoogleGmailDraft({ accessToken, to, subject, body, fetchImpl = fetch, signal }) {
  if (typeof accessToken !== "string" || accessToken.length < 10) throw new Error("Google access token is unavailable.");
  const recipient = safeString(to, 254), title = safeString(subject, 180);
  const messageBody = typeof body === "string" ? body.replace(/\r\n?/g, "\n").slice(0, 8000) : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || !title || !messageBody.trim() || /[\r\n]/.test(title)) {
    throw new Error("Gmail draft details are invalid.");
  }
  const mime = ["To: " + recipient, "Subject: " + title, "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit", "", messageBody].join("\r\n");
  const response = await fetchImpl(GMAIL_API + "/drafts", {
    method: "POST",
    headers: { Authorization: "Bearer " + accessToken, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ message: { raw: base64UrlUtf8(mime) } }),
    ...(signal ? { signal } : {})
  });
  const data = await apiJson(response, "Gmail");
  if (typeof data.id !== "string" || !data.id) throw new Error("Gmail did not confirm draft creation.");
  return { service: "gmail", status: "draft_created", draftId: safeString(data.id, 256),
    threadId: safeString(data.message && data.message.threadId, 256), recipient, subject: title };
}

export async function createGoogleCalendarEvent({
  accessToken, summary, startDateTime, endDateTime, description = "", location = "",
  fetchImpl = fetch, signal
}) {
  if (typeof accessToken !== "string" || accessToken.length < 10) throw new Error("Google access token is unavailable.");
  const title = safeString(summary, 180), start = safeString(startDateTime, 64), end = safeString(endDateTime, 64);
  const details = safeString(description, 2000), place = safeString(location, 200);
  const zonedIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
  const startMs = Date.parse(start), endMs = Date.parse(end);
  if (!title || !zonedIso.test(start) || !zonedIso.test(end) || !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) || startMs <= Date.now() || endMs <= startMs ||
      startMs > Date.now() + 365 * 86400000 || endMs - startMs > 12 * 3600000) {
    throw new Error("Calendar event details are invalid or outside the allowed time range.");
  }
  const event = { summary: title, start: { dateTime: start }, end: { dateTime: end } };
  if (details) event.description = details;
  if (place) event.location = place;
  const response = await fetchImpl(CALENDAR_API, {
    method: "POST",
    headers: { Authorization: "Bearer " + accessToken, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(event), ...(signal ? { signal } : {})
  });
  const data = await apiJson(response, "Calendar");
  if (typeof data.id !== "string" || !data.id) throw new Error("Google Calendar did not confirm event creation.");
  return { service: "google_calendar", status: "event_created", eventId: safeString(data.id, 256),
    title, start: safeString(data.start && data.start.dateTime, 64),
    end: safeString(data.end && data.end.dateTime, 64), htmlLink: safeString(data.htmlLink, 500) };
}
