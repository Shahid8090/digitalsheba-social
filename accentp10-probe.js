#!/usr/bin/env node
/* P10 probe: accent themes, accessibility, performance (static + contrast). */
"use strict";
const fs=require("fs"),path=require("path");
const h=fs.readFileSync(path.join(__dirname,"index.html"),"utf8");
const a=fs.readFileSync(path.join(__dirname,"app.js"),"utf8");
const c=fs.readFileSync(path.join(__dirname,"styles.css"),"utf8");
let fails=0; const ok=(n,cond)=>{console.log((cond?"ok   ":"FAIL ")+n); if(!cond)fails++;};
["blue","teal","violet","rose","amber","green"].forEach(x=>{
  ok("swatch "+x, h.includes('data-accent-choice="'+x+'"'));
  if(x!=="blue"){ ok("css light "+x,c.includes('[data-accent="'+x+'"]')); ok("css dark "+x,c.includes('[data-theme="dark"][data-accent="'+x+'"]')); }
});
ok("persist ds_accent", a.includes('localStorage.setItem("ds_accent"'));
ok("pre-paint accent", h.includes('localStorage.getItem("ds_accent")'));
ok("aria-checked radio", a.includes('aria-checked')&&a.includes('"radio"'));
ok("i18n en+bn", a.includes('accent_theme: "Accent colour"')&&a.includes('অ্যাকসেন্ট রঙ'));
ok("icon aria labeller", a.includes("labelIconButtons")&&a.includes("MutationObserver"));
ok("focus-visible strong", c.includes(":focus-visible{outline:3px"));
ok("reduced motion", c.includes("prefers-reduced-motion: reduce"));
const imgs=a.match(/<img [^>]*>/g)||[];
ok("all img lazy ("+imgs.length+")", imgs.length>0&&imgs.every(t=>t.includes('loading="lazy"')));
["feedMoreBtn","profilePostsMore","notifLoadMoreBtn"].forEach(id=>ok("infinite "+id,a.includes('watchLoadMore("'+id+'"')));
ok("version v150", h.includes("?v=150")&&!h.includes("?v=149"));
ok("verification meta", h.includes("google-site-verification"));
// contrast: each light primary vs white >= 4.5
function lum(hex){const v=[1,3,5].map(i=>parseInt(hex.substr(i,2),16)/255).map(x=>x<=0.03928?x/12.92:Math.pow((x+0.055)/1.055,2.4));return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];}
["#1b4fb8","#0e7c66","#6d28d9","#be123c","#b45309","#15803d"].forEach(hex=>{
  const ratio=1.05/(lum(hex)+0.05); ok("contrast "+hex+" "+ratio.toFixed(2), ratio>=4.5);
});
console.log(fails?("RESULT: FAIL ("+fails+")"):"RESULT: PASS");
process.exit(fails?1:0);
