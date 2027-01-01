const ARCHITECTURES = {
  wedding: ["ceremony-editorial", "ornamental-scroll", "split-invitation", "timeline-ceremony"],
  dashboard: ["command-center", "analytics-bento", "sidebar-workspace", "metric-editorial"],
  fitness: ["training-editorial", "program-grid", "session-timeline", "immersive-coaching"],
  ecommerce: ["product-gallery", "catalog-editorial", "collection-bento", "commerce-sidebar"],
  portfolio: ["project-mosaic", "case-study-editorial", "gallery-wall", "typographic-portfolio"],
  restaurant: ["menu-led-editorial", "chef-story", "immersive-menu", "reservation-first"],
  education: ["learning-pathway", "course-catalog", "lesson-sidebar", "academy-editorial"],
  travel: ["destination-atlas", "journey-editorial", "itinerary-timeline", "destination-mosaic"],
  event: ["event-poster", "schedule-led", "venue-editorial", "festival-program"],
  editorial: ["magazine-cover", "article-led", "issue-grid", "journal-masthead"],
  service: ["asymmetric-service", "process-led", "proof-editorial", "service-bento"]
};

const SECTION_ORDERS = {
  wedding: [
    ["invitation", "couple", "ceremony", "events", "venue", "rsvp", "closing"],
    ["invitation", "ceremony", "couple", "venue", "events", "rsvp", "closing"],
    ["couple", "invitation", "events", "ceremony", "rsvp", "venue", "closing"],
    ["invitation", "events", "venue", "couple", "ceremony", "rsvp", "closing"]
  ],
  dashboard: [
    ["overview", "metrics", "activity", "analytics", "records", "actions"],
    ["sidebar-navigation", "overview", "activity", "metrics", "reports", "actions"],
    ["metrics", "trend-analysis", "records", "insights", "filters", "actions"],
    ["overview", "filters", "analytics", "metrics", "activity", "records"]
  ],
  fitness: [
    ["hero", "programs", "schedule", "coaches", "testimonials", "booking"],
    ["editorial-intro", "schedule", "programs", "coaches", "booking"],
    ["programs", "hero", "proof", "schedule", "membership", "booking"],
    ["hero", "coach-story", "programs", "progress", "schedule", "booking"]
  ],
  ecommerce: [
    ["hero", "collections", "featured-products", "brand-story", "reviews", "newsletter"],
    ["campaign", "product-grid", "filters", "collection-story", "reviews"],
    ["collections", "editorial-feature", "product-grid", "materials", "newsletter"],
    ["sidebar-categories", "product-grid", "featured-product", "brand-story"]
  ],
  portfolio: [
    ["statement", "selected-work", "capabilities", "about", "contact"],
    ["hero", "project-mosaic", "case-study", "approach", "contact"],
    ["project-wall", "intro", "selected-work", "recognition", "contact"],
    ["typographic-hero", "case-studies", "process", "about", "contact"]
  ],
  restaurant: [
    ["hero", "menu", "chef-story", "ambience", "reservations", "location"],
    ["menu-board", "hero", "seasonal-feature", "chef-story", "location"],
    ["hero", "signature-dishes", "menu", "story", "reservation"],
    ["editorial-intro", "seasonal-menu", "experience", "hours-location", "booking"]
  ],
  education: [
    ["hero", "learning-paths", "courses", "teaching-method", "outcomes", "enrol"],
    ["course-catalog", "hero", "learning-paths", "instructors", "enrol"],
    ["learning-map", "outcomes", "courses", "resources", "enrol"],
    ["editorial-intro", "curriculum", "student-work", "instructors", "enrol"]
  ],
  travel: [
    ["hero", "destinations", "curated-journeys", "field-notes", "planning"],
    ["destination-atlas", "hero", "journeys", "local-guides", "planning"],
    ["editorial-feature", "destinations", "itinerary", "journal", "enquiry"],
    ["hero", "journey-mosaic", "travel-philosophy", "itinerary", "planning"]
  ],
  event: [
    ["poster-hero", "event-details", "lineup", "schedule", "venue", "tickets"],
    ["event-calendar", "hero", "schedule", "speakers", "venue", "registration"],
    ["hero", "experience", "program", "venue-map", "registration"],
    ["editorial-intro", "lineup", "schedule", "venue", "tickets"]
  ],
  editorial: [
    ["cover", "lead-story", "latest-articles", "sections", "newsletter"],
    ["masthead", "featured-story", "article-columns", "archive", "newsletter"],
    ["lead-story", "issue-grid", "editor-pick", "latest-articles"],
    ["typographic-cover", "longform-feature", "departments", "archive"]
  ],
  service: [
    ["hero", "services", "process", "proof", "about", "contact"],
    ["statement", "service-menu", "case-studies", "approach", "enquiry"],
    ["hero", "outcomes", "process", "testimonials", "contact"],
    ["intro", "service-bento", "expertise", "proof", "contact"]
  ]
};

function hash(value) {
  let result = 2166136261;
  for (let index = 0; index < value.length; index++) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function classifyWebsitePrompt(prompt) {
  const text = String(prompt || "").toLowerCase();
  if (/\b(wedding invitation|wedding card|digital wedding invite|marriage invitation|shaadi card|save the date)\b/.test(text)) return "wedding";
  if (/\b(dashboard|analytics|metrics|tracking platform|tracker|reporting|admin panel|management system)\b/.test(text)) return "dashboard";
  if (/\b(gym|fitness|personal training|yoga|pilates|wellness studio|workout program)\b/.test(text)) return "fitness";
  if (/\b(online store|e-?commerce|shop|product catalog|product catalogue|shopping)\b/.test(text)) return "ecommerce";
  if (/\b(portfolio|photographer|designer portfolio|artist portfolio|selected work|case studies)\b/.test(text)) return "portfolio";
  if (/\b(restaurant|cafe|café|bakery|menu|chef|dining)\b/.test(text)) return "restaurant";
  if (/\b(school|academy|education|online course|learning platform|tutoring|curriculum)\b/.test(text)) return "education";
  if (/\b(travel|destination|tour|itinerary|holiday|adventure trip)\b/.test(text)) return "travel";
  if (/\b(event|festival|concert|conference|wedding planner|venue|lineup|tickets)\b/.test(text)) return "event";
  if (/\b(magazine|editorial|journal|blog|news site|publication|articles)\b/.test(text)) return "editorial";
  return "service";
}

export function buildWebsiteCompositionPlan(prompt, generationSeed = "") {
  const category = classifyWebsitePrompt(prompt);
  const seed = String(generationSeed || hash(String(prompt || "")).toString(36));
  const variant = hash(category + "::" + seed) % 4;
  const architecture = ARCHITECTURES[category][variant];
  const sectionOrder = SECTION_ORDERS[category][variant];
  const visualDirections = {
    wedding: "a bespoke invitation suite with ceremonial typography, ornamental framing, intimate couple storytelling and RSVP as the primary action",
    dashboard: "a functional information workspace with navigation, data hierarchy, dense-but-readable metrics and operational views",
    fitness: "an energetic coaching experience with training pathways, session scheduling and human expertise",
    ecommerce: "a shoppable product experience with collection discovery, product hierarchy and merchandising",
    portfolio: "a visual project-led portfolio with image-first case studies and deliberate editorial pacing",
    restaurant: "a hospitality experience led by food, menu discovery, chef identity and reservations",
    education: "a learning journey with curriculum hierarchy, course discovery and clear enrolment pathways",
    travel: "a destination discovery experience with maps/itineraries, editorial travel stories and journey planning",
    event: "an event identity with poster-like hero, programme/schedule hierarchy, venue details and registration",
    editorial: "a publication layout with masthead, lead story, article hierarchy and issue/archive navigation",
    service: "a service-led experience with a clear proposition, differentiated service architecture, process and proof"
  };
  const topologyOptions = [
    "asymmetric editorial canvas with one dominant column and offset supporting rail",
    "split-screen composition with independently paced primary and secondary panels",
    "modular bento field with deliberately unequal cell spans and varied content proportions",
    "full-bleed immersive stage followed by narrow editorial content bands",
    "persistent navigation rail with a dense, task-oriented workspace canvas",
    "catalogue grid with filter/navigation region and image-led item surfaces",
    "vertical narrative sequence with alternating wide and narrow content stages"
  ];
  const blueprint = Object.freeze({
    topology: topologyOptions[hash(seed + "::topology") % topologyOptions.length],
    navigation: ["floating minimal navigation", "fixed utility rail", "full-width masthead", "compact segmented navigation", "contextual side navigation"][hash(seed + "::nav") % 5],
    firstViewport: ["oversized typographic statement", "image-dominant stage", "split content and visual", "data-first workspace", "poster-like composition"][hash(seed + "::viewport") % 5],
    contentGeometry: ["12-column asymmetric grid", "two-column editorial grid", "three-zone workspace", "overlapping layered panels", "single-column narrative with inset moments"][hash(seed + "::geometry") % 5],
    density: ["airy editorial spacing", "compact information density", "large visual breathing room", "balanced mixed density"][hash(seed + "::density") % 4],
    interactionPattern: ["sticky contextual navigation", "filterable content surface", "progressive disclosure panels", "timeline or step navigation", "direct manipulation controls"][hash(seed + "::interaction") % 5],
    signature: hash(category + "::" + seed + "::" + architecture).toString(36)
  });
  return Object.freeze({
    category,
    variant,
    architecture,
    sectionOrder: [...sectionOrder],
    visualDirection: visualDirections[category],
    blueprint,
    seed,
    prompt: [
      "MANDATORY WEBSITE COMPOSITION PLAN (follow this structurally, not as copy suggestions):",
      "Recognised website intent: " + category + ".",
      "Selected layout architecture: " + architecture + " (candidate " + (variant + 1) + " of 4 for this intent).",
      "Visual direction: " + visualDirections[category] + ".",
      "DESIGN BLUEPRINT — implement these as actual layout decisions, not labels:",
      "Overall topology: " + blueprint.topology + ".",
      "Navigation model: " + blueprint.navigation + ".",
      "First viewport composition: " + blueprint.firstViewport + ".",
      "Content geometry: " + blueprint.contentGeometry + ".",
      "Content density: " + blueprint.density + ".",
      "Interaction pattern: " + blueprint.interactionPattern + ".",
      "Required semantic section order: " + sectionOrder.join(" -> ") + ".",
      "Create a bespoke DOM hierarchy for this architecture. Do not reuse a generic hero + three equal cards + feature band + CTA stack.",
      "Use materially different section types, widths, alignments, grid geometry, whitespace and content density. Make the first viewport and at least three downstream sections visibly specific to this website's purpose.",
      "The HTML must expose data-composition-signature=\"" + blueprint.signature + "\" on the main container. The stylesheet must define --astra-composition-signature: \"" + blueprint.signature + "\" and implement real grid/flex/positioning geometry. Comments or marker attributes alone do not satisfy this contract.",
      "Put data-site-archetype=\"" + category + "\" and data-layout-archetype=\"" + architecture + "\" on the main page container. Give each major section a meaningful data-section-role attribute matching its role.",
      "The same category may use another composition on a new generation. This generation variation seed is: " + seed + ". Do not print the seed in the visible website.",
      "Treat the user's requested content and features as authoritative. Do not omit them to satisfy the composition plan."
    ].join("\n")
  });
}


const COMPOSITION_STYLE_START = "/* ASTRA COMPOSITION ENGINE START */";
const COMPOSITION_STYLE_END = "/* ASTRA COMPOSITION ENGINE END */";

export function applyWebsiteCompositionStyles(files, plan) {
  if (!Array.isArray(files) || !plan?.category || !plan?.architecture || !plan?.blueprint?.signature) return files;
  const next = files.map(file => ({ ...file }));
  const entryIndex = next.findIndex(file => /(^|\/)index\.html?$/i.test(String(file?.path || "")));
  if (entryIndex < 0) return next;
  let cssIndex = next.findIndex(file => /(^|\/)styles\.css$/i.test(String(file?.path || "")));
  if (cssIndex < 0) cssIndex = next.findIndex(file => /\.css$/i.test(String(file?.path || "")));
  if (cssIndex < 0) {
    next.push({ path: "styles.css", content: "" });
    cssIndex = next.length - 1;
  }
  const entry = next[entryIndex];
  const stylesheetPath = next[cssIndex].path;
  const relativeStylesheet = String(stylesheetPath).replace(/^[.][/]/, "");
  if (!/<link\b[^>]*\brel\s*=\s*["']stylesheet["'][^>]*>/i.test(entry.content)) {
    const link = '<link rel="stylesheet" href="' + relativeStylesheet + '">';
    entry.content = /<\/head\s*>/i.test(entry.content)
      ? entry.content.replace(/<\/head\s*>/i, link + "\n</head>")
      : link + "\n" + entry.content;
  }
  const root = 'main[data-site-archetype="' + plan.category + '"][data-layout-archetype="' + plan.architecture + '"]';
  const role = name => root + ' > [data-section-role="' + name + '"]';
  const roles = names => names.map(role).join(",");
  const hero = roles(["hero","editorial-intro","poster-hero","invitation","statement","cover","masthead","typographic-hero","campaign","menu-board","destination-atlas","event-calendar","course-catalog","project-wall"]);
  const proof = roles(["proof","testimonials","reviews","outcomes","metrics","recognition","guest-stories","impact"]);
  const offerings = roles(["programs","courses","collections","featured-products","menu","destinations","selected-work","services","latest-articles","product-grid","experience","signature-dishes","learning-paths","lineup","schedule"]);
  const process = roles(["process","journey","itinerary","events","ceremony","timeline","field-notes","teaching-method","approach","brand-story","curriculum"]);
  const conversion = roles(["booking","planning","rsvp","enrol","tickets","registration","contact","newsletter","actions","reservation","enquiry","location"]);
  const navigation = roles(["navigation","sidebar-navigation","filters","categories","departments"]);
  const topology = String(plan.blueprint.topology || "").toLowerCase();
  let layout = "";
  if (topology.includes("asymmetric")) {
    layout = root + '{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:clamp(18px,2.8vw,38px);align-items:start}' +
      hero + '{grid-column:1/span 8;min-height:clamp(520px,68vh,780px);align-self:center}' +
      proof + '{grid-column:9/-1;align-self:end;padding:clamp(20px,3vw,38px);background:var(--surface-alt,rgba(120,120,120,.08))}' +
      offerings + '{grid-column:1/span 7}' + process + '{grid-column:8/-1}' +
      conversion + '{grid-column:2/span 10;padding:clamp(28px,5vw,64px);border-block:1px solid var(--accent,currentColor)}';
  } else if (topology.includes("split-screen")) {
    layout = root + '{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(280px,.95fr);gap:clamp(18px,3vw,42px);align-items:stretch}' +
      hero + '{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(260px,.9fr);gap:clamp(24px,5vw,72px);align-items:center;min-height:68vh}' +
      offerings + '{grid-column:1;padding:clamp(24px,4vw,52px);background:var(--surface,transparent)}' +
      proof + '{grid-column:2;align-self:center;padding:clamp(24px,4vw,52px);background:var(--surface-alt,transparent)}' +
      process + '{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}' +
      conversion + '{grid-column:1/-1;padding:clamp(30px,5vw,68px);border:1px solid var(--accent,currentColor)}';
  } else if (topology.includes("modular bento")) {
    layout = root + '{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:16px;align-items:stretch}' +
      hero + '{grid-column:1/-1;min-height:54vh;padding:clamp(32px,6vw,80px);background:var(--surface-alt,transparent);border:1px solid var(--line,currentColor)}' +
      offerings + '{grid-column:span 7;min-height:360px;padding:clamp(24px,4vw,48px);background:var(--surface,transparent);border:1px solid var(--line,currentColor)}' +
      proof + '{grid-column:span 5;padding:clamp(24px,4vw,48px);background:var(--surface-alt,transparent)}' +
      process + '{grid-column:span 5;padding:clamp(24px,4vw,48px);border:1px solid var(--line,currentColor)}' +
      conversion + '{grid-column:span 7;padding:clamp(28px,4vw,54px);background:var(--surface,transparent);border:1px solid var(--accent,currentColor)}';
  } else if (topology.includes("full-bleed")) {
    layout = root + '{display:block;width:100%;max-width:none;padding-inline:0;overflow:hidden}' +
      hero + '{width:100vw;max-width:none;min-height:88svh;margin-inline:calc(50% - 50vw);padding:clamp(90px,14vw,180px) max(7vw,calc((100vw - 1240px)/2));display:flex;flex-direction:column;justify-content:flex-end;background:linear-gradient(145deg,var(--surface-alt,rgba(120,120,120,.16)),transparent)}' +
      offerings + '{width:min(1160px,88%);margin:clamp(70px,10vw,130px) auto;padding:clamp(24px,4vw,54px)}' +
      proof + '{width:100%;padding:clamp(60px,9vw,110px) 8vw;background:var(--surface-alt,transparent)}' +
      process + '{width:min(1080px,86%);margin:80px auto}' +
      conversion + '{width:100%;padding:clamp(60px,9vw,110px) 8vw;background:var(--surface,transparent)}';
  } else if (topology.includes("persistent navigation rail")) {
    layout = root + '{display:grid;grid-template-columns:minmax(190px,260px) minmax(0,1fr);gap:clamp(22px,4vw,56px);align-items:start}' +
      navigation + '{grid-column:1;position:sticky;top:24px;align-self:start;padding:24px 0;border-right:1px solid var(--line,currentColor)}' +
      hero + '{grid-column:2;grid-row:1/span 2;min-height:60vh;padding:clamp(28px,5vw,66px);background:var(--surface-alt,transparent)}' +
      offerings + '{grid-column:2;padding:clamp(24px,4vw,48px);background:var(--surface,transparent)}' +
      proof + ',' + process + '{grid-column:1;padding:22px 0;border-top:1px solid var(--line,currentColor)}' +
      conversion + '{grid-column:2;padding:clamp(28px,4vw,54px);border:1px solid var(--accent,currentColor)}';
  } else if (topology.includes("catalogue grid")) {
    layout = root + '{display:grid;grid-template-columns:minmax(180px,.28fr) minmax(0,.72fr);gap:clamp(22px,4vw,58px);align-items:start}' +
      hero + '{grid-column:1/-1;min-height:52vh;padding:clamp(38px,7vw,90px);background:var(--surface-alt,transparent)}' +
      navigation + '{grid-column:1;position:sticky;top:24px;align-self:start;padding:22px;background:var(--surface,transparent);border:1px solid var(--line,currentColor)}' +
      offerings + '{grid-column:2;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}' +
      proof + '{grid-column:1/-1;padding:clamp(28px,5vw,62px);background:var(--surface-alt,transparent)}' +
      process + '{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}' +
      conversion + '{grid-column:1/-1;padding:clamp(28px,5vw,62px);border-block:1px solid var(--accent,currentColor)}';
  } else {
    layout = root + '{display:block;width:min(980px,88%);margin-inline:auto}' +
      hero + '{min-height:64vh;padding:clamp(80px,12vw,150px) 0;display:flex;flex-direction:column;justify-content:center;border-bottom:1px solid var(--line,currentColor)}' +
      offerings + '{width:86%;margin:clamp(60px,9vw,110px) 0 clamp(60px,9vw,110px) auto;padding:clamp(24px,4vw,52px);background:var(--surface,transparent)}' +
      proof + '{width:72%;margin:0 auto clamp(60px,9vw,110px) 0;padding:clamp(26px,4vw,54px);border-left:2px solid var(--accent,currentColor)}' +
      process + '{width:82%;margin:0 auto clamp(60px,9vw,110px) auto}' +
      conversion + '{padding:clamp(30px,5vw,66px);background:var(--surface-alt,transparent);border-block:1px solid var(--line,currentColor)}';
  }
  const categoryTreatment = plan.category === "wedding" || plan.category === "restaurant" || plan.category === "editorial"
    ? root + ' h1,' + root + ' h2{font-family:Georgia,"Times New Roman",serif;font-weight:500;letter-spacing:-.055em}'
    : plan.category === "dashboard"
      ? root + ' [data-section-role="metrics"],' + root + ' [data-section-role="overview"]{font-variant-numeric:tabular-nums;background:var(--surface-alt,transparent);padding:clamp(20px,3vw,36px)}'
      : plan.category === "portfolio"
        ? root + ' [data-section-role="selected-work"],' + root + ' [data-section-role="project-mosaic"],' + root + ' [data-section-role="project-wall"]{gap:clamp(14px,2vw,26px)}'
        : "";
  const density = String(plan.blueprint.density || "").toLowerCase().includes("compact")
    ? "gap:clamp(12px,1.6vw,22px)"
    : "gap:clamp(22px,4vw,54px)";
  const block = [
    COMPOSITION_STYLE_START,
    "/* Deterministic topology: " + topology + " | architecture: " + plan.architecture + " */",
    root + '{--astra-composition-signature:"' + plan.blueprint.signature + '";--astra-composition-gap:clamp(22px,4vw,54px);}',
    root + '> *{min-width:0}',
    layout,
    categoryTreatment,
    "@media(max-width:760px){" + root + '{display:block;width:100%;max-width:100%;padding-inline:6vw}' + root + '>[data-section-role]{width:100%;max-width:100%;min-height:0;margin:0 0 26px;padding:clamp(22px,6vw,38px)}' + hero + '{min-height:0;padding-top:70px;padding-bottom:70px}' + offerings + '{display:block}' + process + '{display:block}' + navigation + '{position:static;border:0;padding:0}' + "}",
    COMPOSITION_STYLE_END
  ].filter(Boolean).join("\n");
  let css = String(next[cssIndex].content || "");
  const start = css.indexOf(COMPOSITION_STYLE_START);
  const end = css.indexOf(COMPOSITION_STYLE_END);
  if (start >= 0 && end >= start) css = css.slice(0, start) + css.slice(end + COMPOSITION_STYLE_END.length);
  next[cssIndex] = { ...next[cssIndex], content: css.trimEnd() + "\n\n" + block + "\n" };
  return next;
}

export function auditWebsiteComposition(files, plan) {
  const entry = (Array.isArray(files) ? files : []).find(file =>
    /(^|\/)index\.html?$/i.test(String(file?.path || ""))
  ) || (Array.isArray(files) ? files.find(file => /\.html?$/i.test(String(file?.path || ""))) : null);
  const html = String(entry?.content || "");
  const main = html.match(/<main\b([^>]*)>([\s\S]*?)<\/main>/i);
  const roles = [...html.matchAll(/data-section-role\s*=\s*["']([^"']+)["']/gi)].map(match => match[1].trim().toLowerCase());
  const uniqueRoles = [...new Set(roles)];
  const archetype = html.match(/data-layout-archetype\s*=\s*["']([^"']+)["']/i)?.[1] || "";
  const category = html.match(/data-site-archetype\s*=\s*["']([^"']+)["']/i)?.[1] || "";
  const checks = [
    { id: "semantic-main", passed: Boolean(main), detail: "Entry page has a semantic main container." },
    { id: "category-marker", passed: category === plan.category, detail: "Main page identifies the interpreted website category." },
    { id: "layout-marker", passed: archetype === plan.architecture, detail: "Main page identifies the selected composition architecture." },
    { id: "section-hierarchy", passed: uniqueRoles.length >= 4, detail: "At least four distinct semantic section roles are present." },
    { id: "section-elements", passed: (html.match(/<section\b/gi) || []).length >= 3, detail: "The page uses multiple distinct section containers." },
    { id: "composition-signature", passed: html.includes('data-composition-signature="' + plan.blueprint.signature + '"'), detail: "The generated DOM carries this run's composition signature." },
    { id: "semantic-order", passed: roles.length >= 4 && roles.every((role, index) => index === 0 || (plan.sectionOrder.indexOf(roles[index - 1]) >= 0 && plan.sectionOrder.indexOf(roles[index]) > plan.sectionOrder.indexOf(roles[index - 1]))), detail: "Major semantic sections follow the planned order." },
    { id: "layout-geometry", passed: /(?:display\s*:\s*(?:grid|flex)|grid-template-(?:columns|areas)|column-count\s*:|position\s*:\s*(?:absolute|sticky|fixed))/i.test(String((Array.isArray(files) ? files : []).find(file => /(?:^|\/)styles\.css$/i.test(String(file?.path || "")))?.content || "")), detail: "The stylesheet implements real layout geometry rather than relying on labels." },
    { id: "geometry-variety", passed: (String((Array.isArray(files) ? files : []).find(file => /(?:^|\/)styles\.css$/i.test(String(file?.path || "")))?.content || "").match(/(?:grid-template-columns|grid-template-areas|display\s*:\s*(?:grid|flex)|position\s*:\s*(?:absolute|sticky|fixed)|column-count\s*:)/gi) || []).length >= 2, detail: "The stylesheet contains multiple layout primitives." },
    { id: "css-composition-signature", passed: String((Array.isArray(files) ? files : []).find(file => /(?:^|\/)styles\.css$/i.test(String(file?.path || "")))?.content || "").includes("--astra-composition-signature") && String((Array.isArray(files) ? files : []).find(file => /(?:^|\/)styles\.css$/i.test(String(file?.path || "")))?.content || "").includes(plan.blueprint.signature), detail: "The stylesheet implements the run-specific composition contract." }
  ];
  const ok = checks.every(check => check.passed);
  const failed = checks.filter(check => !check.passed).map(check => check.id);
  return Object.freeze({
    ok, checks, category, archetype, sectionRoles: uniqueRoles,
    feedback: ok ? "" : "COMPOSITION STRUCTURE REPAIR REQUIRED: " + failed.join(", ") +
      ". Rebuild the HTML DOM to match category " + plan.category + " and architecture " + plan.architecture +
      ". The main element must carry the category, layout and composition-signature attributes; at least four semantic sections must follow the planned order; styles.css must implement the run-specific signature and real layout geometry. Rebuild HTML and CSS where necessary; do not fix this with marker attributes alone."
  });
}
