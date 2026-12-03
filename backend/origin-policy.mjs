const ALLOWED_ORIGINS = new Set([
  "https://86d63a08.astralore-aeb.pages.dev",
  "https://feature-astra-cloud-memory.astralore-aeb.pages.dev",
  "https://ovuvip999999-art.github.io",
  "https://astralore-aeb.pages.dev",
  "https://feature-astra-local-memory.astralore-aeb.pages.dev",
  "https://feature-astra-creative-skill.astralore-aeb.pages.dev",
  "https://astralore-website.pages.dev",
  "https://feature-astra-ai-pwa-app.astralore-website.pages.dev",
  "https://feature-astra-ai-pwa-app.astralore-aeb.pages.dev",
  "http://localhost:5500",
  "http://127.0.0.1:5500"
]);

const CLOUDFLARE_PREVIEW_HOSTS = [
  /^(?:[a-f0-9]{8}|[a-z0-9]+(?:-[a-z0-9]+)*)\.astralore-aeb\.pages\.dev$/i,
  /^(?:[a-f0-9]{8}|[a-z0-9]+(?:-[a-z0-9]+)*)\.astralore-website\.pages\.dev$/i
];

export function isAllowedOrigin(origin) {
  if (typeof origin !== "string" || origin.length > 300) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "https:" &&
      parsed.origin === origin &&
      CLOUDFLARE_PREVIEW_HOSTS.some(pattern => pattern.test(parsed.hostname));
  } catch {
    return false;
  }
}
