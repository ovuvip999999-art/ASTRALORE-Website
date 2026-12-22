(() => {
  "use strict";

  const PREVIEW_ORIGIN = "https://astra-preview.invalid/";

  function normalizePath(path) {
    const parts = String(path || "").replace(/\\/g, "/").split("/");
    const clean = [];
    for (const part of parts) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!clean.length) return null;
        clean.pop();
      } else {
        clean.push(part);
      }
    }
    return clean.join("/");
  }

  function resolveLocalPath(reference, fromPath) {
    const raw = String(reference || "").trim();
    if (!raw || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(raw)) return null;
    try {
      const base = PREVIEW_ORIGIN + (fromPath || "index.html");
      const resolved = new URL(raw, base);
      if (resolved.origin !== new URL(PREVIEW_ORIGIN).origin) return null;
      return normalizePath(decodeURIComponent(resolved.pathname));
    } catch {
      return null;
    }
  }

  function mimeFor(path) {
    const ext = String(path).split(".").pop().toLowerCase();
    return ({ svg: "image/svg+xml", css: "text/css", js: "text/javascript", mjs: "text/javascript", txt: "text/plain" })[ext] || "application/octet-stream";
  }

  function toDataUrl(path, content) {
    const mime = mimeFor(path);
    const bytes = new TextEncoder().encode(String(content));
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return "data:" + mime + ";base64," + btoa(binary);
  }

  function buildDocument(files) {
    const rows = Array.isArray(files) ? files : [];
    const fileMap = new Map();
    for (const file of rows) {
      if (!file || typeof file.path !== "string" || typeof file.content !== "string") continue;
      const key = normalizePath(file.path);
      if (key) fileMap.set(key, file.content);
    }

    const entryPath = [...fileMap.keys()].find(path => /(?:^|\/)index\.html?$/i.test(path)) ||
      [...fileMap.keys()].find(path => /\.html?$/i.test(path));
    if (!entryPath) {
      return "<!doctype html><meta charset=utf-8><main><h1>Preview unavailable</h1><p>ASTRA could not find an HTML entry point.</p></main>";
    }

    const parsed = new DOMParser().parseFromString(fileMap.get(entryPath), "text/html");
    const diagnostics = [];
    function rewriteModuleImports(path, source, ancestry = []) {
      if (ancestry.includes(path)) throw new Error("Circular local module imports are not supported in this isolated preview: " + path);
      const chain = [...ancestry, path];
      const rewrite = (pattern, text) => text.replace(pattern, (whole, prefix, quote, specifier, suffix = "") => {
        const dependency = resolveLocalPath(specifier, path);
        if (!dependency || !fileMap.has(dependency) || !/\.(?:m?js)$/i.test(dependency)) {
          throw new Error("Module import must resolve to a local .js or .mjs file: " + specifier);
        }
        const nested = rewriteModuleImports(dependency, fileMap.get(dependency), chain);
        return prefix + quote + toDataUrl(dependency, nested) + quote + suffix;
      });
      let output = rewrite(/(\b(?:from\s*|import\s*))(["'])([^"']+)\2()/g, source);
      output = rewrite(/(\bimport\s*\(\s*)(["'])([^"']+)\2(\s*\))/g, output);
      return output;
    }

    for (const link of [...parsed.querySelectorAll('link[rel~="stylesheet"][href]')]) {
      const original = link.getAttribute("href");
      const path = resolveLocalPath(original, entryPath);
      if (!path) {
        if (!/^(?:https?:|data:|blob:|\/\/)/i.test(original || "")) link.remove();
        else { diagnostics.push("External stylesheet blocked in offline preview: " + original); link.remove(); }
        continue;
      }
      const css = fileMap.get(path);
      if (css === undefined) {
        diagnostics.push("Missing stylesheet: " + original);
        link.remove();
        continue;
      }
      const style = parsed.createElement("style");
      style.setAttribute("data-astra-source", path);
      style.textContent = css.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/gi, (match, quote, asset) => {
        if (/^(?:data:|blob:|#)/i.test(String(asset).trim())) return match;
        const assetPath = resolveLocalPath(asset, path);
        if (!assetPath || !fileMap.has(assetPath)) return "url(about:blank)";
        if (!/\.svg$/i.test(assetPath)) {
          diagnostics.push("Unsupported local CSS asset type: " + assetPath);
          return "url(about:blank)";
        }
        return "url('" + toDataUrl(assetPath, fileMap.get(assetPath)) + "')";
      });
      link.replaceWith(style);
    }

    for (const node of [...parsed.querySelectorAll("[src], [poster]")]) {
      if (node.tagName === "SCRIPT") continue;
      for (const attribute of ["src", "poster"]) {
        if (!node.hasAttribute(attribute)) continue;
        const original = node.getAttribute(attribute);
        const path = resolveLocalPath(original, entryPath);
        if (!path) continue;
        if (!fileMap.has(path)) {
          diagnostics.push("Missing local asset: " + original);
          node.removeAttribute(attribute);
        } else if (/\.svg$/i.test(path) && /^(?:img|image|source)$/i.test(node.tagName)) {
          node.setAttribute(attribute, toDataUrl(path, fileMap.get(path)));
        } else {
          diagnostics.push("Unsupported local asset type: " + path);
          node.removeAttribute(attribute);
        }
      }
    }

    const scripts = [...parsed.querySelectorAll("script")];
    for (const script of scripts) {
      if (script.hasAttribute("src")) {
        const original = script.getAttribute("src");
        const path = resolveLocalPath(original, entryPath);
        if (!path) {
          diagnostics.push("External script blocked in isolated preview: " + original);
          script.remove();
          continue;
        }
        const js = fileMap.get(path);
        if (js === undefined) {
          diagnostics.push("Missing JavaScript file: " + original);
          script.remove();
          continue;
        }
        script.removeAttribute("src");
        script.setAttribute("data-astra-source", path);
        if (script.type === "module") {
          try {
            script.textContent = rewriteModuleImports(path, js);
          } catch (error) {
            diagnostics.push("Could not bundle local JavaScript module " + path + ": " + String(error?.message || error));
            script.remove();
            continue;
          }
        } else {
          script.textContent = js;
        }
      }
      script.removeAttribute("async");
      script.removeAttribute("defer");
      script.removeAttribute("blocking");
    }

    if (parsed.body) {
      for (const script of scripts) {
        if (script.isConnected) parsed.body.appendChild(script);
      }
    }

    const csp = parsed.createElement("meta");
    csp.httpEquiv = "Content-Security-Policy";
    csp.content = "default-src 'none'; img-src data: blob:; media-src data: blob:; style-src 'unsafe-inline' data:; script-src 'unsafe-inline' data: blob:; font-src data:; connect-src 'none'; form-action 'none';";
    parsed.head.prepend(csp);

    const monitor = parsed.createElement("script");
    monitor.setAttribute("data-astra-runtime-monitor", "true");
    monitor.textContent = `
      (() => {
        const report = (kind, detail) => {
          try { parent.postMessage({ source: "ASTRA_PROJECT_PREVIEW", kind, detail: String(detail || "").slice(0, 1200) }, "*"); } catch {}
        };
        addEventListener("error", event => report("error", event.message || "Script error"));
        addEventListener("unhandledrejection", event => report("error", event.reason?.message || event.reason || "Unhandled promise rejection"));
        addEventListener("securitypolicyviolation", event => report("error", "Blocked by preview security policy (" + event.violatedDirective + "): " + event.blockedURI));
        addEventListener("DOMContentLoaded", () => report("ready", "Preview loaded. Try the controls to verify each action."));
      })();
    `;
    parsed.head.appendChild(monitor);

    if (diagnostics.length) {
      const report = parsed.createElement("script");
      report.textContent = "parent.postMessage(" + JSON.stringify({
        source: "ASTRA_PROJECT_PREVIEW", kind: "diagnostics", detail: diagnostics.slice(0, 20).join("\\n")
      }) + ", '*');";
      parsed.head.appendChild(report);
    }

    return "<!doctype html>" + parsed.documentElement.outerHTML;
  }

  window.ASTRAProjectPreviewRuntime = Object.freeze({ buildDocument, resolveLocalPath });
})();
