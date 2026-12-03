const orb = document.getElementById("orbButton");
let moveMode = false;
let pressTimer = null;
let dragging = false;
let pointerDown = false;
let startPoint = null;

function sendPoint(event, channel) {
  window.astraDesktop?.[channel]({ x: event.screenX, y: event.screenY });
}

function beginDrag(event) {
  if (!pointerDown || dragging) return;
  dragging = true;
  orb.classList.add("dragging");
  sendPoint(event, "dragStart");
}

orb.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;
  pointerDown = true;
  startPoint = { x: event.screenX, y: event.screenY };
  orb.setPointerCapture(event.pointerId);

  if (moveMode) {
    beginDrag(event);
    return;
  }

  pressTimer = setTimeout(() => beginDrag(event), 380);
});

orb.addEventListener("pointermove", (event) => {
  if (!pointerDown) return;
  if (dragging) {
    sendPoint(event, "dragMove");
    return;
  }
  if (startPoint && (Math.abs(event.screenX - startPoint.x) > 8 || Math.abs(event.screenY - startPoint.y) > 8)) {
    clearTimeout(pressTimer);
    pressTimer = null;
  }
});

function endPointer() {
  pointerDown = false;
  clearTimeout(pressTimer);
  pressTimer = null;
  if (dragging) window.astraDesktop?.dragEnd();
  dragging = false;
  startPoint = null;
  orb.classList.remove("dragging");
}

orb.addEventListener("pointerup", endPointer);
orb.addEventListener("pointercancel", endPointer);
orb.addEventListener("lostpointercapture", endPointer);

orb.addEventListener("dblclick", (event) => {
  event.preventDefault();
  moveMode = !moveMode;
  orb.classList.toggle("move-mode", moveMode);
  orb.title = moveMode ? "Move mode on — drag the orb. Double-click to finish." : "Hold and drag, or double-click to move.";
});
