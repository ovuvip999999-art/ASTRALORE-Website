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
