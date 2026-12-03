
/* ASTRA V15 — Dedicated AI page */
(() => {
  const form = document.getElementById("astraForm");
  const input = document.getElementById("astraInput");
  const chat = document.getElementById("astraChat");
  const welcome = document.getElementById("astraWelcome");
  const suggestions = document.getElementById("astraSuggestions");
  const status = document.getElementById("astraStatus");
  const newChat = document.getElementById("newChat");

  const API_URL = typeof window.ASTRA_API_URL === "string"
    ? window.ASTRA_API_URL.trim()
    : "";

  if (!form || !input || !chat) return;

  let history = [];
  let busy = false;

  function appendInline(parent, text) {
    const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`/g;
    const source = String(text);
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
      parent.appendChild(
        document.createTextNode(source.slice(lastIndex, match.index))
      );

      if (match[1] && match[2]) {
        try {
          const url = new URL(match[2]);

          if (url.protocol === "https:" || url.protocol === "http:") {
            const link = document.createElement("a");
            link.href = url.href;
            link.textContent = match[1];
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            parent.appendChild(link);
          } else {
            parent.appendChild(document.createTextNode(match[0]));
          }
        } catch {
          parent.appendChild(document.createTextNode(match[0]));
        }
      } else if (match[3]) {
        const strong = document.createElement("strong");
        strong.textContent = match[3];
        parent.appendChild(strong);
      } else if (match[4]) {
        const italic = document.createElement("em");
        italic.textContent = match[4];
        parent.appendChild(italic);
      } else if (match[5]) {
        const code = document.createElement("code");
        code.textContent = match[5];
        parent.appendChild(code);
      }

      lastIndex = pattern.lastIndex;
    }

    parent.appendChild(
      document.createTextNode(source.slice(lastIndex))
    );
  }

 
function renderAnswer(container, text) {
  const lines = String(text)
    .replace(/\r\n?/g, "\n")
    .split("\n");

  let list = null;
  let table = null;
  let codeLines = null;
  let codeLanguage = "";

  function resetBlocks() {
    list = null;
    table = null;
  }

  function getFence(line) {
    const normalized = line.trim().replace(/\\+(?=`)/g, "");
    const match = normalized.match(/^(`{3,}|~~~)\s*([a-zA-Z0-9_+#.-]*)\s*$/);

    return match
      ? { marker: match[1], language: match[2] || "" }
      : null;
  }

  function finishCodeBlock() {
    const wrapper = document.createElement("div");
    wrapper.className = "astra-code-block";

    const toolbar = document.createElement("div");
    toolbar.className = "astra-code-toolbar";

    const label = document.createElement("span");
    label.className = "astra-code-language";
    label.textContent = codeLanguage || "CODE";

    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "astra-copy-code";
    copyButton.textContent = "Copy code";

    const pre = document.createElement("pre");
    const code = document.createElement("code");

    code.className = codeLanguage
      ? "language-" + codeLanguage.toLowerCase().replace(/[^a-z0-9_-]/g, "")
      : "";

    const cleanCode = codeLines.join("\n")
  .replace(/\\+(?=<\/?[A-Za-z!])/g, "")
  .replace(/\\+(?=<!DOCTYPE)/gi, "")
  .replace(/\\+(?=```)/g, "")
  .replace(/&lt;/gi, "<")
  .replace(/&gt;/gi, ">")
  .replace(/&#x20;/gi, " ")
  .replace(/&#39;/gi, "'")
  .replace(/&quot;/gi, '"');

    code.textContent = cleanCode;

    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cleanCode);
        copyButton.textContent = "Copied!";
      } catch {
        copyButton.textContent = "Copy unavailable";
      }
    });

    toolbar.appendChild(label);
    toolbar.appendChild(copyButton);
    pre.appendChild(code);
    wrapper.appendChild(toolbar);
    wrapper.appendChild(pre);
    container.appendChild(wrapper);

    codeLines = null;
    codeLanguage = "";
  }

  lines.forEach(line => {
    const trimmed = line.trim();
    const fence = getFence(line);

    // Code fence detection
    if (fence) {
      resetBlocks();

      if (codeLines === null) {
        codeLines = [];
        codeLanguage = fence.language;
      } else {
        finishCodeBlock();
      }

      return;
    }

    // Preserve every line inside code blocks
    if (codeLines !== null) {
      codeLines.push(line);
      return;
    }

    if (!trimmed) {
      resetBlocks();
      return;
    }

    // Clean escaped Markdown outside code blocks
    const cleanLine = trimmed
      .replace(/\\+(?=`|<|>)/g, "")
      .replace(/^\\#/g, "#");

    const heading = cleanLine.match(/^#{1,4}\s+(.+)$/);

    if (heading) {
      resetBlocks();

      const h = document.createElement("h4");
      appendInline(h, heading[1]);
      container.appendChild(h);
      return;
    }

    if (cleanLine.includes("|")) {
      const cells = cleanLine
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map(cell => cell.trim());

      if (cells.length && cells.every(cell => /^:?-{3,}:?$/.test(cell))) {
        return;
      }

      if (cells.length > 1) {
        if (!table) {
          table = document.createElement("table");
          container.appendChild(table);
        }

        const row = document.createElement("tr");

        cells.forEach(cell => {
          const element = document.createElement("td");
          appendInline(element, cell);
          row.appendChild(element);
        });

        table.appendChild(row);
        list = null;
        return;
      }
    }

    table = null;

    const bullet = cleanLine.match(/^[-*]\s+(.+)$/);
    const numbered = cleanLine.match(/^\d+[.)]\s+(.+)$/);

    if (bullet || numbered) {
      const type = bullet ? "ul" : "ol";

      if (!list || list.tagName.toLowerCase() !== type) {
        list = document.createElement(type);
        container.appendChild(list);
      }

      const item = document.createElement("li");
      appendInline(item, (bullet || numbered)[1]);
      list.appendChild(item);
      return;
    }

    list = null;

    if (/^([-*_])\1{2,}$/.test(cleanLine)) {
      container.appendChild(document.createElement("hr"));
      return;
    }

    const paragraph = document.createElement("p");
    appendInline(paragraph, cleanLine);
    container.appendChild(paragraph);
  });

  // Handle code blocks without a closing fence
  if (codeLines !== null) {
    finishCodeBlock();
  }
}


  function addMessage(text, who) {
    const bubble = document.createElement("div");
    bubble.className = "astra-message astra-message-" + who;

    const label = document.createElement("span");
    label.className = "astra-message-label";
    label.textContent = who === "user" ? "YOU" : "ASTRA";
    bubble.appendChild(label);

    const content = document.createElement("div");
    content.className = "astra-message-content";

    if (who === "bot") {
      renderAnswer(content, text);
    } else {
      content.textContent = text;
    }

    bubble.appendChild(content);
    chat.appendChild(bubble);
    chat.scrollTop = chat.scrollHeight;

    return bubble;
  }

  async function askAstra(question, onEvent) {
    if (!API_URL) throw new Error("ASTRA's live connection is not configured.");
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "text/event-stream, application/json" },
      body: JSON.stringify({ message: question, history: history.slice(-8) })
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || "ASTRA couldn't connect. Please try again.");
    }

    if (response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "", reply = "", sources = [];
      const handleLine = line => {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) return;
        const raw = trimmed.slice(5).trim();
        if (!raw) return;
        try {
          const event = JSON.parse(raw);
          if (event.type === "error") throw new Error(event.message || "ASTRA's stream was interrupted.");
          if (event.type === "delta" && typeof event.text === "string") reply += event.text;
          if (event.type === "done" && typeof event.reply === "string") reply = event.reply;
          if (event.type === "sources" && Array.isArray(event.research?.sources)) sources = event.research.sources;
          onEvent?.(event);
        } catch (error) {
          if (error instanceof Error && /interrupted|stream/i.test(error.message)) throw error;
        }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\\n");
        buffer = lines.pop() || "";
        for (const line of lines) handleLine(line);
      }
      buffer += decoder.decode();
      if (buffer.trim()) handleLine(buffer);
      if (!reply.trim()) throw new Error("ASTRA returned an empty response. Please try again.");
      return { reply, sources };
    }

    const data = await response.json().catch(() => ({}));
    if (!data.reply || typeof data.reply !== "string") throw new Error("ASTRA returned an empty response. Please try again.");
    onEvent?.({ type: "status", message: "Answer received. Finishing display…" });
    return { reply: data.reply, sources: data.research?.sources || [] };
  }

  async function send(text) {
    const message = text.trim();
    if (!message || busy) return;

    busy = true;
    input.disabled = true;
    const sendButton = form.querySelector("button[type='submit']");
    if (sendButton) sendButton.disabled = true;
    if (welcome) welcome.hidden = true;

    addMessage(message, "user");
    input.value = "";

    const bubble = addMessage("Connecting to ASTRA…", "bot");
    bubble.classList.add("astra-message-loading");
    const content = bubble.querySelector(".astra-message-content");
    let streamedText = "";
    let rendered = false;
    const showFinal = reply => {
      if (!content || rendered) return;
      rendered = true;
      content.textContent = "";
      renderAnswer(content, reply);
      bubble.classList.remove("astra-message-loading");
      chat.scrollTop = chat.scrollHeight;
    };

    try {
      const result = await askAstra(message, event => {
        if (event.type === "status" && content) {
          content.textContent = event.message || "Working…";
          bubble.classList.add("astra-message-loading");
        } else if (event.type === "delta" && typeof event.text === "string" && content) {
          streamedText += event.text;
          content.textContent = streamedText;
          bubble.classList.remove("astra-message-loading");
          chat.scrollTop = chat.scrollHeight;
        } else if (event.type === "done") {
          showFinal(event.reply || streamedText);
        } else if (event.type === "sources" && Array.isArray(event.research?.sources) && event.research.sources.length) {
          const sourceBox = document.createElement("div");
          sourceBox.className = "astra-source-list";
          const heading = document.createElement("strong");
          heading.textContent = "SOURCES CHECKED";
          sourceBox.appendChild(heading);
          event.research.sources.forEach((source, index) => {
            try {
              const url = new URL(source.url);
              if (!["https:", "http:"].includes(url.protocol)) return;
              const link = document.createElement("a");
              link.href = url.href;
              link.target = "_blank";
              link.rel = "noopener noreferrer";
              link.textContent = (index + 1) + ". " + (source.title || url.hostname) + " ↗";
              sourceBox.appendChild(link);
            } catch {}
          });
          content?.appendChild(sourceBox);
        }
      });
      showFinal(result.reply);
      if (status) status.textContent = "ONLINE";
      history.push(
        { role: "user", content: message },
        { role: "assistant", content: result.reply }
      );
      if (history.length > 16) history.splice(0, history.length - 16);
    } catch (error) {
      if (status) status.textContent = "CONNECTION ISSUE";
      bubble.remove();
      addMessage(error.message || "Connection interrupted. Please try again.", "bot");
    } finally {
      busy = false;
      input.disabled = false;
      if (sendButton) sendButton.disabled = false;
      input.focus();
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    send(input.value);
  });

  if (suggestions) {
    suggestions.addEventListener("click", event => {
      const button = event.target.closest("button[data-prompt]");

      if (button) {
        send(button.dataset.prompt);
      }
    });
  }

  if (newChat) {
    newChat.addEventListener("click", () => {
      if (busy) return;

      history = [];
      chat.querySelectorAll(".astra-message").forEach(message => message.remove());

      if (welcome) welcome.hidden = false;

      input.value = "";
      input.focus();
    });
  }

  if (API_URL) {
    if (status) status.textContent = "READY TO CONNECT";
  } else {
    if (status) status.textContent = "OFFLINE";
  }
})();
