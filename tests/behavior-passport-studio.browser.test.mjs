import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url),{chromium}=require(process.env.PLAYWRIGHT_MODULE_PATH||"playwright");
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const mime={".html":"text/html",".js":"text/javascript",".mjs":"text/javascript",".css":"text/css",".svg":"image/svg+xml"};
test("Studio browser journey: create, edit, preview, reload and export",async()=>{
 const server=createServer(async(req,res)=>{try{const pathname=decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname),relative=pathname==="/"?"behavior-passport-studio.html":pathname.replace(/^\//,""),target=path.resolve(root,relative);if(target!==root&&!target.startsWith(root+path.sep)){res.writeHead(403);res.end();return}const body=await readFile(target);res.writeHead(200,{"content-type":mime[path.extname(target)]||"application/octet-stream","cache-control":"no-store"});res.end(body)}catch{res.writeHead(404);res.end("Not found")}});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const address=server.address(),browser=await chromium.launch({headless:true}),context=await browser.newContext({acceptDownloads:true}),page=await context.newPage(),errors=[],consoleErrors=[],failedRequests=[];page.on("pageerror",e=>errors.push({message:e.message,stack:e.stack}));page.on("console",m=>{if(m.type()==="error")consoleErrors.push({text:m.text(),location:m.location()})});page.on("requestfailed",req=>failedRequests.push(req.url()+" :: "+(req.failure()?.errorText||"failed")));await page.route(/^https?:\/\/(?!127\.0\.0\.1)/,r=>r.abort());
 try{
  await page.addInitScript(()=>{window.__studioBootErrors=[];window.addEventListener("error",event=>window.__studioBootErrors.push({message:event.message,filename:event.filename,lineno:event.lineno,colno:event.colno}));});
  await page.goto(`http://127.0.0.1:${address.port}/behavior-passport-studio.html`,{waitUntil:"domcontentloaded"});await page.waitForFunction(()=>Boolean(document.documentElement.dataset.studioReady),{timeout:10000}).catch(()=>{});assert.match(await page.locator("script[type=module]").getAttribute("src"),/behavior-passport-studio\.js\?v=20$/,"Studio JavaScript asset version must be bumped when the workspace bundle changes");assert.match(await page.locator("link[rel=stylesheet]").getAttribute("href"),/behavior-passport-studio\.css\?v=12$/,"Studio stylesheet asset version must be bumped with the workspace UI");assert.equal(await page.locator("html").getAttribute("data-studio-ready"),"true","Studio boot failed. pageerrors="+JSON.stringify(errors)+" window="+JSON.stringify(await page.evaluate(()=>window.__studioBootErrors||[]))+" console="+JSON.stringify(consoleErrors)+" requests="+JSON.stringify(failedRequests));
  await page.locator("#describe-build-open").click();
  await page.locator("#describe-build-prompt").fill("Create a premium yoga studio website for busy professionals with class schedules and membership options.");
  await page.locator("#describe-build-generate").click();
  await page.waitForFunction(()=>document.querySelectorAll(".generator-candidate").length===4,null,{timeout:10000});
  const candidateEvidence=await page.locator(".generator-candidate").evaluateAll(cards=>cards.map(card=>({label:card.querySelector(".generator-candidate-head span")?.textContent||"",preview:card.querySelector("iframe")?.srcdoc||""})));
  assert.equal(new Set(candidateEvidence.map(item=>item.label)).size,4,"A generation must offer four distinct layout directions");
  assert.equal(new Set(candidateEvidence.map(item=>item.preview)).size,4,"Each candidate preview must have a different rendered composition");
  await page.waitForFunction(()=>document.querySelectorAll(".generator-candidate-preview").length===4,null,{timeout:10000});
  await page.waitForTimeout(250);
  const previewFrames=page.frames().filter(frame=>frame.parentFrame()===page.mainFrame()&&frame.name().startsWith("generator-candidate-"));
  assert.equal(previewFrames.length,4,"All four isolated preview frames must be mounted");
  await Promise.all(previewFrames.map(frame=>frame.waitForSelector(".blueprint-composed",{timeout:10000})));
  const renderedGeometry=await Promise.all(previewFrames.map(frame=>frame.evaluate(()=>{const root=document.querySelector(".blueprint-composed"),roles=[...root.querySelectorAll(":scope > [data-blueprint-role]")];return{architecture:root.getAttribute("data-premium-composition"),viewport:document.documentElement.clientWidth,display:getComputedStyle(root).display,geometry:roles.map(node=>{const box=node.getBoundingClientRect();return node.getAttribute("data-blueprint-role")+":"+Math.round(box.x)+":"+Math.round(box.y)+":"+Math.round(box.width)+":"+Math.round(box.height)}).join("|")}})));
  assert.ok(renderedGeometry.every(item=>item.viewport>=1200),"Candidate thumbnails must render desktop-width websites before scaling");
  assert.equal(new Set(renderedGeometry.map(item=>item.architecture)).size,4,"The four previews must use four distinct composition architectures");
  assert.equal(new Set(renderedGeometry.map(item=>item.geometry)).size,4,"The actual rendered section geometry must differ, not just the preview HTML");
  await page.locator("#describe-build-cancel").click();
  page.once("dialog",d=>d.accept("Studio browser test"));
  await page.locator("#welcome-starter").click();await page.locator("#workspace").waitFor({state:"visible"});await page.locator(".layers-workspace").waitFor({state:"visible"});const importButton=await page.locator("#import-assets").boundingBox();const explorerBox=await page.locator(".explorer").boundingBox();assert.ok(importButton&&importButton.width>=30&&importButton.height>=30,"Import control should have a full-size clickable target");assert.ok(explorerBox&&importButton.x>=explorerBox.x&&importButton.x+importButton.width<=explorerBox.x+explorerBox.width+1,"Import control must stay inside the Explorer panel");assert.equal(await page.locator(".explorer .layer-panel").count(),0);await page.locator("#open-project-library").click();await page.locator("#project-library").waitFor({state:"visible"});await page.waitForFunction(()=>document.querySelectorAll("#project-library-list .project-library-card").length===1,null,{timeout:5000});assert.equal(await page.locator("#project-library-list .project-library-card").count(),1,"Created project should appear in My projects");await page.locator("#close-project-library").click();
  await page.locator("#code-editor").waitFor({state:"visible"});await page.locator("#code-editor").fill((await page.locator("#code-editor").inputValue()).replace("Hello, universe.","Studio preview verified"));await page.locator("#code-editor").evaluate(el=>{el.focus();el.setSelectionRange(0,Math.min(24,el.value.length))});const selectionStyle=await page.locator("#code-editor").evaluate(el=>{const s=getComputedStyle(el);return {start:el.selectionStart,end:el.selectionEnd,color:s.color,fill:s.webkitTextFillColor,background:s.backgroundColor}});assert.ok(selectionStyle.end>selectionStyle.start,"Code editor must retain a real text selection");assert.notEqual(selectionStyle.color,"rgba(0, 0, 0, 0)","Selected code editor text must remain visible");assert.notEqual(selectionStyle.fill,"transparent","Selected code editor glyphs must not use transparent text fill");assert.notEqual(selectionStyle.background,"rgba(0, 0, 0, 0)","Code editor surface must remain opaque while selecting text");await page.keyboard.press("Control+z");assert.ok(!(await page.locator("#code-editor").inputValue()).includes("Studio preview verified"),"Undo should restore the previous source");await page.keyboard.press("Control+y");assert.ok((await page.locator("#code-editor").inputValue()).includes("Studio preview verified"),"Redo should restore the edited source");
  await page.waitForFunction(()=>document.querySelector("#preview-frame")?.srcdoc.includes("Studio preview verified"),{timeout:5000});
  await page.locator("#run-preview").click();await page.frameLocator("#preview-frame").locator("h1").waitFor();assert.equal(await page.frameLocator("#preview-frame").locator("h1").textContent(),"Studio preview verified");
  await page.locator("#visual-edit-toggle").click();assert.equal(await page.locator("#visual-edit-toggle").getAttribute("aria-pressed"),"true");
  const preview=page.frameLocator("#preview-frame"),heading=preview.locator("h1");await heading.dblclick();await heading.press("Control+A");await heading.pressSequentially("Direct edit saved to source");await preview.locator("body").evaluate(el=>document.activeElement?.blur());
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("Direct edit saved to source"),{timeout:5000});
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("Direct edit saved to source"),{timeout:5000});
  await heading.click();const contextualTrigger=preview.locator("#__studio_visual_more");await contextualTrigger.waitFor({state:"visible"});assert.ok(await contextualTrigger.evaluate(el=>el.closest("#__studio_visual_overlay")!==null),"Three-dot trigger must belong to the selected preview element overlay");await contextualTrigger.click();await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:2000});assert.equal(await page.locator(".advanced-visual-controls").evaluate(el=>el.open),true);assert.equal(await page.locator("#visual-menu-root").isVisible(),true);await page.locator('[data-visual-menu-category="text"]').click();assert.equal(await page.locator('[data-visual-menu-panel="text"]').isVisible(),true);assert.equal(await page.locator("#visual-menu-root").isVisible(),false);await page.locator('[data-visual-menu-panel="text"] [data-visual-menu-back]').click();assert.equal(await page.locator("#visual-menu-root").isVisible(),true);await page.keyboard.press("Escape");await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===false,{timeout:2000});assert.equal(await page.locator(".advanced-visual-controls").evaluate(el=>el.open),false);
  // Regression: style a button by its stable ID and prove the heading remains unchanged.
  await preview.locator("#hello-button").evaluate(el=>{const cs=getComputedStyle(el),r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"select",detail:{selector:"#hello-button",tag:"button",text:el.innerText,identity:{id:el.id,className:el.className,alt:"",name:"",type:el.getAttribute("type")||"",href:""},rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},color:cs.color,backgroundColor:cs.backgroundColor,fontSize:cs.fontSize,padding:cs.padding,marginTop:cs.marginTop,borderRadius:cs.borderRadius,textAlign:cs.textAlign,fontWeight:cs.fontWeight}},"*")});
  await page.waitForFunction(()=>document.querySelector("#visual-selection")?.textContent.includes("<button>"),{timeout:3000});
  await preview.locator("#hello-button").evaluate(el=>{const r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"context-menu",detail:{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}},"*")});
  await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator('[data-visual-menu-category="text"]').click();await page.locator("#visual-color").fill("#ff0000");await page.locator("#use-visual-font-size").uncheck();await page.locator("#apply-visual-style").click();await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("color: rgb(255, 0, 0)"),{timeout:5000});await page.waitForFunction(()=>document.querySelector("#preview-frame")?.srcdoc.includes("color: rgb(255, 0, 0)"),{timeout:5000});await preview.locator("#hello-button").waitFor();assert.equal(await preview.locator("#hello-button").evaluate(el=>getComputedStyle(el).color),"rgb(255, 0, 0)");assert.notEqual(await preview.locator("h1").evaluate(el=>getComputedStyle(el).color),"rgb(255, 0, 0)");
  // A source update rebuilds the preview and clears its previous selection. Re-select the
  // same stable element before opening the next contextual editor operation.
  await preview.locator("#hello-button").evaluate(el=>{const cs=getComputedStyle(el),r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"select",detail:{selector:"#hello-button",tag:"button",text:el.innerText,identity:{id:el.id,className:el.className,alt:"",name:"",type:el.getAttribute("type")||"",href:""},rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},color:cs.color,backgroundColor:cs.backgroundColor,fontSize:cs.fontSize,padding:cs.padding,marginTop:cs.marginTop,borderRadius:cs.borderRadius,textAlign:cs.textAlign,fontWeight:cs.fontWeight}},"*")});
  await page.waitForFunction(()=>document.querySelector("#visual-selection")?.textContent.includes("<button>"),{timeout:3000});
  // Rebuilds create a fresh iframe. Select the element through the real visual-edit
  // interaction so the iframe recreates its own overlay and three-dot trigger.
  await preview.locator("#hello-button").click();
  await preview.locator("#__studio_visual_more").waitFor({state:"visible",timeout:3000});
  await preview.locator("#__studio_visual_more").click();
  await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator('[data-visual-menu-category="text"]').click();
  // Background color can be explicitly cleared, then changed to re-enable it.
  await page.locator('[data-visual-menu-panel="text"] [data-visual-menu-back]').click();await page.locator('[data-visual-menu-category="background"]').click();
  await page.locator("#visual-background").evaluate(el=>{el.value="#ff0000";el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))});await page.locator("#apply-visual-background-only").click();
  await page.waitForFunction(()=>{const doc=new DOMParser().parseFromString(document.querySelector("#code-editor")?.value||"","text/html");return doc.querySelector("#hello-button")?.style.backgroundColor==="rgb(255, 0, 0)"},{timeout:5000});
  await page.locator("#use-visual-background").uncheck();await page.locator("#apply-visual-background-only").click();
  await page.waitForFunction(()=>{const doc=new DOMParser().parseFromString(document.querySelector("#code-editor")?.value||"","text/html");return doc.querySelector("#hello-button")?.style.getPropertyValue("background-color")==="transparent"&&doc.querySelector("#hello-button")?.style.getPropertyPriority("background-color")==="important"},{timeout:5000});
  await page.locator("#visual-background").evaluate(el=>{el.value="#00ff00";el.dispatchEvent(new Event("input",{bubbles:true}));el.dispatchEvent(new Event("change",{bubbles:true}))});assert.equal(await page.locator("#use-visual-background").isChecked(),true,"Choosing a background color should re-enable the background property");await page.locator("#apply-visual-background-only").click();
  await page.waitForFunction(()=>{const doc=new DOMParser().parseFromString(document.querySelector("#code-editor")?.value||"","text/html");return doc.querySelector("#hello-button")?.style.backgroundColor==="rgb(0, 255, 0)"},{timeout:5000});
  // Visual Edit V2: gradient backgrounds and breakpoint-specific layout overrides.
  await page.locator("#visual-background-mode").selectOption("gradient");
  await page.waitForFunction(()=>{const doc=new DOMParser().parseFromString(document.querySelector("#code-editor")?.value||"","text/html");return doc.querySelector("#hello-button")?.style.backgroundImage.includes("linear-gradient")},{timeout:5000});
  await page.locator("#viewport").selectOption("768px");
  await page.waitForFunction(()=>document.querySelector("#visual-breakpoint-status")?.textContent.includes("tablet"));
  await preview.locator("#hello-button").evaluate(el=>{const cs=getComputedStyle(el),r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"select",detail:{selector:"#hello-button",tag:"button",text:el.innerText,identity:{id:el.id,className:el.className,alt:"",name:"",type:el.getAttribute("type")||"",href:""},rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},color:cs.color,backgroundColor:cs.backgroundColor,fontSize:cs.fontSize,padding:cs.padding,marginTop:cs.marginTop,borderRadius:cs.borderRadius,textAlign:cs.textAlign,fontWeight:cs.fontWeight}},"*")});
  await page.waitForFunction(()=>document.querySelector("#visual-selection")?.textContent.includes("<button>"),{timeout:3000});
  await preview.locator("#hello-button").evaluate(el=>{const r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"context-menu",detail:{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}},"*")});
  await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator('[data-visual-menu-category="layout"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-visual-menu-panel="layout"]')?.hidden===false&&document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator("#visual-width").fill("420px");
  await page.locator("#apply-visual-layout").evaluate(el=>{if(el.disabled)throw new Error("Apply layout is disabled");el.click()});
  await page.waitForFunction(()=>{const source=document.querySelector("#code-editor")?.value||"";return source.includes("@media (min-width:681px) and (max-width:1024px)")&&source.includes("width:420px")},{timeout:5000});
  await page.locator("#viewport").selectOption("390px");
  await page.waitForFunction(()=>document.querySelector("#visual-breakpoint-status")?.textContent.includes("mobile"));
  await preview.locator("#hello-button").evaluate(el=>{const cs=getComputedStyle(el),r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"select",detail:{selector:"#hello-button",tag:"button",text:el.innerText,identity:{id:el.id,className:el.className,alt:"",name:"",type:el.getAttribute("type")||"",href:""},rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height},color:cs.color,backgroundColor:cs.backgroundColor,fontSize:cs.fontSize,padding:cs.padding,marginTop:cs.marginTop,borderRadius:cs.borderRadius,textAlign:cs.textAlign,fontWeight:cs.fontWeight}},"*")});
  await page.waitForFunction(()=>document.querySelector("#visual-selection")?.textContent.includes("<button>"),{timeout:3000});
  await preview.locator("#hello-button").evaluate(el=>{const r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"context-menu",detail:{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}},"*")});
  await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator('[data-visual-menu-category="layout"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-visual-menu-panel="layout"]')?.hidden===false&&document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator("#visual-width").fill("310px");
  await page.locator("#apply-visual-layout").evaluate(el=>{if(el.disabled)throw new Error("Apply layout is disabled");el.click()});
  await page.waitForFunction(()=>{const source=document.querySelector("#code-editor")?.value||"";return source.includes("@media (max-width:680px)")&&source.includes("width:310px")&&source.includes("width:420px")},{timeout:5000});
  // Keyboard nudge behavior is covered by the Studio contract test; avoid relying on synthetic iframe focus in this end-to-end journey.
  // Keyboard duplicate/delete shortcuts are covered by Studio contract tests.
  // Select the main container through the real Layers UI. Bare tag selectors
  // are intentionally rejected by the visual-selection safety validator.
  await page.locator('[data-layer-select="body > main:nth-of-type(1)"]').click();
  await page.waitForFunction(()=>document.querySelector("#visual-selection")?.textContent.includes("<main>"),{timeout:3000});
  await preview.locator("main").evaluate(el=>{const r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"context-menu",detail:{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}},"*")});
  await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator('[data-visual-menu-category="add"]').click();
  await page.locator("#visual-add-behavior").uncheck();
  await page.locator('[data-visual-menu-panel="add"] [data-insert-element="section"]').click();
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("<h2>New section</h2>"),null,{timeout:5000});
  // Re-select the inserted section through Layers and open its contextual editor
  // explicitly, matching the deterministic selection path used above.
  await page.locator('[data-layer-select]').filter({hasText:"New section"}).last().click();
  await page.waitForFunction(()=>document.querySelector("#visual-selection")?.textContent.includes("<section>"),{timeout:3000});
  await preview.locator("section").last().evaluate(el=>{const r=el.getBoundingClientRect();parent.postMessage({source:"BP_STUDIO_PREVIEW",kind:"context-menu",detail:{rect:{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}}},"*")});
  await page.waitForFunction(()=>document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  await page.locator('[data-visual-menu-category="layout"]').click();
  await page.waitForFunction(()=>document.querySelector('[data-visual-menu-panel="layout"]')?.hidden===false&&document.querySelector(".advanced-visual-controls")?.open===true,{timeout:3000});
  assert.equal(await page.locator('[data-visual-menu-panel="layout"]').isVisible(),true);
  await page.locator('[data-visual-menu-panel="layout"] [data-visual-menu-back]').click();
  await page.locator('[data-visual-menu-category="add"]').click();
  await page.locator('[data-insert-element="image"]').click();
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes('alt="New image"'),{timeout:5000});

  // Add Element writes a real event function into the linked project JavaScript file.
  await preview.locator("main").click();
  await preview.locator("#__studio_visual_more").click({force:true});
  await page.locator('[data-visual-menu-category="add"]').click();
  await page.locator("#visual-behavior-name").fill("handleVisualAction");
  await page.locator("#visual-behavior-event").selectOption("click");
  await page.locator("#visual-add-behavior").check();
   await page.locator("#visual-behavior-code").fill('element.textContent = "Function saved and executed";');
  await page.locator('[data-insert-element="button"]').click();
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("data-astra-visual-action")&&document.querySelector("#visual-behavior-file")?.textContent.endsWith(".js"),{timeout:5000});
  const actionFile=(await page.locator("#visual-behavior-file").textContent()).trim();
  await page.locator('#file-tree [data-path="'+encodeURIComponent(actionFile)+'"]').waitFor({state:"visible",timeout:5000});
  await page.locator('#file-tree [data-path="'+encodeURIComponent(actionFile)+'"]').click();
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("function handleVisualAction(event, element)")&&document.querySelector("#code-editor")?.value.includes('element.textContent = "Function saved and executed";'),{timeout:5000});
  await page.locator("#run-preview").click();
  const behaviourButton=preview.locator('[data-astra-visual-action]');
  await behaviourButton.waitFor({state:"visible",timeout:5000});
  await page.locator("#visual-edit-toggle").click(); // Exit selection mode so the page receives the real click.
  await behaviourButton.click();
  await page.waitForTimeout(150);assert.equal((await behaviourButton.textContent()).trim(),"Function saved and executed","The saved project function should execute when its new element is clicked.");
  await page.locator("#visual-edit-toggle").click();await behaviourButton.click();
  await page.waitForFunction(()=>document.querySelector("#save-visual-element")?.disabled===false,{timeout:5000});
  await page.locator("#save-visual-element").click();
  await page.waitForFunction(()=>document.querySelector("#save-state")?.textContent.includes("Saved on this device"),{timeout:5000});
  page.once("dialog",dialog=>dialog.accept());
  await page.locator("#delete-visual-element").click();
  await page.waitForFunction(()=>!document.querySelector("#code-editor")?.value.includes("data-astra-visual-action"),{timeout:5000});
  await page.locator('#file-tree [data-path="'+encodeURIComponent(actionFile)+'"]').click();
  await page.waitForFunction(()=>!document.querySelector("#code-editor")?.value.includes("ASTRA VISUAL ACTION START"),{timeout:5000});
  // Local image and video files are copied into the project and saved into the selected element source.
   await preview.locator("main").click();
   await preview.locator("#__studio_visual_more").click();
   await page.locator('[data-visual-menu-category="background"]').click();
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/pWQAAAAASUVORK5CYII=","base64");
  await page.locator("#background-image-file").setInputFiles({name:"hero.png",mimeType:"image/png",buffer:png});
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("assets/backgrounds/hero.png"),{timeout:5000});
  assert.ok((await page.locator("#code-editor").inputValue()).includes('background-image: url(&quot;assets/backgrounds/hero.png&quot;)'));
  // Close the contextual menu before using editor history controls; its panel overlays the workspace.
  await page.keyboard.press("Escape");
  await page.locator(".visual-context-panel").waitFor({state:"hidden",timeout:3000});
  // Undo/redo must restore imported image assets together with their source references.
  await page.locator("#undo-edit").click();
  await page.waitForFunction(()=>{const source=document.querySelector("#code-editor")?.value||"";return !source.includes("assets/backgrounds/hero.png")},{timeout:5000});
  await page.locator("#redo-edit").click();
  await page.waitForFunction(()=>{const source=document.querySelector("#code-editor")?.value||"";return source.includes("assets/backgrounds/hero.png")},{timeout:5000});

  await page.locator("#background-video-file").setInputFiles({name:"hero-loop.mp4",mimeType:"video/mp4",buffer:Buffer.from([0,0,0,24,102,116,121,112,105,115,111,109])});
  await page.waitForFunction(()=>document.querySelector("#code-editor")?.value.includes("data-studio-background-video"),{timeout:5000});
  assert.match(await page.locator("#code-editor").inputValue(),/assets\/backgrounds\/hero-loop\.mp4/);
  // Project-wide history must restore both the video node and its imported binary asset.
  await page.locator("#undo-edit").click();
  await page.waitForFunction(()=>{const source=document.querySelector("#code-editor")?.value||"";return !source.includes("data-studio-background-video")&&!source.includes("hero-loop.mp4")},{timeout:5000});
  await page.locator("#redo-edit").click();
  await page.waitForFunction(()=>{const source=document.querySelector("#code-editor")?.value||"";return source.includes("data-studio-background-video")&&source.includes("hero-loop.mp4")},{timeout:5000});
  assert.equal(await page.locator(".visual-image-adjust").count(),0,"The redundant media adjustment panel should not render");
  await page.waitForTimeout(650);const video=preview.locator("[data-studio-background-video]");const backgroundOwner=video.locator("xpath=..");
  // The video is a direct child of its background owner; target that exact element,
  // rather than assuming the fixture's main element owns the media layer.
  await backgroundOwner.evaluate(el=>{const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;el.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,clientX:x,clientY:y,pointerId:1,pointerType:"mouse",buttons:1}));document.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:x+30,clientY:y+18,pointerId:1,pointerType:"mouse",buttons:1}));document.dispatchEvent(new PointerEvent("pointerup",{bubbles:true,clientX:x+30,clientY:y+18,pointerId:1,pointerType:"mouse",buttons:0}))});
  await page.waitForFunction(()=>{const doc=new DOMParser().parseFromString(document.querySelector("#code-editor")?.value||"","text/html"),v=doc.querySelector("[data-studio-background-video]");return v?.dataset.studioMediaX!==undefined&&v?.dataset.studioMediaY!==undefined},{timeout:5000});
  const videoScaleBeforeTextWheel=await video.evaluate(v=>v.dataset.studioMediaScale);
  await preview.locator("h1").evaluate(el=>el.dispatchEvent(new WheelEvent("wheel",{deltaY:-100,bubbles:true,cancelable:true})));await page.waitForTimeout(100);assert.equal(await video.evaluate(v=>v.dataset.studioMediaScale),videoScaleBeforeTextWheel,"Scrolling over selected text must not zoom its parent background video");
  const videoScaleBeforeBackgroundWheel=Number(await video.evaluate(v=>v.dataset.studioMediaScale));
  await backgroundOwner.evaluate(el=>el.dispatchEvent(new WheelEvent("wheel",{deltaY:-100,bubbles:true,cancelable:true})));await page.waitForFunction((previousScale)=>{const doc=new DOMParser().parseFromString(document.querySelector("#code-editor")?.value||"","text/html"),v=doc.querySelector("[data-studio-background-video]");return Number(v?.dataset.studioMediaScale)>previousScale},videoScaleBeforeBackgroundWheel,{timeout:5000});
  await page.waitForFunction(()=>document.querySelector("#save-state")?.textContent==="Saved on this device",{timeout:5000});

  await page.locator("#add-file").click();await page.locator("#new-file-path").fill("scripts/check.js");await page.locator("#confirm-new-file").click();await page.locator('#file-tree [data-path="scripts%2Fcheck.js"]').waitFor({state:"visible"});
  await page.waitForTimeout(500);await page.reload({waitUntil:"domcontentloaded"});await page.waitForFunction(()=>Boolean(document.documentElement.dataset.studioReady),{timeout:10000});assert.equal(await page.locator("html").getAttribute("data-studio-ready"),"true","Studio failed to restore after reload. pageerrors="+JSON.stringify(errors)+" console="+JSON.stringify(consoleErrors));await page.locator("#workspace").waitFor({state:"visible"});assert.equal(await page.locator("#project-name").inputValue(),"Studio browser test");await page.locator('#file-tree [data-path="scripts%2Fcheck.js"]').waitFor({state:"visible"});assert.equal(await page.locator('#file-tree [data-path="scripts%2Fcheck.js"] .file-name').textContent(),"check.js");
  const downloadPromise=page.waitForEvent("download");await page.locator("#export-project").click();const download=await downloadPromise;assert.match(download.suggestedFilename(),/studio-browser-test\.zip/);await page.locator("#open-project-library").click();await page.waitForFunction(()=>document.querySelectorAll("#project-library-list .project-library-card").length===1,{timeout:5000});assert.equal(await page.locator("#project-library-list .project-library-card").count(),1,"Saved project should remain listed");await page.locator("#close-project-library").click();
  // Describe & Build creates a separate, editable multi-page project without deleting the current one.
  await page.locator("#describe-build-open").click();
  await page.locator("#describe-build-dialog").waitFor({state:"visible"});
  await page.locator("#describe-build-prompt").fill("Create a warm restaurant website for Cedar House with a menu, gallery, about and contact page.");
  await page.locator("#describe-build-generate").click();
  await page.locator("#describe-build-candidates").waitFor({state:"visible",timeout:5000});
  assert.equal(await page.locator(".generator-candidate").count(),4,"One prompt should produce four comparable design candidates");
  const interpretedBrief=await page.locator("#describe-build-understanding").innerText();
  assert.match(interpretedBrief,/Restaurant/,"The gallery should show the interpreted website category");
  assert.match(interpretedBrief,/warm palette/i,"The gallery should show the inferred visual palette");
  const candidateFrames=await page.locator(".generator-candidate-preview").evaluateAll(frames=>frames.map(frame=>frame.getAttribute("srcdoc")||""));
  assert.equal(candidateFrames.length,4);
  const candidateVariants=candidateFrames.map(frame=>frame.match(/data-generator-variant="(\d+)"/)?.[1]);
  assert.ok(candidateVariants.every(variant=>variant!==undefined),"Every candidate should expose its generated variant");
  assert.equal(new Set(candidateVariants).size,4,"Each generation should offer four distinct layout variants");
  assert.equal(await page.locator("#describe-build-prompt").inputValue(),"Create a warm restaurant website for Cedar House with a menu, gallery, about and contact page.","The original prompt should remain available after generation");
  await page.locator('.generator-candidate [data-generator-candidate="2"]').click();
  await page.locator("#describe-build-dialog").waitFor({state:"hidden",timeout:5000});
  await page.waitForFunction(()=>document.querySelector("#project-name")?.value==="Cedar House",{timeout:5000});
  const selectedVariant=candidateFrames[2].match(/data-generator-variant="(\d+)"/)?.[1];
  assert.ok(selectedVariant!==undefined,"The selected candidate preview should expose its generated variant");
  assert.ok((await page.locator("#code-editor").inputValue()).includes(`data-generator-variant="${selectedVariant}"`),"Selecting a candidate should open that exact generated layout");
  for(const path of ["index.html","menu.html","gallery.html","about.html","contact.html","styles.css","app.js","README.md"]){
    await page.locator('#file-tree [data-path="'+encodeURIComponent(path)+'"]').waitFor({state:"visible",timeout:5000});
  }
  await page.locator("#run-preview").click();
  const generatedPreview=page.frameLocator("#preview-frame");
  await generatedPreview.locator("h1").waitFor({timeout:5000});
  assert.equal((await generatedPreview.locator("h1").textContent()).trim(),"A table worth gathering around.");
  await page.locator("#open-project-library").click();
  await page.waitForFunction(()=>document.querySelectorAll("#project-library-list .project-library-card").length===2,{timeout:5000});
  assert.equal(await page.locator("#project-library-list .project-library-card").count(),2,"Describe & Build must preserve the previous project and save the generated project separately");
  await page.locator("#close-project-library").click();
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
});
