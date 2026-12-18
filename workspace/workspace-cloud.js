(() => {
"use strict";
const $ = id => document.getElementById(id);
const status = $("cloud-status"), accountButton = $("account-btn");
const saveButton = $("cloud-save-btn"), loadButton = $("cloud-load-btn");
const dialog = $("account-dialog"), email = $("account-email"), password = $("account-password");
const message = $("account-message"), signIn = $("account-signin"), signUp = $("account-signup"), signOut = $("account-signout");
let client = null, store = null, user = null, cloudUpdatedAt = null, cloudAvailable = false, cloudReady = false, busy = false;

function formatBytes(value) {
  const mb = Number(value || 0) / 1000000;
  return mb >= 10 ? mb.toFixed(0) + " MB" : mb.toFixed(1) + " MB";
}
function setQuota(info) {
  const node = $("cloud-quota");
  if (node) node.textContent = info
    ? "Workspace backup · " + formatBytes(info.usedBytes) + " / " + formatBytes(info.limitBytes) + " · " + (info.plan === "premium" ? "Premium" : "Free")
    : "Cloud quota unavailable";
}
function formatFileBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes >= 1_000_000_000) return (bytes / 1_000_000_000).toFixed(2).replace(/[.]00$/, "") + " GB";
  if (bytes >= 1_000_000) return (bytes / 1_000_000).toFixed(1).replace(/[.]0$/, "") + " MB";
  if (bytes >= 1_000) return Math.round(bytes / 1_000) + " KB";
  return bytes + " B";
}
function setStatus(text, error = false) {
  if (status) {
    status.querySelector("span").textContent = text;
    status.dataset.error = error ? "true" : "false";
  }
  if (window.AstraLiveWorkspace) window.AstraLiveWorkspace.setStorageStatus(text);
}
function setBusy(value) {
  busy = value;
  saveButton.disabled = !user || !cloudReady || busy;
  loadButton.disabled = !user || !cloudReady || !cloudAvailable || busy;
  signIn.disabled = busy;
  signUp.disabled = busy;
  signOut.disabled = busy;
}
function showDialog() {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}
function closeDialog() {
  if (dialog.open && typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}
function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "recently" : date.toLocaleString();
}
async function refreshCloudStatus() {
  if (!user || !store) {
    cloudUpdatedAt = null;
    cloudAvailable = false;
    cloudReady = false;
    setQuota(null);
    setStatus("Local only · sign in to sync");
    if (!busy) setBusy(false);
    return;
  }
  try {
    const info = await store.getQuota();
    setQuota(info);
    const row = info.manifest;
    cloudReady = true;
    cloudAvailable = !!row;
    cloudUpdatedAt = row?.updated_at || null;
    setStatus(row
      ? "Cloud copy available · " + formatDate(row.updated_at)
      : "Signed in · no cloud copy yet");
  } catch (error) {
    cloudReady = false;
    cloudAvailable = false;
    cloudUpdatedAt = null;
    setQuota(null);
    const missingTable = /astra_live_workspaces|astra_workspace_upload_reservations|astra_user_plans|relation .* does not exist|schema cache/i.test(error.message || "");
    setStatus(missingTable
      ? "Cloud storage migration not enabled yet"
      : "Cloud status unavailable · " + (error.message || "try again"), true);
  }
  if (!busy) setBusy(false);
}
async function updateAccount(session) {
  user = session?.user || null;
  accountButton.textContent = user ? "Account · " + (user.email || "signed in") : "Sign in to ASTRA";
  signOut.hidden = !user;
  signIn.hidden = !!user;
  signUp.hidden = !!user;
  if (user) email.value = user.email || "";
  await refreshCloudStatus();
}
async function withBusy(task) {
  if (busy) return;
  setBusy(true);
  try {
    await task();
  } catch (error) {
    setStatus(error.message || "Cloud operation failed", true);
    message.textContent = error.message || "Cloud operation failed";
  } finally {
    setBusy(false);
  }
}
async function signInAccount() {
  if (!email.value.trim() || !password.value) {
    message.textContent = "Enter your email and password.";
    return;
  }
  await withBusy(async () => {
    const { data, error } = await client.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value
    });
    if (error) throw error;
    password.value = "";
    message.textContent = "Signed in. Checking your cloud workspace…";
    await updateAccount(data.session);
    closeDialog();
  });
}
async function createAccount() {
  if (!email.value.trim() || password.value.length < 8) {
    message.textContent = "Enter a valid email and a password of at least 8 characters.";
    return;
  }
  await withBusy(async () => {
    const { data, error } = await client.auth.signUp({
      email: email.value.trim(),
      password: password.value,
      options: { emailRedirectTo: window.location.origin + "/astra.html" }
    });
    if (error) throw error;
    password.value = "";
    message.textContent = data.session
      ? "Account created and signed in."
      : "Account created. Check your email, then sign in.";
    if (data.session) {
      await updateAccount(data.session);
      closeDialog();
    }
  });
}
async function saveCloud() {
  await withBusy(async () => {
    const state = window.AstraLiveWorkspace.getState();
    const row = await store.save(state, cloudUpdatedAt);
    cloudUpdatedAt = row.updated_at;
    cloudAvailable = true;
    setQuota(await store.getQuota());
    setStatus("Saved to your ASTRA account · " + formatDate(row.updated_at));
    message.textContent = "Workspace saved to your account.";
  });
}
async function loadCloud() {
  await withBusy(async () => {
    const loaded = await store.load();
    if (!loaded) {
      cloudAvailable = false;
      cloudUpdatedAt = null;
      setStatus("No cloud copy exists yet");
      alert("There is no cloud workspace to load. Use Save to cloud first.");
      return;
    }
    if (window.AstraLiveWorkspace.hasData() && !confirm("Replace this browser's current workspace with the cloud copy? Export a backup first if you want to keep both.")) return;
    window.AstraLiveWorkspace.replaceState(loaded.workspace_state);
    cloudUpdatedAt = loaded.manifest.updated_at;
    cloudAvailable = true;
    setQuota(await store.getQuota());
    setStatus("Loaded cloud copy · " + formatDate(cloudUpdatedAt));
    message.textContent = "Cloud workspace loaded on this device.";
  });
}

window.addEventListener("astra-workspace-local-change", () => {
  setStatus(user
    ? (cloudAvailable ? "Local changes · not yet saved to cloud" : "Local changes · save to cloud to create backup")
    : "Saved locally · sign in to sync");
});
accountButton.addEventListener("click", showDialog);
$("account-close").addEventListener("click", closeDialog);
signIn.addEventListener("click", signInAccount);
signUp.addEventListener("click", createAccount);
signOut.addEventListener("click", () => withBusy(async () => {
  const { error } = await client.auth.signOut();
  if (error) throw error;
  password.value = "";
  message.textContent = "Signed out.";
  await updateAccount(null);
}));
saveButton.addEventListener("click", saveCloud);
loadButton.addEventListener("click", loadCloud);
$("account-form").addEventListener("submit", event => {
  event.preventDefault();
  if (!user) void signInAccount();
});

const config = window.supabase;
const url = window.ASTRA_SUPABASE_URL;
const key = window.ASTRA_SUPABASE_ANON_KEY;
if (!config?.createClient || !url || !key || !window.AstraWorkspaceCloudStore) {
  accountButton.disabled = true;
  saveButton.disabled = true;
  loadButton.disabled = true;
  setStatus("Cloud account configuration unavailable", true);
} else {
  client = config.createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  window.ASTRASupabase = client;
  store = window.AstraWorkspaceCloudStore.create(client);
  client.auth.onAuthStateChange((_event, session) => {
    user = session?.user || null;
    accountButton.textContent = user ? "Account · " + (user.email || "signed in") : "Sign in to ASTRA";
    signOut.hidden = !user;
    signIn.hidden = !!user;
    signUp.hidden = !!user;
    if (user) email.value = user.email || "";
    setTimeout(() => { void refreshCloudStatus(); }, 0);
  });
  client.auth.getSession().then(({ data, error }) => {
    if (error) throw error;
    return updateAccount(data.session);
  }).catch(error => setStatus(error.message || "Could not read account session", true));
}
})();