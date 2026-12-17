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
