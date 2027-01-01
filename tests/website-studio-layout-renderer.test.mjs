import test from "node:test";
import assert from "node:assert/strict";
import { renderLayoutDocument } from "../website-studio-layout-renderer.mjs";

const keys=["editorial","immersive","asymmetric","bento","magazine","minimal","split","storefront"];
const content={title:"Wanderlust Trails",subtitle:"Find your next adventure.",cta:"Explore journeys",sections:[{title:"Destinations",body:"Discover remarkable places."},{title:"Experiences",body:"Choose a journey."}]};

test("all eight archetypes render standalone HTML and responsive CSS",()=>{
 const out=keys.map(archetype=>renderLayoutDocument({archetype},content));
 assert.equal(out.length,8);
 for(const item of out){assert.match(item.html,/<!doctype html>/i);assert.match(item.html,/Wanderlust Trails/);assert.match(item.css,/@media\(max-width:760px\)/);assert.equal(item.files.length,2);}
});

test("each archetype has distinct semantic hero and composition stylesheet",()=>{
 const out=keys.map(archetype=>renderLayoutDocument({archetype},content));
 assert.equal(new Set(out.map(x=>x.html.match(/<header class="hero ([^"]+)/)[1])).size,8);
 assert.equal(new Set(out.map(x=>x.css)).size,8);
 assert.equal(new Set(out.map(x=>x.html.match(/class="layout-([^"]+)/)[1])).size,8);
});

test("escapes user content before inserting into markup",()=>{
 const out=renderLayoutDocument({archetype:"editorial"},{title:"<script>alert(1)</script>",sections:[{title:"A & B",body:"<img src=x>"}]});
 assert.doesNotMatch(out.html,/<script>alert/);
 assert.match(out.html,/&lt;script&gt;/);
 assert.match(out.html,/A &amp; B/);
});

test("rejects unknown architecture",()=>assert.throws(()=>renderLayoutDocument({archetype:"unknown"},content),/Unsupported layout archetype/));
