const APP_ORIGIN = "https://astralore-aeb.pages.dev";

function isAllowedAppUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === APP_ORIGIN;
  } catch {
    return false;
  }
}

function isSafeExternalUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

module.exports = { APP_ORIGIN, isAllowedAppUrl, isSafeExternalUrl };
