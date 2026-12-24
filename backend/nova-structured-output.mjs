import { extractFirstJsonObject } from "./json-extraction.mjs";

export async function generateStructuredOutput({ messages, requestModel, validate = () => true, maxLength = 300000 }) {
  if (!Array.isArray(messages) || typeof requestModel !== "function" || typeof validate !== "function") throw new TypeError("Invalid structured generation configuration.");
  const first = await requestModel(messages);
  const firstText = typeof first === "string" ? first : String(first?.response ?? first?.output_text ?? "");
  const firstValue = extractFirstJsonObject(firstText, { maxLength });
  if (firstValue && validate(firstValue)) return firstValue;
  const retryMessages = [...messages,
    { role: "assistant", content: firstText.slice(0, maxLength) },
    { role: "user", content: "Your previous response did not satisfy the required schema. Return one complete corrected JSON object only, without Markdown fences or explanatory text. Follow the exact schema in the system instruction." }
  ];
  const second = await requestModel(retryMessages);
  const secondText = typeof second === "string" ? second : String(second?.response ?? second?.output_text ?? "");
  const secondValue = extractFirstJsonObject(secondText, { maxLength });
  if (secondValue && validate(secondValue)) return secondValue;
  const error = new Error("Nova model returned invalid structured output after one safe retry. No unverified changes were committed.");
  error.code = "NOVA_INVALID_STRUCTURED_RESPONSE"; error.status = 502;
  throw error;
}
