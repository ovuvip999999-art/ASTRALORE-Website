import { analyzeProjectDiagnostics } from "./intelligent-component-diagnostics.mjs";

const CLOSERS = Object.freeze({ "(": ")", "[": "]", "{": "}" });

/**
 * Propose only deterministic, local source repairs whose exact edit is known.
 * This never generates code, executes project files, or changes the input files.
 */
export function createSafeRepairProposal(files, diagnosticId) {
  if (!Array.isArray(files) || typeof diagnosticId !== "string") return null;
  const report = analyzeProjectDiagnostics(files);
  const issue = report.diagnostics.find(item => item.id === diagnosticId);
  if (!issue) return null;
  const file = files.find(item => item && item.path === issue.path && typeof item.content === "string");
  if (!file) return null;

  let append = "";
  let description = "";

  if (issue.code === "UNTERMINATED_COMMENT") {
    append = (file.content.endsWith("\n") || !file.content ? "" : "\n") + "*/";
    description = "Close the unterminated block comment at the end of this file.";
  } else if (issue.code === "UNTERMINATED_STRING" && ["'", '"', "`"].includes(issue.delimiter)) {
    if (issue.offset < file.content.length && file.content[issue.offset] === "\\n") {
      const correctedContent = file.content.slice(0, issue.offset) + issue.delimiter + file.content.slice(issue.offset);
      return Object.freeze({
        diagnosticId: issue.id, path: file.path, code: issue.code,
        description: "Close the string before the line break that currently makes the JavaScript invalid.",
        originalContent: file.content, correctedContent, append: issue.delimiter, insertAt: issue.offset
      });
    }
    append = issue.delimiter;
    description = "Close the unterminated string or template literal at the end of this file.";
  } else if (issue.code === "UNCLOSED_DELIMITER") {
    const sameFile = report.diagnostics.filter(item => item.path === issue.path);
    if (sameFile.some(item => ["MISMATCHED_DELIMITER", "UNTERMINATED_STRING", "UNTERMINATED_COMMENT"].includes(item.code))) return null;
    const unclosed = sameFile.filter(item => item.code === "UNCLOSED_DELIMITER");
    if (!unclosed.length || unclosed.some(item => !CLOSERS[item.delimiter])) return null;
    append = unclosed.slice().sort((a, b) => b.offset - a.offset).map(item => CLOSERS[item.delimiter]).join("");
    description = "Close the unmatched delimiters in reverse opening order at the end of this file.";
  } else {
    return null;
  }

  if (!append) return null;
  const correctedContent = file.content + append;
  if (correctedContent === file.content) return null;

  return Object.freeze({
    diagnosticId: issue.id,
    path: file.path,
    code: issue.code,
    description,
    originalContent: file.content,
    correctedContent,
    append
  });
}
