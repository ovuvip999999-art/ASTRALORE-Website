const MAX_PROMPT_LENGTH = 2000;

const CATEGORIES = [
  { id: "restaurant", terms: ["restaurant", "cafe", "coffee shop", "bakery", "food", "menu"], label: "Restaurant" },
  { id: "portfolio", terms: ["portfolio", "photographer", "designer", "artist", "personal website"], label: "Portfolio" },
  { id: "ecommerce", terms: ["ecommerce", "e-commerce", "online store", "shop", "products", "shopping"], label: "Online store" },
  { id: "saas", terms: ["saas", "software", "app", "platform", "dashboard", "subscription"], label: "Software" },
  { id: "agency", terms: ["agency", "consultancy", "consulting", "services", "creative studio", "design studio", "branding studio", "digital studio"], label: "Agency" },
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
  { id: "faq", terms: ["faq", "frequently asked", "questions"] },
  { id: "booking", terms: ["booking", "book a", "appointments", "schedule a visit", "reservations"] },
  { id: "locations", terms: ["locations", "our locations", "find us", "branches"] },
  { id: "team", terms: ["team", "our people", "staff", "meet the team"] },
  { id: "reviews", terms: ["reviews", "testimonials", "client stories", "customer stories"] },
  { id: "classes", terms: ["classes", "class schedule", "class schedules", "workshops", "lessons", "sessions"] },
  { id: "courses", terms: ["courses", "curriculum", "learning paths", "training"] },
  { id: "resources", terms: ["resources", "guides", "downloads", "knowledge base"] },
  { id: "shipping", terms: ["shipping", "delivery information", "returns", "refunds"] }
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
  return terms.some(term => term.includes(" ") ? text.includes(term) : new RegExp("\\b" + term + "\\b", "i").test(text));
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

const NICHE_RULES = [
  { id: "fitness", terms: ["gym", "fitness", "personal training", "yoga studio", "pilates", "wellness studio"], label: "Fitness & wellness", title: "Move with purpose. Feel the difference.", description: "A welcoming space for movement, coaching and steady progress.", cards: [["01","Personal coaching","Guidance shaped around your goals and experience."],["02","Classes & sessions","Find a format, time and pace that works for you."],["03","A stronger routine","Build consistency with support at every step."]] },
  { id: "real-estate", terms: ["real estate", "realtor", "property agency", "property consultant", "homes for sale"], label: "Real estate", title: "Find a place that feels like yours.", description: "Explore considered property guidance, local insight and a clearer path to your next move.", cards: [["01","Explore properties","Discover homes and spaces that fit your brief."],["02","Local perspective","Understand neighbourhoods, details and opportunities."],["03","Guided next steps","Get clear support from first viewing to decision."]] },
  { id: "education", terms: ["school", "academy", "education", "tutoring", "learning platform", "coaching institute"], label: "Education", title: "Make learning lead somewhere.", description: "A focused learning experience with clear pathways, useful resources and support along the way.", cards: [["01","Structured learning","Follow a clear path from foundations to confidence."],["02","Expert guidance","Get support when a concept needs another perspective."],["03","Track your progress","See what you have covered and what comes next."]] },
  { id: "travel", terms: ["travel agency", "tour operator", "travel experiences", "holiday packages", "tours"], label: "Travel & experiences", title: "Go beyond the expected.", description: "Discover thoughtfully planned journeys, local experiences and useful guidance for your next trip.", cards: [["01","Curated journeys","Explore trips shaped around interests and pace."],["02","Local experiences","Find the details that make a place memorable."],["03","Travel support","Get help planning the practical parts of the journey."]] },
  { id: "beauty", terms: ["salon", "beauty studio", "skincare", "makeup artist", "spa"], label: "Beauty & personal care", title: "A little time, thoughtfully yours.", description: "Explore services, specialists and appointment options in one calm, considered space.", cards: [["01","Explore services","Find the treatment or service that suits your needs."],["02","Meet the specialists","Get to know the people behind the experience."],["03","Plan your visit","See appointment details and prepare for your session."]] },
  { id: "events", terms: ["event planner", "event management", "wedding planner", "venue", "concerts"], label: "Events", title: "Bring people together beautifully.", description: "A clear starting point for discovering experiences, planning occasions and finding the details that matter.", cards: [["01","The experience","Explore the format, atmosphere and possibilities."],["02","Plan the details","Keep timings, venue information and essentials together."],["03","Make an enquiry","Start a conversation about your event."]] },
  { id: "pets", terms: ["pet care", "veterinary", "vet clinic", "dog grooming", "pet store"], label: "Pet care", title: "Thoughtful care for every companion.", description: "Find useful services, care information and the right next step for the animals in your life.", cards: [["01","Care services","Explore the support and services available."],["02","Meet the team","Learn about the people providing care."],["03","Plan a visit","Find contact details and appointment information."]] },
  { id: "automotive", terms: ["car dealership", "auto repair", "car service", "automotive", "garage"], label: "Automotive", title: "A clearer route to your next drive.", description: "Explore vehicles, services and practical support with the details easy to find.", cards: [["01","Explore options","Compare services or vehicles that fit your needs."],["02","Expert support","Get clear answers from people who know the details."],["03","Take the next step","Arrange a conversation, visit or service enquiry."]] },
  { id: "nonprofit", terms: ["nonprofit", "non-profit", "charity", "foundation", "community organisation"], label: "Community & nonprofit", title: "Turn shared purpose into progress.", description: "Learn about the mission, the people involved and practical ways to take part.", cards: [["01","The mission","Understand the work and the people it serves."],["02","Community impact","Explore programmes, stories and ongoing work."],["03","Get involved","Find meaningful ways to contribute or connect."]] }
];
const FEATURE_RULES = [
  { id: "booking", terms: ["online booking", "book online", "appointments", "reservations"], title: "Simple booking", description: "Make it easy to understand availability and plan the next step." },
  { id: "delivery", terms: ["delivery", "same-day", "shipping"], title: "Delivery options", description: "Explain delivery areas, timing and what customers can expect." },
  { id: "custom", terms: ["custom orders", "made to order", "personalised", "personalized"], title: "Made around you", description: "Show how customers can request a tailored option." },
  { id: "membership", terms: ["membership", "memberships", "subscription"], title: "Membership options", description: "Present the ways people can join, participate or subscribe." },
  { id: "consultation", terms: ["consultation", "consultations", "discovery call"], title: "Talk it through", description: "Give visitors a clear route to ask questions and discuss their needs." },
  { id: "classes", terms: ["classes", "class schedule", "class schedules", "workshops", "lessons"], title: "Classes & workshops", description: "Help visitors discover sessions, formats and learning opportunities." },
  { id: "testimonials", terms: ["testimonials", "reviews", "client stories"], title: "Real experiences", description: "Create a place for verified customer feedback and stories." },
  { id: "faq", terms: ["faq", "frequently asked questions"], title: "Helpful answers", description: "Bring common questions and practical details together." }
];
function splitBriefItems(value) {
  return String(value || "").split(/,|\s+and\s+|\s*&\s*/i).map(item => item.trim().replace(/[.?!]+$/, "").trim()).filter(item => item.length >= 2 && item.length <= 64).slice(0, 6);
}
function extractBriefList(description, patterns) {
  for (const pattern of patterns) { const match = description.match(pattern); if (match?.[1]) { const items = splitBriefItems(match[1]); if (items.length) return items; } }
  return [];
}
function extractBrandVoice(description) {
  const match = description.match(/\b(?:brand\s+)?(?:voice|tone)\s*(?:should be|:|is|of)?\s*([a-z][a-z ,&-]{2,70}?)(?=[.;!?\n]|\s+(?:with|and the website|for the website)\b|$)/i);
  return match ? match[1].trim().replace(/\s+/g, " ") : "";
}

function analyzeBrief(description, category) {
  const text = description.toLowerCase();
  const niche = NICHE_RULES.find(rule => includesAny(text, rule.terms)) || null;
  const audienceMatch = description.match(/\b(?:for|serving|helping|built for|designed for)\s+(?:the\s+)?(small businesses|startups|founders|students|parents|families|creators|freelancers|busy professionals|professionals|local businesses|young learners|business owners|homeowners|travellers|travelers|pet owners|teams|restaurants|artists|photographers|brides|couples)\b/i);
  const audience = audienceMatch ? audienceMatch[1].toLowerCase() : "";
  const features = FEATURE_RULES.filter(rule => includesAny(text, rule.terms));
  const offeringsKind = /\b(?:products?|items?|goods|collection)\s*(?:include|such as|:)|\b(?:selling|sell|featuring)\s+/i.test(description) || ["restaurant","ecommerce"].includes(category) ? "products" : "services";
  const offerings = extractBriefList(description, [/\b(?:services?|products?|offerings?|menu items?)\s*(?:include|such as|:|are)\s+([^.;!?\n]+)/i,/\b(?:offering|offers|providing|provides|selling|sells|speciali[sz]ing in|featuring)\s+([^.;!?\n]+)/i]);
  const differentiators = extractBriefList(description, [/\b(?:known for|stands out for|unique because|our difference is|differentiators? include)\s+([^.;!?\n]+)/i]);
  const requestedSections = extractBriefList(description, [/\b(?:sections?|include sections?|pages?)\s*:\s*([^.;!?\n]+)/i]);
  const voice = extractBrandVoice(description);
  const style = includesAny(text, ["luxury","premium","elegant","refined"]) ? "luxury" : includesAny(text, ["playful","fun","friendly","colourful","colorful"]) ? "playful" : includesAny(text, ["minimal","minimalist","simple","clean","airy"]) ? "minimal" : includesAny(text, ["bold","editorial","expressive","experimental"]) ? "editorial" : "balanced";
  const objective = includesAny(text, ["sell","sales","buy","shop","purchase","products"]) ? "conversion" : includesAny(text, ["book","booking","appointment","reservation","enquiry","inquiry","contact"]) ? "lead-generation" : includesAny(text, ["teach","learn","course","education","guide"]) ? "learning" : "discovery";
  const cta = objective === "conversion" ? "Explore the collection" : objective === "lead-generation" ? "Start a conversation" : objective === "learning" ? "Explore learning" : "Discover more";
  const nichePlan = niche ? { id:niche.id,label:niche.label,title:niche.title,description:niche.description + (audience ? " Designed for " + audience + "." : ""),cards:niche.cards } : null;
  return { niche:nichePlan, audience, features:features.map(({id,title,description})=>({id,title,description})), offerings, offeringsKind, differentiators, requestedSections, voice, style, objective, cta };
}

function inferCategory(text) {
  return CATEGORIES.find(category => includesAny(text, category.terms))?.id || "business";
}

function inferTheme(text) {
  if (includesAny(text, ["light", "bright", "white", "minimal", "clean", "airy"])) return "light";
  if (includesAny(text, ["warm", "earthy", "natural", "organic", "cozy", "rustic", "luxury", "elegant"])) return "warm";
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

function inferName(description, category, niche) {
  const called = description.match(/\b(?:called|named)\s+["']?([A-Z][A-Za-z0-9&'’ -]{1,42}?)(?=\s+(?:with|that|which|offering|providing|specializing|focused|and|who)\b|[,.;!?]|$)/);
  const forBrand = description.match(/\bfor\s+["']?([A-Z][A-Za-z0-9&'’ -]{1,42}?)(?=\s+(?:with|that|which|offering|providing|specializing|focused|and|who)\b|[,.;!?]|$)/);
  const named = called || forBrand;
  if (named) {
    const cleaned = named[1].trim().replace(/[.,!?]+$/, "");
    if (cleaned.length >= 2) return titleCase(cleaned);
  }
  const nicheNames = { fitness: "Move Studio", "real-estate": "Goodground Realty", education: "Learning House", travel: "Elsewhere Travel", beauty: "Studio Ritual", events: "Gather & Co.", pets: "Good Companion", automotive: "Northline Auto", nonprofit: "Common Ground" };
  return (niche && nicheNames[niche.id]) || ({ restaurant: "The Local Table", portfolio: "Creative Portfolio", ecommerce: "Everyday Goods", saas: "Northstar", agency: "Northstar Studio", blog: "The Journal", business: "Northstar Studio" })[category];
}

function getCopy(page, category, plan) {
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
  const tailoredPages = {
    booking: ["Plan your next visit.", "Review the details, understand the next step and get in touch to arrange a time that works.", "Arrange a visit"],
    classes: ["Find a session that fits.", "Explore the formats, schedules and experiences available to you.", "Explore classes"],
    courses: ["A clearer path to learning.", "Explore learning options, useful resources and the next step in your development.", "Explore courses"],
    resources: ["Useful ideas, all in one place.", "Browse practical guides, helpful information and resources to support your next step.", "Browse resources"],
    locations: ["Find us, wherever you are.", "Explore location details and the best way to connect with the team.", "View locations"],
    team: ["Meet the people behind it.", "Get to know the people, experience and care that shape this work.", "Meet the team"],
    reviews: ["Experiences worth sharing.", "Explore feedback and stories from people who have worked with us.", "Read experiences"],
    shipping: ["The practical details, clearly explained.", "Find information about delivery, shipping and returns before you order.", "View delivery details"],
    faq: ["Good questions deserve clear answers.", "Find useful answers to the things people ask most often.", "Browse answers"]
  };
  const fallback = ["A little more of what matters.", "Discover the people, ideas and details that make this experience different.", "Learn more"];
  if (page === "index" && plan?.niche) return [plan.niche.title, plan.niche.description, plan.cta];
  if (tailoredPages[page]) return tailoredPages[page];
  if (plan?.niche && page === "services") return ["Support that fits your needs.", plan.niche.description, "Explore services"];
  return (copy[category] && copy[category][page]) || fallback;
}

function getCards(category, page, plan) {
  const data = {
    restaurant: page === "menu" ? [["01", "From the kitchen", "Seasonal plates made with ingredients at their best."], ["02", "Something to share", "A generous selection for the middle of the table."], ["03", "A sweet finish", "A little something to make the moment last."]] : [["01", "Seasonal ingredients", "Fresh, thoughtful ingredients chosen with care."], ["02", "Made with care", "A welcoming experience in every detail."], ["03", "Gather around", "Good food is even better when shared."]],
    portfolio: [["01", "Art direction", "Distinctive visual systems with a clear point of view."], ["02", "Digital experiences", "Useful, expressive work designed for real people."], ["03", "Selected experiments", "New ideas, explorations and work in progress."]],
    ecommerce: [["01", "Everyday essentials", "Useful pieces chosen to make daily life better."], ["02", "Thoughtful details", "Considered materials, forms and finishes."], ["03", "Made to last", "A collection selected for lasting value."]],
    saas: [["01", "See the whole picture", "Bring priorities, progress and people into one shared view."], ["02", "Move with focus", "Keep important work clear and easy to act on."], ["03", "Grow with confidence", "Build repeatable ways of working as your team grows."]],
    blog: [["01", "Fresh perspectives", "Ideas that challenge assumptions and open new doors."], ["02", "Practical guides", "Useful knowledge you can put into practice."], ["03", "Stories and interviews", "Learn from the people doing thoughtful work."]],
    agency: [["01", "Strategy", "Find the signal, define the opportunity and make a plan."], ["02", "Design", "Create clear, compelling experiences with purpose."], ["03", "Delivery", "Turn good ideas into work that makes a difference."]],
    business: [["01", "A clear plan", "Understand what matters and decide what comes next."], ["02", "Careful delivery", "Thoughtful work with quality built into every step."], ["03", "Ongoing support", "A dependable partner as your needs evolve."]]
  };
  const pageCards = {
    booking: [["01","Choose a time","Review available appointment information and decide what works."],["02","Prepare for your visit","Find the details you need before you arrive."],["03","Get in touch","Contact the team to confirm arrangements."]],
    classes: [["01","Find your format","Explore different sessions and ways to take part."],["02","Know what to expect","Understand the structure and details before joining."],["03","Keep your rhythm","Find a schedule that works with your routine."]],
    courses: [["01","Choose a pathway","Explore topics and learning options."],["02","Build understanding","Move through clear lessons and useful resources."],["03","Keep progressing","Return to your learning and build on what you know."]],
    resources: [["01","Guides","Practical information to help you make informed decisions."],["02","Useful tools","Helpful starting points for common tasks."],["03","Further reading","Explore ideas and information in more depth."]],
    locations: [["01","Visit","Find the details for planning an in-person visit."],["02","Connect","Choose the best way to reach the right team."],["03","Get directions","Check local information before setting out."]],
    team: [["01","Experience","Learn about the skills and perspectives behind the work."],["02","Approach","Understand how the team works with people."],["03","Connect","Find the right person to speak with."]],
    reviews: [["01","What people value","Explore feedback about the experience."],["02","Shared experiences","Read stories and perspectives from customers."],["03","Your questions","Get in touch if you need more detail."]],
    shipping: [["01","Delivery","Understand delivery options and timing."],["02","Returns","Review the process for returns and exchanges."],["03","Need help?","Find the right support contact for an order."]],
    faq: [["01","Getting started","Find answers about the first steps."],["02","Services & options","Understand what is available."],["03","More help","Know how to reach the team when you need it."]]
  };
  if ((page === "services" || page === "products" || page === "menu") && plan?.offerings?.length) return plan.offerings.map((item,index)=>[String(index+1).padStart(2,"0"),titleCase(item),"Explore "+item+" with "+(plan.audience?"an approach designed for "+plan.audience:"thoughtful details and clear next steps")+"."]);
  if (pageCards[page]) return pageCards[page];
  if (plan?.features?.length) return plan.features.slice(0, 3).map((feature, index) => [String(index + 1).padStart(2, "0"), feature.title, feature.description]);
  if (plan?.niche?.cards && page !== "contact") return plan.niche.cards;
  return data[category] || data.business;
}

function renderCards(category, page, plan) {
  return getCards(category, page, plan).map(item => '<article class="feature-card"><span class="card-number">' + item[0] + '</span><h3>' + escapeHtml(item[1]) + '</h3><p>' + escapeHtml(item[2]) + '</p><span class="card-arrow" aria-hidden="true">↗</span></article>').join("");
}


function renderNicheHome(spec) {
  const plan = spec.plan;
  const niche = plan.niche || { id: spec.category, label: spec.label, title: getCopy("index", spec.category, plan)[0], description: getCopy("index", spec.category, plan)[1], cards: [] };
  const cards = plan.offerings?.length ? plan.offerings.map((item,index)=>[String(index+1).padStart(2,"0"),titleCase(item),"A considered "+(plan.offeringsKind==="products"?"part of the "+spec.name+" collection.":"offering from "+spec.name+", shaped around what you need.")]) : plan.features.length ? plan.features.slice(0,3).map((feature,index)=>[String(index+1).padStart(2,"0"),feature.title,feature.description]) : niche.cards;
  const contact = spec.pages.includes("contact") ? "contact.html" : "about.html";
  const links = spec.pages.filter(page=>page!=="index").slice(0,6).map(page=>'<a href="'+page+'.html">'+escapeHtml(titleCase(page))+' ↗</a>').join("");
  const heroDescription = plan.offerings?.length ? niche.description+" Explore "+plan.offerings.map(titleCase).join(", ")+" from "+spec.name+"." : niche.description;
  const difference = plan.differentiators?.length ? '<section class="niche-difference"><p class="eyebrow">WHAT SETS US APART</p><ul>'+plan.differentiators.map(item=>'<li>'+escapeHtml(titleCase(item))+'</li>').join("")+'</ul></section>' : "";
  const voice = plan.voice ? '<p class="niche-voice">BRAND VOICE / '+escapeHtml(plan.voice.toUpperCase())+'</p>' : "";
  return '<div class="niche-home niche-'+escapeHtml(niche.id)+'"><section class="niche-hero"><div class="niche-hero-copy"><p class="eyebrow">'+escapeHtml(niche.label.toUpperCase())+' / '+escapeHtml(spec.name.toUpperCase())+'</p><h1>'+escapeHtml(niche.title)+'</h1><p>'+escapeHtml(heroDescription)+'</p>'+voice+'<div class="niche-actions"><a class="button" href="'+contact+'">'+escapeHtml(plan.cta)+' ↗</a>'+(spec.pages.includes("services")?'<a class="text-link" href="services.html">Explore services ↓</a>':'')+'</div></div><div class="niche-visual" aria-hidden="true"><span class="niche-visual-index">FIELD NOTES / 01</span><strong>'+escapeHtml(spec.name.slice(0,1).toUpperCase())+'</strong><span class="niche-visual-caption">'+escapeHtml(niche.label)+'</span></div></section><section class="niche-offerings"><div class="niche-section-heading"><p class="eyebrow">BUILT AROUND YOUR NEEDS</p><h2>'+(plan.offeringsKind==="products"?"Explore the collection.":"What we can help with.")+'</h2></div><div class="niche-card-grid">'+cards.map(card=>'<article><span>'+escapeHtml(card[0])+'</span><h3>'+escapeHtml(card[1])+'</h3><p>'+escapeHtml(card[2])+'</p></article>').join("")+'</div></section>'+difference+'<section class="niche-next"><div><p class="eyebrow">YOUR NEXT STEP</p><h2>Start with what you need.</h2></div><a class="button" href="'+contact+'">'+escapeHtml(plan.cta)+' ↗</a></section><nav class="niche-page-links" aria-label="Explore more">'+links+'</nav></div>';
}

function getBriefStyles(spec) {
  const style = spec.plan?.style || "balanced";
  const base = ".niche-home{width:min(1240px,100%);margin:20px auto 0;padding:0 6vw}.niche-hero{display:grid;grid-template-columns:1.1fr .9fr;align-items:center;gap:6vw;min-height:590px;padding:70px 0}.niche-hero-copy{max-width:680px}.niche-hero h1{font-size:clamp(52px,7.5vw,96px);line-height:.94;letter-spacing:-.075em;margin:0 0 25px}.niche-hero-copy>p:not(.eyebrow){max-width:560px;color:var(--muted);font-size:17px}.niche-actions{display:flex;align-items:center;gap:22px;flex-wrap:wrap;margin-top:30px}.niche-visual{aspect-ratio:1;max-width:440px;width:100%;justify-self:center;background:var(--surface-alt);border:1px solid var(--line);display:flex;flex-direction:column;align-items:center;justify-content:center;position:relative;overflow:hidden}.niche-visual:before,.niche-visual:after{content:'';position:absolute;width:72%;aspect-ratio:1;border:1px solid var(--accent);border-radius:50%;opacity:.35}.niche-visual:after{width:48%;opacity:.55}.niche-visual strong{font:800 clamp(120px,20vw,230px)/1 ui-sans-serif;letter-spacing:-.12em;color:var(--accent);z-index:1}.niche-visual-index,.niche-visual-caption{position:absolute;z-index:2;font:10px ui-monospace,monospace;letter-spacing:.12em;color:var(--muted)}.niche-visual-index{top:20px;left:20px}.niche-visual-caption{bottom:20px;right:20px}.niche-offerings{padding:55px 0 80px;border-top:1px solid var(--line)}.niche-section-heading h2,.niche-next h2{font-size:clamp(32px,5vw,58px);line-height:1;letter-spacing:-.06em;margin:0}.niche-card-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-top:32px}.niche-card-grid article{padding:25px;background:var(--surface);border:1px solid var(--line);min-height:190px}.niche-card-grid article>span{font:11px ui-monospace,monospace;color:var(--accent)}.niche-card-grid h3{font-size:20px;margin:25px 0 8px}.niche-card-grid p{font-size:13px;color:var(--muted);margin:0}.niche-next{padding:55px 0;border-top:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:25px}.niche-page-links{display:flex;flex-wrap:wrap;gap:20px;padding:20px 0 45px;border-top:1px solid var(--line)}.niche-page-links a{font-size:12px;color:var(--muted);text-decoration:none}@media(max-width:760px){.niche-home{padding:0 7vw}.niche-hero{grid-template-columns:1fr;min-height:0;padding:55px 0;gap:30px}.niche-hero h1{font-size:clamp(48px,13vw,72px)}.niche-visual{max-width:310px}.niche-card-grid{grid-template-columns:1fr}.niche-next{align-items:flex-start;flex-direction:column}.niche-offerings{padding:45px 0 55px}}";
  const variants = [
    ".niche-hero{grid-template-columns:1.1fr .9fr}.niche-visual{justify-self:center}",
    ".niche-hero{grid-template-columns:1fr;max-width:980px;margin:auto}.niche-visual{max-width:360px;justify-self:start}",
    ".niche-hero{display:flex;flex-direction:column;align-items:center;text-align:center}.niche-hero-copy>p:not(.eyebrow){margin-left:auto;margin-right:auto}.niche-actions{justify-content:center}.niche-visual{max-width:340px}",
    ".niche-hero{grid-template-columns:.8fr 1.2fr}.niche-visual{grid-column:1;grid-row:1}.niche-hero-copy{grid-column:2;grid-row:1}@media(max-width:760px){.niche-hero{grid-template-columns:1fr}.niche-visual,.niche-hero-copy{grid-column:1;grid-row:auto}}"
  ];
  const rules = {
    luxury: ".style-luxury .niche-hero h1,.style-luxury .hero h1{font-family:Georgia,serif;font-weight:400;letter-spacing:-.065em}.style-luxury .niche-visual{border-radius:2px}.style-luxury .button{border-radius:2px;letter-spacing:.08em;text-transform:uppercase}",
    playful: ".style-playful .niche-visual{border-radius:48% 52% 42% 58%}.style-playful .niche-card-grid article{border-radius:22px}.style-playful .button{border-radius:999px}",
    minimal: ".style-minimal .niche-hero,.style-minimal .niche-offerings{padding-top:clamp(48px,7vw,82px);padding-bottom:clamp(48px,7vw,82px)}.style-minimal .niche-card-grid article{background:transparent;border-left:0;border-right:0;border-radius:0}",
    editorial: ".style-editorial .niche-hero h1,.style-editorial .hero h1{font-family:Georgia,serif;font-weight:500;letter-spacing:-.08em}.style-editorial .niche-visual{transform:rotate(-2deg)}.style-editorial .niche-section-heading h2{font-family:Georgia,serif}"
  };
  return base + (variants[spec.variant] || variants[0]) + (rules[style] || "");
}

function renderCategoryHome(spec) {
  const name = escapeHtml(spec.name);
  const contact = spec.pages.includes("contact") ? "contact.html" : "about.html";
  const about = spec.pages.includes("about") ? "about.html" : contact;
  const target = spec.category === "restaurant" ? (spec.pages.includes("menu") ? "menu.html" : contact)
    : spec.category === "ecommerce" ? (spec.pages.includes("products") ? "products.html" : contact)
    : spec.category === "portfolio" ? (spec.pages.includes("gallery") ? "gallery.html" : about)
    : spec.category === "saas" && spec.pages.includes("pricing") ? "pricing.html" : contact;
  const copy = getCopy("index", spec.category, spec.plan);
  const label = escapeHtml(spec.label.toUpperCase());
  if (spec.plan?.niche || spec.plan?.offerings?.length) return renderNicheHome(spec);
  if (spec.category === "restaurant") return '<div class="restaurant-home"><section class="restaurant-hero"><p class="eyebrow">EST. WITH CARE / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + target + '">Explore the menu ↗</a><div class="restaurant-plate" aria-hidden="true"><span>✳</span><small>FRESH · LOCAL · SEASONAL</small></div></section><section class="restaurant-menu"><div><p class="eyebrow">FROM OUR KITCHEN</p><h2>A menu with a sense of place.</h2><p>Seasonal favourites, made for sharing and savouring.</p></div><div class="menu-lines"><article><b>Something fresh</b><i>Seasonal selection</i></article><article><b>Something generous</b><i>Made to share</i></article><article><b>Something sweet</b><i>A lovely finish</i></article></div></section><section class="restaurant-story"><h2>Good food tastes better together.</h2><a class="button" href="' + about + '">Our story ↗</a></section></div>';
  if (spec.category === "portfolio") return '<div class="portfolio-home"><section class="portfolio-hero"><p class="eyebrow">INDEPENDENT CREATIVE PRACTICE / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><div class="portfolio-intro"><p>' + escapeHtml(copy[1]) + '</p><a class="text-link" href="' + target + '">Explore selected work ↓</a></div><div class="portfolio-orbit" aria-hidden="true"><span>CREATE<br>WITH<br>INTENT</span></div></section><section class="portfolio-work"><div class="portfolio-section-head"><span>01 / SELECTED PROJECTS</span><a href="' + target + '">View all work ↗</a></div><div class="project-mosaic"><a class="project-tile project-tile-a" href="' + target + '"><span>01 — ART DIRECTION</span><strong>Shape<br>and form.</strong></a><a class="project-tile project-tile-b" href="' + target + '"><span>02 — DIGITAL</span><strong>New<br>perspectives.</strong></a><a class="project-tile project-tile-c" href="' + target + '"><span>03 — EXPERIMENT</span><strong>Ideas in<br>motion.</strong></a></div></section><section class="portfolio-about"><p class="eyebrow">02 / THE PRACTICE</p><h2>Thoughtful work starts with better questions.</h2><a class="text-link" href="' + about + '">More about the practice ↗</a></section></div>';
  if (spec.category === "ecommerce") return '<div class="shop-home"><section class="shop-hero"><div class="shop-hero-copy"><p class="eyebrow">THE CONSIDERED COLLECTION / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + target + '">Shop the collection ↗</a></div><div class="shop-product-stage"><div class="shop-product product-one">FORM<small>OBJECT 01</small></div><div class="shop-product product-two">01</div><span class="shop-stage-note">NEW SEASON / 2027</span></div></section><section class="shop-categories"><div class="section-heading"><div><p class="eyebrow">FIND YOUR SOMETHING</p><h2>Explore the collection.</h2></div></div><div class="shop-category-grid"><a href="' + target + '"><span>01</span><b>Everyday objects</b><i>Useful by nature ↗</i></a><a href="' + target + '"><span>02</span><b>Home & living</b><i>Make space feel yours ↗</i></a><a href="' + target + '"><span>03</span><b>New arrivals</b><i>Just landed ↗</i></a></div></section><section class="shop-promise"><h2>Buy fewer things. Choose them well.</h2><a class="text-link" href="' + about + '">Our philosophy ↗</a></section></div>';
  if (spec.category === "saas") return '<div class="saas-home"><section class="saas-hero"><div class="saas-copy"><p class="eyebrow">A CLEARER WAY TO WORK / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + target + '">Get started ↗</a><div class="saas-proof"><span>BUILT FOR FOCUS</span><span>MADE TO SCALE</span><span>LESS FRICTION</span></div></div><div class="saas-dashboard"><div class="dash-top">WORKSPACE / OVERVIEW <i>•••</i></div><div class="dash-welcome">Good morning, team.</div><div class="dash-metrics"><div><small>PROJECTS</small><b>12</b></div><div><small>IN PROGRESS</small><b>08</b></div></div><div class="dash-bars"><span></span><span></span><span></span><span></span></div><div class="dash-bottom">YOUR WORK, IN ONE PLACE ↗</div></div></section><section class="saas-features"><p class="eyebrow">A BETTER WORKFLOW</p><h2>Clarity at every step.</h2><div class="saas-feature-list"><article><span>01</span><h3>Bring it together</h3><p>Keep important work and context connected.</p></article><article><span>02</span><h3>Know what matters</h3><p>See priorities clearly and decide with confidence.</p></article><article><span>03</span><h3>Keep momentum</h3><p>A calmer path from plan to progress.</p></article></div></section><section class="saas-bottom"><h2>Better work starts here.</h2><a class="button" href="' + target + '">Explore the platform ↗</a></section></div>';
  if (spec.category === "blog") return '<div class="journal-home"><section class="journal-masthead"><p class="eyebrow">INDEPENDENT IDEAS / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p></section><section class="journal-feature"><div class="journal-feature-art"><span>THE<br>BIG<br>IDEA.</span><small>FEATURED STORY / 01</small></div><article><p class="eyebrow">PERSPECTIVE · 8 MIN READ</p><h2>Why the most interesting ideas begin with curiosity.</h2><p>A thoughtful starting point for exploring new perspectives.</p><a class="text-link" href="' + target + '">Read the story ↗</a></article></section><section class="journal-latest"><div class="portfolio-section-head"><span>THE LATEST / 03 STORIES</span><a href="' + target + '">All stories ↗</a></div><div class="journal-list"><article><span>01 / NOTES</span><b>Small observations, bigger ideas.</b><i>5 min read ↗</i></article><article><span>02 / GUIDE</span><b>A practical guide to seeing things differently.</b><i>7 min read ↗</i></article><article><span>03 / PEOPLE</span><b>Conversations with curious minds.</b><i>4 min read ↗</i></article></div></section></div>';
  return '<div class="agency-home"><section class="agency-hero"><div><p class="eyebrow">STRATEGY · DESIGN · DELIVERY / ' + label + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p>' + escapeHtml(copy[1]) + '</p><a class="button" href="' + contact + '">Start a conversation ↗</a></div><div class="agency-monogram" aria-hidden="true"><span>' + name.slice(0,1) + '</span><small>THOUGHTFUL WORK / EST. 2027</small></div></section><section class="agency-services"><div><p class="eyebrow">WHAT WE DO</p><h2>From the first question to the final detail.</h2></div><div class="agency-service-list"><a href="' + target + '"><span>01</span><b>Strategy & direction</b><i>↗</i></a><a href="' + target + '"><span>02</span><b>Design & experience</b><i>↗</i></a><a href="' + target + '"><span>03</span><b>Build & delivery</b><i>↗</i></a></div></section><section class="agency-note"><h2>Let’s make the next thing matter.</h2><a class="text-link" href="' + contact + '">Tell us what you are thinking ↗</a></section></div>';
}

function getVariantStyles(spec) {
  const patterns = {
    restaurant: [
      ".restaurant-hero{display:grid;grid-template-columns:1.1fr .9fr;align-items:center;gap:4vw}.restaurant-plate{right:6%;width:min(30vw,350px)}",
      ".restaurant-hero{display:flex;flex-direction:column;align-items:flex-start;padding-bottom:390px}.restaurant-plate{right:9%;top:auto;bottom:35px;width:min(34vw,340px)}",
      ".restaurant-hero{text-align:center;display:flex;flex-direction:column;align-items:center}.restaurant-hero>p:not(.eyebrow){margin-left:auto;margin-right:auto}.restaurant-plate{position:relative;right:auto;top:auto;margin:35px auto 0;width:min(34vw,340px)}",
      ".restaurant-hero{display:grid;grid-template-columns:.85fr 1.15fr;align-items:center}.restaurant-hero h1{grid-column:1;grid-row:1}.restaurant-hero>p:not(.eyebrow){grid-column:1}.restaurant-plate{position:relative;grid-column:2;grid-row:1/4;right:auto;top:auto;width:min(32vw,360px);justify-self:center}"
    ],
    portfolio: [
      ".portfolio-hero{display:flex;flex-direction:column;align-items:flex-start}.portfolio-intro{max-width:100%;width:100%}.portfolio-orbit{right:7%;top:24%}",
      ".portfolio-hero{display:flex;flex-direction:column;justify-content:center;min-height:760px}.portfolio-hero h1{max-width:720px}.portfolio-intro{margin-left:auto;max-width:560px}.portfolio-orbit{right:9%;top:12%;width:170px}",
      ".portfolio-hero{text-align:center;display:flex;flex-direction:column;align-items:center}.portfolio-intro{flex-direction:column;align-items:center}.portfolio-orbit{position:relative;right:auto;top:auto;margin:35px auto 0}",
      ".portfolio-hero{display:grid;grid-template-columns:1.2fr .8fr;align-items:center;gap:3vw}.portfolio-hero>.eyebrow,.portfolio-hero h1,.portfolio-intro{grid-column:1}.portfolio-orbit{position:relative;grid-column:2;grid-row:1/4;right:auto;top:auto;width:min(22vw,250px);justify-self:center}"
    ],
    ecommerce: [
      ".shop-hero{grid-template-columns:1.1fr .9fr}.shop-product-stage{min-height:500px}",
      ".shop-hero{grid-template-columns:1fr;gap:30px}.shop-product-stage{min-height:540px;max-width:760px;width:100%;margin:auto}",
      ".shop-hero{grid-template-columns:.85fr 1.15fr}.shop-hero-copy{grid-column:2;grid-row:1}.shop-product-stage{grid-column:1;grid-row:1;min-height:470px}",
      ".shop-hero{grid-template-columns:1fr;max-width:1050px;margin:auto;text-align:center}.shop-hero-copy>p:not(.eyebrow){margin-left:auto;margin-right:auto}.shop-product-stage{min-height:440px}"
    ],
    saas: [
      ".saas-hero{grid-template-columns:1.15fr .85fr}.saas-dashboard{transform:rotate(0);border-radius:4px}",
      ".saas-hero{grid-template-columns:1fr;max-width:1100px;margin:auto}.saas-dashboard{max-width:760px;width:100%;margin:20px auto 0}",
      ".saas-hero{grid-template-columns:.8fr 1.2fr}.saas-copy{grid-column:2;grid-row:1}.saas-dashboard{grid-column:1;grid-row:1;transform:rotate(-2deg)}",
      ".saas-hero{display:flex;flex-direction:column;text-align:center;align-items:center}.saas-copy>p:not(.eyebrow){margin-left:auto;margin-right:auto}.saas-proof{justify-content:center}.saas-dashboard{width:min(100%,760px);margin-top:25px;transform:none}"
    ],
    blog: [
      ".journal-masthead{max-width:1100px;margin:auto}.journal-masthead h1{max-width:720px}.journal-feature{grid-template-columns:1.2fr .8fr}",
      ".journal-masthead{text-align:center}.journal-masthead h1,.journal-masthead>p:last-child{margin-left:auto;margin-right:auto}.journal-feature{grid-template-columns:1fr;max-width:850px;margin:auto}.journal-feature-art{min-height:300px}",
      ".journal-masthead{padding-top:130px;padding-bottom:110px}.journal-feature{grid-template-columns:.8fr 1.2fr}.journal-feature-art{min-height:500px}",
      ".journal-masthead{display:grid;grid-template-columns:1fr .7fr;align-items:end;gap:30px}.journal-masthead h1{grid-column:1/-1}.journal-masthead>p:last-child{grid-column:2}.journal-feature{grid-template-columns:1fr 1fr}"
    ],
    agency: [
      ".agency-hero{grid-template-columns:1.2fr .8fr}.agency-monogram{border-radius:0;transform:rotate(4deg)}",
      ".agency-hero{grid-template-columns:1fr;text-align:center}.agency-hero>div>p:not(.eyebrow){margin-left:auto;margin-right:auto}.agency-monogram{width:55%;margin:35px auto 0}",
      ".agency-hero{grid-template-columns:.75fr 1.25fr}.agency-monogram{grid-column:1;grid-row:1}.agency-hero>div{grid-column:2;grid-row:1}",
      ".agency-hero{display:flex;flex-direction:column;align-items:flex-start}.agency-monogram{width:100%;max-width:330px;align-self:flex-end;border-radius:50%}.agency-services{grid-template-columns:1fr 1fr}"
    ],
    business: [
      ".hero{grid-template-columns:1.1fr .9fr}.feature-grid{grid-template-columns:repeat(3,1fr)}",
      ".hero{grid-template-columns:1fr;min-height:720px}.hero-art{width:min(48vw,430px);margin-left:auto;margin-top:-65px}.feature-grid{grid-template-columns:1fr 1fr}",
      ".hero{text-align:center;justify-items:center}.hero-copy-wrap{margin:auto}.hero-art{width:min(56vw,390px);margin:25px auto 0}.feature-grid{grid-template-columns:repeat(3,1fr)}",
      ".hero{grid-template-columns:.8fr 1.2fr;min-height:700px}.hero-copy-wrap{grid-column:2;grid-row:1}.hero-art{grid-column:1;grid-row:1;transform:rotate(-5deg) scale(.94)}.feature-grid{grid-template-columns:1fr}"
    ]
  };
  const rules = patterns[spec.category] || patterns.business;
  const mobile = spec.category === "restaurant" ? ".restaurant-hero{display:flex;flex-direction:column;align-items:flex-start}.restaurant-plate{position:relative;right:auto;top:auto;bottom:auto;width:210px;margin:28px auto 0}"
    : spec.category === "portfolio" ? ".portfolio-hero{display:flex;flex-direction:column;align-items:flex-start}.portfolio-orbit{position:relative;right:auto;top:auto;width:125px;margin:28px auto 0}.portfolio-intro{flex-direction:column;align-items:flex-start}"
    : spec.category === "ecommerce" ? ".shop-hero{display:grid;grid-template-columns:1fr}.shop-hero-copy,.shop-product-stage{grid-column:1;grid-row:auto}.shop-product-stage{min-height:320px}"
    : spec.category === "saas" ? ".saas-hero{display:grid;grid-template-columns:1fr}.saas-copy,.saas-dashboard{grid-column:1;grid-row:auto}.saas-dashboard{margin-top:20px}"
    : spec.category === "blog" ? ".journal-masthead{display:block;text-align:left}.journal-feature{grid-template-columns:1fr}.journal-feature-art{min-height:300px}"
    : spec.category === "agency" ? ".agency-hero{display:grid;grid-template-columns:1fr}.agency-hero>div,.agency-monogram{grid-column:1;grid-row:auto}.agency-monogram{width:70%;margin:25px auto}"
    : ".hero{display:grid;grid-template-columns:1fr}.hero-copy-wrap,.hero-art{grid-column:1;grid-row:auto}.feature-grid{grid-template-columns:1fr}";
  return (rules[spec.variant] || rules[0]) + "@media(max-width:760px){" + mobile + "}";
}

function renderPage(path, spec) {
  const page = path === "index.html" ? "index" : path.replace(/\.html$/, "");
  const copy = getCopy(page, spec.category, spec.plan);
  const nav = spec.pages.map(id => '<a href="' + (id === "index" ? "index.html" : id + ".html") + '"' + (id === page ? ' aria-current="page"' : "") + '>' + escapeHtml(id === "index" ? "Home" : titleCase(id)) + '</a>').join("");
  const isHome = page === "index";
  const body = page === "contact"
    ? '<form class="contact-form" id="contact-form"><label>Your name<input name="name" autocomplete="name" required></label><label>Email address<input name="email" type="email" autocomplete="email" required></label><label>How can we help?<textarea name="message" rows="4" required></textarea></label><button class="button" type="submit">Send message <span aria-hidden="true">↗</span></button><p class="form-status" id="form-status" role="status">Demo form: no message is sent to a server.</p></form>'
    : '<div class="feature-grid">' + renderCards(spec.category, page, spec.plan) + '</div>';
  const visual = spec.layout === "split"
    ? '<div class="hero-art hero-art-' + spec.category + '" aria-hidden="true"><div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div><div class="art-core"><span>' + escapeHtml(spec.name.slice(0, 1).toUpperCase()) + '</span></div><div class="art-caption">' + escapeHtml(spec.label) + '<i> / 0' + (spec.variant + 1) + '</i></div></div>'
    : '<div class="hero-stamp" aria-hidden="true"><span>' + escapeHtml(spec.name.slice(0, 1).toUpperCase()) + '</span><small>MADE WITH INTENTION</small></div>';
  const stats = spec.category === "portfolio"
    ? [["01", "Curiosity", "A starting point for every project"], ["02", "Collaboration", "Better ideas, made together"], ["03", "Craft", "Care in every detail"]]
    : [["01", "Thoughtful", "Every detail has a reason"], ["02", "Purposeful", "Made around what matters"], ["03", "Human", "Designed for real people"]];
  const heroMarkup = '<section class="hero"><div class="hero-copy-wrap"><p class="eyebrow"><span class="eyebrow-dot"></span>' + escapeHtml(spec.label) + ' <span class="eyebrow-separator">/</span> ' + (isHome ? "WELCOME" : escapeHtml(titleCase(page))) + '</p><h1>' + escapeHtml(copy[0]) + '</h1><p class="hero-copy">' + escapeHtml(copy[1]) + '</p><a class="button" href="' + (isHome ? (spec.pages.includes("contact") ? "contact.html" : "about.html") : "index.html") + '">' + escapeHtml(copy[2]) + ' <span aria-hidden="true">↗</span></a><div class="hero-note"><span class="note-line"></span><span>Considered in every detail</span></div></div>' + visual + '</section>';
  const extra = isHome ? renderCategoryHome(spec) : '<section class="content"><div class="section-heading"><div><p class="eyebrow">A CLOSER LOOK</p><h2>' + escapeHtml(page === "about" ? "What guides us." : "The details matter.") + '</h2></div><span class="section-index">01 — 03</span></div>' + body + '</section>'
  return '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n<meta name="description" content="' + escapeHtml(copy[1]) + '">\n<meta name="theme-color" content="' + spec.colors.background + '">\n<title>' + escapeHtml(isHome ? spec.name : titleCase(page) + " · " + spec.name) + '</title>\n<link rel="stylesheet" href="styles.css">\n<style data-generator-variant="' + spec.variant + '">' + getVariantStyles(spec) + getBriefStyles(spec) + '</style>\n</head>\n<body class="template-' + spec.category + ' layout-' + spec.layout + ' variant-' + spec.variant + ' style-' + spec.plan.style + '">\n<header class="site-header"><a class="wordmark" href="index.html"><span class="wordmark-mark">' + escapeHtml(spec.name.slice(0, 1).toUpperCase()) + '</span><span>' + escapeHtml(spec.name) + '<small>' + escapeHtml(spec.label) + '</small></span></a><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button><nav id="site-nav" class="site-nav">' + nav + '<a class="nav-contact" href="' + (spec.pages.includes("contact") ? "contact.html" : "about.html") + '">Let’s talk <span aria-hidden="true">↗</span></a></nav></header>\n<main>' + (isHome ? extra : heroMarkup + '<section class="intro-band compact-intro"><p class="eyebrow">A LITTLE MORE CONTEXT</p><h2>' + escapeHtml(copy[1]) + '</h2></section>' + extra) + '</main>\n<footer class="site-footer"><a class="footer-brand" href="index.html">' + escapeHtml(spec.name) + '</a><span>© <span data-year></span> ' + escapeHtml(spec.name) + '</span><span>Built with intention · ASTRALORE Studio</span></footer>\n<script src="app.js"></script>\n</body>\n</html>';
}

function renderStyles(theme) {
  return ':root{color-scheme:' + (theme.background.startsWith("#f") ? "light" : "dark") + ';--bg:' + theme.background + ';--surface:' + theme.surface + ';--surface-alt:' + theme.surfaceAlt + ';--text:' + theme.text + ';--muted:' + theme.muted + ';--accent:' + theme.accent + ';--accent-text:' + theme.accentText + ';--line:' + theme.line + ';--glow:' + theme.glow + ';font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);line-height:1.65;-webkit-font-smoothing:antialiased}a{color:inherit}.site-header{width:min(1240px,100%);margin:auto;padding:24px 6vw;display:flex;align-items:center;justify-content:space-between;gap:24px}.wordmark{display:flex;align-items:center;gap:11px;text-decoration:none;font-size:15px;font-weight:800;letter-spacing:-.04em}.wordmark-mark{width:36px;height:36px;display:grid;place-items:center;border:1px solid var(--line);border-radius:50%;color:var(--accent);font-size:16px}.wordmark small{display:block;color:var(--muted);font-size:9px;font-weight:600;letter-spacing:.13em;text-transform:uppercase}.site-nav{display:flex;align-items:center;gap:clamp(14px,2.5vw,30px)}.site-nav a{color:var(--muted);text-decoration:none;font-size:12px;font-weight:600;transition:color .2s}.site-nav a:hover,.site-nav a[aria-current=page]{color:var(--text)}.site-nav .nav-contact{padding:10px 15px;border:1px solid var(--line);border-radius:999px;color:var(--text)}.nav-contact span{color:var(--accent);margin-left:8px}.menu-toggle{display:none}.hero{position:relative;isolation:isolate;overflow:hidden;width:min(1240px,100%);min-height:590px;margin:22px auto 0;padding:clamp(58px,9vw,112px) 6vw;display:grid;grid-template-columns:minmax(0,1.1fr) minmax(280px,.9fr);align-items:center;gap:5vw}.hero:before{content:"";position:absolute;z-index:-1;inset:0;background:radial-gradient(ellipse at 78% 45%,color-mix(in srgb,var(--glow) 17%,transparent),transparent 48%);pointer-events:none}.hero-copy-wrap{max-width:670px;position:relative;z-index:1}.eyebrow{margin:0 0 22px;color:var(--accent);font:700 10px/1.4 ui-monospace,SFMono-Regular,monospace;letter-spacing:.17em;text-transform:uppercase}.eyebrow-dot{display:inline-block;width:7px;height:7px;margin-right:9px;border-radius:50%;background:var(--accent);box-shadow:0 0 14px var(--glow)}.eyebrow-separator{padding:0 8px;color:var(--muted)}.hero h1{max-width:760px;margin:0;font-size:clamp(48px,7.5vw,94px);font-weight:680;line-height:.99;letter-spacing:-.075em;text-wrap:balance}.hero-copy{max-width:550px;margin:27px 0 0;color:var(--muted);font-size:clamp(15px,1.5vw,18px);line-height:1.8}.button{display:inline-flex;align-items:center;gap:20px;margin-top:30px;padding:14px 19px;border:1px solid var(--accent);border-radius:5px;background:var(--accent);color:var(--accent-text);text-decoration:none;font-size:12px;font-weight:800;transition:transform .2s,filter .2s}.button:hover{transform:translateY(-2px);filter:brightness(1.06)}.button span{font-size:16px}.hero-note{display:flex;align-items:center;gap:11px;margin-top:45px;color:var(--muted);font-size:10px;letter-spacing:.04em}.note-line{width:35px;height:1px;background:var(--accent)}.hero-art{position:relative;justify-self:center;width:min(100%,420px);aspect-ratio:1;border-radius:48% 52% 45% 55%;background:radial-gradient(circle at 50% 48%,color-mix(in srgb,var(--glow) 30%,var(--surface)),var(--surface) 58%,transparent 70%);display:grid;place-items:center}.hero-art:before,.hero-art:after{content:"";position:absolute;inset:8%;border:1px solid color-mix(in srgb,var(--accent) 38%,transparent);border-radius:50%;transform:rotate(-24deg) scaleY(.58)}.hero-art:after{transform:rotate(58deg) scaleY(.58)}.art-orbit{position:absolute;border:1px solid color-mix(in srgb,var(--accent) 30%,transparent);border-radius:50%;inset:17% 4%;transform:rotate(35deg)}.orbit-two{transform:rotate(-48deg)}.art-core{width:43%;aspect-ratio:1;border-radius:42% 58% 56% 44%;display:grid;place-items:center;background:linear-gradient(145deg,var(--accent),var(--glow));color:var(--accent-text);font-size:clamp(50px,8vw,100px);font-weight:800;letter-spacing:-.1em;box-shadow:0 24px 80px color-mix(in srgb,var(--glow) 28%,transparent);transform:rotate(-8deg)}.art-core span{transform:rotate(8deg)}.art-caption{position:absolute;bottom:11%;right:0;color:var(--muted);font:10px ui-monospace,monospace;letter-spacing:.12em}.art-caption i{color:var(--accent);font-style:normal}.hero-stamp{justify-self:center;width:min(270px,75%);aspect-ratio:1;border:1px solid color-mix(in srgb,var(--accent) 40%,var(--line));border-radius:50%;display:grid;place-items:center;position:relative;background:radial-gradient(circle,var(--surface),transparent 70%)}.hero-stamp:before,.hero-stamp:after{content:"";position:absolute;inset:12%;border:1px dashed var(--line);border-radius:50%}.hero-stamp:after{inset:25%;border-style:solid;border-color:color-mix(in srgb,var(--accent) 35%,transparent)}.hero-stamp span{font-size:clamp(90px,14vw,160px);font-weight:800;line-height:1;color:var(--accent);letter-spacing:-.12em}.hero-stamp small{position:absolute;bottom:17%;font:9px ui-monospace,monospace;letter-spacing:.18em;color:var(--muted)}.intro-band{padding:95px 12vw 105px;text-align:center;background:var(--surface);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}.intro-band .eyebrow{margin-bottom:18px}.intro-band h2{max-width:850px;margin:0 auto;font-size:clamp(30px,4.7vw,56px);line-height:1.08;letter-spacing:-.06em;text-wrap:balance}.intro-band>p:last-child{max-width:650px;margin:22px auto 0;color:var(--muted);font-size:14px;line-height:1.85}.content{width:min(1120px,100%);margin:auto;padding:100px 6vw}.section-heading{display:flex;align-items:end;justify-content:space-between;gap:20px;margin-bottom:34px}.section-heading .eyebrow{margin-bottom:12px}.section-heading h2{margin:0;font-size:clamp(30px,4vw,48px);line-height:1.08;letter-spacing:-.06em}.section-index{color:var(--muted);font:10px ui-monospace,monospace;letter-spacing:.12em}.feature-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:15px}.feature-card{position:relative;min-height:235px;padding:26px;border:1px solid var(--line);border-radius:8px;background:var(--surface);transition:transform .2s,border-color .2s}.feature-card:hover{transform:translateY(-5px);border-color:var(--accent)}.card-number{display:inline-flex;color:var(--accent);font:11px ui-monospace,monospace;letter-spacing:.1em}.feature-card h3{margin:48px 0 10px;font-size:19px;letter-spacing:-.04em}.feature-card p{max-width:270px;margin:0;color:var(--muted);font-size:13px;line-height:1.75}.card-arrow{position:absolute;top:23px;right:24px;color:var(--muted);font-size:17px}.statement-band{padding:78px 6vw;text-align:center;background:var(--surface-alt);border-block:1px solid var(--line)}.statement-band>p:not(.eyebrow){margin:12px 0 18px;font-size:clamp(32px,5vw,58px);font-weight:650;line-height:1.1;letter-spacing:-.06em}.text-link{color:var(--accent);font-size:12px;font-weight:700;text-decoration:none}.closing-content{display:flex;align-items:center;justify-content:space-between;gap:30px}.closing-content .eyebrow{margin-bottom:12px}.closing-content h2{margin:0;font-size:clamp(32px,4vw,48px);letter-spacing:-.06em}.closing-copy{max-width:470px;color:var(--muted);font-size:14px}.closing-content .button{flex-shrink:0;margin:0}.compact-intro{padding-top:60px;padding-bottom:65px}.compact-intro h2{font-size:clamp(24px,3.5vw,40px)}.contact-form{max-width:620px;display:grid;gap:17px}.contact-form label{display:grid;gap:8px;color:var(--muted);font-size:12px;font-weight:650}.contact-form input,.contact-form textarea{width:100%;padding:13px 14px;border:1px solid var(--line);border-radius:5px;background:var(--surface);color:var(--text);font:inherit}.contact-form input:focus,.contact-form textarea:focus{outline:2px solid var(--accent);outline-offset:2px}.form-status{margin:0;color:var(--muted);font-size:12px}.site-footer{width:min(1120px,100%);margin:auto;padding:27px 6vw;display:flex;justify-content:space-between;align-items:center;gap:18px;border-top:1px solid var(--line);color:var(--muted);font-size:10px}.footer-brand{color:var(--text);font-weight:800;text-decoration:none}.menu-toggle{border:1px solid var(--line);border-radius:5px;padding:8px 12px;background:var(--surface);color:var(--text)}body.layout-centered .hero{grid-template-columns:1fr;text-align:center;min-height:660px}body.layout-centered .hero-copy-wrap{margin:auto}body.layout-centered .hero-copy{margin-left:auto;margin-right:auto}body.layout-centered .hero-note{justify-content:center}body.layout-centered .hero-stamp{margin:0 auto}body.layout-editorial .hero{grid-template-columns:minmax(0,1.35fr) minmax(220px,.65fr);min-height:680px}body.layout-editorial .hero h1{font-family:Georgia,serif;font-weight:500;letter-spacing:-.065em}body.variant-1 .hero-art{border-radius:18px;transform:rotate(3deg)}body.variant-1 .art-core{border-radius:18px;transform:rotate(0)}body.variant-2 .hero-art{border-radius:8px 48% 8px 48%}body.variant-2 .feature-card:nth-child(2){transform:translateY(18px)}body.variant-2 .feature-card:nth-child(2):hover{transform:translateY(13px)}body.variant-1 .feature-card{border-radius:2px}body.variant-2 .feature-card{border-radius:22px}body.variant-1 .intro-band{background:var(--bg)}body.variant-2 .intro-band{background:var(--surface-alt)}@media(max-width:760px){.site-header{padding:18px 6vw;flex-wrap:wrap}.menu-toggle{display:block}.site-nav{display:none;width:100%;align-items:stretch;flex-direction:column;gap:0;padding-top:8px}.site-nav.open{display:flex}.site-nav a{padding:11px 2px;border-bottom:1px solid var(--line)}.site-nav .nav-contact{margin-top:10px;padding:11px;border:1px solid var(--line)}.hero{min-height:0;margin-top:8px;padding-top:64px;padding-bottom:64px;grid-template-columns:1fr;gap:45px}.hero h1{font-size:clamp(48px,13vw,76px)}.hero-art{width:min(78vw,340px)}.hero-stamp{width:min(58vw,230px)}.intro-band{padding:70px 8vw}.content{padding:70px 6vw}.feature-grid{grid-template-columns:1fr;gap:11px}.feature-card{min-height:185px}.feature-card h3{margin-top:30px}.closing-content{align-items:flex-start;flex-direction:column}.site-footer{align-items:flex-start;flex-direction:column;gap:7px;padding:24px 6vw}}@media(min-width:761px) and (max-width:980px){.hero{grid-template-columns:minmax(0,1.2fr) minmax(220px,.8fr);gap:2vw}.hero h1{font-size:clamp(48px,7vw,72px)}.feature-grid{gap:10px}.feature-card{padding:20px}} .restaurant-hero{position:relative;min-height:690px;padding:105px 9vw 90px;background:var(--surface);overflow:hidden}.restaurant-hero h1{position:relative;z-index:1;max-width:740px;font-family:Georgia,serif;font-size:clamp(60px,9vw,116px);font-weight:500;line-height:.92;letter-spacing:-.07em}.restaurant-hero>p:not(.eyebrow){max-width:480px;color:var(--muted);font-size:17px}.restaurant-plate{position:absolute;right:10%;top:18%;width:min(34vw,390px);aspect-ratio:1;border:1px solid var(--accent);border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle,var(--surface-alt) 0 34%,transparent 35% 45%,var(--surface-alt) 46% 48%,transparent 49%)}.restaurant-plate span{font-size:100px;color:var(--accent)}.restaurant-plate small{position:absolute;bottom:13%;font:10px monospace;letter-spacing:.16em}.restaurant-menu{display:grid;grid-template-columns:1fr 1.1fr;gap:8vw;padding:100px 10vw}.restaurant-menu h2,.restaurant-story h2,.portfolio-about h2,.shop-promise h2,.saas-features h2,.agency-services h2{font-size:clamp(34px,5vw,62px);line-height:1.03;letter-spacing:-.06em}.menu-lines article{display:flex;justify-content:space-between;gap:16px;padding:22px 0;border-bottom:1px solid var(--line)}.menu-lines b{font-family:Georgia,serif;font-size:20px}.menu-lines i{color:var(--muted);font-size:12px}.restaurant-story,.shop-promise,.agency-note{padding:100px 10vw;text-align:center;background:var(--surface-alt)}.portfolio-hero{position:relative;min-height:650px;padding:100px 9vw 80px;overflow:hidden}.portfolio-hero h1{max-width:900px;font-size:clamp(76px,13vw,170px);line-height:.82;letter-spacing:-.1em;font-weight:750}.portfolio-intro{display:flex;justify-content:space-between;align-items:end;gap:30px;max-width:720px;margin-top:45px}.portfolio-intro p{max-width:430px;color:var(--muted);font-size:17px}.portfolio-orbit{position:absolute;right:8%;top:25%;width:220px;aspect-ratio:1;border-radius:50%;border:1px solid var(--accent);display:grid;place-items:center;transform:rotate(12deg);color:var(--accent);font:700 18px/1.1 monospace;text-align:center}.portfolio-work,.journal-latest{padding:80px 9vw}.portfolio-section-head{display:flex;justify-content:space-between;padding-bottom:18px;border-bottom:1px solid var(--line);font:11px monospace;letter-spacing:.1em}.portfolio-section-head a{color:var(--accent);text-decoration:none}.project-mosaic{display:grid;grid-template-columns:1.2fr .8fr;gap:16px;margin-top:25px}.project-tile{min-height:310px;padding:26px;display:flex;flex-direction:column;justify-content:space-between;text-decoration:none;background:var(--surface-alt);color:var(--text)}.project-tile span{font:10px monospace;letter-spacing:.12em}.project-tile strong{font-size:clamp(34px,5vw,62px);line-height:.95;letter-spacing:-.07em}.project-tile-b{background:var(--accent);color:var(--accent-text)}.project-tile-c{grid-column:1/-1;min-height:210px}.portfolio-about{padding:100px 12vw;background:var(--surface);text-align:center}.shop-hero{min-height:650px;padding:90px 8vw;display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:5vw;background:var(--surface)}.shop-hero h1{font-family:Georgia,serif;font-size:clamp(58px,8vw,104px);font-weight:500;line-height:.94;letter-spacing:-.07em}.shop-hero-copy>p:not(.eyebrow){max-width:440px;color:var(--muted);font-size:17px}.shop-product-stage{position:relative;min-height:430px;background:var(--surface-alt);display:grid;place-items:center;overflow:hidden}.shop-product{display:grid;place-items:center;box-shadow:0 25px 65px #0002;font-family:Georgia,serif}.product-one{width:48%;height:65%;background:var(--accent);color:var(--accent-text);font-size:40px;transform:rotate(-9deg)}.product-one small{font:10px monospace}.product-two{position:absolute;right:10%;bottom:12%;width:110px;height:150px;background:var(--text);color:var(--bg);font-size:45px;transform:rotate(12deg)}.shop-stage-note{position:absolute;top:20px;left:22px;font:10px monospace;line-height:1.6}.shop-categories{padding:90px 8vw}.shop-category-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.shop-category-grid a{min-height:190px;padding:22px;background:var(--surface-alt);display:flex;flex-direction:column;justify-content:space-between;text-decoration:none}.shop-category-grid span{color:var(--accent);font:11px monospace}.shop-category-grid b{font:26px Georgia,serif}.shop-category-grid i{font-size:11px;color:var(--muted);font-style:normal}.shop-promise h2{font:clamp(40px,6vw,76px)/.98 Georgia,serif}.saas-hero{padding:90px 7vw;display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:5vw;min-height:650px}.saas-copy h1{font-size:clamp(52px,7vw,88px);line-height:.98;letter-spacing:-.08em}.saas-copy>p:not(.eyebrow){max-width:480px;color:var(--muted);font-size:17px}.saas-proof{display:flex;flex-wrap:wrap;gap:18px;margin-top:50px;color:var(--muted);font:9px monospace;letter-spacing:.1em}.saas-dashboard{padding:24px;background:var(--surface);border:1px solid var(--line);border-radius:14px;box-shadow:0 35px 90px #0002;transform:rotate(1.5deg)}.dash-top,.dash-bottom{display:flex;justify-content:space-between;color:var(--muted);font:10px monospace;letter-spacing:.1em}.dash-welcome{padding:35px 0 20px;font-size:22px;font-weight:700}.dash-metrics{display:grid;grid-template-columns:1fr 1fr;gap:12px}.dash-metrics div{padding:18px;background:var(--surface-alt);display:grid;gap:8px}.dash-metrics small{color:var(--muted);font:9px monospace}.dash-metrics b{font-size:34px}.dash-bars{display:grid;gap:10px;padding:28px 0}.dash-bars span{height:9px;background:var(--accent);border-radius:20px}.dash-bars span:nth-child(2){width:70%;opacity:.7}.dash-bars span:nth-child(3){width:90%;opacity:.5}.dash-bars span:nth-child(4){width:48%;opacity:.35}.saas-features{padding:90px 9vw;background:var(--surface)}.saas-feature-list{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:45px}.saas-feature-list article{border-top:1px solid var(--line);padding-top:20px}.saas-feature-list article span{color:var(--accent);font:11px monospace}.saas-feature-list h3{font-size:22px}.saas-feature-list p{color:var(--muted);font-size:13px}.saas-bottom{padding:75px 8vw;display:flex;align-items:center;justify-content:space-between;gap:20px}.saas-bottom h2{font-size:clamp(30px,4vw,48px);letter-spacing:-.06em}.journal-masthead{padding:90px 10vw 70px;border-bottom:1px solid var(--line)}.journal-masthead h1{max-width:850px;font:clamp(70px,12vw,150px)/.85 Georgia,serif;letter-spacing:-.08em}.journal-masthead>p:last-child{max-width:560px;color:var(--muted);font-size:17px}.journal-feature{padding:70px 10vw;display:grid;grid-template-columns:1fr 1fr;gap:6vw;align-items:center}.journal-feature-art{min-height:390px;padding:25px;background:var(--accent);color:var(--accent-text);display:flex;flex-direction:column;justify-content:space-between}.journal-feature-art span{font-size:clamp(60px,9vw,110px);font-weight:900;line-height:.78;letter-spacing:-.1em}.journal-feature-art small{font:10px monospace;letter-spacing:.1em}.journal-feature h2{font:clamp(32px,4vw,52px)/1.02 Georgia,serif;letter-spacing:-.05em}.journal-feature article>p:not(.eyebrow){color:var(--muted)}.journal-list article{display:grid;grid-template-columns:.7fr 2fr .5fr;gap:18px;padding:22px 0;border-bottom:1px solid var(--line);align-items:center}.journal-list span,.journal-list i{font:10px monospace;color:var(--muted);font-style:normal}.agency-hero{padding:100px 9vw;min-height:630px;display:grid;grid-template-columns:1fr .7fr;gap:5vw;align-items:center}.agency-hero h1{font-size:clamp(60px,9vw,110px);line-height:.9;letter-spacing:-.09em}.agency-hero>div>p:not(.eyebrow){max-width:500px;color:var(--muted);font-size:17px}.agency-monogram{aspect-ratio:1;border:1px solid var(--accent);border-radius:50%;display:grid;place-items:center;position:relative;color:var(--accent)}.agency-monogram span{font-size:clamp(100px,18vw,200px);font-weight:800;letter-spacing:-.13em}.agency-monogram small{position:absolute;bottom:17%;font:9px monospace;letter-spacing:.1em;text-align:center}.agency-services{padding:90px 9vw;display:grid;grid-template-columns:1fr 1.2fr;gap:7vw;background:var(--surface)}.agency-service-list a{display:grid;grid-template-columns:40px 1fr 20px;gap:15px;padding:20px 0;border-bottom:1px solid var(--line);text-decoration:none}.agency-service-list span,.agency-service-list i{color:var(--accent);font:12px monospace}.agency-service-list b{font-size:19px}.agency-note h2{font-size:clamp(32px,5vw,60px);letter-spacing:-.06em}@media(max-width:760px){.restaurant-hero{padding:70px 7vw 300px}.restaurant-plate{width:210px;right:8%;top:auto;bottom:25px}.restaurant-menu,.shop-hero,.saas-hero,.journal-feature,.agency-hero,.agency-services{grid-template-columns:1fr;padding:65px 7vw}.portfolio-hero{padding:70px 7vw;min-height:590px}.portfolio-orbit{width:125px;top:auto;bottom:35px;right:8%}.portfolio-intro{align-items:flex-start;flex-direction:column}.project-mosaic{grid-template-columns:1fr}.project-tile-c{grid-column:auto}.shop-product-stage{min-height:320px}.shop-category-grid,.saas-feature-list{grid-template-columns:1fr}.saas-bottom{align-items:flex-start;flex-direction:column}.journal-masthead{padding:65px 7vw}.journal-list article{grid-template-columns:1fr;gap:6px}.agency-monogram{width:70%;margin:auto}.restaurant-story,.shop-promise,.agency-note{padding:70px 7vw}}body.variant-0 .feature-card{border-radius:3px}body.variant-1 .hero{grid-template-columns:1fr;min-height:720px;padding-top:100px}body.variant-1 .hero h1{font-family:Georgia,serif;font-weight:500;font-size:clamp(64px,10vw,132px);line-height:.9}body.variant-1 .hero-art{width:min(48vw,430px);margin-left:auto;margin-top:-65px}body.variant-1 .feature-grid{grid-template-columns:1fr 1fr}body.variant-1 .feature-card:nth-child(2){margin-top:45px}body.variant-1 .feature-card:nth-child(3){grid-column:1/-1}body.variant-2 .hero{grid-template-columns:1fr;text-align:center;justify-items:center;padding-top:85px}body.variant-2 .hero-copy{margin-left:auto;margin-right:auto}body.variant-2 .hero-note{justify-content:center}body.variant-2 .hero-art{width:min(56vw,390px);margin:25px auto 0}body.variant-2 .feature-grid{grid-template-columns:repeat(3,1fr)}body.variant-2 .feature-card{border-radius:24px;min-height:250px}body.variant-2 .intro-band{text-align:center}body.variant-3 .hero{grid-template-columns:.8fr 1.2fr;min-height:700px}body.variant-3 .hero-copy-wrap{grid-column:2;grid-row:1}body.variant-3 .hero-art{grid-column:1;grid-row:1;transform:rotate(-5deg) scale(.94)}body.variant-3 .feature-grid{grid-template-columns:1fr}body.variant-3 .feature-card{min-height:150px}body.variant-3 .intro-band{background:var(--surface)}body.template-restaurant.variant-2 .restaurant-hero{text-align:center}body.template-restaurant.variant-2 .restaurant-plate{position:relative;right:auto;top:auto;margin:35px auto 0}body.template-portfolio.variant-2 .portfolio-hero{text-align:center}body.template-ecommerce.variant-1 .shop-hero{grid-template-columns:1fr}body.template-ecommerce.variant-1 .shop-product-stage{min-height:520px}body.template-saas.variant-1 .saas-hero{grid-template-columns:1fr}body.template-blog.variant-2 .journal-masthead{text-align:center}body.template-agency.variant-1 .agency-hero{grid-template-columns:1fr}body.template-agency.variant-1 .agency-monogram{width:55%;margin:auto}@media(max-width:760px){body.variant-1 .hero{min-height:0;padding-top:65px}body.variant-1 .hero-art{margin:0 auto;width:min(78vw,340px)}body.variant-1 .feature-grid,body.variant-2 .feature-grid{grid-template-columns:1fr}body.variant-1 .feature-card:nth-child(2){margin-top:0}body.variant-1 .feature-card:nth-child(3){grid-column:auto}body.variant-3 .hero{grid-template-columns:1fr}body.variant-3 .hero-copy-wrap,body.variant-3 .hero-art{grid-column:1;grid-row:auto}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{scroll-behavior:auto!important;transition:none!important}}';
}

function renderScript() {
  return 'document.querySelectorAll("[data-year]").forEach(node=>node.textContent=String(new Date().getFullYear()));\nconst toggle=document.querySelector(".menu-toggle");\nconst nav=document.querySelector(".site-nav");\ntoggle?.addEventListener("click",()=>{const open=nav?.classList.toggle("open")||false;toggle.setAttribute("aria-expanded",String(open));});\ndocument.querySelector("#contact-form")?.addEventListener("submit",event=>{event.preventDefault();const status=document.querySelector("#form-status");if(status)status.textContent="Thanks. This demo form is not connected to a messaging service.";event.currentTarget.reset();});';
}

export function createWebsiteProject(description, options = {}) {
  if (typeof description !== "string" || description.trim().length < 12) throw new Error("Describe your website in at least 12 characters.");
  if (description.length > MAX_PROMPT_LENGTH) throw new Error("Website description must be 2,000 characters or fewer.");
  const text = description.trim().toLowerCase();
  const category = inferCategory(text);
  const plan = analyzeBrief(description, category);
  const themeId = options.theme && THEMES[options.theme] ? options.theme : inferTheme(text);
  const name = String(options.name || inferName(description, category, plan.niche)).trim().slice(0, 60) || "My Website";
  const pages = inferPages(text, category);
  if (plan.offerings.length && !pages.includes(plan.offeringsKind)) pages.splice(1, 0, plan.offeringsKind);
  for (const section of plan.requestedSections) {
    const pageId = section.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (/^[a-z][a-z0-9-]{1,24}$/.test(pageId) && !pages.includes(pageId) && pages.length < 8) pages.splice(pages.length - 1, 0, pageId);
  }
  const seed = String(options.seed ?? "default");
  const hash = hashText(text + "::" + seed);
  const layout = includesAny(text, ["editorial", "magazine", "minimal", "typography", "story-led"]) ? "editorial"
    : includesAny(text, ["centered", "symmetrical", "simple", "minimalist"]) ? "centered"
    : "split";
  const variant = Number.isInteger(options.variant) ? ((options.variant % 4) + 4) % 4 : hash % 4;
  const spec = { name, category, label: plan.niche?.label || CATEGORIES.find(item => item.id === category)?.label || "Business website", theme: themeId, colors: THEMES[themeId], pages, layout, variant, plan };
  const files = [
    { path: "index.html", kind: "text", content: renderPage("index.html", spec) },
    ...pages.filter(page => page !== "index").map(page => ({ path: page + ".html", kind: "text", content: renderPage(page + ".html", spec) })),
    { path: "styles.css", kind: "text", content: renderStyles(THEMES[themeId]) },
    { path: "app.js", kind: "text", content: renderScript() },
    { path: "README.md", kind: "text", content: "# " + name + "\n\nGenerated locally by ASTRALORE Describe & Build.\n\n- Type: " + spec.label + "\n- Pages: " + pages.map(page => page === "index" ? "Home" : titleCase(page)).join(", ") + "\n- Theme: " + themeId + "\n- Layout: " + layout + "\n- Design variation: " + (variant + 1) + "\n- Visual direction: " + plan.style + "\n- Website goal: " + plan.objective + "\n- Audience: " + (plan.audience || "Not specified") + "\n- Interpreted niche: " + (plan.niche?.label || "General " + spec.label) + "\n- Requested capabilities: " + (plan.features.map(feature => feature.title).join(", ") || "Core website sections") + "\n\nOpen \`index.html\` in a browser or import this project into ASTRALORE Studio.\n\nThis is a static starter. Contact forms are demo-only and no backend, payment, booking or external service is connected.\n" }
  ];
  return { name, spec, summary: "Created a " + spec.label.toLowerCase() + " website with " + pages.length + " pages, a " + themeId + " visual theme and a " + layout + " layout. All files are editable and stored locally.", files };
}

export const websiteGeneratorLimits = Object.freeze({ maxPromptLength: MAX_PROMPT_LENGTH, maxPages: 8, runtime: "static-html-css-js", networkRequired: false, aiRequired: false, deterministic: true, supportsSeededVariations: true });
