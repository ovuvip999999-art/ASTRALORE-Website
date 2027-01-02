import test from "node:test";
import assert from "node:assert/strict";
import { createWebsiteProject, websiteGeneratorLimits } from "../website-studio-generator.mjs";

test("generates a multi-page restaurant website from a plain-language description", () => {
  const result = createWebsiteProject("Create a warm restaurant website for Cedar House with a menu, gallery, about and contact page.");
  assert.equal(result.spec.category, "restaurant");
  assert.equal(result.spec.theme, "warm");
  assert.equal(result.name, "Cedar House");
  for (const path of ["index.html", "menu.html", "gallery.html", "about.html", "contact.html", "styles.css", "app.js", "README.md"]) {
    assert.ok(result.files.some(file => file.path === path), "Missing " + path);
  }
  assert.match(result.files.find(file => file.path === "index.html").content, /Cedar House/);
});

test("generates a portfolio with a light theme when requested", () => {
  const result = createWebsiteProject("Build a clean, minimal photographer portfolio with gallery and about pages.");
  assert.equal(result.spec.category, "portfolio");
  assert.equal(result.spec.theme, "light");
  assert.ok(result.files.some(file => file.path === "gallery.html"));
});

test("creates unique relative files and every generated page links to the shared stylesheet", () => {
  const result = createWebsiteProject("Build a SaaS software dashboard with pricing, features and contact.");
  const paths = result.files.map(file => file.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const file of result.files.filter(file => file.path.endsWith(".html"))) {
    assert.match(file.content, /href="styles\.css"/);
    assert.match(file.content, /src="app\.js"/);
  }
});

test("escapes user-provided site names instead of injecting markup", () => {
  const result = createWebsiteProject('Create a business website for a small local company.', { name: '<img src=x onerror=alert(1)>' });
  const home = result.files.find(file => file.path === "index.html").content;
  assert.ok(!home.includes('<img src=x onerror=alert(1)>'));
  assert.match(home, /&lt;img/);
});

test("uses only local static assets and makes demo form limitations explicit", () => {
  const result = createWebsiteProject("Create a business website with a contact form.");
  assert.ok(result.files.every(file => !/https?:\/\//i.test(file.content)));
  assert.match(result.files.find(file => file.path === "contact.html").content, /no message is sent to a server/);
  assert.equal(websiteGeneratorLimits.aiRequired, false);
  assert.equal(websiteGeneratorLimits.networkRequired, false);
});

test("rejects empty, too-short and oversized prompts", () => {
  assert.throws(() => createWebsiteProject(""), /at least 12 characters/);
  assert.throws(() => createWebsiteProject("tiny"), /at least 12 characters/);
  assert.throws(() => createWebsiteProject("x".repeat(2001)), /2,000 characters or fewer/);
});


test("same brief produces the same files while different briefs produce distinct design directions", () => {
  const brief = "Create a warm restaurant website for Cedar House with a menu and contact page.";
  const first = createWebsiteProject(brief);
  const repeat = createWebsiteProject(brief);
  const other = createWebsiteProject("Create an editorial photographer portfolio with a clean light theme and selected projects.");
  assert.deepEqual(first.files, repeat.files);
  assert.notEqual(first.spec.category, other.spec.category);
  assert.notEqual(first.spec.layout, other.spec.layout);
  assert.notEqual(first.spec.theme, other.spec.theme);
  assert.match(first.files.find(file => file.path === "index.html").content, /template-restaurant layout-split/);
  assert.match(other.files.find(file => file.path === "index.html").content, /template-portfolio layout-editorial/);
});

test("different website categories generate structurally different homepages", () => {
  const briefs = [
    ["restaurant", "Create a restaurant website for Cedar House with a menu."],
    ["portfolio", "Create a photographer portfolio with selected projects."],
    ["ecommerce", "Create an online store selling home products."],
    ["saas", "Create a SaaS software platform website with pricing."],
    ["blog", "Create an editorial magazine blog with articles."],
    ["agency", "Create a creative agency website for Northstar Studio."]
  ];
  const outputs = briefs.map(([category, brief]) => {
    const html = createWebsiteProject(brief).files.find(file => file.path === "index.html").content;
    assert.match(html, new RegExp(category === "ecommerce" ? "shop-home" : category === "saas" ? "saas-home" : category === "blog" ? "journal-home" : category === "agency" ? "agency-home" : category + "-home"));
    assert.doesNotMatch(html, /class="hero"/);
    return html;
  });
  assert.equal(new Set(outputs).size, outputs.length);
});

test("category-specific design systems include responsive compositions", () => {
  const result = createWebsiteProject("Create a restaurant website for Cedar House.");
  const home = result.files.find(file => file.path === "index.html").content;
  const css = result.files.find(file => file.path === "styles.css").content;
  assert.match(home, /restaurant-hero/);
  assert.match(home, /restaurant-menu/);
  assert.match(home, /restaurant-plate/);
  assert.match(css, /restaurant-hero/);
  assert.match(css, /@media\(max-width:760px\)/);
});


test("the same prompt can create distinct seeded design variations", () => {
  const brief = "Create a modern restaurant website for Cedar House with a menu and contact page.";
  const first = createWebsiteProject(brief, { seed: "variation-one" });
  const repeat = createWebsiteProject(brief, { seed: "variation-one" });
  const second = createWebsiteProject(brief, { seed: "variation-two" });
  assert.deepEqual(first.files, repeat.files);
  assert.notDeepEqual(first.files, second.files);
  const firstHome = first.files.find(file => file.path === "index.html").content;
  const secondHome = second.files.find(file => file.path === "index.html").content;
  assert.match(firstHome, /template-restaurant/);
  assert.match(firstHome, /variant-[0-7]/);
  assert.match(secondHome, /template-restaurant/);
  assert.match(secondHome, /variant-[0-7]/);
  assert.notEqual(first.spec.variant, second.spec.variant);
});

test("each supported category has four reproducible structural directions", () => {
  const briefs = [
    ["restaurant", "Create a restaurant website for Cedar House with a seasonal menu."],
    ["portfolio", "Create a photographer portfolio with selected projects."],
    ["ecommerce", "Create an online store for home goods and products."],
    ["saas", "Create a SaaS software platform with a product dashboard."],
    ["blog", "Create an editorial magazine with articles and stories."],
    ["agency", "Create a creative agency website with services and case studies."]
  ];
  for (const [category, brief] of briefs) {
    const variants = [0, 1, 2, 3].map(variant => createWebsiteProject(brief, { seed: "stable-seed", variant }));
    const repeated = createWebsiteProject(brief, { seed: "stable-seed", variant: 2 });
    assert.deepEqual(variants[2].files, repeated.files, category + " variant must be reproducible");
    assert.deepEqual(variants.map(item => item.spec.variant), [0, 1, 2, 3]);
    const homepages = variants.map(item => item.files.find(file => file.path === "index.html").content);
    const variantStyles = homepages.map((html, index) => {
      assert.match(html, new RegExp('data-generator-variant="' + index + '"'));
      assert.match(html, /@media\(max-width:760px\)/);
      return html.match(/<style data-generator-variant="[0-3]">([\s\S]*?)<\/style>/)?.[1];
    });
    assert.equal(new Set(variantStyles).size, 4, category + " variants must change composition CSS");
  }
});

test("candidate generation can preserve the original prompt while selecting a specific layout", () => {
  const brief = "Create a warm restaurant website for Cedar House with a menu and contact page.";
  const selected = createWebsiteProject(brief, { seed: "candidate-batch", variant: 3 });
  assert.equal(selected.spec.category, "restaurant");
  assert.equal(selected.spec.variant, 3);
  assert.match(selected.files.find(file => file.path === "index.html").content, /data-generator-variant="3"/);
  assert.match(selected.files.find(file => file.path === "index.html").content, /restaurant-plate/);
});

test("interprets niche, audience, requested features and visual direction for a fitness studio", () => {
  const brief = "Create a premium yoga studio website for busy professionals with online booking, class schedules and membership options.";
  const result = createWebsiteProject(brief, { seed: "fitness-brief", variant: 1 });
  const home = result.files.find(file => file.path === "index.html").content;
  assert.equal(result.spec.category, "business");
  assert.equal(result.spec.plan.niche.id, "fitness");
  assert.equal(result.spec.plan.audience, "busy professionals");
  assert.equal(result.spec.plan.style, "luxury");
  assert.ok(result.spec.pages.includes("booking"));
  assert.ok(result.spec.pages.includes("classes"));
  assert.match(home, /niche-fitness/);
  assert.match(home, /busy professionals/);
  assert.match(home, /Simple booking/);
  assert.match(home, /Membership options/);
  assert.match(home, /style-luxury/);
  assert.match(home, /niche-visual/);
  assert.match(home, /@media\(max-width:760px\)/);
});

test("different business niches produce purpose-built homepage structures and content", () => {
  const fitness = createWebsiteProject("Create a yoga studio website with classes and memberships.");
  const property = createWebsiteProject("Create a real estate agency website with property listings and enquiries.");
  const school = createWebsiteProject("Create an online education academy with courses and resources.");
  const fitnessHome = fitness.files.find(file => file.path === "index.html").content;
  const propertyHome = property.files.find(file => file.path === "index.html").content;
  const schoolHome = school.files.find(file => file.path === "index.html").content;
  assert.match(fitnessHome, /niche-fitness/);
  assert.match(fitnessHome, /Membership options/);
  assert.match(fitnessHome, /Classes &amp; workshops/);
  assert.match(propertyHome, /niche-real-estate/);
  assert.match(propertyHome, /Spaces with a story to tell/);
  assert.match(schoolHome, /niche-education/);
  assert.match(schoolHome, /Structured learning/i);
  assert.notEqual(fitnessHome, propertyHome);
  assert.notEqual(propertyHome, schoolHome);
});

test("uses explicit brand names and escapes them in generated markup", () => {
  const result = createWebsiteProject("Create a luxury beauty salon with online booking.", { name: "<script>alert(1)</script>" });
  assert.match(result.name, /script/);
  const home = result.files.find(file => file.path === "index.html").content;
  assert.doesNotMatch(home, /<script>alert\(1\)<\/script>/);
  assert.match(home, /style-luxury/);
});

test("assigns useful niche-specific names when no brand is supplied", () => {
  assert.equal(createWebsiteProject("Create a yoga studio website with class schedules.").name, "Move Studio");
  assert.equal(createWebsiteProject("Create a real estate website with property listings.").name, "Goodground Realty");
  assert.equal(createWebsiteProject("Create an education academy with online courses.").name, "Learning House");
});

test("keeps niche content and the chosen design variation deterministic", () => {
  const brief = "Create a premium yoga studio website for busy professionals with online booking and membership options.";
  const first = createWebsiteProject(brief, { seed: "niche-stable", variant: 3 });
  const repeat = createWebsiteProject(brief, { seed: "niche-stable", variant: 3 });
  assert.deepEqual(first.files, repeat.files);
  assert.equal(first.name, "Move Studio");
  assert.equal(first.spec.plan.niche.id, "fitness");
  assert.equal(first.spec.variant, 3);
});

test("four candidates for one niche change the actual niche homepage composition", () => {
  const brief = "Create a premium yoga studio website for busy professionals with online booking and memberships.";
  const variants = [0, 1, 2, 3].map(variant => createWebsiteProject(brief, { seed: "niche-variants", variant }));
  const inlineStyles = variants.map((result, index) => {
    const html = result.files.find(file => file.path === "index.html").content;
    assert.match(html, /class="niche-home niche-fitness fitness-home layout-architecture-/);
    const style = html.match(/<style data-generator-variant="[0-3]">([\s\S]*?)<\/style>/)?.[1];
    assert.ok(style?.includes(".niche-hero"));
    if (index === 3) assert.match(style, /@media\(max-width:760px\)/);
    return style;
  });
  assert.equal(new Set(inlineStyles).size, 4, "Niche candidates must have four visibly different hero compositions");
});


test("extracts custom offerings and uses them in homepage and dedicated pages", () => {
  const brief = "Create a premium bakery website for Cedar House, specializing in sourdough loaves, cardamom buns and custom celebration cakes. Make the brand voice warm and confident.";
  const result = createWebsiteProject(brief, { variant: 2, seed: "bakery-custom" });
  const home = result.files.find(file => file.path === "index.html").content;
  const offeringsPage = result.files.find(file => file.path === "products.html")?.content || "";
  assert.deepEqual(result.spec.plan.offerings, ["sourdough loaves", "cardamom buns", "custom celebration cakes"]);
  assert.equal(result.spec.plan.voice, "warm and confident");
  assert.ok(result.spec.pages.includes("products"));
  assert.match(home, /Sourdough Loaves/);
  assert.match(home, /Cardamom Buns/);
  assert.match(offeringsPage, /Custom Celebration Cakes/);
});

test("extracts service lists, differentiators and explicitly requested sections", () => {
  const brief = "Build a consultancy for Cedar House. Services include product strategy, team workshops and growth planning. Known for practical advice and measurable outcomes. Brand voice: direct, thoughtful and optimistic. Sections: case studies, resources and contact.";
  const result = createWebsiteProject(brief, { seed: "consultancy-brief", variant: 1 });
  const home = result.files.find(file => file.path === "index.html").content;
  assert.deepEqual(result.spec.plan.offerings, ["product strategy", "team workshops", "growth planning"]);
  assert.deepEqual(result.spec.plan.differentiators, ["practical advice", "measurable outcomes"]);
  assert.deepEqual(result.spec.plan.requestedSections, ["case studies", "resources", "contact"]);
  assert.equal(result.spec.plan.voice, "direct, thoughtful and optimistic");
  assert.match(home, /Product Strategy/);
  assert.match(home, /WHAT SETS US APART/);
  assert.match(home, /Practical Advice/);
  assert.ok(result.spec.pages.includes("case-studies"));
  assert.ok(result.spec.pages.includes("resources"));
});

test("custom brief extraction remains deterministic across repeated generation", () => {
  const brief = "Create a studio named Cedar House. Services include custom web design and design audits. Known for careful research.";
  const first = createWebsiteProject(brief, { seed: "safe-brief", variant: 3 });
  const second = createWebsiteProject(brief, { seed: "safe-brief", variant: 3 });
  assert.deepEqual(first.files, second.files);
  assert.deepEqual(first.spec.plan.offerings, ["custom web design", "design audits"]);
  assert.match(first.files.find(file => file.path === "index.html").content, /Custom Web Design/);
});


test("education and travel briefs produce different page architectures, not recoloured shared templates", () => {
  const education = createWebsiteProject("Build a premium online learning platform called Learnova for students. Include courses, structured study plans, mock tests and learning progress.", { seed: "industry-proof", variant: 0 });
  const travel = createWebsiteProject("Create a premium travel discovery website called Wanderwild for curated adventure trips and unusual travel experiences.", { seed: "industry-proof", variant: 0 });
  const educationHome = education.files.find(file => file.path === "index.html").content;
  const travelHome = travel.files.find(file => file.path === "index.html").content;
  assert.equal(education.spec.category, "business");
  assert.equal(travel.spec.category, "business");
  assert.equal(education.name, "Learnova");
  assert.equal(travel.name, "Wanderwild");
  assert.match(educationHome, /education-home/);
  assert.match(educationHome, /education-path/);
  assert.match(educationHome, /education-course-grid/);
  assert.match(educationHome, /Structured Learning/);
  assert.doesNotMatch(educationHome, /<div class="travel-destination-grid">/);
  assert.match(travelHome, /travel-home/);
  assert.match(travelHome, /travel-destination-grid/);
  assert.match(travelHome, /travel-itinerary/);
  assert.doesNotMatch(travelHome, /<div class="education-course-grid">/);
  assert.notEqual(educationHome, travelHome);
});

test("same-industry candidate variants change actual content architecture", () => {
  const educationBrief = "Build an online learning platform with courses and study plans.";
  const travelBrief = "Build a travel discovery website for curated adventure trips.";
  const educationA = createWebsiteProject(educationBrief, { seed: "architecture-variants", variant: 0 }).files.find(file => file.path === "index.html").content;
  const educationB = createWebsiteProject(educationBrief, { seed: "architecture-variants", variant: 1 }).files.find(file => file.path === "index.html").content;
  const travelA = createWebsiteProject(travelBrief, { seed: "architecture-variants", variant: 0 }).files.find(file => file.path === "index.html").content;
  const travelB = createWebsiteProject(travelBrief, { seed: "architecture-variants", variant: 1 }).files.find(file => file.path === "index.html").content;
  assert.match(educationA, /education-path/);
  assert.match(educationB, /education-masthead/);
  assert.match(travelA, /travel-hero/);
  assert.match(travelB, /travel-editorial/);
  assert.notEqual(educationA, educationB);
  assert.notEqual(travelA, travelB);
});

test("all remaining business niches have dedicated page architectures", () => {
  const cases = [
    ["beauty", "Create a beauty salon website with skincare treatments and appointments.", "beauty-service-list"],
    ["events", "Create an event planner website for weddings and concerts.", "event-calendar"],
    ["pets", "Create a pet care clinic website with veterinary services.", "pet-care-grid"],
    ["automotive", "Create an automotive garage website for car repair and servicing.", "auto-service-grid"],
    ["nonprofit", "Create a nonprofit charity website for community programmes.", "cause-impact"]
  ];
  const outputs = cases.map(([niche, brief, marker]) => {
    const home = createWebsiteProject(brief, { seed: "niche-architecture", variant: 0 }).files.find(file => file.path === "index.html").content;
    assert.match(home, new RegExp("niche-" + niche));
    assert.ok(home.includes(marker), niche + " should render its own section architecture");
    return home;
  });
  assert.equal(new Set(outputs).size, outputs.length);
});

test("travel discovery language is recognised as a travel website", () => {
  const result = createWebsiteProject("Create a premium travel discovery website called Wanderwild for curated adventure trips and unusual travel experiences.", { seed: "travel-discovery", variant: 0 });
  const home = result.files.find(file => file.path === "index.html").content;
  assert.equal(result.spec.plan.niche.id, "travel");
  assert.equal(result.name, "Wanderwild");
  assert.match(home, /travel-destination-grid/);
  assert.match(home, /travel-itinerary/);
});


test("eight layout directions stay structurally distinct for core categories and business niches", () => {
  const cases = [
    ["restaurant", "Create a restaurant website for Cedar House with a seasonal menu."],
    ["portfolio", "Create a photographer portfolio with selected projects."],
    ["ecommerce", "Create an online store for home goods and products."],
    ["saas", "Create a SaaS software platform with a product dashboard."],
    ["blog", "Create an editorial magazine with articles and stories."],
    ["agency", "Create a creative agency website with services and case studies."],
    ["fitness", "Create a yoga studio website with classes and memberships."],
    ["education", "Create an online learning academy with courses and study plans."],
    ["travel", "Create a travel discovery website for curated adventure trips."]
  ];
  for (const [kind, brief] of cases) {
    const variants = Array.from({length:8},(_,variant)=>createWebsiteProject(brief,{seed:"eight-way-proof",variant}));
    const html = variants.map(result=>result.files.find(file=>file.path==="index.html").content);
    assert.deepEqual(variants.map(result=>result.spec.variant),[0,1,2,3,4,5,6,7]);
    assert.equal(new Set(html).size,8,kind+" must render eight distinct homepage outputs");
    const styles=html.map(page=>page.match(/<style data-generator-variant="[0-7]">([\s\S]*?)<\/style>/)?.[1]);
    assert.equal(new Set(styles).size,8,kind+" must produce eight distinct layout style sets");
    for(const page of html) assert.doesNotMatch(page,/>undefined</);
  }
});

test("fitness niche uses eight genuinely different structural layout architectures", () => {
  const brief = "Create a fitness measurement and wellness tracking platform with assessment history, progress charts and activity records.";
  const results = Array.from({ length: 8 }, (_, variant) => createWebsiteProject(brief, { seed: "fitness-architecture-proof", variant }));
  const names = results.map(result => result.files.find(file => file.path === "index.html").content.match(/<div class="niche-home[^"]*" data-layout-architecture="([^"]+)"/)?.[1]);
  assert.deepEqual(names, ["editorial", "asymmetric", "bento", "sidebar", "immersive", "magazine", "dashboard", "stacked"]);
  assert.equal(new Set(names).size, 8, "Every candidate must select a distinct architecture");
  const styles = results.map(result => { const html = result.files.find(file => file.path === "index.html").content; const start = html.indexOf("<style data-generator-variant="); return html.slice(start, html.indexOf("</style>", start) + 8); });
  assert.equal(new Set(styles).size, 8, "Each architecture must have its own structural CSS");
  assert.ok(styles.some(style => style.includes("grid-template-columns:repeat(12")), "Bento architecture must use a 12-column composition");
  assert.ok(styles.some(style => style.includes("position:sticky")), "Sidebar architecture must create a pinned side composition");
  assert.ok(styles.some(style => style.includes("min-height:88vh")), "Immersive architecture must create a full-screen opening composition");
  assert.ok(styles.some(style => style.includes("nth-child(2n)")), "Stacked architecture must create alternating section geometry");
});


test("fitness niche receives a semantic page blueprint with real section roles and composition order", () => {
  const brief = "Create a premium fitness coaching website for busy professionals with personal training programs, progress tracking, testimonials and membership options.";
  const results = Array.from({ length: 8 }, (_, variant) => createWebsiteProject(brief, { seed: "blueprint-proof", variant }));
  const pages = results.map(result => result.files.find(file => file.path === "index.html").content);
  for (const html of pages) {
    assert.match(html, /data-blueprint-version="1"/);
    assert.match(html, /data-blueprint-layout="(editorial|asymmetric|bento|sidebar|immersive|magazine|dashboard|stacked)"/);
    assert.match(html, /data-blueprint-role="hero"/);
    assert.match(html, /data-blueprint-role="offerings"/);
    assert.match(html, /data-blueprint-role="navigation"/);
  }
  const layouts = pages.map(html => html.match(/data-blueprint-layout="([^"]+)"/)?.[1]);
  assert.equal(new Set(layouts).size, 8, "All eight blueprints must remain independently addressable");
  const orders = pages.map(html => html.match(/data-blueprint-order="([^"]+)"/)?.[1]);
  assert.ok(new Set(orders).size >= 4, "Candidate blueprints must produce materially different semantic section orders: " + JSON.stringify(orders));
  const roleStyles = pages.map(html => html.match(/<style data-generator-variant="[0-7]">([\s\S]*?)<\/style>/)?.[1] || "");
  assert.ok(roleStyles.every(style => style.includes("data-blueprint-role")), "Blueprint layouts must target semantic section roles, not only nth-child positions");
});


test("fitness tracking prompts generate an analytics product instead of the coaching-site template", () => {
  const analytics = createWebsiteProject("Create a fitness measurement and wellness tracking platform with assessment history, progress charts, activity records and analytics dashboard.", { seed: "fitness-mode", variant: 0 });
  const coaching = createWebsiteProject("Create a premium fitness coaching studio website with personal training programs, group classes and membership options.", { seed: "fitness-mode", variant: 0 });
  const analyticsHtml = analytics.files.find(file => file.path === "index.html").content;
  const coachingHtml = coaching.files.find(file => file.path === "index.html").content;
  assert.match(analyticsHtml, /class="[^"]*\bfitness-dashboard\b/);
  assert.match(analyticsHtml, /class="fitness-metrics"/);
  assert.match(analyticsHtml, /class="fitness-assessments"/);
  assert.match(analyticsHtml, /class="fitness-activity"/);
  assert.doesNotMatch(analyticsHtml, /class="fitness-programs"/);
  assert.match(coachingHtml, /class="fitness-programs"/);
  assert.doesNotMatch(coachingHtml, /class="fitness-metrics"/);
});


test("all website categories receive semantic page blueprints, not only niche templates", () => {
  const prompts = [
    "Create a modern restaurant website with a seasonal menu, chef story and reservations.",
    "Create a premium creative portfolio for a product designer with selected work and contact details.",
    "Create a SaaS platform website with product features, analytics dashboard and pricing plans.",
    "Create an online store for handmade home goods with product collections and a brand story."
  ];
  for (const prompt of prompts) {
    const result = createWebsiteProject(prompt, { seed: "category-blueprint", variant: 5 });
    const html = result.files.find(file => file.path === "index.html").content;
    assert.match(html, /data-blueprint-version="1"/, prompt);
    assert.match(html, /data-blueprint-layout="(editorial|asymmetric|bento|sidebar|immersive|magazine|dashboard|stacked)"/, prompt);
    assert.match(html, /data-blueprint-role="hero"/, prompt);
    assert.match(html, /blueprint-composed/, prompt);
  }
});


test("generated websites include local premium motion, accessible reduced-motion behavior and category-aware artwork", () => {
  const prompts = [
    "Create a premium restaurant website with a seasonal menu and reservations.",
    "Create a travel journal with destination stories and photography.",
    "Create a fitness wellness studio website with class schedules.",
    "Create an online store for sustainable home products."
  ];
  for (const prompt of prompts) {
    const result = createWebsiteProject(prompt, { seed: "premium-visual-proof", variant: 2 });
    const html = result.files.find(file => file.path === "index.html").content;
    const css = result.files.find(file => file.path === "styles.css").content;
    const js = result.files.find(file => file.path === "app.js").content;
    assert.match(css, /premium-motion-ready/);
    assert.match(css, /prefers-reduced-motion:reduce/);
    assert.match(css, /studio-art-float/);
    assert.match(js, /IntersectionObserver/);
    assert.match(js, /prefers-reduced-motion: reduce/);
    assert.match(js, /generated-visual/);
    assert.match(js, /<svg viewBox=/);
    assert.match(html, /<main>/);
    assert.doesNotMatch(js, /https?:\/\/(?!www\.w3\.org)/, "Generated visual runtime must not depend on remote image services");
  }
});


test("each Describe & Build candidate receives its own original SVG artwork composition", () => {
  const brief = "Create a premium travel discovery website for curated adventure trips.";
  const candidates = Array.from({ length: 8 }, (_, variant) =>
    createWebsiteProject(brief, { seed: "artwork-diversity", variant })
  );
  const scripts = candidates.map(candidate => candidate.files.find(file => file.path === "app.js").content);
  const markers = scripts.map(script => script.match(/const artVariant=(\d+);/)?.[1]);
  assert.deepEqual(markers, ["0","1","2","3","4","5","6","7"]);
  assert.equal(new Set(scripts).size, 8, "Each candidate must carry a distinct generated artwork selection");
  for (const script of scripts) {
    assert.match(script, /data-artwork-variation/);
    assert.ok(script.includes('createElementNS("http:"+"//www.w3.org/2000/svg","g")'));
    assert.match(script, /artworkOverlay\.innerHTML=artworkVariants\[artVariant%artworkVariants\.length\]/);
  }
});

test("the four premium candidate architectures create visibly different semantic compositions",()=>{
  const brief="Create a premium travel discovery website for curated journeys, destinations, itineraries and guest stories.";
  const variants=[0,2,5,7];
  const candidates=variants.map(variant=>createWebsiteProject(brief,{seed:"premium-four-way-proof",variant}));
  assert.deepEqual(candidates.map(item=>item.spec.architecture),["editorial","bento","magazine","stacked"]);
  const homes=candidates.map(item=>item.files.find(file=>file.path==="index.html").content);
  const orders=homes.map(html=>html.match(/data-blueprint-order="([^"]+)"/)?.[1]);
  assert.equal(new Set(orders).size,4,"The four chosen directions must use four different semantic section orders");
  const styles=homes.map(html=>html.match(/<style data-generator-variant="[0-7]">([\s\S]*?)<\/style>/)?.[1]||"");
  assert.equal(new Set(styles).size,4,"The four directions must have distinct responsive composition rules");
  for(const html of homes) assert.match(html,/data-blueprint-layout="(editorial|bento|magazine|stacked)"/);
});

test("all eight premium compositions are strongly differentiated across every generation category", () => {
  const prompts = [
    "Create a premium restaurant website with a seasonal menu and reservations.",
    "Create a premium photographer portfolio with selected projects and a contact page.",
    "Create a premium online store for handcrafted home products and collections.",
    "Create a premium SaaS platform website with product features, analytics and pricing.",
    "Create a premium editorial magazine with stories and articles.",
    "Create a premium creative agency website with services and case studies.",
    "Create a premium fitness studio website with coaching, classes and member stories.",
    "Create a premium travel discovery website with destinations, itineraries and booking."
  ];
  const expected = ["editorial","asymmetric","bento","sidebar","immersive","magazine","dashboard","stacked"];
  for (const prompt of prompts) {
    const outputs = expected.map((architecture, variant) => {
      const project = createWebsiteProject(prompt, { seed: "premium-composition-contract", variant });
      const html = project.files.find(file => file.path === "index.html").content;
      const style = html.match(/<style data-generator-variant="[0-7]">([\s\S]*?)<\/style>/)?.[1] || "";
      assert.match(html, new RegExp('data-premium-composition="' + architecture + '"'), prompt + " / " + architecture);
      assert.ok(style.includes("/* premium-composition:" + architecture + " */"), prompt + " / " + architecture);
      assert.ok(style.includes("data-blueprint-role"), "Composition must target semantic regions, not just colors");
      assert.match(style, /@media\(max-width:760px\)/, "Every composition needs mobile adaptation");
      return style;
    });
    assert.equal(new Set(outputs).size, 8, "All eight compositions must have distinct structural CSS for: " + prompt);
  }
});

test("premium composition recipes preserve the original generator's premium visual and interaction systems", () => {
  const project = createWebsiteProject("Create a premium travel discovery website with curated journeys, destination stories and booking enquiries.", { variant: 4 });
  const html = project.files.find(file => file.path === "index.html").content;
  const css = project.files.find(file => file.path === "styles.css").content;
  const app = project.files.find(file => file.path === "app.js").content;
  assert.match(html, /class="site-header"/);
  assert.match(html, /class="site-footer"/);
  assert.match(html, /<script src="app\.js"><\/script>/);
  assert.match(css, /premium-motion-ready/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(app, /IntersectionObserver/);
  assert.match(app, /generated-visual/);
  assert.match(app, /menu-toggle/);
});


test("previously generic industries receive distinct semantic homepage architectures", () => {
  const cases = [
    ["healthcare", "Create a dental clinic website with care pathways and appointment enquiries.", "ih-health"],
    ["finance", "Create a financial planning and wealth management firm website.", "ih-finance"],
    ["architecture", "Create an architecture studio website with residential and interior design projects.", "ih-architecture"],
    ["legal", "Create a law firm website covering legal services and client enquiries.", "ih-legal"],
    ["hospitality", "Create a boutique hotel website with rooms and guest experiences.", "ih-hospitality"],
    ["technology", "Create a cybersecurity technology startup website for its platform.", "ih-tech"],
    ["fashion", "Create a premium streetwear fashion brand website with a new collection.", "ih-fashion"],
    ["sports", "Create a football sports academy website with training programmes.", "ih-sports"],
    ["music", "Create a music label website for artists and new releases.", "ih-music"]
  ];
  const homes = cases.map(([niche, brief, marker]) => {
    const result = createWebsiteProject(brief, { seed: "industry-architecture", variant: 0 });
    const home = result.files.find(file => file.path === "index.html").content;
    const style = home.match(/<style data-generator-variant="[0-7]">([\\s\\S]*?)<\\/style>/)?.[1] || "";
    assert.equal(result.spec.plan.niche.id, niche, brief);
    assert.ok(home.includes(marker), niche + " must render its own semantic homepage");
    assert.ok(style.includes("." + marker), niche + " must include its own layout styles");
    return home;
  });
  assert.equal(new Set(homes).size, cases.length, "Different industries must not collapse to one generic business homepage");
});
