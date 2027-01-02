const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const titleText = s => "<h2>" + esc(s.title) + "</h2><p>" + esc(s.body) + "</p>";

const templates = {
 editorial: {
  hero: c => '<header class="hero editorial-hero"><div class="copy"><small>FIELD NOTES / 01</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a></div><div class="portrait media" data-slot="hero"></div></header>',
  section: (s,i) => '<section class="editorial-section"><small>0'+(i+1)+' / '+esc(s.title)+'</small><div>'+titleText(s)+'</div></section>'
 },
 immersive: {
  hero: c => '<header class="hero immersive-hero"><div class="backdrop media" data-slot="hero"></div><div class="copy"><small>GO BEYOND THE EXPECTED</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a></div><span class="vertical-note">EXPLORE / DISCOVER / RETURN</span></header>',
  section: (s,i) => '<section class="immersive-section"><div class="wide-media media" data-slot="section-'+i+'"></div><div><small>0'+(i+1)+'</small>'+titleText(s)+'</div></section>'
 },
 asymmetric: {
  hero: c => '<header class="hero asymmetric-hero"><div class="copy"><small>A DIFFERENT POINT OF VIEW</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a></div><div class="collage"><div class="collage-a media" data-slot="hero-a"></div><div class="collage-b media" data-slot="hero-b"></div><b>CURATED / 2027</b></div></header>',
  section: (s,i) => '<section class="asymmetric-section"><div>'+titleText(s)+'</div><div class="media" data-slot="section-'+i+'"></div></section>'
 },
 bento: {
  hero: c => '<header class="hero bento-hero"><div class="tile main-tile"><small>YOUR NEXT CHAPTER</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a></div><div class="tile visual-tile media" data-slot="hero"></div><div class="tile meta-tile"><strong>01</strong><span>Discover something new</span></div></header>',
  section: (s,i) => '<section class="bento-section"><article class="tile"><small>0'+(i+1)+'</small>'+titleText(s)+'</article><div class="tile media" data-slot="section-'+i+'"></div></section>'
 },
 magazine: {
  hero: c => '<header class="hero magazine-hero"><div class="cover-image media" data-slot="hero"></div><small class="issue">THE JOURNAL / VOL. 01</small><div class="cover-copy"><small>THE ART OF GOING FURTHER</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a></div></header>',
  section: (s,i) => '<section class="magazine-section"><small>STORY 0'+(i+1)+'</small>'+titleText(s)+'<div class="media" data-slot="section-'+i+'"></div></section>'
 },
 minimal: {
  hero: c => '<header class="hero minimal-hero"><small>A MORE CONSIDERED WAY</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a><div class="minimal-line"></div></header>',
  section: (s,i) => '<section class="minimal-section"><small>0'+(i+1)+'</small><div>'+titleText(s)+'</div></section>'
 },
 split: {
  hero: c => '<header class="hero split-hero"><div class="copy"><small>MADE FOR THE CURIOUS</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a></div><div class="split-image media" data-slot="hero"></div></header>',
  section: (s,i) => '<section class="split-section"><div class="media" data-slot="section-'+i+'"></div><div><small>0'+(i+1)+'</small>'+titleText(s)+'</div></section>'
 },
 storefront: {
  hero: c => '<header class="hero store-hero"><div class="product-feature media" data-slot="hero"></div><div class="copy"><small>THE NEW COLLECTION</small><h1>'+c.title+'</h1><p>'+c.subtitle+'</p><a href="#booking">'+c.cta+'</a><small>THOUGHTFULLY SELECTED / MADE TO LAST</small></div></header>',
  section: (s,i) => '<section class="store-section"><small>COLLECTION 0'+(i+1)+'</small>'+titleText(s)+'<div class="products"><div class="media" data-slot="product-'+i+'-1"></div><div class="media"></div><div class="media"></div></div></section>'
 }
};

const base = '*,*::before,*::after{box-sizing:border-box}body{margin:0;background:#f2efe7;color:#1d2925;font-family:Arial,sans-serif}.site{max-width:1440px;margin:auto;padding:32px 5vw}h1{font-size:clamp(3rem,7vw,7.5rem);line-height:.92;letter-spacing:-.065em;max-width:11ch;margin:.4em 0}h2{font-size:clamp(2rem,4vw,4rem);line-height:1.02;margin:.3em 0}p{line-height:1.75;color:#66716a;max-width:38rem}small{font-size:.68rem;letter-spacing:.16em;text-transform:uppercase;color:#788078}.copy a,.cover-copy a,.tile a{display:inline-block;margin-top:1rem;padding:1rem 1.3rem;background:#1d2925;color:white;text-decoration:none}.media{background:linear-gradient(135deg,#bda98e,#60766b 58%,#263c35);position:relative;min-height:180px;overflow:hidden}.media:after{content:attr(data-slot);position:absolute;bottom:12px;left:14px;color:white;font-size:10px;letter-spacing:.15em;text-transform:uppercase}.site section{margin:8rem 0}';
const css = {
 editorial: '.editorial-hero{min-height:78vh;display:grid;grid-template-columns:1.1fr .9fr;gap:8vw;align-items:center}.editorial-hero .copy{padding:6vw 0}.portrait{aspect-ratio:4/5}.editorial-section{display:grid;grid-template-columns:1fr 2fr;gap:12vw;border-top:1px solid #aaa;padding-top:2rem}.editorial-section:nth-child(even)>div{grid-column:2}',
 immersive: '.immersive-hero{height:88vh;min-height:620px;position:relative;display:flex;align-items:end;padding:5vw;color:white}.backdrop{position:absolute;inset:0;background:linear-gradient(0deg,#101b1b,transparent 75%),linear-gradient(120deg,#435b50,#b49a79)}.immersive-hero .copy{position:relative;z-index:1}.immersive-hero p{color:white}.vertical-note{position:absolute;right:2rem;top:2rem;writing-mode:vertical-rl;letter-spacing:.2em}.immersive-section{display:grid;grid-template-columns:1.3fr .7fr;gap:6vw;align-items:center}.immersive-section:nth-child(odd) .wide-media{order:2}.wide-media{min-height:440px}',
 asymmetric: '.asymmetric-hero{min-height:78vh;display:grid;grid-template-columns:1fr 1.2fr;gap:4vw;align-items:center}.asymmetric-hero .copy{align-self:end;padding-bottom:8vh}.collage{height:620px;position:relative}.collage-a{position:absolute;inset:0 15% 12% 0}.collage-b{position:absolute;right:0;bottom:0;width:48%;height:48%;border:12px solid #f2efe7;background:linear-gradient(140deg,#a45d3d,#e2c8a8)}.collage>b{position:absolute;right:0;top:12%;writing-mode:vertical-rl}.asymmetric-section{display:grid;grid-template-columns:.7fr 1.3fr;gap:9vw;align-items:center}.asymmetric-section:nth-child(even) .media{order:-1}.asymmetric-section .media{min-height:400px}',
 bento: '.bento-hero{display:grid;grid-template-columns:1.2fr .8fr;grid-template-rows:minmax(340px,1fr) 150px;gap:16px;min-height:78vh}.tile{padding:3rem;background:#e4dfd3;border-radius:4px}.main-tile{grid-row:span 2;display:flex;flex-direction:column;justify-content:center}.main-tile h1{font-size:clamp(3.5rem,6vw,6rem)}.visual-tile{background:linear-gradient(145deg,#354f49,#b87b55)}.meta-tile{display:flex;justify-content:space-between;align-items:center}.meta-tile strong{font-size:3rem}.bento-section{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:3rem 0!important}.bento-section>.tile{min-height:300px}',
 magazine: '.magazine-hero{height:82vh;min-height:640px;position:relative;display:flex;align-items:end;padding:5vw}.cover-image{position:absolute;inset:0;background:linear-gradient(145deg,#6d7667,#c1a27d 55%,#37483f)}.issue{position:absolute;right:3rem;top:3rem;color:white}.cover-copy{position:relative;z-index:1;max-width:850px;background:#f2efe7;padding:3rem 4rem 2rem}.cover-copy h1,.magazine-section h2{font-family:Georgia,serif}.magazine-section{border-top:5px solid #1d2925;padding-top:1.5rem}.magazine-section h2{font-size:clamp(3rem,6vw,6rem);max-width:10ch}.magazine-section .media{min-height:380px;margin-top:2rem}',
 minimal: '.minimal-hero{min-height:86vh;max-width:900px;margin:auto;display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:8vh 0}.minimal-hero h1{font-weight:400;letter-spacing:-.08em}.minimal-hero p{max-width:26rem}.minimal-line{width:100%;height:100px;margin-top:5rem;background:linear-gradient(90deg,transparent,#c9b8a1,transparent);clip-path:polygon(0 48%,18% 0,75% 100%,100% 42%,100% 52%,75% 110%,18% 10%,0 52%)}.minimal-section{max-width:900px;margin:6rem auto!important;display:grid;grid-template-columns:80px 1fr;gap:3rem;border-top:1px solid #c8c4bb;padding-top:2rem}.minimal-section h2{font-size:2.2rem}',
 split: '.split-hero{min-height:86vh;display:grid;grid-template-columns:1fr 1fr;margin:0 -5vw}.split-hero .copy{padding:8vw 6vw;display:flex;flex-direction:column;justify-content:center}.split-image{min-height:86vh}.split-section{display:grid;grid-template-columns:1fr 1fr;gap:8vw;align-items:center}.split-section:nth-child(odd) .media{order:2}.split-section .media{min-height:420px}',
 storefront: '.store-hero{display:grid;grid-template-columns:1.1fr .9fr;gap:6vw;align-items:center;min-height:75vh}.product-feature{aspect-ratio:5/4}.store-hero .copy>small:last-child{display:block;margin-top:2rem}.store-section{border-top:1px solid #c8c4bb;padding-top:2rem}.products{display:grid;grid-template-columns:repeat(3,1fr);gap:1.2rem;margin-top:2rem}.products .media{aspect-ratio:1}.store-section p{margin-bottom:2rem}'
};

export function renderLayoutDocument(blueprint, content = {}) {
 const key=blueprint && blueprint.archetype;
 if(!templates[key]) throw new Error("Unsupported layout archetype: "+String(key));
 const c={title:esc(content.title||"A world of possibility"),subtitle:esc(content.subtitle||"Discover a more considered way to explore what matters."),cta:esc(content.cta||"Explore now")};
 const sections=Array.isArray(content.sections)&&content.sections.length?content.sections:[
  {title:"Discover",body:"Find the places, ideas and experiences that make every journey distinct."},
  {title:"Explore",body:"Thoughtfully selected stories and experiences, brought together in one place."},
  {title:"The details",body:"A closer look at the people, places and details behind every experience."},
  {title:"Guest stories",body:"Hear from people who found something worth remembering."},
  {title:"Plan your next step",body:"Start with an idea and turn it into a plan."}
 ];
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+c.title+'</title><link rel="stylesheet" href="styles.css"></head><body class="layout-'+key+'"><main class="site">'+templates[key].hero(c)+sections.map((s,i)=>templates[key].section(s,i)).join("")+'<section id="booking" class="booking"><h2>Make it happen.</h2><a href="#top">'+c.cta+'</a></section></main></body></html>';
 const responsive='@media(max-width:760px){.site{padding:18px}.editorial-hero,.asymmetric-hero,.store-hero,.split-hero,.editorial-section,.asymmetric-section,.split-section,.immersive-section,.bento-section{grid-template-columns:1fr}.immersive-hero,.magazine-hero{height:auto;min-height:680px}.bento-hero{grid-template-columns:1fr;grid-template-rows:auto}.main-tile{grid-row:auto}.split-hero{margin:0 -18px}.split-image{min-height:55vh}.collage{height:420px}.products{grid-template-columns:1fr 1fr}.site section{margin:5rem 0}.booking{display:block;padding:2rem}.minimal-section{grid-template-columns:42px 1fr;gap:1rem}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;animation:none!important;transition:none!important}}';
 const stylesheet=(content.existingCss||"")+base+css[key]+'.booking{margin:8rem 0 2rem;padding:4rem;background:#ded8cb;display:flex;align-items:center;justify-content:space-between}.booking h2{margin:0}'+responsive;
 return {archetype:key,html,css:stylesheet,files:[{path:"index.html",content:html},{path:"styles.css",content:stylesheet}]};
}
