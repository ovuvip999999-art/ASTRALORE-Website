const MAX_QUERY = 180;
function validRecord(value) { return value && typeof value === "object" && !Array.isArray(value); }

export function registerGoogleAgentActions(registry, { handlers, enabledActions = new Set() } = {}) {
  if (!registry || typeof registry.register !== "function" ||
      typeof handlers?.gmailSearch !== "function" || typeof handlers?.calendarEvents !== "function" ||
      !(enabledActions instanceof Set) ||
      (enabledActions.has("gmail_create_draft") && typeof handlers?.gmailCreateDraft !== "function") ||
      (enabledActions.has("calendar_create_event") && typeof handlers?.calendarCreateEvent !== "function")) {
    throw new TypeError("Google agent adapter configuration is invalid.");
  }

  registry.register({
    id: "gmail_search", appId: "google", name: "Search Gmail",
    description: "Searches the connected Gmail account and returns a bounded set of matching messages. Read-only.",
    inputDescription: '{"query":"string (required)","maxResults":"integer 1-8 (optional)"}',
    permissions: ["account.read"], enabled: enabledActions.has("gmail_search"),
    sideEffect: false, connectionRequired: true, outputClassification: "private",
    validateInput(input) {
      if (!validRecord(input) || typeof input.query !== "string") return null;
      const query = input.query.trim().slice(0, MAX_QUERY);
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return query ? { query, maxResults } : null;
    },
    handler: (input, context) => handlers.gmailSearch(input, context.signal)
  });

  registry.register({
    id: "calendar_events", appId: "google", name: "Read Google Calendar",
    description: "Reads upcoming events from the connected primary Google Calendar. Read-only.",
    inputDescription: '{"maxResults":"integer 1-8 (optional)"}',
    permissions: ["account.read"], enabled: enabledActions.has("calendar_events"),
    sideEffect: false, connectionRequired: true, outputClassification: "private",
    validateInput(input) {
      if (!validRecord(input)) return null;
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return { maxResults };
    },
    handler: (input, context) => handlers.calendarEvents(input, context.signal)
  });

  registry.register({
    id: "gmail_create_draft", appId: "google", name: "Create Gmail draft",
    description: "Creates a draft in the connected Gmail account. It does not send the email. Requires explicit approval.",
    inputDescription: '{"to":"recipient email (required)","subject":"string (required)","body":"string (required)"}',
    permissions: ["account.write"], enabled: enabledActions.has("gmail_create_draft"),
    sideEffect: true, connectionRequired: true, outputClassification: "private",
    validateInput(input) {
      if (!validRecord(input) || typeof input.to !== "string" || typeof input.subject !== "string" || typeof input.body !== "string") return null;
      const to = input.to.trim().slice(0, 254), subject = input.subject.trim().slice(0, 180), body = input.body.slice(0, 8000);
      return to && subject && body.trim() ? { to, subject, body } : null;
    },
    handler: (input, context) => handlers.gmailCreateDraft(input, context.signal)
  });
  registry.register({
    id: "calendar_create_event", appId: "google", name: "Create Calendar event",
    description: "Creates an event in the connected primary Google Calendar without inviting guests. Requires explicit approval.",
    inputDescription: '{"summary":"event title (required)","startDateTime":"ISO-8601 datetime with timezone (required)","endDateTime":"ISO-8601 datetime with timezone (required)","description":"string (optional)","location":"string (optional)"}',
    permissions: ["account.write"], enabled: enabledActions.has("calendar_create_event"),
    sideEffect: true, connectionRequired: true, outputClassification: "private",
    validateInput(input) {
      if (!validRecord(input) || typeof input.summary !== "string" || typeof input.startDateTime !== "string" || typeof input.endDateTime !== "string") return null;
      const summary = input.summary.trim().slice(0, 180), startDateTime = input.startDateTime.trim().slice(0, 64);
      const endDateTime = input.endDateTime.trim().slice(0, 64);
      const description = typeof input.description === "string" ? input.description.slice(0, 2000) : "";
      const location = typeof input.location === "string" ? input.location.slice(0, 200) : "";
      return summary && startDateTime && endDateTime ? { summary, startDateTime, endDateTime, description, location } : null;
    },
    handler: (input, context) => handlers.calendarCreateEvent(input, context.signal)
  });
  return registry;
}
