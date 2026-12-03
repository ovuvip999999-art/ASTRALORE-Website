(() => {
  if (document.getElementById("astraDesktopOrb")) return;

  const style = document.createElement("style");
  style.id = "astraDesktopOrbStyles";
  style.textContent = `
    html, body { width:100%; height:100%; min-height:100%; margin:0!important; overflow:hidden!important; background:#080914!important; }
    .astra-background, .astra-sidebar, .topbar { display:none!important; }
    .astra-app { display:none!important; width:100%!important; min-height:100%!important; height:100%!important; }
    body.astra-desktop-expanded .astra-app { display:flex!important; }
    body.astra-desktop-expanded .astra-main { display:flex!important; flex-direction:column; width:100%; min-width:0; min-height:0; height:100vh; }
    body.astra-desktop-expanded .conversation { flex:1; width:100%; max-width:none; min-height:0; padding:20px 22px 24px; overflow:auto; }
    body.astra-desktop-expanded .welcome-screen { margin:28px auto; max-width:460px; }
    body.astra-desktop-expanded .welcome-screen h2 { font-size:32px; line-height:1.2; }
    body.astra-desktop-expanded .welcome-screen p { font-size:14px; line-height:1.65; }
    body.astra-desktop-expanded .suggestion-grid { grid-template-columns:1fr 1fr; gap:10px; }
    body.astra-desktop-expanded .composer-area { padding:14px 18px 18px; }
    body.astra-desktop-expanded .composer-note { font-size:10px; }
    body.astra-desktop-expanded .message { font-size:14px; line-height:1.65; }
    #astraOrbDrag { position:fixed; top:0; left:0; width:100%; height:14px; z-index:20; -webkit-app-region:drag; }
    #astraDesktopOrb {
      position:fixed; inset:0; width:100%; height:100%; border:0; border-radius:50%;
      display:grid; place-items:center; cursor:pointer; color:#f8f1ff; font-size:60px; font-weight:300;
      background:
        radial-gradient(circle at 34% 26%,#ffffff 0,#e8d7ff 5%,#c3a0ff 13%,#895ce8 34%,#47277f 59%,#17102e 79%);
      box-shadow:0 0 24px #a47bffbb, 0 0 58px #7546d866, inset 0 0 22px #ffffff66, inset 0 -12px 24px #090615aa;
      animation:astraOrbFloat 3.2s ease-in-out infinite;
      -webkit-app-region:no-drag;
    }
    #astraDesktopOrb::before { content:""; position:absolute; inset:11px; border:1px solid #eadcffaa; border-radius:50%; box-shadow:0 0 24px #b99aff99, inset 0 0 16px #ffffff22; }
    #astraDesktopOrb::after { content:""; position:absolute; inset:-7px; border:1px solid #b99aff77; border-radius:50%; animation:astraOrbPulse 2.4s ease-out infinite; }
    #astraDesktopBar {
      display:none; height:48px; flex:0 0 48px; align-items:center; justify-content:space-between;
      padding:0 16px; color:#e9ddff; background:linear-gradient(90deg,#19142d,#101426);
      border-bottom:1px solid #a98aff44; font:12px 'DM Mono',monospace; letter-spacing:2px;
      -webkit-app-region:drag;
    }
    body.astra-desktop-expanded #astraDesktopBar { display:flex; }
    #astraDesktopBar button { -webkit-app-region:no-drag; border:1px solid #a98aff66; background:#211a39; color:#eee5ff; border-radius:9px; min-width:34px; min-height:30px; padding:5px 10px; margin-left:8px; font-size:17px; cursor:pointer; }
    #astraDesktopBar button:hover { background:#39265e; }
    @keyframes astraOrbFloat { 0%,100% { transform:scale(.97); filter:brightness(.98); } 50% { transform:scale(1.025); filter:brightness(1.16); } }
    @keyframes astraOrbPulse { 0% { transform:scale(.94); opacity:.7; } 100% { transform:scale(1.35); opacity:0; } }
    @media (prefers-reduced-motion:reduce) { #astraDesktopOrb, #astraDesktopOrb::after { animation:none!important; } }
  `;
  document.head.appendChild(style);

  const dragStrip = document.createElement("div");
  dragStrip.id = "astraOrbDrag";
  dragStrip.setAttribute("aria-hidden", "true");
  document.body.appendChild(dragStrip);

  const orb = document.createElement("button");
  orb.id = "astraDesktopOrb";
  orb.type = "button";
  orb.title = "Open ASTRA";
  orb.setAttribute("aria-label", "Open ASTRA");
  orb.textContent = "✦";
  orb.addEventListener("click", () => {
    document.body.classList.add("astra-desktop-expanded");
    orb.hidden = true;
    window.astraDesktop?.expand();
  });
  document.body.appendChild(orb);

  const main = document.querySelector(".astra-main");
  if (main) {
    const bar = document.createElement("div");
    bar.id = "astraDesktopBar";
    bar.innerHTML = '<span>✦ ASTRA ORB</span><span><button type="button" id="astraOrbMinimize" title="Minimize" aria-label="Minimize">−</button><button type="button" id="astraOrbClose" title="Close" aria-label="Close">×</button></span>';
    main.prepend(bar);
    bar.querySelector("#astraOrbMinimize").addEventListener("click", () => {
      document.body.classList.remove("astra-desktop-expanded");
      orb.hidden = false;
      window.astraDesktop?.collapse();
    });
    bar.querySelector("#astraOrbClose").addEventListener("click", () => window.astraDesktop?.close());
  }
})();
