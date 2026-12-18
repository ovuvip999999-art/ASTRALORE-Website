function tokenize(expression) {
  if (typeof expression !== "string" || expression.length > 120) return null;
  const tokens = expression.match(/\d+(?:\.\d+)?|[()+\-*/^]/g);
  if (!tokens || tokens.join("") !== expression.replace(/\s+/g, "") || tokens.length > 80) return null;
  return tokens;
}

export function calculateExpression(expression) {
  const tokens = tokenize(expression);
  if (!tokens) return { ok: false, error: "Expression is not supported." };
  let index = 0;

  function primary() {
    const token = tokens[index++];
    if (token === "+" || token === "-") {
      const value = primary();
      return token === "-" ? -value : value;
    }
    if (token === "(") {
      const value = sum();
      if (tokens[index++] !== ")") throw new Error("Missing closing parenthesis.");
      return value;
    }
    if (!token || !/^\d+(?:\.\d+)?$/.test(token)) throw new Error("Expected a number.");
    return Number(token);
  }

  function power() {
    let value = primary();
    if (tokens[index] === "^") {
      index++;
      value = value ** power();
    }
    return value;
  }

  function product() {
    let value = power();
    while (tokens[index] === "*" || tokens[index] === "/") {
      const operator = tokens[index++];
      const right = power();
      if (operator === "/" && right === 0) throw new Error("Division by zero.");
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  }

  function sum() {
    let value = product();
    while (tokens[index] === "+" || tokens[index] === "-") {
      const operator = tokens[index++];
      const right = product();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  try {
    const result = sum();
    if (index !== tokens.length || !Number.isFinite(result) || Math.abs(result) > 1e100) {
      return { ok: false, error: "Expression is invalid or result is out of range." };
    }
    return { ok: true, expression, result };
  } catch (error) {
    return { ok: false, error: error.message === "Division by zero."
      ? error.message : "Expression is invalid." };
  }
}

export function analyzeText(text) {
  if (typeof text !== "string" || text.length > 5000) return null;
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const sentences = trimmed ? (trimmed.match(/[.!?]+(?=\s|$)/g) || []).length : 0;
  const paragraphs = trimmed ? trimmed.split(/\n\s*\n/).filter(part => part.trim()).length : 0;
  return { characters: text.length, words, sentences, paragraphs };
}
