const MAX_PROMPT_LENGTH = 2000;

const CATEGORIES = [
  { id: "restaurant", terms: ["restaurant", "cafe", "coffee shop", "bakery", "food", "menu"], label: "Restaurant" },
  { id: "portfolio", terms: ["portfolio", "photographer", "designer", "artist", "personal website"], label: "Portfolio" },
  { id: "ecommerce", terms: ["ecommerce", "e-commerce", "online store", "shop", "products", "shopping"], label: "Online store" },
  { id: "saas", terms: ["saas", "software", "app", "platform", "dashboard", "subscription"], label: "Software" },
  { id: "agency", terms: ["agency", "consultancy", "consulting", "services", "studio"], label: "Agency" },
  { id: "blog", terms: ["blog", "news", "articles", "magazine"], label: "Blog" }
];

const PAGE_RULES = [
  { id: "about", terms: ["about", "our story", "team", "who we are"], title: "About" },
  { id: "services", terms: ["service", "services", "what we do", "solutions"], title: "Services" },
  { id: "products", terms: ["product", "products", "shop", "store", "catalog"], title: "Products" },
  { id: "pricing", terms: ["pricing", "plans", "subscription", "packages"], title: "Pricing" },
  { id: "menu", terms: ["menu", "dishes", "food", "drinks"], title: "Menu" },
  { id: "gallery", terms: ["gallery", "portfolio", "work", "projects"], title: "Gallery" },
  { id: "blog", terms: ["blog", "articles", "news", "updates"], title: "Journal" },
  { id: "contact", terms: ["contact", "get in touch", "enquiry", "inquiry", "booking", "book"], title: "Contact" },
  { id: "faq", terms: ["faq", "frequently asked", "questions"], title: "FAQ" }
];

const THEMES = {
  modern: { background: "#0d1117", surface: "#151d27", text: "#f2f5f8", muted: "#a7b2c0", accent: "#a8c8ee", accentText: "#101a27" },
  warm: { background: "#17120f", surface: "#241b16", text: "#fff5e9", muted: "#c5b4a2", accent: "#e7b77c", accentText: "#24170c" },
  light: { background: "#f5f6f2", surface: "#ffffff", text: "#17211d", muted: "#65736b", accent: "#276b55", accentText: "#ffffff" },
  bold: { background: "#11101b", surface: "#201b31", text: "#f8f5ff", muted: "#b8aecb", accent: "#c2a5ff", accentText: "#211638" }
};

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

function includesAny(text, terms) {
  return terms.some(term => text.includes(term));
}

function titleCase(value) {
  return value.replace(/\b[a-z]/g, char => char.toUpperCase());
}

function inferCategory(text) {
  return CATEGORIES.find(category => includesAny(text, category.terms))?.id || "business";
}

function inferTheme(text) {
  if (includesAny(text, ["light", "bright", "white", "minimal", "clean"])) return "light";
  if (includesAny(text, ["warm", "earthy", "natural", "organic", "cozy"])) return "warm";
  if (includesAny(text, ["bold", "vibrant", "creative", "colorful", "purple"])) return "bold";
  return "modern";
}

function inferPages(text, category) {
  const selected = PAGE_RULES.filter(rule => includesAny(text, rule.terms)).map(rule => rule.id);
  const defaults = category === "restaurant" ? ["menu", "about", "contact"]
    : category === "portfolio" ? ["gallery", "about", "contact"]
    : category === "ecommerce" ? ["products", "about", "contact"]
    : category === "saas" ? ["features", "pricing", "about", "contact"]
    : category === "blog" ? ["blog", "about", "contact"]
    : ["services", "about", "contact"];
  const pages = [...new Set([...defaults, ...selected])].filter(id => id !== "features" || category === "saas");
  return ["index", ...pages].slice(0, 8);
}

function inferName(description, category) {
  const named = description.match(/\b(?:for|called|named)\s+["']?([a-z0-9][a-z0-9 &'’-]{1,42})/i);
  if (named) {
    const cleaned = named[1].split(/\b(?:with|that|which|and|including|featuring)\b/i)[0].trim().replace(/[.,!?]+$/, "");
    if (cleaned.length >= 2) return titleCase(cleaned);
  }
  return ({ restaurant: "The Local Table", portfolio: "Creative Portfolio", ecommerce: "Everyday Goods", saas: "Northstar", agency: "Northstar Studio", blog: "The Journal", business: "Northstar Studio" })[category];
}

function pageContent(page, category, siteName) {
  const data = {
    index: ["Make your next move.", "A considered digital experience built around your goals.", "Explore what we do"],
    about: ["A little about us.", "Good work starts with a clear point of view, thoughtful details and people who care.", "Our approach"],
    services: ["Thoughtful work. Real outcomes.", "A focused set of services designed to make the complicated feel simple.", "Explore services"],
    products: ["Find your next favorite.", "Explore a considered collection, made to be useful, beautiful and easy to choose.", "Browse collection"],
    pricing: ["Simple plans. Clear value.", "Choose the level of support that fits what you are building.", "Compare plans"],
    menu: ["Made fresh. Served with care.", "Explore the menu, discover seasonal favorites and find something you'll love.", "View today's menu"],
    gallery: ["Selected work and ideas.", "A collection of projects, experiments and details worth sharing.", "Explore the work"],
    blog: ["Ideas worth your time.", "Notes, guides and perspectives from people who care about doing things well.", "Read the journal"],
    contact: ["Let's make something happen.", "Tell us a little about what you need. We will take it from there.", "Start a conversation"],
    faq: ["A few helpful answers.", "Quick answers to the questions people ask us most often.", "Find an answer"]
  };
  const fallback = ["A better way to move forward.", "A clear, welcoming place to discover what makes this work different.", "Learn more"];
  return data[page] || fallback;
}

function renderCards(category) {
  const items = category === "restaurant" ? ["Seasonal favorites", "Made with care", "Something sweet"]
    : category === "portfolio" ? ["Selected projects", "Creative direction", "Recent experiments"]
    : category === "ecommerce" ? ["Everyday essentials", "Thoughtful details", "Customer favorites"]
    : ["Clear strategy", "Thoughtful execution", "Built to grow"];
  return items.map((item, index) => `<article class="card"><span class="card-index">0${index + 1}</span><h3>${escapeHtml(item)}</h3><p>Thoughtfully created with quality, clarity and attention to detail.</p></article>`).join("");
}

function renderPage(path, spec) {
  const page = path === "index.html" ? "index" : path.replace(/\.html$/, "");
  const [headline, description, action] = pageContent(page, spec.category, spec.name);
  const nav = spec.pages.map(id => `<a href="${id === "index" ? "index.html" : id + ".html"}"${id === page ? ' aria-current="page"' : ""}>${escapeHtml(id === "index" ? "Home" : titleCase(id))}</a>`).join("");
  const body = page === "contact"
    ? '<form class="contact-form" id="contact-form"><label>Your name<input name="name" autocomplete="name" required></label><label>Email address<input name="email" type="email" autocomplete="email" required></label><label>How can we help?<textarea name="message" rows="4" required></textarea></label><button class="button" type="submit">Send message</button><p class="form-status" id="form-status" role="status">Demo form: no message is sent to a server.</p></form>'
    : `<div class="cards">${renderCards(spec.category)}</div>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${escapeHtml(page === "index" ? spec.name : titleCase(page) + " · " + spec.name)}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <header class="site-header"><a class="wordmark" href="index.html">${escapeHtml(spec.name)}</a><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button><nav id="site-nav" class="site-nav">${nav}</nav></header>
  <main>
    <section class="hero"><p class="eyebrow">${escapeHtml(spec.label)} · ${page === "index" ? "WELCOME" : escapeHtml(titleCase(page))}</p><h1>${escapeHtml(headline)}</h1><p class="hero-copy">${escapeHtml(description)}</p><a class="button" href="${page === "index" ? (spec.pages.includes("contact") ? "contact.html" : "about.html") : "index.html"}">${escapeHtml(action)}</a></section>
    <section class="content"><div class="section-heading"><p class="eyebrow">THE DETAILS</p><h2>${page === "index" ? "Made for what comes next." : escapeHtml(titleCase(page))}</h2></div>${body}</section>
  </main>
  <footer class="site-footer"><span>© <span data-year></span> ${escapeHtml(spec.name)}</span><span>Built with ASTRALORE Studio</span></footer>
  <script src="app.js"></script>
</body>
</html>`;
}

function renderStyles(theme) {
  return `:root{color-scheme:${theme.background.startsWith("#f") ? "light" : "dark"};--bg:${theme.background};--surface:${theme.surface};--text:${theme.text};--muted:${theme.muted};--accent:${theme.accent};--accent-text:${theme.accentText};font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);line-height:1.6}.site-header{max-width:1160px;margin:auto;padding:22px 6vw;display:flex;align-items:center;justify-content:space-between;gap:20px}.wordmark{font-size:18px;font-weight:800;letter-spacing:-.04em;color:var(--text);text-decoration:none}.site-nav{display:flex;gap:22px;flex-wrap:wrap}.site-nav a{color:var(--muted);text-decoration:none;font-size:13px}.site-nav a[aria-current=page],.site-nav a:hover{color:var(--text)}.menu-toggle{display:none}.hero{max-width:1160px;margin:50px auto 0;padding:90px 6vw 105px;background:radial-gradient(ellipse at 78% 20%,color-mix(in srgb,var(--accent) 24%,transparent),transparent 48%)}.eyebrow{font:11px ui-monospace,monospace;letter-spacing:.18em;color:var(--accent);text-transform:uppercase}.hero h1{max-width:820px;margin:20px 0;font-size:clamp(46px,8vw,92px);line-height:.99;letter-spacing:-.065em}.hero-copy{max-width:620px;color:var(--muted);font-size:18px}.button{display:inline-flex;margin-top:20px;padding:12px 19px;border-radius:7px;background:var(--accent);color:var(--accent-text);text-decoration:none;font-weight:750;border:0;cursor:pointer}.content{max-width:1160px;margin:auto;padding:40px 6vw 100px}.section-heading h2{font-size:clamp(28px,4vw,44px);letter-spacing:-.04em}.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.card{padding:26px;border:1px solid color-mix(in srgb,var(--muted) 28%,transparent);border-radius:12px;background:var(--surface)}.card-index{color:var(--accent);font:12px ui-monospace,monospace}.card h3{margin:22px 0 8px}.card p,.form-status{color:var(--muted);font-size:14px}.contact-form{max-width:560px;display:grid;gap:16px}.contact-form label{display:grid;gap:7px;color:var(--muted);font-size:13px}.contact-form input,.contact-form textarea{width:100%;padding:12px;border:1px solid color-mix(in srgb,var(--muted) 35%,transparent);border-radius:7px;background:var(--surface);color:var(--text);font:inherit}.site-footer{border-top:1px solid color-mix(in srgb,var(--muted) 24%,transparent);padding:24px 6vw;display:flex;justify-content:space-between;gap:12px;color:var(--muted);font-size:12px}.form-status{margin:0}.menu-toggle{border:1px solid color-mix(in srgb,var(--muted) 35%,transparent);border-radius:7px;padding:8px 12px;background:var(--surface);color:var(--text)}@media(max-width:680px){.site-header{flex-wrap:wrap}.menu-toggle{display:block}.site-nav{display:none;width:100%;flex-direction:column;gap:12px}.site-nav.open{display:flex}.hero{margin-top:12px;padding-top:70px}.cards{grid-template-columns:1fr}.site-footer{flex-direction:column}}`;
}

function renderScript() {
  return `document.querySelectorAll("[data-year]").forEach(node=>node.textContent=String(new Date().getFullYear()));
const toggle=document.querySelector(".menu-toggle");
const nav=document.querySelector(".site-nav");
toggle?.addEventListener("click",()=>{const open=nav?.classList.toggle("open")||false;toggle.setAttribute("aria-expanded",String(open));});
document.querySelector("#contact-form")?.addEventListener("submit",event=>{event.preventDefault();const status=document.querySelector("#form-status");if(status)status.textContent="Thanks. This demo form is not connected to a messaging service.";event.currentTarget.reset();});`;
}

export function createWebsiteProject(description, options = {}) {
  if (typeof description !== "string" || description.trim().length < 12) {
    throw new Error("Describe your website in at least 12 characters.");
  }
  if (description.length > MAX_PROMPT_LENGTH) throw new Error("Website description must be 2,000 characters or fewer.");
  const text = description.trim().toLowerCase();
  const category = inferCategory(text);
  const themeId = options.theme && THEMES[options.theme] ? options.theme : inferTheme(text);
  const name = String(options.name || inferName(description, category)).trim().slice(0, 60) || "My Website";
  const pages = inferPages(text, category);
  const spec = { name, category, label: CATEGORIES.find(item => item.id === category)?.label || "Business website", theme: themeId, pages };
  const files = [
    { path: "index.html", kind: "text", content: renderPage("index.html", spec) },
    ...pages.filter(page => page !== "index").map(page => ({ path: page + ".html", kind: "text", content: renderPage(page + ".html", spec) })),
    { path: "styles.css", kind: "text", content: renderStyles(THEMES[themeId]) },
    { path: "app.js", kind: "text", content: renderScript() },
    { path: "README.md", kind: "text", content: `# ${name}\n\nGenerated locally by ASTRALORE Describe & Build.\n\n- Type: ${spec.label}\n- Pages: ${pages.map(page => page === "index" ? "Home" : titleCase(page)).join(", ")}\n- Theme: ${themeId}\n\nOpen \`index.html\` in a browser or import this project into ASTRALORE Studio.\n\nThis is a static starter. Contact forms are demo-only and no backend, payment, booking or external service is connected.\n` }
  ];
  return { name, spec, summary: `Created a ${spec.label.toLowerCase()} starter with ${pages.length} pages and a ${themeId} theme. All files are editable and stored locally.`, files };
}

export const websiteGeneratorLimits = Object.freeze({ maxPromptLength: MAX_PROMPT_LENGTH, maxPages: 8, runtime: "static-html-css-js", networkRequired: false, aiRequired: false });
