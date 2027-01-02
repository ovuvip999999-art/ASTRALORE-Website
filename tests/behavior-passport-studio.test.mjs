import { resolveProjectReference, resolvePageEntry, listHtmlPages } from "../website-studio-routing.mjs";
import { languageForPath, lineColumn, findNextMatch, replaceAllText, indentSelection, highlightCode, lineNumbers, matchingPair, autocompleteSuggestions, formatDocument } from "../website-studio-editor.mjs";
import { formatterLanguageSupport, formatDocumentAsync } from "../website-studio-formatters.mjs";
import { isSafeVisualSelector, normalizeVisualStyles, visualSelectionSummary } from "../website-studio-visual.mjs";
import { visualMonitorScript } from "../website-studio-visual-monitor.mjs";
import test from "node:test";import assert from "node:assert/strict";import {readFile} from "node:fs/promises";
const html=await readFile(new URL("../behavior-passport-studio.html",import.meta.url),"utf8"),js=await readFile(new URL("../behavior-passport-studio.js",import.meta.url),"utf8"),css=await readFile(new URL("../behavior-passport-studio.css",import.meta.url),"utf8");
test("Studio mounts a separate local-first workspace without replacing legacy Behavior Passport",()=>{for(const id of ["new-blank","new-starter","folder-import","add-page","add-folder","project-name","file-tree","code-editor","preview-frame","page-select","export-project","bottom-problems","bottom-console"])assert.match(html,new RegExp('id="'+id+'"'));assert.match(html,/sandbox="allow-scripts"/);assert.match(html,/No account · No API key/);assert.match(js,/indexedDB\.open\(DB,1\)/);for(const token of ["function createProject","function addFile","function addPage","function addFolder","function renameFile","function deleteFile","function buildPreview","function zipProject","function importFiles"])assert.ok(js.includes(token));assert.doesNotMatch(js,/\beval\s*\(/);assert.doesNotMatch(js,/\bnew\s+Function\s*\(/)});
test("Project inventory supports text and binary assets with bounded storage and safe paths",()=>{assert.match(js,/MAX_FILES=2000/);assert.match(js,/MAX_FILE=64\*1024\*1024/);assert.match(js,/MAX_TOTAL=100\*1024\*1024/);assert.match(js,/function safePath/);assert.match(js,/kind:"asset"/);assert.match(js,/Duplicate project path/);assert.match(js,/node_modules/);assert.match(js,/\.env/)});
test("Preview executes project code only in an opaque sandbox and blocks network requests",()=>{assert.match(html,/sandbox="allow-scripts"/);assert.match(js,/default-src 'none'/);assert.match(js,/connect-src 'none'/);assert.match(js,/srcdoc/);assert.match(js,/BP_STUDIO_PREVIEW/);assert.doesNotMatch(html,/allow-same-origin/)});
test("ZIP export uses CRC32 and preserves binary asset bytes",()=>{assert.match(js,/function crc32/);assert.match(js,/Uint8Array\.from\(atob\(f\.base64\)/);assert.match(js,/application\/zip/)});
test("Studio has responsive editor, preview and diagnostics panels",()=>{assert.match(css,/@media\(max-width:1050px\)/);assert.match(css,/@media\(max-width:680px\)/);assert.match(html,/LIVE PREVIEW/);assert.match(html,/EXPLORER/);assert.match(html,/LOCAL DIAGNOSTICS/)});

test("Static-site route resolver handles nested pages, extensionless routes, query and hash",()=>{
  const files=[
    {path:"index.html",kind:"text",content:"home"},
    {path:"about.html",kind:"text",content:"about"},
    {path:"docs/index.html",kind:"text",content:"docs"},
    {path:"docs/guide.html",kind:"text",content:"guide"}
  ];
  assert.deepEqual(resolveProjectReference("../about.html","docs/guide.html"),{path:"about.html",search:"",hash:""});
  assert.equal(resolvePageEntry(files,"about").entry.path,"about.html");
  assert.equal(resolvePageEntry(files,"docs/").entry.path,"docs/index.html");
  assert.equal(resolvePageEntry(files,"docs/guide.html?mode=edit#intro").search,"?mode=edit");
  assert.equal(resolvePageEntry(files,"docs/guide.html#intro").hash,"#intro");
  assert.deepEqual(listHtmlPages(files),["index.html","about.html","docs/guide.html","docs/index.html"]);
});
test("Static-site resolver rejects traversal outside the project and malformed encoded paths",()=>{
  assert.equal(resolveProjectReference("../../../secret.html","pages/index.html"),null);
  assert.equal(resolveProjectReference("%E0%A4%A","index.html"),null);
  assert.equal(resolveProjectReference("https://example.com/page.html","index.html"),null);
  assert.equal(resolveProjectReference("//example.com/page.html","index.html"),null);
});

test("Editor identifies common web languages and reports cursor coordinates",()=>{
  assert.equal(languageForPath("src/App.tsx"),"TSX");
  assert.equal(languageForPath("styles.css"),"CSS");
  assert.equal(languageForPath("README"),"Plain text");
  assert.equal(languageForPath("src/Page.vue"),"Vue");
  assert.equal(languageForPath("src/Page.astro"),"Astro");
  assert.equal(languageForPath("src/App.svelte"),"Svelte");
  assert.equal(languageForPath("schema.graphql"),"GraphQL");
  assert.equal(languageForPath("config.yaml"),"YAML");
  assert.equal(languageForPath("config.toml"),"TOML");
  assert.equal(languageForPath("query.sql"),"SQL");
  assert.equal(languageForPath("scripts/build.sh"),"Shell");
  assert.deepEqual(lineColumn("one\ntwo",5),{line:2,column:2});
});
test("Editor find wraps, replaces literal text safely, and indents selected lines",()=>{
  assert.deepEqual(findNextMatch("Alpha beta alpha","alpha",6),{start:11,end:16});
  assert.deepEqual(replaceAllText("a+b A+B","a+b","x"),{value:"x x",count:2});
  const indented=indentSelection("one\ntwo",0,7);
  assert.equal(indented.value,"  one\n  two");
  assert.equal(indentSelection(indented.value,0,indented.value.length,"  ",true).value,"one\ntwo");
});
test("Professional editor controls and keyboard workflows are mounted in the unified workspace",()=>{
  for(const id of ["editor-language","editor-position","find-toggle","find-tools","find-query","replace-query","find-next","replace-one","replace-all","find-close"])assert.ok(html.includes('id="'+id+'"'));
  for(const token of ["handleEditorKeys","replaceEveryMatch","findNext","languageForPath","indentSelection"])assert.ok(js.includes(token));
});

test("Visual inspector accepts only constrained source selectors and safe style values",()=>{
  assert.equal(isSafeVisualSelector("body > main:nth-of-type(1) > h1:nth-of-type(1)"),true);
  assert.equal(isSafeVisualSelector("#hero"),true);
  assert.equal(isSafeVisualSelector("body > main.hero > button.primary"),true);
  assert.equal(isSafeVisualSelector("body > main.hero > button:not(.primary)"),false);
  assert.equal(isSafeVisualSelector("body > *"),false);
  assert.equal(isSafeVisualSelector("body > img:nth-of-type(1) > script"),false);
  assert.deepEqual(normalizeVisualStyles({color:"#ffffff",backgroundColor:"red",fontSize:24,padding:300}),{color:"#ffffff",fontSize:"24px"});
  assert.deepEqual(normalizeVisualStyles({margin:12,borderRadius:24,textAlign:"center",fontWeight:700}),{margin:"12px",borderRadius:"24px",textAlign:"center",fontWeight:"700"});
  assert.deepEqual(normalizeVisualStyles({margin:200,borderRadius:120,textAlign:"inherit",fontWeight:100}),{});
  assert.deepEqual(normalizeVisualStyles({fontSize:"",padding:""}),{});
  assert.deepEqual(normalizeVisualStyles({color:"#ffffff",backgroundColor:"#000000",fontSize:20,padding:10,useBackground:false,usePadding:false}),{color:"#ffffff",fontSize:"20px"});
  assert.deepEqual(visualSelectionSummary({selector:"body > p:nth-of-type(1)",tag:"P",text:"  Hello   world ",identity:{id:"cta",className:"primary",alt:"",name:"",type:"button",href:"/go"}}),{selector:"body > p:nth-of-type(1)",tag:"p",text:"Hello world",identity:{id:"cta",className:"primary",alt:"",name:"",type:"button",href:"/go"}});
  assert.equal(visualSelectionSummary({selector:"body > *",tag:"script"}),null);
});
test("Visual inspector is integrated into the existing preview and saves styles to source",()=>{
  for(const id of ["visual-selection","visual-context-menu","visual-width","visual-height","visual-display","visual-gap","visual-align","visual-justify","visual-border-width","visual-border-style","visual-border-color","visual-object-fit","visual-image-asset","visual-background-asset","apply-visual-layout","visual-color","visual-background","visual-font-size","visual-padding","visual-margin","visual-border-radius","visual-text-align","visual-font-weight","use-visual-color","use-visual-background","use-visual-font-size","use-visual-padding","use-visual-margin","use-visual-border-radius","use-visual-text-align","use-visual-font-weight","apply-visual-style"])assert.ok(html.includes('id="'+id+'"'));
  for(const token of ["visualSelectionSummary","normalizeVisualStyles","visual-context-menu","aria-expanded","function applyVisualStyle","selectedVisual=null","function applyDirectVisualPatch","function applyDirectTextPatch","function applyVisualLayout","function insertVisualElement","visualAssetOptions","visual-background-asset","querySelectorAll(\"[style]\")","visualMonitorScript","function resolveVisualSourceTarget","selected element to the source"])assert.ok(js.includes(token));for(const token of ["send(\"select\"","marginTop:getComputedStyle(el).marginTop","e.data.kind===\"style\"","pointerdown","visual-edit","visual-text"])assert.ok(visualMonitorScript.includes(token));
});

test("Background media controls import local image and video files and write selected-element source",()=>{for(const id of ["visual-background-video-asset","choose-background-image","choose-background-video","background-image-file","background-video-file"])assert.ok(html.includes('id="'+id+'"'));for(const token of ["function applyVisualBackground","function importVisualBackground","data-studio-background-video","assets/backgrounds/","video/mp4","image/png","Project would exceed the 100 MB asset limit"])assert.ok(js.includes(token));assert.match(js,/layer\.autoplay=true/);assert.match(js,/layer\.loop=true/);assert.match(js,/layer\.muted=true/);assert.match(js,/layer\.playsInline=true/);});
test("Editor syntax highlighting safely escapes source and highlights common tokens offline",()=>{
  const highlighted=highlightCode('<h1 class="hero">Hello</h1>',"HTML");
  assert.match(highlighted,/tok-tag/);
  assert.match(highlightCode('const message = "hello";',"JavaScript"),/tok-string/);
  assert.equal(highlightCode('<img src=x onerror=alert(1)>',"HTML").includes("<img"),false);
  assert.match(highlightCode('const answer = 42; // done',"JavaScript"),/tok-keyword/);
  assert.match(highlightCode('const answer = 42; // done',"JavaScript"),/tok-comment/);
  assert.equal(highlightCode("plain <text>","Plain text"),"plain &lt;text&gt;");
  assert.equal(lineNumbers("a\nb\nc"),"1\n2\n3");
  assert.equal(matchingPair("{"),"}");
  assert.equal(matchingPair("x"),"");
});
test("Editor syntax surface and gutter remain in the single local workspace",()=>{
  for(const id of ["code-editor-wrap","code-line-gutter","code-highlight","code-highlight-content","code-editor"])assert.ok(html.includes('id="'+id+'"'));
  for(const token of ["syncCodeSurface","syncEditorScroll","highlightCode","lineNumbers","matchingPair","persist().then"])assert.ok(js.includes(token));
  assert.match(css,/\.tok-keyword/);
  assert.match(css,/\.code-line-gutter/);
  assert.doesNotMatch(html,/monaco-editor|codemirror|cdn\./i);
});

test("Offline autocomplete offers contextual HTML, CSS and JavaScript completions",()=>{
  assert.ok(autocompleteSuggestions("<di",3,"HTML").some(item=>item.label==="div"&&item.text==="div>"));
  assert.ok(autocompleteSuggestions('<div cl',7,"HTML").some(item=>item.label==="class"));
  assert.ok(autocompleteSuggestions(".hero { mar",12,"CSS").some(item=>item.label==="margin"));
  assert.ok(autocompleteSuggestions(".hero { display: fl",20,"CSS").some(item=>item.label==="flex"));
  assert.ok(autocompleteSuggestions("cons",4,"JavaScript").some(item=>item.label==="return"||item.label==="const"));
  assert.deepEqual(autocompleteSuggestions("plain text",10,"Plain text"),[]);
});
test("Autocomplete dropdown is integrated with keyboard navigation and local editor",()=>{
  assert.ok(html.includes('id="autocomplete-menu"'));
  assert.match(js,/acceptAutocomplete/);
  assert.match(js,/ArrowDown/);
  assert.match(css,/\.autocomplete-menu/);
  assert.doesNotMatch(js,/https?:\/\/.*autocomplete/i);
});

test("Offline formatter formats HTML, CSS and JSON without remote services",()=>{
  const htmlResult=formatDocument("<main><h1>Hello</h1><p>World</p></main>","HTML");
  assert.equal(htmlResult.formatted,"<main>\n  <h1>Hello</h1>\n  <p>World</p>\n</main>\n");
  const cssResult=formatDocument(".card{color:red;display:flex}","CSS");
  assert.equal(cssResult.formatted,".card {\n  color: red;\n  display: flex;\n}\n");
  const jsonResult=formatDocument('{"name":"Nova","enabled":true}',"JSON");
  assert.equal(jsonResult.formatted,'{\n  "name": "Nova",\n  "enabled": true\n}\n');
});
test("Formatter reports invalid JSON and unsupported languages without changing source",()=>{
  const invalid=formatDocument('{"broken":}',"JSON");
  assert.equal(invalid.changed,false);
  assert.ok(invalid.error);
  assert.equal(invalid.formatted,'{"broken":}');
  assert.equal(formatDocument("let x=1","JavaScript").unsupported,true);
});
test("Format command is available in the editor and keyboard shortcut",()=>{
  assert.ok(html.includes('id="format-document"'));
  assert.match(js,/function formatActiveDocument/);
  assert.match(js,/format-document/);
  assert.match(js,/shiftKey&&e\.altKey/);
  assert.match(js,/scheduleSave/);
});

test("Page layer panel provides hierarchy, selection, visibility, locking, rename and sibling ordering",()=>{for(const id of ["layers-list","preview-frame"])assert.ok(html.includes('id="'+id+'"'));for(const token of ["function renderLayers","function handleLayerAction","function layerSelector","data-layer-select","data-layer-action","select-layer","layerLocks","data-studio-layer-name"])assert.ok(js.includes(token));assert.match(css,/\.layer-panel/);assert.match(css,/\.layer-row/);assert.match(js,/This layer is locked/);assert.ok(js.includes("currentPreviewPath=route;\nrenderPageSelect();renderLayers();"))});

test("Layer tree supports collapsible nested groups and drag reordering among siblings",()=>{assert.match(js,/collapsedLayers=new Set/);assert.match(js,/data-layer-toggle/);assert.match(js,/function handleLayerDrop/);assert.match(js,/draggable=/);assert.match(js,/addEventListener\("dragstart"/);assert.match(js,/addEventListener\("dragover"/);assert.match(js,/addEventListener\("drop"/);assert.match(js,/source\.parentElement!==target\.parentElement/);assert.match(css,/\.layer-disclosure/);assert.match(css,/\.drop-before/);assert.match(css,/\.drop-after/)});

test("Layer locks remain attached to their elements after reordering",()=>{assert.match(js,/function captureLockedLayerNodes/);assert.match(js,/function refreshLayerLocks/);assert.match(js,/refreshLayerLocks\(lockedNodes\)/);assert.match(js,/ratio<\.25\?"before":ratio>\.75\?"after":"inside"/)});


test("Layer drag-and-drop supports safe nesting with cycle and container guards",()=>{assert.match(js,/function canContainLayer/);assert.match(js,/source\.contains\(target\)/);assert.match(js,/target\.appendChild\(source\)/);assert.match(js,/placement===\"inside\"/);assert.match(js,/Drop inside a container layer/);assert.match(js,/placement=ratio<\.25\?\"before\":ratio>\.75\?\"after\":\"inside\"/);assert.match(css,/\.layer-row\.drop-inside/);assert.match(css,/prefers-reduced-motion/)});


test("Direct canvas editing supports eight resize handles, keyboard nudging and safe structure actions",()=>{
  assert.ok(visualMonitorScript.includes('for(const pos of ["n","ne","e","se","s","sw","w","nw"])'));
  assert.ok(visualMonitorScript.includes('e.key==="ArrowLeft"'));
  assert.ok(visualMonitorScript.includes('e.key==="Delete"'));
  assert.ok(visualMonitorScript.includes('send("visual-structure"'));
  assert.match(js,/function applyDirectStructurePatch/);
  assert.match(js,/detail.action==="delete"/);
  assert.match(js,/target.after\(clone\)/);
  assert.match(js,/key==="translate"/);
});


test("Visual editing options are consolidated inside the selected-element three-dot menu",()=>{
  assert.ok(html.includes('id="visual-context-menu"'));
  assert.ok(html.includes('class="advanced-visual-controls visual-context-panel"'));
  assert.doesNotMatch(html,/<summary>Advanced style controls<\/summary>/);
  assert.match(js,/visual-context-panel/);
  assert.match(js,/e\.key===\"Escape\"/);
  assert.match(css,/\.visual-context-panel\[open\]/);
  assert.match(css,/\.visual-inspector\{position:relative\}/);
});

test("Visual editor uses nested category menus rather than one long settings list",()=>{for(const category of ["text","background","spacing","layout","border-image","add"])assert.ok(html.includes('data-visual-menu-category="'+category+'"'));assert.match(js,/function showVisualMenuCategory/);assert.match(js,/function showVisualMenuRoot/);assert.match(js,/data-visual-menu-back/);assert.match(css,/\.visual-menu-option/);assert.match(css,/\.visual-menu-subpanel\[hidden\]/)});

test("Background media adjustment controls are removed while direct canvas editing remains",()=>{for(const id of ["visual-bg-x","visual-bg-y","visual-bg-scale","apply-visual-image-adjust"])assert.equal(html.includes('id="'+id+'"'),false);assert.match(js,/function applyDirectMediaPatch/);assert.ok(js.includes('visual-media-adjust'));assert.ok(visualMonitorScript.includes("pointerdown"));assert.ok(visualMonitorScript.includes("keydown"));assert.ok(visualMonitorScript.includes("if(node===el)"),"Background video adjustment must only activate when the container itself is targeted");assert.ok(visualMonitorScript.includes("e.ctrlKey||e.metaKey"),"Browser zoom gestures must not be intercepted as media scaling");assert.ok(js.includes("function checkpointProjectHistory"));assert.match(js,/checkpointProjectHistory\(\);project\.files\.push/);});
test("Video file picker accepts common extensions and MIME-less Windows file selections",()=>{assert.match(html,/accept="video\/\*,\.mp4,\.m4v,\.webm,\.ogv,\.ogg"/);assert.match(js,/detectedMime=file\.type\|\|/);assert.match(js,/mp4:"video\/mp4"/);assert.match(js,/mime:detectedMime/);});

test("Expanded formatter supports modern web, data, documentation and configuration languages",()=>{
  for(const language of ["JavaScript","JSX","TypeScript","TSX","CSS","SCSS","LESS","HTML","XML","SVG","Vue","Angular","Markdown","MDX","YAML","GraphQL","Astro","Svelte","TOML","Shell","SQL"]) {
    assert.ok(formatterLanguageSupport().includes(language), language+" should have a formatter");
  }
  assert.ok(formatterLanguageSupport().includes("SQL"));
});
test("Expanded formatter rejects invalid JSON without mutating the original source",async()=>{
  const source='{"broken":}';
  const result=await formatDocumentAsync(source,"JSON");
  assert.equal(result.formatted,source);
  assert.equal(result.changed,false);
  assert.ok(result.error);
});
test("Expanded formatter safely reports unsupported languages instead of guessing",async()=>{
  const source="print('hello')";
  const result=await formatDocumentAsync(source,"Python");
  assert.equal(result.unsupported,true);
  assert.equal(result.formatted,source);
});
test("Format command awaits formatter and protects edits made during formatter loading",()=>{
  assert.match(js,/async function formatActiveDocument/);
  assert.match(js,/await formatDocumentAsync\(source,language\)/);
  assert.match(js,/Formatting cancelled because the document changed while the formatter was loading/);
  assert.match(js,/No safe formatter is available for this file type yet/);
});

test("Global toast notifications render above every editor and overlay layer",()=>{
  assert.ok(css.includes("#toast.toast{position:fixed;z-index:20000;"));
  assert.ok(css.includes("#toast.toast.show{z-index:20000;opacity:1;visibility:visible;}"));
  assert.ok(css.includes("max-width:min(560px,calc(100vw - 32px))"));
});

test("Describe & Build evaluates eight architectures and selects four diverse, quality-scored options",()=>{
  assert.ok(js.includes('import { selectDiverseCandidates } from "./website-studio-diversity.mjs?v=2";'));
    assert.match(js,/Array\.from\(\{length:8\},\(_,variant\)=>createWebsiteProject/);
  assert.match(js,/selectDiverseCandidates\(pool,\{limit:4,maxSimilarity:0\.80\}\)/);
  assert.match(js,/const candidates=selection\.candidates/);
  assert.match(js,/diversityReport\.evaluated\+" layouts evaluated/);
});

test("Describe & Build option previews execute only the generated local visual runtime in an isolated sandbox",()=>{
  assert.match(js,/frame\.setAttribute\("sandbox","allow-scripts"\)/);
  assert.match(js,/const appJs=candidate\.files\.find\(file=>file\.path==="app\.js"\)/);
  assert.match(js,/const safeAppJs=appJs\.replace/);
  assert.ok(js.includes('safeAppJs+"</script>"'));
  assert.doesNotMatch(js,/sandbox","allow-scripts allow-same-origin/);
});

test("Visual Edit V2 exposes responsive breakpoints and advanced background controls",()=>{for(const value of ['data-breakpoint="desktop"','data-breakpoint="tablet"','data-breakpoint="mobile"',"visual-breakpoint-status","visual-background-mode","visual-gradient-start","visual-gradient-end","visual-gradient-angle","visual-background-x","visual-background-y","visual-background-size","visual-overlay-color","visual-overlay-opacity"])assert.ok(html.includes(value));for(const token of ["activeVisualBreakpoint","applyResponsiveVisualStyles","applyVisualBackgroundV2","setVisualBreakpoint"])assert.ok(js.includes(token));assert.match(css,/visualPanelEnter/);assert.match(css,/prefers-reduced-motion/);});

test("Selected visual elements expose explicit save and delete actions",()=>{for(const id of ["save-visual-element","delete-visual-element"])assert.ok(html.includes('id="'+id+'"'));for(const token of ["saveSelectedVisualElement","deleteSelectedVisualElement","updateVisualElementActions"])assert.ok(js.includes(token));});

test("Add Element authors behaviour in a project JavaScript file instead of inline HTML handlers",()=>{for(const id of ["visual-add-behavior","visual-behavior-event","visual-behavior-name","visual-behavior-code","visual-behavior-file"])assert.ok(html.includes('id="'+id+'"'));for(const token of ["visualProjectPathFromReference","visualBehaviorScriptTarget","createVisualActionSource","uniqueVisualActionName","data-astra-visual-action","scheduleSave();schedulePreview()"])assert.ok(js.includes(token));assert.doesNotMatch(js,/setAttribute\(["']on(click|submit|change|input)["']/i);assert.match(css,/visual-behavior-editor/);});
