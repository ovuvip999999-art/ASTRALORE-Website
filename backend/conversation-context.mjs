const FOLLOW_UP_PATTERN = /\\b(?:same thing|same topic|same concept|that|those|these|it|them|the previous one|the second one|the first one|above|earlier|why|how so|what about|continue|go on|elaborate|simplify|make it simpler|explain it|explain that|give another example)\\b/i;

const DOCUMENT_TOPIC_PATTERN = /\\b(?:file|document|attachment|uploaded|spreadsheet|pdf|docx|csv|txt|markdown|worksheet|code snippet|attached code|bug test)\\b|[\\w .-]+\\.(?:txt|pdf|docx|doc|csv|xlsx|xls|md)\\b/i;

/**
 * A generic conversational follow-up is not enough to restore an old attachment.
 * Restore it only when the latest coherent exchange is itself about a document.
 */
export function isDocumentFollowUpMessage(message, history) {
  const text = String(message || "").trim();
  if (!text || !FOLLOW_UP_PATTERN.test(text)) return false;

  const recentExchange = Array.isArray(history)
    ? history
        .filter(item =>
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string" &&
          item.content.trim()
        )
        .slice(-2)
    : [];

  return recentExchange.some(item => DOCUMENT_TOPIC_PATTERN.test(item.content));
}
