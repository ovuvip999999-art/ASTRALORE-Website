const miniOrb = document.getElementById("orbButton");
const largeOrb = document.getElementById("largeOrb");
const minimize = document.getElementById("minimize");
const close = document.getElementById("close");

function expand() {
  document.body.classList.add("expanded");
  window.astraDesktop?.expand();
}
function collapse() {
  document.body.classList.remove("expanded");
  window.astraDesktop?.collapse();
}
miniOrb.addEventListener("click", expand);
largeOrb.addEventListener("click", () => {
  const hint = document.getElementById("hint");
  hint.textContent = "ASTRA desktop shell is ready. Voice and AI connection are being integrated.";
});
minimize.addEventListener("click", collapse);
close.addEventListener("click", () => window.astraDesktop?.close());
