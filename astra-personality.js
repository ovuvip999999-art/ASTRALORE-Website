/* ASTRA adjustable response and voice preferences. Stored locally; sent as bounded settings. */
(() => {
  "use strict";
  const KEY = "astralore.astra.personality.v1";
  const DEFAULTS = Object.freeze({preset:"balanced",intensity:3,friendliness:3,humour:2,formality:2,detail:3,emojis:false,proactiveSuggestions:true,reactionMode:"smart",gifReplies:true,stickerReplies:true,emojiReplies:true,reactionIntensity:3,reactionFrequency:2,speechRate:0.97,speechPitch:0.94});
  const PRESETS = new Set(["balanced","friendly","professional","witty","teacher","concise"]);
  const numeric = (value,fallback,min,max) => { const n=Number(value); return Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback; };
  function normalize(value) {
    const v=value && typeof value==="object"?value:{};
    const reactionMode=["off","smart","requested","mixed"].includes(v.reactionMode)?v.reactionMode:"smart";const allReactionsOff=v.gifReplies===false&&v.stickerReplies===false&&v.emojiReplies===false;return {preset:PRESETS.has(v.preset)?v.preset:"balanced",intensity:numeric(v.intensity,3,1,5),friendliness:numeric(v.friendliness,3,1,5),humour:numeric(v.humour,2,1,5),formality:numeric(v.formality,2,1,5),detail:numeric(v.detail,3,1,5),emojis:v.emojis===true,proactiveSuggestions:v.proactiveSuggestions!==false,reactionMode,gifReplies:allReactionsOff&&reactionMode!=="off"?true:v.gifReplies!==false,stickerReplies:allReactionsOff&&reactionMode!=="off"?true:v.stickerReplies!==false,emojiReplies:allReactionsOff&&reactionMode!=="off"?true:v.emojiReplies!==false,reactionIntensity:numeric(v.reactionIntensity,3,1,5),reactionFrequency:numeric(v.reactionFrequency,2,1,5),speechRate:numeric(v.speechRate,0.97,0.8,1.2),speechPitch:numeric(v.speechPitch,0.94,0.8,1.2)};
  }
  function read(){try{const saved=JSON.parse(localStorage.getItem(KEY)||"null");if(!saved||typeof saved!=="object")return normalize(DEFAULTS);if(!("reactionMode" in saved))return normalize({...DEFAULTS,...saved,reactionMode:DEFAULTS.reactionMode,gifReplies:DEFAULTS.gifReplies,stickerReplies:DEFAULTS.stickerReplies,emojiReplies:DEFAULTS.emojiReplies,reactionIntensity:DEFAULTS.reactionIntensity,reactionFrequency:DEFAULTS.reactionFrequency});return normalize(saved);}catch{return normalize(DEFAULTS);}}
  let settings=read();
  const dialog=document.getElementById("astraPersonalityDialog");
  const openButton=document.getElementById("astraPersonalityButton");
  const resetButton=document.getElementById("astraPersonalityReset");
  const status=document.getElementById("astraPersonalityStatus");
  function getSettings(){return {...settings};}
  function paint(){if(!dialog)return;dialog.querySelectorAll("[data-personality-field]").forEach(control=>{const key=control.dataset.personalityField;if(!(key in settings))return;if(control.type==="checkbox")control.checked=settings[key]===true;else control.value=String(settings[key]);});dialog.querySelectorAll("[data-personality-output]").forEach(output=>{const key=output.dataset.personalityOutput;if(key in settings)output.textContent=key==="speechRate"?settings[key].toFixed(2)+"×":key==="speechPitch"?settings[key].toFixed(2):String(settings[key]);});}
  function persist(){try{localStorage.setItem(KEY,JSON.stringify(settings));}catch{}if(status)status.textContent="Saved on this device · applied to your next reply.";document.dispatchEvent(new CustomEvent("astra:personality-updated",{detail:getSettings()}));}
  dialog?.querySelectorAll("[data-personality-field]").forEach(control=>{const update=()=>{const key=control.dataset.personalityField;settings=normalize({...settings,[key]:control.type==="checkbox"?control.checked:control.type==="range"?Number(control.value):control.value});paint();persist();};control.addEventListener("input",update);control.addEventListener("change",update);});
  openButton?.addEventListener("click",()=>{paint();if(!dialog.open)dialog.showModal();});
  resetButton?.addEventListener("click",()=>{settings=normalize(DEFAULTS);paint();persist();});
  paint();
  window.ASTRAPersonality=Object.freeze({getSettings,reset:()=>{settings=normalize(DEFAULTS);paint();persist();}});
})();