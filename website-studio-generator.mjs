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
  { id: "about", terms: ["about", "our story", "team", "who we are"] },
  { id: "services", terms: ["service", "services", "what we do", "solutions"] },
  { id: "products", terms: ["product", "products", "shop", "store", "catalog"] },
  { id: "pricing", terms: ["pricing", "plans", "subscription", "packages"] },
  { id: "menu", terms: ["menu", "dishes", "food", "drinks"] },
  { id: "gallery", terms: ["gallery", "portfolio", "work", "projects"] },
  { id: "blog", terms: ["blog", "articles", "news", "updates"] },
  { id: "contact", terms: ["contact", "get in touch", "enquiry", "inquiry", "booking", "book"] },
  { id: "faq", terms: ["faq", "frequently asked", "questions"] }
];

const THEMES = {
  modern: { background: "#101513", surface: "#19211d", surfaceAlt: "#222c26", text: "#f4f5ef", muted: "#a9b5aa", accent: "#b8d7b0", accentText: "#142016", line: "#344238", glow: "#789f7b" },
  warm: { background: "#f4eee4", surface: "#fffaf2", surfaceAlt: "#e9dfd1", text: "#29231d", muted: "#75695d", accent: "#a85e3f", accentText: "#fffaf2", line: "#d8cabb", glow: "#d59a6c" },
  light: { background: "#f5f7f4", surface: "#ffffff", surfaceAlt: "#e9efeb", text: "#18251f", muted: "#65756c", accent: "#267457", accentText: "#ffffff", line: "#d9e2dc", glow: "#8bb7a1" },
  bold: { background: "#17191e", surface: "#22262e", surfaceAlt: "#2c313b", text: "#f7f5f0", muted: "#b0b5bf", accent: "#ff795e", accentText: "#24120e", line: "#3a414d", glow: "#ff795e" }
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

function hashText(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function inferCategory(text) {
  return CATEGORIES.find(category => includesAny(text, category.terms))?.id || "business";
}

function inferTheme(text) {
  if (includesAny(text, ["light", "bright", "white", "minimal", "clean", "airy"])) return "light";
  if (includesAny(text, ["warm", "earthy", "natural", "organic", "cozy", "rustic"])) return "warm";
  if (includesAny(text, ["bold", "vibrant", "creative", "colorful", "coral", "playful"])) return "bold";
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
  return ["index", ...new Set([...defaults, ...selected].filter(id => id !== "features" || category === "saas"))].slice(0, 8);
}

function inferName(description, category) {
  const named = description.match(/\b(?:for|called|named)\s+["']?([a-z0-9][a-z0-9 &'’-]{1,42})/i);
  if (named) {
    const cleaned = named[1].split(/\b(?:with|that|which|and|including|featuring)\b/i)[0].trim().replace(/[.,!?]+$/, "");
    if (cleaned.length >= 2) return titleCase(cleaned);
  }
  return ({ restaurant: "The Local Table", portfolio: "Creative Portfolio", ecommerce: "Everyday Goods", saas: "Northstar", agency: "Northstar Studio", blog: "The Journal", business: "Northstar Studio" })[category];
}

function getCopy(page, category) {
  const copy = {
    restaurant: {
      index: ["A table worth gathering around.", "Seasonal ingredients, generous hospitality and memorable moments. Welcome to your new favourite place.", "Explore the menu"],
      menu: ["Good food. No shortcuts.", "A thoughtful menu shaped by the season, local ingredients and a little curiosity.", "Discover the menu"],
      about: ["Rooted in good things.", "We believe the best experiences begin with genuine care, beautiful ingredients and time well spent.", "Our story"],
      gallery: ["A taste of the atmosphere.", "A few moments from the kitchen, the table and everything in between.", "View the gallery"],
      contact: ["Come on in.", "We would love to welcome you. Find us, get in touch or plan your next visit.", "Plan a visit"]
    },
    portfolio: {
      index: ["Ideas made visible.", "Independent creative work, thoughtful collaborations and a point of view shaped by curiosity.", "Explore selected work"],
      gallery: ["Selected work, thoughtfully made.", "A collection of visual stories, experiments and collaborations.", "Explore projects"],
      about: ["A little about the practice.", "A curious, detail-led creative practice focused on making meaningful work.", "Get to know me"],
      contact: ["Have something in mind?", "For collaborations, commissions and interesting conversations, I would love to hear from you.", "Start a conversation"]
    },
    ecommerce: {
      index: ["Everyday, considered.", "Useful things. Beautiful details. A carefully selected collection made to fit your life.", "Shop the collection"],
      products: ["Find something you will love.", "Explore the collection and discover considered essentials for everyday living.", "Browse products"],
      about: ["Less, but better.", "We select useful, enduring pieces and believe good design should earn its place.", "Our philosophy"],
      contact: ["We are here to help.", "Questions about an order or product? Our team is happy to help.", "Contact support"]
    },
    saas: {
      index: ["Make room for better work.", "A clearer, calmer way to bring your team's ideas, projects and progress together.", "Explore the platform"],
      services: ["Everything in one clear view.", "A focused set of tools that helps your team spend less time coordinating and more time creating.", "Explore features"],
      pricing: ["Straightforward plans.", "Choose a plan that fits your team today, with room to grow tomorrow.", "Compare plans"],
      about: ["Built around the way teams work.", "We make useful software for people who want clarity, momentum and fewer distractions.", "Our approach"]
    },
    blog: {
      index: ["Curiosity, collected.", "Ideas, useful perspectives and stories for people who like to keep learning.", "Read the latest"],
      blog: ["The latest thinking.", "Notes, guides and perspectives worth taking a little time over.", "Explore articles"],
      about: ["A publication for the curious.", "Independent ideas and thoughtful stories, made to inform and inspire.", "About the journal"]
    },
    agency: {
      index: ["Make your next move matter.", "Clear thinking, considered design and purposeful work for ambitious teams.", "See how we work"],
      services: ["Good strategy. Better execution.", "From the first question to the final detail, we turn complex challenges into meaningful progress.", "Explore services"],
      about: ["Small details. Bigger picture.", "A collaborative team bringing strategy, craft and care to every challenge.", "Meet the studio"]
    },
    business: {
      index: ["A better way to move forward.", "Thoughtful service, clear communication and work built around what matters to you.", "Discover what we do"],
      services: ["Practical help. Thoughtful work.", "A focused range of services, delivered with care and attention to detail.", "Explore services"],
      about: ["People first. Always.", "We bring experience, care and a straightforward approach to every project.", "Our story"]
    }
  };
  const fallback = ["A little more of what matters.", "Discover the people, ideas and details that make this experience different.", "Learn more"];
  return (copy[category] && copy[category][page]) || fallback;
}

function getCards(category, page) {
  const data = {
    restaurant: page === "menu" ? [["01", "From the kitchen", "Seasonal plates made with ingredients at their best."], ["02", "Something to share", "A generous selection for the middle of the table."], ["03", "A sweet finish", "A little something to make the moment last."]] : [["01", "Seasonal ingredients", "Fresh, thoughtful ingredients chosen with care."], ["02", "Made with care", "A welcoming experience in every detail."], ["03", "Gather around", "Good food is even better when shared."]],
    portfolio: [["01", "Art direction", "Distinctive visual systems with a clear point of view."], ["02", "Digital experiences", "Useful, expressive work designed for real people."], ["03", "Selected experiments", "New ideas, explorations and work in progress."]],
    ecommerce: [["01", "Everyday essentials", "Useful pieces chosen to make daily life better."], ["02", "Thoughtful details", "Considered materials, forms and finishes."], ["03", "Made to last", "A collection selected for lasting value."]],
    saas: [["01", "See the whole picture", "Bring priorities, progress and people into one shared view."], ["02", "Move with focus", "Keep important work clear and easy to act on."], ["03", "Grow with confidence", "Build repeatable ways of working as your team grows."]],
    blog: [["01", "Fresh perspectives", "Ideas that challenge assumptions and open new doors."], ["02", "Practical guides", "Useful knowledge you can put into practice."], ["03", "Stories and interviews", "Learn from the people doing thoughtful work."]],
    agency: [["01", "Strategy", "Find the signal, define the opportunity and make a plan."], ["02", "Design", "Create clear, compelling experiences with purpose."], ["03", "Delivery", "Turn good ideas into work that makes a difference."]],
    business: [["01", "A clear plan", "Understand what matters and decide what comes next."], ["02", "Careful delivery", "Thoughtful work with quality built into every step."], ["03", "Ongoing support", "A dependable partner as your needs evolve."]]
  };
  return data[category] || data.business;
}

function renderCards(category, page) {
  return getCards(category, page).map(item => '<article class="feature-card"><span class="card-number">' + item[0] + '</span><h3>' + escapeHtml(item[1]) + '</h3><p>' + escapeHtml(item[2]) + '</p><span class="card-arrow" aria-hidden="true">↗</span></article>').join("");
}


function renderCategoryHome(spec) {
  const name = escapeHtml(spec.name);
  const contact = spec.pages.includes("contact") ? "contact.html" : "about.html";
  const about = spec.pages.includes("about") ? "about.html" : contact;
  const target = spec.category === "restaurant" ? (spec.pages.includes("menu") ? "menu.html" : contact)
    : spec.category === "ecommerce" ? (spec.pages.includes("products") ? "products.html" : contact)
    : spec.category === "portfolio" ? (spec.pages.includes("gallery") ? "gallery.html" : about)
    : spec.category === "saas" && spec.pages.includes("pricing") ? "pricing.html" : contact;
  const copy = getCopy("index", spec.category);
  const label = escapeHtml(spec.label.toUpperCase());
  if (spec.category === "restaurant") return '<div class="restaurant-home"><section class="restaurant-hero"><p class="eyebrow">EST. WITH CARE / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + target + '">Explore the menu ↗</a><div class="restaurant-plate" aria-hidden="true"><span>✳</span><small>FRESH · LOCAL · SEASONAL</small></div></section><section class="restaurant-menu"><div><p class="eyebrow">FROM OUR KITCHEN</p><h2>A menu with a sense of place.</h2><p>Seasonal favourites, made for sharing and savouring.</p></div><div class="menu-lines"><article><b>Something fresh</b><i>Seasonal selection</i></article><article><b>Something generous</b><i>Made to share</i></article><article><b>Something sweet</b><i>A lovely finish</i></article></div></section><section class="restaurant-story"><h2>Good food tastes better together.</h2><a class="button" href="' + about + '">Our story ↗</a></section></div>';
  if (spec.category === "portfolio") return '<div class="portfolio-home"><section class="portfolio-hero"><p class="eyebrow">INDEPENDENT CREATIVE PRACTICE / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><div class="portfolio-intro"><p>' + escapeHtml(copy[1]) + '</p><a class="text-link" href="' + target + '">Explore selected work ↓</a></div><div class="portfolio-orbit" aria-hidden="true"><span>CREATE<br>WITH<br>INTENT</span></div></section><section class="portfolio-work"><div class="portfolio-section-head"><span>01 / SELECTED PROJECTS</span><a href="' + target + '">View all work ↗</a></div><div class="project-mosaic"><a class="project-tile project-tile-a" href="' + target + '"><span>01 — ART DIRECTION</span><strong>Shape<br>and form.</strong></a><a class="project-tile project-tile-b" href="' + target + '"><span>02 — DIGITAL</span><strong>New<br>perspectives.</strong></a><a class="project-tile project-tile-c" href="' + target + '"><span>03 — EXPERIMENT</span><strong>Ideas in<br>motion.</strong></a></div></section><section class="portfolio-about"><p class="eyebrow">02 / THE PRACTICE</p><h2>Thoughtful work starts with better questions.</h2><a class="text-link" href="' + about + '">More about the practice ↗</a></section></div>';
  if (spec.category === "ecommerce") return '<div class="shop-home"><section class="shop-hero"><div class="shop-hero-copy"><p class="eyebrow">THE CONSIDERED COLLECTION / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + target + '">Shop the collection ↗</a></div><div class="shop-product-stage"><div class="shop-product product-one">FORM<small>OBJECT 01</small></div><div class="shop-product product-two">01</div><span class="shop-stage-note">NEW SEASON / 2027</span></div></section><section class="shop-categories"><div class="section-heading"><div><p class="eyebrow">FIND YOUR SOMETHING</p><h2>Explore the collection.</h2></div></div><div class="shop-category-grid"><a href="' + target + '"><span>01</span><b>Everyday objects</b><i>Useful by nature ↗</i></a><a href="' + target + '"><span>02</span><b>Home & living</b><i>Make space feel yours ↗</i></a><a href="' + target + '"><span>03</span><b>New arrivals</b><i>Just landed ↗</i></a></div></section><section class="shop-promise"><h2>Buy fewer things. Choose them well.</h2><a class="text-link" href="' + about + '">Our philosophy ↗</a></section></div>';
  if (spec.category === "saas") return '<div class="saas-home"><section class="saas-hero"><div class="saas-copy"><p class="eyebrow">A CLEARER WAY TO WORK / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + target + '">Get started ↗</a><div class="saas-proof"><span>BUILT FOR FOCUS</span><span>MADE TO SCALE</span><span>LESS FRICTION</span></div></div><div class="saas-dashboard"><div class="dash-top">WORKSPACE / OVERVIEW <i>•••</i></div><div class="dash-welcome">Good morning, team.</div><div class="dash-metrics"><div><small>PROJECTS</small><b>12</b></div><div><small>IN PROGRESS</small><b>08</b></div></div><div class="dash-bars"><span></span><span></span><span></span><span></span></div><div class="dash-bottom">YOUR WORK, IN ONE PLACE ↗</div></div></section><section class="saas-features"><p class="eyebrow">A BETTER WORKFLOW</p><h2>Clarity at every step.</h2><div class="saas-feature-list"><article><span>01</span><h3>Bring it together</h3><p>Keep important work and context connected.</p></article><article><span>02</span><h3>Know what matters</h3><p>See priorities clearly and decide with confidence.</p></article><article><span>03</span><h3>Keep momentum</h3><p>A calmer path from plan to progress.</p></article></div></section><section class="saas-bottom"><h2>Better work starts here.</h2><a class="button" href="' + target + '">Explore the platform ↗</a></section></div>';
  if (spec.category === "blog") return '<div class="journal-home"><section class="journal-masthead"><p class="eyebrow">INDEPENDENT IDEAS / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p></section><section class="journal-feature"><div class="journal-feature-art"><span>THE<br>BIG<br>IDEA.</span><small>FEATURED STORY / 01</small></div><article><p class="eyebrow">PERSPECTIVE · 8 MIN READ</p><h2>Why the most interesting ideas begin with curiosity.</h2><p>A thoughtful starting point for exploring new perspectives.</p><a class="text-link" href="' + target + '">Read the story ↗</a></article></section><section class="journal-latest"><div class="portfolio-section-head"><span>THE LATEST / 03 STORIES</span><a href="' + target + '">All stories ↗</a></div><div class="journal-list"><article><span>01 / NOTES</span><b>Small observations, bigger ideas.</b><i>5 min read ↗</i></article><article><span>02 / GUIDE</span><b>A practical guide to seeing things differently.</b><i>7 min read ↗</i></article><article><span>03 / PEOPLE</span><b>Conversations with curious minds.</b><i>4 min read ↗</i></article></div></section></div>';
  return '<div class="agency-home"><section class="agency-hero"><div><p class="eyebrow">STRATEGY · DESIGN · DELIVERY / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + contact + '">Start a conversation ↗</a></div><div class="agency-monogram" aria-hidden="true"><span>' + name.slice(0,1) + '</span><small>THOUGHTFUL WORK / EST. 2027</small></div></section><section class="agency-services"><div><p class="eyebrow">WHAT WE DO</p><h2>From the first question to the final detail.</h2></div><div class="agency-service-list"><a href="' + target + '"><span>01</span><b>Strategy & direction</b><i>↗</i></a><a href="' + target + '"><span>02</span><b>Design & experience</b><i>↗</i></a><a href="' + target + '"><span>03</span><b>Build & delivery</b><i>↗</i></a></div></section><section class="agency-note"><h2>Let's make the next thing matter.</h2><a class="text-link" href="' + contact + '">Tell us what you're thinking ↗</a></section></div>';
}

function renderPage(path, spec) {
  const page = path === "index.html" ? "index" : path.replace(/\.html$/, "");
  const copy = getCopy(page, spec.category);
  const nav = spec.pages.map(id => '<a href="' + (id === "index" ? "index.html" : id + ".html") + '"' + (id === page ? ' aria-current="page"' : "") + '>' + escapeHtml(id === "index" ? "Home" : titleCase(id)) + '</a>').join("");
  const isHome = page === "index";
  const body = page === "contact"
    ? '<form class="contact-form" id="contact-form"><label>Your name<input name="name" autocomplete="name" required></label><label>Email address<input name="email" type="email" autocomplete="email" required></label><label>How can we help?<textarea name="message" rows="4" required></textarea></label><button class="button" type="submit">Send message <span aria-hidden="true">↗</span></button><p class="form-status" id="form-status" role="status">Demo form: no message is sent to a server.</p></form>'
    : '<div class="feature-grid">' + renderCards(spec.category, page) + '</div>';
  const visual = spec.layout === "split"
    ? '<div class="hero-art hero-art-' + spec.category + '" aria-hidden="true"><div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div><div class="art-core"><span>' + escapeHtml(spec.name.slice(0, 1).toUpperCase()) + '</span></div><div class="art-caption">' + escapeHtml(spec.label) + '<i> / 0' + (spec.variant + 1) + '</i></div></div>'
    : '<div class="hero-stamp" aria-hidden="true"><span>' + escapeHtml(spec.name.slice(0, 1).toUpperCase()) + '</span><small>MADE WITH INTENTION</small></div>';
  const stats = spec.category === "portfolio"
    ? [["01", "Curiosity", "A starting point for every project"], ["02", "Collaboration", "Better ideas, made together"], ["03", "Craft", "Care in every detail"]]
    : [["01", "Thoughtful", "Every detail has a reason"], ["02", "Purposeful", "Made around what matters"], ["03", "Human", "Designed for real people"]];
  const extra = isHome ? renderCategoryHome(spec) : '<section class="content"><div class="section-heading"><div><p class="eyebrow">A CLOSER LOOK</p><h2>' + escapeHtml(page === "about" ? "What guides us." : "The details matter.") + '</h2></div><span class="section-index">01 — 03</span></div>' + body + '</section>'
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<meta name="description" content="' + escapeHtml(copy[1]) + '">\n<meta name="theme-color" content="' + spec.colors.background + '">\n<title>' + escapeHtml(isHome ? spec.name : titleCase(page) + " · " + spec.name) + '</title>\n<link rel="stylesheet" href="styles.css">\n</head>\n<body class="layout-' + spec.layout + ' variant-' + spec.variant + '">\n<header class="site-header"><a class="wordmark" href="index.html"><span class="wordmark-mark">' + escapeHtml(spec.name.slice(0, 1).toUpperCase()) + '</span><span>' + escapeHtml(spec.name) + '<small>' + escapeHtml(spec.label) + '</small></span></a><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button><nav id="site-nav" class="site-nav">' + nav + '<a class="nav-contact" href="' + (spec.pages.includes("contact") ? "contact.html" : "about.html") + '">Let’s talk <span aria-hidden="true">↗</span></a></nav></header>\n<main><section class="hero"><div class="hero-copy-wrap"><p class="eyebrow"><span class="eyebrow-dot"></span>' + escapeHtml(spec.label) + ' <span class="eyebrow-separator">/</span> ' + (isHome ? "WELCOME" : escapeHtml(titleCase(page))) + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p class="hero-copy">' + escapeHtml(copy[1]) + '</p><a class="button" href="' + (isHome ? (spec.pages.includes("contact") ? "contact.html" : "about.html") : "index.html") + '">' + escapeHtml(copy[2]) + ' <span aria-hidden="true">↗</span></a><div class="hero-note"><span class="note-line"></span><span>Considered in every detail</span></div></div>' + visual + '</section>' + (isHome ? extra : '<section class="intro-band compact-intro"><p class="eyebrow">A LITTLE MORE CONTEXT</p><h2>' + escapeHtml(copy[1]) + '</h2></section>' + extra) + '</main>\n<footer class="site-footer"><a class="footer-brand" href="index.html">' + escapeHtml(spec.name) + '</a><span>© <span data-year></span> ' + escapeHtml(spec.name) + '</span><span>Built with intention · ASTRALORE Studio</span></footer>\n<script src="app.js"></script>\n</body>\n</html>';
}

function renderStyles(theme) {
  return ':root{color-scheme:' + (theme.background.startsWith("#f") ? "light" : "dark") + ';--bg:' + theme.background + ';--surface:' + theme.surface + ';--surface-alt:' + theme.surfaceAlt + ';--text:' + theme.text + ';--muted:' + theme.muted + ';--accent:' + theme.accent + ';--accent-text:' + theme.accentText + ';--line:' + theme.line + ';--glow:' + theme.glow + ';font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);line-height:1.65;-webkit-font-smoothing:antialiased}a{color:inherit}.site-header{width:min(1240px,100%);margin:auto;padding:24px 6vw;display:flex;align-items:center;justify-content:space-between;gap:24px}.wordmark{display:flex;align-items:center;gap:11px;text-decoration:none;font-size:15px;font-weight:800;letter-spacing:-.04em}.wordmark-mark{width:36px;height:36px;display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;color:var(--accent);font-size:16px}.wordmark small{display:block;color:var(--muted);font-size:9px;font-weight:600;letter-spacing:.13em;text-transform:uppercase}.site-nav{display:flex;align-items:center;gap:clamp(14px,2.5vw,30px)}.site-nav a{color:var(--muted);text-decoration:none;font-size:12px;font-weight:600;transition:color .2s}.site-nav a:hover,.site-nav a[aria-current=page]{color:var(--text)}.site-nav .nav-contact{padding:10px 15px;border:1px solid var(--line);border-radius:999px;color:var(--text)}.nav-contact span{color:var(--accent);margin-left:8px}.menu-toggle{display:none}.hero{position:relative;isolation:isolate;overflow:hidden;width:min(1240px,100%);min-height:590px;margin:22px auto 0;padding:clamp(58px,9vw,112px) 6vw;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(280px,.9fr);align-items:center;gap:5vw}.hero:before{content:"";position:absolute;z-index:-1;inset:0;background:radial-gradient(ellipse at 78% 45%,color-mix(in srgb,var(--glow) 17%,transparent),transparent 48%);pointer-events:none}.hero-copy-wrap{max-width:670px;position:relative;z-index:1}.eyebrow{margin:0 0 22px;color:var(--accent);font:700 10px/1.4 ui-monospace,SFMono-Regular,monospace;letter-spacing:.17em;text-transform:uppercase}.eyebrow-dot{display:inline-block;width:7px;height:7px;margin-right:9px;border-radius:50%;background:var(--accent);box-shadow:0 0 14px var(--glow)}.eyebrow-separator{padding:0 8px;color:var(--muted)}.hero h1{max-width:760px;margin:0;font-size:clamp(48px,7.5vw,94px);font-weight:680;line-height:.99;letter-spacing:-.075em;text-wrap:balance}.hero-copy{max-width:550px;margin:27px 0 0;color:var(--muted);font-size:clamp(15px,1.5vw,18px);line-height:1.8}.button{display:inline-flex;align-items:center;gap:20px;margin-top:30px;padding:14px 19px;border:1px solid var(--accent);border-radius:5px;background:var(--accent);color:var(--accent-text);text-decoration:none;font-size:12px;font-weight:800;transition:transform .2s,filter .2s}.button:hover{transform:translateY(-2px);filter:brightness(1.06)}.button span{font-size:16px}.hero-note{display:flex;align-items:center;gap:11px;margin-top:45px;color:var(--muted);font-size:10px;letter-spacing:.04em}.note-line{width:35px;height:1px;background:var(--accent)}.hero-art{position:relative;justify-self:center;width:min(100%,420px);aspect-ratio:1;border-radius:48% 52% 45% 55%;background:radial-gradient(circle at 50% 48%,color-mix(in srgb,var(--glow) 30%,var(--surface)),var(--surface) 58%,transparent 70%);display:grid;place-items:center}.hero-art:before,.hero-art:after{content:"";position:absolute;inset:8%;border:1px solid color-mix(in srgb,var(--accent) 38%,transparent);border-radius:50%;transform:rotate(-24deg) scaleY(.58)}.hero-art:after{transform:rotate(58deg) scaleY(.58)}.art-orbit{position:absolute;border:1px solid color-mix(in srgb,var(--accent) 30%,transparent);border-radius:50%;inset:17% 4%;transform:rotate(35deg)}.orbit-two{transform:rotate(-48deg)}.art-core{width:43%;aspect-ratio:1;border-radius:42% 58% 56% 44%;display:grid;place-items:center;background:linear-gradient(145deg,var(--accent),var(--glow));color:var(--accent-text);font-size:clamp(50px,8vw,100px);font-weight:800;letter-spacing:-.1em;box-shadow:0 24px 80px color-mix(in srgb,var(--glow) 28%,transparent);transform:rotate(-8deg)}.art-core span{transform:rotate(8deg)}.art-caption{position:absolute;bottom:11%;right:0;color:var(--muted);font:10px ui-monospace,monospace;letter-spacing:.12em}.art-caption i{color:var(--accent);font-style:normal}.hero-stamp{justify-self:center;width:min(270px,75%);aspect-ratio:1;border:1px solid color-mix(in srgb,var(--accent) 40%,var(--line));border-radius:50%;display:grid;place-items:center;position:relative;background:radial-gradient(circle,var(--surface),transparent 70%)}.hero-stamp:before,.hero-stamp:after{content:"";position:absolute;inset:12%;border:1px dashed var(--line);border-radius:50%}.hero-stamp:after{inset:25%;border-style:solid;border-color:color-mix(in srgb,var(--accent) 35%,transparent)}.hero-stamp span{font-size:clamp(90px,14vw,160px);font-weight:800;line-height:1;color:var(--accent);letter-spacing:-.12em}.hero-stamp small{position:absolute;bottom:17%;font:9px ui-monospace,monospace;letter-spacing:.18em;color:var(--muted)}.intro-band{padding:95px 12vw 105px;text-align:center;background:var(--surface);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}.intro-band .eyebrow{margin-bottom:18px}.intro-band h2{max-width:850px;margin:0 auto;font-size:clamp(30px,4.7vw,56px);line-height:1.08;letter-spacing:-.06em;text-wrap:balance}.intro-band>p:last-child{max-width:650px;margin:22px auto 0;color:var(--muted);font-size:14px;line-height:1.85}.content{width:min(1120px,100%);margin:auto;padding:100px 6vw}.section-heading{display:flex;align-items:end;justify-content:space-between;gap:20px;margin-bottom:34px}.section-heading .eyebrow{margin-bottom:12px}.section-heading h2{margin:0;font-size:clamp(30px,4vw,48px);line-height:1.08;letter-spacing:-.06em}.section-index{color:var(--muted);font:10px ui-monospace,monospace;letter-spacing:.12em}.feature-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:15px}.feature-card{position:relative;min-height:235px;padding:26px;border:1px solid var(--line);border-radius:8px;background:var(--surface);transition:transform .2s,border-color .2s}.feature-card:hover{transform:translateY(-5px);border-color:var(--accent)}.card-number{display:inline-flex;color:var(--accent);font:11px ui-monospace,monospace;letter-spacing:.1em}.feature-card h3{margin:48px 0 10px;font-size:19px;letter-spacing:-.04em}.feature-card p{max-width:270px;margin:0;color:var(--muted);font-size:13px;line-height:1.75}.card-arrow{position:absolute;top:23px;right:24px;color:var(--muted);font-size:17px}.statement-band{padding:78px 6vw;text-align:center;background:var(--surface-alt);border-block:1px solid var(--line)}.statement-band>p:not(.eyebrow){margin:12px 0 18px;font-size:clamp(32px,5vw,58px);font-weight:650;line-height:1.1;letter-spacing:-.06em}.text-link{color:var(--accent);font-size:12px;font-weight:700;text-decoration:none}.closing-content{display:flex;align-items:center;justify-content:space-between;gap:30px}.closing-content .eyebrow{margin-bottom:12px}.closing-content h2{margin:0;font-size:clamp(32px,4vw,48px);letter-spacing:-.06em}.closing-copy{max-width:470px;color:var(--muted);font-size:14px}.closing-content .button{flex-shrink:0;margin:0}.compact-intro{padding-top:60px;padding-bottom:65px}.compact-intro h2{font-size:clamp(24px,3.5vw,40px)}.contact-form{max-width:620px;display:grid;gap:17px}.contact-form label{display:grid;gap:8px;color:var(--muted);font-size:12px;font-weight:650}.contact-form input,.contact-form textarea{width:100%;padding:13px 14px;border:1px solid var(--line);border-radius:5px;background:var(--surface);color:var(--text);font:inherit}.contact-form input:focus,.contact-form textarea:focus{outline:2px solid var(--accent);outline-offset:2px}.form-status{margin:0;color:var(--muted);font-size:12px}.site-footer{width:min(1120px,100%);margin:auto;padding:27px 6vw;display:flex;justify-content:space-between;align-items:center;gap:18px;border-top:1px solid var(--line);color:var(--muted);font-size:10px}.footer-brand{color:var(--text);font-weight:800;text-decoration:none}.menu-toggle{border:1px solid var(--line);border-radius:5px;padding:8px 12px;background:var(--surface);color:var(--text)}body.layout-centered .hero{grid-template-columns:1fr;text-align:center;min-height:660px}body.layout-centered .hero-copy-wrap{margin:auto}body.layout-centered .hero-copy{margin-left:auto;margin-right:auto}body.layout-centered .hero-note{justify-content:center}body.layout-centered .hero-stamp{margin:0 auto}body.layout-editorial .hero{grid-template-columns:minmax(0,1.35fr) minmax(220px,.65fr);min-height:680px}body.layout-editorial .hero h1{font-family:Georgia,serif;font-weight:500;letter-spacing:-.065em}body.variant-1 .hero-art{border-radius:18px;transform:rotate(3deg)}body.variant-1 .art-core{border-radius:18px;transform:rotate(0)}body.variant-2 .hero-art{border-radius:8px 48% 8px 48%}body.variant-2 .feature-card:nth-child(2){transform:translateY(18px)}body.variant-2 .feature-card:nth-child(2):hover{transform:translateY(13px)}body.variant-1 .feature-card{border-radius:2px}body.variant-2 .feature-card{border-radius:22px}body.variant-1 .intro-band{background:var(--bg)}body.variant-2 .intro-band{background:var(--surface-alt)}@media(max-width:760px){.site-header{padding:18px 6vw;flex-wrap:wrap}.menu-toggle{display:block}.site-nav{display:none;width:100%;align-items:stretch;flex-direction:column;gap:0;padding-top:8px}.site-nav.open{display:flex}.site-nav a{padding:11px 2px;border-bottom:1px solid var(--line)}.site-nav .nav-contact{margin-top:10px;padding:11px;border:1px solid var(--line)}.hero{min-height:0;margin-top:8px;padding-top:64px;padding-bottom:64px;grid-template-columns:1fr;gap:45px}.hero h1{font-size:clamp(48px,13vw,76px)}.hero-art{width:min(78vw,340px)}.hero-stamp{width:min(58vw,230px)}.intro-band{padding:70px 8vw}.content{padding:70px 6vw}.feature-grid{grid-template-columns:1fr;gap:11px}.feature-card{min-height:185px}.feature-card h3{margin-top:30px}.closing-content{align-items:flex-start;flex-direction:column}.site-footer{align-items:flex-start;flex-direction:column;gap:7px;padding:24px 6vw}}@media(min-width:761px) and (max-width:980px){.hero{grid-template-columns:minmax(0,1.2fr) minmax(220px,.8fr);gap:2vw}.hero h1{font-size:clamp(48px,7vw,72px)}.feature-grid{gap:10px}.feature-card{padding:20px}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;transition:none!important}}';
}

function renderScript() {
  return 'document.querySelectorAll("[data-year]").forEach(node=>node.textContent=String(new Date().getFullYear()));\nconst toggle=document.querySelector(".menu-toggle");\nconst nav=document.querySelector(".site-nav");\ntoggle?.addEventListener("click",()=>{const open=nav?.classList.toggle("open")||false;toggle.setAttribute("aria-expanded",String(open));});\ndocument.querySelector("#contact-form")?.addEventListener("submit",event=>{event.preventDefault();const status=document.querySelector("#form-status");if(status)status.textContent="Thanks. This demo form is not connected to a messaging service.";event.currentTarget.reset();});';
}

export function createWebsiteProject(description, options = {}) {
  if (typeof description !== "string" || description.trim().length < 12) throw new Error("Describe your website in at least 12 characters.");
  if (description.length > MAX_PROMPT_LENGTH) throw new Error("Website description must be 2,000 characters or fewer.");
  const text = description.trim().toLowerCase();
  const category = inferCategory(text);
  const themeId = options.theme && THEMES[options.theme] ? options.theme : inferTheme(text);
  const name = String(options.name || inferName(description, category)).trim().slice(0, 60) || "My Website";
  const pages = inferPages(text, category);
  const hash = hashText(text);
  const layout = includesAny(text, ["editorial", "magazine", "minimal", "typography", "story-led"]) ? "editorial"
    : includesAny(text, ["centered", "symmetrical", "simple", "minimalist"]) ? "centered"
    : "split";
  const variant = hash % 3;
  const spec = { name, category, label: CATEGORIES.find(item => item.id === category)?.label || "Business website", theme: themeId, colors: THEMES[themeId], pages, layout, variant };
  const files = [
    { path: "index.html", kind: "text", content: renderPage("index.html", spec) },
    ...pages.filter(page => page !== "index").map(page => ({ path: page + ".html", kind: "text", content: renderPage(page + ".html", spec) })),
    { path: "styles.css", kind: "text", content: renderStyles(THEMES[themeId]) },
    { path: "app.js", kind: "text", content: renderScript() },
    { path: "README.md", kind: "text", content: "# " + name + "\n\nGenerated locally by ASTRALORE Describe & Build.\n\n- Type: " + spec.label + "\n- Pages: " + pages.map(page => page === "index" ? "Home" : titleCase(page)).join(", ") + "\n- Theme: " + themeId + "\n- Layout: " + layout + "\n- Design variation: " + (variant + 1) + "\n\nOpen \`index.html\` in a browser or import this project into ASTRALORE Studio.\n\nThis is a static starter. Contact forms are demo-only and no backend, payment, booking or external service is connected.\n" }
  ];
  return { name, spec, summary: "Created a " + spec.label.toLowerCase() + " website with " + pages.length + " pages, a " + themeId + " visual theme and a " + layout + " layout. All files are editable and stored locally.", files };
}

export const websiteGeneratorLimits = Object.freeze({ maxPromptLength: MAX_PROMPT_LENGTH, maxPages: 8, runtime: "static-html-css-js", networkRequired: false, aiRequired: false, deterministic: true });
