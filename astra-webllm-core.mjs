export const MAX_HISTORY_MESSAGES = 12;
export const MAX_MESSAGE_CHARS = 12000;

export function chooseBrowserModel(modelList = []) {
  const records = Array.isArray(modelList) ? modelList.filter(item =>
    item && typeof item.model_id === "string" && item.model_id.trim()
  ) : [];
  const instruct = records.filter(item => /instruct|chat/i.test(item.model_id));
  const small = instruct.filter(item => /(?:0\\.5|1\\.0|1\\.1|1\\.5|2\\.0|3\\.0)B/i.test(item.model_id));
  const pool = small.length ? small : instruct;
  if (!pool.length) throw new Error("WebLLM has no compatible instruction model in its prebuilt model list.");
  const score = item => {
    const id = item.model_id;
    return (/(?:Qwen)/i.test(id) ? 0 : 100) +
      (/(?:0\\.5B)/i.test(id) ? 0 : /(?:1\\.0|1\\.1)B/i.test(id) ? 10 : /1\\.5B/i.test(id) ? 20 : /2\\.0B/i.test(id) ? 30 : 50) +
      (/(?:q4f16|q4f32)/i.test(id) ? 0 : 5);
  };
  return [...pool].sort((a,b) => score(a)-score(b))[0].model_id;
}

export function buildBrowserChatMessages(history, question) {
  const prior = Array.isArray(history) ? history.slice(-MAX_HISTORY_MESSAGES) : [];
  const messages = prior
    .filter(item => item && (item.role === "user" || item.role === "assistant"))
    .map(item => ({
      role: item.role,
      content: String(item.content || "").slice(0, MAX_MESSAGE_CHARS)
    }))
    .filter(item => item.content.trim());
  messages.push({ role: "user", content: String(question || "").slice(0, MAX_MESSAGE_CHARS) });
  return messages;
}
