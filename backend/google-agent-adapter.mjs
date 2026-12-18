const MAX_QUERY = 180;
function validRecord(value) { return value && typeof value === "object" && !Array.isArray(value); }

export function registerGoogleAgentActions(registry, { handlers, enabledActions = new Set() } = {}) {
  if (!registry || typeof registry.register !== "function" ||
      typeof handlers?.gmailSearch !== "function" || typeof handlers?.calendarEvents !== "function" ||
      !(enabledActions instanceof Set)) throw new TypeError("Google agent adapter configuration is invalid.");

  registry.register({
    id: "gmail_search", appId: "google", name: "Search Gmail",
    description: "Searches the connected Gmail account and returns a bounded set of matching messages. Read-only.",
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
    permissions: ["account.read"], enabled: enabledActions.has("calendar_events"),
    sideEffect: false, connectionRequired: true, outputClassification: "private",
    validateInput(input) {
      if (!validRecord(input)) return null;
      const maxResults = Number.isInteger(input.maxResults) ? Math.min(Math.max(input.maxResults, 1), 8) : 5;
      return { maxResults };
    },
    handler: (input, context) => handlers.calendarEvents(input, context.signal)
  });
  return registry;
}
