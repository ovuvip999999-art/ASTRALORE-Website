(() => {
  if (document.getElementById("astraDesktopOrb")) return;

  const style = document.createElement("style");
  style.id = "astraDesktopOrbStyles";
  style.textContent = `
    html, body { width:100%; height:100%; min-height:100%; margin:0!important; overflow:hidden!important; background:#080914!important; }
    .astra-background, .astra-sidebar, .topbar { display:none!important; }
    .astra-app { display:none!important; width:100%!important; min-height:100%!important; height:100%!important; }
    body.astra-desktop-expanded .astra-app { display:flex!important; }
    body.astra-desktop-expanded .astra-main { width:100%; min-width:0; min-height:0; height:100vh; }
    body.astra-desktop-expanded .conversation { width:100%; max-width:none; min-height:0; padding:12px 14px 18px; }
    body.astra-desktop-expanded .welcome-screen { margin:18px auto; }
    body.astra-desktop-expanded .welcome-screen h2 { font-size:28px; }
    body.astra-desktop-expanded .suggestion-grid { grid-template-columns:1fr 1fr; }
    body.astra-desktop-expanded .composer-area { padding:10px 12px 14px; }
    body.astra-desktop-expanded .composer-note { font-size:8px; }
    #astraOrbDrag { position:fixed; top:0; left:0; width:100%; height:14px; z-index:20; -webkit-app-region:drag; }\n    #astraDesktopOrb {
      position:fixed; inset:0; width:100%; height:100%; border:0; border-radius:50%;
      display:grid; place-items:center; cursor:pointer; color:#f5edff; font-size:43px;
      background:radial-gradient(circle at 35% 28%,#f5eaff 0,#c4a4ff 8%,#8254db 30%,#39226d 58%,#100d24 76%);
      box-shadow:0 0 18px #a47bff99, inset 0 0 18px #ffffff55;
      animation:astraOrbFloat 3.2s ease-in-out infinite;
      -webkit-app-region:no-drag;
    }
    #astraDesktopOrb::before { content:""; position:absolute; inset:7px; border:1px solid #eadcff88; border-radius:50%; box-shadow:0 0 20px #b99aff88; }
    #astraDesktopOrb::after { content:""; position:absolute; inset:-5px; border:1px solid #a98aff66; border-radius:50%; animation:astraOrbPulse 2.4s ease-out infinite; }
    #astraDesktopBar {
      display:none; height:42px; flex:0 0 42px; align-items:center; justify-content:space-between;
      padding:0 12px; color:#e9ddff; background:linear-gradient(90deg,#19142d,#101426);
      border-bottom:1px solid #a98aff33; font:11px 'DM Mono',monospace; letter-spacing:2px;
      -webkit-app-region:drag;
    }
    body.astra-desktop-expanded #astraDesktopBar { display:flex; }
    #astraDesktopBar button { -webkit-app-region:no-drag; border:1px solid #a98aff55; background:#211a39; color:#eee5ff; border-radius:8px; padding:5px 9px; margin-left:6px; cursor:pointer; }
    body.astra-desktop-expanded .astra-main { display:flex; flex-direction:column; }
    body.astra-desktop-expanded .conversation { flex:1; overflow:auto; }
    @keyframes astraOrbFloat { 0%,100% { transform:scale(.96); filter:brightness(.96); } 50% { transform:scale(1.03); filter:brightness(1.16); } }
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
    bar.innerHTML = '<span>✦ ASTRA ORB</span><span><button type="button" id="astraOrbMinimize" title="Minimize">−</button><button type="button" id="astraOrbClose" title="Close">×</button></span>';
    main.prepend(bar);
    bar.querySelector("#astraOrbMinimize").addEventListener("click", () => {
      document.body.classList.remove("astra-desktop-expanded");
      orb.hidden = false;
      window.astraDesktop?.collapse();
    });
    bar.querySelector("#astraOrbClose").addEventListener("click", () => window.astraDesktop?.close());
  }
})();
