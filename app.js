/* ============================================================================
   DigitalSheba Social — মূল অ্যাপ লজিক
   Supabase (Auth + Postgres + Storage + Realtime) দিয়ে চালিত SPA।
   কনফিগ: config.js - window.APP_CONFIG
   ========================================================================== */
(function () {
  "use strict";

  // ---------------- কনফিগ ও ক্লায়েন্ট ----------------
  var CFG = window.APP_CONFIG || {};
  var configured =
    CFG.SUPABASE_URL &&
    CFG.SUPABASE_ANON_KEY &&
    CFG.SUPABASE_URL.indexOf("YOUR_") === -1 &&
    CFG.SUPABASE_ANON_KEY.indexOf("YOUR_") === -1;

  if (!configured) {
    document.getElementById("setupWarn").classList.remove("hidden");
  }

  var sb = window.supabase.createClient(
    configured ? CFG.SUPABASE_URL : "https://placeholder.supabase.co",
    configured ? CFG.SUPABASE_ANON_KEY : "placeholder-anon-key"
  );

  // ---------------- DOM হেল্পার ----------------
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function bn(n) { return String(n); }

  function timeAgo(iso) {
    var then = new Date(iso).getTime();
    var diff = Math.floor((Date.now() - then) / 1000);
    if (isNaN(diff) || diff < 0) diff = 0;
    if (diff < 45) return "Just now";
    if (diff < 3600) return Math.max(1, Math.floor(diff / 60)) + "m";
    if (diff < 86400) return Math.floor(diff / 3600) + "h";
    if (diff < 86400 * 7) return Math.floor(diff / 86400) + "d";
    var d = new Date(iso);
    var months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    return d.getDate() + " " + months[d.getMonth()] + " " + d.getFullYear();
  }
  function clockTime(iso) {
    var d = new Date(iso);
    var h = d.getHours(), m = d.getMinutes();
    var ap = h >= 12 ? "PM" : "AM";
    h = h % 12; if (h === 0) h = 12;
    return bn(h) + ":" + bn(String(m).padStart(2, "0")) + " " + ap;
  }

  function toast(msg, type) {
    var t = el("div", "toast" + (type ? " " + type : ""), msg);
    $("toastWrap").appendChild(t);
    setTimeout(function () { t.remove(); }, 3400);
  }
  function errMsg(e) {
    if (!e) return "Something went wrong";
    var m = e.message || String(e);
    if (/invalid login credentials/i.test(m)) return "Incorrect email or password";
    if (/already registered/i.test(m)) return "An account with this email already exists";
    if (/email not confirmed/i.test(m)) return "Please confirm your email first, then log in";
    if (/duplicate key|username/i.test(m)) return "This username is already taken";
    return m;
  }

  // অবতার HTML (ছবি থাকলে ছবি, নাহলে নামের প্রথম অক্ষর)
  function avatarHTML(profile, cls) {
    if (profile && profile.avatar_url) {
      return '<img class="' + (cls || "avatar-img") + '" src="' + esc(profile.avatar_url) + '" alt="">';
    }
    var ch = profile && profile.name ? profile.name.trim().charAt(0).toUpperCase() : "?";
    var big = (cls || "").indexOf("lg") !== -1;
    return '<span class="' + (big ? "avatar-fallback-lg" : "avatar-fallback") + '">' + esc(ch) + "</span>";
  }
  function setAvatar(imgId, fbId, profile) {
    var img = $(imgId), fb = $(fbId);
    if (!img || !fb) return;
    if (profile && profile.avatar_url) {
      img.src = profile.avatar_url; img.classList.remove("hidden"); fb.classList.add("hidden");
    } else {
      img.classList.add("hidden"); fb.classList.remove("hidden");
      fb.textContent = profile && profile.name ? profile.name.trim().charAt(0).toUpperCase() : "?";
    }
  }

  // ভেরিফায়েড ব্যাজ (নীল টিক) — শুধু profile.verified হলেই দেখায়।
  // ব্যাজ দেওয়া/তোলা শুধু অ্যাডমিনের কাজ (ডাটাবেসে); অ্যাপে কোনো বাটন নেই।
  function badgeHtml(p) {
    if (!p || !p.verified) return "";
    return '<svg class="verified-badge" viewBox="0 0 24 24" role="img" aria-label="Verified">' +
      "<title>Verified</title>" +
      '<circle cx="12" cy="12" r="10" fill="#1877f2"/>' +
      '<path d="M10.7 15.8l-3.2-3.2 1.4-1.4 1.8 1.8 4.6-4.6 1.4 1.4z" fill="#fff"/></svg>';
  }
  // নাম + (থাকলে) ব্যাজ — সব জায়গায় নাম দেখাতে এই একটাই হেল্পার
  function nameHtml(p) {
    return esc(p && p.name ? p.name : "User") + badgeHtml(p);
  }

  // অনলাইন অবস্থা: show_active চালু + শেষ ৫ মিনিটে last_seen
  function isOnline(p) {
    if (!p || p.show_active === false || !p.last_seen) return false;
    return Date.now() - new Date(p.last_seen).getTime() < 5 * 60 * 1000;
  }
  function onlineDotHtml(p) {
    return isOnline(p) ? '<span class="online-dot" title="Active now"></span>' : "";
  }
  // অবতার + (অনলাইন হলে) সবুজ ডট
  function avatarWithDot(p) {
    return '<span class="avatar-wrap">' + avatarHTML(p) + onlineDotHtml(p) + "</span>";
  }

  // ---------------- আইকন সিস্টেম (SVG, Facebook-ধাঁচের) ----------------
  // UI ক্রোমে কোনো ইমোজি নয় — সব আইকন এই ম্যাপ থেকে আসে।
  var ICONS = {
    home: '<path d="M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z"/>',
    friends: '<path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5s-3 1.34-3 3 1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z"/>',
    messenger: '<path d="M12 2C6.36 2 2 6.13 2 11.27c0 2.9 1.24 5.5 3.24 7.24.17.15.27.36.27.59l.06 1.97c.01.44.48.73.88.55l1.9-.86c.21-.1.45-.1.67-.02.85.27 1.76.42 2.98.42 5.64 0 10-4.13 10-9.27S17.64 2 12 2zm6.02 7.46-3.17 5.03a1.6 1.6 0 0 1-2.44.35l-2.53-2.4a.6.6 0 0 0-.83 0l-3.53 3.34a.4.4 0 0 1-.65-.44l3.17-5.03a1.6 1.6 0 0 1 2.44-.35l2.53 2.4c.23.22.6.22.83 0l3.53-3.34a.4.4 0 0 1 .65.44z"/>',
    bell: '<path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/>',
    search: '<path d="M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/>',
    moon: '<path d="M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-5.4-5.4c0-1.81 1.71-3.22 2.26-4.4C12.92 3.04 12.46 3 12 3z"/>',
    sun: '<circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5 5l1.6 1.6M17.4 17.4 19 19M19 5l-1.6 1.6M6.6 17.4 5 19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    like: '<path d="M1 21h4V9H1v12zm20-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/>',
    comment: '<path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/>',
    share: '<g transform="translate(24 0) scale(-1 1)"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"/></g>',
    bookmark: '<path d="M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2zm0 15-5-2.18L7 18V5h10v13z"/>',
    bookmarkFill: '<path d="M17 3H7a2 2 0 0 0-2 2v16l7-3 7 3V5a2 2 0 0 0-2-2z"/>',
    camera: '<path d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.17L15 2H9zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z"/>',
    photo: '<path d="M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"/>',
    plus: '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>',
    close: '<path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/>',
    chevronDown: '<path d="M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>',
    chevronLeft: '<path d="M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z"/>',
    globe: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><ellipse cx="12" cy="12" rx="4.2" ry="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.4 9.5h17.2M3.4 14.5h17.2" fill="none" stroke="currentColor" stroke-width="1.8"/>',
    gear: '<path d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z"/>',
    logout: '<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 12h12M9.5 6.5 15 12l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    download: '<path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>',
    grid: '<rect x="3.5" y="3.5" width="4.6" height="4.6" rx="1"/><rect x="9.7" y="3.5" width="4.6" height="4.6" rx="1"/><rect x="15.9" y="3.5" width="4.6" height="4.6" rx="1"/><rect x="3.5" y="9.7" width="4.6" height="4.6" rx="1"/><rect x="9.7" y="9.7" width="4.6" height="4.6" rx="1"/><rect x="15.9" y="9.7" width="4.6" height="4.6" rx="1"/><rect x="3.5" y="15.9" width="4.6" height="4.6" rx="1"/><rect x="9.7" y="15.9" width="4.6" height="4.6" rx="1"/><rect x="15.9" y="15.9" width="4.6" height="4.6" rx="1"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    check: '<path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>',
    lock: '<path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z"/>',
    clock: '<path d="M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67V7z"/>',
    block: '<path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9C4.63 15.55 4 13.85 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1C19.37 8.45 20 10.15 20 12c0 4.42-3.58 8-8 8z"/>',
    flag: '<path d="M14.4 6 14 4H5v17h2v-7h5.6l.4 2h7V6h-5.6z"/>',
    link: '<path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/>',
    briefcase: '<path d="M9 6V5a3 3 0 0 1 3-3 3 3 0 0 1 3 3v1h5a2 2 0 0 1 2 2v3H2V8a2 2 0 0 1 2-2h5zm2-1v1h2V5a1 1 0 1 0-2 0zM2 13h20v5a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5zm9 1v2h2v-2h-2z"/>',
    cap: '<path d="M12 3 1 8.5l11 5.5 9-4.5V15h2V8.5L12 3z"/><path d="M5 10.8V16c0 1.7 3.1 3 7 3s7-1.3 7-3v-5.2l-7 3.5-7-3.5z"/>',
    pin: '<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5A2.5 2.5 0 1 1 14.5 9 2.5 2.5 0 0 1 12 11.5z"/>',
    dots: '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>',
    pencil: '<path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>',
    trash: '<path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/>',
    user: '<path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/>',
    mail: '<path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5v2z"/>',
    key: '<circle cx="8" cy="14" r="4.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M11.3 10.7 20 2M16.5 5.5l3 3M13.8 8.2l2.4 2.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    eye: '<path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/>',
    help: '<path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 17h-2v-2h2v2zm2.07-7.75-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26A2 2 0 1 0 10 8H8a4 4 0 1 1 8 0c0 1.03-.54 1.93-1.35 2.44z"/>',
    doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/>',
    list: '<path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/>',
    send: '<path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/>',
  };
  function icon(name, size) {
    var s = size || 24;
    return '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      (ICONS[name] || "") + "</svg>";
  }
  // FB-ধাঁচের লাইক ব্যাজ: নীল বৃত্তে সাদা থাম্ব
  function likeBadgeHtml() {
    return '<span class="like-badge">' + icon("like", 11) + "</span>";
  }
  function paintLikeStat(p, span) {
    if (!span) return;
    span.innerHTML = likeBadgeHtml() + esc(bn(p.likeCount));
    span.classList.toggle("hidden", p.likeCount === 0);
  }
  function refreshStatsVisibility(card) {
    if (!card) return;
    var ls = card.querySelector("[data-like-count]");
    var cs = card.querySelector("[data-comment-count]");
    var stats = card.querySelector("[data-stats]");
    if (!stats) return;
    var any = (ls && !ls.classList.contains("hidden")) || (cs && !cs.classList.contains("hidden"));
    stats.classList.toggle("hidden", !any);
  }

  // ---------------- গ্লোবাল স্টেট ----------------
  var state = {
    user: null,          // auth user
    me: null,            // আমার প্রোফাইল row
    page: "feed",
    profileId: null,     // যে প্রোফাইল দেখা হচ্ছে
    following: new Set(),// যাদের ফলো করি
    friends: new Set(),  // বন্ধুদের id (accepted অনুরোধ অথবা পারস্পরিক ফলো)
    friendReqIn: {},     // আসা pending অনুরোধ: sender_id -> row
    friendReqOut: {},    // পাঠানো pending অনুরোধ: receiver_id -> row
    friendReqById: {},   // সব pending অনুরোধ: id -> row
    blockedByMe: new Set(), // যাদের আমি ব্লক করেছি
    blockedMe: new Set(),   // যারা আমাকে ব্লক করেছে
    savedPosts: new Set(),  // সংরক্ষিত পোস্টের id
    peopleTab: "all",       // মানুষ পেজের সক্রিয় ট্যাব
    profileTab: "posts",    // প্রোফাইল পেজের সক্রিয় সাব-ট্যাব
    presenceTimer: null,
    chatPeer: null,      // খোলা চ্যাটের প্রোফাইল
    chatTimer: null,
    chatChannel: null,
    composerImageFile: null,
  };

  // ---------------- থিম ----------------
  function applyTheme(t) {
    if (t === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    $("themeBtn").innerHTML = icon(t === "dark" ? "sun" : "moon", 20);
    var dt = $("darkToggle");
    if (dt) dt.checked = t === "dark";
  }
  applyTheme(localStorage.getItem("ds_theme") || "light");
  function toggleTheme() {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem("ds_theme", next);
    applyTheme(next);
  }
  $("themeBtn").addEventListener("click", toggleTheme);
  $("darkToggle").addEventListener("change", function () {
    var t = this.checked ? "dark" : "light";
    localStorage.setItem("ds_theme", t);
    applyTheme(t);
  });

  // ---------------- অথ ----------------
  var tabLogin = $("tabLogin"), tabSignup = $("tabSignup");
  function showAuthTab(which) {
    var login = which === "login";
    tabLogin.classList.toggle("active", login);
    tabSignup.classList.toggle("active", !login);
    $("loginForm").classList.toggle("hidden", !login);
    $("signupForm").classList.toggle("hidden", login);
    $("authMsg").textContent = "";
    $("authMsg").className = "auth-msg";
  }
  tabLogin.addEventListener("click", function () { showAuthTab("login"); });
  tabSignup.addEventListener("click", function () { showAuthTab("signup"); });
  // FB-ধাঁচের অথ কার্ডের বাটন (ট্যাব লজিকই পুনঃব্যবহার করে)
  $("showSignupBtn").addEventListener("click", function () { showAuthTab("signup"); });
  $("showLoginBtn").addEventListener("click", function () { showAuthTab("login"); });
  // পাসওয়ার্ড ভুলে গেলে — Supabase-এর আসল রিসেট ইমেইল পাঠায়
  $("forgotBtn").addEventListener("click", async function () {
    var email = $("loginEmail").value.trim();
    if (!email) {
      setAuthMsg("Enter your email address above first, then tap “Forgotten password?” again.", false);
      $("loginEmail").focus();
      return;
    }
    var btn = this;
    btn.disabled = true;
    try {
      var r = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: location.origin + location.pathname,
      });
      if (r.error) throw r.error;
      setAuthMsg("Password reset email sent. Open the link in your email, then go to Settings and open “Password and security” to set a new password.", true);
    } catch (e) {
      setAuthMsg(errMsg(e), false);
    } finally {
      btn.disabled = false;
    }
  });

  function setAuthMsg(msg, ok) {
    var m = $("authMsg");
    m.textContent = msg;
    m.className = "auth-msg " + (ok ? "ok" : "error");
  }

  function validUsername(u) { return /^[a-z0-9_.]{3,24}$/.test(u); }

  $("signupForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var name = $("suName").value.trim();
    var username = $("suUsername").value.trim().toLowerCase();
    var email = $("suEmail").value.trim();
    var password = $("suPassword").value;
    if (!validUsername(username)) {
      setAuthMsg("Invalid username: use 3-24 characters — lowercase a-z, 0-9, _ or . only.", false);
      return;
    }
    var btn = $("signupBtn");
    btn.disabled = true; btn.textContent = "Please wait…";
    (async function () {
      try {
        var taken = await sb.from("profiles").select("id").eq("username", username).maybeSingle();
        if (taken.data) throw new Error("This username is already taken");
        var res = await sb.auth.signUp({
          email: email, password: password,
          options: { data: { name: name, username: username } },
        });
        if (res.error) throw res.error;
        if (res.data.session) {
          // ট্রিগার প্রোফাইল বানিয়ে দেয়; নিশ্চিত হতে upsert
          await sb.from("profiles").upsert(
            { id: res.data.user.id, name: name, username: username },
            { onConflict: "id" }
          );
          toast("Account created! Welcome", "success");
          await enterApp(res.data.user);
        } else {
          setAuthMsg("Account created! Click the link sent to your email to confirm, then log in.", true);
          showAuthTab("login");
        }
      } catch (e) {
        setAuthMsg(errMsg(e), false);
      } finally {
        btn.disabled = false; btn.textContent = "Create account";
      }
    })();
  });

  $("loginForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = $("loginBtn");
    btn.disabled = true; btn.textContent = "Please wait…";
    (async function () {
      try {
        var res = await sb.auth.signInWithPassword({
          email: $("loginEmail").value.trim(),
          password: $("loginPassword").value,
        });
        if (res.error) throw res.error;
        await enterApp(res.data.user);
      } catch (e) {
        setAuthMsg(errMsg(e), false);
      } finally {
        btn.disabled = false; btn.textContent = "Log in";
      }
    })();
  });

  async function ensureProfile(user) {
    var r = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (r.data) return r.data;
    // ট্রিগার কোনো কারণে প্রোফাইল না বানালে এখানে ফলব্যাক
    var meta = user.user_metadata || {};
    var base = (meta.username || "user_" + user.id.replace(/-/g, "").slice(0, 8)).toLowerCase();
    var username = base, i = 1;
    while (true) {
      var chk = await sb.from("profiles").select("id").eq("username", username).maybeSingle();
      if (!chk.data) break;
      username = base + "_" + i; i++;
    }
    var ins = await sb.from("profiles").insert({
      id: user.id,
      name: meta.name || (user.email || "User").split("@")[0],
      username: username,
    }).select().single();
    if (ins.error) throw ins.error;
    return ins.data;
  }

  async function enterApp(user) {
    state.user = user;
    try {
      state.me = await ensureProfile(user);
    } catch (e) {
      toast("Couldn't load profile: " + errMsg(e), "error");
      return;
    }
    $("authView").classList.add("hidden");
    $("bootLoader").classList.add("hidden");
    $("appView").classList.remove("hidden");
    paintMe();
    await refreshFollowing();
    await refreshFriends();
    await loadBlockSets();
    await refreshSaved();
    startPresence();
    navTo("feed");
    refreshBadges();
    loadContacts();
  }

  function paintMe() {
    if (!state.me) return;
    setAvatar("meAvatarTop", "meAvatarTopFallback", state.me);
    setAvatar("sideAvatar", "sideAvatarFallback", state.me);
    setAvatar("composerAvatar", "composerAvatarFallback", state.me);
    setAvatar("menuAvatar", "menuAvatarFallback", state.me);
    setAvatar("bnAvatar", "bnAvatarFallback", state.me);
    var firstName = (state.me.name || "").trim().split(/\s+/)[0];
    if (firstName) $("composerText").placeholder = "What's on your mind, " + firstName + "?";
    $("meNameTop").textContent = state.me.name;
    $("sideName").textContent = state.me.name;
    $("menuName").innerHTML = nameHtml(state.me);
    $("menuUsername").textContent = "@" + state.me.username;
  }

  async function doLogout() {
    stopChat();
    if (state.presenceTimer) { clearInterval(state.presenceTimer); state.presenceTimer = null; }
    await sb.auth.signOut();
    state.user = null; state.me = null; state.following = new Set();
    state.friends = new Set(); state.friendReqIn = {}; state.friendReqOut = {}; state.friendReqById = {};
    state.blockedByMe = new Set(); state.blockedMe = new Set(); state.savedPosts = new Set();
    $("appView").classList.add("hidden");
    $("authView").classList.remove("hidden");
  }
  $("logoutBtnSide").addEventListener("click", doLogout);
  $("logoutBtnSettings").addEventListener("click", doLogout);
  $("logoutBtnMenu").addEventListener("click", doLogout);
  $("menuHead").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });

  // ---------------- উপস্থিতি (অনলাইন অবস্থা) ----------------
  async function touchPresence() {
    if (!state.me || state.me.show_active === false) return;
    try {
      await sb.from("profiles")
        .update({ last_seen: new Date().toISOString() })
        .eq("id", state.me.id);
    } catch (e) { /* উপস্থিতি ব্যর্থ হলে নীরব */ }
  }
  function startPresence() {
    touchPresence();
    if (state.presenceTimer) clearInterval(state.presenceTimer);
    state.presenceTimer = setInterval(touchPresence, 60000);
  }

  // ---------------- নেভিগেশন ----------------
  var PAGES = ["feed", "post", "profile", "people", "notifications", "messages",
    "settings", "menu", "saved", "memories", "help", "legal", "activity", "blocks",
    "account", "security", "gallery"];
  var PEOPLE_TABS = ["all", "requests", "friends", "suggest"];
  function navTo(page, param) {
    state.page = page;
    PAGES.forEach(function (p) {
      $("page-" + p).classList.toggle("hidden", p !== page);
    });
    document.querySelectorAll("[data-nav]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-nav") === page);
    });
    window.scrollTo({ top: 0 });
    if (state.me) touchPresence();
    if (page === "feed") loadFeed();
    else if (page === "people") {
      if (param && PEOPLE_TABS.indexOf(param) !== -1) state.peopleTab = param;
      loadPeople($("peopleSearch").value.trim());
    }
    else if (page === "notifications") loadNotifications();
    else if (page === "messages") loadConversations();
    else if (page === "settings") fillSettings();
    else if (page === "profile") loadProfile(param || (state.me && state.me.id));
    else if (page === "post") loadSinglePost(param);
    else if (page === "menu") paintMe();
    else if (page === "saved") loadSaved();
    else if (page === "memories") loadMemories();
    else if (page === "activity") loadActivity();
    else if (page === "blocks") loadBlocksPage();
    else if (page === "legal") renderLegal(param || "terms");
    else if (page === "account") loadAccountPage();
    else if (page === "gallery") loadGallery();
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("[data-nav]");
    if (!t) return;
    var page = t.getAttribute("data-nav");
    var param = t.getAttribute("data-nav-param") || undefined;
    if (!state.me) {
      // লগইন ছাড়া শুধু আইনি পেজ দেখা যায় (অথ স্ক্রিনের ফুটার লিংক)
      if (page === "legal") {
        $("authView").classList.add("hidden");
        $("bootLoader").classList.add("hidden");
        $("appView").classList.remove("hidden");
        navTo("legal", param);
      }
      return;
    }
    navTo(page, param);
  });
  $("logoBtn").addEventListener("click", function () { navTo("feed"); });
  // মোবাইল টপবারের "+" বাটন — ফিডে গিয়ে কম্পোজারে ফোকাস
  $("quickPostBtn").addEventListener("click", function () {
    navTo("feed");
    setTimeout(function () { $("composerText").focus(); }, 80);
  });
  $("meChip").addEventListener("click", function () { if (state.me) navTo("menu"); });
  $("sideProfile").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });
  $("legalBackBtn").addEventListener("click", function () {
    if (state.me) navTo("settings");
    else {
      $("appView").classList.add("hidden");
      $("authView").classList.remove("hidden");
    }
  });

  var searchTimer = null;
  function onSearchInput(value) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { navTo("people"); }, 350);
  }
  $("globalSearch").addEventListener("input", function () {
    $("peopleSearch").value = this.value;
    onSearchInput(this.value);
  });
  $("peopleSearch").addEventListener("input", function () {
    $("globalSearch").value = this.value;
    clearTimeout(searchTimer);
    var v = this.value.trim();
    state.peopleTab = "all"; // খুঁজলে সবাই ট্যাবেই ফলাফল
    searchTimer = setTimeout(function () { loadPeople(v); }, 300);
  });

  // ---------------- ফলো ----------------
  async function refreshFollowing() {
    var r = await sb.from("follows").select("following_id").eq("follower_id", state.me.id);
    state.following = new Set((r.data || []).map(function (x) { return x.following_id; }));
  }
  function isFollowing(id) { return state.following.has(id); }

  async function notify(recipientId, type, postId) {
    if (!recipientId || recipientId === state.me.id) return;
    await sb.from("notifications").insert({
      user_id: recipientId, actor_id: state.me.id, type: type, post_id: postId || null,
    });
  }

  async function toggleFollow(targetId, btn) {
    if (targetId === state.me.id) return;
    if (btn) btn.disabled = true;
    try {
      if (isFollowing(targetId)) {
        var d = await sb.from("follows").delete()
          .eq("follower_id", state.me.id).eq("following_id", targetId);
        if (d.error) throw d.error;
        state.following.delete(targetId);
        toast("Unfollowed");
      } else {
        var i = await sb.from("follows").insert({ follower_id: state.me.id, following_id: targetId });
        if (i.error) throw i.error;
        state.following.add(targetId);
        await notify(targetId, "follow", null);
        toast("Followed", "success");
      }
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function followLabel(on) {
    return on ? icon("check", 16) + " Following" : "Follow";
  }
  function followBtnHTML(profile) {
    if (profile.id === state.me.id) return "";
    var on = isFollowing(profile.id);
    return '<button class="btn ' + (on ? "btn-light" : "btn-primary") + ' follow-toggle" data-follow="' +
      profile.id + '">' + followLabel(on) + "</button>";
  }
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-follow]");
    if (!b) return;
    var id = b.getAttribute("data-follow");
    toggleFollow(id, b).then(function () {
      // সব ফলো বাটনের লেখা হালনাগাদ
      document.querySelectorAll('[data-follow="' + id + '"]').forEach(function (x) {
        var on = isFollowing(id);
        x.innerHTML = followLabel(on);
        x.className = "btn " + (on ? "btn-light" : "btn-primary") + " follow-toggle";
      });
      if (state.page === "profile" && state.profileId === id) loadProfileCounts(id);
    });
  });

  // ---------------- বন্ধু-ব্যবস্থা (ফলো-র উপর ভিত্তি করে) ----------------
  async function refreshFriends() {
    if (!state.me) return;
    try {
      var me = state.me.id;
      var r = await sb.from("friend_requests").select("*")
        .or("sender_id.eq." + me + ",receiver_id.eq." + me);
      state.friendReqIn = {}; state.friendReqOut = {}; state.friendReqById = {};
      state.friends = new Set();
      (r.data || []).forEach(function (fr) {
        if (fr.status === "accepted") {
          state.friends.add(fr.sender_id === me ? fr.receiver_id : fr.sender_id);
        } else if (fr.status === "pending") {
          state.friendReqById[fr.id] = fr;
          if (fr.receiver_id === me) state.friendReqIn[fr.sender_id] = fr;
          else if (fr.sender_id === me) state.friendReqOut[fr.receiver_id] = fr;
        }
      });
      // পারস্পরিক ফলোও বন্ধুত্ব হিসেবে ধরা হয়
      var f2 = await sb.from("follows").select("follower_id").eq("following_id", me);
      var followersOfMe = new Set((f2.data || []).map(function (x) { return x.follower_id; }));
      state.following.forEach(function (id) {
        if (followersOfMe.has(id)) state.friends.add(id);
      });
      paintBadge($("reqBadge"), Object.keys(state.friendReqIn).length);
    } catch (e) { /* বন্ধু তালিকা ঐচ্ছিকভাবে ব্যর্থ হতে পারে */ }
  }
  function isFriend(id) { return state.friends.has(id); }
  function friendState(otherId) {
    if (state.blockedByMe.has(otherId)) return "blocked";
    if (state.friends.has(otherId)) return "friends";
    if (state.friendReqIn[otherId]) return "incoming";
    if (state.friendReqOut[otherId]) return "outgoing";
    return "stranger";
  }

  async function sendFriendRequest(targetId) {
    try {
      var ins = await sb.from("friend_requests")
        .insert({ sender_id: state.me.id, receiver_id: targetId });
      if (ins.error) throw ins.error;
      await notify(targetId, "friend_request", null);
      toast("Friend request sent", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    afterFriendChange();
  }
  async function acceptFriendRequest(req) {
    if (!req) return;
    try {
      var up = await sb.from("friend_requests")
        .update({ status: "accepted" }).eq("id", req.id);
      if (up.error) throw up.error;
      // দুই দিকেই ফলো (বন্ধুত্ব মানেই পারস্পরিক ফলো)
      var rows = [
        { follower_id: req.sender_id, following_id: req.receiver_id },
        { follower_id: req.receiver_id, following_id: req.sender_id },
      ];
      var fu = await sb.from("follows").upsert(rows, { ignoreDuplicates: true });
      if (fu.error) throw fu.error;
      await notify(req.sender_id, "friend_accept", null);
      toast("You are now friends", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    afterFriendChange();
  }
  async function declineFriendRequest(req) {
    if (!req) return;
    try {
      // সারি মুছে ফেলি — পরে আবার অনুরোধ পাঠানো যাবে
      var d = await sb.from("friend_requests").delete().eq("id", req.id);
      if (d.error) throw d.error;
      toast("Request deleted");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    afterFriendChange();
  }
  async function cancelFriendRequest(targetId) {
    var req = state.friendReqOut[targetId];
    if (!req) return;
    try {
      var d = await sb.from("friend_requests").delete().eq("id", req.id);
      if (d.error) throw d.error;
      toast("Request cancelled");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    afterFriendChange();
  }
  async function unfriend(targetId) {
    if (!confirm("Remove this friend? You will also unfollow each other.")) return;
    try {
      var me = state.me.id;
      await sb.from("follows").delete().eq("follower_id", me).eq("following_id", targetId);
      await sb.from("follows").delete().eq("follower_id", targetId).eq("following_id", me);
      await sb.from("friend_requests").delete()
        .or("and(sender_id.eq." + me + ",receiver_id.eq." + targetId + ")" +
            ",and(sender_id.eq." + targetId + ",receiver_id.eq." + me + ")");
      toast("Friend removed");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    afterFriendChange();
  }
  // বন্ধু-সংক্রান্ত যেকোনো বদলের পর স্টেট ও বর্তমান পেজ রিফ্রেশ
  function afterFriendChange() {
    refreshFollowing().then(function () {
      return refreshFriends();
    }).then(function () {
      refreshBadges();
      if (state.page === "people") loadPeople($("peopleSearch").value.trim());
      else if (state.page === "notifications") loadNotifications();
      else if (state.page === "profile" && state.profileId) loadProfile(state.profileId);
    });
  }

  // বন্ধু-অ্যাকশনের ডেলিগেটেড হ্যান্ডলার (মানুষ পেজ, নোটিফিকেশন, প্রোফাইল)
  document.addEventListener("click", function (ev) {
    var add = ev.target.closest("[data-friend-add]");
    if (add) { sendFriendRequest(add.getAttribute("data-friend-add")); return; }
    var acc = ev.target.closest("[data-req-accept]");
    if (acc) { acceptFriendRequest(state.friendReqById[acc.getAttribute("data-req-accept")]); return; }
    var dec = ev.target.closest("[data-req-decline]");
    if (dec) { declineFriendRequest(state.friendReqById[dec.getAttribute("data-req-decline")]); return; }
    var nacc = ev.target.closest("[data-notif-accept]");
    if (nacc) {
      var req = state.friendReqIn[nacc.getAttribute("data-notif-accept")];
      if (req) acceptFriendRequest(req);
      else { toast("This request is no longer available"); loadNotifications(); }
      return;
    }
    var ndec = ev.target.closest("[data-notif-decline]");
    if (ndec) {
      var req2 = state.friendReqIn[ndec.getAttribute("data-notif-decline")];
      if (req2) declineFriendRequest(req2);
      else { toast("This request is no longer available"); loadNotifications(); }
      return;
    }
    var unf = ev.target.closest("[data-unfriend]");
    if (unf) { unfriend(unf.getAttribute("data-unfriend")); return; }
    var unb = ev.target.closest("[data-unblock]");
    if (unb) { unblockUser(unb.getAttribute("data-unblock")); return; }
  });

  // ---------------- ব্লক ----------------
  async function loadBlockSets() {
    if (!state.me) return;
    try {
      var a = await sb.from("blocks").select("blocked_id").eq("blocker_id", state.me.id);
      state.blockedByMe = new Set((a.data || []).map(function (x) { return x.blocked_id; }));
      var b = await sb.from("blocks").select("blocker_id").eq("blocked_id", state.me.id);
      state.blockedMe = new Set((b.data || []).map(function (x) { return x.blocker_id; }));
    } catch (e) { /* ব্লক তালিকা লোড ব্যর্থ হলে নীরব */ }
  }
  function isBlockedEither(id) {
    return state.blockedByMe.has(id) || state.blockedMe.has(id);
  }
  async function blockUser(targetId) {
    if (!confirm("Block this person? You will no longer see their posts or profile, and they won't see yours.")) return;
    try {
      var ins = await sb.from("blocks")
        .insert({ blocker_id: state.me.id, blocked_id: targetId });
      if (ins.error) throw ins.error;
      // ব্লক মানেই বন্ধুত্ব/ফলো/অনুরোধ সব শেষ
      var me = state.me.id;
      await sb.from("follows").delete().eq("follower_id", me).eq("following_id", targetId);
      await sb.from("follows").delete().eq("follower_id", targetId).eq("following_id", me);
      await sb.from("friend_requests").delete()
        .or("and(sender_id.eq." + me + ",receiver_id.eq." + targetId + ")" +
            ",and(sender_id.eq." + targetId + ",receiver_id.eq." + me + ")");
      await loadBlockSets();
      await refreshFollowing();
      await refreshFriends();
      toast("Blocked");
      navTo("feed");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function unblockUser(targetId) {
    try {
      var d = await sb.from("blocks").delete()
        .eq("blocker_id", state.me.id).eq("blocked_id", targetId);
      if (d.error) throw d.error;
      await loadBlockSets();
      toast("Unblocked", "success");
      if (state.page === "blocks") loadBlocksPage();
      else if (state.page === "profile" && state.profileId) loadProfile(state.profileId);
      loadContacts();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function loadBlocksPage() {
    var list = $("blocksList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var ids = Array.from(state.blockedByMe);
      var profiles = {};
      if (ids.length) {
        var pr = await sb.from("profiles").select("*").in("id", ids);
        (pr.data || []).forEach(function (p) { profiles[p.id] = p; });
      }
      list.innerHTML = "";
      ids.forEach(function (id) {
        var p = profiles[id] || { id: id, name: "User", username: "" };
        var row = el("div", "person-row");
        var av = el("span"); av.innerHTML = avatarHTML(p);
        row.appendChild(av);
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">@' + esc(p.username) + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions");
        var ub = el("button", "btn btn-light", "Unblock");
        ub.setAttribute("data-unblock", id);
        acts.appendChild(ub);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("blocksEmpty").classList.toggle("hidden", ids.length > 0);
      $("setBlockCount").textContent = bn(ids.length);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }

  // ---------------- ছবি আপলোড ----------------
  async function uploadImage(file, kind) {
    if (!file) return null;
    if (!/^image\//.test(file.type)) throw new Error("Only image files are allowed");
    if (file.size > 5 * 1024 * 1024) throw new Error("Image is larger than 5 MB");
    var ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    var path = state.me.id + "/" + kind + "-" + Date.now() + "." + ext;
    var up = await sb.storage.from("media").upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) throw up.error;
    return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
  }

  // ---------------- ফিড ও পোস্ট ----------------
  var POST_SELECT =
    "id, user_id, content, image_url, created_at, " +
    "profiles!posts_user_id_fkey ( id, name, username, avatar_url, verified ), " +
    "likes ( user_id ), comments ( id )";

  function normalizePost(p) {
    return {
      id: p.id, user_id: p.user_id, content: p.content, image_url: p.image_url,
      created_at: p.created_at, author: p.profiles,
      likeCount: (p.likes || []).length,
      likedByMe: (p.likes || []).some(function (l) { return l.user_id === state.me.id; }),
      commentCount: (p.comments || []).length,
    };
  }

  async function fetchPosts(userIds, limit) {
    var q = sb.from("posts").select(POST_SELECT)
      .order("created_at", { ascending: false }).limit(limit || 50);
    if (userIds) q = q.in("user_id", userIds);
    var r = await q;
    if (r.error) throw r.error;
    return (r.data || []).map(normalizePost);
  }

  async function loadFeed() {
    $("feedLoading").classList.remove("hidden");
    $("feedEmpty").classList.add("hidden");
    try {
      var ids = [state.me.id].concat(Array.from(state.following));
      var posts = (await fetchPosts(ids, 50)).filter(function (p) { return !isBlockedEither(p.user_id); });
      var wrap = $("feedList");
      wrap.innerHTML = "";
      if (posts.length === 0) {
        // নতুন ব্যবহারকারীর ফিড খালি থাকলে সবার সাম্প্রতিক পোস্ট দেখাই
        posts = (await fetchPosts(null, 20)).filter(function (p) { return !isBlockedEither(p.user_id); });
        if (posts.length > 0) {
          var note = el("div", "card");
          note.innerHTML = icon("globe", 18) + " <b>Recent posts from everyone</b> — follow people to see their posts first in your feed.";
          wrap.appendChild(note);
        }
      }
      posts.forEach(function (p) { wrap.appendChild(postCard(p)); });
      $("feedEmpty").classList.toggle("hidden", posts.length > 0);
    } catch (e) {
      toast("Couldn't load feed: " + errMsg(e), "error");
    } finally {
      $("feedLoading").classList.add("hidden");
    }
  }

  async function loadSinglePost(postId) {
    var wrap = $("singlePostWrap");
    wrap.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("posts").select(POST_SELECT).eq("id", postId).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) {
        wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">' + icon("search", 48) + '</div><h3>Post not found</h3><p>It may have been deleted.</p></div>';
        return;
      }
      wrap.innerHTML = "";
      var card = postCard(normalizePost(r.data));
      wrap.appendChild(card);
      toggleComments(card, true);
    } catch (e) {
      wrap.innerHTML = '<div class="empty-state"><h3>Could not load</h3><p>' + esc(errMsg(e)) + "</p></div>";
    }
  }

  function postCard(p) {
    var card = el("div", "card post-card");
    card.setAttribute("data-post-id", p.id);
    var mine = p.user_id === state.me.id;
    var author = p.author || { name: "User", username: "", avatar_url: null };

    var head = el("div", "post-head");
    var authorBtn = el("button", "post-author");
    authorBtn.innerHTML = avatarHTML(author) +
      '<span><span class="post-author-name">' + nameHtml(author) + "</span><br>" +
      '<span class="post-sub">' + esc(timeAgo(p.created_at)) + " · " + icon("globe", 12) + "</span></span>";
    authorBtn.addEventListener("click", function () { navTo("profile", p.user_id); });
    head.appendChild(authorBtn);

    var menu = el("div", "post-menu");
    var menuBtn = el("button", "post-menu-btn");
    menuBtn.innerHTML = icon("dots", 20);
    var menuList = el("div", "post-menu-list hidden");
    var shareItem = el("button");
    shareItem.innerHTML = icon("link", 18) + " Copy link";
    shareItem.addEventListener("click", function () { sharePost(p.id); menuList.classList.add("hidden"); });
    menuList.appendChild(shareItem);
    if (mine) {
      var delItem = el("button", "danger");
      delItem.innerHTML = icon("trash", 18) + " Delete post";
      delItem.addEventListener("click", function () { deletePost(p.id, card); });
      menuList.appendChild(delItem);
    }
    menuBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      document.querySelectorAll(".post-menu-list").forEach(function (m) { if (m !== menuList) m.classList.add("hidden"); });
      menuList.classList.toggle("hidden");
    });
    document.addEventListener("click", function () { menuList.classList.add("hidden"); });
    menu.appendChild(menuBtn); menu.appendChild(menuList);
    head.appendChild(menu);
    card.appendChild(head);

    if (p.content) {
      var body = el("div", "post-content", p.content);
      card.appendChild(body);
    }
    if (p.image_url) {
      var img = el("img", "post-image");
      img.src = p.image_url; img.alt = "Post photo"; img.loading = "lazy";
      card.appendChild(img);
    }

    var stats = el("div", "post-stats");
    stats.setAttribute("data-stats", "");
    var likeStat = el("span", "like-stat");
    likeStat.setAttribute("data-like-count", "");
    paintLikeStat(p, likeStat);
    var cmtStat = el("span", null, p.commentCount + (p.commentCount === 1 ? " comment" : " comments"));
    cmtStat.setAttribute("data-comment-count", "");
    cmtStat.classList.toggle("hidden", p.commentCount === 0);
    stats.appendChild(likeStat); stats.appendChild(cmtStat);
    stats.classList.toggle("hidden", p.likeCount === 0 && p.commentCount === 0);
    card.appendChild(stats);

    var actions = el("div", "post-actions");
    var likeBtn = el("button", "post-action" + (p.likedByMe ? " liked" : ""));
    likeBtn.innerHTML = icon("like", 20) + "<span>Like</span>";
    likeBtn.setAttribute("data-like-btn", "");
    likeBtn.addEventListener("click", function () { toggleLike(p, likeBtn, likeStat); });
    var cmtBtn = el("button", "post-action");
    cmtBtn.innerHTML = icon("comment", 20) + "<span>Comment</span>";
    cmtBtn.addEventListener("click", function () { toggleComments(card); });
    var shareBtn = el("button", "post-action");
    shareBtn.innerHTML = icon("share", 20) + "<span>Share</span>";
    shareBtn.addEventListener("click", function () { sharePost(p.id); });
    var savedNow = state.savedPosts.has(p.id);
    var saveBtn = el("button", "post-action" + (savedNow ? " saved" : ""));
    saveBtn.innerHTML = saveLabel(savedNow);
    saveBtn.setAttribute("data-save-btn", p.id);
    saveBtn.addEventListener("click", function () { toggleSave(p, saveBtn); });
    actions.appendChild(likeBtn); actions.appendChild(cmtBtn); actions.appendChild(shareBtn); actions.appendChild(saveBtn);
    card.appendChild(actions);

    var area = el("div", "comments-area hidden");
    area.setAttribute("data-comments-area", "");
    card.appendChild(area);
    return card;
  }

  function sharePost(postId) {
    var link = location.origin + location.pathname + "#post/" + postId;
    function done() { toast("Post link copied", "success"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done, function () { fallbackCopy(link); done(); });
    } else { fallbackCopy(link); done(); }
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) { /* উপেক্ষা */ }
    ta.remove();
  }

  async function toggleLike(p, btn, likeStat) {
    btn.disabled = true;
    try {
      if (p.likedByMe) {
        var d = await sb.from("likes").delete().eq("post_id", p.id).eq("user_id", state.me.id);
        if (d.error) throw d.error;
        p.likedByMe = false; p.likeCount--;
      } else {
        var i = await sb.from("likes").insert({ post_id: p.id, user_id: state.me.id });
        if (i.error) throw i.error;
        p.likedByMe = true; p.likeCount++;
        await notify(p.user_id, "like", p.id);
      }
      btn.classList.toggle("liked", p.likedByMe);
      paintLikeStat(p, likeStat);
      refreshStatsVisibility(btn.closest(".post-card"));
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false;
    }
  }

  async function deletePost(postId, card) {
    if (!confirm("Delete this post? This can't be undone.")) return;
    try {
      var d = await sb.from("posts").delete().eq("id", postId).eq("user_id", state.me.id);
      if (d.error) throw d.error;
      card.remove();
      toast("Post deleted");
      if (state.page === "profile") loadProfile(state.profileId);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  // ---------------- সংরক্ষিত পোস্ট ----------------
  function saveLabel(on) {
    return icon(on ? "bookmarkFill" : "bookmark", 20) + "<span>" + (on ? "Saved" : "Save") + "</span>";
  }
  async function refreshSaved() {
    if (!state.me) return;
    try {
      var r = await sb.from("saves").select("post_id").eq("user_id", state.me.id);
      state.savedPosts = new Set((r.data || []).map(function (x) { return x.post_id; }));
    } catch (e) { /* ঐচ্ছিক */ }
  }
  async function toggleSave(p, btn) {
    var was = state.savedPosts.has(p.id);
    btn.disabled = true;
    try {
      if (was) {
        var d = await sb.from("saves").delete().eq("user_id", state.me.id).eq("post_id", p.id);
        if (d.error) throw d.error;
        state.savedPosts.delete(p.id);
        toast("Removed from Saved");
      } else {
        var i = await sb.from("saves").insert({ user_id: state.me.id, post_id: p.id });
        if (i.error) throw i.error;
        state.savedPosts.add(p.id);
        toast("Post saved", "success");
      }
      // একই পোস্টের সব সংরক্ষণ বাটন হালনাগাদ
      document.querySelectorAll('[data-save-btn="' + p.id + '"]').forEach(function (x) {
        var on = state.savedPosts.has(p.id);
        x.innerHTML = saveLabel(on);
        x.classList.toggle("saved", on);
      });
      if (state.page === "saved" && was) loadSaved();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false;
    }
  }
  async function loadSaved() {
    var wrap = $("savedList");
    wrap.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("saves").select("post_id, created_at")
        .eq("user_id", state.me.id).order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var order = (r.data || []).map(function (x) { return x.post_id; });
      state.savedPosts = new Set(order);
      var posts = [];
      if (order.length) {
        var pr = await sb.from("posts").select(POST_SELECT).in("id", order);
        if (pr.error) throw pr.error;
        var byId = {};
        (pr.data || []).forEach(function (x) { byId[x.id] = normalizePost(x); });
        posts = order.map(function (id) { return byId[id]; })
          .filter(function (p) { return p && !isBlockedEither(p.user_id); });
      }
      wrap.innerHTML = "";
      posts.forEach(function (p) { wrap.appendChild(postCard(p)); });
      $("savedEmpty").classList.toggle("hidden", posts.length > 0);
    } catch (e) {
      wrap.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }

  // ---------------- স্মৃতি ----------------
  async function loadMemories() {
    var tWrap = $("memoryTodayList"), aWrap = $("memoryAllList");
    tWrap.innerHTML = '<div class="loading-row">Loading…</div>';
    aWrap.innerHTML = "";
    try {
      var mine = (await fetchPosts([state.me.id], 300));
      var now = new Date();
      var startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      var todayPosts = mine.filter(function (p) {
        var d = new Date(p.created_at);
        return d.getMonth() === now.getMonth() && d.getDate() === now.getDate() &&
          d.getFullYear() < now.getFullYear();
      });
      var oldPosts = mine.filter(function (p) {
        return new Date(p.created_at).getTime() < startToday;
      });
      tWrap.innerHTML = "";
      todayPosts.forEach(function (p) { tWrap.appendChild(postCard(p)); });
      $("memoryTodayEmpty").classList.toggle("hidden", todayPosts.length > 0);
      aWrap.innerHTML = "";
      oldPosts.forEach(function (p) { aWrap.appendChild(postCard(p)); });
      $("memoryAllEmpty").classList.toggle("hidden", oldPosts.length > 0);
    } catch (e) {
      tWrap.innerHTML = "";
      toast("Couldn't load memories: " + errMsg(e), "error");
    }
  }

  // ---------------- মন্তব্য ----------------
  function toggleComments(card, forceOpen) {
    var area = card.querySelector("[data-comments-area]");
    if (!area.classList.contains("hidden") && !forceOpen) {
      area.classList.add("hidden");
      return;
    }
    area.classList.remove("hidden");
    var postId = card.getAttribute("data-post-id");
    loadComments(postId, area, card);
  }

  async function loadComments(postId, area, card) {
    area.innerHTML = '<div class="loading-row">Loading comments…</div>';
    try {
      var r = await sb.from("comments")
        .select("id, content, created_at, user_id, profiles!comments_user_id_fkey ( id, name, username, avatar_url, verified )")
        .eq("post_id", postId).order("created_at", { ascending: true });
      if (r.error) throw r.error;
      area.innerHTML = "";
      (r.data || []).forEach(function (c) { area.appendChild(commentRow(c, postId, area, card)); });
      area.appendChild(commentForm(postId, area, card));
      var cnt = card.querySelector("[data-comment-count]");
      if (cnt) {
        var nC = (r.data || []).length;
        cnt.textContent = nC + (nC === 1 ? " comment" : " comments");
        cnt.classList.toggle("hidden", nC === 0);
        refreshStatsVisibility(card);
      }
    } catch (e) {
      area.innerHTML = '<div class="loading-row">Could not load comments</div>';
    }
  }

  function commentRow(c, postId, area, card) {
    var row = el("div", "comment-row");
    var author = c.profiles || { name: "User" };
    var av = el("span");
    av.innerHTML = avatarHTML(author);
    av.style.cursor = "pointer";
    av.addEventListener("click", function () { navTo("profile", c.user_id); });
    row.appendChild(av);
    var bubble = el("div", "comment-bubble");
    var html = '<div class="c-name">' + nameHtml(author) + '</div><div class="c-text">' + esc(c.content) + "</div>" +
      '<div class="comment-meta">' + esc(timeAgo(c.created_at));
    if (c.user_id === state.me.id) html += ' · <button class="comment-del" type="button">Delete</button>';
    html += "</div>";
    bubble.innerHTML = html;
    var del = bubble.querySelector(".comment-del");
    if (del) del.addEventListener("click", async function () {
      var d = await sb.from("comments").delete().eq("id", c.id).eq("user_id", state.me.id);
      if (d.error) { toast(errMsg(d.error), "error"); return; }
      loadComments(postId, area, card);
    });
    row.appendChild(bubble);
    return row;
  }

  function commentForm(postId, area, card) {
    var form = el("form", "comment-form");
    var av = el("span"); av.innerHTML = avatarHTML(state.me);
    var input = el("input");
    input.type = "text"; input.placeholder = "Write a comment…"; input.maxLength = 500;
    var btn = el("button", "btn btn-primary", "Send");
    btn.type = "submit";
    form.appendChild(av); form.appendChild(input); form.appendChild(btn);
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      var text = input.value.trim();
      if (!text) return;
      btn.disabled = true;
      try {
        var ins = await sb.from("comments").insert({ post_id: postId, user_id: state.me.id, content: text });
        if (ins.error) throw ins.error;
        var postOwner = await sb.from("posts").select("user_id").eq("id", postId).maybeSingle();
        if (postOwner.data) await notify(postOwner.data.user_id, "comment", postId);
        loadComments(postId, area, card);
      } catch (e) {
        toast(errMsg(e), "error");
      } finally {
        btn.disabled = false;
      }
    });
    return form;
  }

  // ---------------- কম্পোজার ----------------
  $("composerFile").addEventListener("change", function () {
    var f = this.files && this.files[0];
    state.composerImageFile = f || null;
    if (f) {
      $("composerPreviewImg").src = URL.createObjectURL(f);
      $("composerPreview").classList.remove("hidden");
    } else {
      $("composerPreview").classList.add("hidden");
    }
  });
  $("composerRemoveImg").addEventListener("click", function () {
    state.composerImageFile = null;
    $("composerFile").value = "";
    $("composerPreview").classList.add("hidden");
  });

  $("postBtn").addEventListener("click", async function () {
    var text = $("composerText").value.trim();
    var file = state.composerImageFile;
    if (!text && !file) { toast("Write something or add a photo", "error"); return; }
    var btn = this;
    btn.disabled = true; btn.textContent = "Posting…";
    try {
      var imageUrl = null;
      if (file) imageUrl = await uploadImage(file, "post");
      var ins = await sb.from("posts").insert({ user_id: state.me.id, content: text, image_url: imageUrl });
      if (ins.error) throw ins.error;
      $("composerText").value = "";
      state.composerImageFile = null;
      $("composerFile").value = "";
      $("composerPreview").classList.add("hidden");
      toast("Posted", "success");
      loadFeed();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "Post";
    }
  });

  // ---------------- প্রোফাইল ----------------
  async function loadProfile(userId) {
    state.profileId = userId;
    try {
      var r = await sb.from("profiles").select("*").eq("id", userId).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) { toast("Profile not found", "error"); navTo("feed"); return; }
      var p = r.data;
      var cover = $("profCover"), coverFb = $("profCoverFallback");
      if (p.cover_url) { cover.src = p.cover_url; cover.classList.remove("hidden"); coverFb.classList.add("hidden"); }
      else { cover.classList.add("hidden"); coverFb.classList.remove("hidden"); }
      setAvatar("profAvatar", "profAvatarFallback", p);
      $("profName").innerHTML = nameHtml(p);
      $("profUsername").textContent = "@" + p.username;
      $("profBio").textContent = p.bio || "";
      // নোট বাবল
      var note = $("profNote");
      if (p.status_note) { note.textContent = p.status_note; note.classList.remove("hidden"); }
      else note.classList.add("hidden");
      renderIntro(p);
      var mine = p.id === state.me.id;
      $("editProfileBtn").classList.toggle("hidden", !mine);
      renderProfileActions(p);
      $("profPostsTitle").textContent = mine ? "Posts" : p.name + "'s posts";
      state.profileTab = "posts";
      renderProfileTab();
      await loadProfileCounts(userId);
      loadProfileFriends(userId);
      var posts = await fetchPosts([userId], 50);
      var wrap = $("profilePosts");
      wrap.innerHTML = "";
      posts.forEach(function (post) { wrap.appendChild(postCard(post)); });
      $("profilePostsEmpty").classList.toggle("hidden", posts.length > 0);
      renderProfilePhotos(posts);
    } catch (e) {
      toast("Couldn't load profile: " + errMsg(e), "error");
    }
  }

  // প্রোফাইল সাব-ট্যাব (Posts / Photos / Friends)
  function renderProfileTab() {
    var tab = state.profileTab || "posts";
    document.querySelectorAll("#profTabs .ptab").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-ptab-view") === tab);
    });
    $("profViewPosts").classList.toggle("hidden", tab !== "posts");
    $("profViewPhotos").classList.toggle("hidden", tab !== "photos");
    $("profViewFriends").classList.toggle("hidden", tab !== "friends");
  }
  document.querySelectorAll("#profTabs .ptab").forEach(function (b) {
    b.addEventListener("click", function () {
      state.profileTab = b.getAttribute("data-ptab-view");
      renderProfileTab();
    });
  });
  $("stripSeeAll").addEventListener("click", function () {
    state.profileTab = "friends";
    renderProfileTab();
  });

  // Photos ভিউ — ওই প্রোফাইলের ছবিওয়ালা পোস্টের গ্রিড
  function renderProfilePhotos(posts) {
    var grid = $("profilePhotos");
    grid.innerHTML = "";
    var photos = (posts || []).filter(function (p) { return p.image_url; });
    photos.forEach(function (p) {
      var item = el("button", "gallery-item");
      var img = el("img");
      img.src = p.image_url; img.alt = "Photo"; img.loading = "lazy";
      item.appendChild(img);
      item.addEventListener("click", function () { navTo("post", p.id); });
      grid.appendChild(item);
    });
    $("profilePhotosEmpty").classList.toggle("hidden", photos.length > 0);
  }

  // পরিচিতি কার্ড (At a glance) — শুধু ভরা ঘরগুলোই দেখায়, ধূসর SVG আইকনসহ
  function renderIntro(p) {
    var rows = [];
    function row(ico, html) {
      rows.push('<span class="intro-ico">' + icon(ico, 20) + "</span><span>" + html + "</span>");
    }
    if (p.city) row("pin", "Lives in <b>" + esc(p.city) + "</b>");
    if (p.work) row("briefcase", "Works at <b>" + esc(p.work) + "</b>");
    if (p.education) row("cap", "Studied at <b>" + esc(p.education) + "</b>");
    if (p.website) {
      var w = String(p.website).trim();
      var href = /^https?:\/\//i.test(w) ? w : "https://" + w;
      row("link", '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(w) + "</a>");
    }
    $("introCard").classList.toggle("hidden", rows.length === 0);
    $("introList").innerHTML = rows.map(function (x) {
      return '<div class="intro-row">' + x + "</div>";
    }).join("");
  }

  // প্রোফাইলের অ্যাকশন এলাকা — সম্পর্ক অনুযায়ী বাটন
  function renderProfileActions(p) {
    var b1 = $("friendBtn"), b2 = $("friendBtn2");
    var msgBtn = $("profileMsgBtn"), blockBtn = $("blockBtn");
    b1.classList.add("hidden"); b2.classList.add("hidden");
    msgBtn.classList.add("hidden"); blockBtn.classList.add("hidden");
    b1.onclick = null; b2.onclick = null; msgBtn.onclick = null; blockBtn.onclick = null;
    if (p.id === state.me.id) return;
    if (state.blockedMe.has(p.id)) return; // তিনি আমাকে ব্লক করেছেন — নীরবে কিছুই দেখাই না
    var st = friendState(p.id);
    if (st === "blocked") {
      b1.innerHTML = "Unblock";
      b1.className = "btn btn-light";
      b1.classList.remove("hidden");
      b1.onclick = function () { unblockUser(p.id); };
      return;
    }
    blockBtn.classList.remove("hidden");
    blockBtn.onclick = function () { blockUser(p.id); };
    msgBtn.classList.remove("hidden");
    msgBtn.onclick = function () { openChatWith(p); };
    if (st === "stranger") {
      b1.innerHTML = icon("plus", 18) + " Add Friend";
      b1.className = "btn btn-primary";
      b1.classList.remove("hidden");
      b1.onclick = function () { sendFriendRequest(p.id); };
    } else if (st === "outgoing") {
      b1.innerHTML = icon("clock", 18) + " Request sent · Cancel";
      b1.className = "btn btn-light";
      b1.classList.remove("hidden");
      b1.onclick = function () { cancelFriendRequest(p.id); };
    } else if (st === "incoming") {
      b1.innerHTML = icon("check", 18) + " Accept";
      b1.className = "btn btn-primary";
      b1.classList.remove("hidden");
      b1.onclick = function () {
        acceptFriendRequest(state.friendReqIn[p.id]);
      };
      b2.textContent = "Delete";
      b2.className = "btn btn-light";
      b2.classList.remove("hidden");
      b2.onclick = function () {
        declineFriendRequest(state.friendReqIn[p.id]);
      };
    } else if (st === "friends") {
      b1.innerHTML = icon("check", 18) + " Friends";
      b1.className = "btn btn-light";
      b1.classList.remove("hidden");
      b1.onclick = function () { unfriend(p.id); };
    }
  }

  async function loadProfileCounts(userId) {
    try {
      var posts = await sb.from("posts").select("id", { count: "exact", head: true }).eq("user_id", userId);
      var followers = await sb.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", userId);
      var following = await sb.from("follows").select("following_id", { count: "exact", head: true }).eq("follower_id", userId);
      $("profPostCount").textContent = bn(posts.count || 0);
      $("profFollowerCount").textContent = bn(followers.count || 0);
      $("profFollowingCount").textContent = bn(following.count || 0);
    } catch (e) { /* গণনা ব্যর্থ হলে নীরব */ }
  }
  // কোনো প্রোফাইলের বন্ধুদের id — accepted অনুরোধ + পারস্পরিক ফলো
  // (অন্যের প্রোফাইলে RLS-এর কারণে দর্শকের কাছে দৃশ্যমান অংশটুকুই পাওয়া যায়)
  async function fetchProfileFriendIds(userId) {
    var ids = new Set();
    var fr = await sb.from("friend_requests").select("sender_id, receiver_id")
      .eq("status", "accepted")
      .or("sender_id.eq." + userId + ",receiver_id.eq." + userId);
    (fr.data || []).forEach(function (x) {
      ids.add(x.sender_id === userId ? x.receiver_id : x.sender_id);
    });
    var f1 = await sb.from("follows").select("following_id").eq("follower_id", userId);
    var f2 = await sb.from("follows").select("follower_id").eq("following_id", userId);
    var followers = new Set((f2.data || []).map(function (x) { return x.follower_id; }));
    (f1.data || []).forEach(function (x) {
      if (followers.has(x.following_id)) ids.add(x.following_id);
    });
    return Array.from(ids);
  }

  // বন্ধু সংখ্যা + Friends স্ট্রিপ + Friends সাব-ট্যাবের তালিকা
  async function loadProfileFriends(userId) {
    try {
      var ids = await fetchProfileFriendIds(userId);
      $("profFriendCount").textContent = bn(ids.length);
      var visible = ids.filter(function (id) { return !isBlockedEither(id); });
      var profiles = await fetchProfilesByIds(visible);
      var ordered = visible.map(function (id) { return profiles[id]; })
        .filter(function (p) { return !!p; });
      // স্ট্রিপ: সর্বোচ্চ ৬ জন (৩ কলাম × ২ সারি)
      var strip = $("stripGrid");
      strip.innerHTML = "";
      ordered.slice(0, 6).forEach(function (p) {
        var item = el("button", "strip-item");
        item.innerHTML = avatarHTML(p) + '<span class="strip-name">' + esc(p.name) + "</span>";
        item.addEventListener("click", function () { navTo("profile", p.id); });
        strip.appendChild(item);
      });
      $("stripCount").textContent = ids.length + (ids.length === 1 ? " friend" : " friends");
      $("friendsStrip").classList.toggle("hidden", ordered.length === 0);
      // Friends সাব-ট্যাব: পূর্ণ তালিকা
      var list = $("profileFriends");
      list.innerHTML = "";
      ordered.forEach(function (p) { list.appendChild(profileFriendRow(p)); });
      $("profileFriendsEmpty").classList.toggle("hidden", ordered.length > 0);
    } catch (e) { /* নীরব */ }
  }
  function profileFriendRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">@' + esc(p.username) + "</div>" +
      (p.bio ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "");
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    return row;
  }

  // প্রোফাইল এডিট মোডাল
  function openEditModal() {
    $("editName").value = state.me.name || "";
    $("editBio").value = state.me.bio || "";
    $("editCity").value = state.me.city || "";
    $("editWork").value = state.me.work || "";
    $("editEducation").value = state.me.education || "";
    $("editWebsite").value = state.me.website || "";
    $("editNote").value = state.me.status_note || "";
    $("editAvatarFile").value = "";
    $("editCoverFile").value = "";
    $("editModal").classList.remove("hidden");
  }
  function closeEditModal() { $("editModal").classList.add("hidden"); }
  $("editProfileBtn").addEventListener("click", openEditModal);
  $("editCloseBtn").addEventListener("click", closeEditModal);
  $("editCancelBtn").addEventListener("click", closeEditModal);
  $("editModal").addEventListener("click", function (ev) { if (ev.target === this) closeEditModal(); });

  $("editProfileForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var btn = $("editSaveBtn");
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      var patch = {
        name: $("editName").value.trim(),
        bio: $("editBio").value.trim(),
        city: $("editCity").value.trim() || null,
        work: $("editWork").value.trim() || null,
        education: $("editEducation").value.trim() || null,
        website: $("editWebsite").value.trim() || null,
        status_note: $("editNote").value.trim() || null,
      };
      var avFile = $("editAvatarFile").files[0];
      var cvFile = $("editCoverFile").files[0];
      if (avFile) patch.avatar_url = await uploadImage(avFile, "avatar");
      if (cvFile) patch.cover_url = await uploadImage(cvFile, "cover");
      var up = await sb.from("profiles").update(patch).eq("id", state.me.id).select().single();
      if (up.error) throw up.error;
      state.me = up.data;
      paintMe();
      closeEditModal();
      toast("Profile updated", "success");
      loadProfile(state.me.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "Save";
    }
  });

  // ---------------- মানুষ (ট্যাব: সবাই / অনুরোধ / বন্ধুরা / পরামর্শ) ----------------
  function paintPeopleTabs() {
    document.querySelectorAll("#peopleTabs .tab-btn").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-ptab") === state.peopleTab);
    });
    var chip = $("peopleOnlineChip");
    var showChip = state.peopleTab === "requests" || state.peopleTab === "friends";
    chip.classList.toggle("hidden", !showChip);
  }
  document.querySelectorAll("#peopleTabs .tab-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      state.peopleTab = b.getAttribute("data-ptab");
      loadPeople($("peopleSearch").value.trim());
    });
  });
  async function countOnlineFriends() {
    var ids = Array.from(state.friends);
    if (!ids.length) return 0;
    try {
      var r = await sb.from("profiles").select("id, last_seen, show_active").in("id", ids);
      return (r.data || []).filter(isOnline).length;
    } catch (e) { return 0; }
  }
  async function paintOnlineChip() {
    if (state.peopleTab !== "requests" && state.peopleTab !== "friends") return;
    var n = await countOnlineFriends();
    $("peopleOnlineChip").innerHTML = '<span class="dot"></span> ' + bn(n) + " friends online";
  }

  async function loadPeople(query) {
    paintPeopleTabs();
    if (state.peopleTab === "requests") return loadFriendRequestsTab();
    if (state.peopleTab === "friends") return loadFriendsTab();
    if (state.peopleTab === "suggest") return loadSuggestionsTab();
    return loadDirectory(query);
  }

  async function loadDirectory(query) {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var q = sb.from("profiles").select("*").neq("id", state.me.id)
        .order("created_at", { ascending: false }).limit(60);
      if (query) q = q.or("name.ilike.%" + query + "%,username.ilike.%" + query + "%");
      var r = await q;
      if (r.error) throw r.error;
      var rows = (r.data || []).filter(function (p) { return !isBlockedEither(p.id); });
      list.innerHTML = "";
      rows.forEach(function (p) { list.appendChild(personRow(p)); });
      $("peopleEmpty").classList.toggle("hidden", rows.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }

  async function fetchProfilesByIds(ids) {
    var map = {};
    if (!ids.length) return map;
    var r = await sb.from("profiles").select("*").in("id", ids);
    (r.data || []).forEach(function (p) { map[p.id] = p; });
    return map;
  }

  async function loadFriendRequestsTab() {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    paintOnlineChip();
    try {
      var reqs = Object.keys(state.friendReqIn).map(function (k) { return state.friendReqIn[k]; });
      reqs.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
      var profiles = await fetchProfilesByIds(reqs.map(function (x) { return x.sender_id; }));
      list.innerHTML = "";
      reqs.forEach(function (req) {
        var p = profiles[req.sender_id];
        if (!p || isBlockedEither(p.id)) return;
        list.appendChild(requestRow(p, req));
      });
      var empty = reqs.length === 0;
      $("peopleEmpty").classList.toggle("hidden", !empty);
      if (empty) {
        $("peopleEmpty").querySelector("h3").textContent = "No requests";
        $("peopleEmpty").querySelector("p").textContent = "Friend requests you receive will appear here.";
      }
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }
  function requestRow(p, req) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">@' + esc(p.username) + "</div>" +
      '<div class="p-bio">' + esc(timeAgo(req.created_at)) + "</div>";
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions");
    var conf = el("button", "btn btn-primary", "Confirm");
    conf.setAttribute("data-req-accept", req.id);
    var del = el("button", "btn btn-light", "Delete");
    del.setAttribute("data-req-decline", req.id);
    acts.appendChild(conf); acts.appendChild(del);
    row.appendChild(acts);
    return row;
  }

  async function loadFriendsTab() {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    paintOnlineChip();
    try {
      var ids = Array.from(state.friends).filter(function (id) { return !isBlockedEither(id); });
      var profiles = await fetchProfilesByIds(ids);
      list.innerHTML = "";
      ids.forEach(function (id) {
        var p = profiles[id];
        if (p) list.appendChild(friendRow(p));
      });
      var empty = ids.length === 0;
      $("peopleEmpty").classList.toggle("hidden", !empty);
      if (empty) {
        $("peopleEmpty").querySelector("h3").textContent = "No friends yet";
        $("peopleEmpty").querySelector("p").textContent = "Add friends from the Suggestions tab.";
      }
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }
  function friendRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">@' + esc(p.username) + "</div>";
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions");
    var msgBtn = el("button", "btn btn-light");
    msgBtn.innerHTML = icon("messenger", 18) + " Message";
    msgBtn.addEventListener("click", function () { openChatWith(p); });
    var unfBtn = el("button", "btn btn-light", "Unfriend");
    unfBtn.setAttribute("data-unfriend", p.id);
    acts.appendChild(msgBtn); acts.appendChild(unfBtn);
    row.appendChild(acts);
    return row;
  }

  async function loadSuggestionsTab() {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("profiles").select("*").neq("id", state.me.id)
        .order("created_at", { ascending: false }).limit(60);
      if (r.error) throw r.error;
      var rows = (r.data || []).filter(function (p) {
        return !isBlockedEither(p.id) && !state.friends.has(p.id) &&
          !state.friendReqIn[p.id] && !state.friendReqOut[p.id];
      });
      list.innerHTML = "";
      rows.forEach(function (p) { list.appendChild(suggestRow(p)); });
      var empty = rows.length === 0;
      $("peopleEmpty").classList.toggle("hidden", !empty);
      if (empty) {
        $("peopleEmpty").querySelector("h3").textContent = "No suggestions";
        $("peopleEmpty").querySelector("p").textContent = "New people will appear here.";
      }
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }
  function suggestRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">@' + esc(p.username) + "</div>" +
      (p.bio ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "");
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions");
    var addBtn = el("button", "btn btn-primary");
    addBtn.innerHTML = icon("plus", 18) + " Add Friend";
    addBtn.setAttribute("data-friend-add", p.id);
    acts.appendChild(addBtn);
    row.appendChild(acts);
    return row;
  }

  function personRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">@' + esc(p.username) + "</div>" +
      (p.bio ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "");
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions");
    acts.innerHTML = followBtnHTML(p);
    var msgBtn = el("button", "btn btn-light");
    msgBtn.innerHTML = icon("messenger", 18);
    msgBtn.title = "Send message";
    msgBtn.addEventListener("click", function () { openChatWith(p); });
    acts.appendChild(msgBtn);
    row.appendChild(acts);
    return row;
  }

  // ---------------- কন্টাক্ট কলাম ----------------
  async function loadContacts() {
    try {
      var r = await sb.from("profiles").select("*").neq("id", state.me.id)
        .order("created_at", { ascending: false }).limit(15);
      var rows = (r.data || []).filter(function (p) { return !isBlockedEither(p.id); });
      var wrap = $("contactsList");
      wrap.innerHTML = "";
      rows.forEach(function (p) {
        var b = el("button", "contact-row");
        b.innerHTML = avatarWithDot(p) + "<span>" + nameHtml(p) + "</span>";
        b.addEventListener("click", function () { navTo("profile", p.id); });
        wrap.appendChild(b);
      });
      $("contactsEmpty").classList.toggle("hidden", rows.length > 0);
    } catch (e) { /* ডান কলাম ঐচ্ছিক */ }
  }

  // ---------------- নোটিফিকেশন ----------------
  var NOTIF_TEXT = {
    like: "liked your post",
    comment: "commented on your post",
    follow: "started following you",
    friend_request: "sent you a friend request",
    friend_accept: "accepted your friend request",
  };
  async function loadNotifications() {
    var list = $("notifList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("notifications")
        .select("*, profiles!notifications_actor_id_fkey ( id, name, username, avatar_url, verified )")
        .eq("user_id", state.me.id).order("created_at", { ascending: false }).limit(60);
      if (r.error) throw r.error;
      list.innerHTML = "";
      (r.data || []).forEach(function (n) {
        var actor = n.profiles || { name: "Someone" };
        var row = el("div", "notif-row" + (n.is_read ? "" : " unread"));
        row.innerHTML = avatarHTML(actor) +
          '<span class="notif-text"><b>' + nameHtml(actor) + "</b> " + esc(NOTIF_TEXT[n.type] || "activity") +
          '<br><span class="notif-time">' + esc(timeAgo(n.created_at)) + "</span></span>";
        row.addEventListener("click", function (ev) {
          if (ev.target.closest(".req-actions")) return; // বাটনে ক্লিক হলে নেভিগেশন নয়
          if (n.post_id) navTo("post", n.post_id);
          else navTo("profile", n.actor_id);
        });
        // বন্ধুত্বের অনুরোধ হলে ইনলাইন গ্রহণ/মুছুন বাটন (অনুরোধ এখনো pending থাকলে)
        if (n.type === "friend_request" && state.friendReqIn[n.actor_id]) {
          var acts = el("div", "req-actions");
          var acc = el("button", "btn btn-primary", "Accept");
          acc.setAttribute("data-notif-accept", n.actor_id);
          var dec = el("button", "btn btn-light", "Delete");
          dec.setAttribute("data-notif-decline", n.actor_id);
          acts.appendChild(acc); acts.appendChild(dec);
          row.querySelector(".notif-text").appendChild(acts);
        }
        list.appendChild(row);
      });
      $("notifEmpty").classList.toggle("hidden", (r.data || []).length > 0);
      // পেজ খুললেই সব পড়া হিসেবে চিহ্নিত
      await sb.from("notifications").update({ is_read: true })
        .eq("user_id", state.me.id).eq("is_read", false);
      refreshBadges();
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load notifications: " + errMsg(e), "error");
    }
  }
  $("markAllReadBtn").addEventListener("click", async function () {
    await sb.from("notifications").update({ is_read: true })
      .eq("user_id", state.me.id).eq("is_read", false);
    document.querySelectorAll(".notif-row.unread").forEach(function (x) { x.classList.remove("unread"); });
    refreshBadges();
    toast("All notifications marked as read");
  });

  async function refreshBadges() {
    if (!state.me) return;
    try {
      var n = await sb.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", state.me.id).eq("is_read", false);
      var m = await sb.from("messages").select("id", { count: "exact", head: true })
        .eq("receiver_id", state.me.id).eq("is_read", false);
      paintBadge($("notifBadge"), n.count || 0);
      paintBadge($("notifBadgeB"), n.count || 0);
      paintBadge($("msgBadge"), m.count || 0);
      paintBadge($("msgBadgeM"), m.count || 0);
      paintBadge($("msgBadgeB"), m.count || 0);
    } catch (e) { /* ব্যাজ ঐচ্ছিক */ }
  }
  function paintBadge(elm, count) {
    if (!elm) return;
    if (count > 0) { elm.textContent = bn(count); elm.classList.remove("hidden"); }
    else elm.classList.add("hidden");
  }

  // ---------------- মেসেজ / চ্যাট ----------------
  async function loadConversations() {
    var list = $("convList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("messages")
        .select("*")
        .or("sender_id.eq." + state.me.id + ",receiver_id.eq." + state.me.id)
        .order("created_at", { ascending: false }).limit(300);
      if (r.error) throw r.error;
      var byPeer = {};
      (r.data || []).forEach(function (m) {
        var peerId = m.sender_id === state.me.id ? m.receiver_id : m.sender_id;
        if (!byPeer[peerId]) byPeer[peerId] = { peerId: peerId, last: m, unread: 0 };
        if (m.receiver_id === state.me.id && !m.is_read) byPeer[peerId].unread++;
      });
      var peerIds = Object.keys(byPeer);
      var profiles = {};
      if (peerIds.length) {
        var pr = await sb.from("profiles").select("*").in("id", peerIds);
        (pr.data || []).forEach(function (p) { profiles[p.id] = p; });
      }
      list.innerHTML = "";
      peerIds.forEach(function (pid) {
        if (isBlockedEither(pid)) return; // ব্লক করা/ব্লককারী চ্যাট লুকানো
        var c = byPeer[pid];
        var p = profiles[pid] || { name: "User", username: "" };
        var row = el("button", "conv-row" + (state.chatPeer && state.chatPeer.id === pid ? " active" : ""));
        row.innerHTML = avatarWithDot(p) +
          '<span class="conv-info"><span class="conv-name">' + nameHtml(p) + "</span><br>" +
          '<span class="conv-last' + (c.unread ? " unread" : "") + '">' +
          (c.last.sender_id === state.me.id ? "You: " : "") + esc(c.last.content) + "</span></span>" +
          (c.unread ? '<span class="conv-badge">' + bn(c.unread) + "</span>" : "");
        row.addEventListener("click", function () { openChatWith(p); });
        list.appendChild(row);
      });
      $("convEmpty").classList.toggle("hidden", peerIds.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load chats: " + errMsg(e), "error");
    }
  }

  function openChatWith(profile) {
    if (isBlockedEither(profile.id)) {
      toast("You can't message this person", "error");
      return;
    }
    state.chatPeer = profile;
    navTo("messages");
    $("chatPlaceholder").classList.add("hidden");
    $("chatWindowCol").classList.remove("hidden");
    $("chatListCol").classList.add("mobile-hidden");
    setAvatar("chatPeerAvatar", "chatPeerFallback", profile);
    $("chatPeerName").innerHTML = nameHtml(profile);
    $("chatPeerUsername").textContent = "@" + profile.username + (isOnline(profile) ? " · Active now" : "");
    $("chatPeerName").style.cursor = "pointer";
    $("chatPeerName").onclick = function () { navTo("profile", profile.id); };
    loadChatMessages(true);
    startChatLive();
    loadConversations();
  }
  $("chatBackBtn").addEventListener("click", function () {
    $("chatWindowCol").classList.add("hidden");
    $("chatPlaceholder").classList.remove("hidden");
    $("chatListCol").classList.remove("mobile-hidden");
    stopChat();
    state.chatPeer = null;
    loadConversations();
  });

  var lastChatIds = "";
  async function loadChatMessages(scrollAlways) {
    if (!state.chatPeer) return;
    var peer = state.chatPeer;
    try {
      var r = await sb.from("messages").select("*")
        .or("and(sender_id.eq." + state.me.id + ",receiver_id.eq." + peer.id + ")" +
            ",and(sender_id.eq." + peer.id + ",receiver_id.eq." + state.me.id + ")")
        .order("created_at", { ascending: true }).limit(300);
      if (r.error) throw r.error;
      var msgs = r.data || [];
      var idsKey = msgs.map(function (m) { return m.id; }).join(",");
      if (idsKey === lastChatIds && !scrollAlways) return; // বদল না হলে রি-রেন্ডার নয়
      lastChatIds = idsKey;
      var wrap = $("chatMessages");
      var nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 140;
      wrap.innerHTML = "";
      if (msgs.length === 0) {
        wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">' + icon("messenger", 48) + '</div><h3>New conversation</h3><p>Send the first message to ' +
          esc(peer.name) + ".</p></div>";
      }
      msgs.forEach(function (m) {
        var mineMsg = m.sender_id === state.me.id;
        var row = el("div", "msg-row" + (mineMsg ? " mine" : ""));
        if (!mineMsg) {
          var av = el("span");
          av.innerHTML = avatarHTML(peer);
          row.appendChild(av);
        }
        var bubble = el("div", "msg-bubble");
        bubble.innerHTML = esc(m.content) + '<div class="msg-time">' + esc(clockTime(m.created_at)) +
          (mineMsg && m.is_read ? " · Seen" : "") + "</div>";
        row.appendChild(bubble);
        wrap.appendChild(row);
      });
      if (scrollAlways || nearBottom) wrap.scrollTop = wrap.scrollHeight;
      // পাওয়া মেসেজ পড়া হিসেবে চিহ্নিত
      var unread = msgs.filter(function (m) { return m.receiver_id === state.me.id && !m.is_read; });
      if (unread.length) {
        await sb.from("messages").update({ is_read: true })
          .eq("receiver_id", state.me.id).eq("sender_id", peer.id).eq("is_read", false);
        refreshBadges();
      }
    } catch (e) { /* পোলিং চলতে থাকবে */ }
  }

  function startChatLive() {
    stopChatTimersOnly();
    // Realtime: নতুন মেসেজ এলেই আপডেট
    try {
      state.chatChannel = sb.channel("chat-" + state.me.id)
        .on("postgres_changes",
          { event: "INSERT", schema: "public", table: "messages" },
          function (payload) {
            var m = payload.new;
            if (!m) return;
            if (m.sender_id === state.me.id || m.receiver_id === state.me.id) {
              if (state.chatPeer &&
                  (m.sender_id === state.chatPeer.id || m.receiver_id === state.chatPeer.id)) {
                loadChatMessages(false);
              }
              refreshBadges();
              if (state.page === "messages" && !state.chatPeer) loadConversations();
            }
          })
        .subscribe();
    } catch (e) { /* Realtime না চললেও পোলিং আছে */ }
    // পোলিং ফলব্যাক (প্রতি ৪ সেকেন্ড) — Realtime বন্ধ থাকলেও চ্যাট কাজ করবে
    state.chatTimer = setInterval(function () {
      if (state.chatPeer && state.page === "messages") loadChatMessages(false);
    }, 4000);
  }
  function stopChatTimersOnly() {
    if (state.chatTimer) { clearInterval(state.chatTimer); state.chatTimer = null; }
    if (state.chatChannel) {
      try { sb.removeChannel(state.chatChannel); } catch (e) { /* noop */ }
      state.chatChannel = null;
    }
    lastChatIds = "";
  }
  function stopChat() { stopChatTimersOnly(); }

  $("chatForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (!state.chatPeer) return;
    var input = $("chatInput");
    var text = input.value.trim();
    if (!text) return;
    input.value = "";
    try {
      var ins = await sb.from("messages").insert({
        sender_id: state.me.id, receiver_id: state.chatPeer.id, content: text,
      });
      if (ins.error) throw ins.error;
      lastChatIds = ""; // জোর করে রি-রেন্ডার
      loadChatMessages(true);
      loadConversations();
    } catch (e) {
      input.value = text;
      toast("Couldn't send message: " + errMsg(e), "error");
    }
  });

  // ---------------- সেটিংস ----------------
  function fillSettings() {
    if (!state.me) return;
    $("setName").value = state.me.name || "";
    $("setBio").value = state.me.bio || "";
    $("setEmail").textContent = (state.user && state.user.email) || "";
    $("showActiveToggle").checked = state.me.show_active !== false;
    var dt = $("darkToggle");
    if (dt) dt.checked = document.documentElement.getAttribute("data-theme") === "dark";
    $("setBlockCount").textContent = bn(state.blockedByMe.size);
  }
  // সেটিংস খোঁজা — লেখা মিলিয়ে সারি/গ্রুপ লুকায়
  $("settingsSearch").addEventListener("input", function () {
    var q = this.value.trim().toLowerCase();
    document.querySelectorAll("#page-settings .settings-group").forEach(function (g) {
      var any = false;
      g.querySelectorAll(".set-item").forEach(function (it) {
        var show = !q || it.textContent.toLowerCase().indexOf(q) !== -1;
        it.classList.toggle("hidden", !show);
        if (show) any = true;
      });
      g.classList.toggle("hidden", !any);
    });
  });
  $("settingsEditProfileBtn").addEventListener("click", function () { openEditModal(); });
  // সক্রিয় অবস্থা টগল — বন্ধ করলে last_seen মুছে যায়
  $("showActiveToggle").addEventListener("change", async function () {
    var on = this.checked;
    try {
      var patch = { show_active: on };
      if (!on) patch.last_seen = null;
      var up = await sb.from("profiles").update(patch).eq("id", state.me.id).select().single();
      if (up.error) throw up.error;
      state.me = up.data;
      if (on) touchPresence();
      toast(on ? "Active status turned on" : "Active status turned off", "success");
    } catch (e) {
      this.checked = !on;
      toast(errMsg(e), "error");
    }
  });
  $("settingsForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    try {
      var up = await sb.from("profiles")
        .update({ name: $("setName").value.trim(), bio: $("setBio").value.trim() })
        .eq("id", state.me.id).select().single();
      if (up.error) throw up.error;
      state.me = up.data;
      paintMe();
      toast("Settings saved", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  });
  $("passwordForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var pw = $("setNewPassword").value;
    if (!pw || pw.length < 6) { toast("Password must be at least 6 characters", "error"); return; }
    try {
      var r = await sb.auth.updateUser({ password: pw });
      if (r.error) throw r.error;
      $("setNewPassword").value = "";
      toast("Password changed", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  });

  // ---------------- অ্যাক্টিভিটি লগ ----------------
  async function loadActivity() {
    var list = $("activityList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var me = state.me.id;
      var items = [];
      var pr = await sb.from("posts").select("id, content, created_at")
        .eq("user_id", me).order("created_at", { ascending: false }).limit(50);
      (pr.data || []).forEach(function (p) {
        items.push({ t: p.created_at, icon: icon("pencil", 18), label: "Posted", snippet: p.content, postId: p.id });
      });
      var cr = await sb.from("comments").select("id, content, created_at, post_id")
        .eq("user_id", me).order("created_at", { ascending: false }).limit(50);
      (cr.data || []).forEach(function (c) {
        items.push({ t: c.created_at, icon: icon("comment", 18), label: "Commented", snippet: c.content, postId: c.post_id });
      });
      var lr = await sb.from("likes").select("post_id, created_at")
        .eq("user_id", me).order("created_at", { ascending: false }).limit(50);
      (lr.data || []).forEach(function (l) {
        items.push({ t: l.created_at, icon: icon("like", 18), label: "Liked a post", snippet: "", postId: l.post_id });
      });
      items.sort(function (a, b) { return new Date(b.t) - new Date(a.t); });
      items = items.slice(0, 50);
      list.innerHTML = "";
      items.forEach(function (it) {
        var row = el("button", "notif-row");
        var snip = it.snippet ? " — “" + (it.snippet.length > 60 ? it.snippet.slice(0, 60) + "…" : it.snippet) + "”" : "";
        row.innerHTML = '<span class="notif-text">' + it.icon + " <b>" + esc(it.label) + "</b>" + esc(snip) +
          '<br><span class="notif-time">' + esc(timeAgo(it.t)) + "</span></span>";
        row.addEventListener("click", function () { navTo("post", it.postId); });
        list.appendChild(row);
      });
      $("activityEmpty").classList.toggle("hidden", items.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load activity: " + errMsg(e), "error");
    }
  }

  // ---------------- আইনি পেজ ----------------
  var LEGAL = {
    terms: {
      title: "Terms of Service",
      paras: [
        "By using DigitalSheba Social, you agree to these terms.",
        "<h4>Your account</h4><p>You are responsible for keeping your account and password secure, and for all activity that happens under your account. You may not create an account with a fake identity or in someone else's name.</p>",
        "<h4>Your content</h4><p>You own the posts, photos and text you publish. By posting them here, you give us permission to display them on this platform.</p>",
        "<h4>Content removal</h4><p>We may remove content that breaks our Community Standards without notice, and may limit or close accounts where necessary.</p>",
        "<h4>Changes to the service</h4><p>We may add, change or discontinue features at any time to improve the service.</p>",
      ],
    },
    privacy: {
      title: "Privacy Policy",
      paras: [
        "Here is a short summary of what information is stored and how it is used.",
        "<h4>What is stored</h4><p>Your account details (name, username, email), profile details you add (photo, bio, city, work, education and so on), your posts, photos, likes, comments, friend connections and messages are stored securely in a Supabase database.</p>",
        "<h4>How it is used</h4><p>This information is used only to run the site and improve your experience. Your information is never sold to third parties.</p>",
        "<h4>Your control</h4><p>You can delete your posts and comments at any time, edit your profile, and download all of your data from the Account Center. To delete your account and all its data, contact us on WhatsApp from the Help page.</p>",
      ],
    },
    standards: {
      title: "Community Standards",
      paras: [
        "To keep this a friendly and safe place for everyone, please follow these rules.",
        "<h4>Not allowed</h4><p>Spam or scams, harassing or threatening others, hate speech, illegal content and impersonating other people are strictly prohibited.</p>",
        "<h4>Be respectful</h4><p>People may disagree — share your views politely. Do not publish someone else's private information (such as phone numbers or addresses) without their permission.</p>",
        "<h4>Enforcement</h4><p>Content that breaks these rules may be removed, and accounts that break them repeatedly may be closed.</p>",
      ],
    },
  };
  function renderLegal(section) {
    var data = LEGAL[section] || LEGAL.terms;
    $("legalTitle").textContent = data.title;
    $("legalBody").innerHTML = data.paras.map(function (p) {
      return p.indexOf("<h4>") === 0 ? p : "<p>" + p + "</p>";
    }).join("");
  }

  // ---------------- অ্যাকাউন্ট সেন্টার: প্রোফাইল ও ব্যক্তিগত তথ্য ----------------
  var BN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function bnDate(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    return BN_MONTHS[d.getMonth()] + " " + d.getFullYear();
  }
  function loadAccountPage() {
    if (!state.me) return;
    var p = state.me;
    setAvatar("accAvatar", "accAvatarFallback", p);
    $("accName").innerHTML = nameHtml(p);
    $("accUsername").textContent = "@" + p.username;
    $("accEmail").textContent = (state.user && state.user.email) || "—";
    $("accBio").textContent = p.bio || "—";
    $("accCity").textContent = p.city || "—";
    $("accWork").textContent = p.work || "—";
    $("accEducation").textContent = p.education || "—";
    var wEl = $("accWebsite");
    if (p.website) {
      var w = String(p.website).trim();
      var href = /^https?:\/\//i.test(w) ? w : "https://" + w;
      wEl.innerHTML = '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(w) + "</a>";
    } else wEl.textContent = "—";
    $("accJoined").textContent = bnDate(p.created_at);
  }
  $("accEditBtn").addEventListener("click", function () { openEditModal(); });

  // আমার ডেটা ডাউনলোড (JSON) — সম্পূর্ণ ক্লায়েন্ট-সাইড
  $("downloadDataBtn").addEventListener("click", async function () {
    var btn = this;
    btn.disabled = true; btn.textContent = "Preparing…";
    try {
      var me = state.me.id;
      var results = await Promise.all([
        sb.from("profiles").select("*").eq("id", me).maybeSingle(),
        sb.from("posts").select("*").eq("user_id", me).order("created_at", { ascending: true }),
        sb.from("comments").select("*").eq("user_id", me).order("created_at", { ascending: true }),
        sb.from("likes").select("*").eq("user_id", me).order("created_at", { ascending: true }),
        sb.from("follows").select("*").eq("follower_id", me),
        sb.from("follows").select("*").eq("following_id", me),
        sb.from("friend_requests").select("*").or("sender_id.eq." + me + ",receiver_id.eq." + me),
        sb.from("messages").select("*").or("sender_id.eq." + me + ",receiver_id.eq." + me)
          .order("created_at", { ascending: true }),
        sb.from("saves").select("*").eq("user_id", me),
        sb.from("blocks").select("*").eq("blocker_id", me),
      ]);
      var data = {
        exported_at: new Date().toISOString(),
        account_email: (state.user && state.user.email) || null,
        profile: results[0].data || null,
        posts: results[1].data || [],
        comments: results[2].data || [],
        likes: results[3].data || [],
        following: results[4].data || [],
        followers: results[5].data || [],
        friend_requests: results[6].data || [],
        messages: results[7].data || [],
        saved_posts: results[8].data || [],
        blocked_users: results[9].data || [],
      };
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "digitalsheba-my-data.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
      toast("Your data has been downloaded", "success");
    } catch (e) {
      toast("Couldn't prepare your data: " + errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.innerHTML = icon("download", 18) + " Download my data";
    }
  });

  // ---------------- নিরাপত্তা: সব ডিভাইস থেকে লগআউট ----------------
  $("globalLogoutBtn").addEventListener("click", async function () {
    if (!confirm("Log out of all devices? You'll need to log in again.")) return;
    try {
      stopChat();
      if (state.presenceTimer) { clearInterval(state.presenceTimer); state.presenceTimer = null; }
      await sb.auth.signOut({ scope: "global" });
    } catch (e) { /* সেশন যেভাবেই হোক শেষ */ }
    state.user = null; state.me = null; state.following = new Set();
    state.friends = new Set(); state.friendReqIn = {}; state.friendReqOut = {}; state.friendReqById = {};
    state.blockedByMe = new Set(); state.blockedMe = new Set(); state.savedPosts = new Set();
    $("appView").classList.add("hidden");
    $("authView").classList.remove("hidden");
    toast("Logged out of all devices");
  });

  // ---------------- মিডিয়া গ্যালারি ----------------
  async function loadGallery() {
    var grid = $("galleryGrid");
    grid.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("posts").select("id, image_url, created_at")
        .eq("user_id", state.me.id).not("image_url", "is", null)
        .order("created_at", { ascending: false }).limit(120);
      if (r.error) throw r.error;
      var rows = r.data || [];
      grid.innerHTML = "";
      rows.forEach(function (p) {
        var item = el("button", "gallery-item");
        var img = el("img");
        img.src = p.image_url; img.alt = "My photo"; img.loading = "lazy";
        item.appendChild(img);
        item.addEventListener("click", function () { navTo("post", p.id); });
        grid.appendChild(item);
      });
      $("galleryEmpty").classList.toggle("hidden", rows.length > 0);
    } catch (e) {
      grid.innerHTML = "";
      toast("Couldn't load gallery: " + errMsg(e), "error");
    }
  }

  // ---------------- শুরু ----------------
  function checkHash() {
    var m = location.hash.match(/^#post\/(.+)$/);
    return m ? m[1] : null;
  }
  (async function init() {
    try {
      var res = await sb.auth.getSession();
      var session = res.data && res.data.session;
      if (session && session.user) {
        await enterApp(session.user);
        var postId = checkHash();
        if (postId) navTo("post", postId);
      } else {
        $("bootLoader").classList.add("hidden");
        $("authView").classList.remove("hidden");
      }
    } catch (e) {
      $("bootLoader").classList.add("hidden");
      $("authView").classList.remove("hidden");
      if (configured) toast("Connection problem: " + errMsg(e), "error");
    }
  })();

  window.addEventListener("hashchange", function () {
    var postId = checkHash();
    if (postId && state.me) navTo("post", postId);
  });
})();
