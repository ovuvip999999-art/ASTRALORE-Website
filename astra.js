
/* V17 — ASTRA assistant. Improved escaped Markdown and code rendering. */
(() => {
  "use strict";

  const launcher = document.getElementById("astraLauncher");
  const panel = document.getElementById("astraWidget");
  const close = document.getElementById("astraClose");
  const form = document.getElementById("astraForm");
  const input = document.getElementById("astraInput");
  const chat = document.getElementById("astraChat");
  const suggestions = document.getElementById("astraSuggestions");
  const status = document.querySelector(".astra-status");
  const disclaimer = document.querySelector(".astra-disclaimer");
  const nadiConsentOpen = document.getElementById("nadiConsentOpen");
  const nadiConsentDialog = document.getElementById("nadiConsentDialog");
  const nadiConsentPrompt = document.getElementById("nadiConsentPrompt");
  const nadiConsentAgree = document.getElementById("nadiConsentAgree");
  const nadiConsentConfirm = document.getElementById("nadiConsentConfirm");
  const nadiConsentCancel = document.getElementById("nadiConsentCancel");
  const nadiConsentStatus = document.getElementById("nadiConsentStatus");
  let nadiConsentPromptSnapshot = "";
  let latestNadiConsentReceipt = null;


  const API_URL = typeof window.ASTRA_API_URL === "string"
    ? window.ASTRA_API_URL.trim()
    : "";

  if (!launcher || !panel || !form || !input || !chat) return;

  const history = [];
  let busy = false;

  function openPanel() {
    panel.classList.add("is-open");
    panel.setAttribute("aria-hidden", "false");
    launcher.setAttribute("aria-expanded", "true");
    input.focus();
  }

  function closePanel() {
    panel.classList.remove("is-open");
    panel.setAttribute("aria-hidden", "true");
    launcher.setAttribute("aria-expanded", "false");
    launcher.focus();
  }

  launcher.addEventListener("click", () => {
    panel.classList.contains("is-open") ? closePanel() : openPanel();
  });

  if (close) close.addEventListener("click", closePanel);

  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && panel.classList.contains("is-open")) {
      closePanel();
    }
  });

  // Normalize line endings without altering legitimate code backslashes.
  function normalizeResponse(text) {
    return String(text)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");
  }

  function appendInline(parent, text) {
    const pattern =
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`/g;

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

  // Remove only escaping that is clearly corrupting generated HTML.
  // Other backslashes, such as \n, \d and Windows paths, are preserved.
  function cleanEscapedCode(code) {
    return String(code)
      .replace(/\\+(?=<\/?[A-Za-z!])/g, "")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&#x20;/gi, " ")
      .replace(/^(\s*)\\#/gm, "$1#");
  }


  const ARTIFACT_FORMATS = {
    html:[".html","text/html;charset=utf-8"], htm:[".html","text/html;charset=utf-8"], xhtml:[".xhtml","application/xhtml+xml;charset=utf-8"],
    css:[".css","text/css;charset=utf-8"], scss:[".scss","text/x-scss;charset=utf-8"], less:[".less","text/less;charset=utf-8"],
    js:[".js","text/javascript;charset=utf-8"], javascript:[".js","text/javascript;charset=utf-8"], mjs:[".mjs","text/javascript;charset=utf-8"], cjs:[".cjs","text/javascript;charset=utf-8"],
    ts:[".ts","text/typescript;charset=utf-8"], typescript:[".ts","text/typescript;charset=utf-8"], jsx:[".jsx","text/jsx;charset=utf-8"], tsx:[".tsx","text/tsx;charset=utf-8"],
    py:[".py","text/x-python;charset=utf-8"], python:[".py","text/x-python;charset=utf-8"], java:[".java","text/x-java-source;charset=utf-8"],
    c:[".c","text/x-c;charset=utf-8"], cpp:[".cpp","text/x-c++src;charset=utf-8"], "c++":[".cpp","text/x-c++src;charset=utf-8"],
    cs:[".cs","text/plain;charset=utf-8"], csharp:[".cs","text/plain;charset=utf-8"], go:[".go","text/plain;charset=utf-8"],
    rust:[".rs","text/plain;charset=utf-8"], rs:[".rs","text/plain;charset=utf-8"], php:[".php","text/plain;charset=utf-8"], rb:[".rb","text/plain;charset=utf-8"], ruby:[".rb","text/plain;charset=utf-8"],
    swift:[".swift","text/plain;charset=utf-8"], kt:[".kt","text/plain;charset=utf-8"], kotlin:[".kt","text/plain;charset=utf-8"], dart:[".dart","text/plain;charset=utf-8"],
    sql:[".sql","application/sql;charset=utf-8"], sh:[".sh","text/x-shellscript;charset=utf-8"], bash:[".sh","text/x-shellscript;charset=utf-8"], zsh:[".zsh","text/plain;charset=utf-8"],
    ps1:[".ps1","text/plain;charset=utf-8"], powershell:[".ps1","text/plain;charset=utf-8"], json:[".json","application/json;charset=utf-8"], jsonc:[".jsonc","application/json;charset=utf-8"],
    json5:[".json5","application/json;charset=utf-8"], xml:[".xml","application/xml;charset=utf-8"], yaml:[".yaml","application/yaml;charset=utf-8"], yml:[".yml","application/yaml;charset=utf-8"],
    toml:[".toml","application/toml;charset=utf-8"], ini:[".ini","text/plain;charset=utf-8"], csv:[".csv","text/csv;charset=utf-8"], tsv:[".tsv","text/tab-separated-values;charset=utf-8"],
    txt:[".txt","text/plain;charset=utf-8"], text:[".txt","text/plain;charset=utf-8"], md:[".md","text/markdown;charset=utf-8"], markdown:[".md","text/markdown;charset=utf-8"],
    mdx:[".mdx","text/markdown;charset=utf-8"], graphql:[".graphql","text/plain;charset=utf-8"], gql:[".graphql","text/plain;charset=utf-8"], vue:[".vue","text/plain;charset=utf-8"],
    svelte:[".svelte","text/plain;charset=utf-8"], astro:[".astro","text/plain;charset=utf-8"], svg:[".svg","image/svg+xml;charset=utf-8"], diff:[".diff","text/plain;charset=utf-8"],
    patch:[".patch","text/plain;charset=utf-8"], log:[".log","text/plain;charset=utf-8"], dockerfile:["Dockerfile","text/plain;charset=utf-8"],
    makefile:["Makefile","text/plain;charset=utf-8"], proto:[".proto","text/plain;charset=utf-8"], ipynb:[".ipynb","application/x-ipynb+json;charset=utf-8"]
  };
  function safeArtifactName(name, fallback) {
    let value = String(name || fallback || "astra-generated.txt").replace(/\\/g, "/").replace(/^\/+/, "");
    value = value.split("/").filter(part => part && part !== "." && part !== "..").join("/");
    value = value.replace(/[<>:"|?*\u0000-\u001f]/g, "_").trim();
    return value || fallback || "astra-generated.txt";
  }
  function artifactFormat(language, filename) {
    const ext = String(filename || "").split(".").pop().toLowerCase();
    const byExtension = Object.values(ARTIFACT_FORMATS).find(item => item[0].replace(".", "").toLowerCase() === ext);
    return ARTIFACT_FORMATS[String(language || "").toLowerCase()] || byExtension || [".txt", "text/plain;charset=utf-8"];
  }
  function createDownloadButton(content, filename, label = "Download file", mimeType = "text/plain;charset=utf-8") {
    const button = document.createElement("button");
    button.type = "button"; button.className = "astra-download-file";
    button.style.cssText = "margin:8px 6px 4px 0;padding:9px 13px;border:1px solid rgba(70,150,100,.55);border-radius:8px;background:#e8f5e9;color:#1b5e20;font-weight:700;cursor:pointer";
    button.textContent = label;
    button.addEventListener("click", () => {
      const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
      const link = document.createElement("a"); link.href = url;
      link.download = safeArtifactName(filename, "astra-generated.txt"); link.rel = "noopener";
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      button.textContent = "Downloaded";
      window.setTimeout(() => { button.textContent = label; }, 1800);
    });
    return button;
  }
  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  function createZipBlob(files) {
    const encoder = new TextEncoder(), localParts = [], centralParts = [];
    let offset = 0;
    files.forEach(file => {
      const name = encoder.encode(safeArtifactName(file.name, "artifact.txt"));
      const data = encoder.encode(String(file.content)), crc = crc32(data);
      const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true); lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
      local.set(name, 30); localParts.push(local, data);
      const central = new Uint8Array(46 + name.length), cv = new DataView(central.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true);
      cv.setUint16(30, 0, true); cv.setUint16(32, 0, true); cv.setUint16(34, 0, true);
      cv.setUint32(38, 0, true); cv.setUint32(42, offset, true); central.set(name, 46);
      centralParts.push(central); offset += local.length + data.length;
    });
    const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
    const end = new Uint8Array(22), ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
    return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
  }
  function createZipDownloadButton(files) {
    const button = document.createElement("button");
    button.type = "button"; button.className = "astra-download-file astra-download-zip";
    button.style.cssText = "margin:8px 6px 4px 0;padding:9px 13px;border:1px solid rgba(70,120,190,.55);border-radius:8px;background:#e8eef9;color:#173b70;font-weight:700;cursor:pointer";
    button.textContent = "Download all as ZIP";
    button.addEventListener("click", () => {
      const url = URL.createObjectURL(createZipBlob(files));
      const link = document.createElement("a"); link.href = url; link.download = "astra-project.zip";
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      button.textContent = "ZIP downloaded";
      window.setTimeout(() => { button.textContent = "Download all as ZIP"; }, 1800);
    });
    return button;
  }

  function extractHTMLDocument(text) {
    const source = normalizeResponse(text);
    const start = source.search(/<!doctype\s+html\b|<html\b/i);
    if (start < 0) return null;
    const endTag = /<\/html\s*>/ig;
    endTag.lastIndex = start;
    const match = endTag.exec(source);
    if (!match) return null;
    const html = source.slice(start, match.index + match[0].length).trim();
    if (html.length < 80 || !/<body\b/i.test(html)) return null;
    return { source: html, filename: "astra-created-website.html", mimeType: "text/html;charset=utf-8" };
  }

  function addCodeBlock(container, code, language, artifactFiles, suggestedFilename) {
    const wrapper = document.createElement("div");
    wrapper.className = "astra-code-block";

    const toolbar = document.createElement("div");
    toolbar.className = "astra-code-toolbar";

    const languageLabel = document.createElement("span");
    languageLabel.className = "astra-code-language";
    languageLabel.textContent = language || "CODE";

    const copyButton = document.createElement("button");
    copyButton.type = "button";
    copyButton.className = "astra-copy-code";
    copyButton.textContent = "Copy code";

    const pre = document.createElement("pre");
    const codeElement = document.createElement("code");

    codeElement.className = language
      ? "language-" + language.toLowerCase().replace(/[^a-z0-9_-]/g, "")
      : "";

    const cleanCode = cleanEscapedCode(code);

    // Code is rendered as text. It is never executed as HTML.
    codeElement.textContent = cleanCode;

    copyButton.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cleanCode);
        copyButton.textContent = "Copied!";

        setTimeout(() => {
          copyButton.textContent = "Copy code";
        }, 1600);
      } catch {
        copyButton.textContent = "Copy unavailable";
      }
    });

    pre.appendChild(codeElement);
    toolbar.appendChild(languageLabel);
    toolbar.appendChild(copyButton);
    const format = artifactFormat(language, suggestedFilename);
    const fallbackName = "astra-generated-" + (artifactFiles.length + 1) + format[0];
    const filename = safeArtifactName(suggestedFilename || fallbackName, fallbackName);
    artifactFiles.push({ name: filename, content: cleanCode, mimeType: format[1] });
    toolbar.appendChild(createDownloadButton(cleanCode, filename, "Download " + filename.split("/").pop(), format[1]));
    wrapper.appendChild(toolbar);
    wrapper.appendChild(pre);
    container.appendChild(wrapper);
  }

  // Recognize both normal and individually escaped Markdown fences.
  function getCodeFence(line) {
    const normalized = line.trim().replace(/\\+(\x60)/g, "$1");
    const match = normalized.match(/^(\x60{3,}|~~~)\s*([a-zA-Z0-9_+#.-]*)(?:\s+(.+?))?\s*$/);
    if (!match) return null;
    const metadata = match[3] || "";
    const named = metadata.match(/(?:filename|file|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s]+))/i);
    const filename = named ? (named[1] || named[2] || named[3]) : ((metadata.match(/[\w./-]+\.[a-z0-9]{1,12}/i) || [])[0] || "");
    return { marker: match[1], language: match[2] || "", filename };
  }

  function renderAnswer(container, text, artifactFiles) {
    const lines = normalizeResponse(text).split("\n");

    let list = null;
    let table = null;
    let codeLines = null;
    let codeLanguage = "";
    let codeMarker = "";
    let codeFilename = "";
    let pendingFilename = "";

    function resetBlocks() {
      list = null;
      table = null;
    }

    function finishCodeBlock() {
      addCodeBlock(container, codeLines.join("\n"), codeLanguage, artifactFiles, codeFilename);
      codeLines = null;
      codeLanguage = "";
      codeMarker = "";
      codeFilename = "";
    }

    lines.forEach(line => {
      const trimmed = line.trim();
      const fence = getCodeFence(line);
      const namedLine = trimmed.match(/^(?:\*\*|__|#{1,4}\s*)?([A-Za-z0-9_.\/-]+\.[A-Za-z0-9]{1,12})(?:\*\*|__)?\s*:?\s*$/);
      if (!fence && codeLines === null && namedLine) pendingFilename = namedLine[1];

      if (fence) {
        resetBlocks();

        if (codeLines === null) {
          codeLines = [];
          codeLanguage = fence.language;
          codeMarker = fence.marker;
          codeFilename = fence.filename || pendingFilename;
          pendingFilename = "";
        } else if (
          fence.marker[0] === codeMarker[0] &&
          fence.marker.length >= codeMarker.length
        ) {
          finishCodeBlock();
        } else {
          codeLines.push(line);
        }

        return;
      }

      if (codeLines !== null) {
        codeLines.push(line);
        return;
      }

      if (!trimmed) {
        resetBlocks();
        return;
      }

      const heading = trimmed.match(/^#{1,4}\s+(.+)$/);

      if (heading) {
        resetBlocks();

        const h = document.createElement("h4");
        appendInline(h, heading[1]);
        container.appendChild(h);
        return;
      }

      // Markdown table handling.
      if (trimmed.includes("|")) {
        const cells = trimmed.split("|")
          .slice(1, -1)
          .map(cell => cell.trim());

        if (cells.length) {
          if (cells.every(cell => /^:?-{3,}:?$/.test(cell))) {
            return;
          }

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

      const bullet = trimmed.match(/^[-*]\s+(.+)$/);
      const numbered = trimmed.match(/^\d+[.)]\s+(.+)$/);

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

      const paragraph = document.createElement("p");
      appendInline(paragraph, trimmed);
      container.appendChild(paragraph);
    });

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
      const artifactFiles = [];
      const htmlArtifact = extractHTMLDocument(text);
      if (htmlArtifact) {
        renderAnswer(content, normalizeResponse(text).replace(htmlArtifact.source, "\n[HTML file generated — download it below.]\n"), artifactFiles);
        artifactFiles.unshift({ name: htmlArtifact.filename, content: htmlArtifact.source, mimeType: htmlArtifact.mimeType });
      } else {
        renderAnswer(content, text, artifactFiles);
      }

      if (artifactFiles.length) {
        const artifactPanel = document.createElement("div");
        artifactPanel.className = "astra-generated-artifact";
        artifactPanel.style.cssText = "margin-top:12px;padding:12px;border:1px solid rgba(70,150,100,.45);border-radius:10px;background:rgba(70,150,100,.07)";
        const title = document.createElement("strong");
        title.textContent = artifactFiles.length === 1 ? "FILE READY" : artifactFiles.length + " PROJECT FILES READY";
        const description = document.createElement("p");
        description.textContent = artifactFiles.length === 1
          ? "Your generated file is ready to download."
          : "Each file has its own download action. You can also download the complete project as one ZIP archive.";
        artifactPanel.appendChild(title);
        artifactPanel.appendChild(description);
        if (artifactFiles.length > 1) artifactPanel.appendChild(createZipDownloadButton(artifactFiles));
        content.appendChild(artifactPanel);
      }
    } else {
      content.textContent = text;
    }

    bubble.appendChild(content);
    chat.appendChild(bubble);
    chat.scrollTop = chat.scrollHeight;
    return bubble;
  }

  async function askAstra(question) {
    if (!API_URL) {
      throw new Error("ASTRA's live connection is not configured yet.");
    }

    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        message: question,
        history: history.slice(-8)
      })
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data.error || "ASTRA couldn't connect right now. Please try again."
      );
    }

    if (!data.reply || typeof data.reply !== "string") {
      throw new Error("ASTRA returned an empty signal. Please try again.");
    }

    return data.reply;
  }

  async function send(text) {
    const message = text.trim();

    if (!message || busy) return;

    busy = true;
    input.disabled = true;

    const submitButton = form.querySelector("button[type='submit']");

    if (submitButton) {
      submitButton.disabled = true;
    }

    addMessage(message, "user");

    if (suggestions) {
      suggestions.hidden = true;
    }

    input.value = "";

    const typing = addMessage("Receiving signal...", "bot");
    typing.classList.add("astra-message-loading");

    try {
      const reply = await askAstra(message);

      typing.remove();
      addMessage(reply, "bot");

      history.push(
        { role: "user", content: message },
        { role: "assistant", content: reply }
      );

      if (history.length > 16) {
        history.splice(0, history.length - 16);
      }
    } catch (error) {
      typing.remove();

      addMessage(
        error.message || "Connection interrupted. Please try again.",
        "bot"
      );
    } finally {
      busy = false;
      input.disabled = false;

      if (submitButton) {
        submitButton.disabled = false;
      }

      input.focus();
    }
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    send(input.value);
  });

  if (nadiConsentOpen && nadiConsentDialog && nadiConsentPrompt &&
      nadiConsentAgree && nadiConsentConfirm && nadiConsentStatus) {
    nadiConsentOpen.addEventListener("click", () => {
      nadiConsentPromptSnapshot = input.value.trim();
      latestNadiConsentReceipt = null;
      nadiConsentAgree.checked = false;
      nadiConsentConfirm.disabled = true;
      nadiConsentStatus.textContent = "";
      if (!nadiConsentPromptSnapshot) {
        nadiConsentStatus.textContent = "Enter the exact prompt in the composer first.";
        nadiConsentDialog.showModal();
        return;
      }
      nadiConsentPrompt.textContent = nadiConsentPromptSnapshot;
      nadiConsentDialog.showModal();
    });

    nadiConsentAgree.addEventListener("change", () => {
      nadiConsentConfirm.disabled = !nadiConsentAgree.checked;
    });

    if (nadiConsentCancel) nadiConsentCancel.addEventListener("click", () => {
      nadiConsentDialog.close();
    });

    nadiConsentConfirm.addEventListener("click", async () => {
      if (!nadiConsentAgree.checked || !nadiConsentPromptSnapshot) return;
      if (input.value.trim() !== nadiConsentPromptSnapshot) {
        nadiConsentStatus.textContent = "The composer changed. Close this review and reopen it for the updated prompt.";
        nadiConsentConfirm.disabled = true;
        return;
      }
      if (!window.ASTRASupabase?.auth?.getSession) {
        nadiConsentStatus.textContent = "Sign in to ASTRA before issuing a consent receipt.";
        return;
      }
      nadiConsentConfirm.disabled = true;
      nadiConsentStatus.textContent = "Creating your signed, short-lived consent receipt…";
      try {
        const { data: sessionData, error: sessionError } = await window.ASTRASupabase.auth.getSession();
        if (sessionError || !sessionData?.session?.access_token) {
          throw new Error("Your ASTRA session is unavailable. Sign in again.");
        }
        const endpoint = new URL("/nadi/consent/issue", API_URL).toString();
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + sessionData.session.access_token
          },
          body: JSON.stringify({
            message: nadiConsentPromptSnapshot,
            explicitConsent: true
          })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "NADI consent receipt could not be issued.");
        if (!result.receiptEnvelope?.payload?.receiptId || result.dispatchEnabled !== false ||
            result.promptDispatched !== false) {
          throw new Error("The consent endpoint returned an invalid or unexpected result.");
        }
        latestNadiConsentReceipt = result.receiptEnvelope;
        const expires = new Date(result.expiresAt).toLocaleTimeString();
        nadiConsentStatus.textContent =
          "Signed consent receipt created · " + result.receiptEnvelope.payload.receiptId +
          " · expires " + expires + ". No prompt was sent to a community worker.";
      } catch (error) {
        nadiConsentStatus.textContent = error.message || "Consent receipt creation failed.";
        nadiConsentConfirm.disabled = !nadiConsentAgree.checked;
      }
    });
  }



  if (suggestions) {
    suggestions.addEventListener("click", event => {
      const button = event.target.closest("button[data-prompt]");

      if (button) {
        send(button.dataset.prompt);
      }
    });
  }

  if (API_URL) {
    if (status) {
      status.innerHTML = "<i></i> LIVE CONNECTION";
    }

    if (disclaimer) {
      disclaimer.textContent = "ASTRALORE AI - SESSION CONTEXT ACTIVE";
    }
  } else {
    if (status) {
      status.innerHTML = "<i></i> OFFLINE";
    }

    if (disclaimer) {
      disclaimer.textContent = "ASTRA LIVE CONNECTION NOT CONFIGURED";
    }
  }
})();
