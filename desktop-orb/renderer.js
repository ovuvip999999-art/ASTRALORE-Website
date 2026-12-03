const orb = document.getElementById("orbButton");
const shell = document.getElementById("shell");
const authView = document.getElementById("authView");
const chatView = document.getElementById("chatView");
const authForm = document.getElementById("authForm");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const authStatus = document.getElementById("authStatus");
const chatForm = document.getElementById("chatForm");
const messageInput = document.getElementById("message");
const messages = document.getElementById("messages");
const connectionLabel = document.getElementById("connectionLabel");
let moveMode = false, pressTimer = null, dragging = false, pointerDown = false, startPoint = null;
let suppressNextClick = false, busy = false;

function sendPoint(event, channel) { window.astraDesktop?.[channel]({ x: event.screenX, y: event.screenY }); }
function beginDrag(event) {
  if (!pointerDown || dragging) return;
  dragging = true; suppressNextClick = true; orb.classList.add("dragging");
  sendPoint(event, "dragStart");
}
orb.addEventListener("pointerdown", event => {
  if (event.button !== 0) return;
  pointerDown = true; startPoint = { x: event.screenX, y: event.screenY }; orb.setPointerCapture(event.pointerId);
  if (moveMode) { beginDrag(event); return; }
  pressTimer = setTimeout(() => beginDrag(event), 380);
});
orb.addEventListener("pointermove", event => {
  if (!pointerDown) return;
  if (dragging) { sendPoint(event, "dragMove"); return; }
  if (startPoint && (Math.abs(event.screenX-startPoint.x)>8 || Math.abs(event.screenY-startPoint.y)>8)) { clearTimeout(pressTimer); pressTimer=null; }
});
function endPointer() {
  pointerDown=false; clearTimeout(pressTimer); pressTimer=null;
  if(dragging) window.astraDesktop?.dragEnd();
  dragging=false; startPoint=null; orb.classList.remove("dragging");
}
orb.addEventListener("pointerup", endPointer);
orb.addEventListener("pointercancel", endPointer);
orb.addEventListener("lostpointercapture", endPointer);
orb.addEventListener("click", async () => {
  if (suppressNextClick) { suppressNextClick=false; return; }
  shell.hidden=false; orb.hidden=true; window.astraDesktop?.expand();
  await refreshStatus();
  if (authView.hidden) messageInput.focus(); else emailInput.focus();
});
orb.addEventListener("dblclick", event => {
  event.preventDefault(); moveMode=!moveMode; orb.classList.toggle("move-mode",moveMode);
});
function addMessage(text, who) {
  const item=document.createElement("div"); item.className="message "+who;
  const label=document.createElement("small"); label.textContent=who==="user"?"YOU":"ASTRA";
  const content=document.createElement("div"); content.textContent=text;
  item.append(label,content); messages.append(item); messages.scrollTop=messages.scrollHeight;
}
function setConnected(connected,email="") {
  authView.hidden=connected; chatView.hidden=!connected;
  document.getElementById("signOut").hidden=!connected;
  connectionLabel.textContent=connected ? "CONNECTED · "+email : "ACCOUNT CONNECTION";
}
async function refreshStatus() {
  try { const status=await window.astraDesktop.status(); setConnected(status.connected,status.email); }
  catch { setConnected(false); }
}
document.getElementById("collapse").addEventListener("click",()=>{
  shell.hidden=true; orb.hidden=false; window.astraDesktop?.collapse();
});
document.getElementById("signOut").addEventListener("click",async()=>{
  await window.astraDesktop.signOut(); messages.replaceChildren(); setConnected(false); authStatus.textContent="Signed out.";
});
authForm.addEventListener("submit",async event=>{
  event.preventDefault(); authStatus.textContent="Connecting securely…";
  const button=authForm.querySelector("button"); button.disabled=true;
  try {
    const result=await window.astraDesktop.signIn({email:emailInput.value,password:passwordInput.value});
    passwordInput.value=""; setConnected(true,result.email); messageInput.focus();
  } catch(error) { authStatus.textContent=error.message||"Sign-in failed."; }
  finally { button.disabled=false; }
});
chatForm.addEventListener("submit",async event=>{
  event.preventDefault(); const text=messageInput.value.trim(); if(!text||busy)return;
  busy=true; messageInput.value=""; addMessage(text,"user");
  const waiting=document.createElement("div"); waiting.className="message bot"; waiting.textContent="ASTRA is thinking…"; messages.append(waiting);
  try { const result=await window.astraDesktop.send(text); waiting.remove(); addMessage(result.reply,"bot"); }
  catch(error) { waiting.remove(); addMessage(error.message||"Connection interrupted.","bot"); }
  finally { busy=false; messageInput.focus(); }
});
