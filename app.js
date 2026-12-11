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

  // সেশন পাহারা: নিজে লগআউট না করে SIGNED_OUT এলে (সেশন মেয়াদোত্তীর্ণ/বাতিল)
  // অ্যাপ খোলা থাকলে অথ স্ক্রিনে ফেরত পাঠাই + বার্তা দেখাই।
  var userInitiatedLogout = false;
  sb.auth.onAuthStateChange(function (event) {
    if (event !== "SIGNED_OUT") return;
    if (typeof state === "undefined" || !state || !state.me || userInitiatedLogout) return;
    try { teardownCallOnExit(); } catch (e) { /* noop */ }
    try { resetChatState(); } catch (e) { /* noop */ }
    if (state.presenceTimer) { clearInterval(state.presenceTimer); state.presenceTimer = null; }
    if (typeof feedVideoObserver !== "undefined" && feedVideoObserver) {
      try { feedVideoObserver.disconnect(); } catch (e) { /* noop */ }
      feedVideoObserver = null;
    }
    state.user = null; state.me = null;
    try { resetFriendState(); } catch (e) { /* noop */ }
    state.savedPosts = new Set();
    document.body.classList.remove("chat-open");
    document.body.classList.remove("reels-open");
    try { releaseReels(); $("reelsList").innerHTML = ""; } catch (e) { /* noop */ }
    try { releaseFeedVideos($("watchList")); $("watchList").innerHTML = ""; } catch (e) { /* noop */ }
    showLoginScreen();
    toast("Your session has expired — please log in again", "error");
  });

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
  // সংক্ষিপ্ত গণনা (ডেমো ধাঁচে): 999 → "999", 1900 → "1.9K", 1200000 → "1.2M"
  function fmtCompact(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    var units = [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
    for (var i = 0; i < units.length; i++) {
      if (n >= units[i][0]) {
        var v = n / units[i][0];
        return (v >= 100 ? String(Math.round(v)) : String(Math.round(v * 10) / 10).replace(/\.0$/, "")) + units[i][1];
      }
    }
    return String(n);
  }
  // বাইট → মানুষের পড়ার মতো আকার ("512 MB", "812 KB", "1.5 GB", "0 B")
  function fmtBytes(n) {
    var v = Number(n) || 0;
    if (v < 1024) return v + " B";
    if (v < 1024 * 1024) return Number((v / 1024).toFixed(0)) + " KB";
    if (v < 1024 * 1024 * 1024) return Number((v / (1024 * 1024)).toFixed(1)) + " MB";
    return Number((v / (1024 * 1024 * 1024)).toFixed(2)) + " GB";
  }

  function timeAgo(iso) {
    var then = new Date(iso).getTime();
    var diff = Math.floor((Date.now() - then) / 1000);
    if (isNaN(diff) || diff < 0) diff = 0;
    if (diff < 60) return "Just now";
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
  var MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  // 'YYYY-MM-DD' তারিখকে টাইমজোন-নিরাপদে লোকাল Date বানাই
  function parseDateOnly(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    // অবৈধ তারিখ (৩০ ফেব্রুয়ারি) JS overflow-এ অন্য দিন হয়ে যেত (B7)
    if (d.getFullYear() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1 ||
        d.getDate() !== Number(m[3])) return null;
    return d;
  }
  function fmtFullDate(s) {
    var d = parseDateOnly(s) || new Date(s);
    if (isNaN(d.getTime())) return "";
    return d.getDate() + " " + MONTH_NAMES[d.getMonth()] + " " + d.getFullYear();
  }

  // চ্যাটের দিন-বিভাজকের লেবেল: Today / Yesterday / 5 December 2026
  function dayLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var startOf = function (x) { return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(); };
    var diffDays = Math.round((startOf(new Date()) - startOf(d)) / 86400000);
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "Yesterday";
    return d.getDate() + " " + MONTH_NAMES[d.getMonth()] + " " + d.getFullYear();
  }
  function dayKey(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return d.getFullYear() + "-" + d.getMonth() + "-" + d.getDate();
  }

  // হ্যাশট্যাগ/মেনশন: পোস্ট-কমেন্ট-বায়ো-চ্যাটের লেখায় #tag ও @username লিংক করি।
  // ট্যাগে বাংলা/ইউনিকোড অক্ষর চলে (#ঢাকা); মেনশনে শুধু বৈধ username
  // (ছোট হাতের a-z, 0-9, _, . — validUsername-এর নিয়ম)।
  // প্রোফাইলের সব কলাম dob ছাড়া (B9/v56: dob column-level গোপন —
  // select("*") এখন ব্যর্থ হবে; dob শুধু get_visible_dobs RPC দিয়ে,
  // নিজে/বন্ধু/অ্যাডমিন হলেই আসে)
  // B10/v57: bio/city/work/education/website/status_note/gender/
  // hide_read_receipts column-level গোপন — সরাসরি select ব্যর্থ হবে;
  // get_visible_profile_details RPC দিয়ে শুধু অনুমোদিত দর্শক পায়।
  var PROFILE_COLS = "id, name, username, avatar_url, cover_url, last_seen, show_active, verified, created_at, role, is_banned, is_private, ask_enabled";
  async function mergeProfileDetails(map) {
    var ids = Object.keys(map || {});
    if (!ids.length) return map;
    try {
      for (var i = 0; i < ids.length; i += 200) {
        var r = await sb.rpc("get_visible_profile_details", { p_ids: ids.slice(i, i + 200) });
        if (r.error) break;
        (r.data || []).forEach(function (row) {
          if (map[row.id]) Object.assign(map[row.id], row);
        });
      }
    } catch (e) { /* বিবরণ ঐচ্ছিক — না এলে bio/intro খালি থাকে */ }
    return map;
  }
  async function mergeProfileDetailsRows(rows) {
    var map = {};
    (rows || []).forEach(function (r) { if (r && r.id) map[r.id] = r; });
    await mergeProfileDetails(map);
    return rows;
  }
  async function mergeVisibleDobs(map) {
    var ids = Object.keys(map || {});
    if (!ids.length) return map;
    try {
      for (var i = 0; i < ids.length; i += 200) {
        var r = await sb.rpc("get_visible_dobs", { p_ids: ids.slice(i, i + 200) });
        if (r.error) break;
        (r.data || []).forEach(function (row) { if (map[row.id]) map[row.id].dob = row.dob; });
      }
    } catch (e) { /* dob ঐচ্ছিক */ }
    return map;
  }
  var knownHashtags = new Set(); // ফিডে দেখা ট্যাগ — "#" অটোকমপ্লিটের উৎস
  function extractHashtags(text) {
    var out = [], seen = {};
    // URL-এর ভেতরের #fragment হ্যাশট্যাগ নয়; শব্দের মাঝখানের #ও নয় (B3)।
    // \p{M} ছাড়া বাংলা ট্যাগ (#ঢাকা) প্রথম অক্ষরে কেটে যেত — combining mark জরুরি।
    var clean = String(text || "").replace(/https?:\/\/[^\s<>"']+|www\.[^\s<>"']+/gi, " ");
    clean.replace(/(^|[^\p{L}\p{N}\p{M}_#])#([\p{L}\p{N}\p{M}_]{1,64})/gu, function (m, pre, tag) {
      var t = tag.toLowerCase();
      if (!seen[t]) { seen[t] = true; out.push(t); }
      return m;
    });
    return out;
  }
  function extractMentions(text) {
    var out = [], seen = {};
    String(text || "").replace(/(^|[^\p{L}\p{N}\p{M}_@.])@([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)(?![A-Za-z0-9_])/gu, function (m, pre, name) {
      if (name.length < 3 || name.length > 24) return m;
      var u = name.toLowerCase();
      if (!seen[u]) { seen[u] = true; out.push(u); }
      return m;
    });
    return out;
  }
  function collectHashtags(text) {
    extractHashtags(text).forEach(function (tg) { knownHashtags.add(tg); });
  }
  // এস্কেপ করা লেখায় URL + #হ্যাশট্যাগ + @মেনশন লিংক করি — এক পাসে, তাই
  // লিংকের ভেতরে আরেকটি লিংক বসে না (সবসময় esc-এর পরে চালাই — XSS-নিরাপদ)।
  // #tag → #hashtag/<tag> পেজ; @user → #profile/@user (username দিয়ে খোলে)।
  function richTextHtml(text) {
    var src = esc(text);
    return src.replace(/(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|#[\p{L}\p{N}\p{M}_]{1,64}|@[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*(?![A-Za-z0-9_]))/gu,
      function (m) {
        var offset = arguments[arguments.length - 2];
        var str = arguments[arguments.length - 1];
        var first = m.charAt(0);
        if (first === "#" || first === "@") {
          var prev = offset > 0 ? str.charAt(offset - 1) : "";
          if (/[\p{L}\p{N}\p{M}_@#]/u.test(prev) || (first === "@" && prev === ".")) return m;
          if (first === "#") {
            return '<a class="text-link hashtag-link" data-hashtag="' + m.slice(1) +
              '" href="#hashtag/' + encodeURIComponent(m.slice(1)) + '">' + m + "</a>";
          }
          if (m.length - 1 < 3 || m.length - 1 > 24) return m;
          var uname = m.slice(1).toLowerCase();
          return '<a class="text-link mention-link" data-mention="' + uname +
            '" href="#profile/@' + uname + '">' + m + "</a>";
        }
        var trail = "";
        var core = m;
        while (core && /[.,;:!?]$/.test(core)) { trail = core.slice(-1) + trail; core = core.slice(0, -1); }
        while (core.endsWith(")") && core.indexOf("(") === -1) { trail = ")" + trail; core = core.slice(0, -1); }
        while (core.endsWith("]") && core.indexOf("[") === -1) { trail = "]" + trail; core = core.slice(0, -1); }
        var href = /^https?:\/\//i.test(core) ? core : "https://" + core;
        return '<a class="text-link" href="' + href + '" target="_blank" rel="noopener noreferrer">' + core + "</a>" + trail;
      });
  }
  // লম্বা লেখা ভাঁজ করে "See more" দিই (FB-ধাঁচে, জায়গাতেই খোলে)
  function setCollapsibleText(elm, text, limit) {
    if (!elm) return;
    text = text || "";
    elm.innerHTML = "";
    if (text.length <= limit) { elm.innerHTML = richTextHtml(text); return; }
    var head = document.createElement("span");
    head.innerHTML = richTextHtml(text.slice(0, limit)) + "… ";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "see-more-btn";
    btn.textContent = "See more";
    btn.addEventListener("click", function () { elm.innerHTML = richTextHtml(text); });
    elm.appendChild(head);
    elm.appendChild(btn);
  }

  // ---------------- @মেনশন / #হ্যাশট্যাগ অটোকমপ্লিট ----------------
  // যেকোনো টেক্সট ইনপুটে (কম্পোজার, কমেন্ট, কমেন্ট-এডিট) @ বা # লিখলেই
  // নিচে সাজেশন ড্রপডাউন আসে: @ → নাম/username মিলিয়ে মানুষ খুঁজি,
  // # → ফিডে দেখা হ্যাশট্যাগ থেকে মিলিয়ে দিই। Enter/Tab/ক্লিকে বসে যায়।
  var mentionSuggestEl = null;
  var mentionSuggestState = null; // { input, kind, token, start, end, items, active }
  var mentionSuggestTimer = null;
  function closeMentionSuggest() {
    if (mentionSuggestTimer) { clearTimeout(mentionSuggestTimer); mentionSuggestTimer = null; }
    if (mentionSuggestEl) { mentionSuggestEl.remove(); mentionSuggestEl = null; }
    mentionSuggestState = null;
  }
  // ক্যারেটের ঠিক আগের @token / #token বের করি (না থাকলে null)
  function mentionTokenAt(input) {
    var pos = input.selectionStart;
    if (pos == null) return null;
    var before = input.value.slice(0, pos);
    var m = /(^|[\s(\[{<])([@#])([^\s]{0,40})$/.exec(before);
    if (!m) return null;
    var kind = m[2], token = m[3];
    if (kind === "@" && !/^[\p{L}\p{N}\p{M}_.]{0,40}$/u.test(token)) return null;
    if (kind === "#" && token && !/^[\p{L}\p{N}\p{M}_]+$/u.test(token)) return null;
    return { kind: kind, token: token, start: pos - token.length - 1, end: pos };
  }
  function renderMentionSuggest(items) {
    var st = mentionSuggestState;
    if (!st || !items.length) { closeMentionSuggest(); return; }
    st.items = items;
    if (st.active == null || st.active >= items.length) st.active = 0;
    if (!mentionSuggestEl) {
      mentionSuggestEl = document.createElement("div");
      mentionSuggestEl.className = "mention-suggest";
      document.body.appendChild(mentionSuggestEl);
    }
    var list = mentionSuggestEl;
    list.innerHTML = "";
    items.forEach(function (it, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mention-suggest-item" + (i === st.active ? " active" : "");
      if (it.kind === "person") {
        b.innerHTML = avatarHTML(it.profile, "avatar-img") +
          '<span><span class="ms-name">' + esc(it.profile.name || "User") + "</span></span>";
      } else {
        b.innerHTML = '<span class="ms-tag">#' + esc(it.tag) + "</span>";
      }
      // mousedown-এ বসাই — blur-এর আগেই, নইলে ক্লিক হারিয়ে যায়
      b.addEventListener("mousedown", function (ev) {
        ev.preventDefault();
        acceptMentionSuggest(i);
      });
      list.appendChild(b);
    });
    // ইনপুটের নিচে বসাই; জায়গা না থাকলে উপরে
    var r = st.input.getBoundingClientRect();
    var w = Math.max(r.width, 240);
    list.style.width = w + "px";
    list.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + "px";
    if (r.bottom + 250 <= window.innerHeight) {
      list.style.top = (r.bottom + 4) + "px";
      list.style.bottom = "";
    } else {
      list.style.top = "";
      list.style.bottom = (window.innerHeight - r.top + 4) + "px";
    }
  }
  function acceptMentionSuggest(idx) {
    var st = mentionSuggestState;
    if (!st) return;
    var it = st.items[idx == null ? st.active : idx];
    if (!it) return;
    var insert = it.kind === "person" ? "@" + it.profile.username + " " : "#" + it.tag + " ";
    var v = st.input.value;
    st.input.value = v.slice(0, st.start) + insert + v.slice(st.end);
    var caret = st.start + insert.length;
    try { st.input.setSelectionRange(caret, caret); } catch (e) {}
    closeMentionSuggest();
    st.input.dispatchEvent(new Event("input", { bubbles: true }));
    st.input.focus();
  }
  async function refreshMentionSuggest(input) {
    var tok = mentionTokenAt(input);
    if (!tok) { closeMentionSuggest(); return; }
    if (mentionSuggestTimer) clearTimeout(mentionSuggestTimer);
    var run = async function () {
      if (!document.body.contains(input)) return;
      var tokNow = mentionTokenAt(input);
      if (!tokNow || tokNow.start !== tok.start || tokNow.token !== tok.token || tokNow.kind !== tok.kind) return; // টোকেন বদলে গেছে (B3)
      var items = [];
      try {
        if (tokNow.kind === "@") {
          var q = tokNow.token.toLowerCase().replace(/[%_\\]/g, "\\$&"); // _ মুছলে sakib_test খুঁজে পাওয়া যেত না (B3)
          if (!q) {
            // খালি @ → বন্ধুদের তালিকা
            var fids = Array.from(state.friends || []).filter(function (id) { return !isBlockedEither(id); }).slice(0, 20);
            var fmap = await fetchProfilesByIds(fids);
            items = fids.map(function (id) { return fmap[id]; })
              .filter(function (p) { return p && p.username && !p.is_banned; }).slice(0, 8)
              .map(function (p) { return { kind: "person", profile: p }; });
          } else {
            var r = await sb.from("profiles").select("id, name, username, avatar_url, is_banned")
              .or("username.ilike.%" + q + "%,name.ilike.%" + q + "%")
              .neq("id", state.me.id).limit(24);
            items = (r.data || []).filter(function (p) { return p && p.username && !p.is_banned && p.id !== state.me.id && !isBlockedEither(p.id); })
              .sort(function (a, b) {
                var tq = tokNow.token.toLowerCase();
                var ea = (a.username || "").toLowerCase() === tq ? 0 : 1;
                var eb = (b.username || "").toLowerCase() === tq ? 0 : 1;
                return ea - eb;
              }).slice(0, 8)
              .map(function (p) { return { kind: "person", profile: p }; });
          }
        } else {
          var tq = tokNow.token.toLowerCase();
          items = Array.from(knownHashtags)
            .filter(function (tg) { return tg.indexOf(tq) === 0; })
            .sort().slice(0, 8)
            .map(function (tg) { return { kind: "tag", tag: tg }; });
        }
      } catch (e) { items = []; }
      // B9: ধীর পুরনো query নতুন token-এর উপর বসবে না
      if (!mentionSuggestState || mentionSuggestState.input !== input ||
          mentionSuggestState.token !== tokNow.token ||
          mentionSuggestState.start !== tokNow.start ||
          mentionSuggestState.kind !== tokNow.kind) return;
      renderMentionSuggest(items);
    };
    if (tok.kind === "@" && tok.token) {
      mentionSuggestState = { input: input, kind: tok.kind, token: tok.token, start: tok.start, end: tok.end, items: [], active: 0 };
      mentionSuggestTimer = setTimeout(run, 200);
    } else {
      mentionSuggestState = { input: input, kind: tok.kind, token: tok.token, start: tok.start, end: tok.end, items: [], active: 0 };
      run();
    }
  }
  function attachMentionAutocomplete(input) {
    if (!input || input._mentionAutocomplete) return;
    input._mentionAutocomplete = true;
    // keydown — কমেন্ট ফর্মের Enter-হ্যান্ডলারের আগেই বসাই (রেজিস্ট্রেশন ক্রমে
    // আগে থাকলে ড্রপডাউন খোলা অবস্থায় Enter সাবমিট না হয়ে সাজেশন বসে)
    input.addEventListener("keydown", function (ev) {
      if (!mentionSuggestState || mentionSuggestState.input !== input) return;
      var st = mentionSuggestState;
      if (ev.key === "Escape") {
        ev.preventDefault(); ev.stopImmediatePropagation();
        closeMentionSuggest();
        return;
      }
      if (!st.items.length) return; // সাজেশন এখনো আসেনি — স্বাভাবিক আচরণ
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault(); ev.stopImmediatePropagation();
        var n = st.items.length;
        st.active = ev.key === "ArrowDown" ? (st.active + 1) % n : (st.active - 1 + n) % n;
        renderMentionSuggest(st.items);
      } else if (ev.key === "Enter" || ev.key === "Tab") {
        ev.preventDefault(); ev.stopImmediatePropagation();
        acceptMentionSuggest(st.active);
      }
    });
    input.addEventListener("input", function () { refreshMentionSuggest(input); });
    input.addEventListener("blur", function () {
      setTimeout(function () { if (mentionSuggestState && mentionSuggestState.input === input) closeMentionSuggest(); }, 180);
    });
  }
  document.addEventListener("pointerdown", function (ev) {
    if (mentionSuggestEl && !mentionSuggestEl.contains(ev.target) &&
        !(mentionSuggestState && mentionSuggestState.input === ev.target)) closeMentionSuggest();
  });

  // টোস্ট — action থাকলে (যেমন লুকানো পোস্টের Undo) একটি বোতাম দেখায়
  function toast(msg, type, action) {
    var t = el("div", "toast" + (type ? " " + type : ""), msg);
    if (action && action.label) {
      t.classList.add("has-action");
      var b = el("button", "toast-action", action.label);
      b.type = "button";
      b.addEventListener("click", function () {
        try { if (action.fn) action.fn(); } catch (e) { /* noop */ }
        t.remove();
      });
      t.appendChild(b);
    }
    $("toastWrap").appendChild(t);
    setTimeout(function () { t.remove(); }, 3400);
  }
  function errMsg(e) {
    if (!e) return "Something went wrong";
    var m = e.message || String(e);
    if (/invalid login credentials/i.test(m)) return "Incorrect email or password";
    if (/already registered/i.test(m)) return "An account with this email already exists";
    if (/email not confirmed/i.test(m)) return "Please confirm your email first, then log in";
    if (/username/i.test(m) && /duplicate|unique|taken/i.test(m)) return "This username is already taken";
    if (/duplicate key|unique constraint/i.test(m)) return "This already exists";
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
      '<circle cx="12" cy="12" r="10" fill="#1b4fb8"/>' +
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
    calendar: '<path d="M17 12h-5v5h5v-5zM16 1v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-1V1h-2zm3 18H5V8h14v11z"/>',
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
    eyeOff: '<path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.77.29-4.01.81l2.9 2.9C10.74 7.25 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78 3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/>',
    help: '<path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm1 17h-2v-2h2v2zm2.07-7.75-.9.92C13.45 12.9 13 13.5 13 15h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26A2 2 0 1 0 10 8H8a4 4 0 1 1 8 0c0 1.03-.54 1.93-1.35 2.44z"/>',
    doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/>',
    list: '<path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/>',
    send: '<path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z"/>',
    edit: '<path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/>',
    phone: '<path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.02-.24 11.4 11.4 0 0 0 3.57.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2z"/>',
    phoneDown: '<path d="M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85-.18.18-.43.28-.7.28-.28 0-.53-.11-.71-.29L.29 13.08a.996.996 0 0 1 0-1.41C2.73 9.18 6.18 7.5 12 7.5s9.27 1.68 11.71 4.17c.18.18.29.43.29.71 0 .28-.11.53-.29.71l-2.48 2.48c-.18.18-.43.29-.71.29-.27 0-.52-.11-.7-.28a11.27 11.27 0 0 0-2.67-1.85.996.996 0 0 1-.56-.9v-3.1C15.15 9.25 13.6 9 12 9z"/>',
    videoCam: '<path d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z"/>',
    videoOff: '<path d="M21 6.5l-4-4v2.99L17 5a1 1 0 0 0-1-1H4a1 1 0 0 0-.36.07L21 21.5V6.5zM3.27 2 2 3.27l4.73 4.73H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12c.21 0 .39-.08.54-.18l2.19 2.19L21 19.73 3.27 2z"/>',
    mic: '<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z"/>',
    micOff: '<path d="M19 11h-1.7c0 .74-.16 1.43-.43 2.05l1.23 1.23c.56-.98.9-2.09.9-3.28zm-4.17.17c0-.06.02-.11.02-.17V5c0-1.66-1.34-3-3-3S9 3.34 9 5v.18l6 6 1.83 1.83c.01-.06.02-.12.02-.18V11zM4.27 3 3 4.27l6 6V11c0 1.66 1.34 3 3 3 .23 0 .44-.03.65-.08l1.66 1.66c-.71.33-1.5.52-2.31.52-2.76 0-5.3-2.1-5.3-5.1H5c0 3.41 2.72 6.23 6 6.72V21h2v-3.28c.91-.13 1.77-.45 2.54-.9L19.73 21 21 19.73 4.27 3z"/>',
    switchCam: '<path d="M17.65 6.35A8 8 0 1 0 19.73 14h-2.08a6 6 0 1 1-1.41-6.24L13 11h7V4l-2.35 2.35z"/>',
    speaker: '<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z"/>',
    speakerOff: '<path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/>',
    play: '<path d="M8 5v14l11-7z"/>',
    film: '<path d="M18.6 3.29A1.5 1.5 0 0 0 17.36 3H6.64a1.5 1.5 0 0 0-1.34.83L3.37 7.4A2 2 0 0 0 3 8.33V19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-.72-1.48l-1.68-1.23zM7.28 5h2.1l-1.2 2H6.03l1.25-2zm4.4 0h2.1l-1.2 2h-2.15l1.25-2zm4.4 0h1.28l1.03 2h-3.51l1.2-2zM5 9h14v10H5V9z"/>',
  };
  // v5.2: আধুনিক রাউন্ডেড লাইন-আইকন (বর্তমান FB/Instagram ধাঁচে) — এই নামগুলো
  // fill না করে stroke দিয়ে আঁকা হয়। নামগুলো ICONS-এর সঙ্গে মিলিয়ে রাখা,
  // যাতে সব কলার আগের মতোই icon("নাম") ব্যবহার করতে পারে।
  var ICONS_STROKE = {
    home: '<path d="M4.5 11.3 12 4.2l7.5 7.1"/><path d="M6.3 9.6V19a1 1 0 0 0 1 1h9.4a1 1 0 0 0 1-1V9.6"/><path d="M10 20v-5.2h4V20"/>',
    friends: '<circle cx="9" cy="8.3" r="3.4"/><path d="M3.6 19.4c.7-3 2.8-4.6 5.4-4.6s4.7 1.6 5.4 4.6"/><path d="M15.6 5.2a3.4 3.4 0 0 1 0 6.3"/><path d="M17.9 15.2c1.4.8 2.3 2.2 2.6 4.2"/>',
    messenger: '<path d="M12 3.6c-4.8 0-8.7 3.6-8.7 8 0 2.5 1.2 4.7 3 6.1v2.7l2.9-1.6c.9.3 1.8.4 2.8.4 4.8 0 8.7-3.6 8.7-8s-3.9-7.6-8.7-7.6z"/><path d="m6.9 13.3 2.6-2.8 2.1 2.2 3.5-3-2.6 2.8-2.1-2.2z"/>',
    bell: '<path d="M18 16.5v-5.7c0-3.3-2.2-5.8-6-5.8s-6 2.5-6 5.8v5.7L4.6 19h14.8L18 16.5z"/><path d="M10.1 20.2a2.1 2.1 0 0 0 3.8 0"/>',
    search: '<circle cx="11" cy="11" r="6.8"/><path d="m20.2 20.2-4.4-4.4"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    like: '<path d="M7 11.2V20H4.8A1.3 1.3 0 0 1 3.5 18.7v-6.2A1.3 1.3 0 0 1 4.8 11.2H7z"/><path d="M7 11.2 11.6 3.9c1.1.2 1.9 1.1 1.9 2.3 0 .4 0 .7-.1 1L12.7 10h5.5a2 2 0 0 1 2 2.4l-1.1 5.9a2 2 0 0 1-2 1.6H8.6A1.6 1.6 0 0 1 7 18.3v-7.1z"/>',
    comment: '<path d="M20 4H4a2 2 0 0 0-2 2v13.2L6.6 15H20a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"/>',
    share: '<path d="M12.5 5.4V2.9L21 9.8l-8.5 6.9v-2.9c-4.9 0-7.7 1.4-9.7 4.5.3-6.4 3.4-11.1 9.7-12.9z"/>',
    reply: '<path d="M8.5 5 4 9.5 8.5 14"/><path d="M4 9.5h9a6 6 0 0 1 6 6v.5"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
    bookmark: '<path d="M7.5 3.5h9A1.5 1.5 0 0 1 18 5v15l-6-3.6L6 20V5a1.5 1.5 0 0 1 1.5-1.5z"/>',
    camera: '<rect x="2.8" y="7" width="18.4" height="13" rx="2"/><path d="M8.5 7 10 4.2h4L15.5 7"/><circle cx="12" cy="13.2" r="3.4"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    check: '<path d="m4.8 12.6 4.7 4.7L19.2 7.2"/>',
    globe: '<circle cx="12" cy="12" r="8.6"/><path d="M3.4 12h17.2"/><path d="M12 3.4c2.3 2.3 3.5 5.2 3.5 8.6s-1.2 6.3-3.5 8.6c-2.3-2.3-3.5-5.2-3.5-8.6S9.7 5.7 12 3.4z"/>',
    lock: '<rect x="5" y="10.8" width="14" height="9.4" rx="2"/><path d="M8 10.8V7.6a4 4 0 0 1 8 0v3.2"/><circle cx="12" cy="15.4" r="1.3"/>',
    eye: '<path d="M2.8 12S6.2 6 12 6s9.2 6 9.2 6-3.4 6-9.2 6S2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.9"/>',
    eyeOff: '<path d="M2.8 12S6.2 6 12 6s9.2 6 9.2 6-3.4 6-9.2 6S2.8 12 2.8 12z"/><circle cx="12" cy="12" r="2.9"/><path d="m4 4 16 16"/>',
    download: '<path d="M12 3.8v10.2M8.2 10.4 12 14.2l3.8-3.8"/><path d="M4 16.8V19a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 19v-2.2"/>',
    copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="2"/><path d="M15.5 5.5v-1a2 2 0 0 0-2-2h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h1"/>',
    gear: '<path d="M10.4 3.4h3.2l.5 2.7c.7.3 1.4.7 2 1.1l2.6-.8 1.6 2.8-1.9 1.9c.1.8.1 1.5 0 2.3l1.9 1.9-1.6 2.8-2.6-.8c-.6.5-1.3.9-2 1.1l-.5 2.7h-3.2l-.5-2.7a8.6 8.6 0 0 1-2-1.1l-2.6.8-1.6-2.8 1.9-1.9a8.8 8.8 0 0 1 0-2.3L3.7 9.2l1.6-2.8 2.6.8c.6-.5 1.3-.9 2-1.1l.5-2.7z"/><circle cx="12" cy="12" r="3"/>',
    clock: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.2V12l3.2 2"/>',
    photo: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="m4 18.5 5.2-5.2 3 3L16 12.5l4 4"/>',
    videoCam: '<rect x="2.8" y="6.8" width="12.7" height="10.4" rx="2"/><path d="m15.5 10.6 5.3-3.1v9L15.5 13.4"/>',
    pin: '<path d="M12 21.3S5.2 15.7 5.2 10a6.8 6.8 0 0 1 13.6 0c0 5.7-6.8 11.3-6.8 11.3z"/><circle cx="12" cy="10" r="2.5"/>',
    pushpin: '<path d="M9 3.5h6l-.8 6.2 2.8 2.8v1.5H7v-1.5l2.8-2.8L9 3.5z"/><path d="M12 14v6.5"/>',
    qrcode: '<path d="M3 11h8V3H3v8zm2-6h4v4H5V5zm8-2v2h2V3h-2zm4 0v2h2v2h-2v-2h-2V3h2zM3 21h8v-8H3v8zm2-6h4v4H5v-4zm8-2v2h2v-2h-2zm2 0h2v2h-2v-2zm2 2v2h2v-2h-2zm-2 2h2v2h-2v-2zm2 2v2h2v-2h-2z"/>',
    dice: '<path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM7.5 18c-.83 0-1.5-.67-1.5-1.5S6.67 15 7.5 15s1.5.67 1.5 1.5S8.33 18 7.5 18zm0-9C6.67 9 6 8.33 6 7.5S6.67 6 7.5 6 9 6.67 9 7.5 8.33 9 7.5 9zm4.5 4.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4.5 4.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm0-9c-.83 0-1.5-.67-1.5-1.5S15.67 6 16.5 6s1.5.67 1.5 1.5S17.33 9 16.5 9z"/>',
    play: '<path d="M8 5.3v13.4L18.5 12z"/>',
    film: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9.3h18M7.6 4.5 6.1 9.3M12.6 4.5 11.1 9.3M17.6 4.5 16.1 9.3"/><path d="m10.3 12.8 4.7 2.9-4.7 2.9z"/>',
    groups: '<circle cx="8.5" cy="8" r="3.2"/><path d="M2.8 19.4c.7-3 2.8-4.6 5.7-4.6s5 1.6 5.7 4.6"/><circle cx="16.8" cy="9" r="2.5"/><path d="M16.4 14.9c2.4.5 4 1.9 4.6 4.1"/>',
    moon: '<path d="M20.2 13.8A8.4 8.4 0 1 1 10.2 3.8a6.8 6.8 0 0 0 10 10z"/>',
    tag: '<path d="M3.5 3.5H11L20.5 13a2 2 0 0 1 0 2.8l-4.7 4.7a2 2 0 0 1-2.8 0L3.5 11V3.5z"/><circle cx="8" cy="8" r="1.3"/>',
    smile: '<circle cx="12" cy="12" r="8.6"/><path d="M8.3 14.2s1.3 2 3.7 2 3.7-2 3.7-2"/><circle cx="9" cy="9.6" r="1.05" fill="currentColor" stroke="none"/><circle cx="15" cy="9.6" r="1.05" fill="currentColor" stroke="none"/>',
  };
  function icon(name, size) {
    var s = size || 24;
    if (ICONS_STROKE[name]) {
      return '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        ICONS_STROKE[name] + "</svg>";
    }
    return '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      (ICONS[name] || "") + "</svg>";
  }
  // ---------------- রিঅ্যাকশন সিস্টেম (FB-ধাঁচের) ----------------
  var REACTIONS = [
    { type: "like", label: "Like", color: "#1b4fb8" },
    { type: "love", label: "Love", color: "#F33E58" },
    { type: "haha", label: "Haha", color: "#F7B125" },
    { type: "wow", label: "Wow", color: "#F7B125" },
    { type: "sad", label: "Sad", color: "#F7B125" },
    { type: "angry", label: "Angry", color: "#E9710F" },
  ];
  function reactionMeta(type) {
    for (var i = 0; i < REACTIONS.length; i++) if (REACTIONS[i].type === type) return REACTIONS[i];
    return REACTIONS[0];
  }
  // আসল ইমোজি গ্লিফ — পিকার ও গোনা সংখ্যায় FB-এর আধুনিক চকচকে রিঅ্যাকশন মুখ
  var REACTION_EMOJI = {
    like: "\uD83D\uDC4D",   // 👍
    love: "\u2764\uFE0F",   // ❤️
    haha: "\uD83D\uDE06",   // 😆
    wow: "\uD83D\uDE2E",    // 😮
    sad: "\uD83D\uDE22",    // 😢
    angry: "\uD83D\uDE21",  // 😡
  };
  function reactionEmojiHtml(type, px) {
    return '<span class="reaction-emoji" style="font-size:' + (px || 20) + 'px">' +
      (REACTION_EMOJI[type] || REACTION_EMOJI.like) + "</span>";
  }
  // পূর্ণরঙা রিঅ্যাকশন মুখ — FB স্টাইলে আঁকা SVG (currentColor নয়, নির্দিষ্ট রং)
  var FACE_DARK = "#4e3400";
  function reactionSvg(type, size) {
    var s = size || 20;
    var face = "";
    if (type === "love") {
      face = '<circle cx="12" cy="12" r="12" fill="#F33E58"/>' +
        '<g transform="translate(4.4 4.8) scale(0.65)"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="#fff"/></g>';
    } else if (type === "haha") {
      face = '<circle cx="12" cy="12" r="12" fill="#F7B125"/>' +
        '<path d="M6 8.8 9.6 11 6 13.2M18 8.8 14.4 11 18 13.2" fill="none" stroke="' + FACE_DARK + '" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M5.8 14.2c1 3.6 3.3 5.3 6.2 5.3s5.2-1.7 6.2-5.3c-2 .9-4 1.3-6.2 1.3s-4.2-.4-6.2-1.3z" fill="' + FACE_DARK + '"/>' +
        '<path d="M5.8 14.2c2 .9 4 1.3 6.2 1.3s4.2-.4 6.2-1.3c-.25.95-.62 1.8-1.1 2.55-1.6.42-3.3.62-5.1.62s-3.5-.2-5.1-.62c-.48-.75-.85-1.6-1.1-2.55z" fill="#fff"/>';
    } else if (type === "wow") {
      face = '<circle cx="12" cy="12" r="12" fill="#F7B125"/>' +
        '<path d="M5.6 7.6c.8-1 2.2-1.3 3.4-.8M15 6.8c1.2-.5 2.6-.2 3.4.8" fill="none" stroke="' + FACE_DARK + '" stroke-width="1.5" stroke-linecap="round"/>' +
        '<ellipse cx="8.2" cy="11.4" rx="1.45" ry="1.9" fill="' + FACE_DARK + '"/>' +
        '<ellipse cx="15.8" cy="11.4" rx="1.45" ry="1.9" fill="' + FACE_DARK + '"/>' +
        '<ellipse cx="12" cy="17" rx="1.7" ry="2.15" fill="' + FACE_DARK + '"/>';
    } else if (type === "sad") {
      face = '<circle cx="12" cy="12" r="12" fill="#F7B125"/>' +
        '<path d="M5.8 9.2 10 10.4M18.2 9.2 14 10.4" fill="none" stroke="' + FACE_DARK + '" stroke-width="1.6" stroke-linecap="round"/>' +
        '<ellipse cx="8.2" cy="12.7" rx="1.3" ry="1.6" fill="' + FACE_DARK + '"/>' +
        '<ellipse cx="15.8" cy="12.7" rx="1.3" ry="1.6" fill="' + FACE_DARK + '"/>' +
        '<path d="M7.6 19.4Q12 16.4 16.4 19.4" fill="none" stroke="' + FACE_DARK + '" stroke-width="1.7" stroke-linecap="round"/>' +
        '<path d="M4.7 13.4c.85 1.25 1.3 2.1 1.3 2.85a1.3 1.3 0 1 1-2.6 0c0-.75.45-1.6 1.3-2.85z" fill="#5eb1ef"/>';
    } else if (type === "angry") {
      face = '<defs><linearGradient id="angryGrad" x1="0" y1="0" x2="0" y2="1">' +
        '<stop offset="0" stop-color="#F7B125"/><stop offset="1" stop-color="#E9710F"/></linearGradient></defs>' +
        '<circle cx="12" cy="12" r="12" fill="url(#angryGrad)"/>' +
        '<path d="M5.4 8.4 10.6 10.6M18.6 8.4 13.4 10.6" fill="none" stroke="' + FACE_DARK + '" stroke-width="1.8" stroke-linecap="round"/>' +
        '<ellipse cx="8.4" cy="13.2" rx="1.25" ry="1.55" fill="' + FACE_DARK + '"/>' +
        '<ellipse cx="15.6" cy="13.2" rx="1.25" ry="1.55" fill="' + FACE_DARK + '"/>' +
        '<path d="M8 19.2Q12 16.8 16 19.2" fill="none" stroke="' + FACE_DARK + '" stroke-width="1.7" stroke-linecap="round"/>';
    } else {
      // like — নীল বৃত্তে সাদা থাম্ব
      face = '<circle cx="12" cy="12" r="12" fill="#1b4fb8"/>' +
        '<g transform="translate(4.6 4.4) scale(0.62)"><path d="M1 21h4V9H1v12zm20-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z" fill="#fff"/></g>';
    }
    return '<svg class="reaction-ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" aria-hidden="true">' + face + "</svg>";
  }
  // ধরন অনুযায়ী গোনা রিঅ্যাকশনের সারসংক্ষেপ (সর্বোচ্চ ৩টি আইকন + মোট সংখ্যা)
  function reactionSummaryHtml(counts, total) {
    if (!total) return "";
    var types = Object.keys(counts || {}).filter(function (t) { return counts[t] > 0; });
    types.sort(function (a, b) { return counts[b] - counts[a]; });
    types = types.slice(0, 3);
    var icons = types.map(function (t) { return reactionEmojiHtml(t, 15); }).join("");
    return '<span class="react-icons">' + icons + '</span><span class="react-total">' + esc(bn(total)) + "</span>";
  }
  function paintReactStat(p, span) {
    if (!span) return;
    span.innerHTML = reactionSummaryHtml(p.reactionCounts, p.likeCount);
    span.classList.toggle("hidden", p.likeCount === 0);
  }
  function countsText(p) {
    var parts = [];
    if (p.commentCount) parts.push(bn(p.commentCount) + (p.commentCount === 1 ? " comment" : " comments"));
    if (p.shareCount) parts.push(bn(p.shareCount) + (p.shareCount === 1 ? " share" : " shares"));
    return parts.join(" · ");
  }
  function paintCounts(p, span) {
    if (!span) return;
    var t = countsText(p);
    span.textContent = t;
    span.classList.toggle("hidden", !t);
  }
  // ভিউ-সংখ্যা (v46): শুধু লেখক নিজে দেখে, ভিউ থাকলেই — অন্যের
  // পোস্টে span-টা খালি ও লুকানো থাকে
  function paintViewStat(p, span) {
    if (!span) return;
    var mine = state.me && p.user_id === state.me.id;
    var show = !!mine && (p.viewCount || 0) > 0;
    span.innerHTML = show ? icon("eye", 14) + " " + esc(bn(p.viewCount)) + " " + esc(t("post_views")) : "";
    span.classList.toggle("hidden", !show);
  }
  function refreshStatsVisibility(card) {
    if (!card) return;
    var rs = card.querySelector("[data-react-stat]");
    var cs = card.querySelector("[data-counts]");
    var vs = card.querySelector("[data-view-stat]");
    var stats = card.querySelector("[data-stats]");
    if (!stats) return;
    var any = (rs && !rs.classList.contains("hidden")) || (cs && !cs.classList.contains("hidden")) ||
      (vs && !vs.classList.contains("hidden"));
    stats.classList.toggle("hidden", !any);
  }

  // রিঅ্যাকশন বাছাই পপআপ — একটাই গ্লোবাল এলিমেন্ট, সব বাটন ভাগ করে নেয়।
  // FB-আচরণ: একবার খুললে ল্যাচ হয়ে থাকে — আঙুল/মাউস ছাড়লেও বন্ধ হয় না;
  // রিঅ্যাকশনে ট্যাপ করলে বেছে নিয়ে বন্ধ হয়, বাইরে ট্যাপ করলে না বেছেই বন্ধ হয়।
  var pickerEl = null, pickerCb = null, pickerAnchor = null;
  function ensurePicker() {
    if (pickerEl) return pickerEl;
    pickerEl = el("div", "reaction-picker hidden");
    REACTIONS.forEach(function (r) {
      var b = el("button", "reaction-pick");
      b.type = "button";
      b.innerHTML = reactionEmojiHtml(r.type, 30);
      b.title = r.label;
      b.setAttribute("aria-label", r.label);
      b.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var cb = pickerCb;
        closePicker();
        if (cb) cb(r.type);
      });
      pickerEl.appendChild(b);
    });
    document.body.appendChild(pickerEl);
    return pickerEl;
  }
  function openPicker(anchor, cb) {
    ensurePicker();
    pickerCb = cb; pickerAnchor = anchor;
    pickerEl.classList.remove("hidden");
    var r = anchor.getBoundingClientRect();
    var pw = pickerEl.offsetWidth || 264, ph = pickerEl.offsetHeight || 54;
    var left = Math.min(Math.max(6, r.left), Math.max(6, window.innerWidth - pw - 6));
    var top = r.top - ph - 8;
    if (top < 6) top = Math.min(r.bottom + 8, window.innerHeight - ph - 6);
    pickerEl.style.left = left + "px";
    pickerEl.style.top = top + "px";
  }
  function closePicker() {
    if (pickerEl) pickerEl.classList.add("hidden");
    pickerCb = null; pickerAnchor = null;
  }
  document.addEventListener("pointerdown", function (ev) {
    if (!pickerEl || pickerEl.classList.contains("hidden")) return;
    if (pickerEl.contains(ev.target)) return;
    if (pickerAnchor && (ev.target === pickerAnchor || pickerAnchor.contains(ev.target))) return;
    closePicker();
  });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") closePicker(); });
  window.addEventListener("scroll", function () { closePicker(); }, true);

  // ---------------- পপওভার (পোস্ট ••• / কমেন্ট ••• / মেসেজ ••• / অ্যাটাচ মেনু) ----------------
  // সব পপওভার বন্ধ — বাইরে পয়েন্টার-ডাউন / স্ক্রল / Escape-এ ডাকা হয়
  function hideAllPopovers() {
    document.querySelectorAll(".post-menu-list:not(.hidden)").forEach(function (m) { m.classList.add("hidden"); });
    var am = $("chatAttachMenu");
    if (am) am.classList.add("hidden");
  }
  // পপওভার খুলে fixed অবস্থানে ভিউপোর্টের ভেতরে বসাই — কার্ডের overflow:hidden-এও কাটে না
  function placePopover(list, btn) {
    document.querySelectorAll(".post-menu-list").forEach(function (m) { if (m !== list) m.classList.add("hidden"); });
    list.classList.remove("hidden");
    list.style.position = "fixed";
    list.style.zIndex = "195";
    var r = btn.getBoundingClientRect();
    var w = list.offsetWidth || 190, h = list.offsetHeight || 160;
    var left = Math.min(Math.max(6, r.right - w), Math.max(6, window.innerWidth - w - 6));
    var top = r.bottom + 6;
    if (top + h > window.innerHeight - 6) top = Math.max(6, r.top - h - 6);
    list.style.left = left + "px";
    list.style.top = top + "px";
    list.style.right = "auto";
  }
  function togglePopover(list, btn) {
    if (list.classList.contains("hidden")) placePopover(list, btn);
    else list.classList.add("hidden");
  }
  document.addEventListener("pointerdown", function (ev) {
    if (ev.target.closest(".post-menu-list") || ev.target.closest(".post-menu-btn") ||
        ev.target.closest(".comment-menu-btn") || ev.target.closest(".msg-menu-btn") ||
        ev.target.closest(".chat-attach-wrap") || ev.target.closest("[data-create-btn]") ||
        ev.target.closest(".audience-pill")) return;
    hideAllPopovers();
  });
  window.addEventListener("scroll", function () { hideAllPopovers(); }, true);
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") hideAllPopovers(); });

  // রিঅ্যাকশন বাটনের আচরণ: ক্লিক = টগল, হোভার (ডেস্কটপ) / লং-প্রেস (মোবাইল) = পিকার।
  // পিকার ল্যাচড — ছাড়লেই বন্ধ হয় না; বাইরে ট্যাপ/ক্লিক বা বাছাই করলেই বন্ধ হয়।
  function attachReactionPress(btn, handlers) {
    var hoverTimer = null, pressTimer = null, suppressUntil = 0, longPressed = false;
    btn.addEventListener("pointerenter", function (ev) {
      if (ev.pointerType !== "mouse") return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(function () { openPicker(btn, handlers.onPick); }, 600);
    });
    btn.addEventListener("pointerleave", function () {
      // শুধু টাইমার বাতিল — পিকার খোলা থাকলে ল্যাচডই থাকে (FB-আচরণ)
      clearTimeout(hoverTimer);
      clearTimeout(pressTimer);
    });
    btn.addEventListener("pointerdown", function (ev) {
      if (ev.pointerType === "mouse") return;
      clearTimeout(pressTimer);
      pressTimer = setTimeout(function () {
        longPressed = true; // ছাড়ার মুহূর্ত থেকে suppress — বেশিক্ষণ ধরে রাখলেও পিকার বাঁচে (B3)
        if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) { /* noop */ } }
        openPicker(btn, handlers.onPick);
      }, 400);
    });
    btn.addEventListener("pointerup", function () {
      clearTimeout(pressTimer);
      if (longPressed) { suppressUntil = Date.now() + 800; longPressed = false; }
    });
    btn.addEventListener("pointercancel", function () { clearTimeout(pressTimer); longPressed = false; });
    btn.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
    btn.addEventListener("click", function (ev) {
      // লং-প্রেসের ঠিক পরের ক্লিক গিলে ফেলি — পিকার ল্যাচড থাকে, টগল হয় না
      if (Date.now() < suppressUntil) { ev.preventDefault(); ev.stopPropagation(); return; }
      if (pickerAnchor === btn) closePicker(); // পিকার খোলা থাকলে বাটনে সাধারণ ক্লিকে বন্ধ + টগল
      handlers.onToggle();
    });
  }

  // ---------------- গ্লোবাল স্টেট ----------------
  // লুকানো পোস্ট — শুধু এই ডিভাইসে থাকে (localStorage), সার্ভারে যায় না
  function hiddenPostsKey() { return "ds_hidden_posts_" + (state.me ? state.me.id : "anon"); }
  function loadHiddenPostIds() {
    try {
      var rawStr = localStorage.getItem(hiddenPostsKey());
      if (rawStr === null) {
        // পুরনো (ব্যবহারকারী-বিহীন) কী প্রথম ব্যবহারকারীর জন্য মাইগ্রেট করি
        rawStr = localStorage.getItem("ds_hidden_posts");
        if (rawStr !== null && state.me) {
          localStorage.setItem(hiddenPostsKey(), rawStr);
          localStorage.removeItem("ds_hidden_posts");
        }
      }
      var raw = JSON.parse(rawStr || "[]");
      if (!Array.isArray(raw)) return new Set();
      return new Set(raw.filter(function (x) { return typeof x === "string"; }));
    } catch (e) { return new Set(); }
  }
  var state = {
    user: null,          // auth user
    me: null,            // আমার প্রোফাইল row
    page: "feed",
    profileId: null,     // যে প্রোফাইল দেখা হচ্ছে
    following: new Set(),// যাদের ফলো করি
    myPageIds: new Set(),   // ফলো করা পেজের id (ফিডে তাদের পোস্ট আসে)
    myPageAdminIds: new Set(), // আমি অ্যাডমিন এমন পেজের id (পেজে পোস্ট/মডারেশন)
    friends: new Set(),  // বন্ধুদের id (accepted অনুরোধ অথবা পারস্পরিক ফলো)
    friendReqIn: {},     // আসা pending অনুরোধ: sender_id -> row
    friendReqOut: {},    // পাঠানো pending অনুরোধ: receiver_id -> row
    friendReqById: {},   // সব pending অনুরোধ: id -> row
    followReqIn: {},     // আসা ফলো অনুরোধ (ব্যক্তিগত অ্যাকাউন্ট, v27): requester_id -> row
    followReqOut: {},    // পাঠানো ফলো অনুরোধ: target_id -> row
    followReqById: {},   // সব pending ফলো অনুরোধ: id -> row
    blockedByMe: new Set(), // যাদের আমি ব্লক করেছি
    blockedMe: new Set(),   // যারা আমাকে ব্লক করেছে
    savedPosts: new Set(),  // সংরক্ষিত পোস্টের id
    hiddenPosts: new Set(), // এই ডিভাইসে লুকানো পোস্টের id (enterApp-এ ব্যবহারকারী অনুযায়ী লোড)
    peopleTab: "all",       // মানুষ পেজের সক্রিয় ট্যাব
    profileTab: "posts",    // প্রোফাইল পেজের সক্রিয় সাব-ট্যাব
    presenceTimer: null,
    chatPeer: null,      // খোলা চ্যাটের প্রোফাইল
    chatGroup: null,     // খোলা গ্রুপ চ্যাট (conversations সারি + members)
    chatTimer: null,
    chatChannel: null,
    // সাইট সেটিংস (site_settings টেবিল; migration v11) — লোড না হলে ডিফল্ট
    siteSettings: { site_name: "DigitalSheba", announcement: "", maintenance: "off", signups: "open" },
    adminTab: "dashboard", // অ্যাডমিন প্যানেলের সক্রিয় ট্যাব
  };

  // ---------------- থিম ----------------
  // সংরক্ষিত পছন্দ না থাকলে OS-এর পছন্দ (prefers-color-scheme) থেকে ডিফল্ট নেয়
  function defaultTheme() {
    try {
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) return "dark";
    } catch (e) { /* noop */ }
    return "light";
  }
  function applyTheme(t) {
    if (t === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    var mc = document.getElementById("themeColorMeta");
    if (mc) mc.setAttribute("content", t === "dark" ? "#0a1428" : "#eef2f8");
    $("themeBtn").innerHTML = icon(t === "dark" ? "sun" : "moon", 20);
    var dt = $("darkToggle");
    if (dt) dt.checked = t === "dark";
  }
  applyTheme(localStorage.getItem("ds_theme") || defaultTheme());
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

  // ---------------- ভাষা (i18n) — v5.2 ----------------
  // মূল ইন্টারফেসের সীমিত পরিসর অনুবাদ হয়: অথ স্ক্রিন, মেনু, সেটিংস,
  // টপবার/বটম-নেভ শিরোনাম, কম্পোজার ও পোস্ট অ্যাকশন লেবেল।
  // টোস্ট ও লম্বা লেজের লেখা ইংরেজিতেই থাকে (ইচ্ছাকৃত সীমা)।
  var STRINGS = {
    en: {
      auth_tagline: "Connect with friends and the world around you on DigitalSheba.",
      login: "Log in", create_account: "Create new account", forgot_password: "Forgotten password?",
      email_ph: "Email address", password_ph: "Password",
      already_account: "Already have an account? Log in",
      check_email: "Check your email", back_to_login: "Back to log in",
      terms: "Terms", privacy: "Privacy", standards: "Community Standards",
      wz_name_title: "What's your name?", wz_name_sub: "Enter the name you use in everyday life.",
      wz_dob_title: "What's your date of birth?", wz_gender_title: "What's your gender?",
      wz_email_title: "Email and username",
      wz_email_sub: "You'll use your email to log in. Your username is your unique identity on DigitalSheba.",
      wz_pw_title: "Create a password", wz_pw_sub: "Use at least 6 characters.",
      wz_first_ph: "First name", wz_last_ph: "Last name",
      wz_username_ph: "Username (unique)", wz_username_hint: "Only lowercase a-z, 0-9, underscore (_) and dot (.).",
      wz_next: "Next", wz_back: "Back", wz_create: "Create account", wz_step_of: "Step {n} of 6",
      wz_resend: "Resend email",
      female: "Female", male: "Male", other: "Other",
      home: "Home", friends: "Friends", find_people: "Find people", reels: "Reels", watch: "Watch", groups: "Groups", messages: "Messages",
      notifications: "Notifications", menu: "Menu", create: "Create", search: "Search",
      dark_mode: "Dark mode", view_profile: "View profile",
      install_app: "Install app", install_app_sub: "Add DigitalSheba to your home screen for quick access",
      app_installed: "Installed", install_hint: "Use your browser menu → Add to Home screen",
      push_notifications: "Push notifications", push_on: "On — this device gets push notifications",
      push_off: "Off", push_unsupported: "Not supported in this browser",
      push_blocked: "Blocked — allow notifications in your browser settings",
      push_turn_on: "Turn on", push_turn_off: "Turn off",
      push_subscribed: "Push notifications turned on for this device",
      push_unsubscribed: "Push notifications turned off for this device",
      push_denied: "Notification permission denied",
      notif_prefs_h: "Notification preferences",
      notif_pref_like: "Likes", notif_pref_comment: "Comments",
      notif_pref_follow: "New followers", notif_pref_follow_request: "Follow requests", notif_pref_friend_request: "Friend requests",
      notif_pref_friend_accept: "Friend requests accepted", notif_pref_share: "Shares",
      notif_pref_tag: "Tags", notif_pref_mention: "Mentions",
      notif_pref_story_reaction: "Story reactions", notif_pref_call: "Missed calls",
      notif_pref_saved: "Notification preference saved",
      my_profile: "My profile", news_feed: "News Feed", saved_posts: "Saved posts",
      media_gallery: "Media gallery", memories: "Memories", activity_log: "Activity log",
      settings: "Settings", help_support: "Help and support", log_out: "Log out",
      settings_h: "Settings", accounts_center: "Accounts Center",
      profile_details: "Profile and personal details", password_security: "Password and security",
      your_media_gallery: "Your media gallery", your_account: "Your account",
      edit_profile: "Edit profile", email_l: "Email", name_l: "Name", bio_l: "Bio",
      bio_ph: "Write something about yourself…", save: "Save", change_password: "Change password",
      privacy_h: "Privacy", blocked_list: "Blocked list", hidden_posts: "Hidden posts", show_active: "Show active status",
      read_receipts: "Read receipts", read_receipts_on: "Read receipts turned on",
      read_receipts_off: "Read receipts turned off — people won't see when you've read their messages",
      private_account: "Private account",
      private_account_on: "Your account is now private — only your friends can see your posts",
      private_account_off: "Your account is now public",
      verification_h: "Verification",
      verification_desc: "Verified accounts get a blue tick next to their name. An admin reviews each request.",
      request_verification: "Request verification",
      verification_note_ph: "Why should your account be verified? (optional)",
      verification_pending: "Verification request pending — an admin will review it",
      verification_request_sent: "Verification request sent",
      verification_already_pending: "You already have a pending verification request",
      verification_cancelled: "Verification request cancelled",
      verification_verified_label: "Your account is verified",
      verification_approved: "Verification approved",
      verification_rejected: "Verification request rejected",
      verification_requests_h: "Verification requests",
      verification_none: "No verification requests",
      verification_decided_h: "Decided requests",
      verification_note_label: "Note",
      verification_approve: "Approve",
      verification_reject: "Reject",
      verification_cancel: "Cancel request",
      verification_request_h: "Request verification",
      notif_pref_verification: "Verification decisions",
      notif_pref_birthday: "Birthdays", notif_pref_memory: "Memories",
      notif_pref_event_reminder: "Event reminders",
      notif_pref_ludo_invite: "Ludo invites",
      ask_anonymous: "Anonymous questions",
      ask_inbox: "Anonymous questions",
      ask_title: "Ask anonymously",
      ask_sub: "Your name won't be shown.",
      ask_placeholder: "Ask something…",
      ask_send: "Send",
      ask_sent: "Question sent anonymously!",
      ask_again: "Ask another",
      ask_off: "This person has turned off anonymous questions.",
      ask_not_found: "Profile not found",
      ask_empty: "Write a question first",
      ask_too_long: "Question is too long (max 500 characters)",
      ask_failed: "Couldn't send the question",
      ask_cooldown: "Wait a moment before sending another",
      ask_your_link: "This is your anonymous link — share it anywhere:",
      ask_copy_link: "Copy link",
      ask_link_copied: "Link copied",
      ask_login_btn: "Log in",
      ask_q_label: "Anonymous question",
      ask_no_questions: "No anonymous questions yet — share your link and they'll show up here.",
      ask_answer_ph: "Write your answer…",
      ask_post_answer: "Post answer",
      ask_answered: "Answered",
      ask_view_post: "View post",
      ask_delete: "Delete",
      ask_confirm_delete: "Delete this question?",
      ask_answer_posted: "Answer posted!",
      ask_answer_failed: "Couldn't post the answer",
      ask_answer_empty: "Write an answer first",
      ask_answer_too_long: "Answer is too long (max 1000 characters)",
      ask_deleted: "Question deleted",
      ask_login: "Log in to see your anonymous questions",
      ask_enabled_on: "Anonymous questions on",
      ask_enabled_off: "Anonymous questions off",
      ask_self_note: "This is your own link — others can ask you here.",
      ask_load_more: "Load more questions",
      ludo_cancelled: "This room was cancelled",
      cancelled_label: "Cancelled",
      ludo_load_failed: "Couldn't load Ludo rooms",
      ludo_game_load_failed: "Couldn't load the game",
      you_label: "you",
      kick_player: "Remove",
      player_removed: "Player removed",
      invite_failed: "Couldn't send the invite",
      ludo: "Ludo",
      ludo_tagline: "Play Ludo with your friends — roll a 6 to bring a token out, capture opponents, and bring all 4 tokens home first.",
      ludo_rules_short: "Roll a 6 to leave base · 6, capture or reaching home gives another roll · Three 6s in a row loses the turn · Safe squares can't be captured",
      create_room: "Create room",
      ludo_players: "Players",
      open_rooms: "Open rooms",
      my_games: "My games",
      no_open_rooms: "No open rooms — create one!",
      no_my_games: "You have no games yet.",
      join_game: "Join",
      open_game: "Open",
      waiting_for_players: "Waiting for players…",
      start_game: "Start game",
      game_started: "Game started — Red rolls first!",
      players_needed: "Need at least 2 players to start",
      room_created: "Room created — invite your friends!",
      joined_game: "Joined the game!",
      game_full: "This room is full",
      already_joined: "You're already in this game",
      invite_friends: "Invite friends",
      invite_sent: "Invite sent",
      no_friends_to_invite: "No friends to invite right now",
      your_turn: "Your turn — roll the dice",
      turn_suffix: "'s turn",
      roll_dice: "Roll dice",
      roll_again: "Roll again",
      choose_token: "Choose a token to move",
      no_moves: "No possible move — turn passes",
      need_six: "You need a 6 to bring a token out",
      rolled_six: "Rolled a 6 — roll again!",
      token_captured: "Captured a token — roll again!",
      token_home: "A token reached home!",
      three_sixes: "Three 6s in a row — turn lost",
      game_over: "Game over",
      you_win: "You win!",
      wins_game: "wins the game!",
      rematch: "Rematch",
      leave_game: "Leave game",
      cancel_game: "Cancel room",
      confirm_leave_game: "Leave this game? Your tokens will be removed.",
      confirm_cancel_room: "Cancel this room?",
      audio_rooms: "Audio rooms",
      audio_rooms_tagline: "Live audio rooms — hosts and speakers talk, everyone else listens in.",
      room_title_ph: "Room title…",
      room_title_required: "Give the room a title",
      no_live_rooms: "No live rooms — start one!",
      live_now: "LIVE",
      speakers_label: "Speakers",
      listeners_label: "Listeners",
      listening_label: "Listening",
      host_label: "Host",
      speaker_label: "Speaker",
      promote_to_speaker: "Make speaker",
      demote_to_listener: "Move to listeners",
      end_room: "End room",
      leave_room: "Leave room",
      room_ended: "This room has ended",
      room_not_found: "This audio room no longer exists",
      room_speakers_full: "Already 8 speakers in this room",
      you_are_listening: "You're listening — the host can make you a speaker",
      you_are_speaking: "You're speaking",
      room_joined: "Joined the room",
      room_left: "Left the room",
      confirm_end_room: "End this room for everyone?",
      kick_from_room: "Remove",
      retry_mic: "Tap mic to retry",
      cancel: "Cancel",
      game_cancelled: "Room cancelled",
      left_game: "You left the game",
      ludo_invite: "invited you to play Ludo",
      host_label: "Host",
      waiting_label: "Waiting",
      playing_label: "Playing",
      finished_label: "Finished",
      tokens_home: "home",
      game_not_found: "This Ludo room no longer exists",
      game_changed: "The game changed — reloading",
      ludo_move_failed: "Couldn't make that move — try again",
      audit_verification_reject: "Rejected verification request",
      private_profile_h: "This account is private",
      private_profile_p: "Add them as a friend to see their posts and details.",
      profile_unavailable_h: "This profile isn't available",
      profile_unavailable_p: "You can't view this profile.",
      report_profile: "Report profile", report_profile_q: "Why are you reporting this profile?",
      already_reported: "You already reported this. Our team will review it.",
      follow_requested: "Follow request sent",
      follow_requested_btn: "Requested",
      follow_req_cancelled: "Follow request cancelled",
      follow_req_accepted: "Follow request accepted",
      follow_req_declined: "Follow request declined",
      follow_req_label: "Follow request",
      follow_requests_h: "Follow requests",
      download_photo: "Download photo", photo_downloaded: "Photo downloaded", photo_opened_in_new_tab: "Photo opened in a new tab — you can save it from there",
      copy_text: "Copy text", post_text_copied: "Post text copied", copy_failed: "Couldn't copy the text",
      preferences_h: "Preferences", your_activity_h: "Your activity", help_legal_h: "Help and legal",
      terms_service: "Terms of Service", privacy_policy: "Privacy Policy",
      community_standards: "Community Standards", logout_device: "Log out of this device",
      language: "Language", search_settings_ph: "Search settings…",
      pill: "What's on your mind, {name}?", pill_short: "What's on your mind?",
      new_post: "New post", post: "Post", tag_people: "Tag people", location: "Location",
      feeling: "Feeling/activity", gallery: "Gallery", video: "Video", voice: "Voice", background: "Background",
      public_a: "Public", friends_a: "Friends", only_me: "Only me",
      photo_post: "Photo post", video_post: "Video post", photo_video: "Photo/Video", voice_post: "Voice post", reel_post: "Reel post",
      record_voice: "Record a voice post", voice_recording: "Recording…",
      stop_recording: "Stop", cancel_recording: "Cancel",
      voice_too_long: "Voice posts are up to 5 minutes",
      voice_empty: "Recording was empty",
      voice_media_conflict: "Voice posts work on their own — remove the photo, video or poll first",
      mic_not_supported: "Voice recording isn't supported in this browser",
      mic_denied: "Microphone permission denied — allow microphone access to record a voice post",
      poll: "Poll", add_option: "Add option",
      like: "Like", comment: "Comment", share: "Share",
      send_in_chat: "Send in chat", search_people: "Search people…", send: "Send",
      open_chat: "Open chat", no_people: "No people found", sent_to: "Sent to {name}",
      share_to_group: "Share to a group", search_groups: "Search groups…",
      no_groups: "You're not a member of any group yet", browse_groups: "Browse groups",
      shared_to_group: "Shared to {name}", view_group: "View group",
      pages: "Pages", create_page: "Create page", page_name: "Page name",
      page_category: "Category", page_about: "About this page",
      page_avatar: "Profile photo (optional)", page_cover: "Cover photo (optional)",
      your_pages: "Your pages", pages_you_follow: "Pages you follow",
      discover_pages: "Discover pages", no_pages_yet: "No pages yet",
      no_pages_followed: "You're not following any page yet",
      page_name_required: "Give your page a name",
      page_created: "Page created", page_updated: "Page updated",
      page_deleted: "Page deleted", page_not_found: "Page not found",
      page_followed: "Followed", page_unfollowed: "Unfollowed",
      page_admins: "Page admins", add_admin: "Make admin", remove_admin: "Remove admin",
      admin_added: "Admin added", admin_removed: "Admin removed",
      no_followers_to_add: "No followers to make admin yet",
      edit_page: "Edit page", delete_page: "Delete page", open_page: "Open page",
      delete_page_confirm: "Delete the page \"{name}\"? Its posts, followers and admins will also be removed. This can't be undone.",
      page_no_posts: "No posts on this page yet",
      page_no_photos: "No photos on this page yet",
      insights: "Insights",
      page_insights: "Page insights",
      insights_total_followers: "Total followers",
      insights_new_this_week: "New this week",
      insights_total_views: "Total views",
      insights_total_likes: "Total likes",
      insights_followers_week: "Followers gained per week",
      insights_top_posts: "Top posts",
      insights_no_followers: "No followers yet",
      insights_no_posts: "No posts yet",
      insights_loading: "Loading insights…",
      insights_failed: "Couldn't load insights",
      insights_likes_label: "likes",
      total_pages: "Total pages",
      birthdays: "Birthdays", today: "Today", tomorrow: "Tomorrow",
      turns: "Turns {n}", in_days: "in {n} days", wish: "Wish",
      add_members: "Add members", search_friends: "Search friends…",
      no_friends_to_add: "No friends to add", add: "Add", added: "Added",
      added_to_group: "Added {name} to the group",
      remove_member: "Remove", removed_from_group: "Removed {name} from the group",
      friends_of_friends: "Friends of friends", new_people: "New people",
      load_more: "Load more", loading_more: "Loading…",
      max_photos: "You can add up to {n} photos",
      photos_upload_failed: "Post created, but some photos couldn't be saved",
      hashtag_posts: "{n} posts", posts: "Posts",
      hashtag_empty_h: "No posts yet",
      hashtag_empty_p: "Be the first to post with this hashtag.",
      viewers_tab: "Viewers",
      viewers_summary: "{v} views · {p} people",
      post_views: "views",
      explore: "Explore",
      explore_sub: "Trending posts from the last 7 days",
      explore_photos: "Trending photos",
      explore_top: "Top posts",
      explore_count: "{n} trending posts this week",
      explore_empty_h: "No trending posts yet",
      explore_empty_p: "Posts with the most likes and comments from the last 7 days will show up here.",
      explore_no_photos: "No photos among this week's trending posts.",
      events: "Events",
      create_event: "Create event",
      event_title: "Event title",
      event_desc: "Description",
      event_location: "Location",
      event_start: "Starts",
      event_end: "Ends (optional)",
      event_cover: "Cover photo (optional)",
      events_upcoming: "Upcoming events",
      events_past: "Past events",
      events_empty_h: "No upcoming events",
      events_empty_p: "Be the first to create an event.",
      events_no_past: "No past events.",
      event_attendees: "Attendees",
      event_no_rsvp: "No one has responded yet.",
      rsvp_going: "Going",
      rsvp_interested: "Interested",
      rsvp_not_going: "Not going",
      event_created: "Event created",
      event_updated: "Event updated",
      event_deleted: "Event deleted",
      event_not_found: "Event not found",
      event_title_required: "Give your event a title",
      event_start_required: "Pick a start date and time",
      event_end_after_start: "The end must be after the start",
      event_in_past: "The event cannot start in the past",
      delete_event: "Delete event",
      delete_event_confirm: "Delete this event? This can't be undone.",
      event_created_by: "Created by {name}",
      back_to_events: "Back to Events",
      calendar: "Calendar",
      cal_prev_month: "Previous month",
      cal_next_month: "Next month",
      cal_nothing: "Nothing on this day",
      cal_my_rsvp: "Your RSVP: {status}",
      wd_sun: "Sun", wd_mon: "Mon", wd_tue: "Tue", wd_wed: "Wed",
      wd_thu: "Thu", wd_fri: "Fri", wd_sat: "Sat",
      chat_filter_all: "All", chat_filter_unread: "Unread",
      new_group: "New group", create_group: "Create group",
      group_name_ph: "Group name", group_name_required: "Enter a group name",
      pick_one_friend: "Pick at least one friend",
      group_members: "Members", members_count: "{n} members",
      leave_group: "Leave group", delete_group: "Delete group",
      delete_group_confirm: "Delete this group chat? Messages will be gone for everyone.",
      group_created: "Group created", group_left: "You left the group",
      group_deleted: "Group deleted", group_not_found: "Group not found",
      rename_group: "Rename group", group_renamed: "Group renamed",
      made_admin: "{name} is now an admin", admin_removed: "{name} is no longer an admin",
      chat_settings: "Chat settings", nickname: "Nickname",
      nickname_ph: "Nickname for {name}", nickname_saved: "Nickname saved",
      nickname_removed: "Nickname removed",
      nickname_hint: "Only you see this nickname in this chat.",
      remove_nickname: "Remove nickname",
      member_nicknames: "Nicknames for members",
      chat_color: "Chat colour", chat_color_default: "Default",
      chat_color_hint: "Everyone in this chat sees the same colour.",
      color_saved: "Chat colour updated", color_removed: "Chat colour reset to default",
      group_no_messages: "No messages yet", group_chat: "Group chat",
      group_call: "Group call", group_call_incoming: "Incoming group call",
      group_call_from: "{name} started a group call", join_call: "Join",
      waiting_for_others: "Waiting for others…",
      group_call_full: "Group call is full (max 4 people)",
      group_call_no_members: "No one else is in this group",
      group_call_no_answer: "No one joined the call",
      group_call_failed: "Couldn't start the group call",
      group_call_busy: "You're already in a call",
      in_call_count: "{n} in the call", you_name: "You",
      leave_call: "Leave",
      group_privacy: "Privacy", group_public: "Public", group_private: "Private",
      group_public_opt: "Public — anyone can see and join",
      group_private_opt: "Private — only members can see posts; joining needs admin approval",
      group_name_l: "Group name", group_about_l: "About this group",
      group_rules: "Group rules",
      group_rules_ph: "e.g. Be kind. No spam. No selling.",
      edit_group: "Edit group", group_updated: "Group updated",
      request_to_join: "Request to join", request_sent: "Request sent",
      cancel_request: "Cancel request", request_cancelled: "Request cancelled",
      group_requested: "Join request sent — an admin will review it",
      join_requests: "Join requests", no_join_requests: "No pending join requests",
      approve: "Approve", decline: "Decline",
      request_approved: "Request approved — {name} is now a member",
      request_declined: "Request declined",
      private_group_h: "This is a private group",
      private_group_p: "Only members can see posts and the member list. Send a join request and an admin will review it.",
      notif_pref_group_request: "Group join requests",
      search_in_conv: "Search in conversation…", search_results: "{n} results",
      search_result_one: "1 result",
      search_no_results: "No messages match \"{q}\"",
      typing: "typing…",
      admin_panel: "Admin Panel", dashboard: "Dashboard", users: "Users",
      reports: "Reports", posts_tab: "Posts", site_settings: "Site Settings",
      verify: "Verify", unverify: "Unverify", ban: "Ban", unban: "Unban",
      make_admin: "Make admin", remove_admin: "Remove admin", dismiss: "Dismiss",
      delete_post: "Delete post", view_post: "View post",
      pinned: "Pinned", pin_post: "Pin post", unpin_post: "Unpin post",
      pin_comment: "Pin comment", unpin_comment: "Unpin comment",
      attach_photo: "Attach photo", remove_photo: "Remove photo",
      only_images_allowed: "Only image files are allowed",
      share_location: "Share location", location_shared: "Location shared",
      shared_location: "Shared location", open_in_maps: "Open in Maps",
      location_snippet: "📍 Location",
      location_failed: "Couldn't get your location",
      location_denied: "Location permission denied",
      location_unsupported: "Location isn't supported in this browser",
      stickers: "Stickers", sticker_snippet: "Sticker",
      sticker_pack_faces: "Faces", sticker_pack_hearts: "Hearts", sticker_pack_fun: "Fun",
      sticker_failed: "Couldn't send sticker",
      post_pinned: "Post pinned to your profile", post_unpinned: "Post unpinned",
      comment_pinned: "Comment pinned", comment_unpinned: "Comment unpinned",
      qr_code: "QR code", qr_title: "Profile QR code", qr_scan_hint: "Scan to visit this profile",
      qr_download: "Download PNG", qr_share: "Share", qr_copy_link: "Copy link",
      qr_link_copied: "Profile link copied", qr_downloaded: "QR code downloaded",
      qr_download_failed: "Could not download the QR code", qr_shared: "QR code shared",
      qr_too_long: "Profile link is too long for a QR code",
      save_draft: "Save draft", draft_saved: "Draft saved",
      draft_empty: "Write something first to save a draft",
      schedule_post: "Schedule", schedule_personal_only: "Scheduling is available for personal posts only",
      schedule_title: "Schedule post", schedule_desc: "Your post will appear in the feed at this time.",
      schedule_time_label: "Publish at", schedule_in_past: "Pick a time in the future",
      post_scheduled: "Post scheduled", posted_now: "Post published",
      drafts_scheduled: "Drafts & scheduled", drafts_title: "Drafts & scheduled posts",
      drafts_section: "Drafts", scheduled_section: "Scheduled posts",
      no_drafts: "No drafts yet", no_scheduled: "No scheduled posts",
      resume: "Resume", delete_btn: "Delete", delete_draft_confirm: "Delete this draft?",
      draft_deleted: "Draft deleted", draft_photo: "Photo post", draft_video: "Video post", draft_voice: "Voice post",
      post_now: "Post now", edit_time: "Change time", time_updated: "Time updated",
      cancel_scheduled_confirm: "Cancel this scheduled post?", scheduled_cancelled: "Scheduled post cancelled",
      account_suspended: "Account suspended",
      account_suspended_text: "Your account has been suspended by an admin. If you think this is a mistake, please contact the site owner.",
      under_maintenance: "Under maintenance",
      under_maintenance_text: "The site is temporarily down for maintenance. Please check back soon.",
      total_users: "Total users", total_posts: "Total posts",
      total_comments: "Total comments", total_groups: "Total groups",
      total_stories: "Total stories", total_reports: "Total reports",
      open_reports: "Open reports",
      admin_only: "Admins only", role_admin: "Admin", role_super_admin: "Super Admin",
      banned_label: "Banned", delete_all_content: "Delete all content",
      delete_group: "Delete group", open_group: "Open",
      site_name: "Site name", announcement: "Announcement",
      announcement_ph: "Shown at the top of everyone's feed",
      maintenance_mode: "Maintenance mode", signups_label: "New signups",
      settings_saved: "Saved", settings_note: "Maintenance mode blocks everyone except admins. Turning signups off hides the signup form for new visitors; existing users can still log in.",
      signups_closed: "Signups are closed",
      signups_closed_text: "New account creation is temporarily closed. Please come back later.",
      reported_by: "Reported by {name}",
      stories_tab: "Stories", delete_story: "Delete story", photo_story: "Photo story",
      story_audience: "Story audience", story_aud_public: "Public", story_aud_friends: "Friends", story_aud_only_me: "Only me",
      story_post: "Post story", story_composer_title: "Your story",
      story_reply_ph: "Reply to story…", story_reply_sent: "Reply sent",
      story_seen_by: "Seen by {n}", story_reacted: "reacted to your story",
      add_poll: "Add a poll", poll_question_ph: "Ask something…",
      poll_option_ph: "Option {n}", poll_add_option: "Add option",
      remove_option: "Remove option",
      poll_question_required: "Add a question for your poll",
      poll_need_options: "Add at least 2 options",
      poll_voted: "You already voted", poll_your_vote: "Your vote",
      poll_votes: "{n} votes", poll_vote_failed: "Couldn't save your vote", poll_vote_final: "Your vote is final — it can't be changed", retry_btn: "Retry",
      add_status: "add status...", status_title: "Your status", status_label: "Status (shows in the bubble above your photo)", status_ph: "add status...", clear_status: "Clear status", status_saved: "Status saved", status_cleared: "Status cleared",
      highlights: "Highlights", new_highlight: "New", highlight_title_ph: "Highlight title…",
      create_highlight: "Create highlight", add_to_highlight: "Add to highlight",
      new_highlight_title: "New highlight", create_and_add: "Create & add",
      highlight_created: "Highlight created", story_added_to_highlight: "Story added to highlight",
      already_in_highlight: "This story is already in that highlight",
      remove_from_highlight: "Remove from highlight", delete_highlight: "Delete highlight",
      highlight_deleted: "Highlight deleted", removed_from_highlight: "Removed from highlight",
      select_stories: "Choose stories", no_stories_yet: "No stories yet — post a story first",
      highlight_title_required: "Give the highlight a title",
      confirm_delete_highlight: "Delete this highlight? The stories themselves will stay.",
      highlight_empty: "No stories in this highlight",
      highlight_full: "This highlight already has 100 stories",
      albums: "Albums", all_photos: "All photos", new_album: "New album",
      create_album: "Create album", album_title: "Album title",
      album_title_ph: "Album title…", album_desc: "Description",
      album_desc_ph: "What's in this album? (optional)",
      album_privacy: "Who can see this album",
      album_created: "Album created", album_updated: "Album updated",
      album_deleted: "Album deleted", delete_album: "Delete album",
      edit_album: "Edit album", album_photos: "Photos",
      add_photos: "Add photos", my_photos: "My photos",
      upload_photos: "Upload photos", photos_selected: "{n} photos selected",
      album_empty: "No albums yet — create your first one",
      album_no_photos: "No photos in this album yet",
      no_photos_yet: "No photos yet — upload some or post photos first",
      select_photos: "Choose photos to add",
      album_title_required: "Give the album a title",
      photos_added_to_album: "Photos added to album",
      photo_added_to_album: "Photo added to album",
      already_in_album: "That photo is already in this album",
      set_as_cover: "Set as cover", cover_updated: "Album cover updated",
      remove_from_album: "Remove from album",
      removed_from_album: "Removed from album",
      confirm_delete_album: "Delete this album? The photos themselves will stay.",
      album_full: "This album already has 200 photos",
      photos_count: "{n} photos",
      edit_user: "Edit user", edit_btn: "Edit",
      username_l: "Username", city_l: "City", work_l: "Work",
      education_l: "Education", website_l: "Website", cancel_btn: "Cancel",
      name_required: "Name can't be empty",
      username_invalid: "Username can only use lowercase letters, numbers, _ and . (3–24 characters)",
      username_taken: "This username is already taken",
      delete_account: "Delete account", account_deleted: "Account deleted",
      your_data_h: "Your data",
      download_my_data: "Download my data", download_btn: "Download",
      download_data_desc: "Get a copy of your profile, posts, comments and friends list as a JSON file.",
      data_downloading: "Preparing your download…",
      data_downloaded: "Your data has been downloaded",
      data_download_failed: "Couldn't prepare your data download",
      delete_account_warn: "This permanently deletes your profile, posts, comments, messages, photos, stories, groups, pages and everything else tied to your account. This can't be undone.",
      delete_account_download_first: "Want to keep a copy? Download your data first.",
      delete_account_type_username: "To confirm, type your username:",
      delete_account_username_mismatch: "Username didn't match — deletion cancelled",
      delete_account_superadmin_warn: "You are a super admin — deleting your account also removes your admin access.",
      delete_account_deleting: "Deleting your account…",
      delete_account_done: "Your account and all your data have been deleted.",
      delete_account_done_sub: "You will now be signed out.",
      delete_account_failed: "Couldn't delete your account",
      account_gone: "Account no longer exists",
      account_gone_text: "This account was deleted by an admin. If you think this is a mistake, please contact the site owner.",
      admin_view_readonly: "Admin view — read only",
      total_messages: "Total messages", back_btn: "Back",
      audit_log: "Audit Log", audit_empty_h: "No audit entries yet",
      audit_empty_p: "Admin actions will appear here.",
      storage_usage: "Storage usage",
      storage_used_of: "{used} of {total} used",
      storage_files: "{n} files",
      storage_images: "Images", storage_videos: "Videos", storage_other: "Other files",
      storage_upload_limit: "Upload limit",
      storage_bucket_limit: "Bucket limit: {limit} per file",
      storage_no_bucket_limit: "No per-file bucket limit set",
      storage_platform_cap: "Supabase free plan caps any single upload at 50 MB",
      storage_load_failed: "Couldn't load storage usage",
      audit_user_ban: "Banned user", audit_user_unban: "Unbanned user",
      audit_verify: "Verified user", audit_unverify: "Removed verification",
      audit_role_change: "Changed role", audit_profile_edit: "Edited profile",
      audit_content_delete: "Deleted all content", audit_account_delete: "Deleted account",
      audit_settings_change: "Changed site setting", audit_post_delete: "Deleted post",
      audit_story_delete: "Deleted story", audit_group_delete: "Deleted group",
      audit_page_delete: "Deleted page", audit_report_dismiss: "Dismissed report",
      see_friendship: "See friendship", friendship: "Friendship",
      friends_since: "Friends since {date}",
      mutual_friends: "Mutual friends", posts_together: "Posts together",
      shared_groups: "Groups in common", shared_events: "Events in common",
      friendship_not_friends: "Not friends yet",
      friendship_not_friends_text: "You can see a friendship page only for people you're friends with.",
      no_mutual_friends: "No mutual friends yet",
      no_posts_together: "No posts tagging each other yet",
      no_shared_groups: "No groups in common",
      no_shared_events: "No events in common",
    },
    bn: {
      auth_tagline: "DigitalSheba-তে বন্ধুদের এবং আপনার আশেপাশের মানুষের সাথে যুক্ত থাকুন।",
      login: "লগ ইন", create_account: "নতুন অ্যাকাউন্ট তৈরি করুন", forgot_password: "পাসওয়ার্ড ভুলে গেছেন?",
      email_ph: "ইমেইল ঠিকানা", password_ph: "পাসওয়ার্ড",
      already_account: "ইতিমধ্যে একটি অ্যাকাউন্ট আছে? লগ ইন করুন",
      check_email: "আপনার ইমেইল দেখুন", back_to_login: "লগ ইনে ফিরে যান",
      terms: "শর্তাবলী", privacy: "গোপনীয়তা", standards: "কমিউনিটি স্ট্যান্ডার্ড",
      wz_name_title: "আপনার নাম কী?", wz_name_sub: "দৈনন্দিন জীবনে যে নামটি ব্যবহার করেন, সেটি লিখুন।",
      wz_dob_title: "আপনার জন্ম তারিখ কী?", wz_gender_title: "আপনার লিঙ্গ কী?",
      wz_email_title: "ইমেইল ও ব্যবহারকারীর নাম",
      wz_email_sub: "লগ ইন করতে আপনার ইমেইল লাগবে। ব্যবহারকারীর নামটি DigitalSheba-তে আপনার অনন্য পরিচয়।",
      wz_pw_title: "একটি পাসওয়ার্ড তৈরি করুন", wz_pw_sub: "কমপক্ষে ৬টি অক্ষর ব্যবহার করুন।",
      wz_first_ph: "নামের প্রথম অংশ", wz_last_ph: "নামের শেষ অংশ",
      wz_username_ph: "ব্যবহারকারীর নাম (অনন্য)", wz_username_hint: "শুধু ছোট হাতের a-z, 0-9, আন্ডারস্কোর (_) ও ডট (.) ব্যবহার করুন।",
      wz_next: "পরবর্তী", wz_back: "পেছনে", wz_create: "অ্যাকাউন্ট তৈরি করুন", wz_step_of: "ধাপ {n} (মোট ৬টি)",
      wz_resend: "আবার ইমেইল পাঠান",
      female: "মহিলা", male: "পুরুষ", other: "অন্যান্য",
      home: "হোম", friends: "বন্ধুরা", find_people: "মানুষ খুঁজুন", reels: "রিলস", watch: "ওয়াচ", groups: "গ্রুপ", messages: "বার্তা",
      notifications: "বিজ্ঞপ্তি", menu: "মেনু", create: "তৈরি করুন", search: "খুঁজুন",
      dark_mode: "ডার্ক মোড", view_profile: "প্রোফাইল দেখুন",
      install_app: "অ্যাপ ইনস্টল করুন", install_app_sub: "দ্রুত ব্যবহারের জন্য DigitalSheba হোম স্ক্রিনে যোগ করুন",
      app_installed: "ইনস্টল করা আছে", install_hint: "ব্রাউজারের মেনু থেকে Add to Home screen বেছে নিন",
      push_notifications: "পুশ নোটিফিকেশন", push_on: "চালু — এই ডিভাইসে পুশ নোটিফিকেশন আসবে",
      push_off: "বন্ধ", push_unsupported: "এই ব্রাউজারে সমর্থিত নয়",
      push_blocked: "ব্লক করা — ব্রাউজার সেটিংসে নোটিফিকেশন অনুমতি দিন",
      push_turn_on: "চালু করুন", push_turn_off: "বন্ধ করুন",
      push_subscribed: "এই ডিভাইসে পুশ নোটিফিকেশন চালু হয়েছে",
      push_unsubscribed: "এই ডিভাইসে পুশ নোটিফিকেশন বন্ধ হয়েছে",
      push_denied: "নোটিফিকেশনের অনুমতি দেওয়া হয়নি",
      notif_prefs_h: "নোটিফিকেশন পছন্দ",
      notif_pref_like: "লাইক", notif_pref_comment: "কমেন্ট",
      notif_pref_follow: "নতুন ফলোয়ার", notif_pref_follow_request: "ফলো অনুরোধ", notif_pref_friend_request: "বন্ধুত্বের অনুরোধ",
      notif_pref_friend_accept: "বন্ধুত্বের অনুরোধ গৃহীত", notif_pref_share: "শেয়ার",
      notif_pref_tag: "ট্যাগ", notif_pref_mention: "মেনশন",
      notif_pref_story_reaction: "স্টোরিতে রিঅ্যাকশন", notif_pref_call: "মিসড কল",
      notif_pref_saved: "নোটিফিকেশন পছন্দ সংরক্ষিত হয়েছে",
      my_profile: "আমার প্রোফাইল", news_feed: "নিউজ ফিড", saved_posts: "সংরক্ষিত পোস্ট",
      media_gallery: "মিডিয়া গ্যালারি", memories: "স্মৃতি", activity_log: "কার্যকলাপের লগ",
      settings: "সেটিংস", help_support: "সাহায্য ও সহায়তা", log_out: "লগ আউট",
      settings_h: "সেটিংস", accounts_center: "অ্যাকাউন্ট সেন্টার",
      profile_details: "প্রোফাইল ও ব্যক্তিগত বিবরণ", password_security: "পাসওয়ার্ড ও নিরাপত্তা",
      your_media_gallery: "আপনার মিডিয়া গ্যালারি", your_account: "আপনার অ্যাকাউন্ট",
      edit_profile: "প্রোফাইল সম্পাদনা করুন", email_l: "ইমেইল", name_l: "নাম", bio_l: "বায়ো",
      bio_ph: "নিজের সম্পর্কে কিছু লিখুন…", save: "সংরক্ষণ করুন", change_password: "পাসওয়ার্ড পরিবর্তন করুন",
      privacy_h: "গোপনীয়তা", blocked_list: "ব্লক করা তালিকা", hidden_posts: "লুকানো পোস্ট", show_active: "সক্রিয় অবস্থা দেখান",
      read_receipts: "রিড রিসিট", read_receipts_on: "রিড রিসিট চালু হয়েছে",
      read_receipts_off: "রিড রিসিট বন্ধ — আপনার মেসেজ পড়েছেন কিনা আর কেউ দেখবে না",
      private_account: "ব্যক্তিগত অ্যাকাউন্ট",
      private_account_on: "আপনার অ্যাকাউন্ট এখন ব্যক্তিগত — শুধু আপনার বন্ধুরাই আপনার পোস্ট দেখতে পারবে",
      private_account_off: "আপনার অ্যাকাউন্ট এখন সর্বজনীন",
      verification_h: "যাচাইকরণ",
      verification_desc: "যাচাইকৃত অ্যাকাউন্টের নামের পাশে নীল টিক থাকে। প্রতিটি অনুরোধ অ্যাডমিন দেখেন।",
      request_verification: "যাচাইয়ের অনুরোধ করুন",
      verification_note_ph: "আপনার অ্যাকাউন্ট কেন যাচাই করা উচিত? (ঐচ্ছিক)",
      verification_pending: "যাচাইয়ের অনুরোধ অপেক্ষমাণ — অ্যাডমিন দেখবেন",
      verification_request_sent: "যাচাইয়ের অনুরোধ পাঠানো হয়েছে",
      verification_already_pending: "আপনার একটি অনুরোধ ইতিমধ্যে অপেক্ষমাণ আছে",
      verification_cancelled: "যাচাইয়ের অনুরোধ বাতিল করা হয়েছে",
      verification_verified_label: "আপনার অ্যাকাউন্ট যাচাইকৃত",
      verification_approved: "যাচাই অনুমোদিত হয়েছে",
      verification_rejected: "যাচাইয়ের অনুরোধ প্রত্যাখ্যান করা হয়েছে",
      verification_requests_h: "যাচাইয়ের অনুরোধ",
      verification_none: "কোনো যাচাইয়ের অনুরোধ নেই",
      verification_decided_h: "নিষ্পত্তি হওয়া অনুরোধ",
      verification_note_label: "নোট",
      verification_approve: "অনুমোদন করুন",
      verification_reject: "প্রত্যাখ্যান করুন",
      verification_cancel: "অনুরোধ বাতিল করুন",
      verification_request_h: "যাচাইয়ের অনুরোধ",
      notif_pref_verification: "যাচাইয়ের সিদ্ধান্ত",
      notif_pref_birthday: "জন্মদিন", notif_pref_memory: "স্মৃতি",
      notif_pref_event_reminder: "ইভেন্টের মনে করিয়ে দেওয়া",
      notif_pref_ludo_invite: "লুডু আমন্ত্রণ",
      ask_anonymous: "বেনামে প্রশ্ন",
      ask_inbox: "বেনামে প্রশ্ন",
      ask_title: "বেনামে প্রশ্ন করুন",
      ask_sub: "আপনার নাম দেখানো হবে না।",
      ask_placeholder: "কিছু জিজ্ঞাসা করুন…",
      ask_send: "পাঠান",
      ask_sent: "প্রশ্নটি বেনামে পাঠানো হয়েছে!",
      ask_again: "আরেকটি প্রশ্ন করুন",
      ask_off: "এই ব্যক্তি বেনামে প্রশ্ন বন্ধ করে দিয়েছেন।",
      ask_not_found: "প্রোফাইল পাওয়া যায়নি",
      ask_empty: "আগে একটি প্রশ্ন লিখুন",
      ask_too_long: "প্রশ্নটি অনেক বড় (সর্বোচ্চ ৫০০ অক্ষর)",
      ask_failed: "প্রশ্নটি পাঠানো যায়নি",
      ask_cooldown: "আরেকটি পাঠানোর আগে একটু অপেক্ষা করুন",
      ask_your_link: "এটি আপনার বেনামে প্রশ্নের লিংক — যেকোনো জায়গায় শেয়ার করুন:",
      ask_copy_link: "লিংক কপি করুন",
      ask_link_copied: "লিংক কপি হয়েছে",
      ask_login_btn: "লগ ইন করুন",
      ask_q_label: "বেনামে প্রশ্ন",
      ask_no_questions: "এখনো কোনো বেনামে প্রশ্ন আসেনি — আপনার লিংক শেয়ার করুন, এখানে দেখাবে।",
      ask_answer_ph: "আপনার উত্তর লিখুন…",
      ask_post_answer: "উত্তর পোস্ট করুন",
      ask_answered: "উত্তর দেওয়া হয়েছে",
      ask_view_post: "পোস্ট দেখুন",
      ask_delete: "মুছুন",
      ask_confirm_delete: "এই প্রশ্নটি মুছে ফেলবেন?",
      ask_answer_posted: "উত্তর পোস্ট হয়েছে!",
      ask_answer_failed: "উত্তর পোস্ট করা যায়নি",
      ask_answer_empty: "আগে একটি উত্তর লিখুন",
      ask_answer_too_long: "উত্তরটি অনেক বড় (সর্বোচ্চ ১০০০ অক্ষর)",
      ask_deleted: "প্রশ্নটি মোছা হয়েছে",
      ask_login: "বেনামে প্রশ্ন দেখতে লগ ইন করুন",
      ask_enabled_on: "বেনামে প্রশ্ন চালু হয়েছে",
      ask_enabled_off: "বেনামে প্রশ্ন বন্ধ হয়েছে",
      ask_self_note: "এটি আপনার নিজের লিংক — অন্যরা এখানে আপনাকে প্রশ্ন করতে পারবে।",
      ask_load_more: "আরও প্রশ্ন দেখুন",
      ludo_cancelled: "এই রুমটি বাতিল হয়েছে",
      cancelled_label: "বাতিল",
      ludo_load_failed: "লুডু রুম লোড করা যায়নি",
      ludo_game_load_failed: "গেমটি লোড করা যায়নি",
      you_label: "আপনি",
      kick_player: "সরান",
      player_removed: "খেলোয়াড় সরানো হয়েছে",
      invite_failed: "আমন্ত্রণ পাঠানো যায়নি",
      ludo: "লুডু",
      ludo_tagline: "বন্ধুদের সাথে লুডু খেলুন — ৬ পড়লে গুটি বের হয়, প্রতিপক্ষের গুটি খেলে ফেলা যায়, আর ৪ গুটি সবার আগে ঘরে পৌঁছালেই জয়।",
      ludo_rules_short: "বের হতে ৬ লাগে · ৬, গুটি খেলে ফেলা বা ঘরে পৌঁছালে আবার চাল · পরপর তিনবার ৬ পড়লে চাল বাতিল · নিরাপদ ঘরে গুটি খাওয়া যায় না",
      create_room: "রুম তৈরি করুন",
      ludo_players: "খেলোয়াড়",
      open_rooms: "খোলা রুম",
      my_games: "আমার গেম",
      no_open_rooms: "কোনো খোলা রুম নেই — একটা তৈরি করুন!",
      no_my_games: "আপনার এখনো কোনো গেম নেই।",
      join_game: "যোগ দিন",
      open_game: "খুলুন",
      waiting_for_players: "খেলোয়াড়দের অপেক্ষায়…",
      start_game: "গেম শুরু করুন",
      game_started: "গেম শুরু — প্রথমে লালের চাল!",
      players_needed: "শুরু করতে কমপক্ষে ২ জন খেলোয়াড় লাগবে",
      room_created: "রুম তৈরি হয়েছে — বন্ধুদের আমন্ত্রণ জানান!",
      joined_game: "গেমে যোগ দিয়েছেন!",
      game_full: "এই রুম ভরা",
      already_joined: "আপনি ইতিমধ্যে এই গেমে আছেন",
      invite_friends: "বন্ধুদের আমন্ত্রণ জানান",
      invite_sent: "আমন্ত্রণ পাঠানো হয়েছে",
      no_friends_to_invite: "এই মুহূর্তে আমন্ত্রণ জানানোর মতো বন্ধু নেই",
      your_turn: "আপনার চাল — ছক্কা ফেলুন",
      turn_suffix: " এর চাল",
      roll_dice: "ছক্কা ফেলুন",
      roll_again: "আবার ফেলুন",
      choose_token: "সরাতে একটি গুটি বেছে নিন",
      no_moves: "কোনো চাল সম্ভব নয় — চাল চলে গেল",
      need_six: "গুটি বের করতে ৬ লাগবে",
      rolled_six: "৬ পড়েছে — আবার ফেলুন!",
      token_captured: "প্রতিপক্ষের গুটি খেলেন — আবার ফেলুন!",
      token_home: "একটি গুটি ঘরে পৌঁছেছে!",
      three_sixes: "পরপর তিনবার ৬ — চাল হারালেন",
      game_over: "গেম শেষ",
      you_win: "আপনি জিতেছেন!",
      wins_game: "গেম জিতেছে!",
      rematch: "আবার খেলুন",
      leave_game: "গেম ছাড়ুন",
      cancel_game: "রুম বাতিল করুন",
      confirm_leave_game: "এই গেম ছেড়ে যাবেন? আপনার গুটিগুলো সরে যাবে।",
      confirm_cancel_room: "এই রুম বাতিল করবেন?",
      audio_rooms: "অডিও রুম",
      audio_rooms_tagline: "লাইভ অডিও রুম — হোস্ট আর স্পিকাররা কথা বলেন, বাকিরা শোনেন।",
      room_title_ph: "রুমের নাম…",
      room_title_required: "রুমের একটা নাম দিন",
      no_live_rooms: "কোনো লাইভ রুম নেই — একটা শুরু করুন!",
      live_now: "লাইভ",
      speakers_label: "স্পিকার",
      listeners_label: "শ্রোতা",
      listening_label: "শুনছেন",
      host_label: "হোস্ট",
      speaker_label: "স্পিকার",
      promote_to_speaker: "স্পিকার করুন",
      demote_to_listener: "শ্রোতায় পাঠান",
      end_room: "রুম শেষ করুন",
      leave_room: "রুম ছাড়ুন",
      room_ended: "এই রুম শেষ হয়ে গেছে",
      room_not_found: "এই অডিও রুম আর নেই",
      room_speakers_full: "এই রুমে ইতিমধ্যে ৮ জন স্পিকার আছেন",
      you_are_listening: "আপনি শুনছেন — হোস্ট আপনাকে স্পিকার করতে পারবেন",
      you_are_speaking: "আপনি বলছেন",
      room_joined: "রুমে যোগ দিয়েছেন",
      room_left: "রুম ছেড়েছেন",
      confirm_end_room: "সবার জন্য এই রুম শেষ করবেন?",
      kick_from_room: "সরান",
      retry_mic: "আবার মাইক চালু করুন",
      cancel: "বাতিল",
      game_cancelled: "রুম বাতিল হয়েছে",
      left_game: "আপনি গেম ছেড়েছেন",
      ludo_invite: "লুডু খেলতে আমন্ত্রণ জানিয়েছে",
      host_label: "হোস্ট",
      waiting_label: "অপেক্ষা",
      playing_label: "চলছে",
      finished_label: "শেষ",
      tokens_home: "ঘরে",
      game_not_found: "এই লুডু রুম আর নেই",
      game_changed: "গেম বদলে গেছে — আবার লোড হচ্ছে",
      ludo_move_failed: "চাল দেওয়া যায়নি — আবার চেষ্টা করুন",
      audit_verification_reject: "যাচাইয়ের অনুরোধ প্রত্যাখ্যান",
      private_profile_h: "এই অ্যাকাউন্টটি ব্যক্তিগত",
      private_profile_p: "এই অ্যাকাউন্টের পোস্ট ও বিবরণ দেখতে বন্ধু হিসেবে যোগ করুন।",
      profile_unavailable_h: "এই প্রোফাইলটি পাওয়া যাচ্ছে না",
      profile_unavailable_p: "আপনি এই প্রোফাইলটি দেখতে পারবেন না।",
      report_profile: "প্রোফাইল রিপোর্ট করুন", report_profile_q: "কেন এই প্রোফাইলটি রিপোর্ট করছেন?",
      already_reported: "আপনি ইতিমধ্যে এটি রিপোর্ট করেছেন। আমাদের টিম দেখবে।",
      follow_requested: "ফলো অনুরোধ পাঠানো হয়েছে",
      follow_requested_btn: "অনুরোধ হয়েছে",
      follow_req_cancelled: "ফলো অনুরোধ বাতিল করা হয়েছে",
      follow_req_accepted: "ফলো অনুরোধ গৃহীত হয়েছে",
      follow_req_declined: "ফলো অনুরোধ প্রত্যাখ্যান করা হয়েছে",
      follow_req_label: "ফলো অনুরোধ",
      follow_requests_h: "ফলো অনুরোধ",
      download_photo: "ছবি ডাউনলোড করুন", photo_downloaded: "ছবি ডাউনলোড হয়েছে", photo_opened_in_new_tab: "ছবি নতুন ট্যাবে খোলা হয়েছে — সেখান থেকে সংরক্ষণ করুন",
      copy_text: "লেখা কপি করুন", post_text_copied: "পোস্টের লেখা কপি হয়েছে", copy_failed: "লেখা কপি করা যায়নি",
      preferences_h: "পছন্দসমূহ", your_activity_h: "আপনার কার্যকলাপ", help_legal_h: "সাহায্য ও আইনি বিষয়",
      terms_service: "পরিষেবার শর্তাবলী", privacy_policy: "গোপনীয়তা নীতি",
      community_standards: "কমিউনিটি স্ট্যান্ডার্ড", logout_device: "এই ডিভাইস থেকে লগ আউট করুন",
      language: "ভাষা", search_settings_ph: "সেটিংস খুঁজুন…",
      pill: "আপনার মনে কী আছে, {name}?", pill_short: "আপনার মনে কী আছে?",
      new_post: "নতুন পোস্ট", post: "পোস্ট", tag_people: "মানুষদের ট্যাগ করুন", location: "অবস্থান",
      feeling: "অনুভূতি/কার্যকলাপ", gallery: "গ্যালারি", video: "ভিডিও", voice: "ভয়েস", background: "ব্যাকগ্রাউন্ড",
      public_a: "সর্বজনীন", friends_a: "বন্ধুরা", only_me: "শুধু আমি",
      photo_post: "ছবির পোস্ট", video_post: "ভিডিও পোস্ট", photo_video: "ছবি/ভিডিও", voice_post: "ভয়েস পোস্ট", reel_post: "রিল পোস্ট",
      record_voice: "ভয়েস পোস্ট রেকর্ড করুন", voice_recording: "রেকর্ড হচ্ছে…",
      stop_recording: "থামান", cancel_recording: "বাতিল",
      voice_too_long: "ভয়েস পোস্ট সর্বোচ্চ ৫ মিনিট",
      voice_empty: "রেকর্ডিং খালি ছিল",
      voice_media_conflict: "ভয়েস পোস্ট একাই হয় — আগে ছবি, ভিডিও বা পোল সরান",
      mic_not_supported: "এই ব্রাউজারে ভয়েস রেকর্ডিং সমর্থিত নয়",
      mic_denied: "মাইক্রোফোনের অনুমতি দেওয়া হয়নি — ভয়েস পোস্ট রেকর্ড করতে মাইক্রোফোনের অনুমতি দিন",
      poll: "পোল", add_option: "অপশন যোগ করুন",
      like: "পছন্দ", comment: "মন্তব্য", share: "শেয়ার",
      send_in_chat: "চ্যাটে পাঠান", search_people: "মানুষ খুঁজুন…", send: "পাঠান",
      open_chat: "চ্যাট খুলুন", no_people: "কাউকে পাওয়া যায়নি", sent_to: "{name}-কে পাঠানো হয়েছে",
      share_to_group: "গ্রুপে শেয়ার করুন", search_groups: "গ্রুপ খুঁজুন…",
      no_groups: "আপনি এখনো কোনো গ্রুপের সদস্য নন", browse_groups: "গ্রুপ দেখুন",
      shared_to_group: "{name} গ্রুপে শেয়ার হয়েছে", view_group: "গ্রুপ দেখুন",
      pages: "পেজ", create_page: "পেজ তৈরি করুন", page_name: "পেজের নাম",
      page_category: "বিভাগ", page_about: "এই পেজ সম্পর্কে",
      page_avatar: "প্রোফাইল ছবি (ঐচ্ছিক)", page_cover: "কভার ছবি (ঐচ্ছিক)",
      your_pages: "আপনার পেজ", pages_you_follow: "আপনি ফলো করেন এমন পেজ",
      discover_pages: "পেজ খুঁজুন", no_pages_yet: "এখনো কোনো পেজ নেই",
      no_pages_followed: "আপনি এখনো কোনো পেজ ফলো করেন না",
      page_name_required: "পেজের একটি নাম দিন",
      page_created: "পেজ তৈরি হয়েছে", page_updated: "পেজ হালনাগাদ হয়েছে",
      page_deleted: "পেজ মোছা হয়েছে", page_not_found: "পেজ পাওয়া যায়নি",
      page_followed: "ফলো করা হয়েছে", page_unfollowed: "আনফলো করা হয়েছে",
      page_admins: "পেজ অ্যাডমিন", add_admin: "অ্যাডমিন করুন", remove_admin: "অ্যাডমিন সরান",
      admin_added: "অ্যাডমিন যোগ হয়েছে", admin_removed: "অ্যাডমিন সরানো হয়েছে",
      no_followers_to_add: "অ্যাডমিন করার মতো কোনো ফলোয়ার এখনো নেই",
      edit_page: "পেজ সম্পাদনা", delete_page: "পেজ মুছুন", open_page: "পেজ খুলুন",
      delete_page_confirm: "\"{name}\" পেজটি মুছে ফেলবেন? এর পোস্ট, ফলোয়ার ও অ্যাডমিনরাও মুছে যাবে। এটি আর ফেরানো যাবে না।",
      page_no_posts: "এই পেজে এখনো কোনো পোস্ট নেই",
      page_no_photos: "এই পেজে এখনো কোনো ছবি নেই",
      insights: "ইনসাইটস",
      page_insights: "পেজ ইনসাইটস",
      insights_total_followers: "মোট ফলোয়ার",
      insights_new_this_week: "এই সপ্তাহে নতুন",
      insights_total_views: "মোট ভিউ",
      insights_total_likes: "মোট লাইক",
      insights_followers_week: "প্রতি সপ্তাহে নতুন ফলোয়ার",
      insights_top_posts: "সেরা পোস্ট",
      insights_no_followers: "এখনো কোনো ফলোয়ার নেই",
      insights_no_posts: "এখনো কোনো পোস্ট নেই",
      insights_loading: "ইনসাইটস লোড হচ্ছে…",
      insights_failed: "ইনসাইটস লোড করা যায়নি",
      insights_likes_label: "লাইক",
      total_pages: "মোট পেজ",
      birthdays: "জন্মদিন", today: "আজ", tomorrow: "আগামীকাল",
      turns: "{n} বছর পূর্ণ হবে", in_days: "{n} দিন পর", wish: "শুভেচ্ছা",
      add_members: "সদস্য যোগ করুন", search_friends: "বন্ধু খুঁজুন…",
      no_friends_to_add: "যোগ করার মতো কোনো বন্ধু নেই", add: "যোগ করুন", added: "যোগ হয়েছে",
      added_to_group: "{name}-কে গ্রুপে যোগ করা হয়েছে",
      friends_of_friends: "বন্ধুদের বন্ধুরা", new_people: "নতুন মানুষ",
      remove_member: "সরান", removed_from_group: "{name}-কে গ্রুপ থেকে সরানো হয়েছে",
      load_more: "আরও দেখুন", loading_more: "লোড হচ্ছে…",
      max_photos: "সর্বোচ্চ {n}টি ছবি যোগ করা যাবে",
      photos_upload_failed: "পোস্ট হয়েছে, তবে কিছু ছবি সংরক্ষণ করা যায়নি",
      hashtag_posts: "{n}টি পোস্ট", posts: "পোস্ট",
      hashtag_empty_h: "এখনো কোনো পোস্ট নেই",
      hashtag_empty_p: "এই হ্যাশট্যাগ দিয়ে প্রথম পোস্ট করুন।",
      viewers_tab: "দর্শক",
      viewers_summary: "{v}টি ভিউ · {p} জন",
      post_views: "ভিউ",
      explore: "এক্সপ্লোর",
      explore_sub: "গত ৭ দিনের জনপ্রিয় পোস্ট",
      explore_photos: "জনপ্রিয় ছবি",
      explore_top: "সেরা পোস্ট",
      explore_count: "এই সপ্তাহে {n}টি জনপ্রিয় পোস্ট",
      explore_empty_h: "এখনো কোনো জনপ্রিয় পোস্ট নেই",
      explore_empty_p: "গত ৭ দিনের সবচেয়ে বেশি লাইক ও কমেন্ট পাওয়া পোস্ট এখানে দেখা যাবে।",
      explore_no_photos: "এই সপ্তাহের জনপ্রিয় পোস্টে কোনো ছবি নেই।",
      events: "ইভেন্ট",
      create_event: "ইভেন্ট তৈরি করুন",
      event_title: "ইভেন্টের নাম",
      event_desc: "বিবরণ",
      event_location: "স্থান",
      event_start: "শুরু",
      event_end: "শেষ (ঐচ্ছিক)",
      event_cover: "কভার ছবি (ঐচ্ছিক)",
      events_upcoming: "আসন্ন ইভেন্ট",
      events_past: "আগের ইভেন্ট",
      events_empty_h: "কোনো আসন্ন ইভেন্ট নেই",
      events_empty_p: "প্রথম ইভেন্টটি তৈরি করুন।",
      events_no_past: "আগের কোনো ইভেন্ট নেই।",
      event_attendees: "অংশগ্রহণকারী",
      event_no_rsvp: "এখনো কেউ সাড়া দেয়নি।",
      rsvp_going: "যাবো",
      rsvp_interested: "আগ্রহী",
      rsvp_not_going: "যাবো না",
      event_created: "ইভেন্ট তৈরি হয়েছে",
      event_updated: "ইভেন্ট আপডেট হয়েছে",
      event_deleted: "ইভেন্ট মোছা হয়েছে",
      event_not_found: "ইভেন্ট পাওয়া যায়নি",
      event_title_required: "ইভেন্টের একটি নাম দিন",
      event_start_required: "শুরুর তারিখ ও সময় দিন",
      event_end_after_start: "শেষের সময় শুরুর পরে হতে হবে",
      event_in_past: "ইভেন্ট অতীতে শুরু হতে পারে না",
      delete_event: "ইভেন্ট মুছুন",
      delete_event_confirm: "এই ইভেন্টটি মুছবেন? এটি আর ফেরানো যাবে না।",
      event_created_by: "{name} তৈরি করেছেন",
      back_to_events: "ইভেন্টে ফিরে যান",
      calendar: "ক্যালেন্ডার",
      cal_prev_month: "আগের মাস",
      cal_next_month: "পরের মাস",
      cal_nothing: "এই দিনে কিছু নেই",
      cal_my_rsvp: "আপনার সাড়া: {status}",
      wd_sun: "রবি", wd_mon: "সোম", wd_tue: "মঙ্গল", wd_wed: "বুধ",
      wd_thu: "বৃহ", wd_fri: "শুক্র", wd_sat: "শনি",
      chat_filter_all: "সব", chat_filter_unread: "অপঠিত",
      new_group: "নতুন গ্রুপ", create_group: "গ্রুপ তৈরি করুন",
      group_name_ph: "গ্রুপের নাম", group_name_required: "গ্রুপের নাম লিখুন",
      pick_one_friend: "কমপক্ষে একজন বন্ধু বেছে নিন",
      group_members: "সদস্য", members_count: "{n} জন সদস্য",
      leave_group: "গ্রুপ ছাড়ুন", delete_group: "গ্রুপ মুছে ফেলুন",
      delete_group_confirm: "এই গ্রুপ চ্যাটটি মুছে ফেলবেন? সবার জন্য বার্তাগুলো চলে যাবে।",
      group_created: "গ্রুপ তৈরি হয়েছে", group_left: "আপনি গ্রুপ ছেড়েছেন",
      group_deleted: "গ্রুপ মুছে ফেলা হয়েছে", group_not_found: "গ্রুপ পাওয়া যায়নি",
      rename_group: "নাম বদলান", group_renamed: "গ্রুপের নাম বদলানো হয়েছে",
      made_admin: "{name} এখন অ্যাডমিন", admin_removed: "{name} আর অ্যাডমিন নন",
      chat_settings: "চ্যাট সেটিংস", nickname: "ডাকনাম",
      nickname_ph: "{name}-এর জন্য ডাকনাম", nickname_saved: "ডাকনাম সংরক্ষণ করা হয়েছে",
      nickname_removed: "ডাকনাম মুছে ফেলা হয়েছে",
      nickname_hint: "এই ডাকনাম শুধু আপনি এই চ্যাটে দেখবেন।",
      remove_nickname: "ডাকনাম মুছুন",
      member_nicknames: "সদস্যদের ডাকনাম",
      chat_color: "চ্যাটের রং", chat_color_default: "ডিফল্ট",
      chat_color_hint: "এই চ্যাটের সবাই একই রং দেখে।",
      color_saved: "চ্যাটের রং বদলানো হয়েছে", color_removed: "চ্যাটের রং ডিফল্টে ফিরেছে",
      group_no_messages: "এখনো কোনো বার্তা নেই", group_chat: "গ্রুপ চ্যাট",
      group_call: "গ্রুপ কল", group_call_incoming: "গ্রুপ কল আসছে",
      group_call_from: "{name} গ্রুপ কল শুরু করেছে", join_call: "যোগ দিন",
      waiting_for_others: "অন্যদের জন্য অপেক্ষা করছি…",
      group_call_full: "গ্রুপ কল পূর্ণ (সর্বোচ্চ ৪ জন)",
      group_call_no_members: "এই গ্রুপে আর কেউ নেই",
      group_call_no_answer: "কেউ কলে যোগ দেয়নি",
      group_call_failed: "গ্রুপ কল শুরু করা যায়নি",
      group_call_busy: "আপনি ইতিমধ্যে একটি কলে আছেন",
      in_call_count: "কলে {n} জন", you_name: "আপনি",
      leave_call: "ছেড়ে যান",
      group_privacy: "গোপনীয়তা", group_public: "সর্বজনীন", group_private: "ব্যক্তিগত",
      group_public_opt: "সর্বজনীন — যে কেউ দেখতে ও যোগ দিতে পারে",
      group_private_opt: "ব্যক্তিগত — শুধু সদস্যরা পোস্ট দেখতে পারে; যোগ দিতে অ্যাডমিনের অনুমোদন লাগে",
      group_name_l: "গ্রুপের নাম", group_about_l: "এই গ্রুপ সম্পর্কে",
      group_rules: "গ্রুপের নিয়ম",
      group_rules_ph: "যেমন: সদয় হোন। স্প্যাম নয়। বিক্রি নয়।",
      edit_group: "গ্রুপ সম্পাদনা করুন", group_updated: "গ্রুপ হালনাগাদ হয়েছে",
      request_to_join: "যোগ দেওয়ার অনুরোধ পাঠান", request_sent: "অনুরোধ পাঠানো হয়েছে",
      cancel_request: "অনুরোধ বাতিল করুন", request_cancelled: "অনুরোধ বাতিল হয়েছে",
      group_requested: "যোগদানের অনুরোধ পাঠানো হয়েছে — অ্যাডমিন দেখবেন",
      join_requests: "যোগদানের অনুরোধ", no_join_requests: "কোনো মুলতুবি যোগদানের অনুরোধ নেই",
      approve: "অনুমোদন করুন", decline: "প্রত্যাখ্যান করুন",
      request_approved: "অনুরোধ অনুমোদিত হয়েছে — {name} এখন সদস্য",
      request_declined: "অনুরোধ প্রত্যাখ্যান করা হয়েছে",
      private_group_h: "এটি একটি ব্যক্তিগত গ্রুপ",
      private_group_p: "শুধু সদস্যরাই পোস্ট ও সদস্যদের তালিকা দেখতে পারে। যোগদানের অনুরোধ পাঠান, অ্যাডমিন দেখবেন।",
      notif_pref_group_request: "গ্রুপে যোগদানের অনুরোধ",
      search_in_conv: "কথোপকথনে খুঁজুন…", search_results: "{n}টি ফলাফল",
      search_result_one: "১টি ফলাফল",
      search_no_results: "\"{q}\" এর সাথে মেলে এমন কোনো বার্তা নেই",
      typing: "টাইপ করছে…",
      admin_panel: "অ্যাডমিন প্যানেল", dashboard: "ড্যাশবোর্ড", users: "ব্যবহারকারীরা",
      reports: "রিপোর্ট", posts_tab: "পোস্টসমূহ", site_settings: "সাইট সেটিংস",
      verify: "যাচাই করুন", unverify: "যাচাই তুলুন", ban: "নিষিদ্ধ করুন", unban: "নিষেধাজ্ঞা তুলুন",
      make_admin: "অ্যাডমিন করুন", remove_admin: "অ্যাডমিন সরান", dismiss: "খারিজ করুন",
      delete_post: "পোস্ট মুছুন", view_post: "পোস্ট দেখুন",
      pinned: "পিন করা", pin_post: "পোস্ট পিন করুন", unpin_post: "পিন খুলুন",
      pin_comment: "মন্তব্য পিন করুন", unpin_comment: "মন্তব্যের পিন খুলুন",
      attach_photo: "ছবি যোগ করুন", remove_photo: "ছবি সরান",
      only_images_allowed: "শুধু ছবির ফাইল দেওয়া যায়",
      share_location: "অবস্থান শেয়ার করুন", location_shared: "অবস্থান শেয়ার করা হয়েছে",
      shared_location: "শেয়ার করা অবস্থান", open_in_maps: "ম্যাপে খুলুন",
      location_snippet: "📍 অবস্থান",
      location_failed: "আপনার অবস্থান পাওয়া যায়নি",
      location_denied: "অবস্থানের অনুমতি দেওয়া হয়নি",
      location_unsupported: "এই ব্রাউজারে অবস্থান সমর্থিত নয়",
      stickers: "স্টিকার", sticker_snippet: "স্টিকার",
      sticker_pack_faces: "মুখ", sticker_pack_hearts: "ভালোবাসা", sticker_pack_fun: "মজা",
      sticker_failed: "স্টিকার পাঠানো যায়নি",
      post_pinned: "পোস্ট আপনার প্রোফাইলে পিন করা হয়েছে", post_unpinned: "পোস্টের পিন খোলা হয়েছে",
      comment_pinned: "মন্তব্য পিন করা হয়েছে", comment_unpinned: "মন্তব্যের পিন খোলা হয়েছে",
      qr_code: "কিউআর কোড", qr_title: "প্রোফাইলের কিউআর কোড", qr_scan_hint: "প্রোফাইলটি দেখতে স্ক্যান করুন",
      qr_download: "PNG ডাউনলোড", qr_share: "শেয়ার", qr_copy_link: "লিংক কপি করুন",
      qr_link_copied: "প্রোফাইলের লিংক কপি হয়েছে", qr_downloaded: "কিউআর কোড ডাউনলোড হয়েছে",
      qr_download_failed: "কিউআর কোড ডাউনলোড করা যায়নি", qr_shared: "কিউআর কোড শেয়ার হয়েছে",
      qr_too_long: "প্রোফাইলের লিংক কিউআর কোডের জন্য অনেক লম্বা",
      save_draft: "ড্রাফট সংরক্ষণ করুন", draft_saved: "ড্রাফট সংরক্ষণ করা হয়েছে",
      draft_empty: "ড্রাফট সংরক্ষণ করতে প্রথমে কিছু লিখুন",
      schedule_post: "সময় নির্ধারণ করুন", schedule_personal_only: "শুধু ব্যক্তিগত পোস্টের সময় নির্ধারণ করা যায়",
      schedule_title: "পোস্টের সময় নির্ধারণ করুন", schedule_desc: "এই সময়ে আপনার পোস্ট ফিডে দেখা যাবে।",
      schedule_time_label: "প্রকাশের সময়", schedule_in_past: "ভবিষ্যতের একটি সময় বেছে নিন",
      post_scheduled: "পোস্ট নির্ধারণ করা হয়েছে", posted_now: "পোস্ট প্রকাশিত হয়েছে",
      drafts_scheduled: "ড্রাফট ও নির্ধারিত পোস্ট", drafts_title: "ড্রাফট ও নির্ধারিত পোস্ট",
      drafts_section: "ড্রাফট", scheduled_section: "নির্ধারিত পোস্ট",
      no_drafts: "এখনো কোনো ড্রাফট নেই", no_scheduled: "কোনো নির্ধারিত পোস্ট নেই",
      resume: "চালিয়ে যান", delete_btn: "মুছুন", delete_draft_confirm: "এই ড্রাফটটি মুছবেন?",
      draft_deleted: "ড্রাফট মোছা হয়েছে", draft_photo: "ছবির পোস্ট", draft_video: "ভিডিও পোস্ট", draft_voice: "ভয়েস পোস্ট",
      post_now: "এখনই পোস্ট করুন", edit_time: "সময় বদলান", time_updated: "সময় আপডেট করা হয়েছে",
      cancel_scheduled_confirm: "এই নির্ধারিত পোস্টটি বাতিল করবেন?", scheduled_cancelled: "নির্ধারিত পোস্ট বাতিল করা হয়েছে",
      account_suspended: "অ্যাকাউন্ট স্থগিত",
      account_suspended_text: "একজন অ্যাডমিন আপনার অ্যাকাউন্ট স্থগিত করেছেন। ভুল মনে হলে অনুগ্রহ করে সাইটের মালিকের সাথে যোগাযোগ করুন।",
      under_maintenance: "রক্ষণাবেক্ষণ চলছে",
      under_maintenance_text: "সাইটে সাময়িক রক্ষণাবেক্ষণ চলছে। অনুগ্রহ করে কিছুক্ষণ পরে আবার আসুন।",
      total_users: "মোট ব্যবহারকারী", total_posts: "মোট পোস্ট",
      total_comments: "মোট মন্তব্য", total_groups: "মোট গ্রুপ",
      total_stories: "মোট স্টোরি", total_reports: "মোট রিপোর্ট",
      open_reports: "খোলা রিপোর্ট",
      admin_only: "শুধু অ্যাডমিনদের জন্য", role_admin: "অ্যাডমিন", role_super_admin: "সুপার অ্যাডমিন",
      banned_label: "নিষিদ্ধ", delete_all_content: "সব কন্টেন্ট মুছুন",
      delete_group: "গ্রুপ মুছুন", open_group: "খুলুন",
      site_name: "সাইটের নাম", announcement: "ঘোষণা",
      announcement_ph: "সবার ফিডের উপরে দেখানো হবে",
      maintenance_mode: "রক্ষণাবেক্ষণ মোড", signups_label: "নতুন সাইনআপ",
      settings_saved: "সংরক্ষিত হয়েছে", settings_note: "রক্ষণাবেক্ষণ মোড অ্যাডমিন ছাড়া সবাইকে আটকে দেয়। সাইনআপ বন্ধ করলে নতুন দর্শনার্থীদের জন্য সাইনআপ ফর্ম লুকিয়ে যায়; পুরনো ব্যবহারকারীরা লগ ইন করতে পারবেন।",
      signups_closed: "সাইনআপ বন্ধ আছে",
      signups_closed_text: "নতুন অ্যাকাউন্ট খোলা সাময়িকভাবে বন্ধ আছে। অনুগ্রহ করে পরে আবার আসুন।",
      reported_by: "{name} রিপোর্ট করেছেন",
      stories_tab: "স্টোরি", delete_story: "স্টোরি মুছুন", photo_story: "ছবির স্টোরি",
      story_audience: "স্টোরির দর্শক", story_aud_public: "সবাই", story_aud_friends: "বন্ধুরা", story_aud_only_me: "শুধু আমি",
      story_post: "স্টোরি দিন", story_composer_title: "আপনার স্টোরি",
      story_reply_ph: "স্টোরিতে উত্তর দিন…", story_reply_sent: "উত্তর পাঠানো হয়েছে",
      story_seen_by: "{n} জন দেখেছে", story_reacted: "আপনার স্টোরিতে প্রতিক্রিয়া দিয়েছে",
      add_poll: "পোল যোগ করুন", poll_question_ph: "কিছু জিজ্ঞেস করুন…",
      poll_option_ph: "অপশন {n}", poll_add_option: "অপশন যোগ করুন",
      remove_option: "অপশন সরান",
      poll_question_required: "পোলের জন্য একটি প্রশ্ন দিন",
      poll_need_options: "কমপক্ষে ২টি অপশন দিন",
      poll_voted: "আপনি আগেই ভোট দিয়েছেন", poll_your_vote: "আপনার ভোট",
      poll_votes: "{n} ভোট", poll_vote_failed: "আপনার ভোট সংরক্ষণ করা যায়নি", poll_vote_final: "ভোট চূড়ান্ত — পরে বদলানো যাবে না", retry_btn: "আবার চেষ্টা",
      add_status: "স্ট্যাটাস যোগ করুন...", status_title: "আপনার স্ট্যাটাস", status_label: "স্ট্যাটাস (ছবির উপরের বাবলে দেখাবে)", status_ph: "স্ট্যাটাস যোগ করুন...", clear_status: "স্ট্যাটাস মুছুন", status_saved: "স্ট্যাটাস সংরক্ষিত হয়েছে", status_cleared: "স্ট্যাটাস মোছা হয়েছে",
      highlights: "হাইলাইট", new_highlight: "নতুন", highlight_title_ph: "হাইলাইটের নাম…",
      create_highlight: "হাইলাইট তৈরি করুন", add_to_highlight: "হাইলাইটে যোগ করুন",
      new_highlight_title: "নতুন হাইলাইট", create_and_add: "তৈরি করে যোগ করুন",
      highlight_created: "হাইলাইট তৈরি হয়েছে", story_added_to_highlight: "স্টোরি হাইলাইটে যোগ হয়েছে",
      already_in_highlight: "এই স্টোরিটি ওই হাইলাইটে আগেই আছে",
      remove_from_highlight: "হাইলাইট থেকে সরান", delete_highlight: "হাইলাইট মুছুন",
      highlight_deleted: "হাইলাইট মোছা হয়েছে", removed_from_highlight: "হাইলাইট থেকে সরানো হয়েছে",
      select_stories: "স্টোরি বেছে নিন", no_stories_yet: "এখনো কোনো স্টোরি নেই — আগে একটি স্টোরি দিন",
      highlight_title_required: "হাইলাইটের একটি নাম দিন",
      confirm_delete_highlight: "এই হাইলাইটটি মুছবেন? স্টোরিগুলো থেকে যাবে।",
      highlight_empty: "এই হাইলাইটে কোনো স্টোরি নেই",
      highlight_full: "এই হাইলাইটে ১০০টি স্টোরি হয়ে গেছে",
      albums: "অ্যালবাম", all_photos: "সব ছবি", new_album: "নতুন অ্যালবাম",
      create_album: "অ্যালবাম তৈরি করুন", album_title: "অ্যালবামের নাম",
      album_title_ph: "অ্যালবামের নাম…", album_desc: "বিবরণ",
      album_desc_ph: "এই অ্যালবামে কী আছে? (ঐচ্ছিক)",
      album_privacy: "কে এই অ্যালবাম দেখতে পারবে",
      album_created: "অ্যালবাম তৈরি হয়েছে", album_updated: "অ্যালবাম হালনাগাদ হয়েছে",
      album_deleted: "অ্যালবাম মোছা হয়েছে", delete_album: "অ্যালবাম মুছুন",
      edit_album: "অ্যালবাম সম্পাদনা", album_photos: "ছবি",
      add_photos: "ছবি যোগ করুন", my_photos: "আমার ছবি",
      upload_photos: "ছবি আপলোড করুন", photos_selected: "{n}টি ছবি বাছা হয়েছে",
      album_empty: "এখনো কোনো অ্যালবাম নেই — প্রথমটি তৈরি করুন",
      album_no_photos: "এই অ্যালবামে এখনো কোনো ছবি নেই",
      no_photos_yet: "এখনো কোনো ছবি নেই — কিছু আপলোড করুন বা ছবিসহ পোস্ট দিন",
      select_photos: "যোগ করার ছবি বেছে নিন",
      album_title_required: "অ্যালবামের একটি নাম দিন",
      photos_added_to_album: "ছবি অ্যালবামে যোগ হয়েছে",
      photo_added_to_album: "ছবি অ্যালবামে যোগ হয়েছে",
      already_in_album: "এই ছবিটি ওই অ্যালবামে আগেই আছে",
      set_as_cover: "কভার করুন", cover_updated: "অ্যালবামের কভার বদলানো হয়েছে",
      remove_from_album: "অ্যালবাম থেকে সরান",
      removed_from_album: "অ্যালবাম থেকে সরানো হয়েছে",
      confirm_delete_album: "এই অ্যালবামটি মুছবেন? ছবিগুলো থেকে যাবে।",
      album_full: "এই অ্যালবামে ২০০টি ছবি হয়ে গেছে",
      photos_count: "{n}টি ছবি",
      edit_user: "ব্যবহারকারী সম্পাদনা", edit_btn: "সম্পাদনা",
      username_l: "ব্যবহারকারীর নাম", city_l: "শহর", work_l: "কাজ",
      education_l: "শিক্ষা", website_l: "ওয়েবসাইট", cancel_btn: "বাতিল",
      name_required: "নাম খালি রাখা যাবে না",
      username_invalid: "ব্যবহারকারীর নামে শুধু ছোট হাতের অক্ষর, সংখ্যা, _ ও . চলবে (৩–২৪ অক্ষর)",
      username_taken: "এই ব্যবহারকারীর নামটি ইতিমধ্যে ব্যবহৃত হয়েছে",
      delete_account: "অ্যাকাউন্ট মুছুন", account_deleted: "অ্যাকাউন্ট মোছা হয়েছে",
      your_data_h: "আপনার ডেটা",
      download_my_data: "আমার ডেটা ডাউনলোড করুন", download_btn: "ডাউনলোড",
      download_data_desc: "আপনার প্রোফাইল, পোস্ট, কমেন্ট ও বন্ধুদের তালিকার একটি কপি JSON ফাইল হিসেবে নিন।",
      data_downloading: "ডাউনলোড তৈরি হচ্ছে…",
      data_downloaded: "আপনার ডেটা ডাউনলোড হয়েছে",
      data_download_failed: "ডেটা ডাউনলোড তৈরি করা যায়নি",
      delete_account_warn: "এতে আপনার প্রোফাইল, পোস্ট, কমেন্ট, মেসেজ, ছবি, স্টোরি, গ্রুপ, পেজসহ অ্যাকাউন্টের সাথে যুক্ত সবকিছু স্থায়ীভাবে মুছে যাবে। এটি আর ফেরানো যাবে না।",
      delete_account_download_first: "কপি রাখতে চান? আগে আপনার ডেটা ডাউনলোড করুন।",
      delete_account_type_username: "নিশ্চিত করতে আপনার ব্যবহারকারীর নাম লিখুন:",
      delete_account_username_mismatch: "ব্যবহারকারীর নাম মেলেনি — মোছা বাতিল হয়েছে",
      delete_account_superadmin_warn: "আপনি একজন সুপার অ্যাডমিন — অ্যাকাউন্ট মুছলে আপনার অ্যাডমিন ক্ষমতাও চলে যাবে।",
      delete_account_deleting: "আপনার অ্যাকাউন্ট মোছা হচ্ছে…",
      delete_account_done: "আপনার অ্যাকাউন্ট ও সব ডেটা মুছে ফেলা হয়েছে।",
      delete_account_done_sub: "এখন আপনাকে সাইন আউট করা হবে।",
      delete_account_failed: "আপনার অ্যাকাউন্ট মোছা যায়নি",
      account_gone: "অ্যাকাউন্টটি আর নেই",
      account_gone_text: "একজন অ্যাডমিন এই অ্যাকাউন্টটি মুছে দিয়েছেন। ভুল মনে হলে অনুগ্রহ করে সাইটের মালিকের সাথে যোগাযোগ করুন।",
      admin_view_readonly: "অ্যাডমিন ভিউ — শুধু পড়ার জন্য",
      total_messages: "মোট বার্তা", back_btn: "পেছনে",
      audit_log: "অডিট লগ", audit_empty_h: "এখনো কোনো অডিট এন্ট্রি নেই",
      audit_empty_p: "অ্যাডমিনের কাজগুলো এখানে দেখা যাবে।",
      storage_usage: "স্টোরেজ ব্যবহার",
      storage_used_of: "{used} / {total} ব্যবহৃত",
      storage_files: "{n}টি ফাইল",
      storage_images: "ছবি", storage_videos: "ভিডিও", storage_other: "অন্যান্য ফাইল",
      storage_upload_limit: "আপলোড সীমা",
      storage_bucket_limit: "বাকেট সীমা: ফাইলপ্রতি {limit}",
      storage_no_bucket_limit: "বাকেটে ফাইলপ্রতি কোনো সীমা নির্ধারণ করা নেই",
      storage_platform_cap: "Supabase ফ্রি প্ল্যানে একবারে সর্বোচ্চ 50 MB আপলোড করা যায়",
      storage_load_failed: "স্টোরেজ ব্যবহার লোড করা যায়নি",
      audit_user_ban: "ব্যবহারকারী নিষিদ্ধ", audit_user_unban: "নিষেধাজ্ঞা তোলা",
      audit_verify: "ব্যবহারকারী যাচাই", audit_unverify: "যাচাই তোলা",
      audit_role_change: "ভূমিকা বদল", audit_profile_edit: "প্রোফাইল সম্পাদনা",
      audit_content_delete: "সব কন্টেন্ট মোছা", audit_account_delete: "অ্যাকাউন্ট মোছা",
      audit_settings_change: "সাইট সেটিং বদল", audit_post_delete: "পোস্ট মোছা",
      audit_story_delete: "স্টোরি মোছা", audit_group_delete: "গ্রুপ মোছা",
      audit_page_delete: "পেজ মোছা", audit_report_dismiss: "রিপোর্ট খারিজ",
      see_friendship: "বন্ধুত্ব দেখুন", friendship: "বন্ধুত্ব",
      friends_since: "{date} থেকে বন্ধু",
      mutual_friends: "পারস্পরিক বন্ধু", posts_together: "একসাথে পোস্ট",
      shared_groups: "ভাগ করা গ্রুপ", shared_events: "ভাগ করা ইভেন্ট",
      friendship_not_friends: "এখনো বন্ধু নন",
      friendship_not_friends_text: "শুধু বন্ধুদের সঙ্গেই বন্ধুত্বের পেজ দেখা যায়।",
      no_mutual_friends: "এখনো কোনো পারস্পরিক বন্ধু নেই",
      no_posts_together: "একে অপরকে ট্যাগ করা কোনো পোস্ট এখনো নেই",
      no_shared_groups: "ভাগ করা কোনো গ্রুপ নেই",
      no_shared_events: "ভাগ করা কোনো ইভেন্ট নেই",
    },
  };
  var lang = "en";
  try { lang = localStorage.getItem("ds_lang") || "en"; } catch (e) { /* noop */ }
  if (lang !== "bn") lang = "en";
  function t(key) {
    return (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.en[key] || key;
  }
  function paintPillText() {
    if (!state.me) return;
    var firstName = (state.me.name || "").trim().split(/\s+/)[0];
    if (firstName) $("composerPill").textContent = t("pill").replace("{name}", firstName);
  }
  function applyLang() {
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      el.textContent = t(el.getAttribute("data-i18n"));
    });
    document.querySelectorAll("[data-i18n-ph]").forEach(function (el) {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-ph")));
    });
    document.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      el.setAttribute("title", t(el.getAttribute("data-i18n-title")));
    });
    document.documentElement.lang = lang === "bn" ? "bn" : "en";
    var sel = $("langSelect");
    if (sel && sel.value !== lang) sel.value = lang;
    paintPillText();
    // ইতিমধ্যে রেন্ডার হওয়া পোস্ট অ্যাকশন লেবেলগুলোও সঙ্গে সঙ্গে বদলাই
    document.querySelectorAll("[data-act-label]").forEach(function (b) {
      var sp = b.querySelector("span");
      if (sp) sp.textContent = t(b.getAttribute("data-act-label"));
    });
    document.querySelectorAll("[data-like-btn]").forEach(function (b) {
      if (b.classList.contains("reacted")) return;
      var sp = b.querySelector("span");
      if (sp) sp.textContent = t("like");
    });
    if (typeof wizRender === "function" && wzState) wizRender();
  }
  function setLang(code) {
    lang = code === "bn" ? "bn" : "en";
    try { localStorage.setItem("ds_lang", lang); } catch (e) { /* noop */ }
    applyLang();
    if (typeof updateInstallUI === "function") updateInstallUI();
    if (typeof paintPushStateText === "function") paintPushStateText();
  }
  var langSelEl = $("langSelect");
  if (langSelEl) langSelEl.addEventListener("change", function () { setLang(this.value); });
  applyLang();

  // ---------------- PWA (v7.4) — install prompt + service worker ----------------
  // Service worker: registers only on http(s); jsdom / file:// have no
  // navigator.serviceWorker, so boot is unaffected there.
  if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) {
    window.addEventListener("load", function () {
      try {
        navigator.serviceWorker.register("sw.js").catch(function () { /* offline-first is best-effort */ });
      } catch (e) { /* noop */ }
    });
  }
  var deferredInstallPrompt = null;
  var pwaInstalled = false; // set when the browser fires appinstalled (this session only)
  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return true;
    } catch (e) { /* noop */ }
    return !!window.navigator.standalone;
  }
  // Settings row + feed banner always reflect the real state — never a dead button:
  // installed → "Installed", prompt available → working Install button,
  // otherwise (iOS Safari, desktop Firefox, …) → honest browser-menu hint.
  function updateInstallUI() {
    var btn = $("installAppBtn"), stateEl = $("installAppState"), banner = $("installBanner");
    if (!btn || !stateEl || !banner) return;
    if (isStandalone() || pwaInstalled) {
      btn.classList.add("hidden");
      stateEl.textContent = t("app_installed");
      banner.classList.add("hidden");
      return;
    }
    if (deferredInstallPrompt) {
      btn.classList.remove("hidden");
      stateEl.textContent = t("install_app_sub");
      var dismissed = false;
      try { dismissed = !!localStorage.getItem("ds_install_dismissed"); } catch (e) { /* noop */ }
      banner.classList.toggle("hidden", dismissed);
      return;
    }
    btn.classList.add("hidden");
    stateEl.textContent = t("install_hint");
    banner.classList.add("hidden");
  }
  function onBeforeInstallPrompt(ev) {
    ev.preventDefault();
    deferredInstallPrompt = ev;
    updateInstallUI();
  }
  window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  window.addEventListener("appinstalled", function () {
    deferredInstallPrompt = null;
    pwaInstalled = true;
    try { localStorage.removeItem("ds_install_dismissed"); } catch (e) { /* noop */ }
    updateInstallUI();
  });
  async function promptInstall() {
    if (!deferredInstallPrompt) return;
    var ev = deferredInstallPrompt;
    deferredInstallPrompt = null;
    updateInstallUI(); // hide the buttons while the native prompt is up
    try {
      ev.prompt();
      var choice = await ev.userChoice;
      if (choice && choice.outcome === "accepted") toast(t("app_installed"));
      else updateInstallUI(); // declined: fall back to the browser-menu hint
    } catch (e) { updateInstallUI(); }
  }
  $("installAppBtn").addEventListener("click", promptInstall);
  $("installBannerBtn").addEventListener("click", promptInstall);
  $("installBannerClose").addEventListener("click", function () {
    try { localStorage.setItem("ds_install_dismissed", "1"); } catch (e) { /* noop */ }
    $("installBanner").classList.add("hidden");
  });
  updateInstallUI();

  // ---------------- পুশ নোটিফিকেশন (v8.1) ----------------
  // Web Push: Settings → "Push notifications" subscribes THIS device via the
  // service worker; the subscription (endpoint + p256dh/auth keys) is saved
  // in push_subscriptions (migration v18). A DB trigger on notifications
  // INSERT calls the send-push Edge Function, which fans the message out to
  // every saved device. The toggle is honest: it shows Unsupported / Blocked /
  // On / Off from the real browser + DB state — never a fake switch.
  // VAPID public key is public by design (config.js); the private key lives
  // only in push-secrets.local.txt + the Edge Function secrets.
  var VAPID_PUBLIC_KEY = (window.APP_CONFIG && window.APP_CONFIG.VAPID_PUBLIC_KEY) || "";
  var pushSubState = ""; // "on" | "off" | "unsupported" | "denied" | "" (unknown)
  function pushSupported() {
    return ("PushManager" in window) && ("serviceWorker" in navigator)
      && ("Notification" in window) && !!VAPID_PUBLIC_KEY;
  }
  function urlBase64ToUint8Array(base64String) {
    var padding = "=".repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    var raw = window.atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  async function getPushRegistration() {
    if (!("serviceWorker" in navigator)) return null;
    try { return await navigator.serviceWorker.ready; } catch (e) { return null; }
  }
  async function getPushSubscription() {
    var reg = await getPushRegistration();
    if (!reg || !reg.pushManager) return null;
    try { return await reg.pushManager.getSubscription(); } catch (e) { return null; }
  }
  function paintPushStateText() {
    var stateEl = $("pushState"), btn = $("pushToggleBtn");
    if (!stateEl || !btn) return;
    if (pushSubState === "on") {
      stateEl.textContent = t("push_on");
      btn.textContent = t("push_turn_off");
      btn.classList.remove("hidden");
    } else if (pushSubState === "off") {
      stateEl.textContent = t("push_off");
      btn.textContent = t("push_turn_on");
      btn.classList.remove("hidden");
    } else if (pushSubState === "unsupported") {
      stateEl.textContent = t("push_unsupported");
      btn.classList.add("hidden");
    } else if (pushSubState === "denied") {
      stateEl.textContent = t("push_blocked");
      btn.classList.add("hidden");
    } else {
      stateEl.textContent = "…";
      btn.classList.add("hidden");
    }
  }
  async function paintPushSettings() {
    if (!state.me) return;
    var meId = state.me.id;
    if (!pushSupported()) { pushSubState = "unsupported"; paintPushStateText(); return; }
    if (window.Notification && Notification.permission === "denied") {
      pushSubState = "denied"; paintPushStateText(); return;
    }
    pushSubState = "";
    paintPushStateText(); // "…" while checking
    try {
      var sub = await getPushSubscription();
      if (!sub) { pushSubState = "off"; }
      else {
        // The browser may hold a subscription whose DB row is gone (the Edge
        // Function prunes dead endpoints): trust only a subscription that
        // also has a DB row. "Turn on" repairs that case via upsert.
        var r = await sb.from("push_subscriptions").select("id")
          .eq("user_id", meId).eq("endpoint", sub.endpoint).maybeSingle();
        if (!state.me || state.me.id !== meId) return; // অ্যাকাউন্ট বদল (B9)
        pushSubState = (r && !r.error && r.data) ? "on" : "off";
      }
    } catch (e) { pushSubState = "off"; }
    if (state.me && state.me.id === meId) paintPushStateText();
  }
  async function subscribePush() {
    var btn = $("pushToggleBtn");
    if (btn) btn.disabled = true;
    try {
      if (!pushSupported()) { toast(t("push_unsupported"), "error"); return; }
      var perm = Notification.permission;
      if (perm === "denied") {
        pushSubState = "denied"; paintPushStateText();
        toast(t("push_blocked"), "error"); return;
      }
      if (perm !== "granted") {
        perm = await Notification.requestPermission();
        if (perm !== "granted") {
          pushSubState = perm === "denied" ? "denied" : "off";
          paintPushStateText();
          toast(t("push_denied"), "error"); return;
        }
      }
      var reg = await getPushRegistration();
      if (!reg || !reg.pushManager) throw new Error("no push manager");
      var sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
      });
      var json = sub.toJSON ? sub.toJSON() : {};
      var keys = json.keys || {};
      if (!keys.p256dh || !keys.auth) throw new Error("push keys missing");
      // B9/v56: RPC দিয়ে নিবন্ধন — endpoint যাচাই + একই ডিভাইসে অ্যাকাউন্ট
      // বদলালে পুরনো অ্যাকাউন্টের সারি সরে যায়
      var up = await sb.rpc("register_push_subscription", {
        p_endpoint: sub.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
      });
      if (up.error) throw up.error;
      pushSubState = "on";
      paintPushStateText();
      toast(t("push_subscribed"), "success");
    } catch (e) {
      pushSubState = "off"; paintPushStateText();
      toast(errMsg(e), "error");
    } finally { if (btn) btn.disabled = false; }
  }
  async function unsubscribePush() {
    var btn = $("pushToggleBtn");
    if (btn) btn.disabled = true;
    try {
      var sub = await getPushSubscription();
      if (sub) {
        var del = await sb.from("push_subscriptions").delete()
          .eq("user_id", state.me.id).eq("endpoint", sub.endpoint).select("id");
        if (del.error) throw del.error; // B9: ব্যর্থ হলে "বন্ধ" বলব না
        try { await sub.unsubscribe(); } catch (e) { /* already gone */ }
      }
      pushSubState = "off";
      paintPushStateText();
      toast(t("push_unsubscribed"), "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { if (btn) btn.disabled = false; }
  }
  $("pushToggleBtn").addEventListener("click", function () {
    if (pushSubState === "on") unsubscribePush();
    else subscribePush();
  });

  // ---------------- অথ ----------------
  var tabLogin = $("tabLogin"), tabSignup = $("tabSignup");
  function showAuthTab(which) {
    var login = which === "login";
    // অ্যাডমিন সাইনআপ বন্ধ রাখলে উইজার্ডের বদলে "Signups are closed" নোটিশ
    var closed = !login && state.siteSettings && state.siteSettings.signups === "closed";
    tabLogin.classList.toggle("active", login);
    tabSignup.classList.toggle("active", !login);
    $("loginForm").classList.toggle("hidden", !login);
    $("signupForm").classList.toggle("hidden", login || closed);
    $("signupClosed").classList.toggle("hidden", !closed);
    $("verifyForm").classList.add("hidden");
    $("loginResendBtn").classList.add("hidden");
    $("authMsg").textContent = "";
    $("authMsg").className = "auth-msg";
    if (!login && !closed && typeof resetWizard === "function") resetWizard();
  }
  $("signupClosedLoginBtn").addEventListener("click", function () { showAuthTab("login"); });

  // ---------------- ইমেইল যাচাই (সাইনআপ নিশ্চিতকরণ) — লিংক-ভিত্তিক ----------------
  // Supabase-এর ডিফল্ট ইমেইল টেমপ্লেটে শুধু কনফার্মেশন লিংক থাকে (কোড থাকে না),
  // তাই যাচাই হয় লিংকে ক্লিক করে; কোড-লেখার স্ক্রিন নেই।
  var pendingVerifyEmail = "";
  var resendCooldownUntil = 0, resendTickTimer = null;
  function showVerifyScreen(email) {
    pendingVerifyEmail = email;
    $("loginForm").classList.add("hidden");
    $("signupForm").classList.add("hidden");
    $("signupClosed").classList.add("hidden");
    $("verifyForm").classList.remove("hidden");
    $("verifyEmailText").textContent = email;
  }
  function startResendCooldown() {
    resendCooldownUntil = Date.now() + 30000;
    var btn = $("resendCodeBtn");
    function tick() {
      var left = Math.ceil((resendCooldownUntil - Date.now()) / 1000);
      if (left <= 0) {
        btn.disabled = false;
        btn.textContent = "Resend email";
        if (resendTickTimer) { clearInterval(resendTickTimer); resendTickTimer = null; }
        return;
      }
      btn.disabled = true;
      btn.textContent = "Resend email (" + left + "s)";
    }
    tick();
    if (resendTickTimer) clearInterval(resendTickTimer);
    resendTickTimer = setInterval(tick, 500);
  }
  async function resendSignupCode(email) {
    var r = await sb.auth.resend({
      type: "signup", email: email,
      options: { emailRedirectTo: location.origin + location.pathname },
    });
    if (r.error) throw r.error;
    startResendCooldown();
    setAuthMsg("A new confirmation email has been sent to " + email + " — tap the link in it to activate your account.", true);
  }
  $("resendCodeBtn").addEventListener("click", async function () {
    if (!pendingVerifyEmail || Date.now() < resendCooldownUntil) return;
    try {
      await resendSignupCode(pendingVerifyEmail);
    } catch (e) {
      setAuthMsg(errMsg(e), false);
    }
  });
  $("verifyBackBtn").addEventListener("click", function () { showAuthTab("login"); });
  // লগইনে "email not confirmed" এলে কনফার্মেশন ইমেইল আবার পাঠিয়ে যাচাই স্ক্রিনে নিয়ে যায়
  $("loginResendBtn").addEventListener("click", async function () {
    var email = pendingVerifyEmail || $("loginEmail").value.trim();
    if (!email) return;
    this.disabled = true;
    try {
      await resendSignupCode(email);
      showVerifyScreen(email);
    } catch (e) {
      setAuthMsg(errMsg(e), false);
    } finally {
      this.disabled = false;
    }
  });
  tabLogin.addEventListener("click", function () { showAuthTab("login"); });
  tabSignup.addEventListener("click", function () { showAuthTab("signup"); });
  // FB-ধাঁচের অথ কার্ডের বাটন (ট্যাব লজিকই পুনঃব্যবহার করে)
  $("showSignupBtn").addEventListener("click", function () { showAuthTab("signup"); });
  $("showLoginBtn").addEventListener("click", function () { showAuthTab("login"); });
  // পাসওয়ার্ড ভুলে গেলে — Supabase-এর আসল রিসেট ইমেইল পাঠায়
  $("forgotBtn").addEventListener("click", async function () {
    var email = $("loginEmail").value.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthMsg("Please enter a valid email address above first, then tap “Forgotten password?” again.", false);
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
      setAuthMsg("Password reset email sent. Open the link in your email — you'll be brought back here to set a new password.", true);
    } catch (e) {
      setAuthMsg(errMsg(e), false);
    } finally {
      btn.disabled = false;
    }
  });

  // পাসওয়ার্ড দেখানো/লুকানো (চোখ বাটন) — লগইন, সাইনআপ ও Security পেজে
  document.querySelectorAll("[data-pw-toggle]").forEach(function (b) {
    b.addEventListener("click", function () {
      var inp = $(b.getAttribute("data-pw-toggle"));
      if (!inp) return;
      var show = inp.type === "password";
      inp.type = show ? "text" : "password";
      b.classList.toggle("on", show);
      b.title = show ? "Hide password" : "Show password";
    });
  });

  function setAuthMsg(msg, ok) {
    var m = $("authMsg");
    m.textContent = msg;
    m.className = "auth-msg " + (ok ? "ok" : "error");
  }

  function validUsername(u) { return /^[a-z0-9_.]{3,24}$/.test(u); }

  // ---------------- সাইনআপ উইজার্ড (FB-ধাঁচে ধাপে ধাপে) — v5.2 ----------------
  // এক ফর্মের বদলে একেক স্ক্রিনে একেক প্রশ্ন: নাম → জন্মতারিখ → লিঙ্গ →
  // ইমেইল/ব্যবহারকারীর নাম → পাসওয়ার্ড → ইমেইল নিশ্চিতকরণ (লিংক-ভিত্তিক;
  // বর্তমান ইমেইল সেটআপে কোড পাঠানো যায় না, তাই কোড-বাক্স দেখানো হয় না)।
  var WZ_TOTAL = 6;
  var wzState = { step: 1, gender: "", usernameTouched: false, email: "" };
  var wzResendUntil = 0;

  function wizShowError(msg) {
    var e = $("wizError");
    if (!e) return;
    e.textContent = msg || "";
    e.classList.toggle("hidden", !msg);
  }
  function resetWizard() {
    if (!wzState) return;
    wzState.step = 1; wzState.gender = ""; wzState.usernameTouched = false; wzState.email = "";
    ["wzFirst", "wzLast", "wzDob", "wzEmail", "wzUsername", "wzPassword"].forEach(function (id) {
      var el = $(id); if (el) el.value = "";
    });
    document.querySelectorAll('input[name="wzGender"]').forEach(function (r) { r.checked = false; });
    document.querySelectorAll(".gender-card").forEach(function (c) { c.classList.remove("selected"); });
    wizShowError("");
    wizRender();
  }
  function wizSuggestUsername() {
    if (wzState.usernameTouched) return;
    var first = $("wzFirst").value.trim(), last = $("wzLast").value.trim();
    var sug = (first + last).toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24);
    if (sug) $("wzUsername").value = sug;
  }
  function wizRender() {
    if (!wzState) return;
    document.querySelectorAll(".wiz-step").forEach(function (s) {
      s.classList.toggle("hidden", +s.getAttribute("data-wiz-step") !== wzState.step);
    });
    var bar = $("wizProgressBar");
    if (bar) bar.style.width = Math.round((wzState.step / WZ_TOTAL) * 100) + "%";
    var cnt = $("wizStepCount");
    if (cnt) cnt.textContent = t("wz_step_of").replace("{n}", wzState.step);
    var back = $("wizBackBtn");
    if (back) back.classList.toggle("hidden", wzState.step === 1 || wzState.step === WZ_TOTAL);
    var nav = $("wizNav");
    if (nav) nav.classList.toggle("hidden", wzState.step === WZ_TOTAL);
    var next = $("wizNextBtn");
    if (next) next.textContent = wzState.step === 5 ? t("wz_create") : t("wz_next");
    if (wzState.step === 4) wizSuggestUsername();
  }
  function wizGoTo(step) {
    wzState.step = step;
    wizShowError("");
    wizRender();
  }
  function wizValidateStep() {
    if (wzState.step === 1) {
      if (!$("wzFirst").value.trim() || !$("wzLast").value.trim()) {
        wizShowError("Please enter your first and last name."); return false;
      }
    } else if (wzState.step === 2) {
      var dob = $("wzDob").value;
      if (!dob) { wizShowError("Please select your date of birth."); return false; }
      var dobDate = parseDateOnly(dob), today = new Date();
      today.setHours(0, 0, 0, 0);
      if (!dobDate || dobDate > today) {
        wizShowError("Date of birth can't be in the future."); return false;
      }
    } else if (wzState.step === 3) {
      if (!wzState.gender) { wizShowError("Please select your gender."); return false; }
    } else if (wzState.step === 4) {
      var email = $("wzEmail").value.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        wizShowError("Please enter a valid email address."); return false;
      }
      if (!validUsername($("wzUsername").value.trim().toLowerCase())) {
        wizShowError("Invalid username: use 3-24 characters — lowercase a-z, 0-9, _ or . only."); return false;
      }
    } else if (wzState.step === 5) {
      if (($("wzPassword").value || "").length < 6) {
        wizShowError("Password must be at least 6 characters."); return false;
      }
    }
    wizShowError("");
    return true;
  }
  async function wizSubmit() {
    var first = $("wzFirst").value.trim(), last = $("wzLast").value.trim();
    var name = (first + " " + last).trim();
    var username = $("wzUsername").value.trim().toLowerCase();
    var email = $("wzEmail").value.trim();
    var password = $("wzPassword").value;
    var dob = $("wzDob").value;
    var gender = wzState.gender;
    var btn = $("wizNextBtn");
    btn.disabled = true; btn.textContent = "Please wait…";
    try {
      var taken = await sb.from("profiles").select("id").eq("username", username).maybeSingle();
      if (taken.error) throw taken.error;
      if (taken.data) throw new Error("This username is already taken");
      var res = await sb.auth.signUp({
        email: email, password: password,
        options: {
          data: { name: name, username: username, dob: dob, gender: gender },
          emailRedirectTo: location.origin + location.pathname,
        },
      });
      if (res.error) throw res.error;
      // ইমেইল নিশ্চিতকরণ চালু থাকলে আগে থেকে থাকা ইমেইলে Supabase ভুল না
      // দিয়ে identities-শূন্য user ফেরায় — সেটা নতুন অ্যাকাউন্ট নয়, তাই
      // "ইমেইল দেখুন" ধাপে না পাঠিয়ে সরাসরি জানিয়ে দিই।
      if (res.data.user && Array.isArray(res.data.user.identities) && res.data.user.identities.length === 0) {
        throw new Error("An account with this email already exists — log in instead, or use “Forgotten password?” if you can't get in.");
      }
      // অনবোর্ডিং পতাকা এই ইমেইলের জন্যই — অন্য অ্যাকাউন্ট লগইন করলে
      // যেন তার গায়ে স্বাগত-ধাপ না ওঠে (maybeStartOnboarding যাচাই করে)।
      try { localStorage.setItem("ds_onboard", email); } catch (e) { /* noop */ }
      wzState.email = email;
      if (res.data.session) {
        // ট্রিগার প্রোফাইল বানিয়ে দেয়; নিশ্চিত হতে upsert
        await sb.from("profiles").upsert(
          { id: res.data.user.id, name: name, username: username, dob: dob, gender: gender },
          { onConflict: "id" }
        );
        toast("Account created! Welcome", "success");
        await enterApp(res.data.user);
      } else {
        // ইমেইল নিশ্চিতকরণ চালু — উইজার্ডের শেষ ধাপে লিংক-নিশ্চিতকরণের নির্দেশ
        $("wzVerifyEmail").textContent = email;
        wizGoTo(6);
        setAuthMsg("Account created! Tap the confirmation link in your email, then log in.", true);
      }
    } catch (e) {
      wizShowError(errMsg(e));
    } finally {
      btn.disabled = false;
      btn.textContent = wzState.step === 5 ? t("wz_create") : t("wz_next");
    }
  }
  $("wizNextBtn").addEventListener("click", function () {
    if (!wizValidateStep()) return;
    if (wzState.step === 5) { wizSubmit(); return; }
    wizGoTo(wzState.step + 1);
  });
  $("wizBackBtn").addEventListener("click", function () {
    if (wzState.step > 1) wizGoTo(wzState.step - 1);
  });
  document.querySelectorAll('input[name="wzGender"]').forEach(function (r) {
    r.addEventListener("change", function () {
      wzState.gender = r.value;
      document.querySelectorAll(".gender-card").forEach(function (c) {
        c.classList.toggle("selected", c.contains(r));
      });
    });
  });
  $("wzUsername").addEventListener("input", function () { wzState.usernameTouched = true; });
  ["wzFirst", "wzLast", "wzEmail", "wzUsername", "wzPassword"].forEach(function (id) {
    var el = $(id);
    if (el) el.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); $("wizNextBtn").click(); }
    });
  });
  $("wzResendBtn").addEventListener("click", async function () {
    if (Date.now() < wzResendUntil || !wzState.email) return;
    var btn = this;
    btn.disabled = true;
    try {
      var r = await sb.auth.resend({
        type: "signup", email: wzState.email,
        options: { emailRedirectTo: location.origin + location.pathname },
      });
      if (r.error) throw r.error;
      setAuthMsg("A new confirmation email has been sent to " + wzState.email + ".", true);
      wzResendUntil = Date.now() + 30000;
      var left = 30;
      btn.textContent = "Resend email (" + left + "s)";
      var iv = setInterval(function () {
        left--;
        if (left <= 0) {
          clearInterval(iv);
          btn.disabled = false;
          btn.textContent = t("wz_resend");
        } else {
          btn.textContent = "Resend email (" + left + "s)";
        }
      }, 1000);
    } catch (e) {
      setAuthMsg(errMsg(e), false);
      btn.disabled = false;
    }
  });
  $("wzToLoginBtn").addEventListener("click", function () { showAuthTab("login"); });

  // ---------------- অনবোর্ডিং (নতুন ব্যবহারকারীর প্রথম লগইন) — v5.2 ----------------
  // উইজার্ডের সাইনআপ সফল হলে ds_onboard পতাকা বসে; enterApp-এর শেষে পতাকা
  // থাকলেই পূর্ণ-স্ক্রিন স্বাগত-ধাপ দেখায়। প্রতিটি ধাপ এড়ানো যায়।
  function obShow(step) {
    document.querySelectorAll(".ob-step").forEach(function (s) {
      s.classList.toggle("hidden", s.getAttribute("data-ob-step") !== step);
    });
    if (!state.me) return;
    if (step === "avatar") setAvatar("obAvatarImg", "obAvatarFallback", state.me);
    if (step === "cover") {
      var img = $("obCoverImg"), fb = $("obCoverFallback");
      if (state.me.cover_url) {
        img.src = state.me.cover_url;
        img.classList.remove("hidden"); fb.classList.add("hidden");
      } else {
        img.classList.add("hidden"); fb.classList.remove("hidden");
      }
    }
    if (step === "lang") {
      document.querySelectorAll(".lang-card").forEach(function (c) {
        c.classList.toggle("selected", c.getAttribute("data-ob-lang") === lang);
      });
    }
  }
  function maybeStartOnboarding() {
    var flag = "";
    try { flag = localStorage.getItem("ds_onboard") || ""; } catch (e) { /* noop */ }
    if (!flag || !state.me) return;
    // পতাকায় সাইনআপের ইমেইল থাকে ("1" পুরনো মান — একবারের জন্য মানি);
    // অন্য অ্যাকাউন্ট হলে পতাকা মুছে ফেলি, স্বাগত-ধাপ দেখাই না।
    var myEmail = ((state.user && state.user.email) || "").toLowerCase();
    if (flag !== "1" && flag.toLowerCase() !== myEmail) {
      try { localStorage.removeItem("ds_onboard"); } catch (e) { /* noop */ }
      return;
    }
    $("onboardView").classList.remove("hidden");
    obShow("avatar");
  }
  function obFinish() {
    try { localStorage.removeItem("ds_onboard"); } catch (e) { /* noop */ }
    $("onboardView").classList.add("hidden");
    toast("Welcome to DigitalSheba", "success");
    navTo("feed");
  }
  $("obAvatarAddBtn").addEventListener("click", function () { $("obAvatarFile").click(); });
  $("obAvatarFile").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f || !state.me) return;
    var btn = $("obAvatarAddBtn");
    btn.disabled = true; btn.textContent = "Uploading…";
    try {
      var url = await uploadImage(f, "avatar");
      var upd = await sb.from("profiles").update({ avatar_url: url }).eq("id", state.me.id).select(PROFILE_COLS).single();
      if (upd.error) throw upd.error;
      state.me = Object.assign({}, state.me, upd.data);
      paintMe();
      setAvatar("obAvatarImg", "obAvatarFallback", state.me);
      toast("Profile picture added", "success");
      obShow("cover");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "Add picture";
    }
  });
  $("obAvatarSkipBtn").addEventListener("click", function () { obShow("cover"); });
  $("obCoverAddBtn").addEventListener("click", function () { $("obCoverFile").click(); });
  $("obCoverFile").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f || !state.me) return;
    var btn = $("obCoverAddBtn");
    btn.disabled = true; btn.textContent = "Uploading…";
    try {
      var url = await uploadImage(f, "cover");
      var upd = await sb.from("profiles").update({ cover_url: url }).eq("id", state.me.id).select(PROFILE_COLS).single();
      if (upd.error) throw upd.error;
      state.me = Object.assign({}, state.me, upd.data);
      paintMe();
      toast("Cover photo added", "success");
      obShow("lang");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "Add cover photo";
    }
  });
  $("obCoverSkipBtn").addEventListener("click", function () { obShow("lang"); });
  document.querySelectorAll(".lang-card").forEach(function (c) {
    c.addEventListener("click", function () {
      setLang(c.getAttribute("data-ob-lang"));
      document.querySelectorAll(".lang-card").forEach(function (x) {
        x.classList.toggle("selected", x === c);
      });
    });
  });
  $("obFinishBtn").addEventListener("click", obFinish);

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
        if (/email not confirmed/i.test((e && e.message) || "")) {
          pendingVerifyEmail = $("loginEmail").value.trim();
          setAuthMsg("Your email isn't confirmed yet. Tap the confirmation link in your email — or tap below to resend the confirmation email.", false);
          $("loginResendBtn").classList.remove("hidden");
        } else {
          setAuthMsg(errMsg(e), false);
        }
      } finally {
        btn.disabled = false; btn.textContent = "Log in";
      }
    })();
  });

  async function ensureProfile(user) {
    var r = await sb.from("profiles").select(PROFILE_COLS).eq("id", user.id).maybeSingle();
    // query ব্যর্থ (নেটওয়ার্ক/RLS) মানেই প্রোফাইল নেই নয় — ভুল করে
    // "account gone" গেট দেখানো যাবে না, আসল ভুলটাই উপরে পাঠাই।
    if (r.error) throw r.error;
    if (r.data) { var m = {}; m[r.data.id] = r.data; await mergeProfileDetails(m); await mergeVisibleDobs(m); return r.data; }
    // প্রোফাইল নেই, অথচ auth অ্যাকাউন্টটি পুরনো (২৪ ঘণ্টার বেশি): সাইনআপের
    // ট্রিগার অ্যাকাউন্ট তৈরির মুহূর্তেই প্রোফাইল বানিয়ে দেয়, তাই পুরনো
    // অ্যাকাউন্টের প্রোফাইল না থাকা মানে অ্যাডমিন অ্যাকাউন্টটি মুছে
    // দিয়েছেন (Delete account, v7.1) → null ফেরত = "account gone" গেট।
    // created_at না থাকলে (পুরনো সেশন) আগের ফলব্যাক আচরণই চলবে।
    var createdMs = user.created_at ? new Date(user.created_at).getTime() : NaN;
    if (!isNaN(createdMs) && Date.now() - createdMs > 24 * 60 * 60 * 1000) return null;
    // ট্রিগার কোনো কারণে প্রোফাইল না বানালে এখানে ফলব্যাক
    var meta = user.user_metadata || {};
    var base = (meta.username || "user_" + user.id.replace(/-/g, "").slice(0, 8)).toLowerCase();
    var username = base, i = 1;
    while (true) {
      var chk = await sb.from("profiles").select("id").eq("username", username).maybeSingle();
      if (chk.error) throw chk.error;
      if (!chk.data) break;
      var suffix = "_" + i;
      username = base.slice(0, 24 - suffix.length) + suffix; i++;
    }
    var ins = await sb.from("profiles").insert({
      id: user.id,
      name: meta.name || (user.email || "User").split("@")[0],
      username: username,
    }).select(PROFILE_COLS).single();
    if (ins.error) throw ins.error;
    return ins.data;
  }

  async function enterApp(user) {
    userInitiatedLogout = false;
    document.body.classList.remove("guest-ask"); // অতিথি ask পেজ থেকে লগইন করলে ক্রোম ফেরত
    state.user = user;
    try {
      state.me = await ensureProfile(user);
    } catch (e) {
      // প্রোফাইল না এলে বুট-লোডারে আটকে না থেকে অথ স্ক্রিনে ফেরত যাই
      $("bootLoader").classList.add("hidden");
      $("authView").classList.remove("hidden");
      toast("Couldn't load profile: " + errMsg(e), "error");
      return;
    }
    // গেট: অ্যাডমিন অ্যাকাউন্ট মুছে দিলে (প্রোফাইল সারি নেই) ভেতরে ঢোকা বন্ধ
    if (!state.me) { showGate("gone"); return; }
    // গেট: নিষিদ্ধ অ্যাকাউন্ট অ্যাপে ঢুকতে পারে না; রক্ষণাবেক্ষণ মোডে
    // অ্যাডমিন ছাড়া কেউ ঢুকতে পারে না (migration v11-এর সেটিংস)
    if (state.me.is_banned) { showGate("banned"); return; }
    if (state.siteSettings.maintenance === "on" && !isAdmin()) { showGate("maintenance"); return; }
    resetChatState(); // আগের অ্যাকাউন্টের চ্যাট/ড্রাফট/ব্যাজ কিছুই থাকবে না (B5)
    resetFriendState(); // আগের অ্যাকাউন্টের বন্ধু/ব্লক/অনুরোধ/mutual-cache নয় (B7)
    state.hiddenPosts = loadHiddenPostIds(); // লুকানো পোস্ট ব্যবহারকারী-ভিত্তিক
    paintMe();
    loadLocalReads(); // রিসিট-বন্ধ অবস্থায় এই ডিভাইসে পড়া চিহ্ন (v47)
    try {
    await loadBlockSets(); // ব্লক তালিকা আগে — নইলে বুটের ফাঁকে ব্লক করা কলার রিং করে (B6)
    subscribeCallInbox(); // আসা কলের জন্য "calls-<আমার id>" চ্যানেল
    await refreshFollowing();
    await refreshMyPages();
    await refreshMyGroups();
    await refreshFriends();
    await refreshFollowRequests(); // ফলো অনুরোধের স্টেট (ব্যক্তিগত অ্যাকাউন্ট, v27)
    await refreshMyVerifReq(); // আমার pending যাচাই-অনুরোধ (v28)
    await refreshAskBadge(); // উত্তর না দেওয়া বেনামে প্রশ্নের ব্যাজ (v41)
    await refreshChatCustomizations(); // ডাকনাম + চ্যাটের রং (v36, batch-3 item 12)
    await publishDueScheduled(); // সময় পার হওয়া নির্ধারিত পোস্ট প্রকাশ করি (v30)
    await refreshSaved();
    await refreshNotifPrefs(); // আমার নোটিফিকেশন পছন্দ (v24) — ব্যাজ/তালিকা ফিল্টারে লাগে
    subscribeNotifRealtime(); // B9: লাইভ ব্যাজ
    // B9: দৈনিক চেক বুট আটকাবে না — পেছনে চলুক, শেষে ব্যাজ হালনাগাদ
    checkDailyNotifications().then(function () { refreshBadges(); });
    } catch (e) { /* একটি refresh ব্যর্থ হলেও অ্যাপে ঢোকা আটকাবে না */ }
    startPresence();
    // বুট/লগইনের সময় ঠিকানা বারের রাউট থাকলে সেই ভিউই খুলি (রিফ্রেশে হোমে যায় না)।
    // গুরুত্বপূর্ণ: রাউট প্রয়োগের আগে অ্যাপ দেখাই না — নইলে রিফ্রেশে আগে ফিড
    // ঝলক দেখিয়ে তারপর আসল পেজে লাফ দেয় (ফ্লিকার)।
    var initial = pendingRoute || parseHashRoute();
    pendingRoute = null;
    if (initial && initial.page !== "feed") {
      routeToPage(initial);
      lastRoute = currentHashRoute() || routeFor(initial.page, initial.param) || "";
      if (!location.hash) pushRoute(routeFor(initial.page, initial.param));
    } else {
      navTo("feed");
    }
    // রাউট বসে গেছে — এখনই প্রথমবার অ্যাপটি দৃশ্যমান করি, সরাসরি ঠিক পেজে
    $("authView").classList.add("hidden");
    $("bootLoader").classList.add("hidden");
    $("appView").classList.remove("hidden");
    paintAnnouncement();
    refreshBadges();
    loadContacts();
    maybeStartOnboarding();
  }

  function paintMe() {
    if (!state.me) return;
    setAvatar("meAvatarTop", "meAvatarTopFallback", state.me);
    setAvatar("sideAvatar", "sideAvatarFallback", state.me);
    setAvatar("composerAvatar", "composerAvatarFallback", state.me);
    setAvatar("menuAvatar", "menuAvatarFallback", state.me);
    setAvatar("ncAvatar", "ncAvatarFallback", state.me);
    var ncNameEl = $("ncName");
    if (ncNameEl) ncNameEl.innerHTML = nameHtml(state.me);
    paintPillText();
    $("meNameTop").textContent = state.me.name;
    $("sideName").textContent = state.me.name;
    $("menuName").innerHTML = nameHtml(state.me);
    // অ্যাডমিন প্যানেলের মেনু সারি শুধু অ্যাডমিনদেরই দেখাই
    var admBtn = $("menuAdminBtn");
    if (admBtn) admBtn.classList.toggle("hidden", !isAdmin());
  }

  // লগআউট/সেশন-মেয়াদ/গেট থেকে অথ স্ক্রিনে ফেরা — আগের রাউটের হ্যাশ
  // মুছে ফেলি যেন পরের লগইনে (অন্য অ্যাকাউন্ট হলেও) পুরনো পেজে না যায়।
  function showLoginScreen() {
    $("onboardView").classList.add("hidden");
    $("gateView").classList.add("hidden");
    $("appView").classList.add("hidden");
    $("bootLoader").classList.add("hidden");
    $("authView").classList.remove("hidden");
    lastRoute = "";
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* noop */ }
    showAuthTab("login");
  }

  async function doLogout() {
    userInitiatedLogout = true;
    teardownCallOnExit();
    document.body.classList.remove("chat-open");
    document.body.classList.remove("reels-open");
    document.body.classList.remove("guest-ask");
    stopChatViewportFit();
    resetChatState();
    if (feedVideoObserver) { feedVideoObserver.disconnect(); feedVideoObserver = null; }
    releaseReels(); $("reelsList").innerHTML = "";
    releaseFeedVideos($("watchList")); $("watchList").innerHTML = "";
    if (state.presenceTimer) { clearInterval(state.presenceTimer); state.presenceTimer = null; }
    // B9: এই ডিভাইসের push সারি মুছি — লগআউটের পর এই অ্যাকাউন্টের
    // নোটিফিকেশন এই ডিভাইসে আর আসবে না (শেয়ার করা ডিভাইসে গোপনীয়তা)
    try {
      var _psub = await getPushSubscription();
      if (_psub && state.me) {
        await sb.from("push_subscriptions").delete()
          .eq("user_id", state.me.id).eq("endpoint", _psub.endpoint);
      }
    } catch (e) { /* best-effort */ }
    await sb.auth.signOut();
    state.user = null; state.me = null; resetFriendState(); state.savedPosts = new Set();
    localRead1to1 = {}; localReadGroup = {}; // এই ডিভাইসের পড়া-চিহ্ন মুছি (v47)
    showLoginScreen();
    userInitiatedLogout = false;
  }
  $("logoutBtnSide").addEventListener("click", doLogout);
  $("logoutBtnSettings").addEventListener("click", doLogout);
  $("logoutBtnMenu").addEventListener("click", doLogout);
  $("draftsMenuBtn").addEventListener("click", openDraftsModal); // ড্রাফট ও নির্ধারিত পোস্ট (v30)
  $("menuHead").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });

  // ---------------- সুপার অ্যাডমিন (v7.0, migration v11) ----------------
  function isAdmin() {
    return !!(state.me && (state.me.role === "admin" || state.me.role === "super_admin"));
  }
  function isSuperAdmin() {
    return !!(state.me && state.me.role === "super_admin");
  }

  // সাইট সেটিংস লোড + ব্র্যান্ড নাম আঁকা (টপবার/অথ/বুট ওয়ার্ডমার্ক + ট্যাব শিরোনাম)
  async function loadSiteSettings() {
    try {
      var r = await sb.from("site_settings").select("key, value");
      if (!r.error) {
        (r.data || []).forEach(function (row) {
          if (row && Object.prototype.hasOwnProperty.call(state.siteSettings, row.key)) {
            state.siteSettings[row.key] = row.value == null ? "" : String(row.value);
          }
        });
      }
    } catch (e) { /* সেটিংস না এলে ডিফল্ট মানেই চলবে */ }
    paintBrand();
  }
  function paintBrand() {
    var name = (state.siteSettings.site_name || "DigitalSheba").trim() || "DigitalSheba";
    document.querySelectorAll("[data-brand]").forEach(function (elm) { elm.textContent = name; });
    document.title = name + " — Social Network";
  }
  async function saveSiteSetting(key, value) {
    var r = await sb.from("site_settings").upsert({ key: key, value: value }, { onConflict: "key" });
    if (r.error) throw r.error;
    state.siteSettings[key] = value;
  }

  // গেট স্ক্রিন: নিষিদ্ধ অ্যাকাউন্ট / রক্ষণাবেক্ষণ মোড / মোছা অ্যাকাউন্ট — অ্যাপে ঢোকাই বন্ধ
  function showGate(kind) {
    $("bootLoader").classList.add("hidden");
    $("authView").classList.add("hidden");
    $("appView").classList.add("hidden");
    if (kind === "banned") {
      $("gateTitle").textContent = t("account_suspended");
      $("gateText").textContent = t("account_suspended_text");
    } else if (kind === "gone") {
      $("gateTitle").textContent = t("account_gone");
      $("gateText").textContent = t("account_gone_text");
    } else {
      $("gateTitle").textContent = t("under_maintenance");
      $("gateText").textContent = t("under_maintenance_text");
    }
    $("gateView").classList.remove("hidden");
  }
  $("gateLogoutBtn").addEventListener("click", async function () {
    userInitiatedLogout = true;
    try { teardownCallOnExit(); } catch (e) { /* noop */ }
    try { resetChatState(); } catch (e) { /* noop */ }
    try { await sb.auth.signOut(); } catch (e) { /* noop */ }
    state.user = null; state.me = null;
    showLoginScreen();
    userInitiatedLogout = false;
  });

  // ঘোষণা ব্যানার — ফিডের উপরে সবার জন্য; × চাপলে এই লেখাটির জন্য লুকায়
  function paintAnnouncement() {
    var bar = $("announceBar");
    if (!bar) return;
    var text = (state.siteSettings.announcement || "").trim();
    var dismissed = "";
    try { dismissed = sessionStorage.getItem("ds_announce_dismissed") || ""; } catch (e) { /* noop */ }
    if (!text || dismissed === text) { bar.classList.add("hidden"); return; }
    $("announceText").textContent = text;
    bar.classList.remove("hidden");
  }
  $("announceCloseBtn").addEventListener("click", function () {
    try { sessionStorage.setItem("ds_announce_dismissed", (state.siteSettings.announcement || "").trim()); } catch (e) { /* noop */ }
    $("announceBar").classList.add("hidden");
  });

  // ---- অ্যাডমিন প্যানেল: ট্যাব ----
  function loadAdmin() {
    $("adminSettingsTabBtn").classList.toggle("hidden", !isSuperAdmin());
    $("adminMessagesTabBtn").classList.toggle("hidden", !isSuperAdmin());
    $("adminAuditTabBtn").classList.toggle("hidden", !isSuperAdmin());
    setAdminTab(state.adminTab || "dashboard");
  }
  function setAdminTab(tab) {
    // সেটিংস, মেসেজ-তদারকি ও অডিট লগ শুধু সুপার অ্যাডমিনের — অন্য ট্যাব চাইলে ড্যাশবোর্ড
    if ((tab === "settings" || tab === "messages" || tab === "audit") && !isSuperAdmin()) tab = "dashboard";
    state.adminTab = tab;
    document.querySelectorAll("#adminTabs [data-atab]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-atab") === tab);
    });
    ["dashboard", "users", "reports", "verification", "posts", "stories", "groups", "pages", "messages", "settings", "audit"].forEach(function (name) {
      $("adminView" + name.charAt(0).toUpperCase() + name.slice(1)).classList.toggle("hidden", name !== tab);
    });
    if (tab === "dashboard") loadAdminDashboard();
    else if (tab === "users") loadAdminUsers($("adminUserSearch").value.trim());
    else if (tab === "reports") loadAdminReports();
    else if (tab === "verification") loadAdminVerification();
    else if (tab === "posts") loadAdminPosts();
    else if (tab === "stories") loadAdminStories();
    else if (tab === "groups") loadAdminGroups();
    else if (tab === "pages") loadAdminPages();
    else if (tab === "messages") loadAdminMessages();
    else if (tab === "settings") fillAdminSettings();
    else if (tab === "audit") loadAdminAudit();
  }
  document.querySelectorAll("#adminTabs [data-atab]").forEach(function (b) {
    b.addEventListener("click", function () { setAdminTab(b.getAttribute("data-atab")); });
  });
  function paintAdminReportBadge(n) {
    var b = $("adminReportBadge");
    if (!b) return;
    b.textContent = bn(n);
    b.classList.toggle("hidden", !n);
  }

  // ---- ড্যাশবোর্ড: আসল সংখ্যা (head count) ----
  async function adminCount(table, statusEq) {
    var q = sb.from(table).select("id", { count: "exact", head: true });
    if (statusEq) q = q.eq("status", statusEq);
    var r = await q;
    if (r.error) throw r.error;
    return r.count || 0;
  }
  async function loadAdminDashboard() {
    var grid = $("adminStats");
    grid.innerHTML = '<div class="loading-row">Loading…</div>';
    // একটি সংখ্যা আনতে ব্যর্থ হলেও বাকিগুলো দেখাই — এক টেবিলের ভুলে
    // পুরো ড্যাশবোর্ড ফাঁকা হয়ে যাওয়া চলবে না (v8.7)
    async function safeCount(table, statusEq) {
      try { return await adminCount(table, statusEq); }
      catch (e) { return null; }
    }
    var counts = await Promise.all([
      safeCount("profiles"), safeCount("posts"), safeCount("comments"),
      safeCount("groups"), safeCount("stories"), safeCount("reports"),
      safeCount("reports", "open"), safeCount("messages"), safeCount("pages"),
    ]);
    var cards = [
      [t("total_users"), counts[0]], [t("total_posts"), counts[1]],
      [t("total_comments"), counts[2]], [t("total_groups"), counts[3]],
      [t("total_stories"), counts[4]], [t("total_reports"), counts[5]],
      [t("open_reports"), counts[6]], [t("total_messages"), counts[7]],
      [t("total_pages"), counts[8]],
    ];
    grid.innerHTML = "";
    cards.forEach(function (c) {
      var card = el("div", "stat-card");
      card.innerHTML = '<div class="stat-num">' + (c[1] == null ? "–" : bn(c[1])) + '</div><div class="stat-label">' + esc(c[0]) + "</div>";
      grid.appendChild(card);
    });
    paintAdminReportBadge(counts[6] || 0);
    if (counts.some(function (n) { return n == null; })) toast("Couldn't load some dashboard counts", "error");
    loadAdminStorage(); // সংখ্যার পাশাপাশি স্টোরেজ — আলাদা করে, ব্যর্থ হলেও ড্যাশবোর্ড ঠিক থাকে
  }

  // ---- অডিট লগ (v8.7, migration v26) ----
  // অ্যাডমিন প্যানেলের প্রতিটি কাজের এক সারি admin_audit-এ লেখা হয়।
  // লগ লেখা ব্যর্থ হলেও আসল কাজটি থামে না — অডিট কখনো অ্যাকশন ভাঙে না।
  function auditActionLabel(action) {
    return t("audit_" + action);
  }
  async function logAdminAudit(action, targetType, targetId, detail) {
    if (!state.me) return;
    try {
      var r = await sb.from("admin_audit").insert({
        actor_id: state.me.id,
        action: action,
        target_type: targetType || null,
        target_id: targetId || null,
        detail: detail || null,
      });
      if (r.error) throw r.error;
    } catch (e) { /* অডিট ব্যর্থতা নীরব — মূল অ্যাকশনই আসল */ }
  }

  // ---- স্টোরেজ ব্যবহার (v8.7): আসল সংখ্যা admin_storage_stats() rpc থেকে ----
  var STORAGE_QUOTA_BYTES = 1024 * 1024 * 1024; // Supabase ফ্রি প্ল্যান: 1 GB
  async function loadAdminStorage() {
    var card = $("adminStorageCard");
    if (!card) return;
    card.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.rpc("admin_storage_stats");
      if (r.error) throw r.error;
      var row = Array.isArray(r.data) ? (r.data[0] || null) : (r.data || null);
      if (!row) throw new Error("empty storage stats");
      paintAdminStorage(row);
    } catch (e) {
      card.innerHTML = '<div class="storage-head"><span class="storage-title">' + esc(t("storage_usage")) +
        '</span></div><p class="admin-note">' + esc(t("storage_load_failed")) + ": " + esc(errMsg(e)) + "</p>";
    }
  }
  function paintAdminStorage(row) {
    var card = $("adminStorageCard");
    if (!card) return;
    var total = Number(row.total_bytes) || 0;
    var pct = Math.min(100, Math.round((total / STORAGE_QUOTA_BYTES) * 100));
    var barCls = pct >= 95 ? " danger" : (pct >= 80 ? " warn" : "");
    var limitLine = (row.bucket_limit != null)
      ? t("storage_bucket_limit").replace("{limit}", fmtBytes(row.bucket_limit))
      : t("storage_no_bucket_limit");
    card.innerHTML =
      '<div class="storage-head"><span class="storage-title">' + esc(t("storage_usage")) + "</span>" +
      '<span class="storage-used">' + esc(t("storage_used_of")
        .replace("{used}", fmtBytes(total))
        .replace("{total}", fmtBytes(STORAGE_QUOTA_BYTES))) + " · " + bn(pct) + "%</span></div>" +
      '<div class="storage-bar"><div class="storage-fill' + barCls + '" style="width:' + pct + '%"></div></div>' +
      '<div class="storage-rows">' +
      storageRow(t("storage_images"), row.image_bytes, row.image_count) +
      storageRow(t("storage_videos"), row.video_bytes, row.video_count) +
      storageRow(t("storage_other"), row.other_bytes, row.other_count) +
      "</div>" +
      '<div class="storage-limit"><span class="set-label">' + esc(t("storage_upload_limit")) + "</span> " +
      esc(limitLine) + "</div>" +
      '<p class="admin-note">' + esc(t("storage_platform_cap")) + "</p>";
    function storageRow(label, bytes, count) {
      return '<div class="storage-row"><span>' + esc(label) + "</span><span>" + esc(fmtBytes(bytes)) +
        " · " + esc(t("storage_files").replace("{n}", bn(Number(count) || 0))) + "</span></div>";
    }
  }

  // ---- অডিট লগ তালিকা (শুধু সুপার অ্যাডমিন) ----
  async function loadAdminAudit() {
    if (!isSuperAdmin()) return;
    var list = $("adminAuditList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("admin_audit")
        .select("id, actor_id, action, target_type, target_id, detail, created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var rows = r.data || [];
      var actorIds = rows.map(function (x) { return x.actor_id; }).filter(Boolean);
      var actors = await fetchProfilesByIds(actorIds);
      list.innerHTML = "";
      rows.forEach(function (x) {
        var actor = actors[x.actor_id] || { name: "Admin" };
        var row = el("div", "person-row");
        var av = el("span");
        av.innerHTML = avatarHTML(actor);
        row.appendChild(av);
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(actor) +
          ' <span class="role-chip">' + esc(auditActionLabel(x.action)) + "</span></div>" +
          '<div class="p-user">' + esc(x.detail || "") + " · " + timeAgo(x.created_at) + "</div>";
        row.appendChild(info);
        list.appendChild(row);
      });
      $("adminAuditEmpty").classList.toggle("hidden", rows.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load audit log: " + errMsg(e), "error");
    }
  }

  // ---- ব্যবহারকারী: খোঁজ + যাচাই/নিষিদ্ধ/ভূমিকা/কন্টেন্ট-মোছা ----
  var adminUserSeq = 0;
  async function loadAdminUsers(q) {
    var seq = ++adminUserSeq;
    var list = $("adminUserList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var query = sb.from("profiles")
        .select("id, name, username, avatar_url, verified, role, is_banned, created_at")
        .order("created_at", { ascending: false }).limit(200);
      if (q) {
        if (q.trim()) query = query.or("name.ilike." + ilikePat(q.trim()) + ",username.ilike." + ilikePat(q.trim())); // B9: *()\-ও escape
      }
      var r = await query;
      if (r.error) throw r.error;
      if (seq !== adminUserSeq) return;
      var users = r.data || [];
      await mergeProfileDetailsRows(users);
      if (seq !== adminUserSeq) return;
      list.innerHTML = "";
      users.forEach(function (u) { list.appendChild(adminUserRow(u)); });
      $("adminUserEmpty").classList.toggle("hidden", users.length > 0);
    } catch (e) {
      if (seq !== adminUserSeq) return;
      list.innerHTML = "";
      toast("Couldn't load users: " + errMsg(e), "error");
    }
  }
  var adminSearchTimer = null;
  $("adminUserSearch").addEventListener("input", function () {
    var q = this.value.trim();
    if (adminSearchTimer) clearTimeout(adminSearchTimer);
    adminSearchTimer = setTimeout(function () { loadAdminUsers(q); }, 300);
  });

  function adminUserRow(u) {
    var row = el("div", "person-row");
    var av = el("span");
    av.innerHTML = avatarHTML(u);
    av.style.cursor = "pointer";
    av.addEventListener("click", function () { navTo("profile", u.id); });
    row.appendChild(av);
    var info = el("button", "person-info");
    info.type = "button";
    var chips = "";
    if (u.role === "super_admin") chips += '<span class="role-chip super">' + esc(t("role_super_admin")) + "</span>";
    else if (u.role === "admin") chips += '<span class="role-chip">' + esc(t("role_admin")) + "</span>";
    if (u.is_banned) chips += '<span class="banned-chip">' + esc(t("banned_label")) + "</span>";
    info.innerHTML = '<div class="p-name">' + nameHtml(u) + chips + '</div><div class="p-user">@' + esc(u.username || "") + "</div>";
    info.addEventListener("click", function () { navTo("profile", u.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions wrap");
    row.appendChild(acts);
    paintAdminUserActions(u, acts, row);
    return row;
  }

  function paintAdminUserActions(u, acts, row) {
    acts.innerHTML = "";
    var isMe = !!(state.me && u.id === state.me.id);
    var targetSuper = u.role === "super_admin";
    function mkBtn(label, cls, fn) {
      var b = el("button", "btn " + cls, label);
      b.type = "button";
      b.addEventListener("click", function () { fn(b); });
      acts.appendChild(b);
      return b;
    }
    // প্রোফাইল এডিট (নাম/ব্যবহারকারীর নাম/বায়ো/শহর/কাজ/শিক্ষা/ওয়েবসাইট) —
    // অন্য সুপার অ্যাডমিনের সারি শুধু সুপার অ্যাডমিনই এডিট করতে পারে
    if (!targetSuper || isMe || isSuperAdmin()) {
      mkBtn(t("edit_btn"), "btn-light", function () { openAdminEditUser(u, row); });
    }
    // যাচাই টগল
    mkBtn(u.verified ? t("unverify") : t("verify"), "btn-light", async function (btn) {
      await adminProfileAction(u, { verified: !u.verified }, btn, row);
    });
    // নিষিদ্ধ টগল — নিজেকে বা সুপার অ্যাডমিনকে নয়
    if (!isMe && !targetSuper) {
      mkBtn(u.is_banned ? t("unban") : t("ban"), "btn-light", async function (btn) {
        if (!u.is_banned && !confirm("Ban " + (u.name || "this user") + "? They won't be able to use the site.")) return;
        await adminProfileAction(u, { is_banned: !u.is_banned }, btn, row);
      });
    }
    // ভূমিকা — শুধু সুপার অ্যাডমিন বদলাতে পারে; কারও সুপার-অ্যাডমিন ভূমিকা বদলায় না
    if (isSuperAdmin() && !isMe && !targetSuper) {
      if (u.role === "admin") {
        mkBtn(t("remove_admin"), "btn-light", async function (btn) {
          if (!confirm("Remove admin rights from " + (u.name || "this user") + "?")) return;
          await adminProfileAction(u, { role: "user" }, btn, row);
        });
      } else {
        mkBtn(t("make_admin"), "btn-light", async function (btn) {
          if (!confirm("Make " + (u.name || "this user") + " an admin? They will be able to moderate the whole site.")) return;
          await adminProfileAction(u, { role: "admin" }, btn, row);
        });
      }
    }
    // সব কন্টেন্ট মোছা + অ্যাকাউন্ট নিষিদ্ধ (লগইন রেকর্ড মোছা শুধু ড্যাশবোর্ড থেকে হয়)
    if (!isMe && !targetSuper) {
      mkBtn(t("delete_all_content"), "btn-danger", async function (btn) {
        if (!confirm("Delete ALL posts and comments by " + (u.name || "this user") + " and ban the account? This can't be undone.")) return;
        btn.disabled = true;
        try {
          var dp = await sb.from("posts").delete().eq("user_id", u.id);
          if (dp.error) throw dp.error;
          var dc = await sb.from("comments").delete().eq("user_id", u.id);
          if (dc.error) throw dc.error;
          var ub = await sb.from("profiles").update({ is_banned: true }).eq("id", u.id);
          if (ub.error) throw ub.error;
          u.is_banned = true;
          logAdminAudit("content_delete", "user", u.id, "@" + (u.username || ""));
          toast("Content deleted and account banned", "success");
          row.replaceWith(adminUserRow(u));
        } catch (e) {
          toast(errMsg(e), "error");
          btn.disabled = false;
        }
      });
    }
    // অ্যাকাউন্ট পুরোপুরি মোছা (শুধু সুপার অ্যাডমিন) — "Delete all content"-এর
    // থেকে আলাদা: এতে প্রোফাইল সারিসহ ব্যবহারকারীর সব ডেটাই মুছে যায়
    // (migration v12-এর অ্যাডমিন DELETE পলিসি)। লগইন (auth) রেকর্ডটি শুধু
    // Supabase Dashboard থেকে মোছা যায় — SETUP.md দ্রষ্টব্য।
    if (isSuperAdmin() && !isMe && !targetSuper) {
      mkBtn(t("delete_account"), "btn-danger", async function (btn) {
        if (!confirm("DELETE ACCOUNT: permanently erase " + (u.name || "this user") + " (@" + (u.username || "") + ") and ALL their data — posts, comments, messages, stories, everything? This can't be undone.")) return;
        var typed = window.prompt("To confirm, type the username: " + (u.username || ""));
        if (typed !== u.username) { toast("Username didn't match — deletion cancelled", "error"); return; }
        btn.disabled = true;
        try {
          await adminEraseUser(u.id);
          logAdminAudit("account_delete", "user", u.id, "@" + (u.username || ""));
          toast(t("account_deleted"), "success");
          row.remove();
          $("adminUserEmpty").classList.toggle("hidden", $("adminUserList").children.length > 0);
        } catch (e) {
          toast(errMsg(e), "error");
          btn.disabled = false;
        }
      });
    }
  }

  // ব্যবহারকারীর সব ডেটা FK-নিরাপদ ক্রমে মুছি, প্রোফাইল সারি একদম শেষে।
  // যেসব সারি অন্য টেবিল থেকে এই ব্যবহারকারীর পোস্ট/স্টোরির দিকে ইশারা করে
  // (লাইক/কমেন্ট/পোল-অপশন/সেভ/রিপোর্ট/নোটিফিকেশন), সেগুলো পোস্ট/স্টোরি মোছার
  // সময় ডাটাবেসের ON DELETE CASCADE-এ নিজে থেকেই মুছে যায়।
  async function adminEraseUser(id) {
    async function del(table, col, val) {
      var r = await sb.from(table).delete().eq(col, val);
      if (r.error) throw r.error;
    }
    await del("notifications", "user_id", id);      // তার কাছে যাওয়া নোটিফিকেশন
    await del("notifications", "actor_id", id);     // সে অভিনেতা যেগুলোতে
    await del("messages", "sender_id", id);
    await del("messages", "receiver_id", id);
    await del("likes", "user_id", id);              // রিঅ্যাকশন (পোস্ট)
    await del("comment_likes", "user_id", id);      // রিঅ্যাকশন (কমেন্ট)
    await del("comments", "user_id", id);
    await del("poll_votes", "user_id", id);
    await del("saves", "user_id", id);
    await del("blocks", "blocker_id", id);
    await del("blocks", "blocked_id", id);
    await del("follows", "follower_id", id);
    await del("follows", "following_id", id);
    await del("friend_requests", "sender_id", id);
    await del("friend_requests", "receiver_id", id);
    await del("follow_requests", "requester_id", id);
    await del("follow_requests", "target_id", id);
    await del("reports", "reporter_id", id);
    await del("story_views", "viewer_id", id);
    await del("stories", "user_id", id);
    await del("group_members", "user_id", id);
    // সে যেসব গ্রুপ বানিয়েছে: গ্রুপের পোস্ট → সদস্যপদ → গ্রুপ (Groups ট্যাবের ক্রম)
    var gr = await sb.from("groups").select("id").eq("created_by", id);
    if (gr.error) throw gr.error;
    var created = gr.data || [];
    for (var i = 0; i < created.length; i++) {
      await del("posts", "group_id", created[i].id);
      await del("group_members", "group_id", created[i].id);
      await del("groups", "id", created[i].id);
    }
    await del("posts", "user_id", id);
    await del("profiles", "id", id);                // প্রোফাইল সারি — সবার শেষে
  }

  // ---- প্রোফাইল এডিট মোডাল (যেকোনো ব্যবহারকারীর) ----
  var adminEditTarget = null;
  var adminEditRowEl = null;
  function adminEditShowError(msg) {
    var e = $("adminEditError");
    e.textContent = msg || "";
    e.classList.toggle("hidden", !msg);
  }
  function openAdminEditUser(u, row) {
    adminEditTarget = u;
    adminEditRowEl = row || null;
    $("aeName").value = u.name || "";
    $("aeUsername").value = u.username || "";
    $("aeBio").value = u.bio || "";
    $("aeCity").value = u.city || "";
    $("aeWork").value = u.work || "";
    $("aeEducation").value = u.education || "";
    $("aeWebsite").value = u.website || "";
    adminEditShowError("");
    $("adminEditModal").classList.remove("hidden");
  }
  function closeAdminEditModal() {
    $("adminEditModal").classList.add("hidden");
    adminEditTarget = null;
    adminEditRowEl = null;
  }
  $("adminEditCloseBtn").addEventListener("click", closeAdminEditModal);
  $("adminEditCancelBtn").addEventListener("click", closeAdminEditModal);
  $("adminEditModal").addEventListener("click", function (ev) { if (ev.target === this) closeAdminEditModal(); });
  $("adminEditForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var u = adminEditTarget;
    if (!u) return;
    var name = $("aeName").value.trim();
    var username = $("aeUsername").value.trim().toLowerCase();
    if (!name) { adminEditShowError(t("name_required")); return; }
    if (!validUsername(username)) { adminEditShowError(t("username_invalid")); return; }
    var btn = $("adminEditSaveBtn");
    btn.disabled = true;
    try {
      if (username !== u.username) {
        // অনন্যতা যাচাই — এই ব্যবহারকারীকে বাদ দিয়ে অন্য কারো আছে কিনা
        var chk = await sb.from("profiles").select("id").eq("username", username).neq("id", u.id).maybeSingle();
        if (chk.error) throw chk.error;
        if (chk.data) { adminEditShowError(t("username_taken")); return; }
      }
      var patch = {
        name: name,
        username: username,
        bio: $("aeBio").value.trim(),
        city: $("aeCity").value.trim(),
        work: $("aeWork").value.trim(),
        education: $("aeEducation").value.trim(),
        website: $("aeWebsite").value.trim(),
      };
      var r = await sb.from("profiles").update(patch).eq("id", u.id).select("id");
      if (r.error) throw r.error;
      if (!r.data || !r.data.length) throw new Error("Profile could not be updated");
      Object.assign(u, patch);
      logAdminAudit("profile_edit", "user", u.id, "@" + (u.username || ""));
      var row = adminEditRowEl;
      closeAdminEditModal();
      if (state.me && u.id === state.me.id) { state.me = Object.assign(state.me, patch); paintMe(); }
      if (row) row.replaceWith(adminUserRow(u));
      toast(t("settings_saved"), "success");
    } catch (e) {
      adminEditShowError(errMsg(e));
    } finally {
      btn.disabled = false;
    }
  });
  async function adminProfileAction(u, patch, btn, row) {
    btn.disabled = true;
    var oldRole = u.role;
    try {
      var r = await sb.from("profiles").update(patch).eq("id", u.id).select("id");
      if (r.error) throw r.error;
      if (!r.data || !r.data.length) throw new Error("Profile could not be updated");
      Object.assign(u, patch);
      var auditAction = null; auditDetail = "@" + (u.username || "");
      if (Object.prototype.hasOwnProperty.call(patch, "role")) {
        auditAction = "role_change";
        auditDetail = (oldRole || "user") + " → " + patch.role + " (@" + (u.username || "") + ")";
      } else if (Object.prototype.hasOwnProperty.call(patch, "is_banned")) {
        auditAction = patch.is_banned ? "user_ban" : "user_unban";
      } else if (Object.prototype.hasOwnProperty.call(patch, "verified")) {
        auditAction = patch.verified ? "verify" : "unverify";
      }
      if (auditAction) logAdminAudit(auditAction, "user", u.id, auditDetail);
      toast(t("settings_saved"), "success");
      row.replaceWith(adminUserRow(u));
    } catch (e) {
      toast(errMsg(e), "error");
      btn.disabled = false;
    }
  }

  // ---- রিপোর্ট: খোলা রিপোর্ট নিষ্পত্তি ----
  async function loadAdminReports() {
    var list = $("adminReportList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("reports")
        .select("id, reporter_id, post_id, reported_user_id, reason, status, created_at")
        .eq("status", "open").order("created_at", { ascending: false }).limit(50);
      if (r.error) throw r.error;
      var reports = r.data || [];
      paintAdminReportBadge(reports.length);
      var reporters = await fetchProfilesByIds(reports.map(function (x) { return x.reporter_id; })
        .concat(reports.map(function (x) { return x.reported_user_id; }).filter(Boolean)));
      var postMap = {};
      var postIds = reports.map(function (x) { return x.post_id; });
      if (postIds.length) {
        var pr = await sb.from("posts").select("id, content, image_url, video_url, user_id").in("id", postIds);
        (pr.data || []).forEach(function (p) { postMap[p.id] = p; });
      }
      list.innerHTML = "";
      reports.forEach(function (rep) { list.appendChild(adminReportRow(rep, reporters[rep.reporter_id], postMap[rep.post_id], reporters[rep.reported_user_id])); });
      $("adminReportEmpty").classList.toggle("hidden", reports.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load reports: " + errMsg(e), "error");
    }
  }
  function afterAdminReportHandled() {
    var left = $("adminReportList").children.length;
    $("adminReportEmpty").classList.toggle("hidden", left > 0);
    paintAdminReportBadge(left);
  }
  function paintAdminVerificationBadge(n) {
    var b = $("adminVerificationBadge");
    if (!b) return;
    b.textContent = bn(n);
    b.classList.toggle("hidden", !n);
  }

  // ---- যাচাইয়ের অনুরোধ: অ্যাডমিন অনুমোদন/প্রত্যাখ্যান (migration v28) ----
  async function loadAdminVerification() {
    var list = $("adminVerifList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("verification_requests")
        .select("id, user_id, note, status, created_at, profiles!verification_requests_user_id_fkey ( id, name, username, avatar_url, verified )")
        .eq("status", "pending").order("created_at", { ascending: false }).limit(50);
      if (r.error) throw r.error;
      var reqs = r.data || [];
      paintAdminVerificationBadge(reqs.length);
      list.innerHTML = "";
      reqs.forEach(function (req) { list.appendChild(adminVerifRow(req)); });
      $("adminVerifEmpty").classList.toggle("hidden", reqs.length > 0);
      loadAdminVerifDecided();
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load verification requests: " + errMsg(e), "error");
    }
  }
  async function loadAdminVerifDecided() {
    var list = $("adminVerifDecidedList");
    if (!list) return;
    try {
      var r = await sb.from("verification_requests")
        .select("id, user_id, note, status, created_at, decided_at, profiles!verification_requests_user_id_fkey ( id, name, username, avatar_url, verified )")
        .neq("status", "pending").order("decided_at", { ascending: false }).limit(20);
      if (r.error) throw r.error;
      var rows = r.data || [];
      list.innerHTML = "";
      rows.forEach(function (req) {
        var u = req.profiles || { name: "User" };
        var row = el("div", "person-row");
        var av = el("span");
        av.innerHTML = avatarHTML(u);
        row.appendChild(av);
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(u) + ' <span class="role-chip">' +
          esc(req.status === "approved" ? t("verification_approved") : t("verification_rejected")) + '</span></div>' +
          '<div class="p-user">@' + esc(u.username || "") + ' · ' + esc(timeAgo(req.decided_at || req.created_at)) + '</div>';
        row.appendChild(info);
        list.appendChild(row);
      });
      $("adminVerifDecidedEmpty").classList.toggle("hidden", rows.length > 0);
    } catch (e) { /* নিষ্পত্তির তালিকা ঐচ্ছিক */ }
  }
  function adminVerifRow(req) {
    var u = req.profiles || { name: "User" };
    var row = el("div", "person-row");
    var av = el("span");
    av.innerHTML = avatarHTML(u);
    av.style.cursor = "pointer";
    av.addEventListener("click", function () { navTo("profile", u.id); });
    row.appendChild(av);
    var info = el("button", "person-info");
    info.type = "button";
    var noteHtml = (req.note || "").trim()
      ? '<div class="p-bio">' + esc(t("verification_note_label")) + ': ' + esc(req.note) + '</div>'
      : "";
    info.innerHTML = '<div class="p-name">' + nameHtml(u) + '</div>' +
      '<div class="p-user">@' + esc(u.username || "") + ' · ' + esc(timeAgo(req.created_at)) + '</div>' + noteHtml;
    info.addEventListener("click", function () { navTo("profile", u.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions wrap");
    var approveBtn = el("button", "btn btn-primary", t("verification_approve"));
    approveBtn.type = "button";
    approveBtn.addEventListener("click", function () { decideVerification(req, u, true, approveBtn, row); });
    acts.appendChild(approveBtn);
    var rejectBtn = el("button", "btn btn-light", t("verification_reject"));
    rejectBtn.type = "button";
    rejectBtn.addEventListener("click", function () { decideVerification(req, u, false, rejectBtn, row); });
    acts.appendChild(rejectBtn);
    row.appendChild(acts);
    return row;
  }
  async function decideVerification(req, u, approve, btn, row) {
    btn.disabled = true;
    try {
      // B10/v57: pending-শর্তসহ atomic সিদ্ধান্ত+ব্যাজ+নোটিফিকেশন —
      // cancel/দুই-অ্যাডমিন race-এ ভুল ব্যাজ আর নয়
      var r = await sb.rpc("decide_verification", { p_request_id: req.id, p_approve: approve });
      if (r.error) throw r.error;
      if (!r.data) {
        toast(t("verification_already_pending"), "error");
        row.remove();
        loadAdminVerification();
        return;
      }
      logAdminAudit(approve ? "verify" : "verification_reject", "user", req.user_id, "@" + (u.username || ""));
      toast(approve ? t("verification_approved") : t("verification_rejected"), "success");
      row.remove();
      var left = $("adminVerifList").children.length;
      $("adminVerifEmpty").classList.toggle("hidden", left > 0);
      paintAdminVerificationBadge(left);
      loadAdminVerifDecided();
    } catch (e) {
      toast(errMsg(e), "error");
      btn.disabled = false;
    }
  }
  function adminReportRow(rep, reporter, post, reportedUser) {
    var row = el("div", "person-row");
    var av = el("span");
    av.innerHTML = avatarHTML(reporter || { name: "User" });
    row.appendChild(av);
    var info = el("div", "person-info");
    var snippet = post
      ? ((post.content || "").trim() || (post.video_url ? "Video post" : (post.audio_url ? "Voice post" : (post.image_url ? "Photo post" : "Post"))))
      : (rep.reported_user_id
          ? ("Profile: " + ((reportedUser && reportedUser.name) || "User"))
          : "Post no longer available");
    if (snippet.length > 90) snippet = snippet.slice(0, 90) + "…";
    info.innerHTML = '<div class="p-name"><span class="report-reason">' + esc(rep.reason || "Report") + "</span></div>" +
      '<div class="p-user">' + esc(t("reported_by").replace("{name}", (reporter && reporter.name) || "User")) + " · " + timeAgo(rep.created_at) + "</div>" +
      '<div class="p-bio">' + esc(snippet) + "</div>";
    row.appendChild(info);
    var acts = el("div", "person-actions wrap");
    if (!post && rep.reported_user_id) {
      var viewProfBtn = el("button", "btn btn-light", "View profile");
      viewProfBtn.type = "button";
      viewProfBtn.addEventListener("click", function () { navTo("profile", rep.reported_user_id); });
      acts.appendChild(viewProfBtn);
    }
    if (post) {
      var viewBtn = el("button", "btn btn-light", t("view_post"));
      viewBtn.type = "button";
      viewBtn.addEventListener("click", function () { navTo("post", rep.post_id); });
      acts.appendChild(viewBtn);
      var delBtn = el("button", "btn btn-danger", t("delete_post"));
      delBtn.type = "button";
      delBtn.addEventListener("click", async function () {
        if (!confirm("Delete this post? This can't be undone.")) return;
        delBtn.disabled = true;
        try {
          var d = await sb.from("posts").delete().eq("id", rep.post_id);
          if (d.error) throw d.error;
          var u = await sb.from("reports").update({ status: "resolved" }).eq("id", rep.id);
          if (u.error) throw u.error;
          logAdminAudit("post_delete", "post", rep.post_id, snippet);
          toast("Post deleted", "success");
          row.remove();
          afterAdminReportHandled();
        } catch (e) {
          toast(errMsg(e), "error");
          delBtn.disabled = false;
        }
      });
      acts.appendChild(delBtn);
    }
    var disBtn = el("button", "btn btn-light", t("dismiss"));
    disBtn.type = "button";
    disBtn.addEventListener("click", async function () {
      disBtn.disabled = true;
      try {
        var u2 = await sb.from("reports").update({ status: "dismissed" }).eq("id", rep.id);
        if (u2.error) throw u2.error;
        logAdminAudit("report_dismiss", "report", rep.id, rep.reason || "");
        toast(t("settings_saved"), "success");
        row.remove();
        afterAdminReportHandled();
      } catch (e) {
        toast(errMsg(e), "error");
        disBtn.disabled = false;
      }
    });
    acts.appendChild(disBtn);
    row.appendChild(acts);
    return row;
  }

  // ---- পোস্ট: সাইটের সর্বশেষ পোস্ট মডারেশন ----
  async function loadAdminPosts() {
    var list = $("adminPostList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("posts")
        .select("id, user_id, content, image_url, video_url, created_at, profiles!posts_user_id_fkey ( id, name, username, avatar_url, verified )")
        .order("created_at", { ascending: false }).limit(30);
      if (r.error) throw r.error;
      var posts = r.data || [];
      list.innerHTML = "";
      posts.forEach(function (p) {
        var row = el("div", "person-row");
        var author = p.profiles || { name: "User" };
        var av = el("span");
        av.innerHTML = avatarHTML(author);
        av.style.cursor = "pointer";
        av.addEventListener("click", function () { navTo("profile", p.user_id); });
        row.appendChild(av);
        var info = el("div", "person-info");
        var snippet = (p.content || "").trim() || (p.video_url ? "Video post" : (p.audio_url ? "Voice post" : (p.image_url ? "Photo post" : "Post")));
        if (snippet.length > 110) snippet = snippet.slice(0, 110) + "…";
        info.innerHTML = '<div class="p-name">' + nameHtml(author) + '</div><div class="p-user">' + esc(snippet) + '</div><div class="p-user">' + timeAgo(p.created_at) + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions");
        var viewBtn = el("button", "btn btn-light", t("view_post"));
        viewBtn.type = "button";
        viewBtn.addEventListener("click", function () { navTo("post", p.id); });
        acts.appendChild(viewBtn);
        var delBtn = el("button", "btn btn-danger", t("delete_post"));
        delBtn.type = "button";
        delBtn.addEventListener("click", async function () {
          if (!confirm("Delete this post? This can't be undone.")) return;
          delBtn.disabled = true;
          try {
            var d = await sb.from("posts").delete().eq("id", p.id);
            if (d.error) throw d.error;
            logAdminAudit("post_delete", "post", p.id, snippet);
            toast("Post deleted", "success");
            row.remove();
            $("adminPostEmpty").classList.toggle("hidden", $("adminPostList").children.length > 0);
          } catch (e) {
            toast(errMsg(e), "error");
            delBtn.disabled = false;
          }
        });
        acts.appendChild(delBtn);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("adminPostEmpty").classList.toggle("hidden", posts.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load posts: " + errMsg(e), "error");
    }
  }

  // ---- গ্রুপ: সব গ্রুপ মডারেশন ----
  async function loadAdminGroups() {
    var list = $("adminGroupList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("groups").select("id, name, description, privacy, created_by, created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var groups = r.data || [];
      var counts = await groupMemberCounts(groups.map(function (g) { return g.id; }));
      var creators = await fetchProfilesByIds(groups.map(function (g) { return g.created_by; }));
      list.innerHTML = "";
      groups.forEach(function (g) {
        var row = el("div", "person-row");
        var ico = el("span", "group-row-ico");
        ico.innerHTML = icon("groups", 22);
        row.appendChild(ico);
        var info = el("div", "person-info");
        var n = counts[g.id] || 0;
        var creator = creators[g.created_by];
        info.innerHTML = '<div class="p-name">' + esc(g.name) + '</div><div class="p-user">' +
          bn(n) + (n === 1 ? " member" : " members") +
          (g.privacy === "private" ? " · " + esc(t("group_private")) : "") +
          (creator ? " · by " + esc(creator.name) : "") + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions wrap");
        var openBtn = el("button", "btn btn-light", t("open_group"));
        openBtn.type = "button";
        openBtn.addEventListener("click", function () { navTo("group", g.id); });
        acts.appendChild(openBtn);
        var delBtn = el("button", "btn btn-danger", t("delete_group"));
        delBtn.type = "button";
        delBtn.addEventListener("click", async function () {
          if (!confirm("Delete the group \"" + (g.name || "") + "\"? Its posts and memberships will also be removed. This can't be undone.")) return;
          delBtn.disabled = true;
          try {
            // FK-নিরাপদ ক্রম: আগে গ্রুপের পোস্ট, তারপর সদস্যপদ, শেষে গ্রুপ নিজে
            var dp = await sb.from("posts").delete().eq("group_id", g.id);
            if (dp.error) throw dp.error;
            var dm = await sb.from("group_members").delete().eq("group_id", g.id);
            if (dm.error) throw dm.error;
            var dg = await sb.from("groups").delete().eq("id", g.id);
            if (dg.error) throw dg.error;
            logAdminAudit("group_delete", "group", g.id, g.name || "");
            toast("Group deleted", "success");
            row.remove();
            $("adminGroupEmpty").classList.toggle("hidden", $("adminGroupList").children.length > 0);
          } catch (e) {
            toast(errMsg(e), "error");
            delBtn.disabled = false;
          }
        });
        acts.appendChild(delBtn);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("adminGroupEmpty").classList.toggle("hidden", groups.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load groups: " + errMsg(e), "error");
    }
  }

  // ---- পেজ: তালিকা + যেকোনো পেজ মোছা (FK-নিরাপদ) ----
  async function loadAdminPages() {
    var list = $("adminPageList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("pages").select("id, name, category, about, avatar_url, created_by, created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var pages = r.data || [];
      var counts = await pageFollowerCounts(pages.map(function (pg) { return pg.id; }));
      var creators = await fetchProfilesByIds(pages.map(function (pg) { return pg.created_by; }));
      list.innerHTML = "";
      pages.forEach(function (pg) {
        var row = el("div", "person-row");
        var av = el("span");
        av.innerHTML = pg.avatar_url
          ? '<img class="avatar-img" src="' + esc(pg.avatar_url) + '" alt="">'
          : '<span class="group-row-ico">' + icon("flag", 22) + "</span>";
        row.appendChild(av);
        var info = el("div", "person-info");
        var n = counts[pg.id] || 0;
        var creator = creators[pg.created_by];
        info.innerHTML = '<div class="p-name">' + esc(pg.name) + '</div><div class="p-user">' +
          esc(pg.category || "Page") + " · " + bn(n) + (n === 1 ? " follower" : " followers") +
          (creator ? " · by " + esc(creator.name) : "") + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions wrap");
        var openBtn = el("button", "btn btn-light", t("open_page"));
        openBtn.type = "button";
        openBtn.addEventListener("click", function () { navTo("page", pg.id); });
        acts.appendChild(openBtn);
        var delBtn = el("button", "btn btn-danger", t("delete_page"));
        delBtn.type = "button";
        delBtn.addEventListener("click", async function () {
          if (!confirm(t("delete_page_confirm").replace("{name}", pg.name || ""))) return;
          delBtn.disabled = true;
          try {
            // FK-নিরাপদ ক্রম: আগে পেজের পোস্ট, তারপর ফলোয়ার/অ্যাডমিন, শেষে পেজ নিজে
            var dp = await sb.from("posts").delete().eq("page_id", pg.id);
            if (dp.error) throw dp.error;
            var df = await sb.from("page_followers").delete().eq("page_id", pg.id);
            if (df.error) throw df.error;
            var da = await sb.from("page_admins").delete().eq("page_id", pg.id);
            if (da.error) throw da.error;
            var dg = await sb.from("pages").delete().eq("id", pg.id);
            if (dg.error) throw dg.error;
            logAdminAudit("page_delete", "page", pg.id, pg.name || "");
            toast(t("page_deleted"), "success");
            row.remove();
            $("adminPageEmpty").classList.toggle("hidden", $("adminPageList").children.length > 0);
          } catch (e) {
            toast(errMsg(e), "error");
            delBtn.disabled = false;
          }
        });
        acts.appendChild(delBtn);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("adminPageEmpty").classList.toggle("hidden", pages.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load pages: " + errMsg(e), "error");
    }
  }

  // ---- স্টোরি: শেষ ২৪ ঘণ্টার সক্রিয় স্টোরি মডারেশন ----
  async function loadAdminStories() {
    var list = $("adminStoryList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      var r = await sb.from("stories")
        .select("id, user_id, image_url, created_at, profiles!stories_user_id_fkey ( id, name, username, avatar_url, verified )")
        .gt("created_at", since)
        .order("created_at", { ascending: false }).limit(30);
      if (r.error) throw r.error;
      var stories = r.data || [];
      list.innerHTML = "";
      stories.forEach(function (s) {
        var author = s.profiles || { name: "User" };
        var row = el("div", "person-row");
        var thumb = el("img", "admin-story-thumb");
        thumb.src = s.image_url || "";
        thumb.alt = "";
        thumb.loading = "lazy";
        row.appendChild(thumb);
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(author) + '</div><div class="p-user">' +
          esc(t("photo_story")) + " · " + timeAgo(s.created_at) + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions");
        var delBtn = el("button", "btn btn-danger", t("delete_story"));
        delBtn.type = "button";
        delBtn.addEventListener("click", async function () {
          if (!confirm("Delete this story? This can't be undone.")) return;
          delBtn.disabled = true;
          try {
            var d = await sb.from("stories").delete().eq("id", s.id);
            if (d.error) throw d.error;
            logAdminAudit("story_delete", "story", s.id, author.name || "User");
            toast("Story deleted", "success");
            row.remove();
            $("adminStoryEmpty").classList.toggle("hidden", $("adminStoryList").children.length > 0);
          } catch (e) {
            toast(errMsg(e), "error");
            delBtn.disabled = false;
          }
        });
        acts.appendChild(delBtn);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("adminStoryEmpty").classList.toggle("hidden", stories.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load stories: " + errMsg(e), "error");
    }
  }

  // ---- মেসেজ তদারকি (শুধু সুপার অ্যাডমিন, read-only) ----
  // migration v12-এর messages_select_admin পলিসি দিয়ে সবার মেসেজ পড়া যায়;
  // এখানে কোনো update/delete পাঠানো হয় না — "পড়া হয়েছে" চিহ্নও পড়ে না।
  var adminMsgProfiles = {};
  async function loadAdminMessages() {
    if (!isSuperAdmin()) return;
    $("adminThreadWrap").classList.add("hidden");
    $("adminMsgList").classList.remove("hidden");
    var list = $("adminMsgList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("messages").select("*")
        .order("created_at", { ascending: false }).limit(300);
      if (r.error) throw r.error;
      var byPair = {};
      var pairOrder = [];
      (r.data || []).forEach(function (m) {
        var a = m.sender_id < m.receiver_id ? m.sender_id : m.receiver_id;
        var b = m.sender_id < m.receiver_id ? m.receiver_id : m.sender_id;
        var key = a + "|" + b;
        if (!byPair[key]) { byPair[key] = { a: a, b: b, last: m, count: 0 }; pairOrder.push(byPair[key]); }
        byPair[key].count++;
      });
      var pairs = pairOrder.slice(0, 30);
      var ids = [];
      pairs.forEach(function (p) { ids.push(p.a, p.b); });
      adminMsgProfiles = await fetchProfilesByIds(ids);
      list.innerHTML = "";
      pairs.forEach(function (p) {
        var pa = adminMsgProfiles[p.a] || { id: p.a, name: "User", username: "" };
        var pb = adminMsgProfiles[p.b] || { id: p.b, name: "User", username: "" };
        var row = el("div", "person-row");
        var av = el("span");
        av.innerHTML = avatarHTML(pa);
        row.appendChild(av);
        var info = el("button", "person-info");
        info.type = "button";
        var snippet = msgSnippet(p.last);
        if (snippet.length > 70) snippet = snippet.slice(0, 70) + "…";
        info.innerHTML = '<div class="p-name">' + esc(pa.name || "User") + " · " + esc(pb.name || "User") + '</div>' +
          '<div class="p-user">' + esc(snippet) + "</div>" +
          '<div class="p-user">' + bn(p.count) + (p.count === 1 ? " message" : " messages") + " · " + timeAgo(p.last.created_at) + "</div>";
        info.addEventListener("click", function () { openAdminThread(p.a, p.b); });
        row.appendChild(info);
        list.appendChild(row);
      });
      $("adminMsgEmpty").classList.toggle("hidden", pairs.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load messages: " + errMsg(e), "error");
    }
  }
  async function openAdminThread(aId, bId) {
    var pa = adminMsgProfiles[aId] || { id: aId, name: "User" };
    var pb = adminMsgProfiles[bId] || { id: bId, name: "User" };
    $("adminMsgList").classList.add("hidden");
    $("adminMsgEmpty").classList.add("hidden");
    $("adminThreadWrap").classList.remove("hidden");
    $("adminThreadTitle").textContent = (pa.name || "User") + " · " + (pb.name || "User");
    var wrap = $("adminThreadList");
    wrap.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      // দুই দিকের মেসেজ আলাদা কুয়েরিতে এনে সময় অনুযায়ী মার্জ করি
      var q1 = await sb.from("messages").select("*")
        .eq("sender_id", aId).eq("receiver_id", bId)
        .order("created_at", { ascending: true }).limit(200);
      if (q1.error) throw q1.error;
      var q2 = await sb.from("messages").select("*")
        .eq("sender_id", bId).eq("receiver_id", aId)
        .order("created_at", { ascending: true }).limit(200);
      if (q2.error) throw q2.error;
      var msgs = (q1.data || []).concat(q2.data || []);
      msgs.sort(function (x, y) { return new Date(x.created_at) - new Date(y.created_at); });
      wrap.innerHTML = "";
      var lastDayKey = "";
      msgs.forEach(function (m) {
        var dk = dayKey(m.created_at);
        if (dk && dk !== lastDayKey) {
          lastDayKey = dk;
          var sep = el("div", "msg-day-sep");
          sep.appendChild(el("span", null, dayLabel(m.created_at)));
          wrap.appendChild(sep);
        }
        if (m.call_info) {
          var ci = callInfoLabel(m.call_info);
          var callWrap = el("div", "msg-call-wrap");
          callWrap.setAttribute("data-msg-id", m.id);
          var pill = el("div", "msg-call-row" + (ci.missed ? " missed" : ""));
          pill.innerHTML = icon(ci.kind === "video" ? "videoCam" : "phone", 15) +
            "<span>" + esc(ci.text) + "</span>" +
            '<span class="msg-call-time">' + esc(clockTime(m.created_at)) + "</span>";
          callWrap.appendChild(pill);
          wrap.appendChild(callWrap);
          return;
        }
        var fromA = m.sender_id === aId;
        var sender = fromA ? pa : pb;
        var row = el("div", "msg-row" + (fromA ? " mine" : ""));
        var bubble = el("div", "msg-bubble");
        var inner = '<div class="admin-msg-sender">' + esc(sender.name || "User") + "</div>";
        if (m.image_url) inner += '<img class="msg-image" src="' + esc(m.image_url) + '" alt="Photo" loading="lazy">';
        if (m.audio_url) inner += '<audio class="msg-audio" controls preload="metadata" src="' + esc(m.audio_url) + '"></audio>';
        if (m.video_url) inner += '<video class="msg-video" controls playsinline preload="metadata" src="' + esc(m.video_url) + '"></video>';
        if (isLocationMsg(m)) inner += locationCardHtml(m);
        if (isStickerMsg(m)) inner += '<span class="msg-sticker">' + esc(stickerGlyph(m)) + "</span>";
        if ((m.content || "").trim()) inner += "<div>" + richTextHtml(m.content) + "</div>";
        inner += '<div class="msg-time">' + esc(clockTime(m.created_at)) + "</div>";
        bubble.innerHTML = inner;
        row.appendChild(bubble);
        wrap.appendChild(row);
      });
      if (!msgs.length) wrap.innerHTML = '<div class="empty-state"><p>No messages in this conversation.</p></div>';
      wrap.scrollTop = wrap.scrollHeight;
    } catch (e) {
      wrap.innerHTML = "";
      toast("Couldn't load conversation: " + errMsg(e), "error");
    }
  }
  $("adminThreadBackBtn").addEventListener("click", function () {
    $("adminThreadWrap").classList.add("hidden");
    $("adminMsgList").classList.remove("hidden");
    $("adminMsgEmpty").classList.toggle("hidden", $("adminMsgList").children.length > 0);
  });

  // ---- সাইট সেটিংস (শুধু সুপার অ্যাডমিন) ----
  function fillAdminSettings() {
    if (!isSuperAdmin()) return;
    $("setSiteName").value = state.siteSettings.site_name || "";
    $("setAnnouncement").value = state.siteSettings.announcement || "";
    $("setMaintenanceToggle").checked = state.siteSettings.maintenance === "on";
    $("setSignupsToggle").checked = state.siteSettings.signups !== "closed";
  }
  $("setSiteNameSave").addEventListener("click", async function () {
    var btn = this;
    btn.disabled = true;
    try {
      var v = $("setSiteName").value.trim();
      if (!v) { toast("Site name can't be empty", "error"); return; }
      await saveSiteSetting("site_name", v);
      paintBrand();
      logAdminAudit("settings_change", "settings", null, "site_name → " + v);
      toast(t("settings_saved"), "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false;
    }
  });
  $("setAnnouncementSave").addEventListener("click", async function () {
    var btn = this;
    btn.disabled = true;
    try {
      await saveSiteSetting("announcement", $("setAnnouncement").value.trim());
      paintAnnouncement();
      logAdminAudit("settings_change", "settings", null, "announcement updated");
      toast(t("settings_saved"), "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false;
    }
  });
  $("setMaintenanceToggle").addEventListener("change", async function () {
    var on = this.checked;
    try {
      await saveSiteSetting("maintenance", on ? "on" : "off");
      logAdminAudit("settings_change", "settings", null, "maintenance " + (on ? "on" : "off"));
      toast(t("settings_saved"), "success");
    } catch (e) {
      this.checked = !on;
      toast(errMsg(e), "error");
    }
  });
  $("setSignupsToggle").addEventListener("change", async function () {
    var open = this.checked;
    try {
      await saveSiteSetting("signups", open ? "open" : "closed");
      logAdminAudit("settings_change", "settings", null, "signups " + (open ? "open" : "closed"));
      toast(t("settings_saved"), "success");
    } catch (e) {
      this.checked = !open;
      toast(errMsg(e), "error");
    }
  });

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

  // ---------------- নেভিগেশন + হ্যাশ রাউটিং ----------------
  var PAGES = ["feed", "post", "profile", "people", "notifications", "messages",
    "settings", "menu", "saved", "memories", "help", "legal", "activity", "blocks", "hidden",
    "account", "security", "gallery", "reels", "watch", "composer", "groups", "group", "admin", "hashtag", "explore", "events", "event", "pages", "page", "ludo", "ludogame", "ask", "askinbox", "rooms", "room", "friendship", "calendar"];

  // Supabase অথ রিডাইরেক্টের হ্যাশ (#access_token=…&type=signup/recovery) অ্যাপ-রাউট নয় —
  // এটা supabase-js নিজে পড়ে (detectSessionInUrl); রাউটার যেন একে রাউট ভেবে না বসে।
  function isAuthCallbackHash() {
    var h = location.hash || "";
    return h.indexOf("access_token") !== -1 ||
      h.indexOf("type=recovery") !== -1 ||
      h.indexOf("type=signup") !== -1 ||
      h.indexOf("error=") !== -1 ||
      h.indexOf("error_code=") !== -1;
  }
  var PEOPLE_TABS = ["all", "requests", "friends", "suggest"];
  var LEGAL_SECTIONS = ["terms", "privacy", "standards"];
  var pendingRoute = null;  // লগইনের আগে আসা রাউট — লগইনের পর প্রয়োগ হয়
  var lastRoute = "";       // বর্তমানে সক্রিয় রাউট (location.hash-এর সাথে মিলিয়ে রাখা)

  function navTo(page, param, skipRoute) {
    // অ্যাডমিন প্যানেল শুধু অ্যাডমিনদের — সরাসরি লিংক/রাউট দিয়েও ঢোকা যায় না
    if (page === "admin" && !isAdmin()) {
      toast(t("admin_only"), "error");
      page = "feed";
      param = undefined;
    }
    // হোস্ট ভুল করে অন্য পেজে গেলে সবার রুম শেষ হয়ে যাবে — আগে নিশ্চিত হই
    if (page !== "room" && state.page === "room" && typeof room !== "undefined" && room
        && state.me && room.hostId === state.me.id) {
      if (!confirm(t("confirm_end_room"))) return;
    }
    state.page = page;
    // লুডু গেম ছাড়লে লাইভ চ্যানেল + পোলিং থামাই (আবার ঢুকলে নতুন করে শুরু)
    if (page !== "ludogame") stopLudoLive();
    // অডিও রুম ছাড়লে রুম থেকে বেরিয়ে যাই (উপস্থিতি-ভিত্তিক — Clubhouse-ধাঁচে)
    if (page !== "room") leaveRoom({ silent: true });
    // রুমের তালিকা ছাড়লে তালিকার লাইভ চ্যানেল + পোলিং থামাই
    if (page !== "rooms") stopRoomsListLive();
    if (page !== "reels") pauseAllReels();
    // রিলস পেজে থাকলে টপবার লুকিয়ে পুরো স্ক্রিন রিলের (Instagram-ধাঁচে);
    // পেজ ছাড়লেই body ক্লাস সরিয়ে ফেলি
    document.body.classList.toggle("reels-open", page === "reels");
    // পেজ ছাড়ার সময় ফিড-ভিডিওগুলো observer থেকে ছাড়ি (পুরনো DOM ধরে রাখা রোধ)
    if (feedVideoObserver) {
      document.querySelectorAll("video.post-video").forEach(function (v) {
        try { feedVideoObserver.unobserve(v); } catch (e) { /* noop */ }
        try { v.pause(); } catch (e) { /* noop */ }
      });
    }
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
    else if (page === "messages") { loadConversations(); if (state.me) startChatLive(); }
    else if (page === "settings") fillSettings();
    else if (page === "profile") loadProfile(param || (state.me && state.me.id));
    else if (page === "post") loadSinglePost(param);
    else if (page === "menu") { paintMe(); refreshAskBadge(); }
    else if (page === "saved") loadSaved();
    else if (page === "memories") loadMemories();
    else if (page === "activity") loadActivity();
    else if (page === "blocks") loadBlocksPage();
    else if (page === "hidden") loadHiddenPage();
    else if (page === "legal") renderLegal(param || "terms");
    else if (page === "account") loadAccountPage();
    else if (page === "gallery") loadGallery();
    else if (page === "reels") loadReels();
    else if (page === "watch") loadWatch();
    else if (page === "groups") loadGroups();
    else if (page === "group") loadGroup(param);
    else if (page === "hashtag") loadHashtag(param);
    else if (page === "explore") loadExplore();
    else if (page === "events") loadEvents();
    else if (page === "event") loadEvent(param);
    else if (page === "calendar") {
      // ক্যালেন্ডারে ঢুকলে সবসময় চলতি মাস থেকে শুরু (মাস-ঘোরানো পেজের ভেতরেই হয়)
      var nCal = new Date();
      calYear = nCal.getFullYear(); calMonth = nCal.getMonth();
      calSelected = new Date(nCal.getFullYear(), nCal.getMonth(), nCal.getDate());
      loadCalendar();
    }
    else if (page === "pages") loadPages();
    else if (page === "page") loadPage(param);
    else if (page === "ludo") loadLudoLobby();
    else if (page === "ludogame") loadLudoGame(param);
    else if (page === "ask") loadAskPage(param);
    else if (page === "askinbox") loadAskInbox();
    else if (page === "rooms") loadRoomsLobby();
    else if (page === "room") loadRoom(param);
    else if (page === "friendship") loadFriendshipPage(param);
    else if (page === "admin") loadAdmin();
    else if (page === "composer") initComposerRoute();
    // মোবাইলে কথোপকথন খোলা থাকলে চ্যাট পূর্ণস্ক্রিন মোড: বটম নেভ লুকানো,
    // ইনপুট বার স্ক্রিনের একদম নিচে (Messenger-আচরণ)
    if (page === "messages" && (state.chatPeer || state.chatGroup)) {
      document.body.classList.add("chat-open");
      startChatViewportFit();
    } else if (page !== "messages") {
      document.body.classList.remove("chat-open");
      stopChatViewportFit();
    }
    // ঠিকানা বারে রাউট মেলাই — রিফ্রেশ/ব্যাক করলে এই ভিউই ফিরে আসে
    if (!skipRoute) {
      var r = routeFor(page, param);
      if (r) pushRoute(r);
    }
  }

  // পেজ+প্যারাম থেকে হ্যাশ রাউট বানাই
  function routeFor(page, param) {
    if (page === "profile") {
      var pid = param || state.profileId || (state.me && state.me.id);
      return pid ? "profile/" + pid : "profile";
    }
    if (page === "group") return param ? "group/" + param : "groups";
    if (page === "event") return param ? "event/" + param : "events";
    if (page === "page") return param ? "page/" + param : "pages";
    if (page === "ludogame") return param ? "ludogame/" + param : "ludo";
    if (page === "room") return param ? "room/" + param : "rooms";
    if (page === "friendship") return param ? "friendship/" + param : "feed";
    if (page === "ask") return param ? "ask/" + param : "feed";
    if (page === "hashtag") return param ? "hashtag/" + encodeURIComponent(param.replace(/^#/, "")) : "feed";
    if (page === "post") return param ? "post/" + param : null;
    if (page === "people") {
      var t = (param && PEOPLE_TABS.indexOf(param) !== -1) ? param : state.peopleTab;
      return "people" + (t && t !== "all" ? "/" + t : "");
    }
    if (page === "legal") return "legal/" + (param || "terms");
    if (page === "messages") return "messages";
    return page;
  }
  function pushRoute(r) {
    if (!r || r === lastRoute) return;
    lastRoute = r;
    try { history.pushState(null, "", "#" + r); }
    catch (e) { try { location.hash = r; } catch (e2) { /* noop */ } }
  }
  function currentHashRoute() {
    return (location.hash || "").replace(/^#/, "");
  }
  function parseHashRoute() {
    var s = currentHashRoute().replace(/^\//, "");
    if (!s) return null;
    var parts = s.split("/");
    var page = parts[0];
    if (PAGES.indexOf(page) === -1) return null;
    var param = parts.length > 1 ? parts.slice(1).join("/") : undefined;
    if (page === "people" && param && PEOPLE_TABS.indexOf(param) === -1) param = undefined;
    if (page === "legal" && param && LEGAL_SECTIONS.indexOf(param) === -1) param = "terms";
    return { page: page, param: param };
  }
  // হ্যাশ থেকে পাওয়া রাউট প্রয়োগ করি (ব্যাক/ফরোয়ার্ড, পেস্ট করা লিংক, বুট)
  function routeToPage(r) {
    if (r.page === "messages" && r.param) {
      if (r.param.indexOf("group/") === 0) {
        navTo("messages", undefined, true);
        openGroupChatById(r.param.slice("group/".length));
        return;
      }
      navTo("messages", undefined, true);
      fetchProfilesByIds([r.param]).then(function (map) {
        var p = map[r.param];
        if (p && !isBlockedEither(p.id)) openChatWith(p, true);
      }).catch(function () { /* প্রোফাইল না এলে চ্যাট খোলে না */ });
      return;
    }
    if (r.page === "messages") {
      if (state.chatPeer || state.chatGroup) closeChatView();
      navTo("messages", undefined, true);
      return;
    }
    navTo(r.page, r.param, true);
  }
  function applyHashRoute() {
    if (isAuthCallbackHash()) return; // অথ রিডাইরেক্টের হ্যাশ রাউট নয়
    var routeStr = currentHashRoute();
    if (routeStr === lastRoute) return; // আমাদের নিজের pushState — কিছু করার নেই
    var r = parseHashRoute();
    if (!r) return;
    lastRoute = routeStr;
    if (!state.me) {
      if (r.page === "legal") showGuestLegal(r.param);
      else if (r.page === "ask") showGuestAsk(r.param);
      else pendingRoute = r;
      return;
    }
    routeToPage(r);
  }
  window.addEventListener("hashchange", applyHashRoute);
  window.addEventListener("popstate", applyHashRoute);

  // লগইন ছাড়া আইনি পেজ (অথ স্ক্রিনের ফুটার লিংক থেকে)
  function showGuestLegal(param) {
    navTo("legal", param || "terms", true);
    $("authView").classList.add("hidden");
    $("bootLoader").classList.add("hidden");
    $("appView").classList.remove("hidden");
  }

  // লগইন ছাড়া বেনামে প্রশ্নের পেজ (শেয়ার করা #ask/<username> লিংক থেকে,
  // batch-3 item 17, v8.24) — showGuestLegal-এর মতোই: অথ স্ক্রিন লুকিয়ে
  // শুধু ask পেজ দেখাই; টপবার/সাইডবার/নিচের বার লুকাতে body-তে guest-ask
  // ক্লাস বসাই (styles.css) — অতিথি যেন অ্যাপের ভেতরে ঢুকতে না পারে।
  function showGuestAsk(param) {
    document.body.classList.add("guest-ask");
    navTo("ask", param, true);
    $("authView").classList.add("hidden");
    $("bootLoader").classList.add("hidden");
    $("appView").classList.remove("hidden");
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("[data-nav]");
    if (!t) return;
    var page = t.getAttribute("data-nav");
    var param = t.getAttribute("data-nav-param") || undefined;
    if (!state.me) {
      // লগইন ছাড়া শুধু আইনি পেজ দেখা যায় (অথ স্ক্রিনের ফুটার লিংক)
      if (page === "legal") {
        showGuestLegal(param);
        pushRoute("legal/" + (param || "terms"));
      }
      return;
    }
    navTo(page, param);
  });
  $("logoBtn").addEventListener("click", function () { navTo("feed"); });
  // টপবারের "+" বাটন (মোবাইল + ডেস্কটপ) — "Create" মেনু খোলে:
  // Photo post / Video post → ফুল-স্ক্রিন কম্পোজার; Reel post → রিল কম্পোজার
  function toggleCreateMenu(btn) {
    togglePopover($("createMenu"), btn);
  }
  $("quickPostBtn").addEventListener("click", function () { toggleCreateMenu(this); });
  $("quickPostBtnD").addEventListener("click", function () { toggleCreateMenu(this); });
  document.querySelectorAll("#createMenu [data-create]").forEach(function (b) {
    b.addEventListener("click", function () {
      $("createMenu").classList.add("hidden");
      var kind = b.getAttribute("data-create");
      if (kind === "reel") { $("createReelFile").click(); return; }
      openComposer({ media: kind });
    });
  });
  $("meChip").addEventListener("click", function () { if (state.me) navTo("menu"); });
  $("sideProfile").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });
  $("legalBackBtn").addEventListener("click", function () {
    if (state.me) navTo("settings");
    else {
      $("appView").classList.add("hidden");
      $("authView").classList.remove("hidden");
      lastRoute = "";
      try { history.pushState(null, "", location.pathname + location.search); } catch (e) { /* noop */ }
    }
  });

  var searchTimer = null;
  function onSearchInput(value) {
    clearTimeout(searchTimer);
    // গ্লোবাল সার্চ সবসময় All ট্যাবে ফলাফল দেখায় (B7: আগে শেষ ট্যাবেই আটকে থাকত)
    searchTimer = setTimeout(function () {
      // B9: এর মধ্যে অন্য পেজে গেলে/কোয়েরি মুছলে জোর করে People-এ নেব না
      if (document.activeElement !== $("globalSearch")) return;
      if (!$("globalSearch").value.trim()) return;
      state.peopleTab = "all"; navTo("people", "all");
    }, 350);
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
    pushRoute("people");
    searchTimer = setTimeout(function () { loadPeople(v); }, 300);
  });

  // ---------------- ফলো ----------------
  // PostgREST-এর ১০০০-সারি cap পেরিয়ে সব সারি আনি (B7): makeQuery প্রতিবার
  // নতুন query builder দেয়, আমরা range দিয়ে পেজ করি। error হলে throw —
  // ডাকার জায়গা পুরনো (শেষ ভালো) state ধরে রাখে, মুছে ফেলে না।
  async function fetchAllRows(makeQuery) {
    var out = [], from = 0, PAGE = 1000;
    for (;;) {
      var r = await makeQuery().range(from, from + PAGE - 1);
      if (r.error) throw r.error;
      var rows = r.data || [];
      out = out.concat(rows);
      if (rows.length < PAGE) return out;
      from += PAGE;
    }
  }
  // লগআউট/অ্যাকাউন্ট বদলে বন্ধু-সংক্রান্ত সব state মুছি (B7) — নইলে পরের
  // অ্যাকাউন্ট আগের জনের অনুরোধ-ব্যাজ/mutual count দেখত
  function resetFriendState() {
    try { resetLudoState(); } catch (e) { /* noop */ }
    try { resetAskState(); } catch (e) { /* noop */ }
    state.following = new Set(); state.friends = new Set();
    state.friendReqIn = {}; state.friendReqOut = {}; state.friendReqById = {};
    state.followReqIn = {}; state.followReqOut = {}; state.followReqById = {};
    state.blockedByMe = new Set(); state.blockedMe = new Set();
    state.myPageIds = new Set(); state.myPageAdminIds = new Set();
    myGroupIds = new Set(); // আগের অ্যাকাউন্টের গ্রুপ-সদস্যপদ নয় (B8)
    currentGroup = null; currentGroupMembers = []; myJoinRequestId = null;
    currentPage = null; currentPageAdmins = []; currentPageFollowers = []; currentPagePosts = [];
    currentEvent = null; currentEventRsvps = []; myEventRsvp = null;
    state._mutualCache = {}; state._mutualInflight = {};
    // B9: নোটিফিকেশন/ক্যালেন্ডার/সার্চ/hashtag state-ও আগের অ্যাকাউন্টের নয়
    try { resetNotifState(); } catch (e) { /* noop */ }
    try { knownHashtags.clear(); } catch (e) { /* noop */ }
    try { calendarSeq++; calData = null; calYear = null; calMonth = null; calSelected = null; } catch (e) { /* noop */ }
    try { exploreSeq++; hashtagSeq++; } catch (e) { /* noop */ }
    try {
      if ($("globalSearch")) $("globalSearch").value = "";
      if ($("peopleSearch")) $("peopleSearch").value = "";
    } catch (e) { /* noop */ }
    try { paintReqBadge(); } catch (e) { /* DOM তৈরি না হলে noop */ }
    // B10: প্রোফাইল state/DOM/মোডাল আগের অ্যাকাউন্টের নয়
    try {
      profileSeq++; profileFriendsSeq++;
      state.profileId = null; state.profileTab = "posts"; state.profileLocked = false;
      clearProfileSurfaces();
      ["editModal", "statusModal", "verifyReqModal", "deleteAccountModal",
       "albumModal", "albumCreateModal", "albumAddModal", "albumEditModal",
       "hlPickerModal", "hlCreateModal", "qrModal", "reportModal"].forEach(function (id) {
        var m = $(id); if (m) m.classList.add("hidden");
      });
      albumViewState = null; albumAddState = null; albumEditState = null;
      hlPickerStory = null; hlPickerHighlights = [];
      myVerifReq = null;
    } catch (e) { /* noop */ }
  }
  async function refreshFollowing() {
    if (!state.me) return;
    var meId = state.me.id;
    var rows = await fetchAllRows(function () {
      return sb.from("follows").select("following_id").eq("follower_id", meId);
    });
    if (!state.me || state.me.id !== meId) return; // মাঝপথে অ্যাকাউন্ট বদল
    state.following = new Set(rows.map(function (x) { return x.following_id; }));
  }
  function isFollowing(id) { return state.following.has(id); }

  // ফলো করা পেজ + আমি অ্যাডমিন এমন পেজ — বুটে একবার, ফলো/অ্যাডমিন
  // বদলের পর আবার (ফিড ও পোস্ট-কার্ডের অনুমতি এর ওপর নির্ভর করে)
  async function refreshMyPages() {
    if (!state.me) return;
    var meId = state.me.id;
    try {
      var f = await fetchAllRows(function () {
        return sb.from("page_followers").select("page_id").eq("user_id", meId);
      });
      if (state.me && state.me.id === meId)
        state.myPageIds = new Set(f.map(function (x) { return x.page_id; }));
    } catch (e) { /* error-এ শেষ ভালো state থাকে (B7) */ }
    try {
      var a = await fetchAllRows(function () {
        return sb.from("page_admins").select("page_id").eq("user_id", meId);
      });
      if (state.me && state.me.id === meId)
        state.myPageAdminIds = new Set(a.map(function (x) { return x.page_id; }));
    } catch (e) { /* error-এ শেষ ভালো state থাকে (B7) */ }
  }
  // আমার গ্রুপগুলো — ফিডে সদস্য-গ্রুপের পোস্ট + private পোস্টের গেট (B8:
  // আগে শুধু গ্রুপ তালিকা খুললেই myGroupIds ভরত, ফিডে গ্রুপ পোস্ট আসত না)
  async function refreshMyGroups() {
    if (!state.me) return;
    var meId = state.me.id;
    try {
      var rows = await fetchAllRows(function () {
        return sb.from("group_members").select("group_id").eq("user_id", meId);
      });
      if (state.me && state.me.id === meId)
        myGroupIds = new Set(rows.map(function (x) { return x.group_id; }));
    } catch (e) { /* error-এ শেষ ভালো state থাকে */ }
  }
  function isPageAdmin(pageId) { return !!pageId && state.myPageAdminIds.has(pageId); }
  function isPageFollower(pageId) { return !!pageId && state.myPageIds.has(pageId); }

  async function notify(recipientId, type, postId, detail) {
    if (!recipientId || !state.me || recipientId === state.me.id) return false;
    if (isBlockedEither(recipientId)) return false; // ব্লক থাকলে কোনো নোটিফিকেশন নয় (B3)
    // প্রাপক এই ধরন বন্ধ করে থাকলে নোটিফিকেশন তৈরি করি না (migration v24)।
    // চেক ব্যর্থ হলে (নেটওয়ার্ক/rpc) পছন্দ-অজানা ধরে এগিয়ে যাই — পছন্দের
    // চেক যেন নোটিফিকেশন হারানোর কারণ না হয় (fail-open)।
    try {
      var chk = await sb.rpc("notif_type_enabled", { p_recipient: recipientId, p_type: type });
      if (chk && !chk.error && chk.data === false) return false;
    } catch (e) { /* fail-open: পছন্দ জানা না গেলে নোটিফিকেশন পাঠাই */ }
    try {
      var insN = await sb.from("notifications").insert({
        user_id: recipientId, actor_id: state.me.id, type: type, post_id: postId || null,
        detail: detail || null,
      });
      return !insN.error;
    } catch (e) { return false; /* নোটিফিকেশন ব্যর্থ হলে মূল কাজ ব্যর্থ নয় (B3) */ }
  }

  // লেখায় @username থাকলে তাদের 'mention' নোটিফিকেশন দিই (migration v13-এ
  // notifications-এর type চেকে 'mention' যোগ হয়েছে)। নিজেকে নয়, একই
  // জনকে একবারই, skipIds-এ থাকা (যেমন ট্যাগ করা) জনকে নয়। best-effort:
  // ব্যর্থ হলেও পোস্ট/কমেন্ট বাঁচে।
  async function notifyMentions(text, postId, kind, skipIds, onlyNames) {
    var names = onlyNames || extractMentions(text);
    if (!names.length || !postId) return;
    try {
      var r = await sb.from("profiles").select("id, username, is_banned").in("username", names);
      if (r.error || !r.data) return;
      var skip = skipIds || [];
      var seen = {};
      for (var i = 0; i < r.data.length; i++) {
        var u = r.data[i];
        if (!u || !u.id || u.is_banned || u.id === state.me.id || seen[u.id] || skip.indexOf(u.id) !== -1 || isBlockedEither(u.id)) continue;
        seen[u.id] = true;
        await notify(u.id, "mention", postId, kind);
      }
    } catch (e) { /* mention নোটিফিকেশন ঐচ্ছিক */ }
  }

  // ব্যবহারকারীর Follow বাটন সরানো হয়েছে (2026-12-11, শাহিদ ভাই) —
  // শুধু Add Friend। follows/follow_requests ডেটা ও পুরনো অনুরোধ
  // গ্রহণ/বাতিলের পথ রয়ে গেছে; পেজের Follow আগের মতোই আছে।
  function followLabel(on) {
    return on ? icon("check", 16) + " Following" : "Follow";
  }
  // মানুষের সারির বন্ধু-বাটন (2026-12-11: Follow বাটন সরানো হয়েছে —
  // শুধু Add Friend; অবস্থা অনুযায়ী Request sent / Accept / Friends)
  function friendBtnHTML(profile) {
    if (profile.id === state.me.id) return "";
    var st = friendState(profile.id);
    if (st === "friends") return '<button class="btn btn-light" data-unfriend="' + profile.id + '">' + icon("check", 16) + " Friends</button>";
    if (st === "outgoing") return '<button class="btn btn-light" data-friend-cancel="' + profile.id + '">' + icon("clock", 16) + " Request sent</button>";
    if (st === "incoming") {
      var req = state.friendReqIn[profile.id];
      if (!req) return "";
      return '<button class="btn btn-primary" data-req-accept="' + req.id + '">' + icon("check", 16) + " Accept</button>";
    }
    if (st === "blocked") return "";
    return '<button class="btn btn-primary" data-friend-add="' + profile.id + '">' + icon("plus", 16) + " Add Friend</button>";
  }
  // ফলো অনুরোধ গ্রহণ — approve_follow_request rpc (migration v27):
  // মালিকের এক কলেই follows সারি বসে + অনুরোধ approved হয়
  async function acceptFollowRequest(req) {
    if (!req) { toast("This request is no longer available"); return; }
    try {
      var r = await sb.rpc("approve_follow_request", { p_request_id: req.id });
      if (r.error) throw r.error;
      if (!r.data) { toast("This request is no longer available"); }
      else {
        // অনুমোদনে অনুরোধকারী মালিককে ফলো করে — মালিকের following বদলায় না
        toast(t("follow_req_accepted"), "success");
      }
      delete state.followReqIn[req.requester_id];
      delete state.followReqById[req.id];
      paintReqBadge();
    } catch (e) {
      toast(errMsg(e), "error"); // ব্যর্থ হলে state থাকে — অনুরোধ হারায় না (B7)
    }
    await afterFriendChange();
  }
  async function declineFollowRequest(req) {
    if (!req) { toast("This request is no longer available"); return; }
    try {
      var d = await sb.from("follow_requests").delete().eq("id", req.id).select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) toast("This request is no longer available");
      else toast(t("follow_req_declined"));
      delete state.followReqIn[req.requester_id];
      delete state.followReqById[req.id];
      paintReqBadge();
    } catch (e) {
      toast(errMsg(e), "error");
    }
    await afterFriendChange();
  }

  // ---------------- বন্ধু-ব্যবস্থা (ফলো-র উপর ভিত্তি করে) ----------------
  async function refreshFriends() {
    if (!state.me) return;
    var me = state.me.id;
    try {
      var reqRows = await fetchAllRows(function () {
        return sb.from("friend_requests").select("*")
          .or("sender_id.eq." + me + ",receiver_id.eq." + me);
      });
      var followerRows = await fetchAllRows(function () {
        return sb.from("follows").select("follower_id").eq("following_id", me);
      });
      if (!state.me || state.me.id !== me) return;
      var friendReqIn = {}, friendReqOut = {}, friendReqById = {};
      var friends = new Set();
      reqRows.forEach(function (fr) {
        if (fr.status === "accepted") {
          friends.add(fr.sender_id === me ? fr.receiver_id : fr.sender_id);
        } else if (fr.status === "pending") {
          friendReqById[fr.id] = fr;
          if (fr.receiver_id === me) friendReqIn[fr.sender_id] = fr;
          else if (fr.sender_id === me) friendReqOut[fr.receiver_id] = fr;
        }
      });
      // পারস্পরিক ফলোও বন্ধুত্ব হিসেবে ধরা হয়
      var followersOfMe = new Set(followerRows.map(function (x) { return x.follower_id; }));
      state.following.forEach(function (id) {
        if (followersOfMe.has(id)) friends.add(id);
      });
      // ব্লক করা/ব্লক করেছে এমন কেউ বন্ধু নয় (সার্ভার sever করলেও পুরনো ডেটা)
      friends.forEach(function (id) { if (isBlockedEither(id)) friends.delete(id); });
      state.friendReqIn = friendReqIn; state.friendReqOut = friendReqOut;
      state.friendReqById = friendReqById; state.friends = friends;
      paintReqBadge();
    } catch (e) { /* error-এ শেষ ভালো state থাকে — বন্ধু মুছে যায় না (B7) */ }
  }
  // অনুরোধের ব্যাজ — বন্ধুত্ব + ফলো অনুরোধ; ব্লক-সম্পর্কিত গুনি না (B7:
  // সারি লুকানো থাকলে ব্যাজ চিরদিন আটকে থাকত)
  function paintReqBadge() {
    var n = 0;
    Object.keys(state.friendReqIn).forEach(function (id) { if (!isBlockedEither(id)) n++; });
    Object.keys(state.followReqIn).forEach(function (id) { if (!isBlockedEither(id)) n++; });
    paintBadge($("reqBadge"), n);
    paintBadge($("reqBadgeB"), n); // মোবাইল ট্যাব বারের Friends ট্যাব
  }
  // ফলো অনুরোধের স্টেট (ব্যক্তিগত অ্যাকাউন্ট, migration v27) — বুটে একবার,
  // ফলো-সংক্রান্ত বদলের পর আবার
  async function refreshFollowRequests() {
    if (!state.me) return;
    var me = state.me.id;
    try {
      var rows = await fetchAllRows(function () {
        return sb.from("follow_requests").select("*")
          .or("requester_id.eq." + me + ",target_id.eq." + me);
      });
      if (!state.me || state.me.id !== me) return;
      var followReqIn = {}, followReqOut = {}, followReqById = {};
      rows.forEach(function (fr) {
        if (fr.status !== "pending") return;
        followReqById[fr.id] = fr;
        if (fr.target_id === me) followReqIn[fr.requester_id] = fr;
        else if (fr.requester_id === me) followReqOut[fr.target_id] = fr;
      });
      state.followReqIn = followReqIn; state.followReqOut = followReqOut;
      state.followReqById = followReqById;
      paintReqBadge();
    } catch (e) { /* error-এ শেষ ভালো state থাকে (B7) */ }
  }

  // ---- যাচাইয়ের অনুরোধ (migration v28, batch-3 item 3) ----
  var myVerifReq = null; // আমার pending অনুরোধ (না থাকলে null)
  async function refreshMyVerifReq() {
    myVerifReq = null;
    if (!state.me) return;
    var meId = state.me.id;
    try {
      var r = await sb.from("verification_requests").select("id, note, status, created_at")
        .eq("user_id", meId).eq("status", "pending").maybeSingle();
      if (!state.me || state.me.id !== meId) return; // অ্যাকাউন্ট বদলে গেছে (B10)
      if (!r.error && r.data) myVerifReq = r.data;
    } catch (e) { /* ঐচ্ছিক — ব্যর্থ হলে অনুরোধ-ছাড়া ধরি */ }
    paintVerificationSettings();
    paintVerifyProfileBtn();
  }
  // সেটিংসের Verification কার্ড: যাচাইকৃত / pending / অনুরোধ-বোতাম
  function paintVerificationSettings() {
    var st = $("verifySettingsState");
    var reqBtn = $("verifyRequestBtn");
    var cancelBtn = $("verifyCancelBtn");
    if (!st || !reqBtn || !cancelBtn || !state.me) return;
    if (state.me.verified) {
      st.textContent = t("verification_verified_label");
      reqBtn.classList.add("hidden");
      cancelBtn.classList.add("hidden");
    } else if (myVerifReq) {
      st.textContent = t("verification_pending");
      reqBtn.classList.add("hidden");
      cancelBtn.classList.remove("hidden");
    } else {
      st.textContent = t("verification_desc");
      reqBtn.classList.remove("hidden");
      cancelBtn.classList.add("hidden");
    }
  }
  // নিজের প্রোফাইলে "Request verification" বোতাম — যাচাইকৃত বা pending হলে নয়
  function paintVerifyProfileBtn() {
    var b = $("verifyReqProfileBtn");
    if (!b) return;
    var show = !!(state.me && state.page === "profile" && state.profileId === state.me.id
      && !state.me.verified && !myVerifReq);
    b.classList.toggle("hidden", !show);
  }
  function openVerifyReqModal() {
    if (!state.me) return;
    if (state.me.verified) { toast(t("verification_verified_label")); return; }
    if (myVerifReq) { toast(t("verification_already_pending")); return; }
    $("verifyReqNote").value = "";
    $("verifyReqError").textContent = "";
    $("verifyReqError").classList.add("hidden");
    $("verifyReqModal").classList.remove("hidden");
  }
  function closeVerifyReqModal() {
    $("verifyReqModal").classList.add("hidden");
  }
  async function submitVerifyReq() {
    if (!state.me) return;
    var meId = state.me.id;
    var note = $("verifyReqNote").value.trim().slice(0, 300);
    var btn = $("verifyReqSaveBtn");
    btn.disabled = true;
    try {
      var ins = await sb.from("verification_requests").insert({
        user_id: meId, note: note,
      }).select().single();
      if (ins.error) throw ins.error;
      if (!state.me || state.me.id !== meId) return;
      myVerifReq = ins.data;
      closeVerifyReqModal();
      paintVerificationSettings();
      paintVerifyProfileBtn();
      toast(t("verification_request_sent"), "success");
    } catch (e) {
      // একই pending অনুরোধ থাকলে DB-র one_pending ইউনিক সূচক আটকায়
      var msg = errMsg(e);
      if (String(msg).toLowerCase().indexOf("duplicate") !== -1
        || String(msg).toLowerCase().indexOf("idx_verif_req_one_pending") !== -1) {
        toast(t("verification_already_pending"), "error");
        await refreshMyVerifReq();
      } else {
        var errEl = $("verifyReqError");
        errEl.textContent = msg;
        errEl.classList.remove("hidden");
      }
    } finally {
      btn.disabled = false;
    }
  }
  async function cancelMyVerifReq() {
    if (!myVerifReq) return;
    if (!confirm(t("verification_cancel") + "?")) return;
    try {
      var del = await sb.from("verification_requests").delete().eq("id", myVerifReq.id)
        .eq("status", "pending").select("id");
      if (del.error) throw del.error;
      if (!del.data || !del.data.length) {
        toast(t("verification_already_pending"), "error");
        await refreshMyVerifReq();
        return;
      }
      myVerifReq = null;
      paintVerificationSettings();
      paintVerifyProfileBtn();
      toast(t("verification_cancelled"), "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  // ---------------- নিজের ডেটা ডাউনলোড + অ্যাকাউন্ট মোছা (batch-3 item 14, v8.21) ----
  // ডাউনলোড: প্রোফাইল + নিজের পোস্ট + নিজের কমেন্ট + লাইক + ফলোয়িং/
  // ফলোয়ার + বন্ধু (নামসহ) + বন্ধুত্বের অনুরোধ + মেসেজ + সেভ + ব্লক —
  // ক্লায়েন্টেই JSON বানিয়ে ফাইল হিসেবে নামানো হয় (সার্ভার-ক্রন লাগে না)।
  // প্রতি বিভাগে সর্বোচ্চ 1000 সারি; কাটা পড়লে JSON-এ truncated: true থাকে।
  // একই ফাংশন সেটিংসের "Your data" কার্ড, অ্যাকাউন্ট পেজ ও মোছার মোডাল
  // — তিন জায়গার বোতামেই চলে (অ্যাকাউন্ট পেজের আগের ইনলাইন হ্যান্ডলার
  // এখানে একীভূত হয়েছে — দুটো আলাদা ডাউনলোড কোড রাখা হয়নি)।
  var dataDownloadBusy = false;
  async function downloadMyData(btn) {
    if (!state.me || dataDownloadBusy) return;
    dataDownloadBusy = true;
    var me = state.me;
    var accountEmail = (state.user && state.user.email) || null;
    btn = btn || $("downloadDataBtn");
    var prevHtml = btn ? btn.innerHTML : "";
    if (btn) { btn.disabled = true; btn.textContent = t("data_downloading"); }
    try {
      // B10: সব বিভাগ পাতায় পাতায় (আগে 1000-এ নীরবে কাটা পড়ত, অনেক
      // বিভাগ ছিলই না); এক বিভাগ ব্যর্থ হলে বাকিগুলো তবু নামে
      async function section(makeQuery) {
        try {
          var rows = await fetchAllRows(makeQuery);
          return { count: rows.length, truncated: false, items: rows };
        } catch (e) {
          return { count: 0, truncated: false, error: errMsg(e), items: [] };
        }
      }
      function byUser(table) {
        return function () { return sb.from(table).select("*").eq("user_id", me.id); };
      }
      var profR = await sb.from("profiles").select(PROFILE_COLS).eq("id", me.id).maybeSingle();
      if (profR.error) throw profR.error;
      var prof = profR.data || null;
      if (prof) {
        var _pm = {}; _pm[prof.id] = prof;
        await mergeProfileDetails(_pm);
        await mergeVisibleDobs(_pm);
      }
      var posts = await section(byUser("posts"));
      var postIds = posts.items.map(function (x) { return x.id; });
      var postImages = { count: 0, truncated: false, items: [] };
      for (var ci = 0; ci < postIds.length; ci += 200) {
        var chunkIds = postIds.slice(ci, ci + 200);
        var part = await section(function () {
          return sb.from("post_images").select("*").in("post_id", chunkIds);
        });
        postImages.items = postImages.items.concat(part.items);
      }
      postImages.count = postImages.items.length;
      var highlights = await section(function () {
        return sb.from("highlights").select("id, user_id, title, created_at").eq("user_id", me.id);
      });
      var albums = await section(byUser("albums"));
      async function childSection(table, fk, parents) {
        var out = { count: 0, truncated: false, items: [] };
        var ids = parents.items.map(function (x) { return x.id; });
        for (var i = 0; i < ids.length; i += 200) {
          var c = ids.slice(i, i + 200);
          var part = await section(function () {
            return sb.from(table).select("*").in(fk, c);
          });
          out.items = out.items.concat(part.items);
        }
        out.count = out.items.length;
        return out;
      }
      var convs = await section(function () {
        return sb.from("conversation_members").select("*").eq("user_id", me.id);
      });
      var groupMsgs = await childSection("messages", "conversation_id",
        { items: convs.items.map(function (x) { return { id: x.conversation_id }; }) });
      var directMsgs = await section(function () {
        return sb.from("messages").select("*")
          .or("sender_id.eq." + me.id + ",receiver_id.eq." + me.id);
      });
      var msgSeen = {}, allMsgs = [];
      directMsgs.items.concat(groupMsgs.items).forEach(function (m) {
        if (!msgSeen[m.id]) { msgSeen[m.id] = true; allMsgs.push(m); }
      });
      var fing = await section(function () {
        return sb.from("follows").select("*").eq("follower_id", me.id);
      });
      var fers = await section(function () {
        return sb.from("follows").select("*").eq("following_id", me.id);
      });
      var freqs = await section(function () {
        return sb.from("friend_requests").select("*")
          .or("sender_id.eq." + me.id + ",receiver_id.eq." + me.id);
      });
      var idSet = {};
      freqs.items.forEach(function (r) {
        if (r.status !== "accepted") return;
        idSet[r.sender_id === me.id ? r.receiver_id : r.sender_id] = true;
      });
      fing.items.forEach(function (r) { idSet[r.following_id] = true; });
      fers.items.forEach(function (r) { idSet[r.follower_id] = true; });
      var byId = {};
      var allIds = Object.keys(idSet);
      for (var ii = 0; ii < allIds.length; ii += 200) {
        var prs = await sb.from("profiles").select("id, name, username, avatar_url")
          .in("id", allIds.slice(ii, ii + 200));
        if (!prs.error) (prs.data || []).forEach(function (x) { byId[x.id] = x; });
      }
      function who(id, since) {
        var x = byId[id] || {};
        return { id: id, name: x.name || null, username: x.username || null,
                 avatar_url: x.avatar_url || null, since: since || null };
      }
      var data = {
        exported_at: new Date().toISOString(),
        exported_by: { id: me.id, username: me.username || null, name: me.name || null },
        account_email: accountEmail,
        profile: prof,
        posts: posts,
        post_images: postImages,
        comments: await section(byUser("comments")),
        comment_likes: await section(byUser("comment_likes")),
        likes: await section(byUser("likes")),
        poll_votes: await section(byUser("poll_votes")),
        stories: await section(byUser("stories")),
        highlights: highlights,
        highlight_items: await childSection("highlight_items", "highlight_id", highlights),
        albums: albums,
        album_items: await childSection("album_items", "album_id", albums),
        following: fing.items.map(function (r) { return who(r.following_id, r.created_at); }),
        followers: fers.items.map(function (r) { return who(r.follower_id, r.created_at); }),
        friends: freqs.items.filter(function (r) { return r.status === "accepted"; }).map(function (r) {
          return who(r.sender_id === me.id ? r.receiver_id : r.sender_id, r.created_at);
        }),
        friend_requests: freqs,
        follow_requests: await section(function () {
          return sb.from("follow_requests").select("*")
            .or("requester_id.eq." + me.id + ",target_id.eq." + me.id);
        }),
        messages: { count: allMsgs.length, truncated: false, items: allMsgs },
        message_reactions: await section(byUser("message_reactions")),
        conversations: convs,
        saved_posts: await section(byUser("saves")),
        blocked_users: await section(function () {
          return sb.from("blocks").select("*").eq("blocker_id", me.id);
        }),
        group_memberships: await section(byUser("group_members")),
        page_follows: await section(byUser("page_followers")),
        page_admin_roles: await section(byUser("page_admins")),
        event_rsvps: await section(byUser("event_rsvps")),
        post_drafts: await section(byUser("post_drafts")),
        verification_requests: await section(byUser("verification_requests")),
        anon_questions_received: await section(function () {
          return sb.from("anon_questions").select("*").eq("target_id", me.id);
        }),
        notifications: await section(function () {
          return sb.from("notifications").select("*").eq("user_id", me.id);
        }),
        reports_made: await section(function () {
          return sb.from("reports").select("*").eq("reporter_id", me.id);
        }),
        chat_nicknames: await section(function () {
          return sb.from("chat_nicknames").select("*")
            .or("setter_id.eq." + me.id + ",target_id.eq." + me.id);
        }),
        notification_preferences: await section(byUser("notification_preferences")),
        profile_views_received: await section(function () {
          return sb.from("profile_views").select("*").eq("profile_id", me.id);
        }),
      };
      if (!state.me || state.me.id !== me.id) return; // অ্যাকাউন্ট বদল — ফাইল নয়
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url;
      a.download = "digitalsheba-my-data-" + new Date().toISOString().slice(0, 10) + ".json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { /* noop */ } }, 2000);
      toast(t("data_downloaded"), "success");
    } catch (e) {
      toast(t("data_download_failed") + ": " + errMsg(e), "error");
    } finally {
      dataDownloadBusy = false;
      if (btn) { btn.disabled = false; btn.innerHTML = prevHtml; }
    }
  }

  // নিজের আপলোড করা ফাইল মোছা (Storage API — আসল ফাইল মোছে)। সব আপলোড
  // <uid>/... পথে হয় (uploadImage/uploadImageTo/uploadMediaFile), তাই
  // uid ফোল্ডার + জানা সাবফোল্ডারগুলো তালিকা করে মুছি। best-effort:
  // কোনো ফোল্ডার ব্যর্থ হলেও অ্যাকাউন্ট মোছা থামে না (RPC-র
  // storage.objects সেফটি-নেট তখন URL 404 করে দেয়)।
  var MY_STORAGE_FOLDERS = ["", "voice-posts", "videos", "voice", "chat-videos", "comment-photos", "stories", "chat", "albums"];
  async function deleteMyStorageFiles(uid) {
    var removed = 0, failed = 0;
    for (var i = 0; i < MY_STORAGE_FOLDERS.length; i++) {
      var prefix = MY_STORAGE_FOLDERS[i] ? uid + "/" + MY_STORAGE_FOLDERS[i] : uid;
      try {
        for (;;) {
          var listed = await sb.storage.from("media").list(prefix, { limit: 1000, offset: 0 });
          if (listed.error) throw listed.error;
          var paths = [];
          (listed.data || []).forEach(function (f) {
            if (!f || !f.name || f.id == null) return;
            paths.push(prefix + "/" + f.name);
          });
          if (!paths.length) break;
          var progressed = 0;
          for (var j = 0; j < paths.length; j += 100) {
            var rm = await sb.storage.from("media").remove(paths.slice(j, j + 100));
            if (rm.error) throw rm.error;
            progressed += (rm.data || []).length;
          }
          removed += progressed;
          if (!progressed) { failed++; break; } // RLS-নীরব 0 — অসীম লুপ নয়
          if (paths.length < 1000) break;
        }
      } catch (e) { failed++; }
    }
    return { removed: removed, failed: failed };
  }

  function randomPassword() {
    var chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*";
    var out = "";
    try {
      var buf = new Uint8Array(32);
      if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(buf);
      else throw new Error("no crypto");
      for (var i = 0; i < buf.length; i++) out += chars[buf[i] % chars.length];
    } catch (e) {
      for (var j = 0; j < 32; j++) out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  var deleteAccountBusy = false;
  function openDeleteAccountModal() {
    if (!state.me || deleteAccountBusy) return;
    $("deleteAccountUsername").value = "";
    $("deleteAccountUsername").disabled = false;
    $("deleteAccountConfirmBtn").disabled = true;
    $("deleteAccountError").classList.add("hidden");
    $("deleteAccountStatus").classList.add("hidden");
    $("deleteAccountFormWrap").classList.remove("hidden");
    $("deleteAccountDone").classList.add("hidden");
    $("deleteAccountAdminWarn").classList.toggle("hidden", !isSuperAdmin());
    $("deleteAccountTypeLabel").textContent = t("delete_account_type_username") + " @" + (state.me.username || "");
    $("deleteAccountModal").classList.remove("hidden");
  }
  function closeDeleteAccountModal() {
    if (deleteAccountBusy) return; // মোছা চলাকালে বন্ধ নয় (B10)
    $("deleteAccountModal").classList.add("hidden");
  }
  async function confirmDeleteAccount() {
    if (!state.me) return;
    var typed = ($("deleteAccountUsername").value || "").trim();
    if (typed !== state.me.username) {
      var err = $("deleteAccountError");
      err.textContent = t("delete_account_username_mismatch");
      err.classList.remove("hidden");
      return;
    }
    if (deleteAccountBusy) return;
    deleteAccountBusy = true;
    var meId = state.me.id;
    var btn = $("deleteAccountConfirmBtn");
    var status = $("deleteAccountStatus");
    btn.disabled = true;
    $("deleteAccountUsername").disabled = true;
    $("deleteAccountError").classList.add("hidden");
    status.textContent = t("delete_account_deleting");
    status.classList.remove("hidden");
    try {
      // B10: আগে RPC (ব্যর্থ হলে কিছুই মোছে না), তারপর ফাইল — উল্টোটা
      // হলে RPC ব্যর্থতায় অ্যাকাউন্ট বেঁচে থেকে সব ছবি হারাত
      var r = await sb.rpc("delete_my_account");
      if (r.error) throw r.error;
      await deleteMyStorageFiles(meId); // best-effort
      // লগইন রেকর্ড (auth.users) ক্লায়েন্ট থেকে মোছা যায় না — শুধু
      // Supabase Dashboard থেকে যায়; পাসওয়ার্ড এলোমেলো করে দিই যাতে
      // পুরোনো পাসওয়ার্ডে আর ঢোকা না যায়। প্রোফাইল সারি নেই বলে লগইন
      // গেট ("Account no longer exists") এমনিতেই আটকায়।
      try {
        var up = await sb.auth.updateUser({ password: randomPassword() });
        if (up.error) throw up.error;
      } catch (e) { /* best-effort — প্রোফাইল মোছা হয়ে গেছে */ }
      status.classList.add("hidden");
      $("deleteAccountFormWrap").classList.add("hidden");
      $("deleteAccountDone").classList.remove("hidden");
      deleteAccountBusy = false;
      // ভূত-সেশন নয়: সব ডিভাইস থেকে সাইন আউট জোর করে (B10)
      setTimeout(function () {
        try { sb.auth.signOut({ scope: "global" }); } catch (e2) { /* noop */ }
        doLogout();
      }, 1200);
    } catch (e) {
      deleteAccountBusy = false;
      var err2 = $("deleteAccountError");
      err2.textContent = t("delete_account_failed") + ": " + errMsg(e);
      err2.classList.remove("hidden");
      status.classList.add("hidden");
      btn.disabled = false;
      $("deleteAccountUsername").disabled = false;
    }
  }

  function isFriend(id) { return state.friends.has(id); }
  function friendState(otherId) {
    if (isBlockedEither(otherId)) return "blocked";
    if (state.friends.has(otherId)) return "friends";
    if (state.friendReqIn[otherId]) return "incoming";
    if (state.friendReqOut[otherId]) return "outgoing";
    return "stranger";
  }

  async function sendFriendRequest(targetId) {
    if (!state.me || !targetId || targetId === state.me.id) return;
    var st = friendState(targetId);
    if (st === "friends") { toast("You are already friends"); return; }
    if (st === "outgoing") { toast("Friend request already sent"); return; }
    if (st === "incoming") { toast("They already sent you a request — accept it from Friends"); return; }
    if (st === "blocked") { toast("You can't send a request to this person", "error"); return; }
    try {
      var ins = await sb.from("friend_requests")
        .insert({ sender_id: state.me.id, receiver_id: targetId }).select("id");
      if (ins.error) throw ins.error;
      await notify(targetId, "friend_request", null);
      toast("Friend request sent", "success");
    } catch (e) {
      var msg = errMsg(e);
      if (/duplicate|unique/i.test(msg)) toast("Friend request already sent");
      else toast(msg, "error");
    }
    await afterFriendChange();
  }
  async function acceptFriendRequest(req) {
    if (!req) { toast("This request is no longer available"); return; }
    try {
      // accept_friend_request RPC (v54): atomic accepted + দুই দিকের follow।
      // আগের update+upsert পথে upsert RLS-এ ব্যর্থ হয়ে error toast আসত,
      // নোটিফিকেশন যেত না; বাতিল করা অনুরোধও "বন্ধু" হয়ে যেত (B7)।
      var r = await sb.rpc("accept_friend_request", { p_request_id: req.id });
      if (r.error) throw r.error;
      if (!r.data) { toast("This request is no longer available"); }
      else {
        await notify(req.sender_id, "friend_accept", null);
        toast("You are now friends", "success");
      }
    } catch (e) {
      toast(errMsg(e), "error");
    }
    await afterFriendChange();
  }
  async function declineFriendRequest(req) {
    if (!req) { toast("This request is no longer available"); return; }
    try {
      // শুধু pending সারি মোছা যায় — গৃহীত বন্ধুত্ব ভুল করে মোছা নয় (B7)
      var d = await sb.from("friend_requests").delete()
        .eq("id", req.id).eq("status", "pending").select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) toast("This request is no longer available");
      else toast("Request deleted");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    await afterFriendChange();
  }
  async function cancelFriendRequest(targetId) {
    var req = state.friendReqOut[targetId];
    if (!req) { toast("This request is no longer available"); await afterFriendChange(); return; }
    try {
      var d = await sb.from("friend_requests").delete()
        .eq("id", req.id).eq("status", "pending").select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) toast("This request is no longer available");
      else toast("Request cancelled");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    await afterFriendChange();
  }
  async function unfriend(targetId) {
    if (!confirm("Remove this friend? You will also unfollow each other.")) return;
    try {
      var me = state.me.id;
      // accepted সারি আগে মোছা — সার্ভার trigger (v54) follows+follow_requests
      // নিজেই sever করে; ক্লায়েন্টের delete গুলো পুরনো mutual-follow-শুধু
      // বন্ধুত্বের জন্য। ব্যর্থ হলে কোনো আংশিক অবস্থা থাকে না (B7)।
      var d3 = await sb.from("friend_requests").delete()
        .or("and(sender_id.eq." + me + ",receiver_id.eq." + targetId + ")" +
            ",and(sender_id.eq." + targetId + ",receiver_id.eq." + me + ")")
        .select("id");
      if (d3.error) throw d3.error;
      var d1 = await sb.from("follows").delete().eq("follower_id", me).eq("following_id", targetId);
      if (d1.error) throw d1.error;
      var d2 = await sb.from("follows").delete().eq("follower_id", targetId).eq("following_id", me);
      if (d2.error) throw d2.error;
      var d4 = await sb.from("follow_requests").delete()
        .or("and(requester_id.eq." + me + ",target_id.eq." + targetId + ")" +
            ",and(requester_id.eq." + targetId + ",target_id.eq." + me + ")");
      if (d4.error) throw d4.error;
      toast("Friend removed");
    } catch (e) {
      toast(errMsg(e), "error");
    }
    await afterFriendChange();
  }
  // অ্যাকশন চলাকালে ট্রিগার বাটন নিষ্ক্রিয় রাখি (ডাবল-ক্লিক/ডাবল-সাবমিট রোধ)
  function guardBtn(btn, promise) {
    if (!btn || !promise || !promise.then) return promise;
    btn.disabled = true;
    function done() { btn.disabled = false; }
    promise.then(done, done);
    return promise;
  }

  // বন্ধু-সংক্রান্ত যেকোনো বদলের পর স্টেট ও বর্তমান পেজ রিফ্রেশ।
  // await করা যায় — বাটন state হালনাগাদ হওয়ার আগেই ছাড়া পায় না (B7)।
  async function afterFriendChange() {
    state._mutualCache = {};
    try {
      await refreshFollowing();
      await refreshFriends();
      await refreshFollowRequests();
    } catch (e) { /* refresh ব্যর্থ হলে শেষ ভালো state থাকে */ }
    try { refreshBadges(); } catch (e) { /* noop */ }
    if (state.page === "people") loadPeople($("peopleSearch").value.trim());
    else if (state.page === "notifications") loadNotifications();
    else if (state.page === "profile" && state.profileId) loadProfile(state.profileId);
  }

  // বন্ধু-অ্যাকশনের ডেলিগেটেড হ্যান্ডলার (মানুষ পেজ, নোটিফিকেশন, প্রোফাইল)
  document.addEventListener("click", function (ev) {
    var add = ev.target.closest("[data-friend-add]");
    if (add) { guardBtn(add, sendFriendRequest(add.getAttribute("data-friend-add"))); return; }
    var canc = ev.target.closest("[data-friend-cancel]");
    if (canc) { guardBtn(canc, cancelFriendRequest(canc.getAttribute("data-friend-cancel"))); return; }
    var acc = ev.target.closest("[data-req-accept]");
    if (acc) { guardBtn(acc, acceptFriendRequest(state.friendReqById[acc.getAttribute("data-req-accept")])); return; }
    var dec = ev.target.closest("[data-req-decline]");
    if (dec) { guardBtn(dec, declineFriendRequest(state.friendReqById[dec.getAttribute("data-req-decline")])); return; }
    var nacc = ev.target.closest("[data-notif-accept]");
    if (nacc) {
      var req = state.friendReqIn[nacc.getAttribute("data-notif-accept")];
      if (req) guardBtn(nacc, acceptFriendRequest(req));
      else { toast("This request is no longer available"); loadNotifications(); }
      return;
    }
    var ndec = ev.target.closest("[data-notif-decline]");
    if (ndec) {
      var req2 = state.friendReqIn[ndec.getAttribute("data-notif-decline")];
      if (req2) guardBtn(ndec, declineFriendRequest(req2));
      else { toast("This request is no longer available"); loadNotifications(); }
      return;
    }
    // ফলো অনুরোধ (ব্যক্তিগত অ্যাকাউন্ট, v27) — অনুরোধ ট্যাব + নোটিফিকেশন
    var fracc = ev.target.closest("[data-followreq-accept]");
    if (fracc) { guardBtn(fracc, acceptFollowRequest(state.followReqById[fracc.getAttribute("data-followreq-accept")])); return; }
    var frdec = ev.target.closest("[data-followreq-decline]");
    if (frdec) { guardBtn(frdec, declineFollowRequest(state.followReqById[frdec.getAttribute("data-followreq-decline")])); return; }
    var nfracc = ev.target.closest("[data-notif-followreq-accept]");
    if (nfracc) {
      var freq = state.followReqIn[nfracc.getAttribute("data-notif-followreq-accept")];
      if (freq) guardBtn(nfracc, acceptFollowRequest(freq));
      else { toast("This request is no longer available"); loadNotifications(); }
      return;
    }
    var nfrdec = ev.target.closest("[data-notif-followreq-decline]");
    if (nfrdec) {
      var freq2 = state.followReqIn[nfrdec.getAttribute("data-notif-followreq-decline")];
      if (freq2) guardBtn(nfrdec, declineFollowRequest(freq2));
      else { toast("This request is no longer available"); loadNotifications(); }
      return;
    }
    var unf = ev.target.closest("[data-unfriend]");
    if (unf) { guardBtn(unf, unfriend(unf.getAttribute("data-unfriend"))); return; }
    var unb = ev.target.closest("[data-unblock]");
    if (unb) { guardBtn(unb, unblockUser(unb.getAttribute("data-unblock"))); return; }
    var unh = ev.target.closest("[data-unhide-post]");
    if (unh) {
      unhidePost(unh.getAttribute("data-unhide-post"));
      toast("Post unhidden", "success");
      return;
    }
  });

  // ---------------- ব্লক ----------------
  async function loadBlockSets() {
    if (!state.me) return;
    var meId = state.me.id;
    try {
      var a = await fetchAllRows(function () {
        return sb.from("blocks").select("blocked_id").eq("blocker_id", meId);
      });
      // কে আমাকে ব্লক করেছে তা blocks-এর RLS সরাসরি দেখতে দেয় না —
      // my_blockers() RPC (v52) শুধু id গুলো ফেরত দেয়
      var b = await sb.rpc("my_blockers");
      if (b.error) throw b.error;
      if (!state.me || state.me.id !== meId) return;
      // দুটোই সফল হলেই state বদলাই — অর্ধেক হালনাগাদ নয় (B7)
      state.blockedByMe = new Set(a.map(function (x) { return x.blocked_id; }));
      state.blockedMe = new Set((b.data || []).map(function (x) {
        return typeof x === "string" ? x : (x.my_blockers || x.blocker_id || x.id);
      }).filter(Boolean));
    } catch (e) { /* error-এ শেষ ভালো block state থাকে (B7) */ }
  }
  function isBlockedEither(id) {
    return state.blockedByMe.has(id) || state.blockedMe.has(id);
  }
  async function blockUser(targetId) {
    if (!state.me || !targetId || targetId === state.me.id) return;
    if (state.blockedByMe.has(targetId)) { toast("Already blocked"); return; }
    if (!confirm("Block this person? You will no longer see their posts or profile, and they won't see yours.")) return;
    try {
      // upsert ignoreDuplicates: আগেই ব্লক থাকলে duplicate error নয় (B7)।
      // সার্ভার trigger (v54) follows/friend/follow-request নিজেই sever করে।
      var ins = await sb.from("blocks")
        .upsert({ blocker_id: state.me.id, blocked_id: targetId },
                { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true });
      if (ins.error) throw ins.error;
    } catch (e) {
      toast(errMsg(e), "error");
      return;
    }
    // ব্লক বসে গেছে — এরপরের পরিষ্কার best-effort, ব্যর্থ হলেও "Blocked" সত্য
    var me = state.me.id;
    try {
      await sb.from("follows").delete().eq("follower_id", me).eq("following_id", targetId);
      await sb.from("follows").delete().eq("follower_id", targetId).eq("following_id", me);
      await sb.from("friend_requests").delete()
        .or("and(sender_id.eq." + me + ",receiver_id.eq." + targetId + ")" +
            ",and(sender_id.eq." + targetId + ",receiver_id.eq." + me + ")");
      await sb.from("follow_requests").delete()
        .or("and(requester_id.eq." + me + ",target_id.eq." + targetId + ")" +
            ",and(requester_id.eq." + targetId + ",target_id.eq." + me + ")");
    } catch (e) { /* সার্ভার trigger-ই আসল sever; এটা শুধু পুরনো ডেটার জন্য */ }
    state.blockedByMe.add(targetId);
    state._mutualCache = {};
    await loadBlockSets();
    // ব্লক করলে চলমান কল/রুমেও সেই ব্যক্তির সঙ্গে সংযোগ সঙ্গে সঙ্গে শেষ (B6)
    try {
      if (typeof call !== "undefined" && call && call.peer && call.peer.id === targetId) endCallFromControl();
      if (typeof gcall !== "undefined" && gcall && gcall.peers && gcall.peers[targetId]) gcallRemovePeer(targetId);
      if (typeof room !== "undefined" && room && room.peers && room.peers[targetId]) { roomRemovePeer(targetId); paintRoom(); }
    } catch (e) { /* noop */ }
    try { await refreshFollowing(); await refreshFriends(); await refreshFollowRequests(); }
    catch (e) { /* শেষ ভালো state থাকে */ }
    toast("Blocked");
    navTo("feed");
    loadContacts();
  }
  async function unblockUser(targetId) {
    try {
      var d = await sb.from("blocks").delete()
        .eq("blocker_id", state.me.id).eq("blocked_id", targetId).select("blocked_id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) { toast("This person is not blocked"); }
      else toast("Unblocked", "success");
      state._mutualCache = {};
      await loadBlockSets();
      if (state.page === "blocks") loadBlocksPage();
      else if (state.page === "profile" && state.profileId) loadProfile(state.profileId);
      loadContacts();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  // ---------------- লুকানো পোস্ট ----------------
  function saveHiddenPosts() {
    try { localStorage.setItem(hiddenPostsKey(), JSON.stringify(Array.from(state.hiddenPosts))); } catch (e) { /* noop */ }
  }
  function isHiddenPost(id) { return state.hiddenPosts.has(id); }
  var lastHiddenCard = null; // { id, card, parent, next, cacheIdx }
  function hidePost(id, card) {
    state.hiddenPosts.add(id);
    saveHiddenPosts();
    var cacheIdx = -1;
    if (typeof feedCache !== "undefined") {
      cacheIdx = feedCache.findIndex(function (x) { return x.id === id; });
      if (cacheIdx !== -1) feedCache.splice(cacheIdx, 1);
    }
    lastHiddenCard = (card && card.parentNode)
      ? { id: id, card: card, parent: card.parentNode, next: card.nextSibling, cacheIdx: cacheIdx } : null;
    if (card && card.remove) card.remove();
    toast("Post hidden", "success", { label: "Undo", fn: function () { unhidePost(id, true); } });
  }
  function unhidePost(id, reloadList) {
    state.hiddenPosts.delete(id);
    saveHiddenPosts();
    if (state.page === "hidden") { loadHiddenPage(); return; }
    if (reloadList && lastHiddenCard && lastHiddenCard.id === id && lastHiddenCard.parent) {
      var h = lastHiddenCard; lastHiddenCard = null;
      if (h.cacheIdx !== -1 && typeof feedCache !== "undefined" &&
          !feedCache.some(function (x) { return x.id === id; })) {
        feedCache.splice(Math.min(h.cacheIdx, feedCache.length), 0, h.card._post);
      }
      if (h.next && h.next.parentNode === h.parent) h.parent.insertBefore(h.card, h.next);
      else h.parent.appendChild(h.card);
      return;
    }
    if (reloadList && state.page === "feed") loadFeed();
    else if (reloadList && state.page === "watch") loadWatch();
  }
  async function loadHiddenPage() {
    var list = $("hiddenList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var ids = Array.from(state.hiddenPosts);
      var byId = {};
      if (ids.length) {
        var pr = await sb.from("posts").select(POST_SELECT).in("id", ids);
        (pr.data || []).forEach(function (p) { byId[p.id] = normalizePost(p); });
      }
      var posts = await enrichPosts(ids.map(function (id) { return byId[id]; }).filter(function (x) { return !!x; }));
      list.innerHTML = "";
      posts.forEach(function (p) {
        var row = el("div", "person-row");
        var av = el("span"); av.innerHTML = avatarHTML(p.author || { name: "User" });
        row.appendChild(av);
        var info = el("div", "person-info");
        var snippet = (p.content || "").trim();
        if (!snippet) snippet = p.video_url ? "Video post" : (p.audio_url ? "Voice post" : (p.image_url ? "Photo post" : (p.is_poll ? "Poll" : "Post")));
        if (snippet.length > 90) snippet = snippet.slice(0, 90) + "…";
        info.innerHTML = '<div class="p-name">' + nameHtml(p.author || { name: "User" }) + '</div><div class="p-user">' + esc(snippet) + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions");
        var ub = el("button", "btn btn-light", "Unhide");
        ub.setAttribute("data-unhide-post", p.id);
        acts.appendChild(ub);
        row.appendChild(acts);
        list.appendChild(row);
      });
      // মুছে যাওয়া পোস্ট — সারি দেখিয়ে তালিকা থেকে সরানোর সুযোগ দিই
      ids.forEach(function (id) {
        if (byId[id]) return;
        var row = el("div", "person-row");
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">Post no longer available</div><div class="p-user">This post was deleted.</div>';
        row.appendChild(info);
        var acts = el("div", "person-actions");
        var ub = el("button", "btn btn-light", "Remove");
        ub.setAttribute("data-unhide-post", id);
        acts.appendChild(ub);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("hiddenEmpty").classList.toggle("hidden", ids.length > 0);
      var hc = $("setHiddenCount");
      if (hc) hc.textContent = bn(ids.length);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }

  async function loadBlocksPage() {
    var list = $("blocksList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var ids = Array.from(state.blockedByMe);
      var profiles = {};
      if (ids.length) {
        var pr = await sb.from("profiles").select(PROFILE_COLS).in("id", ids);
        (pr.data || []).forEach(function (p) { profiles[p.id] = p; });
      }
      list.innerHTML = "";
      ids.forEach(function (id) {
        var p = profiles[id] || { id: id, name: "User", username: "" };
        var row = el("div", "person-row");
        var av = el("span"); av.innerHTML = avatarHTML(p);
        row.appendChild(av);
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>';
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

  // ---------------- ছবি কম্প্রেস (আপলোডের আগে) ----------------
  // বড় ছবি 1920px-এ নামিয়ে JPEG/WebP ~0.82 কোয়ালিটিতে এনকোড করে।
  // ৩০০ KB-এর ছোট ফাইল, GIF ও SVG ছোঁয়া হয় না; PNG-র স্বচ্ছতা রক্ষায়
  // PNG আউটপুট PNG-ই থাকে। ডিকোড ব্যর্থ হলে আসল ফাইলই আপলোড হয়।
  var COMPRESS_MIN_BYTES = 300 * 1024;
  var COMPRESS_MAX_EDGE = 1920;
  var COMPRESS_QUALITY = 0.82;

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
    return bytes + " B";
  }

  // Promise<{file, saved}> — saved = যত বাইট বাঁচল (অপরিবর্তিত থাকলে 0)
  function compressImageFile(file) {
    return new Promise(function (resolve) {
      function unchanged() { resolve({ file: file, saved: 0 }); }
      try {
        if (!file || !/^image\//.test(file.type)) return unchanged();
        if (file.type === "image/gif" || file.type === "image/svg+xml") return unchanged();
        if (file.size < COMPRESS_MIN_BYTES) return unchanged();
        var url = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          URL.revokeObjectURL(url);
          try {
            var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            if (!w || !h) return unchanged();
            var scale = Math.min(1, COMPRESS_MAX_EDGE / Math.max(w, h));
            var isPng = file.type === "image/png";
            // ছোট করা লাগবে না এমন PNG আসল অবস্থায় রাখা হয় (স্বচ্ছতা + মান)
            if (isPng && scale === 1) return unchanged();
            var outW = Math.max(1, Math.round(w * scale));
            var outH = Math.max(1, Math.round(h * scale));
            var canvas = document.createElement("canvas");
            canvas.width = outW; canvas.height = outH;
            canvas.getContext("2d").drawImage(img, 0, 0, outW, outH);
            var outType = isPng ? "image/png" : (file.type === "image/webp" ? "image/webp" : "image/jpeg");
            var outExt = outType === "image/png" ? "png" : (outType === "image/webp" ? "webp" : "jpg");
            canvas.toBlob(function (blob) {
              if (!blob || blob.size >= file.size) return unchanged();
              var base = (file.name || "image").replace(/\.[^.]*$/, "") || "image";
              var out = new File([blob], base + "." + outExt, { type: outType, lastModified: Date.now() });
              resolve({ file: out, saved: file.size - blob.size });
            }, outType, COMPRESS_QUALITY);
          } catch (e) { unchanged(); }
        };
        img.onerror = function () { URL.revokeObjectURL(url); unchanged(); };
        img.src = url;
      } catch (e) { unchanged(); }
    });
  }

  // আপলোডের আগে ছবি কম্প্রেস করে; ≥100 KB বাঁচলে টোস্টে জানায়
  async function compressBeforeUpload(file) {
    var comp = await compressImageFile(file);
    if (comp.saved >= 100 * 1024) {
      toast("ছবি ছোট করা হয়েছে: " + formatSize(comp.file.size + comp.saved) + " → " + formatSize(comp.file.size));
    }
    return comp.file;
  }

  // ---------------- ছবি আপলোড ----------------
  async function uploadImage(file, kind) {
    if (!file) return null;
    if (!/^image\//.test(file.type) || file.type === "image/svg+xml") throw new Error("Only image files are allowed");
    if (file.size > 25 * 1024 * 1024) throw new Error("Image is larger than 25 MB");
    file = await compressBeforeUpload(file);
    if (file.size > 5 * 1024 * 1024) throw new Error("Image is larger than 5 MB");
    var ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    var path = state.me.id + "/" + kind + "-" + Date.now() + "-" +
      Math.random().toString(36).slice(2, 8) + "." + ext;
    var up = await sb.storage.from("media").upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) throw up.error;
    return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
  }

  // যেকোনো মিডিয়া ফাইল আপলোড (ভিডিও পোস্ট / চ্যাট ভিডিও / ভয়েস নোট)
  // পাথ: <uid>/<folder>/<file> — maxMB সীমা পেরোলে বন্ধুসুলভ এরর
  async function uploadMediaFile(file, folder, maxMB) {
    if (!file) return null;
    if (!/^(video|audio)\//.test(file.type || "")) throw new Error("Only video or audio files are allowed");
    if (file.size > maxMB * 1024 * 1024) {
      throw new Error("File is larger than " + maxMB + " MB");
    }
    var ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
    var path = state.me.id + "/" + folder + "/" + Date.now() + "-" +
      Math.random().toString(36).slice(2, 8) + "." + (ext || "bin");
    var up = await sb.storage.from("media").upload(path, file,
      { upsert: true, contentType: file.type || undefined });
    if (up.error) throw up.error;
    return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
  }

  // সাবফোল্ডারে আপলোড (স্টোরি/চ্যাট) — পাথ: <uid>/<folder>/<file>
  async function uploadImageTo(file, folder) {
    if (!file) return null;
    if (!/^image\//.test(file.type) || file.type === "image/svg+xml") throw new Error("Only image files are allowed");
    if (file.size > 25 * 1024 * 1024) throw new Error("Image is larger than 25 MB");
    file = await compressBeforeUpload(file);
    if (file.size > 5 * 1024 * 1024) throw new Error("Image is larger than 5 MB");
    var ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    var path = state.me.id + "/" + folder + "/" + Date.now() + "-" +
      Math.random().toString(36).slice(2, 8) + "." + (ext || "jpg");
    var up = await sb.storage.from("media").upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) throw up.error;
    return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
  }

  // public media URL থেকে নিজের ফাইল মোছা (best-effort; অনাথ ফাইল রোধ)
  function deleteMediaByUrl(url) {
    try {
      var m = /\/storage\/v1\/object\/public\/media\/(.+)$/.exec(url || "");
      if (!m) return;
      var path = decodeURIComponent(m[1]);
      if (!state.me || path.indexOf(state.me.id + "/") !== 0) return;
      sb.storage.from("media").remove([path]).then(function () {}, function () {});
    } catch (e) { /* ঐচ্ছিক */ }
  }

  // ---------------- ফিড ও পোস্ট ----------------
  var POST_SELECT =
    "id, user_id, content, image_url, video_url, audio_url, audio_duration, created_at, visibility, shared_post_id, is_edited, is_pinned, status, scheduled_at, " +
    "tagged, location, feeling, bg_color, is_poll, group_id, page_id, " +
    "poll_options ( id, option_text, position ), poll_votes ( user_id, option_id ), " +
    "profiles!posts_user_id_fkey ( id, name, username, avatar_url, verified, is_private ), " +
    "anon_question_id, anon_question_text, " +
    "likes ( user_id, type ), comments ( id )";

  function normalizePost(p) {
    // B9: hashtag সংগ্রহ এখানে নয় — অদৃশ্য (private/friends) পোস্টের ট্যাগ
    // autocomplete-এ ফাঁস হতো; postCard-এ দৃশ্যমান পোস্ট থেকেই সংগ্রহ হয়
    var counts = {}, mine = null, total = 0;
    (p.likes || []).forEach(function (l) {
      counts[l.type || "like"] = (counts[l.type || "like"] || 0) + 1;
      total++;
      if (l.user_id === state.me.id) mine = l.type || "like";
    });
    return {
      id: p.id, user_id: p.user_id, content: p.content, image_url: p.image_url,
      images: [], // মাল্টি-ছবি (v8.3) — enrichPosts post_images থেকে ভরে
      video_url: p.video_url || null,
      // ভয়েস পোস্ট (v35): রেকর্ড করা অডিও + দৈর্ঘ্য (সেকেন্ড)
      audio_url: p.audio_url || null,
      audio_duration: (p.audio_duration != null && isFinite(+p.audio_duration)) ? Math.max(0, Math.round(+p.audio_duration)) : null,
      created_at: p.created_at, author: p.profiles,
      visibility: p.visibility || "public",
      shared_post_id: p.shared_post_id || null,
      is_edited: !!p.is_edited,
      is_pinned: !!p.is_pinned,
      // বেনামে প্রশ্নের উত্তর (v41): প্রশ্ন মুছে গেলে join null হয় —
      // তখন পোস্টটি সাধারণ উত্তর-পোস্ট হিসেবেই থাকে
      // B11: প্রশ্নের snapshot পোস্টেই থাকে (anon_questions RLS owner-only
      // বলে join-এ অন্য দর্শক প্রশ্ন দেখত না)
      anon_question: p.anon_question_text
        ? { id: p.anon_question_id || null, question: p.anon_question_text } : null,
      // নির্ধারিত পোস্ট (v30): status 'scheduled' + scheduled_at
      status: p.status || "published",
      scheduled_at: p.scheduled_at || null,
      tagged: Array.isArray(p.tagged) ? p.tagged : [],
      taggedProfiles: [],
      location: p.location || null,
      feeling: p.feeling || null,
      // bg_color শুধু নিরাপদ hex হলেই মানি (স্টাইল-ইনজেকশন রোধ)
      bg_color: /^#[0-9a-fA-F]{6}$/.test(p.bg_color || "") ? p.bg_color : null,
      // পোল: অপশন position-অনুযায়ী সাজানো; ভোট { user_id, option_id } তালিকা
      is_poll: !!p.is_poll,
      group_id: p.group_id || null,
      group: null,
      page_id: p.page_id || null,
      page: null,
      pollOptions: (p.poll_options || []).slice().sort(function (a, b) { return (a.position || 0) - (b.position || 0); })
        .map(function (o) { return { id: o.id, text: o.option_text || "" }; }),
      pollVotes: (p.poll_votes || []).map(function (v) { return { user_id: v.user_id, option_id: v.option_id }; }),
      likeCount: total,
      reactionCounts: counts,
      myReaction: mine,
      likedByMe: !!mine,
      commentCount: (p.comments || []).length,
      shareCount: 0,
      // পোস্ট ভিউ (v46): enrichPosts post_view_counts RPC থেকে ভরে —
      // শুধু নিজের পোস্টের সংখ্যাই আসে, অন্যেরটা ০-ই থাকে
      viewCount: 0,
      shared: null,
    };
  }

  // নির্ধারিত পোস্টের সময় এসেছে কি না — query-time দৃশ্যমানতা (v30):
  // সময় না আসা নির্ধারিত পোস্ট ফিড/প্রোফাইল/রিল কোথাও আসে না (লেখকের
  // নিজের "Scheduled" তালিকাই তার জায়গা); সময় পার হলে আপনা-আপনি দেখা যায়।
  function isDuePost(p) {
    if (!p || p.status !== "scheduled") return true;
    if (!p.scheduled_at) return true;
    return new Date(p.scheduled_at).getTime() <= Date.now();
  }

  // পোস্টটি আমি দেখতে পারি কি না — visibility + ব্লক + ব্যক্তিগত অ্যাকাউন্ট মিলিয়ে
  function canViewPost(p) {
    if (!p) return false;
    // নির্ধারিত পোস্ট: সময় না আসা পর্যন্ত কেউই (লেখকও নয়) সাধারণ
    // সারফেসে দেখে না — লেখকের জায়গা শুধু "Scheduled" তালিকা (v30/B2)।
    if (!isDuePost(p)) return false;
    if (p.user_id === state.me.id) return true;
    if (p.author && p.author.is_banned && !isAdmin()) return false; // B9: banned লেখক কোথাও নয়
    if (isBlockedEither(p.user_id)) return false;
    // ব্যক্তিগত অ্যাকাউন্টের ব্যক্তিগত পোস্ট শুধু ফলোয়ার/অ্যাডমিন দেখে (v27)।
    // গ্রুপ/পেজের পোস্টে এই নিয়ম খাটে না — সর্বজনীন গ্রুপে বা পেজে লেখক
    // নিজে পোস্টটি সবার জন্য দিয়েছেন (RLS-ও একই নিয়মে বাঁধা)।
    if (!p.group_id && !p.page_id && p.author && p.author.is_private &&
        !isFollowing(p.user_id) && !state.friends.has(p.user_id) && !isAdmin()) return false;
    // ব্যক্তিগত গ্রুপের পোস্ট শুধু সদস্যরাই দেখে (v8.6); privacy না জানা
    // থাকলে আগের আচরণই থাকে — enrichPosts পোস্টের গ্রুপের privacy জুড়ে
    // দেওয়ার আগের পথগুলো ভাঙে না (fail-open)
    if (p.group_id && p.groupPrivacy === "private" && !myGroupIds.has(p.group_id)) return false;
    var v = p.visibility || "public";
    if (v === "public") return true;
    if (v === "friends") return state.friends.has(p.user_id);
    return false; // only_me
  }

  // শেয়ার-সংখ্যা ও শেয়ার করা আসল পোস্ট জুড়ে দিই
  async function enrichPosts(posts, depth) {
    depth = depth || 0;
    if (!posts.length) return posts;
    var ids = posts.map(function (p) { return p.id; });
    try {
      var sc = await sb.from("posts").select("shared_post_id").in("shared_post_id", ids);
      var counts = {};
      (sc.data || []).forEach(function (r) {
        counts[r.shared_post_id] = (counts[r.shared_post_id] || 0) + 1;
      });
      posts.forEach(function (p) { p.shareCount = counts[p.id] || 0; });
    } catch (e) { /* শেয়ার-সংখ্যা ঐচ্ছিক */ }
    // ভিউ-সংখ্যা (v46): শুধু নিজের পোস্টের — post_view_counts RPC
    // সার্ভারেই গোনে (PostgREST-এর ১০০০-সারির ক্যাপ এড়াতে সারি আনে না);
    // শূন্য-ভিউ পোস্টের সারি আসে না, সেটা ০-ই থাকে
    if (state.me) {
      var myIds = [];
      posts.forEach(function (p) {
        if (p.user_id === state.me.id && myIds.indexOf(p.id) === -1) myIds.push(p.id);
      });
      if (myIds.length) {
        try {
          var vc = await sb.rpc("post_view_counts", { p_post_ids: myIds });
          var vmap = {};
          (vc.data || []).forEach(function (r) { vmap[r.post_id] = +r.view_count || 0; });
          posts.forEach(function (p) { if (vmap[p.id] != null) p.viewCount = vmap[p.id]; });
        } catch (e) { /* ভিউ-সংখ্যা ঐচ্ছিক */ }
      }
    }
    var sharedIds = [];
    posts.forEach(function (p) {
      if (p.shared_post_id && sharedIds.indexOf(p.shared_post_id) === -1) sharedIds.push(p.shared_post_id);
    });
    if (sharedIds.length) {
      try {
        var sr = await sb.from("posts").select(POST_SELECT).in("id", sharedIds);
        var map = {};
        (sr.data || []).forEach(function (x) { map[x.id] = normalizePost(x); });
        // আসল পোস্টকেও enrich করি (গ্যালারি/পেজ/গ্রুপ-গোপনীয়তা) — নইলে
        // ব্যক্তিগত গ্রুপের পোস্ট শেয়ার-এমবেডে ফাঁস হতো (B2)
        if (depth < 2) {
          var sharedList = Object.keys(map).map(function (k) { return map[k]; });
          if (sharedList.length) await enrichPosts(sharedList, depth + 1);
        }
        posts.forEach(function (p) {
          if (p.shared_post_id) p.shared = map[p.shared_post_id] || null;
        });
      } catch (e) { /* আসল পোস্ট না পেলে "unavailable" দেখাবে */ }
    }
    // ট্যাগ করা ব্যবহারকারীদের প্রোফাইল জুড়ে দিই (হেডলাইনে "— with …" দেখাতে)
    var tagIds = [];
    posts.forEach(function (p) {
      (p.tagged || []).forEach(function (id) {
        if (tagIds.indexOf(id) === -1) tagIds.push(id);
      });
    });
    if (tagIds.length) {
      try {
        var tmap = await fetchProfilesByIds(tagIds);
        posts.forEach(function (p) {
          p.taggedProfiles = (p.tagged || []).map(function (id) { return tmap[id]; })
            .filter(function (x) { return !!x; });
        });
      } catch (e) { /* ট্যাগের নাম না পেলে হেডলাইন ছাড়াই চলবে */ }
    }
    // গ্রুপ পোস্ট হলে গ্রুপের নাম জুড়ে দিই (ফিডে "in …" দেখাতে)
    var groupIds = [];
    posts.forEach(function (p) {
      if (p.group_id && groupIds.indexOf(p.group_id) === -1) groupIds.push(p.group_id);
    });
    if (groupIds.length) {
      try {
        var gr = await sb.from("groups").select("id, name, privacy").in("id", groupIds);
        var gmap = {};
        (gr.data || []).forEach(function (g) { gmap[g.id] = g; });
        posts.forEach(function (p) {
          if (p.group_id) {
            p.group = gmap[p.group_id] || null;
            // v8.6: canViewPost ব্যক্তিগত গ্রুপের পোস্ট ছাঁকতে privacy জানে
            p.groupPrivacy = p.group ? (p.group.privacy || "public") : "private"; // গ্রুপ না পেলে fail-closed
          }
        });
      } catch (e) { /* গ্রুপের নাম না পেলে চিপ ছাড়াই চলবে */ }
      // এই গ্রুপগুলোতে আমার সদস্যপদ — canViewPost-এর ব্যক্তিগত-গ্রুপ চেকের জন্য
      try {
        var gm = await sb.from("group_members").select("group_id")
          .eq("user_id", state.me.id).in("group_id", groupIds);
        if (!gm.error) {
          var memberOf = {};
          (gm.data || []).forEach(function (x) { memberOf[x.group_id] = true; myGroupIds.add(x.group_id); });
          groupIds.forEach(function (gid) { if (!memberOf[gid]) myGroupIds.delete(gid); });
        }
      } catch (e) { /* সদস্যপদ না জানলে public ধরে চলি */ }
    }
    // পেজের পোস্ট হলে পেজ জুড়ে দিই (পোস্ট-কার্ডে পেজই লেখক হিসেবে দেখায়)
    var pageIds = [];
    posts.forEach(function (p) {
      if (p.page_id && pageIds.indexOf(p.page_id) === -1) pageIds.push(p.page_id);
    });
    if (pageIds.length) {
      try {
        var pr2 = await sb.from("pages").select("id, name, category, avatar_url").in("id", pageIds);
        var pmap = {};
        (pr2.data || []).forEach(function (pg) { pmap[pg.id] = pg; });
        posts.forEach(function (p) { if (p.page_id) p.page = pmap[p.page_id] || null; });
      } catch (e) { /* পেজ না পেলে লেখকের প্রোফাইল দিয়েই চলবে */ }
    }
    // মাল্টি-ছবি (v8.3): post_images থেকে সব ছবি এক কুয়েরিতে, position-অনুযায়ী
    try {
      var im = await sb.from("post_images").select("post_id, image_url, position")
        .in("post_id", ids).order("position", { ascending: true });
      var imap = {};
      (im.data || []).forEach(function (r) { (imap[r.post_id] = imap[r.post_id] || []).push(r.image_url); });
      posts.forEach(function (p) { p.images = imap[p.id] || (p.image_url ? [p.image_url] : []); });
    } catch (e) { /* না পেলে প্রথম ছবিটাই (image_url) দেখাবে */
      posts.forEach(function (p) { p.images = p.image_url ? [p.image_url] : []; });
    }
    return posts;
  }

  async function fetchPosts(userIds, limit, since, before) {
    var q = sb.from("posts").select(POST_SELECT)
      .order("created_at", { ascending: false }).limit(limit || 50);
    if (userIds) q = q.in("user_id", userIds);
    if (since) q = q.gte("created_at", since);
    if (before) q = q.lt("created_at", before); // পেজিনেশন: এর চেয়ে পুরনো পোস্ট
    var r = await q;
    if (r.error) throw r.error;
    // নির্ধারিত-কিন্তু-সময়-না-আসা পোস্ট এখানেই ছাঁকি (v30) — লেখকের
    // নিজেরটাও: সেটা শুধু "Scheduled" তালিকায় থাকে, ফিড/প্রোফাইলে নয়।
    var raw = r.data || [];
    var out = await enrichPosts(raw.map(normalizePost).filter(isDuePost));
    // পেজিনেশনের জন্য কাঁচা তথ্য: ফিল্টারের আগের সংখ্যা + সবচেয়ে পুরনো
    // কাঁচা created_at (কার্সর) — ফিল্টারে পাতা ছোট হলেও Load more বাঁচে (B2)
    out.rawCount = raw.length;
    out.rawCursor = raw.length ? raw[raw.length - 1].created_at : null;
    return out;
  }

  // সময় পার হওয়া নির্ধারিত পোস্ট 'published'-এ ফ্লিপ করি (v30) — যাতে
  // লেখকের "Scheduled" তালিকায় পুরনো পোস্ট জমে না থাকে। ফিডে দেখা যাওয়া
  // query-time ফিল্টারের (isDuePost) উপর নির্ভর করে, এই ফ্লিপ শুধু পরিষ্কার
  // রাখার কাজ — না হলেও পোস্ট সময়মতো দেখা যায়।
  async function publishDueScheduled() {
    if (!state.me) return;
    try {
      // B9: সময়-আসা নির্ধারিত পোস্টের ট্যাগ/মেনশন নোটিফিকেশন (আগে কখনো যেত না)
      var due = await sb.from("posts").select("id, content, tagged, visibility")
        .eq("user_id", state.me.id).eq("status", "scheduled")
        .lte("scheduled_at", new Date().toISOString());
      await sb.from("posts").update({ status: "published", scheduled_at: null })
        .eq("user_id", state.me.id).eq("status", "scheduled")
        .lte("scheduled_at", new Date().toISOString());
      if (!due.error) {
        for (var i = 0; i < (due.data || []).length; i++) {
          var dp = due.data[i];
          var tagIds = Array.isArray(dp.tagged) ? dp.tagged : [];
          if (dp.visibility !== "only_me") {
            for (var j = 0; j < tagIds.length; j++) await notify(tagIds[j], "tag", dp.id);
          }
          await notifyMentions(dp.content || "", dp.id, "post", tagIds);
        }
      }
    } catch (e) { /* ফ্লিপ ঐচ্ছিক — ফিডের query-time ফিল্টারই আসল গেট */ }
  }

  // জন্মদিন + স্মৃতি + ইভেন্ট রিমাইন্ডার নোটিফিকেশন (migration v32, batch-3
  // item 7; event_reminder migration v39, item 15) — বুটে একবার চলে
  // (enterApp, refreshNotifPrefs-এর পরে)। সবগুলোই best-effort: ব্যর্থ হলে
  // অ্যাপ চলতেই থাকে, পরের লগইনে আবার চেষ্টা হয়।
  // (a) বন্ধুর জন্মদিন আজ: বন্ধুর dob-র মাস+দিন আজকের সাথে মিললে
  //     create_daily_notification('birthday', friend) ডাকি — ফাংশনটি
  //     বন্ধুত্ব/জন্মদিন/পছন্দ/ডিডাপ (আজ একবার) সার্ভার-পাশে যাচাই করে।
  // (b) স্মৃতি: নিজের ব্যক্তিগত প্রকাশিত পোস্টের মধ্যে ঠিক ১ বছর আগের
  //     আজকের দিনের ও ঠিক ৬ মাস আগের আজকের দিনের প্রথম পোস্টটি খুঁজে
  //     create_daily_notification('memory', me, post, '1y'/'6m') ডাকি।
  //     পেজ/গ্রুপের পোস্ট স্মৃতি নয়; একই দিনে একাধিক পোস্ট থাকলে
  //     সবচেয়ে পুরনোটিই স্মৃতি হয়। ডিডাপ ফাংশনেই হয় (আজ একবার)।
  // (c) ইভেন্ট রিমাইন্ডার: আগামীকাল শুরু হওয়া ইভেন্টে Going/Interested
  //     RSVP থাকলে create_event_reminder(event) ডাকি — ফাংশনটি RSVP/
  //     আগামীকাল/পছন্দ/ডিডাপ (আজ একবার, প্রতি ইভেন্টে) সার্ভার-পাশে
  //     যাচাই করে। ক্লায়েন্টে আগামীকালের উইন্ডো লোকাল তারিখে বের করি;
  //     সার্ভার ঢাকা তারিখে যাচাই করে, তাই সীমানায় গরমিল হলে ফাংশনটি
  //     শুধু false ফেরায় — ভুল নোটিফিকেশন বসে না।
  // সীমা: ব্যবহারকারী সারাদিন লগইন না করলে সেদিনের নোটিফিকেশন আসে না
  // (পরের লগইনে "আজ" বদলে যায়); দীর্ঘ সেশনে দিন পেরিয়ে গেলেও আবার
  // চলে না — পরের বুটে হয়। এটা নোটিফিকেশন স্প্যাম ঠেকানোর দাম।
  async function checkDailyNotifications() {
    if (!state.me) return;
    var meId = state.me.id;
    try {
      // B9: সার্ভার Asia/Dhaka তারিখে যাচাই করে — ক্লায়েন্টও ঢাকার
      // তারিখেই হিসাব করি (অন্য timezone-এ থাকলে আগে মিস হতো)
      var parts = {};
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit" })
        .formatToParts(new Date()).forEach(function (x) { parts[x.type] = +x.value; });
      var ty = parts.year, tm = parts.month - 1, td = parts.day;
      function dhakaDayStart(y, m, d) { return new Date(Date.UTC(y, m, d) - 6 * 3600 * 1000); }
      function clamped(y, m, d) {
        var dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
        return { y: y, m: m, d: Math.min(d, dim) }; // B9: মাস-শেষে overflow নয় (Postgres-এর মতো clamp)
      }
      if (notifTypeOn("birthday")) {
        var ids = Array.from(state.friends).filter(function (id) { return !isBlockedEither(id); });
        if (ids.length) {
          var profs = await fetchProfilesByIds(ids);
          await mergeVisibleDobs(profs);
          for (var i = 0; i < ids.length; i++) {
            var p = profs[ids[i]];
            if (!p || !p.dob || p.is_banned) continue;
            var b = parseDateOnly(p.dob);
            if (!b) continue;
            var bd = birthdayInYear(b, ty);
            if (bd.getMonth() === tm && bd.getDate() === td) {
              try {
                await sb.rpc("create_daily_notification",
                  { p_type: "birthday", p_actor_id: p.id, p_post_id: null, p_detail: null });
              } catch (e) { /* এক বন্ধুর ব্যর্থতা অন্যদের থামায় না */ }
            }
          }
        }
      }
      if (notifTypeOn("memory")) {
        var windows = [
          { detail: "1y", t: clamped(ty - 1, tm, td) },
          { detail: "6m", t: clamped(tm - 6 < 0 ? ty - 1 : ty, (tm + 6) % 12, td) },
        ];
        for (var w = 0; w < windows.length; w++) {
          var t = windows[w].t;
          var start = dhakaDayStart(t.y, t.m, t.d).toISOString();
          var end = dhakaDayStart(t.y, t.m, t.d + 1).toISOString();
          var r = await sb.from("posts").select("id").eq("user_id", meId)
            .is("page_id", null).is("group_id", null).eq("status", "published")
            .gte("created_at", start).lt("created_at", end)
            .order("created_at", { ascending: true }).limit(1);
          if (!r.error && r.data && r.data.length) {
            try {
              await sb.rpc("create_daily_notification",
                { p_type: "memory", p_actor_id: meId, p_post_id: r.data[0].id, p_detail: windows[w].detail });
            } catch (e) { /* স্মৃতির ব্যর্থতা জন্মদিনকে থামায় না */ }
          }
        }
      }
      if (notifTypeOn("event_reminder")) {
        var tStart = dhakaDayStart(ty, tm, td + 1).toISOString();
        var tEnd = dhakaDayStart(ty, tm, td + 2).toISOString();
        // B9: RSVP pagination + chunk (১০০০ cap-এ রিমাইন্ডার হারাত)
        var rsvpRows = await fetchAllRows(function () {
          return sb.from("event_rsvps").select("event_id").eq("user_id", meId)
            .in("status", ["going", "interested"]);
        });
        var evIds = rsvpRows.map(function (r) { return r.event_id; });
        for (var ci = 0; ci < evIds.length; ci += 200) {
          var er = await sb.from("events").select("id").in("id", evIds.slice(ci, ci + 200))
            .gte("starts_at", tStart).lt("starts_at", tEnd);
          if (!er.error) {
            for (var ei = 0; ei < (er.data || []).length; ei++) {
              try {
                await sb.rpc("create_event_reminder", { p_event_id: er.data[ei].id });
              } catch (e) { /* এক ইভেন্টের ব্যর্থতা অন্যদের থামায় না */ }
            }
          }
        }
      }
    } catch (e) { /* দৈনিক চেক ঐচ্ছিক — ব্যর্থ হলে বুট চলতেই থাকে */ }
  }

  var feedSeq = 0;
  // ফিড (2026-12-11, শাহিদ ভাইয়ের নির্দেশ): সেকশন-ট্যাব (Home/Friends/
  // Following/Trending/Saved) ও সাজানোর ট্যাব (Newest/Top) সরানো হয়েছে —
  // ফিড সরাসরি ডিফল্ট হোম ফিড দেখায় (নিজের + ফলো করা জন/পেজ, নতুন আগে)।
  // Trending এখন Explore-এ, Saved মেনুর Saved posts পেজে পাওয়া যায়।
  var feedCache = []; // শেষ লোড করা (ফিল্টার করা) পোস্ট
  // পেজিনেশন (v8.3): একবারে 10টি করে, created_at কার্সরে পুরনো পোস্ট আনি —
  // এক লোডে সব পোস্ট ব্রাউজারে আনা হয় না (master prompt §6)
  var FEED_PAGE_SIZE = 10;
  var feedCursor = null;      // লোড করা সবচেয়ে পুরনো পোস্টের created_at
  var feedHasMore = false;
  var feedLoadingMore = false;
  function feedEngagement(p) { return (p.likeCount || 0) + 2 * (p.commentCount || 0); } // Explore trending ranking
  var feedFallback = false; // খালি ফিডে সবার পোস্ট দেখালে পেজিনেশনও সেভাবেই
  function renderFeedPosts(appended) {
    var wrap = $("feedList");
    var empty = $("feedEmpty");
    if (appended && appended.length && wrap.children.length) {
      // Load more: শুধু নতুন কার্ড যোগ — খোলা কমেন্ট/চলমান ভিডিও থাকে
      appended.forEach(function (p) { wrap.appendChild(postCard(p)); });
    } else {
      releaseFeedVideos(wrap);
      wrap.innerHTML = "";
      feedCache.forEach(function (p) { wrap.appendChild(postCard(p)); });
    }
    empty.classList.toggle("hidden", feedCache.length > 0);
    paintFeedMore();
  }
  function paintFeedMore() {
    var wrap = $("feedMoreWrap"), btn = $("feedMoreBtn");
    if (!wrap || !btn) return;
    wrap.classList.toggle("hidden", !(feedHasMore && feedCache.length > 0));
    btn.disabled = feedLoadingMore;
    btn.textContent = feedLoadingMore ? t("loading_more") : t("load_more");
  }
  $("feedMoreBtn").addEventListener("click", function () { loadFeedPage(true); });
  // এক পাতা ফিড: ফিল্টার (hidden/visibility/নির্ধারিত) পাতা ছোট করে
  // দিলে আরও ব্যাচ টেনে পাতা ভরি — নইলে Load more আগেই মরে যেত (B2)
  async function fetchFeedPage(ids, cursor, limit) {
    var posts = [], cur = cursor, hasMore = false, guard = 0;
    while (posts.length < limit && guard++ < 6) {
      var batch = await fetchPosts(ids, limit, null, cur);
      var visible = batch.filter(function (p) { return canViewPost(p) && !isHiddenPost(p.id); });
      var seen = {};
      posts.forEach(function (p) { seen[p.id] = true; });
      visible.forEach(function (p) { if (!seen[p.id]) { seen[p.id] = true; posts.push(p); } });
      cur = batch.rawCursor || cur;
      hasMore = (batch.rawCount || 0) >= limit;
      if (!hasMore || !batch.rawCursor) break;
    }
    // ফলো করা পেজ + সদস্য গ্রুপের পোস্টও ফিডে (B8: গ্রুপ পোস্ট আগে শুধু
    // লেখককে ফলো করলেই আসত)
    if (ids && (state.myPageIds.size || myGroupIds.size)) {
      var extraQueries = [];
      if (state.myPageIds.size) extraQueries.push(["page_id", Array.from(state.myPageIds)]);
      if (myGroupIds.size) extraQueries.push(["group_id", Array.from(myGroupIds)]);
      for (var eq = 0; eq < extraQueries.length; eq++) {
        try {
          var pq = sb.from("posts").select(POST_SELECT)
            .in(extraQueries[eq][0], extraQueries[eq][1])
            .order("created_at", { ascending: false }).limit(limit);
          if (cursor) pq = pq.lt("created_at", cursor);
          var pr = await pq;
          if (!pr.error) {
            var extraPosts = (await enrichPosts((pr.data || []).map(normalizePost)))
              .filter(function (p) { return canViewPost(p) && !isHiddenPost(p.id); });
            var seen2 = {};
            posts.forEach(function (p) { seen2[p.id] = true; });
            extraPosts.forEach(function (p) { if (!seen2[p.id]) { seen2[p.id] = true; posts.push(p); } });
          }
        } catch (e) { /* পেজ/গ্রুপের পোস্ট না পেলেও ফিড চলবে */ }
      }
      posts.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
      if (posts.length > limit) { posts = posts.slice(0, limit); hasMore = true; }
    }
    return { posts: posts, cursor: posts.length ? posts[posts.length - 1].created_at : cur, hasMore: hasMore };
  }
  async function loadFeedPage(append) {
    if (append && feedLoadingMore) return;
    var seq = ++feedSeq;
    if (!append) { feedCursor = null; feedHasMore = false; feedFallback = false; }
    else { feedLoadingMore = true; paintFeedMore(); }
    if (!append) {
      $("feedLoading").classList.remove("hidden");
      $("feedEmpty").classList.add("hidden");
    }
    try {
      var ids = feedFallback ? null : [state.me.id].concat(Array.from(state.following));
      var res = await fetchFeedPage(ids, feedCursor, FEED_PAGE_SIZE);
      if (!append && !res.posts.length) {
        // নতুন ব্যবহারকারীর ফিড খালি থাকলে সবার সাম্প্রতিক পোস্ট দেখাই
        feedFallback = true;
        res = await fetchFeedPage(null, null, FEED_PAGE_SIZE);
      }
      if (seq !== feedSeq) return; // পুরনো লোড — কার্সর/ক্যাশ ছোঁব না
      feedCursor = res.cursor;
      feedHasMore = res.hasMore;
      var appended = [];
      if (append) {
        var have = {};
        feedCache.forEach(function (p) { have[p.id] = true; });
        res.posts.forEach(function (p) { if (!have[p.id]) { have[p.id] = true; feedCache.push(p); appended.push(p); } });
      } else {
        feedCache = res.posts;
      }
      renderFeedPosts(append ? appended : null);
    } catch (e) {
      if (seq === feedSeq) {
        toast("Couldn't load feed: " + errMsg(e), "error");
        if (!append && !feedCache.length) $("feedEmpty").classList.remove("hidden");
      }
    } finally {
      if (seq === feedSeq) {
        if (!append) $("feedLoading").classList.add("hidden");
        feedLoadingMore = false;
        paintFeedMore();
      }
    }
  }
  async function loadFeed() {
    publishDueScheduled(); // সময় পার হওয়া নির্ধারিত পোস্ট প্রকাশ করি (v30)
    loadStories();
    loadFeedPage(false);
  }

  // ---------------- স্টোরি ----------------
  var storyGroups = []; // [{ user, stories: [..], viewedAll }]
  var storyViewState = null; // { gi, si, timer }

  // এই স্টোরিটি আমি দেখতে পারি কি না — audience + ব্লক + ব্যক্তিগত অ্যাকাউন্ট (v8.4/v27)
  function canViewStory(s) {
    if (!s) return false;
    if (s.user_id === state.me.id) return true;
    if (isBlockedEither(s.user_id)) return false;
    // ব্যক্তিগত অ্যাকাউন্টের স্টোরি শুধু ফলোয়ার/অ্যাডমিন দেখে (audience যাই হোক)
    if (s.profiles && s.profiles.is_private && !isFollowing(s.user_id) && !state.friends.has(s.user_id) && !isAdmin()) return false;
    var a = s.audience || "friends";
    if (a === "public") return true;
    if (a === "friends") return state.friends.has(s.user_id);
    return false; // only_me
  }

  var storiesSeq = 0;
  async function loadStories() {
    var row = $("storiesRow");
    if (!row || !state.me) return;
    var seq = ++storiesSeq;
    try {
      var since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      // নতুন আগে এনে সীমা বাঁধি (আগে ascending + সার্ভার-ক্যাপে নতুনগুলোই
      // বাদ পড়ত); গ্রুপের ভেতরের ক্রমের জন্য পরে উল্টে নিই
      var r = await sb.from("stories")
        .select("id, user_id, image_url, audience, created_at, profiles!stories_user_id_fkey ( id, name, username, avatar_url, verified, is_private )")
        .gt("created_at", since)
        .order("created_at", { ascending: false })
        .limit(500);
      if (r.error) throw r.error;
      if (seq !== storiesSeq) return;
      var rows = (r.data || []).slice().reverse()
        .filter(function (s) { return s.profiles && s.profiles.id && canViewStory(s); });
      var ids = rows.map(function (s) { return s.id; });
      var viewed = {};
      for (var vi = 0; vi < ids.length; vi += 200) {
        var vr = await sb.from("story_views").select("story_id").eq("viewer_id", state.me.id)
          .in("story_id", ids.slice(vi, vi + 200));
        if (vr.error) throw vr.error;
        (vr.data || []).forEach(function (v) { viewed[v.story_id] = true; });
      }
      if (seq !== storiesSeq) return;
      rows.forEach(function (s) { s._seen = !!viewed[s.id]; });
      var byUser = {};
      rows.forEach(function (s) {
        var g = byUser[s.user_id];
        if (!g) {
          g = byUser[s.user_id] = { user: s.profiles || { name: "User" }, stories: [], viewedAll: true, latest: 0 };
        }
        g.stories.push(s);
        if (s.user_id !== state.me.id && !viewed[s.id]) g.viewedAll = false;
        var t = new Date(s.created_at).getTime();
        if (t > g.latest) g.latest = t;
      });
      var groups = Object.keys(byUser).map(function (k) { return byUser[k]; });
      groups.sort(function (a, b) {
        var am = a.user.id === state.me.id, bm = b.user.id === state.me.id;
        if (am !== bm) return am ? -1 : 1;
        if (a.viewedAll !== b.viewedAll) return a.viewedAll ? 1 : -1;
        return b.latest - a.latest;
      });
      // ভিউয়ার খোলা থাকলে গ্রুপ বদলাই না — gi/si অন্য স্টোরিতে চলে যেত;
      // বন্ধ করার সময় loadStories আবার ডাকা হয়
      if (storyViewState || hlViewState) return;
      storyGroups = groups;
      renderStoriesRow();
    } catch (e) {
      if (seq !== storiesSeq || !state.me) return;
      // স্টোরি লোড না হলেও ফিড চলবে
      row.innerHTML = "";
      renderStoriesRow();
    }
  }

  function renderStoriesRow() {
    var row = $("storiesRow");
    if (!row || !state.me) return;
    row.innerHTML = "";
    var myGroup = null;
    storyGroups.forEach(function (g) { if (g.user.id === state.me.id) myGroup = g; });
    // নিজের কার্ড — সবসময় প্রথমে (FB ধাঁচে: উপরে ছবি, নিচে সাদা অংশে + বাটন ও লেবেল)
    var mine = el("button", "story-card story-card-create");
    mine.type = "button";
    var myCover = myGroup
      ? myGroup.stories[myGroup.stories.length - 1].image_url
      : (state.me && state.me.avatar_url) || null;
    var photoHtml = myCover
      ? '<img class="story-create-img" src="' + esc(myCover) + '" alt="">'
      : '<span class="story-create-fallback">' + esc(state.me && state.me.name ? state.me.name.trim().charAt(0).toUpperCase() : "?") + "</span>";
    mine.innerHTML =
      '<span class="story-create-photo">' + photoHtml + "</span>" +
      '<span class="story-create-bottom">' +
        '<span class="story-add-badge">' + icon("plus", 18) + "</span>" +
        '<span class="story-create-label">' + (myGroup ? "Your story" : "Create story") + "</span>" +
      "</span>";
    if (myGroup) {
      mine.addEventListener("click", function (ev) {
        if (ev.target.closest(".story-add-badge")) { $("storyFile").click(); return; }
        var gi = storyGroups.indexOf(myGroup);
        if (gi !== -1) openStoryViewer(gi);
      });
    } else {
      mine.addEventListener("click", function () { $("storyFile").click(); });
    }
    row.appendChild(mine);
    // অন্যদের কার্ড — কভার = সর্বশেষ স্টোরির ছবি, উপরে-বামে রিংসহ অবতার, নিচে নাম
    storyGroups.forEach(function (g, gi) {
      if (g.user.id === state.me.id) return;
      var latest = g.stories[g.stories.length - 1];
      var tile = el("button", "story-card" + (g.viewedAll ? " viewed" : ""));
      tile.type = "button";
      tile.innerHTML =
        '<img class="story-card-cover" src="' + esc(latest.image_url) + '" alt="">' +
        '<span class="story-card-scrim"></span>' +
        '<span class="story-card-avatar">' + avatarHTML(g.user) + "</span>" +
        '<span class="story-card-name">' + esc(g.user.name || "User") + "</span>";
      tile.addEventListener("click", function () { openStoryViewer(gi); });
      row.appendChild(tile);
    });
  }

  // স্টোরি কম্পোজার (v8.4) — ছবি বাছলেই সাথে সাথে আপলোড নয়; প্রিভিউ +
  // audience বেছে Post করলে আপলোড হয়। শেষ পছন্দ localStorage-এ থাকে।
  var storyPendingFile = null;
  var storySubmitting = false;
  var storyPreviewUrl = null;
  function paintStoryComposer() {
    var ti = $("storyComposerTitle"); if (ti) ti.textContent = t("story_composer_title");
    var lab = $("storyAudienceLabel"); if (lab) lab.textContent = t("story_audience");
    var sel = $("storyComposerAudience");
    if (sel) {
      if (sel.options[0]) sel.options[0].textContent = t("story_aud_friends");
      if (sel.options[1]) sel.options[1].textContent = t("story_aud_public");
      if (sel.options[2]) sel.options[2].textContent = t("story_aud_only_me");
    }
    var post = $("storyComposerPost"); if (post) post.textContent = t("story_post");
    var cancel = $("storyComposerCancel"); if (cancel) cancel.textContent = t("cancel_btn");
  }
  function openStoryComposer(file) {
    storyPendingFile = file;
    resetStoryPollFields();
    var img = $("storyComposerImg");
    if (storyPreviewUrl) { try { URL.revokeObjectURL(storyPreviewUrl); } catch (e) {} storyPreviewUrl = null; }
    if (img) {
      try { storyPreviewUrl = URL.createObjectURL(file); img.src = storyPreviewUrl; }
      catch (e) { img.removeAttribute("src"); }
    }
    var lastAud = "friends";
    try { lastAud = localStorage.getItem("ds_story_audience") || "friends"; } catch (e) {}
    if (["public", "friends", "only_me"].indexOf(lastAud) === -1) lastAud = "friends";
    paintStoryComposer();
    var sel = $("storyComposerAudience");
    if (sel) sel.value = lastAud;
    $("storyComposerModal").classList.remove("hidden");
  }
  function closeStoryComposer() {
    if (storySubmitting) return; // আপলোড চলাকালে বন্ধ নয় — পোস্ট হয়ে যেত
    storyPendingFile = null;
    if (storyPreviewUrl) { try { URL.revokeObjectURL(storyPreviewUrl); } catch (e) {} storyPreviewUrl = null; }
    resetStoryPollFields();
    var m = $("storyComposerModal");
    if (m) m.classList.add("hidden");
    var img = $("storyComposerImg");
    if (img) img.removeAttribute("src");
  }
  // ---- স্টোরি পোল (batch-3 item 20, v8.27) ----
  // পোলের অপশন সারিগুলো আঁকি; vals না দিলে ২টি খালি সারি।
  function storyPollOptionValues() {
    var vals = [];
    var wrap = $("storyPollOptions");
    if (!wrap) return vals;
    wrap.querySelectorAll(".story-poll-opt-input").forEach(function (inp) {
      vals.push(inp.value || "");
    });
    return vals;
  }
  function paintStoryPollOptions(vals) {
    var wrap = $("storyPollOptions");
    if (!wrap) return;
    if (!vals) vals = ["", ""];
    while (vals.length < 2) vals.push("");
    vals = vals.slice(0, 4);
    wrap.innerHTML = "";
    vals.forEach(function (v, i) {
      var row = el("div", "story-poll-opt-row");
      var inp = el("input", "story-poll-opt-input");
      inp.type = "text";
      inp.maxLength = 30;
      inp.placeholder = t("poll_option_ph").replace("{n}", String(i + 1));
      inp.setAttribute("aria-label", t("poll_option_ph").replace("{n}", String(i + 1)));
      inp.value = v;
      inp.addEventListener("keydown", function (ev) {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        var inputs = document.querySelectorAll("#storyPollOptions .story-poll-opt-input");
        var nx = inputs[i + 1];
        if (nx) nx.focus();
        else if (vals.length < 4) $("storyPollAddOption").click();
      });
      row.appendChild(inp);
      if (vals.length > 2) {
        var rm = el("button", "story-poll-opt-remove", "×");
        rm.type = "button";
        rm.title = t("remove_option");
        rm.setAttribute("aria-label", t("remove_option"));
        rm.addEventListener("click", function () {
          var cur = storyPollOptionValues();
          cur.splice(i, 1);
          paintStoryPollOptions(cur);
        });
        row.appendChild(rm);
      }
      wrap.appendChild(row);
    });
    var addBtn = $("storyPollAddOption");
    if (addBtn) addBtn.disabled = vals.length >= 4;
  }
  function resetStoryPollFields() {
    var tog = $("storyPollToggle");
    if (tog) tog.checked = false;
    var fields = $("storyPollFields");
    if (fields) fields.classList.add("hidden");
    var q = $("storyPollQuestion");
    if (q) q.value = "";
    paintStoryPollOptions(null);
  }
  // টগল অন থাকলে পোল যাচাই করে ফেরত দিই; বন্ধ থাকলে null; ভুল থাকলে
  // Error ছুড়ি (submit-এর catch টোস্ট দেখায়)।
  function collectStoryPoll() {
    var tog = $("storyPollToggle");
    if (!tog || !tog.checked) return null;
    var q = (($("storyPollQuestion") && $("storyPollQuestion").value) || "").trim();
    if (!q) throw new Error(t("poll_question_required"));
    if (q.length > 140) q = q.slice(0, 140);
    var raw = storyPollOptionValues().map(function (v) { return (v || "").trim().slice(0, 30); });
    var opts = raw.filter(Boolean);
    if (opts.length < 2 || opts.length !== raw.length) throw new Error(t("poll_need_options"));
    var seenOpt = {};
    for (var oi = 0; oi < opts.length; oi++) {
      var k = opts[oi].toLowerCase();
      if (seenOpt[k]) throw new Error(t("poll_need_options"));
      seenOpt[k] = true;
    }
    return { question: q, options: opts.slice(0, 4) };
  }
  $("storyPollToggle").addEventListener("change", function () {
    var fields = $("storyPollFields");
    if (!fields) return;
    fields.classList.toggle("hidden", !this.checked);
    if (this.checked) paintStoryPollOptions(storyPollOptionValues());
  });
  $("storyPollAddOption").addEventListener("click", function () {
    var vals = storyPollOptionValues();
    if (vals.length >= 4) return;
    vals.push("");
    paintStoryPollOptions(vals);
    var inputs = document.querySelectorAll("#storyPollOptions .story-poll-opt-input");
    var last = inputs[inputs.length - 1];
    if (last) last.focus();
  });
  $("storyFile").addEventListener("change", function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f) return;
    // শুধু ব্রাউজারে চলা ছবি — SVG/HEIC ভাঙা প্রিভিউ/স্ক্রিপ্ট-ঝুঁকি
    if (["image/jpeg", "image/png", "image/webp", "image/gif"].indexOf(f.type) === -1) {
      toast(t("only_images_allowed"), "error");
      return;
    }
    if (f.size > 5 * 1024 * 1024) { toast("Image is larger than 5 MB", "error"); return; }
    openStoryComposer(f);
  });
  $("storyComposerClose").addEventListener("click", closeStoryComposer);
  $("storyComposerCancel").addEventListener("click", closeStoryComposer);
  $("storyComposerForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (storySubmitting) return;
    var f = storyPendingFile;
    if (!f) { closeStoryComposer(); return; }
    var btn = $("storyComposerPost");
    storySubmitting = true;
    btn.disabled = true;
    var uploadedUrl = null;
    try {
      var aud = ($("storyComposerAudience") && $("storyComposerAudience").value) || "friends";
      if (["public", "friends", "only_me"].indexOf(aud) === -1) aud = "friends";
      var storyPoll = collectStoryPoll(); // ভুল থাকলে আপলোডের আগেই থামে
      var url = await uploadImageTo(f, "stories");
      uploadedUrl = url;
      var ins = await sb.from("stories").insert({ user_id: state.me.id, image_url: url, audience: aud }).select("id").single();
      if (ins.error) throw ins.error;
      var storyId = ins.data && ins.data.id;
      if (storyPoll) {
        if (!storyId) throw new Error("Story id missing");
        var pins = await sb.from("story_polls").insert({ story_id: storyId, question: storyPoll.question, options: storyPoll.options });
        if (pins.error) {
          // পোল না বসলে আধা-স্টোরি রাখি না — স্টোরিটাও মুছে দিই
          try { await sb.from("stories").delete().eq("id", storyId); } catch (e2) { /* ঐচ্ছিক */ }
          throw pins.error;
        }
      }
      try { localStorage.setItem("ds_story_audience", aud); } catch (e) {}
      toast("Story added", "success");
      storySubmitting = false;
      closeStoryComposer();
      loadStories();
    } catch (e) {
      // ব্যর্থ হলে আপলোড হওয়া ফাইল অনাথ রাখি না
      if (uploadedUrl) deleteMediaByUrl(uploadedUrl);
      toast(errMsg(e), "error");
    }
    storySubmitting = false;
    btn.disabled = false;
  });

  var storyRenderSeq = 0;
  var hlRenderSeq = 0;
  function openStoryViewer(gi) {
    if (!storyGroups[gi]) return;
    var g = storyGroups[gi];
    var start = 0;
    if (g.user.id !== state.me.id) {
      var fu = g.stories.findIndex(function (st) { return !st._seen; });
      if (fu > 0) start = fu;
    }
    storyViewState = { gi: gi, si: start, timer: null };
    $("storyViewer").classList.remove("hidden");
    showStory();
  }
  function closeStoryViewer() {
    if (storyViewState && storyViewState.timer) clearTimeout(storyViewState.timer);
    storyViewState = null;
    if (hlViewState && hlViewState.timer) clearTimeout(hlViewState.timer);
    hlViewState = null;
    var v = $("storyViewer");
    if (v) v.classList.add("hidden");
  }
  function storyAdvance() {
    if (hlViewState) { hlAdvance(); return; }
    if (!storyViewState) return;
    var g = storyGroups[storyViewState.gi];
    if (!g) { closeStoryViewer(); return; }
    if (storyViewState.si < g.stories.length - 1) {
      storyViewState.si++;
      showStory();
    } else if (storyViewState.gi < storyGroups.length - 1) {
      storyViewState.gi++;
      storyViewState.si = 0;
      showStory();
    } else {
      closeStoryViewer();
      loadStories();
    }
  }
  function storyBack() {
    if (hlViewState) { hlBack(); return; }
    if (!storyViewState) return;
    if (storyViewState.si > 0) {
      storyViewState.si--;
      showStory();
    } else if (storyViewState.gi > 0) {
      storyViewState.gi--;
      var g = storyGroups[storyViewState.gi];
      storyViewState.si = g ? g.stories.length - 1 : 0;
      showStory();
    } else {
      showStory();
    }
  }
  // এক স্টোরির রিঅ্যাকশন — ধরনভিত্তিক গোনা সংখ্যা + আমারটা (v8.4)
  async function loadStoryReactions(storyId, isOwner) {
    var out = { counts: {}, mine: null, total: 0 };
    try {
      if (isOwner) {
        // মালিকের সারাংশ: ধরনভিত্তিক exact count (সারি এনে গুনলে ১০০০-ক্যাপ)
        for (var i = 0; i < REACTIONS.length; i++) {
          var tp = REACTIONS[i].type;
          var cr = await sb.from("story_reactions").select("user_id", { count: "exact", head: true })
            .eq("story_id", storyId).eq("type", tp);
          if (cr.error) throw cr.error;
          if (cr.count) { out.counts[tp] = cr.count; out.total += cr.count; }
        }
      } else {
        var r = await sb.from("story_reactions").select("type")
          .eq("story_id", storyId).eq("user_id", state.me.id).maybeSingle();
        if (r.error) throw r.error;
        if (r.data) { out.mine = r.data.type; out.counts[r.data.type] = 1; out.total = 1; }
      }
    } catch (e) { /* ঐচ্ছিক */ }
    return out;
  }
  function storyReactionSummaryText(counts) {
    return REACTIONS.filter(function (r) { return counts[r.type]; })
      .map(function (r) { return REACTION_EMOJI[r.type] + " " + bn(counts[r.type]); })
      .join(" · ");
  }
  // ভিউয়ার খোলা থাকতে টাইমার আবার ৫ সেকেন্ড থেকে চালাই (রিপ্লাই লেখার
  // সময় থামানো টাইমার ফেরত আনার কাজে)
  function storyReplyFocused() {
    var a = document.activeElement;
    return !!(a && a.classList && a.classList.contains("story-reply-input"));
  }
  function restartSegmentAnim() {
    var fill = document.querySelector("#storySegments .story-segment.active .fill");
    if (!fill) return;
    fill.style.animation = "none";
    void fill.offsetWidth;
    fill.style.animation = "";
  }
  function restartStoryTimer() {
    if (!storyViewState) return;
    if (storyViewState.timer) clearTimeout(storyViewState.timer);
    storyViewState.timer = null;
    restartSegmentAnim();
    // রিপ্লাই লেখা চললে বা হাইলাইট পিকার খোলা থাকলে এগোই না
    if (storyReplyFocused()) return;
    if (!$("hlPickerModal").classList.contains("hidden")) return;
    storyViewState.timer = setTimeout(storyAdvance, 5000);
  }
  function pauseStoryTimers() {
    if (storyViewState && storyViewState.timer) clearTimeout(storyViewState.timer);
    if (hlViewState && hlViewState.timer) clearTimeout(hlViewState.timer);
    var fill = document.querySelector("#storySegments .story-segment.active .fill");
    if (fill) fill.style.animationPlayState = "paused";
  }
  function storyStillShowing(storyId) {
    if (!storyViewState) return false;
    var curG = storyGroups[storyViewState.gi];
    return !!(curG && curG.stories[storyViewState.si] && curG.stories[storyViewState.si].id === storyId);
  }
  // ---- স্টোরি পোল (batch-3 item 20, v8.27) ----
  // স্রষ্টা পোল যোগ করে, দর্শক একবার ভোট দেয়; ফলাফল শতাংশে দেখে ভোটদাতা
  // + মালিক। ভোট চূড়ান্ত — story_poll_votes-এ update/delete নীতি নেই।
  // ফলাফল শুধু ভোটদাতা/মালিক/অ্যাডমিন পড়তে পারে (migration-v43),
  // তাই ভোট না দেওয়া দর্শক ভোটের বোতামই দেখে, ফলাফল নয়।
  async function loadStoryPoll(storyId) {
    var r = await sb.from("story_polls").select("id, question, options").eq("story_id", storyId).maybeSingle();
    if (r.error) throw r.error;
    return r.data || null;
  }
  // ফলাফল RPC দিয়ে (v51): {counts,total,my_option}; ভোট না দিলে counts=null।
  // এরর ছুড়ি — ব্যর্থ fetch-কে "০ ভোট" বলে চালাই না।
  async function loadStoryPollResults(pollId) {
    var r = await sb.rpc("story_poll_results", { p_poll_id: pollId });
    if (r.error) throw r.error;
    return r.data || null;
  }
  function storyPollStillShowing(storyId, kind) {
    if (kind === "hl") {
      return !!(hlViewState && hlViewState.items[hlViewState.idx] &&
        hlViewState.items[hlViewState.idx].story_id === storyId);
    }
    return storyStillShowing(storyId);
  }
  function restartStoryPollTimer(kind) {
    if (kind === "hl") hlRestartTimer();
    else restartStoryTimer();
  }
  // ভোটের ফলাফল আঁকি (ভোটদাতা + মালিকের জন্য)
  function paintStoryPollResults(box, poll, countsIn, myIdx) {
    box.innerHTML = "";
    var counts = poll.options.map(function (_, i) { return (countsIn && countsIn[i]) || 0; });
    var total = counts.reduce(function (a, b) { return a + b; }, 0);
    // largest-remainder: শতাংশের যোগফল ঠিক ১০০
    var pcts = counts.map(function () { return 0; });
    if (total) {
      var raw = counts.map(function (c) { return 100 * c / total; });
      pcts = raw.map(function (x) { return Math.floor(x); });
      var left = 100 - pcts.reduce(function (a, b) { return a + b; }, 0);
      raw.map(function (x, i) { return { i: i, frac: x - Math.floor(x) }; })
        .sort(function (a, b) { return b.frac - a.frac; })
        .slice(0, left)
        .forEach(function (o) { pcts[o.i]++; });
    }
    box.appendChild(el("div", "story-poll-q", poll.question));
    poll.options.forEach(function (opt, i) {
      var pct = pcts[i];
      var row = el("div", "story-poll-result" + (myIdx === i ? " mine" : ""));
      row.innerHTML =
        '<span class="story-poll-bar"><span class="story-poll-fill" style="width:' + pct + '%"></span></span>' +
        '<span class="story-poll-opt-text">' + esc(opt) + "</span>" +
        '<span class="story-poll-pct">' + bn(pct) + "%</span>" +
        (myIdx === i ? '<span class="story-poll-mine">' + esc(t("poll_your_vote")) + "</span>" : "");
      box.appendChild(row);
    });
    box.appendChild(el("div", "story-poll-total", t("poll_votes").replace("{n}", bn(total))));
  }
  // ভোট দেওয়ার বোতামগুলো আঁকি
  function paintStoryPollVote(box, poll, onVote) {
    box.innerHTML = "";
    box.appendChild(el("div", "story-poll-q", poll.question));
    poll.options.forEach(function (opt, i) {
      var b = el("button", "story-poll-opt", opt);
      b.type = "button";
      b.addEventListener("click", function () { onVote(i, b); });
      box.appendChild(b);
    });
    box.appendChild(el("div", "story-poll-final", t("poll_vote_final")));
  }
  // ফুটের উপরে পোল কার্ড বসাই; kind "story" | "hl" (টাইমার/চেক আলাদা)
  async function renderStoryPoll(foot, storyId, owner, kind) {
    if (!foot || !storyId) return;
    var poll;
    try { poll = await loadStoryPoll(storyId); }
    catch (e) { return; } // পোল লোড ব্যর্থ — ভিউয়ার আটকাই না
    if (!poll || !poll.options || !poll.options.length) return;
    if (!storyPollStillShowing(storyId, kind)) return;
    var isOwner = !!(owner && owner.id === state.me.id);
    var box = el("div", "story-poll");
    foot.insertBefore(box, foot.firstChild);
    var res;
    try { res = await loadStoryPollResults(poll.id); }
    catch (e) {
      // ব্যর্থ fetch-এ ভুল ফলাফল/আবার-ভোট দেখাই না — retry বাটন
      if (!storyPollStillShowing(storyId, kind)) return;
      box.innerHTML = "";
      box.appendChild(el("div", "story-poll-q", poll.question));
      var rb = el("button", "story-poll-opt", t("retry_btn") || "Retry");
      rb.type = "button";
      rb.addEventListener("click", function () {
        box.remove();
        renderStoryPoll(foot, storyId, owner, kind);
      });
      box.appendChild(rb);
      return;
    }
    if (!storyPollStillShowing(storyId, kind)) return;
    if (isOwner || (res && res.my_option !== null && res.my_option !== undefined)) {
      paintStoryPollResults(box, poll, res && res.counts, res ? res.my_option : null);
      return;
    }
    var voteHandler = async function (idx) {
      var btns = box.querySelectorAll(".story-poll-opt");
      btns.forEach(function (x) { x.disabled = true; });
      try {
        var ins = await sb.from("story_poll_votes").insert({ poll_id: poll.id, voter_id: state.me.id, option_index: idx });
        if (ins.error) throw ins.error;
      } catch (e) {
        // ডুপ্লিকেট ভোট (আগেই দিয়েছি) হলে ফলাফল দেখাই; নইলে আবার চেষ্টা
        var r3 = null;
        try { r3 = await loadStoryPollResults(poll.id); } catch (e2) { /* নিচে */ }
        if (!storyPollStillShowing(storyId, kind)) return;
        if (r3 && r3.my_option !== null && r3.my_option !== undefined) {
          paintStoryPollResults(box, poll, r3.counts, r3.my_option);
        } else {
          toast(t("poll_vote_failed"), "error");
          paintStoryPollVote(box, poll, voteHandler);
        }
        restartStoryPollTimer(kind);
        return;
      }
      var r2 = null;
      try { r2 = await loadStoryPollResults(poll.id); } catch (e) { /* লোকাল হিসাব */ }
      if (!storyPollStillShowing(storyId, kind)) return;
      if (r2 && r2.counts) {
        paintStoryPollResults(box, poll, r2.counts,
          (r2.my_option === null || r2.my_option === undefined) ? idx : r2.my_option);
      } else {
        var local = poll.options.map(function (_, i) { return i === idx ? 1 : 0; });
        paintStoryPollResults(box, poll, local, idx);
      }
      restartStoryPollTimer(kind);
    };
    paintStoryPollVote(box, poll, voteHandler);
    // ভোটের UI এলে টাইমার নতুন করে চালাই — প্রশ্ন পড়ার সময় পায়
    restartStoryPollTimer(kind);
  }
  async function showStory() {
    if (!storyViewState) return;
    var gen = ++storyRenderSeq;
    if (storyViewState.timer) clearTimeout(storyViewState.timer);
    storyViewState.timer = null;
    var g = storyGroups[storyViewState.gi];
    if (!g) { closeStoryViewer(); return; }
    var s = g.stories[storyViewState.si];
    if (!s) { storyAdvance(); return; }
    $("storyImg").src = s.image_url;
    $("storyAuthor").innerHTML = avatarHTML(g.user) +
      "<span>" + nameHtml(g.user) + "</span>" +
      '<span class="story-time">' + esc(timeAgo(s.created_at)) + "</span>";
    var seg = $("storySegments");
    seg.innerHTML = "";
    g.stories.forEach(function (st, i) {
      var d = el("span", "story-segment" + (i < storyViewState.si ? " done" : (i === storyViewState.si ? " active" : "")));
      d.appendChild(el("span", "fill"));
      seg.appendChild(d);
    });
    var foot = $("storyFoot");
    foot.innerHTML = "";
    // টাইমার এখনই — নেটওয়ার্ক অপেক্ষায় বার/অগ্রগতি আটকে থাকে না
    restartStoryTimer();
    var mineStory = g.user.id === state.me.id;
    if (mineStory) {
      var seenN = null, myReactState = null;
      try {
        var vr = await sb.from("story_views").select("viewer_id", { count: "exact", head: true }).eq("story_id", s.id);
        if (!vr.error) seenN = vr.count || 0;
      } catch (e) { /* ঐচ্ছিক */ }
      try { myReactState = await loadStoryReactions(s.id, true); } catch (e) { /* ঐচ্ছিক */ }
      // অপেক্ষার মধ্যে অন্য স্টোরিতে চলে গেলে এই (পুরনো) ফল বাতিল
      if (gen !== storyRenderSeq || !storyStillShowing(s.id)) return;
      var mrow = el("div", "story-foot-row");
      if (seenN !== null) mrow.appendChild(el("span", null, t("story_seen_by").replace("{n}", bn(seenN))));
      if (myReactState && myReactState.total > 0) {
        mrow.appendChild(el("span", "story-react-summary", storyReactionSummaryText(myReactState.counts)));
      }
      // হাইলাইটে যোগ (batch-3 item 10, v8.17) — নিজের স্টোরি থেকে
      var hlAdd = el("button", "btn btn-light", t("add_to_highlight"));
      hlAdd.addEventListener("click", function (ev) {
        ev.stopPropagation();
        openHlPicker(s);
      });
      mrow.appendChild(hlAdd);
      var del = el("button", "btn btn-light", t("delete_story"));
      del.addEventListener("click", async function (ev) {
        ev.stopPropagation();
        del.disabled = true;
        var d = await sb.from("stories").delete().eq("id", s.id).eq("user_id", state.me.id).select("id");
        if (d.error || !d.data || !d.data.length) {
          toast(d.error ? errMsg(d.error) : "Story could not be deleted", "error");
          del.disabled = false; return;
        }
        // হাইলাইটে না থাকলে ছবির ফাইলও মোছা — মুছে ফেলা স্টোরি URL-এ বাঁচে না
        try {
          var hi = await sb.from("highlight_items").select("id").eq("story_id", s.id).limit(1);
          if (!hi.error && !(hi.data || []).length) deleteMediaByUrl(s.image_url);
        } catch (e2) { /* ঐচ্ছিক */ }
        g.stories.splice(storyViewState.si, 1);
        if (!g.stories.length) {
          storyGroups.splice(storyViewState.gi, 1);
          closeStoryViewer();
        } else {
          if (storyViewState.si >= g.stories.length) storyViewState.si = g.stories.length - 1;
          showStory();
        }
        loadStories();
      });
      mrow.appendChild(del);
      foot.appendChild(mrow);
    } else {
      // দেখা হয়েছে বলে চিহ্নিত করি
      try {
        var vu = await sb.from("story_views").upsert(
          { story_id: s.id, viewer_id: state.me.id },
          { onConflict: "story_id,viewer_id", ignoreDuplicates: true }
        );
        if (!vu.error) {
          s._seen = true;
          if (g.stories.every(function (st) { return st._seen; })) g.viewedAll = true;
        }
      } catch (e) { /* ঐচ্ছিক */ }
      if (gen !== storyRenderSeq || !storyStillShowing(s.id)) return;
      var reactState;
      try { reactState = await loadStoryReactions(s.id, false); }
      catch (e) { reactState = { counts: {}, mine: null, total: 0 }; }
      if (gen !== storyRenderSeq || !storyStillShowing(s.id)) return;
      // রিঅ্যাকশন সারি — ৬ ইমোজি, সংখ্যাসহ; আমারটা হাইলাইট; ট্যাপে টগল
      var reactRow = el("div", "story-react-row");
      foot.appendChild(reactRow);
      var paintReactRow = function () {
        reactRow.innerHTML = "";
        REACTIONS.forEach(function (r) {
          var b = el("button", "story-react-btn" + (reactState.mine === r.type ? " mine" : ""));
          b.type = "button";
          b.title = r.label;
          b.setAttribute("aria-label", r.label);
          // দর্শককে সংখ্যা দেখাই না — RLS-এ সে শুধু নিজেরটাই দেখে, সংখ্যাটা ভুল হতো (B3)
          b.innerHTML = REACTION_EMOJI[r.type];
          b.addEventListener("click", async function () {
            if (reactRow._busy) return;
            reactRow._busy = true;
            reactRow.querySelectorAll("button").forEach(function (x) { x.disabled = true; });
            restartStoryTimer();
            try {
              if (reactState.mine === r.type) {
                var d = await sb.from("story_reactions").delete().eq("story_id", s.id).eq("user_id", state.me.id).select("story_id");
                if (d.error) throw d.error;
                if (!d.data || !d.data.length) throw new Error("Reaction could not be removed");
                reactState.counts[r.type] = Math.max(0, (reactState.counts[r.type] || 0) - 1);
                reactState.mine = null;
              } else {
                var u = await sb.from("story_reactions").upsert(
                  { story_id: s.id, user_id: state.me.id, type: r.type },
                  { onConflict: "story_id,user_id" }
                );
                if (u.error) throw u.error;
                var hadMine = reactState.mine;
                if (hadMine) reactState.counts[hadMine] = Math.max(0, (reactState.counts[hadMine] || 0) - 1);
                reactState.counts[r.type] = (reactState.counts[r.type] || 0) + 1;
                reactState.mine = r.type;
                if (!hadMine) {
                  try { await notify(g.user.id, "story_reaction", null, r.type); } catch (e2) { /* ঐচ্ছিক */ }
                }
              }
              paintReactRow();
            } catch (e) {
              toast(errMsg(e), "error");
              paintReactRow();
            }
            reactRow._busy = false;
          });
          reactRow.appendChild(b);
        });
      };
      paintReactRow();
      // রিপ্লাই — চ্যাটে যায়: লেখা + স্টোরির ছবিসহ ১-১ মেসেজ
      var replyRow = el("div", "story-reply-row");
      var replyInput = el("input", "story-reply-input");
      replyInput.type = "text";
      replyInput.placeholder = t("story_reply_ph");
      replyInput.maxLength = 500;
      replyInput.setAttribute("aria-label", t("story_reply_ph"));
      var replySend = el("button", "btn btn-light", t("send"));
      replySend.type = "button";
      replyRow.appendChild(replyInput);
      replyRow.appendChild(replySend);
      foot.appendChild(replyRow);
      var replyBusy = false;
      var sendReply = async function () {
        var text = replyInput.value.trim();
        if (!text || replyBusy) return;
        if (isBlockedEither(g.user.id)) { toast("You can't message this person", "error"); return; }
        replyBusy = true;
        replySend.disabled = true;
        replyInput.disabled = true;
        try {
          var ins = await sb.from("messages").insert({
            sender_id: state.me.id, receiver_id: g.user.id,
            content: text, image_url: s.image_url || null,
          });
          if (ins.error) throw ins.error;
          replyInput.value = "";
          toast(t("story_reply_sent"), "success");
          // ইনপুটে ফোকাস থাকলে টাইমার নয় — blur-এ চালু হবে
        } catch (e) {
          toast(errMsg(e), "error");
        }
        replyBusy = false;
        replySend.disabled = false;
        replyInput.disabled = false;
        replyInput.focus();
      };
      replySend.addEventListener("click", sendReply);
      replyInput.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") { ev.preventDefault(); sendReply(); }
      });
      replyInput.addEventListener("focus", function () {
        if (storyViewState && storyViewState.timer) clearTimeout(storyViewState.timer);
      });
      replyInput.addEventListener("blur", function () {
        if (storyStillShowing(s.id)) restartStoryTimer();
      });
    }
    // পোল থাকলে ফুটের উপরে দেখাই (batch-3 item 20, v8.27)
    try { await renderStoryPoll(foot, s.id, g.user, "story"); } catch (e) { /* ঐচ্ছিক */ }
    if (gen !== storyRenderSeq || !storyStillShowing(s.id)) return;
    // পোল না থাকলে শুরুর টাইমারই চলছে; থাকলে renderStoryPoll নতুন করে
    // চালিয়েছে। রিপ্লাই ফোকাসে থাকলে restartStoryTimer নিজেই থামে।
    if (storyViewState && !storyViewState.timer && !storyReplyFocused()) restartStoryTimer();
  }
  $("storyCloseBtn").addEventListener("click", function () { closeStoryViewer(); loadStories(); });
  var storyHoldSuppress = false;
  [[$("storyNext"), storyAdvance, "Next story"], [$("storyPrev"), storyBack, "Previous story"]].forEach(function (cfg) {
    var btn = cfg[0];
    btn.setAttribute("aria-label", cfg[2]);
    var holdTimer = null;
    btn.addEventListener("pointerdown", function () {
      holdTimer = setTimeout(function () { storyHoldSuppress = true; pauseStoryTimers(); }, 250);
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (evName) {
      btn.addEventListener(evName, function () {
        if (holdTimer) clearTimeout(holdTimer);
        if (storyHoldSuppress) {
          if (hlViewState) hlRestartTimer(); else restartStoryTimer();
          setTimeout(function () { storyHoldSuppress = false; }, 50);
        }
      });
    });
    btn.addEventListener("click", function () {
      if (storyHoldSuppress) return;
      cfg[1]();
      btn.blur();
    });
  });

  // ---------------- স্টোরি হাইলাইট (batch-3 item 10, v8.17) ----------------
  // হাইলাইট = নিজের স্টোরির নাম দেওয়া সংগ্রহ; প্রোফাইলে বাবল আকারে দেখায়,
  // ট্যাপে স্টোরি ভিউয়ারেই একটার পর একটা চলে। আইটেমে স্টোরির ছবি +
  // audience + সময়ের স্ন্যাপশট থাকে — স্টোরি মেয়াদোত্তীর্ণ (২৪ ঘণ্টা) হলে
  // বা মুছে ফেললেও হাইলাইট চলে (migration-v34-এর cleanup-ও হাইলাইটের
  // স্টোরি বাদ দেয়)। দৃশ্যমানতা মালিকের প্রাইভেসি মেনে চলে: ব্যক্তিগত
  // অ্যাকাউন্টের হাইলাইট শুধু ফলোয়ার/অ্যাডমিন দেখে; আইটেমের নিজের
  // audience-ও মানা হয় (only_me আইটেম শুধু মালিক দেখে)।
  var hlViewState = null; // { owner, title, items, idx, timer, highlightId }
  var HL_MAX_ITEMS = 100;

  // এই প্রোফাইলের হাইলাইট আমি দেখতে পারি কি না — ব্যক্তিগত অ্যাকাউন্ট +
  // ব্লক (v27-এর লক করা প্রোফাইলের নিয়মেরই আয়না)
  function canViewHighlightsOf(owner) {
    if (!owner) return false;
    if (owner.id === state.me.id) return true;
    if (owner.is_banned && !isAdmin()) return false;
    if (isBlockedEither(owner.id)) return false;
    if (owner.is_private && !isFollowing(owner.id) && !state.friends.has(owner.id) && !isAdmin()) return false;
    return true;
  }
  // হাইলাইটের এক আইটেম আমি দেখতে পারি কি না — আইটেমের স্ন্যাপশট audience
  function canViewHighlightItem(item, owner) {
    if (!item || !owner) return false;
    if (owner.id === state.me.id) return true;
    var a = item.audience || "friends";
    if (a === "public") return true;
    if (a === "friends") return state.friends.has(owner.id);
    return false; // only_me
  }
  // এক ব্যবহারকারীর হাইলাইট + সব আইটেম (সৃষ্টির ক্রমে) একসাথে আনি
  async function fetchHighlights(userId) {
    // B10/v57: cover_url column গোপন (only_me কভার ফাঁস হতো) — কভার
    // দৃশ্যমান আইটেম থেকেই আঁকা হয়; তালিকা পাতায় পাতায় আনি (1000-cap নয়)
    var list = await fetchAllRows(function () {
      return sb.from("highlights")
        .select("id, user_id, title, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: true });
    });
    var itemsByHl = {};
    for (var i = 0; i < list.length; i += 100) {
      var chunk = list.slice(i, i + 100);
      var items = await fetchAllRows(function () {
        return sb.from("highlight_items")
          .select("id, highlight_id, story_id, image_url, audience, story_created_at, created_at")
          .in("highlight_id", chunk.map(function (h) { return h.id; }))
          .order("created_at", { ascending: true });
      });
      items.forEach(function (it) {
        (itemsByHl[it.highlight_id] = itemsByHl[it.highlight_id] || []).push(it);
      });
    }
    return list.map(function (h) {
      return { id: h.id, user_id: h.user_id, title: h.title, cover_url: null,
        created_at: h.created_at, items: itemsByHl[h.id] || [] };
    });
  }
  // প্রোফাইলের হাইলাইট লোড করে বাবল সারি আঁকি (লক করা প্রোফাইলে নয়)
  async function loadHighlights(userId, owner) {
    var row = $("profHighlights");
    if (!row || !state.me) return;
    row.innerHTML = "";
    row.classList.add("hidden");
    state.profileHighlights = [];
    state.profileHighlightsOwner = owner || null;
    if (!owner || owner.id !== userId || !canViewHighlightsOf(owner)) return;
    var seq = profileSeq;
    try {
      var list = await fetchHighlights(userId);
      if (seq !== profileSeq) return; // এর মধ্যে অন্য প্রোফাইলে চলে গেছে
      state.profileHighlights = list;
      renderHighlightsRow(owner);
    } catch (e) {
      if (seq !== profileSeq) return;
      // হাইলাইট লোড না হলেও প্রোফাইল চলবে; মালিকের New পিলটা থাকে
      state.profileHighlights = [];
      renderHighlightsRow(owner);
    }
  }
  function renderHighlightsRow(owner) {
    var row = $("profHighlights");
    if (!row) return;
    row.innerHTML = "";
    var mine = owner && owner.id === state.me.id;
    var list = (state.profileHighlights || []).filter(function (h) {
      if (mine) return true; // খালি হাইলাইটও মালিক দেখে/মুছতে পারে
      return (h.items || []).some(function (it) { return canViewHighlightItem(it, owner); });
    });
    if (!list.length && !mine) { row.classList.add("hidden"); return; }
    row.classList.remove("hidden");
    list.forEach(function (h) {
      var visItems = (h.items || []).filter(function (it) { return canViewHighlightItem(it, owner); });
      // অন্যের ক্ষেত্রে কভার শুধু দৃশ্যমান আইটেম থেকে — only_me ছবি ফাঁস নয়
      var cover = mine
        ? (h.cover_url || (h.items[0] && h.items[0].image_url))
        : (visItems[0] && visItems[0].image_url);
      var b = el("button", "hl-bubble");
      b.type = "button";
      b.setAttribute("aria-label", h.title);
      b.innerHTML =
        '<span class="hl-cover">' +
          (cover
            ? '<img src="' + esc(cover) + '" alt="">'
            : '<span class="hl-cover-fallback">' + esc((h.title || "?").trim().charAt(0).toUpperCase()) + "</span>") +
        "</span>" +
        '<span class="hl-name">' + esc(h.title) + "</span>";
      b.addEventListener("click", function () {
        if (mine && !(h.items || []).length) {
          if (confirm(t("confirm_delete_highlight"))) deleteHighlight(h.id);
          return;
        }
        openHighlightViewer(h, owner);
      });
      row.appendChild(b);
    });
    if (mine) {
      // urgent 6b: ড্যাশড "New" বৃত্ত সরানো হলো (শাহিদ ভাইয়ের আপত্তি) —
      // হাইলাইট তৈরির এন্ট্রি এখন ছোট পিল বাটন, স্ট্যাটাস বাবলই নোটের জায়গা
      var add = el("button", "hl-add-pill");
      add.type = "button";
      add.innerHTML = icon("plus", 15) + "<span>" + esc(t("new_highlight_title")) + "</span>";
      add.addEventListener("click", openHlCreate);
      row.appendChild(add);
    }
  }
  // হাইলাইট ভিউয়ার — স্টোরি ভিউয়ারের একই মোডাল (#storyViewer) ব্যবহার
  // করি, তবে নিজের hlViewState দিয়ে; নেভিগেশন storyAdvance/storyBack-এ
  // ঢোকানো আছে, বন্ধ করা closeStoryViewer-এ।
  function openHighlightViewer(h, owner) {
    var items = (h.items || []).filter(function (it) { return canViewHighlightItem(it, owner); });
    if (!items.length) { toast(t("highlight_empty"), "error"); return; }
    hlViewState = { owner: owner, title: h.title, items: items, idx: 0, timer: null, highlightId: h.id };
    $("storyViewer").classList.remove("hidden");
    showHighlightItem();
  }
  function hlRestartTimer() {
    if (!hlViewState) return;
    if (hlViewState.timer) clearTimeout(hlViewState.timer);
    restartSegmentAnim();
    hlViewState.timer = setTimeout(hlAdvance, 5000);
  }
  function hlAdvance() {
    if (!hlViewState) return;
    if (hlViewState.idx < hlViewState.items.length - 1) {
      hlViewState.idx++;
      showHighlightItem();
    } else {
      closeStoryViewer();
      loadStories();
    }
  }
  function hlBack() {
    if (!hlViewState) return;
    if (hlViewState.idx > 0) { hlViewState.idx--; showHighlightItem(); }
    else showHighlightItem();
  }
  async function showHighlightItem() {
    if (!hlViewState) return;
    var gen = ++hlRenderSeq;
    if (hlViewState.timer) clearTimeout(hlViewState.timer);
    hlViewState.timer = null;
    var it = hlViewState.items[hlViewState.idx];
    if (!it) { closeStoryViewer(); return; }
    var owner = hlViewState.owner;
    $("storyImg").src = it.image_url;
    $("storyAuthor").innerHTML = avatarHTML(owner) +
      "<span>" + nameHtml(owner) + "</span>" +
      '<span class="story-time">' + esc(hlViewState.title) + " · " + esc(timeAgo(it.story_created_at)) + "</span>";
    var seg = $("storySegments");
    seg.innerHTML = "";
    hlViewState.items.forEach(function (st, i) {
      var d = el("span", "story-segment" + (i < hlViewState.idx ? " done" : (i === hlViewState.idx ? " active" : "")));
      d.appendChild(el("span", "fill"));
      seg.appendChild(d);
    });
    var foot = $("storyFoot");
    foot.innerHTML = "";
    hlRestartTimer();
    if (owner.id === state.me.id) {
      var mrow = el("div", "story-foot-row");
      var rm = el("button", "btn btn-light", t("remove_from_highlight"));
      rm.addEventListener("click", async function (ev) {
        ev.stopPropagation();
        rm.disabled = true;
        await removeHighlightItem(it.id, hlViewState.highlightId);
      });
      mrow.appendChild(rm);
      var delHl = el("button", "btn btn-light", t("delete_highlight"));
      delHl.addEventListener("click", async function (ev) {
        ev.stopPropagation();
        if (!confirm(t("confirm_delete_highlight"))) return;
        delHl.disabled = true;
        await deleteHighlight(hlViewState.highlightId);
      });
      mrow.appendChild(delHl);
      foot.appendChild(mrow);
    } else {
      foot.appendChild(el("span", "hl-view-title", hlViewState.title));
    }
    // পোল থাকলে ফুটের উপরে দেখাই (batch-3 item 20, v8.27)
    try { await renderStoryPoll(foot, it.story_id, owner, "hl"); } catch (e) { /* ঐচ্ছিক */ }
    if (gen !== hlRenderSeq || !hlViewState) return;
    var cur = hlViewState.items[hlViewState.idx];
    if (!cur || cur.id !== it.id) return;
    if (!hlViewState.timer) hlRestartTimer();
  }
  // হাইলাইট থেকে এক আইটেম সরাই; শেষ আইটেম গেলে হাইলাইটটাই মুছে যায়
  async function removeHighlightItem(itemId, highlightId) {
    try {
      var hPre = (state.profileHighlights || []).find(function (x) { return x.id === highlightId; });
      var removedItem = hPre && (hPre.items || []).find(function (x) { return x.id === itemId; });
      var d = await sb.from("highlight_items").delete().eq("id", itemId).select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) throw new Error("Item could not be removed");
      var h = (state.profileHighlights || []).find(function (x) { return x.id === highlightId; });
      if (h) h.items = (h.items || []).filter(function (x) { return x.id !== itemId; });
      if (hlViewState && hlViewState.highlightId === highlightId) {
        hlViewState.items = hlViewState.items.filter(function (x) { return x.id !== itemId; });
      }
      toast(t("removed_from_highlight"), "success");
      if (h && !h.items.length) {
        var okDel = await deleteHighlight(highlightId, true);
        if (!okDel && hlViewState && hlViewState.highlightId === highlightId) closeStoryViewer();
        return;
      }
      if (h && h.items.length && removedItem && h.cover_url === removedItem.image_url
          && h.items[0].image_url !== h.cover_url) {
        // কভার ছিল মুছে যাওয়া আইটেমের ছবি — প্রথম আইটেমের ছবি বসাই
        h.cover_url = h.items[0].image_url;
      }
      if (hlViewState && hlViewState.highlightId === highlightId) {
        if (!hlViewState.items.length) closeStoryViewer();
        else {
          if (hlViewState.idx >= hlViewState.items.length) hlViewState.idx = hlViewState.items.length - 1;
          showHighlightItem();
        }
      }
      renderHighlightsRow(state.profileHighlightsOwner);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function deleteHighlight(highlightId, silent) {
    try {
      var d = await sb.from("highlights").delete().eq("id", highlightId).select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) throw new Error("Highlight could not be deleted");
      state.profileHighlights = (state.profileHighlights || []).filter(function (x) { return x.id !== highlightId; });
      if (hlViewState && hlViewState.highlightId === highlightId) closeStoryViewer();
      if (!silent) toast(t("highlight_deleted"), "success");
      renderHighlightsRow(state.profileHighlightsOwner);
      return true;
    } catch (e) {
      toast(errMsg(e), "error");
      return false;
    }
  }
  // হাইলাইট বাছাই মোডাল — নিজের স্টোরি থেকে যোগ করার সময়
  var hlPickerStory = null;
  var hlPickerHighlights = [];
  var hlPickerSeq = 0;
  var hlPickerBusy = false;
  function paintHlPickerList(keepTitle) {
    var list = $("hlPickerList");
    list.innerHTML = "";
    (hlPickerHighlights || []).forEach(function (h) {
      var row = el("button", "hl-pick-row");
      row.type = "button";
      var cover = h.cover_url || (h.items[0] && h.items[0].image_url);
      row.innerHTML =
        '<span class="hl-pick-cover">' +
          (cover ? '<img src="' + esc(cover) + '" alt="">' : '<span class="hl-cover-fallback">?</span>') +
        "</span>" +
        '<span class="hl-pick-name">' + esc(h.title) + "</span>" +
        '<span class="hl-pick-count">' + bn((h.items || []).length) + "</span>";
      row.addEventListener("click", async function () {
        if (hlPickerBusy) return;
        hlPickerBusy = true;
        list.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
        await addStoryToHighlight(h.id, hlPickerStory);
        hlPickerBusy = false;
        list.querySelectorAll("button").forEach(function (b) { b.disabled = false; });
      });
      list.appendChild(row);
    });
    var title = $("hlPickerNewTitle");
    if (title && !keepTitle) title.value = "";
  }
  async function openHlPicker(story) {
    hlPickerStory = story;
    var seq = ++hlPickerSeq;
    // পিকার সবসময় আমার হাইলাইট — প্রোফাইলের state ছুঁই না
    hlPickerHighlights = (state.profileId === state.me.id && state.profileHighlights)
      ? state.profileHighlights : [];
    paintHlPickerList();
    $("hlPickerModal").classList.remove("hidden");
    pauseStoryTimers();
    try {
      var fresh = await fetchHighlights(state.me.id);
      if (seq !== hlPickerSeq || $("hlPickerModal").classList.contains("hidden")) return;
      hlPickerHighlights = fresh;
      paintHlPickerList(true); // টাইপ করা নাম মুছি না
    } catch (e) { /* ঐচ্ছিক — পুরনো তালিকাই দেখাই */ }
  }
  function closeHlPicker() {
    hlPickerSeq++;
    hlPickerStory = null;
    $("hlPickerModal").classList.add("hidden");
    if (hlViewState) hlRestartTimer();
    else if (storyViewState) restartStoryTimer();
  }
  async function addStoryToHighlight(highlightId, story) {
    if (!story) return;
    try {
      var h = (hlPickerHighlights || []).find(function (x) { return x.id === highlightId; });
      if (!h) return;
      var ex = await sb.from("highlight_items").select("id, story_id").eq("highlight_id", highlightId);
      if (ex.error) throw ex.error;
      if ((ex.data || []).length >= HL_MAX_ITEMS) { toast(t("highlight_full"), "error"); return; }
      if ((ex.data || []).some(function (it) { return it.story_id === story.id; })) {
        toast(t("already_in_highlight"), "error");
        return;
      }
      var ins = await sb.from("highlight_items").insert({
        highlight_id: highlightId,
        story_id: story.id,
        image_url: story.image_url,
        audience: story.audience || "friends",
        story_created_at: story.created_at,
      });
      if (ins.error) {
        if (String(ins.error.code) === "23505" || /duplicate|unique/i.test(ins.error.message || "")) {
          toast(t("already_in_highlight"), "error");
          return;
        }
        throw ins.error;
      }
      h.items = h.items || [];
      h.items.push({ id: null, highlight_id: highlightId, story_id: story.id,
        image_url: story.image_url, audience: story.audience || "friends",
        story_created_at: story.created_at });
      if (!h.cover_url) h.cover_url = story.image_url;
      toast(t("story_added_to_highlight"), "success");
      closeHlPicker();
      if (state.profileId) loadHighlights(state.profileId, state.profileHighlightsOwner);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function submitHlPickerCreate() {
    var title = ($("hlPickerNewTitle").value || "").trim();
    if (!title) { toast(t("highlight_title_required"), "error"); return; }
    var story = hlPickerStory;
    if (!story) return;
    var btn = $("hlPickerCreateBtn");
    btn.disabled = true;
    try {
      var cr = await sb.from("highlights").insert({
        user_id: state.me.id, title: title, cover_url: story.image_url,
      }).select("id").single();
      if (cr.error) throw cr.error;
      var hid = cr.data && cr.data.id;
      if (!hid) throw new Error("no id");
      var ins = await sb.from("highlight_items").insert({
        highlight_id: hid, story_id: story.id, image_url: story.image_url,
        audience: story.audience || "friends", story_created_at: story.created_at,
      });
      if (ins.error) {
        try { await sb.from("highlights").delete().eq("id", hid); } catch (e2) { /* ঐচ্ছিক */ }
        throw ins.error;
      }
      toast(t("highlight_created"), "success");
      closeHlPicker();
      if (state.profileId) loadHighlights(state.profileId, state.profileHighlightsOwner);
    } catch (e) {
      toast(errMsg(e), "error");
    }
    btn.disabled = false;
  }
  // নতুন হাইলাইট তৈরি — নিজের সব স্টোরি (সক্রিয় + মেয়াদোত্তীর্ণ) থেকে বাছাই
  var hlCreateSeq = 0;
  async function openHlCreate() {
    var seq = ++hlCreateSeq;
    var title = $("hlCreateTitle");
    if (title) title.value = "";
    var list = $("hlCreateStories");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    $("hlCreateEmpty").classList.add("hidden");
    $("hlCreateModal").classList.remove("hidden");
    try {
      // ২৪ ঘণ্টার ফিল্টার ছাড়াই নিজের সব স্টোরি — মেয়াদোত্তীর্ণটাও
      // ডাটাবেজে থাকলে হাইলাইটে নেওয়া যায় (v34-এর স্ন্যাপশট ডিজাইন)
      var r = await sb.from("stories")
        .select("id, image_url, audience, created_at")
        .eq("user_id", state.me.id)
        .order("created_at", { ascending: false })
        .limit(50);
      if (r.error) throw r.error;
      if (seq !== hlCreateSeq) return;
      var rows = r.data || [];
      list.innerHTML = "";
      if (!rows.length) { $("hlCreateEmpty").classList.remove("hidden"); return; }
      rows.forEach(function (s) {
        var lab = el("label", "hl-story-pick");
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.value = s.id;
        cb._story = s;
        lab.appendChild(cb);
        var img = el("img", "hl-story-thumb");
        img.src = s.image_url; img.alt = "";
        lab.appendChild(img);
        lab.appendChild(el("span", "hl-story-meta",
          timeAgo(s.created_at) + (s.audience === "only_me" ? " · " + t("story_aud_only_me") : "")));
        list.appendChild(lab);
      });
    } catch (e) {
      list.innerHTML = "";
      toast(errMsg(e), "error");
    }
  }
  function closeHlCreate() { $("hlCreateModal").classList.add("hidden"); }
  var hlCreateBusy = false;
  async function submitHlCreate(ev) {
    ev.preventDefault();
    if (hlCreateBusy) return;
    var title = ($("hlCreateTitle").value || "").trim();
    if (!title) { toast(t("highlight_title_required"), "error"); return; }
    var checked = Array.prototype.slice.call(
      document.querySelectorAll("#hlCreateStories input[type=checkbox]:checked")
    ).map(function (cb) { return cb._story; }).filter(Boolean);
    if (!checked.length) { toast(t("select_stories"), "error"); return; }
    // পুরনো স্টোরি আগে — ভিউয়ারে কালানুক্রমে চলে
    checked.sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    var btn = $("hlCreateSubmit");
    hlCreateBusy = true;
    btn.disabled = true;
    var hid = null;
    try {
      var cr = await sb.from("highlights").insert({
        user_id: state.me.id, title: title, cover_url: checked[0].image_url,
      }).select("id").single();
      if (cr.error) throw cr.error;
      hid = cr.data && cr.data.id;
      if (!hid) throw new Error("no id");
      for (var i = 0; i < checked.length; i++) {
        var s = checked[i];
        var ins = await sb.from("highlight_items").insert({
          highlight_id: hid, story_id: s.id, image_url: s.image_url,
          audience: s.audience || "friends", story_created_at: s.created_at,
        });
        if (ins.error) throw ins.error;
      }
      toast(t("highlight_created"), "success");
      closeHlCreate();
      if (state.profileId) loadHighlights(state.profileId, state.profileHighlightsOwner);
    } catch (e) {
      // আংশিক তৈরি হাইলাইট অনাথ রাখি না — retry-তে ডুপ্লিকেটও হয় না
      if (hid) { try { await sb.from("highlights").delete().eq("id", hid); } catch (e2) { /* ঐচ্ছিক */ } }
      toast(errMsg(e), "error");
    }
    hlCreateBusy = false;
    btn.disabled = false;
  }
  $("hlPickerClose").addEventListener("click", closeHlPicker);
  $("hlPickerModal").addEventListener("click", function (ev) { if (ev.target === this) closeHlPicker(); });
  $("hlPickerCreateBtn").addEventListener("click", function () { guardBtn(this, submitHlPickerCreate()); });
  $("hlCreateClose").addEventListener("click", closeHlCreate);
  $("hlCreateModal").addEventListener("click", function (ev) { if (ev.target === this) closeHlCreate(); });
  $("hlCreateForm").addEventListener("submit", submitHlCreate);

  // ---------------- ছবির অ্যালবাম (batch-3 item 21, v8.28) ----------------
  // প্রোফাইলের Photos ট্যাবে অ্যালবাম: নিজের আপলোড করা ছবি + নিজের পোস্টের
  // ছবি একসাথে সাজানো যায়; প্রতিটি অ্যালবামের নিজস্ব privacy
  // public/friends/only_me। হাইলাইটের (v34) মতোই ডিজাইন: albums +
  // album_items টেবিল, RLS-এ privacy-গেট, ক্লায়েন্টে canViewAlbum
  // দ্বিতীয় স্তর। অ্যালবাম মুছলে ছবির মূল পোস্ট থেকে যায় (album_items
  // শুধু image_url-র স্ন্যাপশট ধরে রাখে, post_id SET NULL হয়)।
  var ALBUM_MAX_ITEMS = 200;
  var ALBUM_MAX_TITLE = 60;
  var ALBUM_MAX_DESC = 200;

  // এই প্রোফাইলের অ্যালবাম আমি দেখতে পারি কি না — ব্যক্তিগত অ্যাকাউন্ট +
  // ব্লক (v27-এর লক করা প্রোফাইলের নিয়মেরই আয়না, হাইলাইটের মতো)
  function canViewAlbumsOf(owner) {
    if (!owner) return false;
    if (owner.id === state.me.id) return true;
    if (owner.is_banned && !isAdmin()) return false;
    if (isBlockedEither(owner.id)) return false;
    if (owner.is_private && !isFollowing(owner.id) && !state.friends.has(owner.id) && !isAdmin()) return false;
    return true;
  }
  // একটি অ্যালবাম আমি দেখতে পারি কি না — অ্যালবামের নিজস্ব privacy
  function canViewAlbum(a, owner) {
    if (!a || !owner) return false;
    if (owner.id === state.me.id) return true;
    if (isAdmin()) return true;
    if (owner.is_banned) return false;
    if (isBlockedEither(owner.id)) return false;
    if (owner.is_private && !isFollowing(owner.id) && !state.friends.has(owner.id) && !isAdmin()) return false;
    var pr = a.privacy || "public";
    if (pr === "public") return true;
    if (pr === "friends") return state.friends.has(owner.id);
    return false; // only_me
  }
  function albumCover(a) {
    return (a && (a.cover_url || (a.items && a.items[0] && a.items[0].image_url))) || null;
  }
  // এক ব্যবহারকারীর অ্যালবাম + সব আইটেম (সৃষ্টির ক্রমে) একসাথে আনি
  async function fetchAlbums(userId) {
    var list = await fetchAllRows(function () {
      return sb.from("albums")
        .select("id, user_id, title, description, privacy, cover_url, created_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: true });
    });
    var itemsByAlbum = {};
    for (var i = 0; i < list.length; i += 100) {
      var chunk = list.slice(i, i + 100);
      var items = await fetchAllRows(function () {
        return sb.from("album_items")
          .select("id, album_id, post_id, image_url, position, created_at")
          .in("album_id", chunk.map(function (a) { return a.id; }))
          .order("position", { ascending: true })
          .order("created_at", { ascending: true });
      });
      items.forEach(function (it) {
        (itemsByAlbum[it.album_id] = itemsByAlbum[it.album_id] || []).push(it);
      });
    }
    return list.map(function (a) {
      return { id: a.id, user_id: a.user_id, title: a.title, description: a.description || "",
        privacy: a.privacy || "public", cover_url: a.cover_url || null,
        created_at: a.created_at, items: itemsByAlbum[a.id] || [] };
    });
  }
  // প্রোফাইলের Photos ট্যাবে অ্যালবাম গ্রিড লোড করি (লক করা প্রোফাইলে নয়)
  async function loadAlbums(userId, owner) {
    var wrap = $("profileAlbumsWrap");
    if (!wrap || !state.me) return;
    var grid = $("profileAlbums");
    grid.innerHTML = "";
    wrap.classList.add("hidden");
    state.profileAlbums = [];
    state.profileAlbumsOwner = owner || null;
    if (!owner || owner.id !== userId || !canViewAlbumsOf(owner)) return;
    var seq = profileSeq;
    try {
      var list = await fetchAlbums(userId);
      if (seq !== profileSeq) return; // এর মধ্যে অন্য প্রোফাইলে চলে গেছে
      state.profileAlbums = list;
      renderAlbumsSection(owner);
    } catch (e) {
      // অ্যালবাম লোড না হলেও প্রোফাইল চলবে
      state.profileAlbums = [];
    }
  }
  function renderAlbumsSection(owner) {
    var wrap = $("profileAlbumsWrap");
    var grid = $("profileAlbums");
    if (!wrap || !grid) return;
    grid.innerHTML = "";
    var mine = owner && owner.id === state.me.id;
    var list = (state.profileAlbums || []).filter(function (a) { return canViewAlbum(a, owner); });
    $("albumNewBtn").classList.toggle("hidden", !mine);
    if (!list.length && !mine) { wrap.classList.add("hidden"); return; }
    wrap.classList.remove("hidden");
    $("profileAlbumsEmpty").classList.toggle("hidden", list.length > 0);
    list.forEach(function (a) {
      var cover = albumCover(a);
      var card = el("button", "album-card");
      card.type = "button";
      card.setAttribute("aria-label", a.title);
      card.innerHTML =
        '<span class="album-cover">' +
          (cover
            ? '<img src="' + esc(cover) + '" alt="" loading="lazy">'
            : '<span class="album-cover-fallback">' + esc((a.title || "?").trim().charAt(0).toUpperCase()) + "</span>") +
        "</span>" +
        '<span class="album-meta">' +
          '<span class="album-title">' + esc(a.title) + "</span>" +
          '<span class="album-sub">' + icon(audienceIconName(a.privacy), 12) + " " +
            esc(t("photos_count").replace("{n}", bn((a.items || []).length))) + "</span>" +
        "</span>";
      card.addEventListener("click", function () { openAlbumViewer(a, owner); });
      grid.appendChild(card);
    });
  }

  // অ্যালবাম ভিউয়ার — মোডাল + ছবির গ্রিড; ছবিতে ক্লিক করলে লাইটবক্স
  var albumViewState = null; // { album, owner }
  function openAlbumViewer(album, owner) {
    var a = (state.profileAlbums || []).find(function (x) { return x.id === album.id; }) || album;
    albumViewState = { album: a, owner: owner || null };
    paintAlbumViewer();
    $("albumModal").classList.remove("hidden");
  }
  function closeAlbumViewer() {
    $("albumModal").classList.add("hidden");
    albumViewState = null;
  }
  function paintAlbumViewer() {
    if (!albumViewState) return;
    var a = albumViewState.album;
    var owner = albumViewState.owner;
    var mine = owner && owner.id === state.me.id;
    $("albumViewTitle").textContent = a.title;
    $("albumViewMeta").innerHTML = icon(audienceIconName(a.privacy), 14) + " " +
      esc(t("photos_count").replace("{n}", bn((a.items || []).length)));
    var desc = $("albumViewDesc");
    desc.textContent = a.description || "";
    desc.classList.toggle("hidden", !a.description);
    var grid = $("albumViewGrid");
    grid.innerHTML = "";
    (a.items || []).forEach(function (it, idx) {
      var tile = el("div", "album-view-item");
      var img = el("img");
      img.src = it.image_url; img.alt = "Photo"; img.loading = "lazy";
      img.addEventListener("click", function () {
        openLightbox((a.items || []).map(function (x) { return x.image_url; }), idx);
      });
      tile.appendChild(img);
      if (mine) {
        var cov = el("button", "album-item-btn album-item-cover" + (albumCover(a) === it.image_url ? " active" : ""));
        cov.type = "button";
        cov.title = t("set_as_cover");
        cov.textContent = "★";
        cov.addEventListener("click", function (ev) { ev.stopPropagation(); guardBtn(cov, setAlbumCover(a.id, it.image_url)); });
        tile.appendChild(cov);
        var rm = el("button", "album-item-btn album-item-remove");
        rm.type = "button";
        rm.title = t("remove_from_album");
        rm.textContent = "×";
        rm.addEventListener("click", function (ev) { ev.stopPropagation(); guardBtn(rm, removeAlbumItem(it.id, a.id)); });
        tile.appendChild(rm);
      }
      grid.appendChild(tile);
    });
    $("albumViewEmpty").classList.toggle("hidden", (a.items || []).length > 0);
    $("albumViewActions").classList.toggle("hidden", !mine);
  }
  // অ্যালবাম থেকে এক ছবি সরাই; কভার সরালে পরের ছবি কভার হয়
  async function removeAlbumItem(itemId, albumId) {
    try {
      var d = await sb.from("album_items").delete().eq("id", itemId).select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) throw new Error("Photo could not be removed");
      var a = (state.profileAlbums || []).find(function (x) { return x.id === albumId; });
      if (a) {
        var wasCover = a.cover_url && a.items.some(function (x) { return x.id === itemId && x.image_url === a.cover_url; });
        a.items = (a.items || []).filter(function (x) { return x.id !== itemId; });
        if (wasCover) {
          a.cover_url = a.items.length ? a.items[0].image_url : null;
          try { await sb.from("albums").update({ cover_url: a.cover_url }).eq("id", albumId); } catch (e2) { /* ঐচ্ছিক */ }
        }
      }
      toast(t("removed_from_album"), "success");
      if (albumViewState && albumViewState.album.id === albumId) paintAlbumViewer();
      renderAlbumsSection(state.profileAlbumsOwner);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function setAlbumCover(albumId, url) {
    try {
      var u = await sb.from("albums").update({ cover_url: url }).eq("id", albumId).select("id");
      if (u.error) throw u.error;
      if (!u.data || !u.data.length) throw new Error("Cover could not be updated");
      var a = (state.profileAlbums || []).find(function (x) { return x.id === albumId; });
      if (a) a.cover_url = url;
      toast(t("cover_updated"), "success");
      if (albumViewState && albumViewState.album.id === albumId) paintAlbumViewer();
      renderAlbumsSection(state.profileAlbumsOwner);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function deleteAlbum(albumId, silent) {
    if (!silent && !confirm(t("confirm_delete_album"))) return false;
    try {
      var d = await sb.from("albums").delete().eq("id", albumId).select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) throw new Error("Album could not be deleted");
      state.profileAlbums = (state.profileAlbums || []).filter(function (x) { return x.id !== albumId; });
      if (albumViewState && albumViewState.album.id === albumId) closeAlbumViewer();
      if (!silent) toast(t("album_deleted"), "success");
      renderAlbumsSection(state.profileAlbumsOwner);
      return true;
    } catch (e) {
      toast(errMsg(e), "error");
      return false;
    }
  }

  // নিজের পোস্টের সব ছবি (প্রথম ছবি + post_images) — অ্যালবামে যোগ করার
  // সময় বাছাই তালিকা; URL দিয়ে ডিডাপ করি (একই ছবি একাধিক পোস্টে
  // থাকলে একবারই দেখাই), প্রথম দেখা পোস্টের id রাখি
  async function fetchMyPhotos() {
    var out = [];
    var seen = {};
    try {
      var pr = await sb.from("posts")
        .select("id, image_url")
        .eq("user_id", state.me.id)
        .not("image_url", "is", null)
        .order("created_at", { ascending: false })
        .limit(100);
      if (pr.error) throw pr.error;
      var rows = pr.data || [];
      rows.forEach(function (p) {
        if (p.image_url && !seen[p.image_url]) { seen[p.image_url] = true; out.push({ url: p.image_url, postId: p.id }); }
      });
      if (rows.length) {
        var ir = await sb.from("post_images")
          .select("post_id, image_url")
          .in("post_id", rows.map(function (p) { return p.id; }))
          .order("position", { ascending: true });
        if (!ir.error) {
          (ir.data || []).forEach(function (im) {
            if (im.image_url && !seen[im.image_url]) { seen[im.image_url] = true; out.push({ url: im.image_url, postId: im.post_id }); }
          });
        }
      }
    } catch (e) { /* ছবি তালিকা ঐচ্ছিক — আপলোড পথ তো আছেই */ }
    return out;
  }
  // বাছাই তালিকা আঁকি: আমার ছবিগুলো চেকবক্সসহ; existingUrls-এ থাকা ছবি
  // আগেই বাছা + অক্ষম থাকে (একই ছবি দুবার যোগ হয় না)
  async function paintAlbumPicker(listEl, emptyEl, existingUrls) {
    listEl.innerHTML = "";
    if (emptyEl) emptyEl.classList.add("hidden");
    listEl.innerHTML = '<div class="loading-row">Loading…</div>';
    var photos = await fetchMyPhotos();
    listEl.innerHTML = "";
    if (!photos.length) { if (emptyEl) emptyEl.classList.remove("hidden"); return; }
    var existing = existingUrls || {};
    photos.forEach(function (ph) {
      var lab = el("label", "album-pick-row");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = ph.url;
      cb._photo = ph;
      if (existing[ph.url]) { cb.checked = true; cb.disabled = true; }
      lab.appendChild(cb);
      var img = el("img", "album-pick-thumb");
      img.src = ph.url; img.alt = "";
      lab.appendChild(img);
      listEl.appendChild(lab);
    });
  }
  function albumPickedPhotos(listEl) {
    return Array.prototype.slice.call(
      listEl.querySelectorAll("input[type=checkbox]:checked:not(:disabled)")
    ).map(function (cb) { return cb._photo; }).filter(Boolean);
  }
  // আপলোড-ইনপুটের ফাইলগুলো albums ফোল্ডারে তুলি (item 1-এর কম্প্রেশন পথ)
  async function albumUploadFiles(inputEl) {
    var files = inputEl && inputEl.files ? Array.prototype.slice.call(inputEl.files) : [];
    var out = [];
    for (var i = 0; i < files.length; i++) {
      var url = await uploadImageTo(files[i], "albums");
      if (url) out.push({ url: url, postId: null });
    }
    return out;
  }
  function albumUploadCountLabel(inputEl, countEl) {
    var n = inputEl && inputEl.files ? inputEl.files.length : 0;
    if (countEl) countEl.textContent = n ? t("photos_selected").replace("{n}", bn(n)) : "";
  }
  function albumMergePhotos(picked, uploaded) {
    var seen = {};
    return picked.concat(uploaded).filter(function (ph) {
      if (!ph || !ph.url || seen[ph.url]) return false;
      seen[ph.url] = true; return true;
    });
  }

  // নতুন অ্যালবাম তৈরি — নাম + বিবরণ + privacy + শুরুর ছবি
  async function openAlbumCreate() {
    var title = $("albumCreateTitle");
    if (title) title.value = "";
    var desc = $("albumCreateDesc");
    if (desc) desc.value = "";
    var priv = $("albumCreatePrivacy");
    if (priv) priv.value = "public";
    var up = $("albumCreateUpload");
    if (up) up.value = "";
    albumUploadCountLabel(up, $("albumCreateUploadCount"));
    $("albumCreateModal").classList.remove("hidden");
    await paintAlbumPicker($("albumCreatePhotos"), $("albumCreateEmpty"), {});
  }
  function closeAlbumCreate() { $("albumCreateModal").classList.add("hidden"); }
  async function submitAlbumCreate(ev) {
    ev.preventDefault();
    var title = ($("albumCreateTitle").value || "").trim();
    if (!title) { toast(t("album_title_required"), "error"); return; }
    var desc = ($("albumCreateDesc").value || "").trim();
    var privacy = $("albumCreatePrivacy").value || "public";
    var btn = $("albumCreateSubmit");
    if (btn.disabled) return;
    btn.disabled = true;
    var createdAlbumId = null;
    try {
      var picked = albumPickedPhotos($("albumCreatePhotos"));
      var upFiles = $("albumCreateUpload").files ? $("albumCreateUpload").files.length : 0;
      if (picked.length + upFiles > ALBUM_MAX_ITEMS) {
        toast(t("album_full"), "error"); return;
      }
      var photos = albumMergePhotos(
        picked,
        await albumUploadFiles($("albumCreateUpload"))
      ).slice(0, ALBUM_MAX_ITEMS);
      var cr = await sb.from("albums").insert({
        user_id: state.me.id, title: title, description: desc || null,
        privacy: privacy, cover_url: photos.length ? photos[0].url : null,
      }).select("id").single();
      if (cr.error) throw cr.error;
      var aid = cr.data && cr.data.id;
      if (!aid) throw new Error("no id");
      createdAlbumId = aid;
      for (var i = 0; i < photos.length; i++) {
        var ins = await sb.from("album_items").insert({
          album_id: aid, post_id: photos[i].postId || null,
          image_url: photos[i].url, position: i,
        });
        if (ins.error) throw ins.error;
      }
      createdAlbumId = null;
      toast(t("album_created"), "success");
      closeAlbumCreate();
      if (state.profileId) await loadAlbums(state.profileId, state.profileAlbumsOwner);
    } catch (e) {
      // আংশিক অ্যালবাম অনাথ রাখি না — retry-তে ডুপ্লিকেট হয় না (B10)
      if (createdAlbumId) { try { await sb.from("albums").delete().eq("id", createdAlbumId); } catch (e2) { /* noop */ } }
      toast(errMsg(e), "error");
    }
    btn.disabled = false;
  }

  // বিদ্যমান অ্যালবামে ছবি যোগ করা — আমার পোস্টের ছবি + নতুন আপলোড
  var albumAddState = null; // { albumId }
  async function openAlbumAdd(album) {
    albumAddState = { albumId: album.id };
    var up = $("albumAddUpload");
    if (up) up.value = "";
    albumUploadCountLabel(up, $("albumAddUploadCount"));
    $("albumAddModal").classList.remove("hidden");
    var a = (state.profileAlbums || []).find(function (x) { return x.id === album.id; }) || album;
    var existing = {};
    (a.items || []).forEach(function (it) { existing[it.image_url] = true; });
    await paintAlbumPicker($("albumAddPhotos"), $("albumAddEmpty"), existing);
  }
  function closeAlbumAdd() { $("albumAddModal").classList.add("hidden"); albumAddState = null; }
  async function submitAlbumAdd(ev) {
    ev.preventDefault();
    if (!albumAddState) return;
    var albumId = albumAddState.albumId;
    var btn = $("albumAddSubmit");
    btn.disabled = true;
    try {
      var a = (state.profileAlbums || []).find(function (x) { return x.id === albumId; });
      var existing = {};
      (a && a.items || []).forEach(function (it) { existing[it.image_url] = true; });
      var photos = albumMergePhotos(
        albumPickedPhotos($("albumAddPhotos")),
        await albumUploadFiles($("albumAddUpload"))
      ).filter(function (ph) { return !existing[ph.url]; });
      if (!photos.length) { toast(t("select_photos"), "error"); btn.disabled = false; return; }
      var room = ALBUM_MAX_ITEMS - (a ? a.items.length : 0);
      if (room <= 0) { toast(t("album_full"), "error"); btn.disabled = false; return; }
      photos = photos.slice(0, room);
      var base = a ? a.items.length : 0;
      for (var i = 0; i < photos.length; i++) {
        var ins = await sb.from("album_items").insert({
          album_id: albumId, post_id: photos[i].postId || null,
          image_url: photos[i].url, position: base + i,
        });
        if (ins.error) {
          // unique-constraint: একই ছবি দুবার — বাকিগুলো চালিয়ে যাই
          if (String(ins.error.message || "").indexOf("album_items_one_photo") === -1) throw ins.error;
        }
      }
      if (a && !a.cover_url && photos.length) {
        try { await sb.from("albums").update({ cover_url: photos[0].url }).eq("id", albumId); } catch (e2) { /* noop */ }
      }
      toast(t("photos_added_to_album"), "success");
      closeAlbumAdd();
      if (state.profileId) await loadAlbums(state.profileId, state.profileAlbumsOwner);
      if (albumViewState && albumViewState.album.id === albumId) {
        var na = (state.profileAlbums || []).find(function (x) { return x.id === albumId; });
        if (na) { albumViewState.album = na; paintAlbumViewer(); }
      }
    } catch (e) {
      toast(errMsg(e), "error");
    }
    btn.disabled = false;
  }

  // অ্যালবাম সম্পাদনা — নাম / বিবরণ / privacy
  var albumEditState = null; // { albumId }
  function openAlbumEdit(album) {
    albumEditState = { albumId: album.id };
    $("albumEditTitle").value = album.title || "";
    $("albumEditDesc").value = album.description || "";
    $("albumEditPrivacy").value = album.privacy || "public";
    $("albumEditModal").classList.remove("hidden");
  }
  function closeAlbumEdit() { $("albumEditModal").classList.add("hidden"); albumEditState = null; }
  async function submitAlbumEdit(ev) {
    ev.preventDefault();
    if (!albumEditState) return;
    var title = ($("albumEditTitle").value || "").trim();
    if (!title) { toast(t("album_title_required"), "error"); return; }
    var desc = ($("albumEditDesc").value || "").trim();
    var privacy = $("albumEditPrivacy").value || "public";
    var albumId = albumEditState.albumId;
    var btn = $("albumEditSubmit");
    btn.disabled = true;
    try {
      var u = await sb.from("albums").update({ title: title, description: desc || null, privacy: privacy }).eq("id", albumId).select("id");
      if (u.error) throw u.error;
      if (!u.data || !u.data.length) throw new Error("Album could not be updated");
      var a = (state.profileAlbums || []).find(function (x) { return x.id === albumId; });
      if (a) { a.title = title; a.description = desc; a.privacy = privacy; }
      toast(t("album_updated"), "success");
      closeAlbumEdit();
      renderAlbumsSection(state.profileAlbumsOwner);
      if (albumViewState && albumViewState.album.id === albumId) {
        albumViewState.album = a || albumViewState.album;
        paintAlbumViewer();
      }
    } catch (e) {
      toast(errMsg(e), "error");
    }
    btn.disabled = false;
  }
  $("albumNewBtn").addEventListener("click", openAlbumCreate);
  $("albumCreateClose").addEventListener("click", closeAlbumCreate);
  $("albumCreateModal").addEventListener("click", function (ev) { if (ev.target === this) closeAlbumCreate(); });
  $("albumCreateForm").addEventListener("submit", submitAlbumCreate);
  $("albumCreateUploadBtn").addEventListener("click", function () { $("albumCreateUpload").click(); });
  $("albumCreateUpload").addEventListener("change", function () { albumUploadCountLabel(this, $("albumCreateUploadCount")); });
  $("albumViewClose").addEventListener("click", closeAlbumViewer);
  $("albumModal").addEventListener("click", function (ev) { if (ev.target === this) closeAlbumViewer(); });
  $("albumViewAddBtn").addEventListener("click", function () { if (albumViewState) openAlbumAdd(albumViewState.album); });
  $("albumViewEditBtn").addEventListener("click", function () { if (albumViewState) openAlbumEdit(albumViewState.album); });
  $("albumViewDeleteBtn").addEventListener("click", function () { if (albumViewState) guardBtn(this, deleteAlbum(albumViewState.album.id)); });
  $("albumAddClose").addEventListener("click", closeAlbumAdd);
  $("albumAddModal").addEventListener("click", function (ev) { if (ev.target === this) closeAlbumAdd(); });
  $("albumAddForm").addEventListener("submit", submitAlbumAdd);
  $("albumAddUploadBtn").addEventListener("click", function () { $("albumAddUpload").click(); });
  $("albumAddUpload").addEventListener("change", function () { albumUploadCountLabel(this, $("albumAddUploadCount")); });
  $("albumEditClose").addEventListener("click", closeAlbumEdit);
  $("albumEditModal").addEventListener("click", function (ev) { if (ev.target === this) closeAlbumEdit(); });
  $("albumEditForm").addEventListener("submit", submitAlbumEdit);

  // ---------------- হ্যাশট্যাগ পেজ ----------------
  // #tag-ওয়ালা পোস্ট দেখাই — ট্যাগ মিলাই ক্লায়েন্টে (কন্টেন্ট থেকে ট্যাগ
  // বের করে), তাই কোনো নতুন টেবিল/কলাম লাগে না। হ্যাশ থেকে আসা ট্যাগ
  // percent-encoded থাকতে পারে (বাংলা #ঢাকা) — decode করি।
  var hashtagSeq = 0;
  var exploreSeq = 0;
  async function loadHashtag(tag) {
    var raw = tag || "";
    try { raw = decodeURIComponent(raw); } catch (e) {}
    raw = raw.replace(/^#/, "").trim();
    var seq = ++hashtagSeq;
    var meId = state.me ? state.me.id : null;
    var list = $("hashtagList");
    $("hashtagTitle").textContent = "#" + raw;
    $("hashtagCount").textContent = "";
    $("hashtagEmpty").classList.add("hidden");
    list.innerHTML = "";
    if (!raw) {
      $("hashtagLoading").classList.add("hidden");
      $("hashtagCount").textContent = t("hashtag_posts").replace("{n}", "0");
      $("hashtagEmpty").classList.remove("hidden");
      return;
    }
    $("hashtagLoading").classList.remove("hidden");
    try {
      var want = raw.toLowerCase();
      // B9: সার্ভারে #tag ilike দিয়ে খুঁজি (আগে সাইটের নতুন ১০০ পোস্টের
      // বাইরের hashtag পোস্ট কখনো আসত না); exact tag মিল ক্লায়েন্টে যাচাই
      var pat = "%#" + want.replace(/[\\%_*]/g, "\\$&") + "%";
      var found = [], offset = 0;
      while (found.length < 60 && offset < 600) {
        var r = await sb.from("posts").select(POST_SELECT)
          .ilike("content", pat)
          .order("created_at", { ascending: false }).range(offset, offset + 99);
        if (r.error) throw r.error;
        var batch = r.data || [];
        var posts = await enrichPosts(batch.map(normalizePost).filter(isDuePost));
        posts.forEach(function (post) {
          if (found.length < 60 &&
              extractHashtags(post.content || "").indexOf(want) !== -1 &&
              canViewPost(post) && !isHiddenPost(post.id)) found.push(post);
        });
        offset += batch.length;
        if (batch.length < 100) break;
      }
      if (seq !== hashtagSeq || !state.me || state.me.id !== meId) return;
      $("hashtagLoading").classList.add("hidden");
      found.forEach(function (post) { list.appendChild(postCard(post)); });
      $("hashtagCount").textContent = t("hashtag_posts").replace("{n}", String(found.length));
      $("hashtagEmpty").classList.toggle("hidden", found.length > 0);
    } catch (e) {
      if (seq !== hashtagSeq) return;
      $("hashtagLoading").classList.add("hidden");
      $("hashtagEmpty").classList.remove("hidden");
      toast("Couldn't load hashtag: " + errMsg(e), "error");
    }
  }

  // ---------------- এক্সপ্লোর / ট্রেন্ডিং ----------------
  var EXPLORE_DAYS = 7;
  var EXPLORE_TOP_N = 20;
  var EXPLORE_PHOTOS_N = 9;
  // Trending তালিকা: গত ৭ দিনের পাবলিক পোস্ট, এনগেজমেন্টে সাজানো।
  // B9: নতুন ১০০-তেই থামি না — কার্সর ধরে সর্বোচ্চ ৫০০ প্রার্থী আনি,
  // নইলে পুরনো কিন্তু জনপ্রিয় পোস্ট ranking-এই উঠত না।
  async function getTrendingPosts(limit) {
    var cutoffMs = Date.now() - EXPLORE_DAYS * 24 * 3600 * 1000;
    var since = new Date(cutoffMs).toISOString();
    var all = [], before = null, guard = 0;
    while (all.length < 500 && guard++ < 6) {
      var batch = await fetchPosts(null, 100, since, before);
      all = all.concat(batch);
      if (!batch.rawCount || batch.rawCount < 100 || !batch.rawCursor) break;
      before = batch.rawCursor;
      if (new Date(before).getTime() < cutoffMs) break;
    }
    var posts = all.filter(function (p) {
      return p.visibility === "public" && !isHiddenPost(p.id) &&
        canViewPost(p) &&
        new Date(p.created_at).getTime() >= cutoffMs;
    });
    posts.sort(function (a, b) {
      var d = feedEngagement(b) - feedEngagement(a);
      if (d) return d;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    return posts.slice(0, limit || EXPLORE_TOP_N);
  }
  async function loadExplore() {
    var seq = ++exploreSeq;
    var meId = state.me ? state.me.id : null;
    var grid = $("exploreGrid"), list = $("exploreList");
    releaseFeedVideos(grid);
    releaseFeedVideos(list);
    grid.innerHTML = "";
    list.innerHTML = "";
    $("exploreCount").textContent = "";
    $("exploreEmpty").classList.add("hidden");
    $("explorePhotosEmpty").classList.add("hidden");
    $("exploreLoading").classList.remove("hidden");
    try {
      var pool = await getTrendingPosts(60); // ফটো গ্রিড বড় পুল থেকে (B9)
      if (seq !== exploreSeq || !state.me || state.me.id !== meId) return;
      var top = pool.slice(0, EXPLORE_TOP_N);
      var photos = pool.filter(function (p) {
        return !!(p.image_url || (p.images && p.images.length));
      }).slice(0, EXPLORE_PHOTOS_N);
      photos.forEach(function (p) {
        var item = el("button", "gallery-item explore-photo");
        var img = el("img");
        img.src = p.image_url || p.images[0]; img.alt = ""; img.loading = "lazy";
        item.appendChild(img);
        var meta = el("span", "explore-photo-meta");
        meta.innerHTML = icon("like", 14) + " " + (p.likeCount || 0) +
          " · " + icon("comment", 14) + " " + (p.commentCount || 0);
        item.appendChild(meta);
        item.addEventListener("click", function () { navTo("post", p.id); });
        grid.appendChild(item);
      });
      top.forEach(function (p) { list.appendChild(postCard(p)); });
      $("exploreLoading").classList.add("hidden");
      $("exploreCount").textContent = t("explore_count").replace("{n}", String(top.length));
      $("exploreEmpty").classList.toggle("hidden", top.length > 0);
      $("explorePhotosEmpty").classList.toggle("hidden", photos.length > 0);
    } catch (e) {
      if (seq !== exploreSeq) return;
      $("exploreLoading").classList.add("hidden");
      $("exploreEmpty").classList.remove("hidden");
      toast("Couldn't load Explore: " + errMsg(e), "error");
    }
  }

  // ---------------- ইভেন্ট ----------------
  // ইভেন্ট তৈরি + আসন্ন/আগের তালিকা + বিস্তারিত (RSVP, অংশগ্রহণকারী)।
  // RSVP: একজন এক ইভেন্টে একটাই জবাব — একই বাটন আবার ট্যাপ করলে জবাব ওঠে,
  // অন্য বাটন ট্যাপ করলে জবাব বদলায় (event_rsvps unique, migration v16)।
  var eventsSeq = 0, eventSeq = 0;
  var currentEvent = null;       // খোলা ইভেন্ট { id, title, starts_at, ... }
  var currentEventRsvps = [];    // [{ user_id, status, profiles }]
  var myEventRsvp = null;        // আমার জবাবের সারি (না থাকলে null)

  // 'YYYY-MM-DDTHH:MM' (datetime-local) — লোকাল সময়ে
  function toLocalInputValue(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    function pad(n) { return String(n).padStart(2, "0"); }
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
      "T" + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }
  // "5 December 2026, 6:00 PM" বা শেষ একই দিনে হলে "… – 9:00 PM"
  function fmtEventWhen(ev) {
    var s = new Date(ev.starts_at);
    if (isNaN(s.getTime())) return "";
    var out = fmtFullDate(ev.starts_at) + ", " + clockTime(ev.starts_at);
    if (ev.ends_at) {
      var e = new Date(ev.ends_at);
      if (!isNaN(e.getTime())) {
        if (e.getFullYear() === s.getFullYear() && e.getMonth() === s.getMonth() && e.getDate() === s.getDate())
          out += " – " + clockTime(ev.ends_at);
        else
          out += " – " + fmtFullDate(ev.ends_at) + ", " + clockTime(ev.ends_at);
      }
    }
    return out;
  }
  function eventRsvpCounts(rsvps) {
    var c = { going: 0, interested: 0, not_going: 0 };
    (rsvps || []).forEach(function (r) { if (c[r.status] != null) c[r.status]++; });
    return c;
  }
  // তালিকায় শুধু শূন্য-নয় সংখ্যা; বিস্তারিত পেজে তিনটিই (showAll)
  function eventRsvpCountsText(c, showAll) {
    var parts = [];
    if (showAll || c.going) parts.push(bn(c.going) + " " + t("rsvp_going").toLowerCase());
    if (showAll || c.interested) parts.push(bn(c.interested) + " " + t("rsvp_interested").toLowerCase());
    if (showAll || c.not_going) parts.push(bn(c.not_going) + " " + t("rsvp_not_going").toLowerCase());
    return parts.join(" · ");
  }
  function renderEventRow(ev, counts, creator) {
    var row = el("button", "event-row");
    row.type = "button";
    var ct = eventRsvpCountsText(counts, false);
    var inner = "";
    if (ev.cover_url) inner += '<span class="event-row-thumb"><img src="' + esc(ev.cover_url) + '" alt=""></span>';
    else inner += '<span class="event-row-ico">' + icon("calendar", 22) + "</span>";
    inner += '<span class="event-row-meta"><span class="event-row-name">' + esc(ev.title) + "</span><br>" +
      '<span class="event-row-sub">' + icon("clock", 13) + " " + esc(fmtEventWhen(ev)) + "</span>";
    if (ev.location) inner += "<br>" + '<span class="event-row-sub">' + icon("pin", 13) + " " + esc(ev.location) + "</span>";
    if (creator) inner += "<br>" + '<span class="event-row-sub">' + esc(creator.name || "User") + "</span>";
    if (ct) inner += "<br>" + '<span class="event-row-count">' + esc(ct) + "</span>";
    inner += "</span>";
    row.innerHTML = inner;
    row.addEventListener("click", function () { navTo("event", ev.id); });
    return row;
  }
  async function loadEvents() {
    var seq = ++eventsSeq;
    var upList = $("upcomingEventsList"), pastList = $("pastEventsList");
    upList.innerHTML = ""; pastList.innerHTML = "";
    $("upcomingEventsEmpty").classList.add("hidden");
    $("pastEventsEmpty").classList.add("hidden");
    $("eventsLoading").classList.remove("hidden");
    try {
      // B8: আগে starts_at asc + limit 100 — পুরনো ইভেন্ট ১০০টা হলেই
      // আসন্ন ইভেন্ট তালিকা থেকে হারিয়ে যেত। এখন আলাদা query; চলমান
      // ইভেন্ট (শুরু হয়েছে, শেষ হয়নি) আসন্নতেই থাকে।
      var nowIso = new Date().toISOString();
      var cols = "id, title, description, location, starts_at, ends_at, cover_url, created_by, created_at";
      var upR = await sb.from("events").select(cols)
        .or("starts_at.gte." + nowIso + ",ends_at.gte." + nowIso)
        .order("starts_at", { ascending: true }).limit(100);
      if (upR.error) throw upR.error;
      var pastR = await sb.from("events").select(cols)
        .lt("starts_at", nowIso)
        .order("starts_at", { ascending: false }).limit(100);
      if (pastR.error) throw pastR.error;
      var now = Date.now();
      var upcoming = (upR.data || []).filter(function (e) {
        return new Date(e.ends_at || e.starts_at).getTime() >= now;
      });
      var past = (pastR.data || []).filter(function (e) {
        return new Date(e.ends_at || e.starts_at).getTime() < now;
      });
      var all = upcoming.concat(past);
      var ids = all.map(function (e) { return e.id; });
      var rsvps = [];
      if (ids.length) {
        rsvps = await fetchAllRows(function () {
          return sb.from("event_rsvps").select("event_id, user_id, status").in("event_id", ids);
        });
      }
      var creators = await fetchProfilesByIds(all.map(function (e) { return e.created_by; }));
      if (seq !== eventsSeq) return;
      // B9: blocked/banned নির্মাতার ইভেন্ট তালিকায় নয়
      function evVisible(e) {
        var c = creators[e.created_by];
        return e.created_by === state.me.id || isAdmin() ||
          (!isBlockedEither(e.created_by) && !(c && c.is_banned));
      }
      upcoming = upcoming.filter(evVisible);
      past = past.filter(evVisible);
      var byEvent = {};
      rsvps.forEach(function (x) { (byEvent[x.event_id] = byEvent[x.event_id] || []).push(x); });
      upcoming.forEach(function (e) { upList.appendChild(renderEventRow(e, eventRsvpCounts(byEvent[e.id]), creators[e.created_by])); });
      past.forEach(function (e) { pastList.appendChild(renderEventRow(e, eventRsvpCounts(byEvent[e.id]), creators[e.created_by])); });
      $("eventsLoading").classList.add("hidden");
      $("upcomingEventsEmpty").classList.toggle("hidden", upcoming.length > 0);
      $("pastEventsEmpty").classList.toggle("hidden", past.length > 0);
    } catch (e) {
      $("eventsLoading").classList.add("hidden");
      toast("Couldn't load events: " + errMsg(e), "error");
    }
  }
  $("createEventBtn").addEventListener("click", function () {
    $("eventCreateForm").classList.remove("hidden");
    $("eventTitleInput").focus();
  });
  function clearEventCreateForm() {
    $("eventTitleInput").value = ""; $("eventDescInput").value = ""; $("eventLocationInput").value = "";
    $("eventStartInput").value = ""; $("eventEndInput").value = ""; $("eventCoverInput").value = "";
  }
  $("eventCreateCancel").addEventListener("click", function () {
    $("eventCreateForm").classList.add("hidden");
    clearEventCreateForm();
  });
  $("eventCreateSubmit").addEventListener("click", async function () {
    var title = $("eventTitleInput").value.trim();
    var desc = $("eventDescInput").value.trim();
    var loc = $("eventLocationInput").value.trim();
    var startVal = $("eventStartInput").value;
    var endVal = $("eventEndInput").value;
    if (!title) { toast(t("event_title_required"), "error"); return; }
    if (!startVal) { toast(t("event_start_required"), "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      var startsAt = new Date(startVal).toISOString();
      var endsAt = endVal ? new Date(endVal).toISOString() : null;
      if (new Date(startsAt).getTime() < Date.now() - 5 * 60 * 1000) {
        toast(t("event_in_past"), "error");
        return;
      }
      if (endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
        toast(t("event_end_after_start"), "error");
        return;
      }
      var coverUrl = null;
      var coverFile = $("eventCoverInput").files && $("eventCoverInput").files[0];
      if (coverFile) coverUrl = await uploadImage(coverFile, "event-cover");
      var ins = await sb.from("events").insert({
        title: title, description: desc, location: loc,
        starts_at: startsAt, ends_at: endsAt, cover_url: coverUrl, created_by: state.me.id,
      }).select("id").single();
      if (ins.error) throw ins.error;
      var eid = ins.data && ins.data.id;
      if (!eid) throw new Error("Event was not created");
      $("eventCreateForm").classList.add("hidden");
      clearEventCreateForm();
      toast(t("event_created"));
      navTo("event", eid);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  async function loadEvent(eid) {
    var seq = ++eventSeq;
    if (!eid) { navTo("events"); return; }
    $("eventLoading").classList.remove("hidden");
    $("eventEditForm").classList.add("hidden");
    try {
      var r = await sb.from("events").select("id, title, description, location, starts_at, ends_at, cover_url, created_by, created_at")
        .eq("id", eid).single();
      if (r.error) throw r.error;
      var ev = r.data;
      if (!ev) { toast(t("event_not_found"), "error"); navTo("events"); return; }
      var rsvpRows = await fetchAllRows(function () {
        return sb.from("event_rsvps")
          .select("id, event_id, user_id, status, created_at, profiles!event_rsvps_user_id_fkey ( id, name, username, avatar_url, verified, is_banned )")
          .eq("event_id", eid).order("created_at", { ascending: true });
      });
      var creators = await fetchProfilesByIds([ev.created_by]);
      if (seq !== eventSeq) return; // পুরনো লোড currentEvent দখল করবে না (B8)
      currentEvent = ev;
      currentEventRsvps = rsvpRows;
      myEventRsvp = null;
      currentEventRsvps.forEach(function (x) { if (x.user_id === state.me.id) myEventRsvp = x; });
      paintEventDetail(ev, creators[ev.created_by]);
    } catch (e) {
      $("eventLoading").classList.add("hidden");
      toast("Couldn't load event: " + errMsg(e), "error");
      navTo("events");
    }
  }
  function paintEventDetail(ev, creator) {
    $("eventLoading").classList.add("hidden");
    var cover = $("evCover");
    if (ev.cover_url) { cover.src = ev.cover_url; cover.classList.remove("hidden"); }
    else { cover.classList.add("hidden"); cover.removeAttribute("src"); }
    $("evTitle").textContent = ev.title;
    $("evWhen").textContent = fmtEventWhen(ev);
    $("evLocation").textContent = ev.location || "";
    $("evLocation").classList.toggle("hidden", !ev.location);
    $("evDesc").textContent = ev.description || "";
    $("evDesc").classList.toggle("hidden", !ev.description);
    $("evCreator").textContent = creator ? t("event_created_by").replace("{name}", creator.name || "User") : "";
    var counts = eventRsvpCounts(currentEventRsvps);
    $("evCounts").textContent = eventRsvpCountsText(counts, true);
    var evOver = new Date(ev.ends_at || ev.starts_at).getTime() < Date.now();
    // B9: blocked/banned নির্মাতার ইভেন্টে RSVP নয় (সার্ভারও আটকায়)
    var creatorBlocked = ev.created_by !== state.me.id && !isAdmin() &&
      (isBlockedEither(ev.created_by) || !!(creator && creator.is_banned));
    if (creatorBlocked) evOver = true;
    document.querySelectorAll("#evRsvpRow [data-rsvp]").forEach(function (b) {
      var st = b.getAttribute("data-rsvp");
      b.textContent = t("rsvp_" + st) + " · " + bn(counts[st] || 0);
      b.classList.toggle("active", !!(myEventRsvp && myEventRsvp.status === st));
      b.disabled = evOver; // শেষ ইভেন্টে RSVP নয় (B8, সার্ভারেও বাঁধা)
    });
    var canManage = ev.created_by === state.me.id || isAdmin();
    $("evOwnerActions").classList.toggle("hidden", !canManage);
    var list = $("evAttendeeList");
    list.innerHTML = "";
    currentEventRsvps.forEach(function (x) {
      var p = x.profiles || { name: "User" };
      // B9: blocked/banned অংশগ্রহণকারী তালিকায় নয় (নিজে ছাড়া)
      if (x.user_id !== state.me.id && !isAdmin() &&
          (isBlockedEither(x.user_id) || p.is_banned)) return;
      var row = el("button", "member-row");
      row.type = "button";
      row.innerHTML = avatarHTML(p) + '<span class="member-row-meta"><b>' + nameHtml(p) + "</b><br>" +
        '<span class="member-row-sub">' + esc(t("rsvp_" + x.status)) + "</span></span>";
      row.addEventListener("click", function () { if (p.id) navTo("profile", p.id); });
      list.appendChild(row);
    });
    $("evAttendeeEmpty").classList.toggle("hidden", currentEventRsvps.length > 0);
  }
  document.querySelectorAll("#evRsvpRow [data-rsvp]").forEach(function (b) {
    b.addEventListener("click", async function () {
      if (!currentEvent) return;
      var status = b.getAttribute("data-rsvp");
      var btn = b; btn.disabled = true;
      try {
        if (myEventRsvp && myEventRsvp.status === status) {
          var del = await sb.from("event_rsvps").delete()
            .eq("event_id", currentEvent.id).eq("user_id", state.me.id).select("id");
          if (del.error) throw del.error;
          if (!del.data || !del.data.length) throw new Error(t("event_not_found"));
        } else {
          var up = await sb.from("event_rsvps").upsert(
            { event_id: currentEvent.id, user_id: state.me.id, status: status },
            { onConflict: "event_id,user_id" }).select("id");
          if (up.error) throw up.error;
          if (!up.data || !up.data.length) throw new Error(t("event_not_found"));
        }
        await loadEvent(currentEvent.id);
      } catch (e) {
        toast(errMsg(e), "error");
      } finally { btn.disabled = false; }
    });
  });
  $("evEditBtn").addEventListener("click", function () {
    if (!currentEvent) return;
    var ev = currentEvent;
    $("evEditTitleInput").value = ev.title || "";
    $("evEditDescInput").value = ev.description || "";
    $("evEditLocationInput").value = ev.location || "";
    $("evEditStartInput").value = toLocalInputValue(ev.starts_at);
    $("evEditEndInput").value = ev.ends_at ? toLocalInputValue(ev.ends_at) : "";
    $("evEditCoverInput").value = "";
    $("eventEditForm").classList.remove("hidden");
    $("evEditTitleInput").focus();
  });
  $("evEditCancel").addEventListener("click", function () {
    $("eventEditForm").classList.add("hidden");
  });
  $("evEditSubmit").addEventListener("click", async function () {
    if (!currentEvent) return;
    var title = $("evEditTitleInput").value.trim();
    var desc = $("evEditDescInput").value.trim();
    var loc = $("evEditLocationInput").value.trim();
    var startVal = $("evEditStartInput").value;
    var endVal = $("evEditEndInput").value;
    if (!title) { toast(t("event_title_required"), "error"); return; }
    if (!startVal) { toast(t("event_start_required"), "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      var startsAt = new Date(startVal).toISOString();
      var endsAt = endVal ? new Date(endVal).toISOString() : null;
      if (endsAt && new Date(endsAt).getTime() <= new Date(startsAt).getTime()) {
        toast(t("event_end_after_start"), "error");
        return;
      }
      var patch = { title: title, description: desc, location: loc, starts_at: startsAt, ends_at: endsAt };
      var coverFile = $("evEditCoverInput").files && $("evEditCoverInput").files[0];
      if (coverFile) patch.cover_url = await uploadImage(coverFile, "event-cover");
      var up = await sb.from("events").update(patch).eq("id", currentEvent.id).select("id");
      if (up.error) throw up.error;
      if (!up.data || !up.data.length) throw new Error(t("event_not_found"));
      $("eventEditForm").classList.add("hidden");
      toast(t("event_updated"));
      await loadEvent(currentEvent.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  $("evDeleteBtn").addEventListener("click", async function () {
    if (!currentEvent) return;
    if (!confirm(t("delete_event_confirm"))) return;
    var btn = this; btn.disabled = true;
    try {
      var del = await sb.from("events").delete().eq("id", currentEvent.id).select("id");
      if (del.error) throw del.error;
      if (!del.data || !del.data.length) throw new Error(t("event_not_found"));
      toast(t("event_deleted"));
      navTo("events");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  // ---------------- ক্যালেন্ডার (batch-3 item 23, v8.30) ----------------
  // মাসের গ্রিড: সাইটের সব ইভেন্ট (আমার RSVP-সহ) + বন্ধুদের জন্মদিন।
  // কোনো দিনে ট্যাপ করলে নিচে সেই দিনের আইটেমগুলো লিংকসহ দেখাই।
  // নতুন টেবিল/মাইগ্রেশন লাগে না — events + event_rsvps + profiles.dob
  // আগেই আছে (events_select_all / event_rsvps_select_all, v16)।
  var calendarSeq = 0;
  var calYear = null, calMonth = null;   // দেখানো মাস (0-based)
  var calSelected = null;                // বাছাই করা দিন (লোকাল মধ্যরাত)
  var calData = null;                    // { eventsByDay, rsvpsByEvent, myRsvp, birthdaysByDay, creators }
  var CAL_WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

  function calMonthTitle(y, m) { return MONTH_NAMES[m] + " " + bn(y); }
  // dob-র জন্মদিন দেখানো বছরে কোন তারিখে পড়ে — ২৯ ফেব্রুয়ারি অধিবর্ষ
  // না হলে ২৮ ফেব্রুয়ারি (B7 নিয়ম)।
  function calBirthdayInYear(dobStr, year) {
    var b = parseDateOnly(dobStr);
    if (!b) return null;
    return { date: birthdayInYear(b, year), age: year - b.getFullYear() };
  }
  function calDateOnly(d) {
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  async function loadCalendar() {
    var seq = ++calendarSeq;
    var meId = state.me ? state.me.id : null;
    if (calYear === null) {
      var n0 = new Date();
      calYear = n0.getFullYear(); calMonth = n0.getMonth();
      calSelected = new Date(n0.getFullYear(), n0.getMonth(), n0.getDate());
    }
    var y = calYear, m = calMonth;
    $("calMonthTitle").textContent = calMonthTitle(y, m); // B9: শিরোনাম আগেই
    $("calLoading").classList.remove("hidden");
    $("calGrid").innerHTML = "";
    $("calDayDetail").classList.add("hidden");
    try {
      var monthStart = new Date(y, m, 1), monthEnd = new Date(y, m + 1, 1);
      var startISO = monthStart.toISOString(), endISO = monthEnd.toISOString();
      var cols = "id, title, description, location, starts_at, ends_at, cover_url, created_by, created_at";
      // B9: এই মাসে শুরু + আগের মাসে শুরু হয়ে এই মাসে চলমান (multi-day)
      var inMonth = await fetchAllRows(function () {
        return sb.from("events").select(cols)
          .gte("starts_at", startISO).lt("starts_at", endISO)
          .order("starts_at", { ascending: true });
      });
      var ongoing = await fetchAllRows(function () {
        return sb.from("events").select(cols)
          .lt("starts_at", startISO).gte("ends_at", startISO)
          .order("starts_at", { ascending: true });
      });
      var byId = {};
      inMonth.concat(ongoing).forEach(function (e) { byId[e.id] = e; });
      var events = Object.keys(byId).map(function (id) { return byId[id]; });
      var creators = await fetchProfilesByIds(events.map(function (e) { return e.created_by; }));
      // B9: blocked/banned নির্মাতার ইভেন্ট ক্যালেন্ডারে নয় (নিজের/অ্যাডমিন ছাড়া)
      events = events.filter(function (e) {
        var c = creators[e.created_by];
        return e.created_by === meId || isAdmin() ||
          (!isBlockedEither(e.created_by) && !(c && c.is_banned));
      });
      var ids = events.map(function (e) { return e.id; });
      var rsvps = [];
      // B9: RSVP chunk + pagination (১০০০-সারি cap / লম্বা URL নয়)
      for (var ci = 0; ci < ids.length; ci += 200) {
        var chunk = ids.slice(ci, ci + 200);
        var part = await fetchAllRows(function () {
          return sb.from("event_rsvps").select("event_id, user_id, status").in("event_id", chunk);
        });
        rsvps = rsvps.concat(part);
      }
      var bdays = [];
      try {
        var fids = Array.from(state.friends).filter(function (id) { return !isBlockedEither(id); });
        var fprofs = await fetchProfilesByIds(fids);
        await mergeVisibleDobs(fprofs); // dob শুধু বন্ধুদের (B9/v56)
        fids.forEach(function (id) {
          var p = fprofs[id];
          if (!p || !p.dob || p.is_banned) return;
          var bd = calBirthdayInYear(p.dob, y);
          // B9: জন্মের আগের বছরে ঋণাত্মক বয়স নয়
          if (bd && bd.age >= 0 && bd.date.getMonth() === m) bdays.push({ p: p, date: bd.date, age: bd.age });
        });
      } catch (e) { /* জন্মদিন ঐচ্ছিক — ইভেন্ট তবুও দেখাই */ }
      if (seq !== calendarSeq || !state.me || state.me.id !== meId) return;
      var eventsByDay = {}, rsvpsByEvent = {}, myRsvp = {};
      events.forEach(function (e) {
        // B9: multi-day ইভেন্ট প্রতিটি ঢাকা দিনে (মাসের ভেতরে সীমাবদ্ধ)
        var sDay = new Date(e.starts_at); sDay.setHours(0, 0, 0, 0);
        var eDay = new Date(e.ends_at || e.starts_at); eDay.setHours(0, 0, 0, 0);
        var cur = sDay < monthStart ? new Date(monthStart) : new Date(sDay);
        var last = eDay >= monthEnd ? new Date(y, m + 1, 0) : eDay;
        while (cur <= last) {
          var day = cur.getDate();
          (eventsByDay[day] = eventsByDay[day] || []).push(e);
          cur.setDate(cur.getDate() + 1);
        }
      });
      rsvps.forEach(function (x) {
        (rsvpsByEvent[x.event_id] = rsvpsByEvent[x.event_id] || []).push(x);
        if (x.user_id === meId) myRsvp[x.event_id] = x.status;
      });
      var birthdaysByDay = {};
      bdays.forEach(function (b) {
        var day = b.date.getDate();
        (birthdaysByDay[day] = birthdaysByDay[day] || []).push(b);
      });
      Object.keys(birthdaysByDay).forEach(function (day) {
        birthdaysByDay[day].sort(function (a, b) { return (a.p.name || "").localeCompare(b.p.name || ""); });
      });
      calData = { eventsByDay: eventsByDay, rsvpsByEvent: rsvpsByEvent, myRsvp: myRsvp, birthdaysByDay: birthdaysByDay, creators: creators };
      $("calLoading").classList.add("hidden");
      paintCalendar();
    } catch (e) {
      if (seq !== calendarSeq) return;
      $("calLoading").classList.add("hidden");
      toast("Couldn't load calendar: " + errMsg(e), "error");
    }
  }

  function paintCalendar() {
    var now = new Date();
    $("calMonthTitle").textContent = calMonthTitle(calYear, calMonth);
    var head = $("calWeekHead");
    head.innerHTML = "";
    CAL_WEEKDAYS.forEach(function (k) {
      head.appendChild(el("div", "cal-wd", t("wd_" + k)));
    });
    var grid = $("calGrid");
    grid.innerHTML = "";
    var firstDow = new Date(calYear, calMonth, 1).getDay();
    var daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    var i, day;
    for (i = 0; i < firstDow; i++) grid.appendChild(el("div", "cal-cell cal-blank"));
    for (day = 1; day <= daysInMonth; day++) {
      (function (d) {
        var cell = el("button", "cal-cell");
        cell.type = "button";
        cell.setAttribute("data-cal-day", d);
        cell.setAttribute("aria-label", fmtFullDate(calDateOnly(new Date(calYear, calMonth, d)))); // B9
        var isToday = calYear === now.getFullYear() && calMonth === now.getMonth() && d === now.getDate();
        var isSel = calSelected && calSelected.getFullYear() === calYear && calSelected.getMonth() === calMonth && calSelected.getDate() === d;
        if (isToday) cell.classList.add("cal-today");
        if (isSel) cell.classList.add("cal-selected");
        cell.appendChild(el("span", "cal-num", bn(d)));
        var dots = el("span", "cal-dots");
        var hasEv = calData && calData.eventsByDay[d] && calData.eventsByDay[d].length;
        var hasBd = calData && calData.birthdaysByDay[d] && calData.birthdaysByDay[d].length;
        if (hasEv) dots.appendChild(el("span", "cal-dot cal-dot-event"));
        if (hasBd) dots.appendChild(el("span", "cal-dot cal-dot-bday"));
        cell.appendChild(dots);
        cell.addEventListener("click", function () {
          calSelected = new Date(calYear, calMonth, d);
          paintCalendar();
        });
        grid.appendChild(cell);
      })(day);
    }
    paintCalDay();
  }

  function calBirthdayRow(p, age) {
    var row = el("div", "person-row birthday-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var infoEl = el("button", "person-info");
    infoEl.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      '<div class="p-bio">' + esc(t("turns").replace("{n}", bn(age))) + "</div>";
    infoEl.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(infoEl);
    var acts = el("div", "person-actions");
    var wishBtn = el("button", "btn btn-light", t("wish"));
    wishBtn.addEventListener("click", function () { openChatWith(p); });
    acts.appendChild(wishBtn);
    row.appendChild(acts);
    return row;
  }

  function paintCalDay() {
    var detail = $("calDayDetail");
    if (!calSelected) { detail.classList.add("hidden"); return; }
    var day = calSelected.getDate();
    var sameMonth = calSelected.getFullYear() === calYear && calSelected.getMonth() === calMonth;
    var evs = (sameMonth && calData) ? (calData.eventsByDay[day] || []) : [];
    var bds = (sameMonth && calData) ? (calData.birthdaysByDay[day] || []) : [];
    var now = new Date();
    var isToday = calSelected.getFullYear() === now.getFullYear() && calSelected.getMonth() === now.getMonth() && day === now.getDate();
    $("calDayTitle").textContent = fmtFullDate(calDateOnly(calSelected)) + (isToday ? " · " + t("today") : "");
    var eList = $("calDayEvents");
    eList.innerHTML = "";
    evs.forEach(function (ev) {
      var row = renderEventRow(ev, eventRsvpCounts(calData.rsvpsByEvent[ev.id]), calData.creators[ev.created_by]);
      var st = calData.myRsvp[ev.id];
      if (st) {
        var meta = row.querySelector(".event-row-meta");
        if (meta) {
          meta.appendChild(document.createElement("br"));
          meta.appendChild(el("span", "cal-rsvp-badge cal-rsvp-" + st,
            t("cal_my_rsvp").replace("{status}", t("rsvp_" + st))));
        }
      }
      eList.appendChild(row);
    });
    var bList = $("calDayBirthdays");
    bList.innerHTML = "";
    bds.forEach(function (b) { bList.appendChild(calBirthdayRow(b.p, b.age)); });
    $("calDayEventsTitle").textContent = t("events") + " (" + bn(evs.length) + ")";
    $("calDayBirthdaysTitle").textContent = t("birthdays") + " (" + bn(bds.length) + ")";
    $("calDayEventsTitle").classList.toggle("hidden", evs.length === 0);
    $("calDayBirthdaysTitle").classList.toggle("hidden", bds.length === 0);
    $("calDayEmpty").classList.toggle("hidden", evs.length > 0 || bds.length > 0);
    detail.classList.remove("hidden");
  }

  function calShiftMonth(delta) {
    var m = calMonth + delta, y = calYear;
    while (m < 0) { m += 12; y--; }
    while (m > 11) { m -= 12; y++; }
    calYear = y; calMonth = m; calSelected = null;
    loadCalendar();
  }
  $("calPrevBtn").addEventListener("click", function () { calShiftMonth(-1); });
  $("calNextBtn").addEventListener("click", function () { calShiftMonth(1); });
  $("calTodayBtn").addEventListener("click", function () {
    var n = new Date();
    calYear = n.getFullYear(); calMonth = n.getMonth();
    calSelected = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    loadCalendar();
  });

  // ---------------- লুডু (batch-3 item 16, v8.23) ----------------
  // ২–৪ জনের টার্ন-ভিত্তিক অনলাইন লুডু। গেমের পুরো অবস্থা ludo_games.state-এ
  // (migration v40): players [{user_id, color}], tokens {color: [p×4]},
  // turn, phase roll|move|over, dice, sixes, winner, moves।
  // টোকেনের অবস্থান p: -1 = ঘাঁটিতে, 0..50 = মূল পথে (শুরুর ঘর থেকে),
  // 51..55 = ঘরের পথে, 56 = ঘরে। নিয়ম: ৬ ছাড়া বের হওয়া যায় না; ৬ /
  // খেলে ফেলা / ঘরে পৌঁছালে আবার চাল; পরপর তিনবার ৬ পড়লে চাল বাতিল;
  // ৮টি নিরাপদ ঘরে (৪ শুরুর ঘর + ৪ তারা) গুটি খাওয়া যায় না; ঘরে ঢুকতে
  // হুবহু চাল লাগে; ৪ গুটি ঘরে পৌঁছালেই জয়। চাল ক্লায়েন্ট-যাচাই
  // (casual-trust, বন্ধুদের খেলা) — join/start/leave সার্ভার-যাচাইসহ
  // RPC-তে (migration v40)। বোর্ড লাইভ: Realtime UPDATE + ৪ সেকেন্ড
  // পোলিং ফলব্যাক (চ্যাটের মতো)।
  var LUDO_COLORS = ["red", "green", "yellow", "blue"];
  // ৫২ ঘরের মূল পথ — [row, col] (১৫×১৫ বোর্ড), লালের শুরুর ঘর (৬,১)
  // থেকে ঘড়ির কাঁটায়। শুরুর ঘর: red 0, green 13, yellow 26, blue 39।
  var LUDO_TRACK = [
    [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
    [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
    [0, 7],
    [0, 8], [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
    [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
    [7, 14],
    [8, 14], [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
    [9, 8], [10, 8], [11, 8], [12, 8], [13, 8],
    [14, 8], [14, 7], [14, 6],
    [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
    [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
    [7, 0],
    [6, 0],
  ];
  // নিরাপদ ঘর (ট্র্যাক index): ৪টি শুরুর ঘর + ৪টি তারা (২,৬) (৬,১২)
  // (১২,৮) (৮,২)।
  var LUDO_SAFE = { 0: true, 8: true, 13: true, 21: true, 26: true, 34: true, 39: true, 47: true };
  var LUDO_START = { red: 0, green: 13, yellow: 26, blue: 39 };
  // ঘরের পথ (৫ ঘর): কেন্দ্রের দিকে — প্রবেশের ঘর থেকে শুরু।
  var LUDO_HOME_STRETCH = {
    red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
    green: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
    yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
    blue: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
  };
  // ঘাঁটির ৪টি গুটির জায়গা (৬×৬ ঘরের ভেতরে)।
  var LUDO_BASE = {
    red: [[1.5, 1.5], [1.5, 3.5], [3.5, 1.5], [3.5, 3.5]],
    green: [[1.5, 10.5], [1.5, 12.5], [3.5, 10.5], [3.5, 12.5]],
    yellow: [[10.5, 10.5], [10.5, 12.5], [12.5, 10.5], [12.5, 12.5]],
    blue: [[10.5, 1.5], [10.5, 3.5], [12.5, 1.5], [12.5, 3.5]],
  };
  var LUDO_HOME_AREA = {
    red: { left: 0, top: 0 }, green: { left: 60, top: 0 },
    yellow: { left: 60, top: 60 }, blue: { left: 0, top: 60 },
  };
  var LUDO_DICE_PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  // রঙের পূর্ণ ক্লাস-নাম (audit-এ গতিশীল "ludo-*-" + color লেখা ধরা পড়ে,
  // তাই পুরো নাম ম্যাপে রাখি)।
  var LUDO_COLOR_CLS = {
    red: { dot: "ludo-dot-red", cell: "ludo-cell-red", home: "ludo-home-red", token: "ludo-token-red" },
    green: { dot: "ludo-dot-green", cell: "ludo-cell-green", home: "ludo-home-green", token: "ludo-token-green" },
    yellow: { dot: "ludo-dot-yellow", cell: "ludo-cell-yellow", home: "ludo-home-yellow", token: "ludo-token-yellow" },
    blue: { dot: "ludo-dot-blue", cell: "ludo-cell-blue", home: "ludo-home-blue", token: "ludo-token-blue" },
  };

  var ludoSeq = 0, ludoGame = null, ludoGameId = null;
  var ludoChannel = null, ludoTimer = null, ludoAutoTimer = null, ludoAutoKey = "";
  var ludoInvited = {};
  var ludoProfiles = {};
  var ludoBusy = false, ludoInviteGen = 0;
  function resetLudoState() {
    ludoSeq++;
    stopLudoLive();
    ludoInvited = {}; ludoProfiles = {}; ludoBusy = false;
  }

  function ludoTokenCell(color, p, idx) {
    if (p === -1) return LUDO_BASE[color][idx];
    if (p >= 0 && p <= 50) return LUDO_TRACK[(LUDO_START[color] + p) % 52];
    if (p >= 51 && p <= 55) return LUDO_HOME_STRETCH[color][p - 51];
    return [7, 7]; // ঘরে (কেন্দ্র)
  }
  function ludoLegalMoves(st, color, dice) {
    var toks = (st.tokens && st.tokens[color]) || [];
    var moves = [];
    for (var i = 0; i < toks.length; i++) {
      var p = toks[i];
      if (p === 56) continue;
      if (p === -1) { if (dice === 6) moves.push(i); continue; }
      if (p + dice <= 56) moves.push(i);
    }
    return moves;
  }
  function ludoNextColor(st, afterColor) {
    var players = st.players || [];
    if (!players.length) return null;
    var idx = -1;
    for (var i = 0; i < players.length; i++) if (players[i].color === afterColor) idx = i;
    var next = players[(idx + 1) % players.length];
    return next && next.color;
  }
  // একটা চাল প্রয়োগ করি — নতুন state + ঘটনার তালিকা ফেরে (pure, কোনো IO নয়)।
  function ludoApplyMove(st, color, tokenIdx, dice) {
    var ns = JSON.parse(JSON.stringify(st));
    var toks = ns.tokens[color];
    var from = toks[tokenIdx];
    var to = from === -1 ? 0 : from + dice;
    toks[tokenIdx] = to;
    var events = [];
    var extra = false;
    if (dice === 6) extra = true;
    if (to >= 0 && to <= 50) {
      var trackIdx = (LUDO_START[color] + to) % 52;
      if (!LUDO_SAFE[trackIdx]) {
        Object.keys(ns.tokens).forEach(function (c) {
          if (c === color) return;
          var captured = false;
          ns.tokens[c] = ns.tokens[c].map(function (p) {
            if (p >= 0 && p <= 50 && (LUDO_START[c] + p) % 52 === trackIdx) { captured = true; return -1; }
            return p;
          });
          if (captured) events.push("capture");
        });
        if (events.indexOf("capture") !== -1) extra = true;
      }
    }
    if (to === 56) { events.push("home"); extra = true; }
    var won = toks.every(function (p) { return p === 56; });
    if (won) {
      ns.phase = "over"; ns.winner = color; events.push("win");
    } else if (extra) {
      ns.phase = "roll";
    } else {
      ns.sixes = 0;
      ns.turn = ludoNextColor(ns, color);
      ns.phase = "roll";
    }
    ns.dice = dice;
    ns.moves = (ns.moves || 0) + 1;
    return { state: ns, events: events };
  }
  function ludoMyColor(game) {
    if (!game || !game.state || !state.me) return null;
    var me = (game.state.players || []).filter(function (p) { return p.user_id === state.me.id; })[0];
    return me ? (me.color || null) : null;
  }
  function ludoIsPlayer(game) {
    return !!ludoMyColor(game) || (game && game.host_id === state.me.id);
  }
  function ludoPlayerProfile(pid) { return ludoProfiles[pid] || { id: pid, name: "User", username: "", avatar_url: null }; }
  function ludoColorDot(color) {
    // অপেক্ষার রুমে এখনো রং বসেনি — তখন ধূসর ডট (undefined-এ ভাঙবে না)
    var cls = (color && LUDO_COLOR_CLS[color]) ? LUDO_COLOR_CLS[color].dot : null;
    return cls ? '<span class="ludo-dot ' + cls + '"></span>' : '<span class="ludo-dot"></span>';
  }
  // state লিখি — updated_at মিলিয়ে (অন্য কেউ আগে লিখে থাকলে ০ সারি ফেরে)।
  // সফল হলে নতুন সারি, সংঘাত হলে null।
  // B11: চাল ludo_save_state RPC দিয়ে (সরাসরি UPDATE বন্ধ — roster/host/
  // winner বদলানো যেত)। extra আর লাগে না: জয় RPC-ই status/winner বসায়।
  async function ludoSaveState(game, newState) {
    var r = await sb.rpc("ludo_save_state", {
      p_game_id: game.id, p_state: newState,
      p_expected_updated_at: game.updated_at,
    });
    if (r.error) throw r.error;
    if (!r.data || r.data.ok !== true) return null;
    return r.data.game;
  }

  // ---------------- লুডু লবি ----------------
  async function loadLudoLobby() {
    var seq = ++ludoSeq;
    var meId = state.me && state.me.id;
    var openList = $("ludoOpenList"), myList = $("ludoMyList");
    openList.innerHTML = ""; myList.innerHTML = "";
    $("ludoOpenEmpty").classList.add("hidden");
    $("ludoMyEmpty").classList.add("hidden");
    $("ludoLoading").classList.remove("hidden");
    try {
      // B11: আলাদা query — একটা limit-50 তালিকায় নিজের চলমান গেম হারিয়ে যেত
      var rOpen = await sb.from("ludo_games").select("*")
        .eq("status", "waiting")
        .order("updated_at", { ascending: false }).limit(50);
      if (rOpen.error) throw rOpen.error;
      var rHost = await sb.from("ludo_games").select("*")
        .eq("host_id", meId)
        .order("updated_at", { ascending: false }).limit(50);
      if (rHost.error) throw rHost.error;
      var rPlayer = await sb.from("ludo_games").select("*")
        .contains("state", { players: [{ user_id: meId }] })
        .order("updated_at", { ascending: false }).limit(50);
      if (rPlayer.error) throw rPlayer.error;
      var mineById = {};
      (rHost.data || []).concat(rPlayer.data || []).forEach(function (g) { mineById[g.id] = g; });
      var rMine = { data: Object.keys(mineById).map(function (id) { return mineById[id]; }) };
      rMine.data.sort(function (a, b) { return new Date(b.updated_at) - new Date(a.updated_at); });
      if (seq !== ludoSeq || !state.me || state.me.id !== meId) return;
      var openGames = (rOpen.data || []).filter(function (g) {
        return g && g.state && Array.isArray(g.state.players) &&
          !isBlockedEither(g.host_id);
      });
      var myGames = (rMine.data || []).filter(function (g) {
        return g && g.state && Array.isArray(g.state.players) &&
          (g.host_id === meId ||
            g.state.players.some(function (p) { return p.user_id === meId; }));
      });
      var ids = [];
      openGames.concat(myGames).forEach(function (g) {
        ids.push(g.host_id);
        g.state.players.forEach(function (p) { ids.push(p.user_id); });
      });
      ludoProfiles = await fetchProfilesByIds(ids);
      if (seq !== ludoSeq || !state.me || state.me.id !== meId) return;
      openGames.forEach(function (g) { openList.appendChild(ludoLobbyRow(g)); });
      myGames.forEach(function (g) { myList.appendChild(ludoLobbyRow(g)); });
      $("ludoLoading").classList.add("hidden");
      $("ludoOpenEmpty").classList.toggle("hidden", openGames.length > 0);
      $("ludoMyEmpty").classList.toggle("hidden", myGames.length > 0);
    } catch (e) {
      if (seq !== ludoSeq) return;
      $("ludoLoading").classList.add("hidden");
      $("ludoOpenEmpty").classList.remove("hidden");
      $("ludoMyEmpty").classList.remove("hidden");
      toast(t("ludo_load_failed") + ": " + errMsg(e), "error");
    }
  }
  function ludoLobbyRow(g) {
    var host = ludoPlayerProfile(g.host_id);
    var n = (g.state.players || []).length;
    var mine = g.host_id === state.me.id ||
      (g.state.players || []).some(function (p) { return p.user_id === state.me.id; });
    var statusKey = g.status === "waiting" ? "waiting_label" :
      (g.status === "playing" ? "playing_label" :
        (g.status === "cancelled" ? "cancelled_label" : "finished_label"));
    var row = el("div", "ludo-room-row");
    var names = (g.state.players || []).map(function (p) { return esc(ludoPlayerProfile(p.user_id).name); }).join(", ");
    row.innerHTML =
      avatarHTML(host) +
      '<span class="ludo-room-info"><b>' + nameHtml(host) + "</b> · " + esc(t(statusKey)) +
      "<br><span class=\"ludo-room-sub\">" + n + "/" + g.max_players + " · " + (names || esc(t("waiting_for_players"))) + "</span></span>";
    var full = g.status === "waiting" && n >= g.max_players;
    var btn = el("button", "btn " + (mine ? "btn-light" : "btn-primary"),
      t(mine ? "open_game" : (full ? "game_full" : "join_game")));
    btn.disabled = full && !mine;
    btn.addEventListener("click", function () {
      if (mine) navTo("ludogame", g.id);
      else { btn.disabled = true; ludoJoinGame(g.id); }
    });
    row.appendChild(btn);
    return row;
  }
  $("ludoCreateBtn").addEventListener("click", async function () {
    var maxPlayers = parseInt($("ludoMaxPlayers").value, 10) || 4;
    var btn = this; btn.disabled = true;
    try {
      var ins = await sb.from("ludo_games").insert({
        host_id: state.me.id, status: "waiting", max_players: maxPlayers,
      }).select("*").single();
      if (ins.error) throw ins.error;
      if (!ins.data || !ins.data.id) throw new Error("Room was not created");
      // হোস্ট নিজেই প্রথম খেলোয়াড় (insert-এ players খালি রাখতে হয় —
      // RLS তাই চায়; join RPC-তে নিজেকে যোগ করি)।
      var jr = await sb.rpc("ludo_join_game", { p_game_id: ins.data.id });
      if (jr.error || !jr.data || jr.data.ok !== true) {
        toast(t("ludo_move_failed"), "error");
      }
      toast(t("room_created"));
      navTo("ludogame", ins.data.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  async function ludoJoinGame(gid) {
    if (ludoBusy) return;
    ludoBusy = true;
    var fromPage = state.page;
    try {
      var r = await sb.rpc("ludo_join_game", { p_game_id: gid });
      if (r.error) throw r.error;
      if (!r.data || r.data.ok !== true) {
        if (r.data && r.data.error === "already_joined") { navTo("ludogame", gid); return; }
        toast(t(r.data && r.data.error === "game_full" ? "game_full" : "ludo_move_failed"), "error");
        if (state.page === "ludo") loadLudoLobby();
        else if (state.page === "ludogame") ludoReloadGame(gid);
        return;
      }
      toast(t("joined_game"));
      if (state.page === fromPage) navTo("ludogame", gid);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { ludoBusy = false; }
  }

  // ---------------- লুডু গেম ভিউ ----------------
  function stopLudoChannel() {
    if (ludoTimer) { clearInterval(ludoTimer); ludoTimer = null; }
    if (ludoChannel) {
      try { sb.removeChannel(ludoChannel); } catch (e) { /* noop */ }
      ludoChannel = null;
    }
  }
  function stopLudoLive() {
    stopLudoChannel();
    if (ludoAutoTimer) { clearTimeout(ludoAutoTimer); ludoAutoTimer = null; }
    ludoAutoKey = "";
    ludoGame = null; ludoGameId = null;
  }
  function startLudoLive(gid) {
    // শুধু চ্যানেল/পোলিং থামাই — ludoGame এখানে মুছলে (stopLudoLive-এর
    // মতো) গেমের সব হ্যান্ডলার null দেখত।
    stopLudoChannel();
    ludoGameId = gid;
    try {
      ludoChannel = sb.channel("ludo-" + gid)
        .on("postgres_changes",
          { event: "UPDATE", schema: "public", table: "ludo_games", filter: "id=eq." + gid },
          function () { ludoReloadGame(gid); })
        .on("postgres_changes",
          { event: "DELETE", schema: "public", table: "ludo_games", filter: "id=eq." + gid },
          function () { ludoReloadGame(gid); })
        .subscribe();
    } catch (e) { /* Realtime না চললেও পোলিং আছে */ }
    ludoTimer = setInterval(function () {
      if (state.page === "ludogame" && ludoGameId === gid) ludoReloadGame(gid);
    }, 4000);
  }
  async function ludoReloadGame(gid) {
    var seq = ludoSeq;
    try {
      var r = await sb.from("ludo_games").select("*").eq("id", gid).maybeSingle();
      if (r.error) throw r.error;
      // B11: অন্য গেম/পেজে চলে গেলে পুরনো reload যেন বোর্ড না আঁকে/চাল না দেয়
      if (seq !== ludoSeq || ludoGameId !== gid || state.page !== "ludogame") return;
      if (!r.data) {
        // রুম মুছে গেছে/শুরু হয়ে RLS-এ লুকিয়েছে — ভূত UI নয়, empty state
        stopLudoLive();
        $("ludoGameView").classList.add("hidden");
        $("ludoGameLoading").classList.add("hidden");
        $("ludoGameEmpty").classList.remove("hidden");
        return;
      }
      var sig = JSON.stringify(r.data.state) + "|" + r.data.status + "|" + r.data.host_id;
      if (ludoGame && JSON.stringify(ludoGame.state) + "|" + ludoGame.status + "|" + ludoGame.host_id === sig) {
        ludoGame.updated_at = r.data.updated_at;
        return;
      }
      // নতুন যোগ দেওয়া খেলোয়াড়ের প্রোফাইল (আগে "User" দেখাত)
      var missing = [r.data.host_id].concat(
        ((r.data.state && r.data.state.players) || []).map(function (p) { return p.user_id; })
      ).filter(function (id) { return id && !ludoProfiles[id]; });
      if (missing.length) {
        var fetched = await fetchProfilesByIds(missing);
        if (seq !== ludoSeq || ludoGameId !== gid || state.page !== "ludogame") return;
        Object.assign(ludoProfiles, fetched);
      }
      ludoGame = r.data;
      paintLudoGame();
    } catch (e) { /* পোলিং ব্যর্থ হলে চুপচাপ পরের বার চেষ্টা */ }
  }
  async function loadLudoGame(gid) {
    var seq = ++ludoSeq;
    stopLudoLive();
    ludoInvited = {};
    $("ludoGameLoading").classList.remove("hidden");
    $("ludoGameEmpty").classList.add("hidden");
    $("ludoGameView").classList.add("hidden");
    if (!gid) { navTo("ludo"); return; }
    try {
      var r = await sb.from("ludo_games").select("*").eq("id", gid).maybeSingle();
      if (r.error) throw r.error;
      if (seq !== ludoSeq) return;
      if (!r.data) {
        $("ludoGameLoading").classList.add("hidden");
        $("ludoGameEmpty").classList.remove("hidden");
        return;
      }
      ludoGame = r.data;
      var ids = [r.data.host_id];
      (r.data.state.players || []).forEach(function (p) { ids.push(p.user_id); });
      ludoProfiles = await fetchProfilesByIds(ids);
      if (seq !== ludoSeq) return;
      $("ludoGameLoading").classList.add("hidden");
      $("ludoGameView").classList.remove("hidden");
      buildLudoBoard();
      paintLudoGame();
      startLudoLive(gid);
    } catch (e) {
      if (seq !== ludoSeq) return;
      $("ludoGameLoading").classList.add("hidden");
      $("ludoGameEmpty").classList.remove("hidden");
      toast(t("ludo_game_load_failed") + ": " + errMsg(e), "error");
    }
  }
  // ১৫×১৫ বোর্ড: ঘরের এলাকা, পথের ঘর, ঘরের পথ, কেন্দ্র (স্থির — একবারই আঁকি)।
  function buildLudoBoard() {
    var board = $("ludoBoard");
    board.innerHTML = "";
    var pos = function (r, c) {
      return "left:" + (c * 100 / 15) + "%;top:" + (r * 100 / 15) + "%;";
    };
    LUDO_COLORS.forEach(function (color) {
      var area = LUDO_HOME_AREA[color];
      var home = document.createElement("div");
      home.className = "ludo-home " + LUDO_COLOR_CLS[color].home;
      home.style.cssText = "left:" + area.left + "%;top:" + area.top + "%;";
      var inner = document.createElement("div");
      inner.className = "ludo-home-inner";
      LUDO_BASE[color].forEach(function () {
        var spot = document.createElement("span");
        spot.className = "ludo-base-spot";
        inner.appendChild(spot);
      });
      home.appendChild(inner);
      board.appendChild(home);
    });
    LUDO_TRACK.forEach(function (cell, i) {
      var d = document.createElement("div");
      var cls = "ludo-cell";
      if (LUDO_START.red === i) cls += " " + LUDO_COLOR_CLS.red.cell;
      else if (LUDO_START.green === i) cls += " " + LUDO_COLOR_CLS.green.cell;
      else if (LUDO_START.yellow === i) cls += " " + LUDO_COLOR_CLS.yellow.cell;
      else if (LUDO_START.blue === i) cls += " " + LUDO_COLOR_CLS.blue.cell;
      if (LUDO_SAFE[i]) cls += " ludo-cell-safe";
      d.className = cls;
      d.style.cssText = pos(cell[0], cell[1]);
      board.appendChild(d);
    });
    Object.keys(LUDO_HOME_STRETCH).forEach(function (color) {
      LUDO_HOME_STRETCH[color].forEach(function (cell) {
        var d = document.createElement("div");
        d.className = "ludo-cell " + LUDO_COLOR_CLS[color].cell;
        d.style.cssText = pos(cell[0], cell[1]);
        board.appendChild(d);
      });
    });
    var center = document.createElement("div");
    center.className = "ludo-center";
    center.style.cssText = pos(6, 6) + "width:" + (3 * 100 / 15) + "%;height:" + (3 * 100 / 15) + "%;";
    board.appendChild(center);
    $("ludoTokens").innerHTML = "";
  }
  function paintLudoGame() {
    var g = ludoGame;
    if (!g) return;
    var st = g.state || {};
    var players = st.players || [];
    var myColor = ludoMyColor(g);
    var isHost = g.host_id === state.me.id;
    // স্ট্যাটাস + ছক্কা + খেলোয়াড়ের চিপ
    var statusEl = $("ludoStatusText");
    var rollBtn = $("ludoRollBtn");
    var hintEl = $("ludoHint");
    if (g.status === "cancelled") {
      statusEl.innerHTML = "<b>" + esc(t("ludo_cancelled")) + "</b>";
      rollBtn.disabled = true;
      rollBtn.textContent = t("roll_dice");
      hintEl.textContent = "";
    } else if (g.status === "waiting") {
      statusEl.innerHTML = esc(t("waiting_for_players")) + " <b>" + players.length + "/" + g.max_players + "</b>";
      rollBtn.disabled = true;
      rollBtn.textContent = t("roll_dice");
      hintEl.textContent = "";
    } else if (g.status === "finished" || st.phase === "over") {
      var wColor = st.winner;
      var wPlayer = players.filter(function (p) { return p.color === wColor; })[0];
      var wName = wPlayer ? ludoPlayerProfile(wPlayer.user_id).name : "";
      var iWon = wPlayer && wPlayer.user_id === state.me.id;
      statusEl.innerHTML = "<b>" + esc(t("game_over")) + "</b> — " +
        (iWon ? esc(t("you_win")) : esc(wName) + " " + esc(t("wins_game")));
      rollBtn.disabled = true;
      hintEl.textContent = "";
    } else {
      var turnPlayer = players.filter(function (p) { return p.color === st.turn; })[0];
      var turnName = turnPlayer ? ludoPlayerProfile(turnPlayer.user_id).name : "";
      var myTurn = st.turn === myColor;
      statusEl.innerHTML = ludoColorDot(st.turn) + " <b>" +
        (myTurn ? esc(t("your_turn")) : esc(turnName) + esc(t("turn_suffix"))) + "</b>";
      rollBtn.disabled = !myTurn || st.phase !== "roll";
      rollBtn.textContent = t(st.phase === "move" ? "choose_token" : "roll_dice");
      if (myTurn && st.phase === "move") hintEl.textContent = t("choose_token");
      else if (myTurn) hintEl.textContent = "";
      else hintEl.textContent = "";
    }
    paintLudoDice(st.dice);
    // খেলোয়াড়ের চিপ: রং + নাম + ঘরে পৌঁছানো গুটির সংখ্যা
    var prow = $("ludoPlayersRow");
    prow.innerHTML = "";
    players.forEach(function (p) {
      var prof = ludoPlayerProfile(p.user_id);
      var toks = (st.tokens && st.tokens[p.color]) || [];
      var homeCount = toks.filter(function (x) { return x === 56; }).length;
      var chip = el("span", "ludo-player-chip" + (st.turn === p.color && g.status === "playing" ? " ludo-turn-chip" : ""));
      chip.innerHTML = ludoColorDot(p.color) + "<span>" + esc(prof.name) + "</span>" +
        '<span class="ludo-home-count">' + homeCount + "/4 " + esc(t("tokens_home")) + "</span>" +
        (state.me && p.user_id === state.me.id ? ' <span class="ludo-you">(' + esc(t("you_label")) + ")</span>" : "") +
        (p.user_id === g.host_id ? ' <span class="ludo-you">' + esc(t("host_label")) + "</span>" : "");
      prow.appendChild(chip);
    });
    // কার্ডগুলো: অপেক্ষা / খেলা চলছে / শেষ
    $("ludoWaitingCard").classList.toggle("hidden", g.status !== "waiting");
    $("ludoPlayingCard").classList.toggle("hidden", g.status !== "playing");
    $("ludoOverCard").classList.toggle("hidden", !(g.status === "finished" || g.status === "cancelled" || st.phase === "over"));
    if (g.status === "waiting") paintLudoWaiting();
    if (g.status === "cancelled") {
      $("ludoOverTitle").textContent = t("ludo_cancelled");
      $("ludoRematchBtn").classList.add("hidden");
    } else if (g.status === "finished" || st.phase === "over") {
      $("ludoRematchBtn").classList.remove("hidden");
      var wColor2 = st.winner;
      var wPlayer2 = players.filter(function (p) { return p.color === wColor2; })[0];
      var wName2 = wPlayer2 ? ludoPlayerProfile(wPlayer2.user_id).name : "";
      var iWon2 = wPlayer2 && wPlayer2.user_id === state.me.id;
      $("ludoOverTitle").textContent = iWon2 ? t("you_win") : (wName2 + " " + t("wins_game"));
    }
    paintLudoTokens();
    // একটাই বৈধ চাল থাকলে নিজে থেকেই চালাই (৫০০ মিলিসেকেন্ড পর — চালটা
    // দেখা যায়); একাধিক হলে খেলোয়াড় বেছে নেয়।
    if (g.status === "playing" && st.phase === "move" && st.turn === myColor && st.dice) {
      var legal = ludoLegalMoves(st, myColor, st.dice);
      var key = g.id + ":" + (st.moves || 0);
      if (legal.length === 1 && ludoAutoKey !== key) {
        ludoAutoKey = key;
        if (ludoAutoTimer) clearTimeout(ludoAutoTimer);
        var autoMoves = st.moves || 0;
        ludoAutoTimer = setTimeout(function () {
          if (state.page === "ludogame" && ludoGame && ludoGame.id === g.id &&
              ludoGame.state.phase === "move" &&
              (ludoGame.state.moves || 0) === autoMoves &&
              ludoGame.state.turn === myColor && ludoGame.state.dice === st.dice) {
            doLudoMove(legal[0]);
          }
        }, 500);
      }
    }
  }
  function paintLudoDice(v) {
    var dice = $("ludoDice");
    var val = (v && v >= 1 && v <= 6) ? v : 1;
    dice.setAttribute("data-dice", String(val));
    var pips = LUDO_DICE_PIPS[val];
    var html = "";
    for (var i = 0; i < 9; i++) {
      html += '<span class="ludo-pip' + (pips.indexOf(i) !== -1 ? " on" : "") + '"></span>';
    }
    dice.innerHTML = html;
  }
  function paintLudoTokens() {
    var g = ludoGame;
    if (!g) return;
    var st = g.state || {};
    var layer = $("ludoTokens");
    layer.innerHTML = "";
    var myColor = ludoMyColor(g);
    var movable = [];
    if (g.status === "playing" && st.phase === "move" && st.turn === myColor && st.dice) {
      movable = ludoLegalMoves(st, myColor, st.dice);
    }
    // এক ঘরে একাধিক গুটি থাকলে ছোট অফসেটে ছড়িয়ে দিই
    var groups = {};
    Object.keys(st.tokens || {}).forEach(function (color) {
      (st.tokens[color] || []).forEach(function (p, idx) {
        var cell = ludoTokenCell(color, p, idx);
        var key = cell[0] + "," + cell[1];
        (groups[key] = groups[key] || []).push({ color: color, idx: idx, cell: cell });
      });
    });
    var offs = [[-0.24, -0.24], [0.24, -0.24], [-0.24, 0.24], [0.24, 0.24], [0, -0.3], [0, 0.3], [-0.3, 0], [0.3, 0]];
    Object.keys(groups).forEach(function (key) {
      groups[key].forEach(function (tk, n) {
        var off = groups[key].length > 1 ? offs[Math.min(n, offs.length - 1)] : [0, 0];
        var cellW = 100 / 15;
        var left = (tk.cell[1] + 0.5 + off[0]) * cellW;
        var top = (tk.cell[0] + 0.5 + off[1]) * cellW;
        var tok = document.createElement("div");
        var isMovable = tk.color === myColor && movable.indexOf(tk.idx) !== -1;
        tok.className = "ludo-token " + LUDO_COLOR_CLS[tk.color].token + (isMovable ? " ludo-token-movable" : "");
        tok.style.cssText = "left:" + left.toFixed(2) + "%;top:" + top.toFixed(2) + "%;";
        tok.setAttribute("data-color", tk.color);
        tok.setAttribute("data-idx", String(tk.idx));
        layer.appendChild(tok);
      });
    });
  }
  $("ludoTokens").addEventListener("click", function (ev) {
    var tok = ev.target.closest(".ludo-token-movable");
    if (!tok) return;
    doLudoMove(parseInt(tok.getAttribute("data-idx"), 10));
  });
  $("ludoRollBtn").addEventListener("click", function () { ludoRollDice(); });
  async function ludoRollDice() {
    if (ludoBusy) return;
    ludoBusy = true;
    try { await ludoRollDiceInner(); } finally { ludoBusy = false; }
  }
  async function ludoRollDiceInner() {
    var g = ludoGame;
    if (!g || g.status !== "playing") return;
    var st = g.state;
    var myColor = ludoMyColor(g);
    if (!myColor || st.turn !== myColor || st.phase !== "roll") return;
    var dice = 1 + Math.floor(Math.random() * 6);
    var ns = JSON.parse(JSON.stringify(st));
    ns.dice = dice;
    var sixes = (st.sixes || 0);
    if (dice === 6) {
      sixes = sixes + 1;
      if (sixes >= 3) {
        // পরপর তিনবার ৬ — চাল বাতিল, পরের জনের চাল
        ns.sixes = 0;
        ns.turn = ludoNextColor(ns, myColor);
        ns.phase = "roll";
        try {
          var saved3 = await ludoSaveState(g, ns);
          if (!saved3) { toast(t("game_changed")); ludoReloadGame(g.id); return; }
          ludoGame = saved3;
          toast(t("three_sixes"));
          paintLudoGame();
        } catch (e) { toast(errMsg(e), "error"); }
        return;
      }
      ns.sixes = sixes;
      ns.phase = "move";
    } else {
      ns.sixes = 0;
      ns.phase = "move";
    }
    var moves = ludoLegalMoves(ns, myColor, dice);
    if (!moves.length) {
      // কোনো বৈধ চাল নেই — চাল পরের জনের
      ns.turn = ludoNextColor(ns, myColor);
      ns.phase = "roll";
      ns.sixes = 0;
      var allInBase = ((ns.tokens[myColor] || []).every(function (p) { return p === -1; }));
      try {
        var saved0 = await ludoSaveState(g, ns);
        if (!saved0) { toast(t("game_changed")); ludoReloadGame(g.id); return; }
        ludoGame = saved0;
        toast(allInBase ? t("need_six") : t("no_moves"));
        paintLudoGame();
      } catch (e) { toast(errMsg(e), "error"); }
      return;
    }
    try {
      var saved = await ludoSaveState(g, ns);
      if (!saved) { toast(t("game_changed")); ludoReloadGame(g.id); return; }
      ludoGame = saved;
      if (dice === 6) toast(t("rolled_six"));
      paintLudoGame();
    } catch (e) { toast(errMsg(e), "error"); }
  }
  async function doLudoMove(tokenIdx) {
    if (ludoBusy) return;
    ludoBusy = true;
    try { await doLudoMoveInner(tokenIdx); }
    finally { ludoBusy = false; }
  }
  async function doLudoMoveInner(tokenIdx) {
    var g = ludoGame;
    if (!g || g.status !== "playing") return;
    var st = g.state;
    var myColor = ludoMyColor(g);
    if (!myColor || st.turn !== myColor || st.phase !== "move" || !st.dice) return;
    var legal = ludoLegalMoves(st, myColor, st.dice);
    if (legal.indexOf(tokenIdx) === -1) return;
    var res = ludoApplyMove(st, myColor, tokenIdx, st.dice);
    try {
      var saved = await ludoSaveState(g, res.state);
      if (!saved) { ludoAutoKey = ""; toast(t("game_changed")); ludoReloadGame(g.id); return; }
      ludoGame = saved;
      if (res.events.indexOf("win") !== -1) toast(t("you_win"));
      else if (res.events.indexOf("capture") !== -1) toast(t("token_captured"));
      else if (res.events.indexOf("home") !== -1) toast(t("token_home"));
      else if (st.dice === 6) toast(t("rolled_six"));
      paintLudoGame();
    } catch (e) { toast(t("ludo_move_failed"), "error"); }
  }
  // ---------------- অপেক্ষার রুম: আমন্ত্রণ / শুরু / ছাড়া ----------------
  function paintLudoWaiting() {
    var g = ludoGame;
    if (!g || !state.me) return;
    var isHost = g.host_id === state.me.id;
    var list = $("ludoWaitingList");
    list.innerHTML = "";
    (g.state.players || []).forEach(function (p) {
      var prof = ludoPlayerProfile(p.user_id);
      var row = el("div", "ludo-wait-row");
      row.innerHTML = avatarHTML(prof) + "<span><b>" + nameHtml(prof) + "</b>" +
        (p.user_id === g.host_id ? " · " + esc(t("host_label")) : "") +
        (p.user_id === state.me.id ? " · (" + esc(t("you_label")) + ")" : "") + "</span>";
      if (isHost && p.user_id !== state.me.id) {
        var kb = el("button", "btn btn-light ludo-kick-btn", t("kick_player"));
        kb.addEventListener("click", async function () {
          if (ludoBusy) return;
          ludoBusy = true; kb.disabled = true;
          try {
            var kr = await sb.rpc("ludo_kick_player", { p_game_id: g.id, p_user_id: p.user_id });
            if (kr.error) throw kr.error;
            if (!kr.data || kr.data.ok !== true) throw new Error((kr.data && kr.data.error) || "kick_failed");
            toast(t("player_removed"), "success");
            ludoReloadGame(g.id);
          } catch (e) { toast(errMsg(e), "error"); kb.disabled = false; }
          finally { ludoBusy = false; }
        });
        row.appendChild(kb);
      }
      list.appendChild(row);
    });
    var amPlayer = (g.state.players || []).some(function (p) { return p.user_id === state.me.id; });
    // আমন্ত্রণ শুধু খেলোয়াড়দের জন্য (দর্শকের নয়)
    document.querySelector(".ludo-invite-row").classList.toggle("hidden", !amPlayer);
    var sel = $("ludoInviteSelect");
    var prevSel = sel.value;
    var gen = ++ludoInviteGen;
    sel.innerHTML = "";
    var inGame = {};
    (g.state.players || []).forEach(function (p) { inGame[p.user_id] = true; });
    var friendIds = Array.from(state.friends || []).filter(function (fid) {
      return !inGame[fid] && !ludoInvited[fid] && !isBlockedEither(fid);
    });
    $("ludoInviteBtn").disabled = true;
    if (friendIds.length && amPlayer) {
      fetchProfilesByIds(friendIds).then(function (map) {
        if (gen !== ludoInviteGen || !ludoGame || ludoGame.id !== g.id) return;
        friendIds.forEach(function (fid) {
          var p = map[fid];
          if (!p || p.is_banned) return;
          var opt = document.createElement("option");
          opt.value = fid;
          opt.textContent = p.name;
          sel.appendChild(opt);
        });
        if (prevSel && sel.querySelector('option[value="' + prevSel + '"]')) sel.value = prevSel;
        $("ludoInviteBtn").disabled = sel.options.length === 0;
      }).catch(function () {
        if (gen === ludoInviteGen) $("ludoInviteBtn").disabled = true;
      });
    }
    $("ludoStartBtn").classList.toggle("hidden", !isHost);
    $("ludoStartBtn").disabled = (g.state.players || []).length < 2;
    $("ludoJoinRoomBtn").classList.toggle("hidden", amPlayer);
    $("ludoLeaveBtn").classList.toggle("hidden", isHost || !amPlayer);
    $("ludoCancelBtn").classList.toggle("hidden", !isHost);
  }
  $("ludoInviteBtn").addEventListener("click", async function () {
    var g = ludoGame;
    if (!g || ludoBusy) return;
    var fid = $("ludoInviteSelect").value;
    if (!fid) { toast(t("no_friends_to_invite"), "error"); return; }
    ludoBusy = true;
    var btn = this; btn.disabled = true;
    try {
      var sent = await notify(fid, "ludo_invite", null, "ludo:" + g.id);
      if (!sent) { toast(t("invite_failed"), "error"); return; }
      ludoInvited[fid] = true;
      toast(t("invite_sent"), "success");
      paintLudoWaiting();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { ludoBusy = false; }
  });
  $("ludoJoinRoomBtn").addEventListener("click", async function () {
    var g = ludoGame;
    if (!g) return;
    await ludoJoinGame(g.id);
  });
  $("ludoStartBtn").addEventListener("click", async function () {
    var g = ludoGame;
    if (!g) return;
    var btn = this; btn.disabled = true;
    try {
      var r = await sb.rpc("ludo_start_game", { p_game_id: g.id });
      if (r.error) throw r.error;
      if (!r.data || r.data.ok !== true) {
        if (r.data && r.data.error === "need_two_players") toast(t("players_needed"), "error");
        else toast(t("ludo_move_failed"), "error");
        return;
      }
      toast(t("game_started"));
      ludoReloadGame(g.id);
      return; // সফল হলে বাটন বন্ধই থাকে (paint লুকিয়ে দেবে)
    } catch (e) { toast(errMsg(e), "error"); }
    btn.disabled = false;
  });
  $("ludoLeaveBtn").addEventListener("click", async function () { ludoLeaveCurrent(false); });
  $("ludoPlayingLeaveBtn").addEventListener("click", async function () { ludoLeaveCurrent(false); });
  $("ludoCancelBtn").addEventListener("click", async function () { ludoLeaveCurrent(true); });
  $("ludoOverLeaveBtn").addEventListener("click", function () { navTo("ludo"); });
  async function ludoLeaveCurrent(isCancel) {
    var g = ludoGame;
    if (!g) { navTo("ludo"); return; }
    if (ludoBusy) return;
    if (isCancel) {
      if (!confirm(t("confirm_cancel_room"))) return;
      ludoBusy = true;
      try {
        var del = await sb.from("ludo_games").delete().eq("id", g.id).select("id");
        if (del.error) throw del.error;
        if (!del.data || !del.data.length) throw new Error(t("ludo_move_failed"));
        toast(t("game_cancelled"));
        navTo("ludo");
      } catch (e) { toast(errMsg(e), "error"); }
      finally { ludoBusy = false; }
      return;
    }
    if (g.status === "playing" && !confirm(t("confirm_leave_game"))) return;
    ludoBusy = true;
    try {
      var r = await sb.rpc("ludo_leave_game", { p_game_id: g.id });
      if (r.error) throw r.error;
      if (!r.data || r.data.ok !== true) throw new Error((r.data && r.data.error) || "leave_failed");
      toast(t("left_game"));
      navTo("ludo");
    } catch (e) { toast(errMsg(e), "error"); }
    finally { ludoBusy = false; }
  }
  $("ludoRematchBtn").addEventListener("click", async function () {
    var g = ludoGame;
    if (!g) return;
    var btn = this; btn.disabled = true;
    try {
      var others = (g.state.players || [])
        .map(function (p) { return p.user_id; })
        .filter(function (uid) { return uid !== state.me.id; });
      var ins = await sb.from("ludo_games").insert({
        host_id: state.me.id, status: "waiting", max_players: g.max_players,
      }).select("*").single();
      if (ins.error) throw ins.error;
      if (!ins.data || !ins.data.id) throw new Error("Room was not created");
      var jr = await sb.rpc("ludo_join_game", { p_game_id: ins.data.id });
      if (jr.error || !jr.data || jr.data.ok !== true) {
        toast(t("ludo_move_failed"), "error");
      }
      for (var i = 0; i < others.length; i++) {
        try { await notify(others[i], "ludo_invite", null, "ludo:" + ins.data.id); } catch (e) { /* best-effort */ }
      }
      toast(t("room_created"));
      navTo("ludogame", ins.data.id);
    } catch (e) { toast(errMsg(e), "error"); }
    finally { btn.disabled = false; }
  });

  async function loadSinglePost(postId) {
    var wrap = $("singlePostWrap");
    releaseFeedVideos(wrap);
    wrap.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("posts").select(POST_SELECT).eq("id", postId).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) {
        wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">' + icon("search", 48) + '</div><h3>Post not found</h3><p>It may have been deleted.</p></div>';
        return;
      }
      var p = (await enrichPosts([normalizePost(r.data)]))[0];
      if (!canViewPost(p)) {
        wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">' + icon("lock", 48) + '</div><h3>This post isn\'t available</h3><p>The author may have limited who can see it.</p></div>';
        return;
      }
      wrap.innerHTML = "";
      var card = postCard(p);
      wrap.appendChild(card);
      toggleComments(card, true);
    } catch (e) {
      wrap.innerHTML = '<div class="empty-state"><h3>Could not load</h3><p>' + esc(errMsg(e)) + "</p></div>";
    }
  }

  // অডিয়েন্স আইকন: public = গ্লোব, friends = বন্ধু, only_me = তালা
  function audienceIconName(v) {
    return v === "friends" ? "friends" : (v === "only_me" ? "lock" : "globe");
  }
  function postSubHtml(p) {
    var html = esc(timeAgo(p.created_at)) + " · " + icon(audienceIconName(p.visibility), 12);
    if (p.is_edited) html += ' · <span class="edited-mark">Edited</span>';
    if (p.page) html += " · Page";
    if (p.group) html += ' · <span class="group-link" data-group-link="' + p.group.id + '">' + esc(p.group.name) + "</span>";
    return html;
  }
  // হেডলাইনের বাড়তি অংশ (FB-ধাঁচে): — with <নাম> · feeling … · at …
  function postHeadlineSuffixHtml(p) {
    var segs = [];
    var tags = (p.taggedProfiles || []).filter(function (t) { return t && t.id !== p.user_id; });
    if (tags.length) {
      var names = tags.slice(0, 2).map(function (t) {
        return '<span class="tag-link" data-tag-profile="' + t.id + '">' + esc(t.name || "User") + "</span>";
      }).join(" and ");
      if (tags.length > 2) names += " and " + (tags.length - 2) + " others";
      segs.push("with " + names);
    }
    if (p.feeling) segs.push(esc(p.feeling));
    if (p.location) segs.push("at " + esc(p.location));
    if (!segs.length) return "";
    return ' <span class="post-headline-extra">— ' + segs.join(" · ") + "</span>";
  }
  // শেয়ার করা আসল পোস্টের ভেতরের কার্ড (অথবা unavailable বার্তা)
  function sharedEmbedHtml(p) {
    var orig = p.shared;
    if (!orig || !canViewPost(orig)) {
      return '<div class="shared-embed unavailable">This post is no longer available.</div>';
    }
    var oa = orig.author || { name: "User", username: "", avatar_url: null };
    var inner = '<div class="shared-embed" data-shared-embed="' + orig.id + '">' +
      '<button type="button" class="shared-embed-head">' + avatarHTML(oa) +
      '<span><span class="post-author-name">' + nameHtml(oa) + "</span><br>" +
      '<span class="post-sub">' + esc(timeAgo(orig.created_at)) + " · " + icon(audienceIconName(orig.visibility), 12) + "</span></span></button>";
    if (orig.anon_question) inner += '<div class="qa-card"><div class="qa-q-label">' + icon("help", 14) + "<span>" + esc(t("ask_q_label")) + '</span></div><div class="qa-q-text">' + esc(orig.anon_question.question || "") + "</div></div>";
    if (orig.content && orig.bg_color && !orig.image_url && !orig.video_url && !orig.audio_url) {
      inner += '<div class="post-bg-block" style="background:' + esc(orig.bg_color) + '">' + richTextHtml(orig.content) + "</div>";
    } else if (orig.content) inner += '<div class="post-content">' + richTextHtml(orig.content) + "</div>";
    var ogal = (orig.images && orig.images.length) ? orig.images : (orig.image_url ? [orig.image_url] : []);
    if (ogal.length === 1) inner += '<img class="post-image" src="' + esc(ogal[0]) + '" alt="Post photo" loading="lazy" data-lightbox="' + esc(ogal[0]) + '">';
    else if (ogal.length > 1) {
      inner += '<div class="post-gallery ' + ("pg-" + Math.min(ogal.length, 4)) + '">' + ogal.slice(0, 4).map(function (u, i) {
        return '<div class="pg-cell"><img src="' + esc(u) + '" alt="Post photo ' + (i + 1) + '" loading="lazy" data-lightbox="' + esc(u) + '">' +
          (i === 3 && ogal.length > 4 ? '<span class="pg-more">+' + (ogal.length - 4) + "</span>" : "") + "</div>";
      }).join("") + "</div>";
    }
    if (orig.video_url) inner += '<video class="post-video" src="' + esc(orig.video_url) + '" controls preload="metadata" playsinline></video>';
    if (orig.audio_url) inner += '<div class="post-audio-wrap"><span class="post-audio-ic">' + icon("mic", 18) + '</span><audio class="post-audio" src="' + esc(orig.audio_url) + '" controls preload="metadata"></audio>' + (orig.audio_duration != null ? '<span class="post-audio-dur">' + esc(fmtRecTime(orig.audio_duration * 1000)) + '</span>' : '') + '</div>';
    if (orig.is_poll && orig.pollOptions && orig.pollOptions.length) inner += '<div data-embed-poll="' + orig.id + '"></div>';
    inner += '<div class="shared-embed-stats">' + reactionSummaryHtml(orig.reactionCounts, orig.likeCount) +
      '<span>' + esc(countsText(orig)) + "</span></div></div>";
    return inner;
  }

  // ---------------- গ্লোবাল ভিডিও সাউন্ড (সব ভিডিওতে একটাই সেটিং) ----------------
  // একবার যেকোনো ভিডিওতে unmute করলেই সব ভিডিওতে শব্দ চালু থাকে (এবং উল্টোটাও);
  // পছন্দ localStorage-এ থাকে — পেজ বদলালেও মনে থাকে। চ্যাটের ভিডিও মেসেজ ও
  // কলের ভিডিও এই ব্যবস্থার বাইরে (সেগুলো ব্যবহারকারীর নিজের ট্যাপে চলে)।
  var soundOn = false;
  try { soundOn = localStorage.getItem("ds_sound_on") === "1"; } catch (e) { /* noop */ }

  function setSoundOn(on) {
    soundOn = !!on;
    try { localStorage.setItem("ds_sound_on", soundOn ? "1" : "0"); } catch (e) { /* noop */ }
    document.querySelectorAll("video[data-sound-managed]").forEach(function (v) {
      v.muted = !soundOn;
      if (soundOn && !v.paused) { try { v.volume = 1; } catch (e) { /* noop */ } }
    });
    paintReelMuteBtns();
  }
  // ভিডিওটিকে গ্লোবাল সাউন্ড ব্যবস্থায় জুড়ি: বর্তমান সেটিং প্রয়োগ +
  // নেটিভ কন্ট্রোলে ব্যবহারকারী mute/unmute বদলালে গ্লোবাল সেটিংও বদলে যায়।
  // (প্রোগ্রাম দিয়ে বসানো অবস্থা গ্লোবালের সঙ্গে মিলে যায় বলে volumechange
  // সেখানে no-op — ফিডব্যাক লুপ হয় না। ফলব্যাক-মিউটের জন্য _ignoreVc কাউন্টার।)
  function wireSoundSync(v) {
    if (!v || v.hasAttribute("data-sound-managed")) { if (v) v.muted = !soundOn; return; }
    v.setAttribute("data-sound-managed", "");
    v.muted = !soundOn;
    v.addEventListener("volumechange", function () {
      if (v._ignoreVc > 0) { v._ignoreVc--; return; }
      var on = !v.muted && v.volume > 0;
      if (on !== soundOn) setSoundOn(on);
    });
  }
  // অটোপ্লে: শব্দ চালু থাকলে শব্দসহ চালানোর চেষ্টা; ব্রাউজার আটকালে শুধু এই
  // ভিডিওটুকু নিঃশব্দে চালাই — সংরক্ষিত পছন্দ বদলাই না।
  function playVideoSmart(v) {
    if (!v) return;
    v.muted = !soundOn;
    var pr = v.play();
    if (pr && pr.catch) {
      pr.catch(function () {
        if (!v.muted) {
          v._ignoreVc = (v._ignoreVc || 0) + 1;
          v.muted = true;
          var pr2 = v.play();
          if (pr2 && pr2.catch) pr2.catch(function () { /* noop */ });
        }
      });
    }
  }

  // ফিড/প্রোফাইল ভিডিও: ≥৫০% দেখা গেলে অটোপ্লে, সরে গেলে পজ (FB-ধাঁচে)।
  // একসাথে একটাই চলে; ব্যবহারকারী নিজে পজ করলে স্ক্রলে আবার চালু হয় না।
  var feedVideoObserver = null;
  var currentAutoVideo = null;
  function observeFeedVideo(vid) {
    if (!vid || !("IntersectionObserver" in window)) return;
    wireSoundSync(vid);
    if (!vid._manualPauseWired) {
      vid._manualPauseWired = true;
      vid.addEventListener("pause", function () {
        if (vid._autoPausing) { vid._autoPausing = false; return; }
        if (!vid.ended) vid._userPaused = true;
      });
      vid.addEventListener("play", function () {
        vid._userPaused = false;
        if (currentAutoVideo && currentAutoVideo !== vid && !currentAutoVideo.paused) {
          currentAutoVideo._autoPausing = true;
          try { currentAutoVideo.pause(); } catch (e) { /* noop */ }
        }
        currentAutoVideo = vid;
      });
    }
    if (!feedVideoObserver) {
      feedVideoObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          var v = en.target;
          if (en.intersectionRatio >= 0.5) {
            if (!v._userPaused) playVideoSmart(v);
          } else {
            v._autoPausing = true;
            try { v.pause(); } catch (e) { /* noop */ }
            if (currentAutoVideo === v) currentAutoVideo = null;
          }
        });
      }, { threshold: [0, 0.5, 1] });
    }
    feedVideoObserver.observe(vid);
  }
  // তালিকা ফের আঁকার আগে পুরনো ভিডিও ছাড়ি: পজ + src খালি + unobserve
  // (ghost-audio ও মেমরি লিক রোধ)
  function releaseFeedVideos(container) {
    if (!container) return;
    container.querySelectorAll("video").forEach(function (v) {
      v._autoPausing = true;
      try { v.pause(); } catch (e) { /* noop */ }
      if (feedVideoObserver) { try { feedVideoObserver.unobserve(v); } catch (e) { /* noop */ } }
      if (currentAutoVideo === v) currentAutoVideo = null;
    });
  }
  // ট্যাব লুকালে সব অটো-ভিডিও পজ (পেছনে শব্দ চলবে না)
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) return;
    document.querySelectorAll("video[data-sound-managed]").forEach(function (v) {
      if (!v.paused) { v._autoPausing = true; try { v.pause(); } catch (e) { /* noop */ } }
    });
  });

  // ---------------- পোল (ভোট) ----------------
  // পোলের গণনা: প্রতি অপশনে ভোট, মোট, আমার ভোট
  function pollTallies(p) {
    var counts = {}, total = 0, mine = null;
    (p.pollVotes || []).forEach(function (v) {
      counts[v.option_id] = (counts[v.option_id] || 0) + 1;
      total++;
      if (v.user_id === state.me.id) mine = v.option_id;
    });
    return { counts: counts, total: total, mine: mine };
  }
  // পোল ব্লক আঁকি (ভোট দেওয়ার আগে শুধু অপশন; ভোটের পরে বার + শতাংশ)
  function pollBlock(p) {
    var block = el("div", "poll-block");
    block.setAttribute("data-poll", p.id);
    paintPollBlock(p, block);
    return block;
  }
  function paintPollBlock(p, block) {
    var t = pollTallies(p);
    block.innerHTML = "";
    p.pollOptions.forEach(function (o) {
      var c = t.counts[o.id] || 0;
      var pct = t.total ? Math.round((c / t.total) * 100) : 0;
      var btn = el("button", "poll-opt" + (t.mine === o.id ? " voted" : ""));
      btn.type = "button";
      if (t.mine) {
        // ভোট দেওয়া হয়ে গেছে — বার + শতাংশ দেখাই, আবার ট্যাপে ভোট বদলানো যায়
        btn.innerHTML = '<span class="poll-bar" style="width:' + pct + '%"></span>' +
          '<span class="poll-label">' + esc(o.text) + "</span>" +
          '<span class="poll-pct">' + bn(pct) + "%</span>";
        btn.title = "Tap to change your vote";
      } else {
        btn.innerHTML = '<span class="poll-label">' + esc(o.text) + "</span>";
        btn.title = "Tap to vote";
      }
      btn.addEventListener("click", function () { castPollVote(p, o.id, block); });
      block.appendChild(btn);
    });
    var foot = el("div", "poll-total");
    foot.textContent = bn(t.total) + (t.total === 1 ? " vote" : " votes") +
      (t.mine ? " · You voted" : "");
    block.appendChild(foot);
  }
  // ভোট দিই (প্রথমবার insert, বদলাতে update — unique (post_id, user_id) তাই
  // এক ব্যবহারকারীর একটি পোলে একটি ভোটই থাকে); আশাবাদী UI, ব্যর্থতায় rollback
  async function castPollVote(p, optionId, block) {
    if (!state.me || block._voting) return;
    block._voting = true;
    var before = pollTallies(p);
    if (before.mine === optionId) return; // একই অপশনে আবার — কিছু করার নেই
    var hadVote = !!before.mine;
    p.pollVotes = (p.pollVotes || []).filter(function (v) { return v.user_id !== state.me.id; });
    p.pollVotes.push({ user_id: state.me.id, option_id: optionId });
    paintPollBlock(p, block);
    block.querySelectorAll(".poll-opt").forEach(function (b) { b.disabled = true; });
    try {
      var res;
      if (hadVote) {
        res = await sb.from("poll_votes").update({ option_id: optionId })
          .eq("post_id", p.id).eq("user_id", state.me.id);
      } else {
        res = await sb.from("poll_votes").insert({ post_id: p.id, option_id: optionId, user_id: state.me.id });
      }
      if (res.error) throw res.error;
    } catch (e) {
      // rollback — আগের ভোট-অবস্থা ফিরিয়ে আনি
      p.pollVotes = (p.pollVotes || []).filter(function (v) { return v.user_id !== state.me.id; });
      if (before.mine) p.pollVotes.push({ user_id: state.me.id, option_id: before.mine });
      paintPollBlock(p, block);
      toast("Couldn't save your vote: " + errMsg(e), "error");
    } finally {
      block._voting = false;
      block.querySelectorAll(".poll-opt").forEach(function (b) { b.disabled = false; });
    }
  }

  function postCard(p) {
    if (canViewPost(p)) collectHashtags(p.content || ""); // B9: শুধু দৃশ্যমান পোস্টের ট্যাগ
    var card = el("div", "card post-card");
    card.setAttribute("data-post-id", p.id);
    card._post = p;
    var mine = p.user_id === state.me.id;
    // পোস্ট-কার্ড রেন্ডার হলেই ভিউ লিখি (v46; নিজের পোস্ট বাদ — logPostView-এই ছাঁকা হয়)
    logPostView(p);
    // পেজের পোস্ট: লেখক হিসেবে পেজই দেখায় (প্রোফাইল নয়) — FB-ধাঁচে
    var isPagePost = !!p.page;
    var canDeletePagePost = !!(p.page_id && state.myPageAdminIds && state.myPageAdminIds.has(p.page_id));
    var author = isPagePost
      ? { name: p.page.name, username: p.page.category || "", avatar_url: p.page.avatar_url || null, verified: false }
      : (p.author || { name: "User", username: "", avatar_url: null });

    var head = el("div", "post-head");
    var authorBtn = el("button", "post-author");
    authorBtn.innerHTML = avatarHTML(author) +
      '<span><span class="post-author-name">' + nameHtml(author) + postHeadlineSuffixHtml(p) + "</span><br>" +
      '<span class="post-sub" data-post-sub>' + postSubHtml(p) + "</span></span>";
    authorBtn.addEventListener("click", function () {
      if (isPagePost) navTo("page", p.page.id);
      else navTo("profile", p.user_id);
    });
    // গ্রুপের নামে আলাদা ক্লিক — গ্রুপের পেজে যায়
    authorBtn.querySelectorAll("[data-group-link]").forEach(function (gl) {
      gl.addEventListener("click", function (ev) {
        ev.stopPropagation();
        navTo("group", gl.getAttribute("data-group-link"));
      });
    });
    // ট্যাগ করা নামে আলাদা ক্লিক — লেখকের প্রোফাইলে না গিয়ে ট্যাগ হওয়া জনের প্রোফাইলে
    authorBtn.querySelectorAll("[data-tag-profile]").forEach(function (tl) {
      tl.addEventListener("click", function (ev) {
        ev.stopPropagation();
        navTo("profile", tl.getAttribute("data-tag-profile"));
      });
    });
    head.appendChild(authorBtn);

    var menu = el("div", "post-menu");
    var menuBtn = el("button", "post-menu-btn");
    menuBtn.innerHTML = icon("dots", 20);
    var menuList = el("div", "post-menu-list hidden");
    if (mine) {
      var editItem = el("button");
      editItem.innerHTML = icon("edit", 18) + " Edit post";
      editItem.addEventListener("click", function () { menuList.classList.add("hidden"); openEditPost(p, card); });
      menuList.appendChild(editItem);
    }
    // পিন করা — শুধু নিজের ব্যক্তিগত পোস্টে (পেজ/গ্রুপের পোস্টে নয়, v8.11)
    if (mine && !p.page_id && !p.group_id) {
      var pinItem = el("button");
      var paintPinItem = function () {
        pinItem.innerHTML = icon("pushpin", 18) + " " + (p.is_pinned ? t("unpin_post") : t("pin_post"));
      };
      paintPinItem();
      pinItem.addEventListener("click", function () {
        menuList.classList.add("hidden");
        pinItem.disabled = true;
        togglePinPost(p, card).then(function () { pinItem.disabled = false; paintPinItem(); },
          function () { pinItem.disabled = false; });
      });
      menuList.appendChild(pinItem);
    }
    var saveItem = el("button");
    saveItem.setAttribute("data-save-menu", "");
    saveItem.innerHTML = icon(state.savedPosts.has(p.id) ? "bookmarkFill" : "bookmark", 18) +
      (state.savedPosts.has(p.id) ? " Unsave post" : " Save post");
    saveItem.addEventListener("click", function () {
      menuList.classList.add("hidden");
      var b = card.querySelector("[data-save-btn]");
      if (!b) return;
      toggleSave(p, b).then(function () {
        var on = state.savedPosts.has(p.id);
        saveItem.innerHTML = icon(on ? "bookmarkFill" : "bookmark", 18) + (on ? " Unsave post" : " Save post");
      });
    });
    menuList.appendChild(saveItem);
    var shareItem = el("button");
    shareItem.innerHTML = icon("link", 18) + " Copy link";
    shareItem.addEventListener("click", function () { sharePost(p.id); menuList.classList.add("hidden"); });
    menuList.appendChild(shareItem);
    if (p.content) {
      var copyItem = el("button");
      copyItem.innerHTML = icon("copy", 18) + " " + t("copy_text");
      copyItem.addEventListener("click", function () { menuList.classList.add("hidden"); copyPostText(p); });
      menuList.appendChild(copyItem);
    }
    if (p.image_url) {
      var dlItem = el("button");
      dlItem.innerHTML = icon("download", 18) + " " + t("download_photo");
      dlItem.addEventListener("click", function () { menuList.classList.add("hidden"); downloadPostPhoto(p.image_url); });
      menuList.appendChild(dlItem);
    }
    if (!mine) {
      var hideItem = el("button");
      hideItem.innerHTML = icon("eyeOff", 18) + " Hide post";
      hideItem.addEventListener("click", function () { menuList.classList.add("hidden"); hidePost(p.id, card); });
      menuList.appendChild(hideItem);
      var reportItem = el("button");
      reportItem.innerHTML = icon("flag", 18) + " Report post";
      reportItem.addEventListener("click", function () { menuList.classList.add("hidden"); openReport(p); });
      menuList.appendChild(reportItem);
    }
    if (mine || canDeletePagePost) {
      var delItem = el("button", "danger");
      delItem.innerHTML = icon("trash", 18) + " Delete post";
      delItem.addEventListener("click", function () {
        menuList.classList.add("hidden");
        delItem.disabled = true;
        deletePost(p.id, card).then(
          function () { delItem.disabled = false; },
          function () { delItem.disabled = false; });
      });
      menuList.appendChild(delItem);
    }
    menuBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      togglePopover(menuList, menuBtn);
    });
    menu.appendChild(menuBtn); menu.appendChild(menuList);
    head.appendChild(menu);
    card.appendChild(head);

    // পিন করা পোস্ট — প্রোফাইলের উপরে থাকে (v8.11)
    if (p.is_pinned) {
      var pinLabel = el("div", "pinned-label");
      pinLabel.setAttribute("data-pinned-label", "");
      pinLabel.innerHTML = icon("pushpin", 14) + "<span>" + esc(t("pinned")) + "</span>";
      card.appendChild(pinLabel);
    }

    // বেনামে প্রশ্নের উত্তর পোস্ট (v8.24) — উপরে প্রশ্নের কার্ড, নিচে উত্তর
    if (p.anon_question) {
      var qa = el("div", "qa-card");
      qa.setAttribute("data-qa-card", "");
      qa.innerHTML = '<div class="qa-q-label">' + icon("help", 14) + "<span>" + esc(t("ask_q_label")) + "</span></div>" +
        '<div class="qa-q-text">' + esc(p.anon_question.question || "") + "</div>";
      card.appendChild(qa);
    }

    if (p.content && p.bg_color && !p.image_url && !p.video_url && !p.audio_url) {
      // রঙিন ব্যাকগ্রাউন্ড পোস্ট — FB-ধাঁচে বড় গাঢ় লেখা রঙিন ব্লকে
      var bgBlock = el("div", "post-bg-block");
      bgBlock.style.background = p.bg_color;
      bgBlock.setAttribute("data-post-content", "");
      setCollapsibleText(bgBlock, p.content, 450);
      card.appendChild(bgBlock);
    } else if (p.content) {
      var body = el("div", "post-content");
      body.setAttribute("data-post-content", "");
      setCollapsibleText(body, p.content, 450);
      card.appendChild(body);
    }
    // মাল্টি-ছবি (v8.3): ১টি হলে আগের মতো একক ছবি, ২+ হলে গ্যালারি গ্রিড
    var gallery = (p.images && p.images.length) ? p.images
      : (p.image_url ? [p.image_url] : []);
    if (gallery.length === 1) {
      var img = el("img", "post-image");
      img.src = gallery[0]; img.alt = "Post photo"; img.loading = "lazy";
      img.addEventListener("click", function () { openLightbox(gallery[0]); });
      card.appendChild(img);
    } else if (gallery.length > 1) {
      var g = el("div", "post-gallery pg-" + Math.min(gallery.length, 4));
      gallery.slice(0, 4).forEach(function (u, i) {
        var cell = el("div", "pg-cell");
        var gim = el("img");
        gim.src = u; gim.alt = "Post photo " + (i + 1); gim.loading = "lazy";
        cell.appendChild(gim);
        if (i === 3 && gallery.length > 4) {
          var more = el("span", "pg-more");
          more.textContent = "+" + (gallery.length - 4);
          cell.appendChild(more);
        }
        cell.addEventListener("click", function () { openLightbox(gallery, i); });
        g.appendChild(cell);
      });
      card.appendChild(g);
    }
    if (p.video_url) {
      var vid = el("video", "post-video");
      vid.src = p.video_url;
      vid.controls = true;
      vid.preload = "metadata";
      vid.setAttribute("playsinline", "");
      card.appendChild(vid);
      observeFeedVideo(vid);
    }
    if (p.audio_url) {
      // ভয়েস পোস্ট (v35): আসল অডিও প্লেয়ার কার্ড
      var aw = el("div", "post-audio-wrap");
      var aic = el("span", "post-audio-ic");
      aic.innerHTML = icon("mic", 18);
      aw.appendChild(aic);
      var aud = el("audio", "post-audio");
      aud.src = p.audio_url;
      aud.controls = true;
      aud.preload = "metadata";
      aw.appendChild(aud);
      if (p.audio_duration != null) {
        var adur = el("span", "post-audio-dur");
        adur.textContent = fmtRecTime(p.audio_duration * 1000);
        aw.appendChild(adur);
      }
      card.appendChild(aw);
    }
    if (p.shared_post_id) {
      var embedWrap = el("div");
      embedWrap.innerHTML = sharedEmbedHtml(p);
      var embedNode = embedWrap.firstChild;
      var embedHead = embedNode.querySelector(".shared-embed-head");
      if (embedHead && p.shared) {
        embedHead.addEventListener("click", function () {
          if (p.shared.page) navTo("page", p.shared.page.id);
          else navTo("profile", p.shared.user_id);
        });
      }
      var embedPoll = embedNode.querySelector("[data-embed-poll]");
      if (embedPoll && p.shared) embedPoll.appendChild(pollBlock(p.shared));
      var embedImg = embedNode.querySelector("[data-lightbox]");
      if (embedImg) embedImg.addEventListener("click", function () { openLightbox(embedImg.getAttribute("data-lightbox")); });
      card.appendChild(embedNode);
      var embedVid = embedNode.querySelector("video.post-video");
      if (embedVid) observeFeedVideo(embedVid);
    }

    if (p.is_poll && p.pollOptions.length) {
      card.appendChild(pollBlock(p));
    }

    var stats = el("div", "post-stats");
    stats.setAttribute("data-stats", "");
    var reactStat = el("button", "react-stat");
    reactStat.setAttribute("data-react-stat", "");
    paintReactStat(p, reactStat);
    reactStat.addEventListener("click", function () {
      if (p.likeCount > 0) openReactors("post", p.id);
    });
    var counts = el("span", "post-counts");
    counts.setAttribute("data-counts", "");
    paintCounts(p, counts);
    var viewStat = el("span", "post-view-stat");
    viewStat.setAttribute("data-view-stat", "");
    paintViewStat(p, viewStat);
    stats.appendChild(reactStat); stats.appendChild(viewStat); stats.appendChild(counts);
    stats.classList.toggle("hidden", p.likeCount === 0 && !countsText(p) && !(mine && p.viewCount > 0));
    card.appendChild(stats);

    var actions = el("div", "post-actions");
    var likeBtn = el("button", "post-action");
    likeBtn.setAttribute("data-like-btn", "");
    paintReactionButton(likeBtn, p.myReaction, 20);
    attachReactionPress(likeBtn, {
      onToggle: function () { setPostReaction(p, p.myReaction ? null : "like", card, likeBtn); },
      onPick: function (type) { setPostReaction(p, type, card, likeBtn); },
    });
    var cmtBtn = el("button", "post-action");
    cmtBtn.setAttribute("data-act-label", "comment");
    cmtBtn.innerHTML = icon("comment", 20) + "<span>" + t("comment") + "</span>";
    cmtBtn.addEventListener("click", function () { toggleComments(card); });
    var shareBtn = el("button", "post-action");
    shareBtn.setAttribute("data-act-label", "share");
    shareBtn.innerHTML = icon("share", 20) + "<span>" + t("share") + "</span>";
    shareBtn.addEventListener("click", function () { openShareSheet(p); });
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

  // রিঅ্যাকশন বাটনের চেহারা: Like হলে ভেক্টর থাম্ব (FB-ধাঁচে), অন্য রিঅ্যাকশনে
  // আসল ইমোজি গ্লিফ + রঙিন নাম (FB মোবাইলের মতো)
  function paintReactionButton(btn, myType, size) {
    if (myType) {
      var m = reactionMeta(myType);
      var glyph = myType === "like"
        ? reactionSvg("like", size || 20)
        : reactionEmojiHtml(myType, Math.round((size || 20) * 0.95));
      btn.innerHTML = glyph + "<span>" + m.label + "</span>";
      btn.style.color = m.color;
      btn.classList.add("reacted");
    } else {
      btn.innerHTML = icon("like", size || 20) + "<span>" + t("like") + "</span>";
      btn.style.color = "";
      btn.classList.remove("reacted");
    }
  }

  // পোস্টে আমার রিঅ্যাকশন সেট/বদল/তুলে নিই (newType null = সরিয়ে ফেলি)
  var reactionBusy = {}; // postId/commentId -> true (B3: সমান্তরাল রিঅ্যাকশন রেস আটকাই)
  async function setPostReaction(p, newType, card, btn) {
    var prevType = p.myReaction;
    if (prevType === newType) return;
    if (reactionBusy["p:" + p.id]) return;
    reactionBusy["p:" + p.id] = true;
    if (btn) btn.disabled = true;
    if (prevType) { p.reactionCounts[prevType] = Math.max(0, (p.reactionCounts[prevType] || 0) - 1); p.likeCount = Math.max(0, p.likeCount - 1); }
    if (newType) { p.reactionCounts[newType] = (p.reactionCounts[newType] || 0) + 1; p.likeCount++; }
    p.myReaction = newType;
    p.likedByMe = !!newType;
    paintPostReaction(card, p);
    try {
      if (newType) {
        var up = await sb.from("likes").upsert(
          { post_id: p.id, user_id: state.me.id, type: newType },
          { onConflict: "post_id,user_id" }
        );
        if (up.error) throw up.error;
      } else {
        var d = await sb.from("likes").delete().eq("post_id", p.id).eq("user_id", state.me.id).select("post_id");
        if (d.error) throw d.error;
        if (!d.data || !d.data.length) throw new Error("Reaction could not be removed");
      }
      if (newType && !prevType) await notify(p.user_id, "like", p.id, newType);
    } catch (e) {
      if (newType) { p.reactionCounts[newType] = Math.max(0, (p.reactionCounts[newType] || 0) - 1); p.likeCount = Math.max(0, p.likeCount - 1); }
      if (prevType) { p.reactionCounts[prevType] = (p.reactionCounts[prevType] || 0) + 1; p.likeCount++; }
      p.myReaction = prevType;
      p.likedByMe = !!prevType;
      paintPostReaction(card, p);
      toast(errMsg(e), "error");
    }
    delete reactionBusy["p:" + p.id];
    if (btn) btn.disabled = false;
  }
  function paintPostReaction(card, p) {
    if (!card) return;
    var btn = card.querySelector("[data-like-btn]");
    if (btn) paintReactionButton(btn, p.myReaction, 20);
    var stat = card.querySelector("[data-react-stat]");
    if (stat) paintReactStat(p, stat);
    refreshStatsVisibility(card);
  }

  // কে কে রিঅ্যাকশন দিল — তালিকার মোডাল
  var reactorsSeq = 0;
  async function openReactors(kind, id) {
    var seq = ++reactorsSeq;
    var list = $("reactorsList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    $("reactorsModal").classList.remove("hidden");
    try {
      var rows;
      if (kind === "post") {
        var r1 = await sb.from("likes")
          .select("type, created_at, profiles!likes_user_id_fkey ( id, name, username, avatar_url, verified )")
          .eq("post_id", id).order("created_at", { ascending: false }).limit(200);
        if (r1.error) throw r1.error;
        rows = r1.data || [];
      } else {
        var r2 = await sb.from("comment_likes")
          .select("type, created_at, profiles!comment_likes_user_id_fkey ( id, name, username, avatar_url, verified )")
          .eq("comment_id", id).order("created_at", { ascending: false }).limit(200);
        if (r2.error) throw r2.error;
        rows = r2.data || [];
      }
      list.innerHTML = "";
      if (!rows.length) {
        list.innerHTML = '<div class="empty-note">No reactions yet.</div>';
        return;
      }
      rows.forEach(function (x) {
        var prof = x.profiles || { name: "User", username: "", avatar_url: null };
        var row = el("button", "menu-user-row reactor-row");
        row.innerHTML = avatarHTML(prof) +
          '<span class="menu-user-meta"><b>' + nameHtml(prof) + "</b></span>" +
          '<span class="reactor-emoji">' + reactionEmojiHtml(x.type || "like", 22) + "</span>";
        row.addEventListener("click", function () {
          if (!prof.id) return;
          $("reactorsModal").classList.add("hidden");
          navTo("profile", prof.id);
        });
        list.appendChild(row);
      });
      if (rows.length >= 200) {
        var more = el("div", "empty-note", "Showing the latest 200 reactions");
        list.appendChild(more);
      }
    } catch (e) {
      if (seq !== reactorsSeq) return;
      list.innerHTML = '<div class="empty-note">Could not load reactions.</div>';
    }
  }
  $("reactorsCloseBtn").addEventListener("click", function () { $("reactorsModal").classList.add("hidden"); });
  $("reactorsModal").addEventListener("click", function (ev) {
    if (ev.target === this) this.classList.add("hidden");
  });

  // ---------------- ফটো লাইটবক্স ----------------
  var lightboxUrl = null; // বর্তমানে খোলা ছবির URL (ডাউনলোডের জন্য)
  var lightboxUrls = null; // গ্যালারি (v8.3): একাধিক ছবি থাকলে পুরো তালিকা
  var lightboxIdx = 0;
  // url স্ট্রিং হলে একক ছবি; অ্যারে + idx হলে গ্যালারির idx-তম ছবি
  function openLightbox(url, idx) {
    if (Array.isArray(url)) {
      lightboxUrls = url;
      lightboxIdx = Math.max(0, Math.min(idx || 0, url.length - 1));
      lightboxUrl = lightboxUrls[lightboxIdx];
    } else {
      lightboxUrls = null; lightboxIdx = 0;
      lightboxUrl = url;
    }
    if (!lightboxUrl) return;
    paintLightbox();
    $("lightbox").classList.remove("hidden");
  }
  function paintLightbox() {
    var url = lightboxUrls ? lightboxUrls[lightboxIdx] : lightboxUrl;
    lightboxUrl = url;
    $("lightboxImg").src = url;
    var multi = !!lightboxUrls && lightboxUrls.length > 1;
    $("lightboxPrev").classList.toggle("hidden", !multi);
    $("lightboxNext").classList.toggle("hidden", !multi);
    var cnt = $("lightboxCount");
    cnt.classList.toggle("hidden", !multi);
    cnt.textContent = multi ? (lightboxIdx + 1) + " / " + lightboxUrls.length : "";
  }
  function lightboxStep(d) {
    if (!lightboxUrls || lightboxUrls.length < 2) return;
    lightboxIdx = (lightboxIdx + d + lightboxUrls.length) % lightboxUrls.length;
    paintLightbox();
  }
  function closeLightbox() {
    lightboxUrl = null; lightboxUrls = null; lightboxIdx = 0;
    $("lightbox").classList.add("hidden");
    $("lightboxImg").src = "";
  }
  $("lightboxClose").addEventListener("click", function (ev) { ev.stopPropagation(); closeLightbox(); });
  $("lightboxDownload").addEventListener("click", function (ev) { ev.stopPropagation(); downloadPostPhoto(lightboxUrl); });
  $("lightboxPrev").addEventListener("click", function (ev) { ev.stopPropagation(); lightboxStep(-1); });
  $("lightboxNext").addEventListener("click", function (ev) { ev.stopPropagation(); lightboxStep(1); });

  // ছবি ডাউনলোড — fetch → blob → anchor; ব্যর্থ হলে নতুন ট্যাবে খোলে
  async function downloadPostPhoto(url) {
    if (!url) return;
    try {
      var res = await fetch(url);
      if (!res || !res.ok) throw new Error("fetch failed");
      var blob = await res.blob();
      var objUrl = URL.createObjectURL(blob);
      var ext = "jpg";
      try { var m = url.split("?")[0].match(/\.([a-z0-9]{2,5})$/i); if (m) ext = m[1].toLowerCase(); } catch (e) { /* noop */ }
      var a = document.createElement("a");
      a.href = objUrl;
      a.download = "digitalsheba-photo." + ext;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { try { URL.revokeObjectURL(objUrl); } catch (e) { /* noop */ } }, 5000);
      toast(t("photo_downloaded"), "success");
    } catch (e) {
      window.open(url, "_blank");
      toast(t("photo_opened_in_new_tab"), "info");
    }
  }
  // পোস্টের লেখা কপি — Clipboard API, না পারলে পুরনো fallback
  async function copyPostText(p) {
    if (!p || !p.content) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(p.content);
      } else {
        fallbackCopy(p.content);
      }
      toast(t("post_text_copied"), "success");
    } catch (e) {
      try { fallbackCopy(p.content); toast(t("post_text_copied"), "success"); }
      catch (e2) { toast(t("copy_failed"), "error"); }
    }
  }

  $("lightbox").addEventListener("click", function () { closeLightbox(); });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      closeLightbox();
      var wasStoryOpen = !$("storyViewer").classList.contains("hidden");
      closeStoryViewer();
      if (wasStoryOpen) loadStories();
      closeQrModal();
      closeHlPicker();
      closeHlCreate();
      closeAlbumViewer();
      closeAlbumCreate();
      closeAlbumAdd();
      closeAlbumEdit();
      closeDeleteAccountModal();
    } else if ((ev.key === "ArrowLeft" || ev.key === "ArrowRight") &&
        !$("lightbox").classList.contains("hidden")) {
      lightboxStep(ev.key === "ArrowLeft" ? -1 : 1);
    } else if ((ev.key === "ArrowLeft" || ev.key === "ArrowRight") &&
        !$("storyViewer").classList.contains("hidden") &&
        !(document.activeElement && /INPUT|TEXTAREA/.test(document.activeElement.tagName))) {
      if (ev.key === "ArrowLeft") storyBack(); else storyAdvance();
    }
  });

  // ---------------- পোস্ট এডিট ----------------
  var editingPost = null; // { p, card }
  function openEditPost(p, card) {
    editingPost = { p: p, card: card };
    $("editPostText").value = p.content || "";
    $("editPostAudience").value = p.visibility || "public";
    // গ্রুপ/পেজ পোস্টের অডিয়েন্স বদলানো যায় না (সদস্য/ফলোয়ারদের জন্য)
    var audLabel = $("editPostAudience").parentElement;
    if (audLabel) audLabel.classList.toggle("hidden", !!(p.group_id || p.page_id));
    $("editPostModal").classList.remove("hidden");
  }
  function closeEditPost() {
    editingPost = null;
    $("editPostModal").classList.add("hidden");
  }
  $("editPostCloseBtn").addEventListener("click", closeEditPost);
  $("editPostCancelBtn").addEventListener("click", closeEditPost);
  $("editPostModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeEditPost();
  });
  $("editPostForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!editingPost) return;
    var p = editingPost.p, card = editingPost.card;
    var text = $("editPostText").value.trim();
    var vis = (p.group_id || p.page_id) ? (p.visibility || "public") : $("editPostAudience").value;
    var hasMedia = !!(p.image_url || (p.images && p.images.length) || p.video_url || p.audio_url || p.shared_post_id || p.is_poll || p.anon_question);
    if (!text && !hasMedia) { toast("Write something first", "error"); return; }
    var btn = $("editPostSaveBtn");
    btn.disabled = true; btn.textContent = "Saving…";
    (async function () {
      try {
        var r = await sb.from("posts")
          .update({ content: text, visibility: vis, is_edited: true })
          .eq("id", p.id).eq("user_id", state.me.id).select("id");
        if (r.error) throw r.error;
        if (!(r.data && r.data.length)) throw new Error("Post no longer exists");
        p.content = text; p.visibility = vis; p.is_edited = true;
        if (card) {
          var body = card.querySelector("[data-post-content]");
          if (body) setCollapsibleText(body, text, 450);
          else if (text) {
            // আগে টেক্সট ছিল না — হেডারের পর নতুন করে বসাই
            var nb = el("div", "post-content");
            setCollapsibleText(nb, text, 450);
            nb.setAttribute("data-post-content", "");
            var headEl = card.querySelector(".post-head");
            if (headEl && headEl.nextSibling) card.insertBefore(nb, headEl.nextSibling);
            else card.appendChild(nb);
          }
          var sub = card.querySelector("[data-post-sub]");
          if (sub) sub.innerHTML = postSubHtml(p);
        }
        if (editingPost && editingPost.p === p) closeEditPost();
        toast("Post updated", "success");
      } catch (e) {
        toast(errMsg(e), "error");
      } finally {
        btn.disabled = false; btn.textContent = "Save";
      }
    })();
  });

  // ---------------- শেয়ার (রিপোস্ট) ----------------
  var sharingPost = null;
  function openShare(p) {
    sharingPost = (p && p.shared) ? p.shared : p; // শেয়ারের শেয়ার নয় — আসল পোস্ট
    $("shareText").value = "";
    $("shareAudience").value = "public";
    $("sharePreview").innerHTML = sharedEmbedHtml(sharingPost.shared ? { shared: sharingPost } : { shared: sharingPost });
    var sp = $("sharePreview").querySelector("[data-embed-poll]");
    if (sp) sp.appendChild(pollBlock(sharingPost));
    $("shareModal").classList.remove("hidden");
  }
  function closeShare() {
    sharingPost = null;
    $("shareModal").classList.add("hidden");
  }
  $("shareCloseBtn").addEventListener("click", closeShare);
  $("shareCancelBtn").addEventListener("click", closeShare);
  $("shareModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeShare();
  });
  $("shareForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!sharingPost) return;
    var orig = sharingPost;
    var text = $("shareText").value.trim();
    var vis = $("shareAudience").value;
    var btn = $("shareSubmitBtn");
    btn.disabled = true; btn.textContent = "Sharing…";
    (async function () {
      try {
        var ins = await sb.from("posts").insert({
          user_id: state.me.id, content: text, image_url: null,
          shared_post_id: orig.id, visibility: vis,
        });
        if (ins.error) throw ins.error;
        await notify(orig.user_id, "share", orig.id);
        orig.shareCount = (orig.shareCount || 0) + 1;
        repaintShareCounts(orig);
        closeShare();
        toast("Post shared to your timeline", "success");
        if (state.page === "feed") loadFeed();
        else if (state.page === "profile" && state.profileId === state.me.id) loadProfile(state.me.id);
      } catch (e) {
        toast(errMsg(e), "error");
      } finally {
        btn.disabled = false; btn.textContent = "Share now";
      }
    })();
  });

  // ---------------- রিপোর্ট ----------------
  var reportingPost = null;
  var reportingProfile = null;
  function openReport(p) {
    reportingPost = p;
    reportingProfile = null;
    $("reportTitle").textContent = "Report post";
    $("reportText").textContent = "Why are you reporting this post?";
    $("reportModal").classList.remove("hidden");
  }
  function openReportProfile(p) {
    reportingPost = null;
    reportingProfile = p;
    $("reportTitle").textContent = t("report_profile");
    $("reportText").textContent = t("report_profile_q");
    $("reportModal").classList.remove("hidden");
  }
  function closeReport() {
    reportingPost = null;
    reportingProfile = null;
    $("reportModal").classList.add("hidden");
  }
  $("reportCloseBtn").addEventListener("click", closeReport);
  $("reportCancelBtn").addEventListener("click", closeReport);
  $("reportModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeReport();
  });
  $("reportForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (!reportingPost && !reportingProfile) return;
    var sel = document.querySelector('input[name="reportReason"]:checked');
    var reason = sel ? sel.value : "Other";
    var postId = reportingPost ? reportingPost.id : null;
    var reportedUserId = reportingProfile ? reportingProfile.id : null;
    var btn = $("reportSubmitBtn");
    btn.disabled = true; btn.textContent = "Sending…";
    (async function () {
      try {
        var payload = { reporter_id: state.me.id, reason: reason };
        if (postId) payload.post_id = postId;
        if (reportedUserId) payload.reported_user_id = reportedUserId;
        var r = await sb.from("reports").insert(payload);
        if (r.error) throw r.error;
        closeReport();
        toast("Thanks — your report has been received.", "success");
      } catch (e) {
        if (/already reported/i.test(errMsg(e))) { closeReport(); toast(t("already_reported")); }
        else toast(errMsg(e), "error");
      } finally {
        btn.disabled = false; btn.textContent = "Submit report";
      }
    })();
  });

  function postLink(postId) {
    return location.origin + location.pathname + "#post/" + postId;
  }
  function sharePost(postId) {
    var link = postLink(postId);
    function done() { toast("Link copied", "success"); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done, function () { fallbackCopy(link); done(); });
    } else { fallbackCopy(link); done(); }
  }

  // ---------------- শেয়ার শিট (অন্য অ্যাপ / লিংক কপি / রিপোস্ট) ----------------
  var shareSheetPost = null;
  function openShareSheet(p) {
    if (!p) return;
    shareSheetPost = p;
    $("shareSheetModal").classList.remove("hidden");
  }
  function closeShareSheet() {
    shareSheetPost = null;
    $("shareSheetModal").classList.add("hidden");
  }
  $("shareSheetCloseBtn").addEventListener("click", closeShareSheet);
  $("shareSheetModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeShareSheet();
  });
  // শেয়ার-সংখ্যা বদলালে সব দৃশ্যমান কার্ড/রিলে সংখ্যা মিলিয়ে দিই
  function repaintShareCounts(p) {
    document.querySelectorAll('[data-post-id="' + p.id + '"]').forEach(function (card) {
      var cnt = card.querySelector("[data-counts]");
      if (cnt) paintCounts(p, cnt);
      refreshStatsVisibility(card);
    });
    document.querySelectorAll('[data-reel-id="' + p.id + '"]').forEach(function (s) {
      paintReelCounts(s, p);
    });
  }
  $("shareNativeBtn").addEventListener("click", async function () {
    var p = shareSheetPost;
    closeShareSheet();
    if (!p) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "DigitalSheba",
          text: (p.content || "").slice(0, 140),
          url: postLink(p.id),
        });
        // native share সার্ভারে রেকর্ড হয় না — ভুয়া সংখ্যা বাড়াই না (B2)
      } catch (e) {
        if (!e || e.name !== "AbortError") toast(errMsg(e), "error");
      }
    } else {
      sharePost(p.id); // native share না থাকলে লিংক কপিই ফলব্যাক
    }
  });
  $("shareCopyBtn").addEventListener("click", function () {
    var p = shareSheetPost;
    closeShareSheet();
    if (p) sharePost(p.id);
  });
  $("shareRepostBtn").addEventListener("click", function () {
    var p = shareSheetPost;
    closeShareSheet();
    if (p) openShare(p);
  });

  // ---------------- চ্যাটে পোস্ট পাঠান ----------------
  var sendChatPost = null;
  var sendChatPeople = [];
  function openSendChatPicker() {
    var p = shareSheetPost;
    if (!p) return;
    sendChatPost = p;
    $("shareSheetModal").classList.add("hidden");
    $("sendChatModal").classList.remove("hidden");
    $("sendChatSearch").value = "";
    loadSendChatPeople();
  }
  function closeSendChatPicker() {
    $("sendChatModal").classList.add("hidden");
    sendChatPost = null;
  }
  $("shareChatBtn").addEventListener("click", openSendChatPicker);
  $("sendChatCloseBtn").addEventListener("click", closeSendChatPicker);
  $("sendChatModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeSendChatPicker();
  });
  $("sendChatSearch").addEventListener("input", function () {
    renderSendChatList(this.value.trim());
  });
  async function loadSendChatPeople() {
    var list = $("sendChatList");
    list.innerHTML = "";
    try {
      var r = await sb.from("profiles").select(PROFILE_COLS).neq("id", state.me.id)
        .order("created_at", { ascending: false }).limit(30);
      sendChatPeople = (r.data || []).filter(function (p) { return !isBlockedEither(p.id); });
    } catch (e) { sendChatPeople = []; }
    renderSendChatList($("sendChatSearch").value.trim());
  }
  function renderSendChatList(q) {
    var list = $("sendChatList");
    list.innerHTML = "";
    var needle = (q || "").toLowerCase();
    var rows = sendChatPeople.filter(function (p) {
      if (!needle) return true;
      return (p.name || "").toLowerCase().indexOf(needle) !== -1 ||
        (p.username || "").toLowerCase().indexOf(needle) !== -1;
    });
    rows.forEach(function (p) {
      var row = el("div", "person-row");
      var av = el("span"); av.innerHTML = avatarHTML(p);
      row.appendChild(av);
      var info = el("div", "person-info");
      info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>';
      row.appendChild(info);
      var acts = el("div", "person-actions");
      var sendBtn = el("button", "btn btn-light", t("send"));
      sendBtn.type = "button";
      sendBtn.addEventListener("click", function () { sendPostInChat(p, sendBtn); });
      acts.appendChild(sendBtn);
      row.appendChild(acts);
      list.appendChild(row);
    });
    $("sendChatEmpty").classList.toggle("hidden", rows.length > 0);
  }
  async function sendPostInChat(person, btn) {
    var p = sendChatPost;
    if (!p || !person) return;
    if (isBlockedEither(person.id)) { toast("You can't message this person", "error"); return; }
    btn.disabled = true;
    try {
      var ins = await sb.from("messages").insert({
        sender_id: state.me.id, receiver_id: person.id, content: postLink(p.id),
      });
      if (ins.error) throw ins.error;
      closeSendChatPicker();
      shareSheetPost = null;
      toast(t("sent_to").replace("{name}", person.name || "User"), "success", {
        label: t("open_chat"),
        fn: function () { openChatWith(person); },
      });
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't send: " + errMsg(e), "error");
    }
  }
  // ---------------- গ্রুপে পোস্ট শেয়ার ----------------
  var shareGroupPost = null;
  var shareGroupCache = [];
  function openShareGroupPicker() {
    var p = shareSheetPost;
    if (!p) return;
    shareGroupPost = p;
    $("shareSheetModal").classList.add("hidden");
    $("shareGroupModal").classList.remove("hidden");
    $("shareGroupSearch").value = "";
    loadShareGroups();
  }
  function closeShareGroupPicker() {
    $("shareGroupModal").classList.add("hidden");
    shareGroupPost = null;
  }
  $("shareGroupBtn").addEventListener("click", openShareGroupPicker);
  $("shareGroupCloseBtn").addEventListener("click", closeShareGroupPicker);
  $("shareGroupModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeShareGroupPicker();
  });
  $("shareGroupSearch").addEventListener("input", function () {
    renderShareGroupList(this.value.trim());
  });
  $("shareGroupBrowseBtn").addEventListener("click", function () {
    closeShareGroupPicker();
    shareSheetPost = null;
    navTo("groups");
  });
  async function loadShareGroups() {
    var list = $("shareGroupList");
    list.innerHTML = "";
    try {
      await refreshMyGroups();
      var ids = Array.from(myGroupIds);
      if (ids.length) {
        var g = await sb.from("groups").select("id, name, description")
          .in("id", ids).order("created_at", { ascending: false });
        if (g.error) throw g.error;
        shareGroupCache = g.data || [];
        var counts = await groupMemberCounts(ids);
        shareGroupCache.forEach(function (gr) { gr.memberCount = counts[gr.id] || 0; });
      } else {
        shareGroupCache = [];
      }
    } catch (e) { shareGroupCache = []; }
    renderShareGroupList($("shareGroupSearch").value.trim());
  }
  function renderShareGroupList(q) {
    var list = $("shareGroupList");
    list.innerHTML = "";
    var needle = (q || "").toLowerCase();
    var rows = shareGroupCache.filter(function (g) {
      if (!needle) return true;
      return (g.name || "").toLowerCase().indexOf(needle) !== -1 ||
        (g.description || "").toLowerCase().indexOf(needle) !== -1;
    });
    rows.forEach(function (g) {
      var row = el("div", "person-row");
      var av = el("span", "group-row-ico");
      av.innerHTML = icon("groups", 22);
      row.appendChild(av);
      var info = el("div", "person-info");
      var n = g.memberCount || 0;
      info.innerHTML = '<div class="p-name">' + esc(g.name || "") + '</div><div class="p-user">' +
        bn(n) + (n === 1 ? " member" : " members") + "</div>";
      row.appendChild(info);
      var acts = el("div", "person-actions");
      var shareBtn = el("button", "btn btn-light", t("share"));
      shareBtn.type = "button";
      shareBtn.addEventListener("click", function () { sharePostToGroup(g, shareBtn); });
      acts.appendChild(shareBtn);
      row.appendChild(acts);
      list.appendChild(row);
    });
    $("shareGroupEmpty").classList.toggle("hidden", rows.length > 0);
  }
  async function sharePostToGroup(g, btn) {
    var p = shareGroupPost;
    if (!p || !g) return;
    btn.disabled = true;
    try {
      var ins = await sb.from("posts").insert({
        user_id: state.me.id, content: "", image_url: null,
        shared_post_id: p.id, visibility: "public", group_id: g.id,
      });
      if (ins.error) throw ins.error;
      await notify(p.user_id, "share", p.id);
      p.shareCount = (p.shareCount || 0) + 1;
      repaintShareCounts(p);
      closeShareGroupPicker();
      shareSheetPost = null;
      toast(t("shared_to_group").replace("{name}", g.name || "Group"), "success", {
        label: t("view_group"),
        fn: function () { navTo("group", g.id); },
      });
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't share: " + errMsg(e), "error");
    }
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  async function deletePost(postId, card) {
    if (!confirm("Delete this post? This can't be undone.")) return;
    try {
      var d = await sb.from("posts").delete().eq("id", postId).select("id");
      if (d.error) throw d.error;
      if (!(d.data && d.data.length)) throw new Error("Could not delete this post");
      feedCache = feedCache.filter(function (x) { return x.id !== postId; });
      if (card) card.remove();
      toast("Post deleted");
      if (state.page === "profile") loadProfile(state.profileId);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  // পোস্ট পিন করা/খোলা (v8.11) — set_pinned_post RPC মালিক যাচাই করে ও
  // আগের পিন খুলে দেয়; প্রোফাইলে থাকলে পোস্টগুলো আবার সাজিয়ে আনি
  async function togglePinPost(p, card) {
    var pin = !p.is_pinned;
    try {
      var r = await sb.rpc("set_pinned_post", { p_post_id: p.id, p_pin: pin });
      if (r.error) throw r.error;
      p.is_pinned = pin;
      toast(pin ? t("post_pinned") : t("post_unpinned"), "success");
      var label = card ? card.querySelector("[data-pinned-label]") : null;
      if (label) label.classList.toggle("hidden", !pin);
      else if (pin && card) {
        var pinLabel = el("div", "pinned-label");
        pinLabel.setAttribute("data-pinned-label", "");
        pinLabel.innerHTML = icon("pushpin", 14) + "<span>" + esc(t("pinned")) + "</span>";
        var headEl = card.querySelector(".post-head");
        if (headEl && headEl.nextSibling) card.insertBefore(pinLabel, headEl.nextSibling);
        else card.appendChild(pinLabel);
      }
      if (state.page === "profile" && state.profileId) loadProfile(state.profileId);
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
    if (btn && btn.disabled) return;
    var was = state.savedPosts.has(p.id);
    document.querySelectorAll('[data-save-btn="' + p.id + '"]').forEach(function (x) { x.disabled = true; });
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
        var cardEl = x.closest ? x.closest("[data-post-id]") : null;
        var menuItem = cardEl ? cardEl.querySelector("[data-save-menu]") : null;
        if (menuItem) menuItem.innerHTML = icon(on ? "bookmarkFill" : "bookmark", 18) + (on ? " Unsave post" : " Save post");
      });
      if (state.page === "saved" && was) loadSaved();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      document.querySelectorAll('[data-save-btn="' + p.id + '"]').forEach(function (x) { x.disabled = false; });
    }
  }
  async function loadSaved() {
    var wrap = $("savedList");
    releaseFeedVideos(wrap);
    wrap.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var r = await sb.from("saves").select("post_id, created_at")
        .eq("user_id", state.me.id).order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var order = (r.data || []).map(function (x) { return x.post_id; });
      order.forEach(function (id) { state.savedPosts.add(id); }); // ১০০-র বেশি সেভ থাকলেও সেট ছোট করি না
      var posts = [];
      if (order.length) {
        var pr = await sb.from("posts").select(POST_SELECT).in("id", order);
        if (pr.error) throw pr.error;
        var byId = {};
        (pr.data || []).forEach(function (x) { byId[x.id] = normalizePost(x); });
        posts = await enrichPosts(order.map(function (id) { return byId[id]; })
          .filter(function (p) { return p && canViewPost(p); }));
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
    releaseFeedVideos(tWrap); releaseFeedVideos(aWrap);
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
    // চলমান খসড়া (লেখা + রিপ্লাই টার্গেট) রিলোডে হারাবে না (B3)
    var draftText = "", draftParent = null, draftParentUser = null;
    var oldForm = area.querySelector(".comment-form");
    if (oldForm) {
      var oldInput = oldForm.querySelector("textarea");
      if (oldInput) draftText = oldInput.value;
      var oldWrap = oldForm.parentElement;
      if (oldWrap && oldWrap.dataset) {
        draftParent = oldWrap.dataset.parentId || null;
        draftParentUser = oldWrap.dataset.parentUserId || null;
      }
    }
    var seq = (area._cmtSeq = (area._cmtSeq || 0) + 1);
    area.innerHTML = '<div class="loading-row">Loading comments…</div>';
    try {
      // সর্বশেষ ৫০০টি (আগে ascending-এ ১০০০-ক্যাপে নতুনগুলোই হারাত, B3)
      var r = await sb.from("comments")
        .select("id, content, image_url, created_at, user_id, parent_id, is_edited, is_pinned, profiles!comments_user_id_fkey ( id, name, username, avatar_url, verified )")
        .eq("post_id", postId).order("created_at", { ascending: false }).limit(500);
      if (r.error) throw r.error;
      if (seq !== area._cmtSeq) return;
      var rows = (r.data || []).slice().reverse();
      var truncated = rows.length >= 500;
      // ব্লক করা/ব্লককারীর মন্তব্য দেখাই না (B3)
      rows = rows.filter(function (c) { return c.user_id === state.me.id || !isBlockedEither(c.user_id); });
      rows.sort(function (x, y) {
        if (!!x.is_pinned !== !!y.is_pinned) return y.is_pinned ? 1 : -1;
        return new Date(x.created_at).getTime() - new Date(y.created_at).getTime();
      });
      var ids = rows.map(function (c) { return c.id; });
      var likeMap = {};
      for (var ci = 0; ci < ids.length; ci += 100) {
        var chunk = ids.slice(ci, ci + 100);
        var lr = await sb.from("comment_likes").select("comment_id, user_id, type").in("comment_id", chunk);
        if (lr.error) throw lr.error; // নীরবে ০ রিঅ্যাকশন দেখানো নয় (B3)
        (lr.data || []).forEach(function (x) {
          if (x.user_id !== state.me.id && isBlockedEither(x.user_id)) return;
          var m = likeMap[x.comment_id] || (likeMap[x.comment_id] = { counts: {}, total: 0, mine: null });
          m.counts[x.type || "like"] = (m.counts[x.type || "like"] || 0) + 1;
          m.total++;
          if (x.user_id === state.me.id) m.mine = x.type || "like";
        });
      }
      if (seq !== area._cmtSeq) return;
      rows.forEach(function (c) {
        var m = likeMap[c.id];
        c.reactionCounts = m ? m.counts : {};
        c.reactionTotal = m ? m.total : 0;
        c.myReaction = m ? m.mine : null;
      });
      var postAuthorId = card && card._post ? card._post.user_id : null;
      area.innerHTML = "";
      if (truncated) area.appendChild(el("div", "empty-note", "Showing the latest 500 comments"));
      var byId = {};
      rows.forEach(function (c) { byId[c.id] = c; });
      // মূল (root) মন্তব্য খুঁজি — রিপ্লাইয়ের রিপ্লাইও মূলের নিচে আসে, হারায় না (B3);
      // বাবা অন্য পোস্টের/মুছে যাওয়া হলে নিজেই মূল হিসেবে দেখায়
      function rootOf(c) {
        var cur = c, guard = 0;
        while (cur.parent_id && byId[cur.parent_id] && guard++ < 50) cur = byId[cur.parent_id];
        return cur;
      }
      var form = commentForm(postId, area, card, postAuthorId);
      var repliesByRoot = {};
      rows.forEach(function (c) {
        var root = rootOf(c);
        if (root.id !== c.id) (repliesByRoot[root.id] = repliesByRoot[root.id] || []).push(c);
      });
      rows.forEach(function (c) {
        if (rootOf(c).id !== c.id) return;
        area.appendChild(commentRow(c, postId, area, card, postAuthorId, form, false));
        var reps = repliesByRoot[c.id] || [];
        if (reps.length) {
          var nest = el("div", "comment-replies");
          reps.forEach(function (rc) { nest.appendChild(commentRow(rc, postId, area, card, postAuthorId, form, true)); });
          area.appendChild(nest);
        }
      });
      area.appendChild(form);
      if (draftText) {
        var ni = form.querySelector("textarea");
        if (ni) ni.value = draftText;
      }
      if (draftParent && byId[draftParent]) {
        setReplyTarget(form, byId[draftParent], true);
      }
      if (card && card._post) {
        card._post.commentCount = rows.length;
        var cnt = card.querySelector("[data-counts]");
        if (cnt) paintCounts(card._post, cnt);
        refreshStatsVisibility(card);
      }
    } catch (e) {
      if (seq !== area._cmtSeq) return;
      area.innerHTML = "";
      var errRow = el("div", "loading-row", "Could not load comments");
      var retry = el("button", "btn btn-light", "Retry");
      retry.type = "button";
      retry.addEventListener("click", function () { loadComments(postId, area, card); });
      errRow.appendChild(retry);
      area.appendChild(errRow);
    }
  }

  // মন্তব্য পিন করা/খোলা (v8.11) — set_pinned_comment RPC মালিক যাচাই করে
  // ও আগের পিন খুলে দেয়; সফল হলে মন্তব্যগুলো আবার সাজিয়ে আনি
  async function togglePinComment(c, postId, area, card) {
    var pin = !c.is_pinned;
    try {
      var r = await sb.rpc("set_pinned_comment", { p_comment_id: c.id, p_pin: pin });
      if (r.error) throw r.error;
      toast(pin ? t("comment_pinned") : t("comment_unpinned"), "success");
      loadComments(postId, area, card);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  // কমেন্টে আমার রিঅ্যাকশন সেট/বদল/তুলে নিই
  async function setCommentReaction(c, newType, postId, badgeBtn, reactBtn) {
    var prevType = c.myReaction;
    if (prevType === newType) return;
    if (reactionBusy["c:" + c.id]) return;
    reactionBusy["c:" + c.id] = true;
    if (reactBtn) reactBtn.disabled = true;
    if (prevType) { c.reactionCounts[prevType] = Math.max(0, (c.reactionCounts[prevType] || 0) - 1); c.reactionTotal = Math.max(0, c.reactionTotal - 1); }
    if (newType) { c.reactionCounts[newType] = (c.reactionCounts[newType] || 0) + 1; c.reactionTotal++; }
    c.myReaction = newType;
    paintCommentReaction(c, badgeBtn, reactBtn);
    try {
      if (newType) {
        var up = await sb.from("comment_likes").upsert(
          { user_id: state.me.id, comment_id: c.id, type: newType },
          { onConflict: "user_id,comment_id" }
        );
        if (up.error) throw up.error;
      } else {
        var d = await sb.from("comment_likes").delete().eq("comment_id", c.id).eq("user_id", state.me.id).select("comment_id");
        if (d.error) throw d.error;
        if (!d.data || !d.data.length) throw new Error("Reaction could not be removed");
      }
      if (newType && !prevType) await notify(c.user_id, "like", postId, "comment:" + newType);
    } catch (e) {
      if (newType) { c.reactionCounts[newType] = Math.max(0, (c.reactionCounts[newType] || 0) - 1); c.reactionTotal = Math.max(0, c.reactionTotal - 1); }
      if (prevType) { c.reactionCounts[prevType] = (c.reactionCounts[prevType] || 0) + 1; c.reactionTotal++; }
      c.myReaction = prevType;
      paintCommentReaction(c, badgeBtn, reactBtn);
      toast(errMsg(e), "error");
    }
    delete reactionBusy["c:" + c.id];
    if (reactBtn) reactBtn.disabled = false;
  }
  function paintCommentReaction(c, badgeBtn, reactBtn) {
    if (badgeBtn) {
      badgeBtn.innerHTML = reactionSummaryHtml(c.reactionCounts, c.reactionTotal);
      badgeBtn.classList.toggle("hidden", c.reactionTotal === 0);
    }
    if (reactBtn) {
      if (c.myReaction) {
        var m = reactionMeta(c.myReaction);
        var glyph = c.myReaction === "like"
          ? reactionSvg("like", 14)
          : reactionEmojiHtml(c.myReaction, 14);
        reactBtn.innerHTML = glyph + "<span>" + m.label + "</span>";
        reactBtn.style.color = m.color;
      } else {
        reactBtn.innerHTML = "<span>" + t("like") + "</span>";
        reactBtn.style.color = "";
      }
    }
  }

  function commentRow(c, postId, area, card, postAuthorId, form, isReply) {
    var row = el("div", "comment-row" + (isReply ? " reply" : ""));
    var author = c.profiles || { name: "User" };
    var av = el("span");
    av.innerHTML = avatarHTML(author);
    av.style.cursor = "pointer";
    av.addEventListener("click", function () { navTo("profile", c.user_id); });
    row.appendChild(av);

    var main = el("div", "comment-main");
    var wrap = el("div", "comment-bubble-wrap");
    var bubble = el("div", "comment-bubble");
    bubble.innerHTML = '<div class="c-name">' + nameHtml(author) + '</div>' +
      (c.is_pinned ? '<div class="pinned-label">' + icon("pushpin", 12) + "<span>" + esc(t("pinned")) + "</span></div>" : "") +
      '<div class="c-text" data-c-text></div>' +
      (c.image_url ? '<img class="comment-image" src="' + esc(c.image_url) + '" alt="Comment photo" loading="lazy" data-lightbox="' + esc(c.image_url) + '">' : "");
    setCollapsibleText(bubble.querySelector("[data-c-text]"), c.content, 280);
    var cName = bubble.querySelector(".c-name");
    if (cName) { cName.style.cursor = "pointer"; cName.addEventListener("click", function () { navTo("profile", c.user_id); }); }
    // ছবিযুক্ত মন্তব্য: থাম্বনেইলে চাপ দিলে লাইটবক্সে বড় করে দেখায় (v8.15)
    var cImg = bubble.querySelector("[data-lightbox]");
    if (cImg) cImg.addEventListener("click", function () { openLightbox(cImg.getAttribute("data-lightbox")); });
    wrap.appendChild(bubble);
    var badge = el("button", "c-react-badge");
    badge.type = "button";
    badge.innerHTML = reactionSummaryHtml(c.reactionCounts, c.reactionTotal);
    badge.classList.toggle("hidden", c.reactionTotal === 0);
    badge.addEventListener("click", function () { openReactors("comment", c.id); });
    wrap.appendChild(badge);
    main.appendChild(wrap);

    var actions = el("div", "comment-actions");
    var reactBtn = el("button", "c-act-btn");
    reactBtn.type = "button";
    paintCommentReaction(c, null, reactBtn);
    attachReactionPress(reactBtn, {
      onToggle: function () { setCommentReaction(c, c.myReaction ? null : "like", postId, badge, reactBtn); },
      onPick: function (type) { setCommentReaction(c, type, postId, badge, reactBtn); },
    });
    actions.appendChild(reactBtn);
    var replyBtn = el("button", "c-act-btn", "Reply");
    replyBtn.type = "button";
    replyBtn.addEventListener("click", function () { setReplyTarget(form, c); });
    actions.appendChild(replyBtn);
    var meta = el("span", null, timeAgo(c.created_at));
    actions.appendChild(meta);
    if (c.is_edited) actions.appendChild(el("span", "edited-mark", "· Edited"));

    var mine = c.user_id === state.me.id;
    var isPageAdminHere = !!(card && card._post && card._post.page_id &&
      state.myPageAdminIds && state.myPageAdminIds.has(card._post.page_id));
    // মোছার অধিকার: নিজের মন্তব্য, নিজের পোস্টের মন্তব্য, পেজ অ্যাডমিন, অথবা সাইট অ্যাডমিন (B3)
    var canDelete = mine || (postAuthorId && postAuthorId === state.me.id) || isPageAdminHere || isAdmin();
    if (mine || canDelete) {
      var menu = el("span", "comment-menu");
      var menuBtn = el("button", "comment-menu-btn");
      menuBtn.type = "button";
      menuBtn.innerHTML = icon("dots", 16);
      var menuList = el("div", "post-menu-list hidden");
      if (mine) {
        var editItem = el("button");
        editItem.innerHTML = icon("edit", 16) + " Edit";
        editItem.addEventListener("click", function () {
          menuList.classList.add("hidden");
          startCommentEdit(c, bubble, postId, area, card);
        });
        menuList.appendChild(editItem);
      }
      // মন্তব্য পিন করা — শুধু পোস্টের মালিক, শুধু মূল মন্তব্যে (v8.11)
      if (!isReply && ((postAuthorId && postAuthorId === state.me.id) || isPageAdminHere)) {
        var pinCItem = el("button");
        var paintPinCItem = function () {
          pinCItem.innerHTML = icon("pushpin", 16) + " " + (c.is_pinned ? t("unpin_comment") : t("pin_comment"));
        };
        paintPinCItem();
        pinCItem.addEventListener("click", async function () {
          menuList.classList.add("hidden");
          pinCItem.disabled = true;
          await togglePinComment(c, postId, area, card);
          pinCItem.disabled = false;
        });
        menuList.appendChild(pinCItem);
      }
      if (canDelete) {
        var delItem = el("button", "danger");
        delItem.innerHTML = icon("trash", 16) + " Delete";
        delItem.addEventListener("click", async function () {
          menuList.classList.add("hidden");
          if (!confirm("Delete this comment? Replies to it will also be removed.")) return;
          delItem.disabled = true;
          var d = await sb.from("comments").delete().eq("id", c.id).select("id");
          if (d.error) { toast(errMsg(d.error), "error"); delItem.disabled = false; return; }
          if (!d.data || !d.data.length) { toast("Comment could not be deleted", "error"); delItem.disabled = false; return; }
          loadComments(postId, area, card);
        });
        menuList.appendChild(delItem);
      }
      menuBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        togglePopover(menuList, menuBtn);
      });
      menu.appendChild(menuBtn); menu.appendChild(menuList);
      actions.appendChild(menu);
    }
    main.appendChild(actions);
    row.appendChild(main);
    return row;
  }

  // কমেন্ট ইনলাইন এডিট: বাবল বদলে টেক্সট এরিয়া
  function startCommentEdit(c, bubble, postId, area, card) {
    if (bubble.querySelector("textarea")) return;
    var textEl = bubble.querySelector("[data-c-text]");
    var old = c.content;
    bubble.innerHTML = "";
    var ta = el("textarea", "comment-edit-input");
    ta.value = old; ta.maxLength = 500;
    attachMentionAutocomplete(ta);
    bubble.appendChild(ta);
    var acts = el("div", "comment-edit-actions");
    var cancel = el("button", "btn btn-light", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", function () { loadComments(postId, area, card); });
    var save = el("button", "btn btn-primary", "Save");
    save.type = "button";
    save.addEventListener("click", async function () {
      var text = ta.value.trim();
      if (!text && !c.image_url) { toast("Comment can't be empty", "error"); return; }
      if (text === old) { loadComments(postId, area, card); return; }
      save.disabled = true;
      try {
        var r = await sb.from("comments").update({ content: text, is_edited: true })
          .eq("id", c.id).eq("user_id", state.me.id).select("id");
        if (r.error) throw r.error;
        if (!r.data || !r.data.length) throw new Error("Comment could not be saved");
        // এডিটে নতুন করে যোগ হওয়া মেনশন থাকলে শুধু তাদের জানাই
        var freshMentions = extractMentions(text).filter(function (u) {
          return extractMentions(old).indexOf(u) === -1;
        });
        if (freshMentions.length) await notifyMentions(text, postId, "comment", null, freshMentions);
        c.content = text; c.is_edited = true;
        loadComments(postId, area, card);
      } catch (e) {
        toast(errMsg(e), "error");
        save.disabled = false;
      }
    });
    acts.appendChild(cancel); acts.appendChild(save);
    bubble.appendChild(acts);
    ta.focus();
  }

  // রিপ্লাই টার্গেট সেট করি — ফর্মে চিপ দেখায়
  function setReplyTarget(form, c, noFocus) {
    if (!form) return;
    // রিপ্লাইয়ের রিপ্লাই মূল মন্তব্যের নিচেই যায় — নইলে অদৃশ্য হয়ে যেত (B3)
    form.dataset.parentId = c.parent_id || c.id;
    form.dataset.parentUserId = c.user_id;
    var chip = form.querySelector("[data-reply-chip]");
    var input = form.querySelector("textarea");
    if (chip) {
      var txt = chip.querySelector("[data-reply-text]");
      if (txt) txt.innerHTML = "Replying to <b>" + esc((c.profiles || {}).name || "User") + "</b>";
      chip.classList.remove("hidden");
    }
    if (input) {
      input.placeholder = "Write a reply…";
      if (!noFocus) input.focus();
    }
  }
  function clearReplyTarget(form) {
    if (!form) return;
    delete form.dataset.parentId;
    delete form.dataset.parentUserId;
    var chip = form.querySelector("[data-reply-chip]");
    var input = form.querySelector("textarea");
    if (chip) chip.classList.add("hidden");
    if (input) input.placeholder = "Write a comment…";
  }

  function commentForm(postId, area, card, postAuthorId) {
    var wrap = el("div");
    var chip = el("div", "reply-chip hidden");
    chip.setAttribute("data-reply-chip", "");
    var chipText = el("span");
    chipText.setAttribute("data-reply-text", "");
    chip.appendChild(chipText);
    var chipCancel = el("button");
    chipCancel.type = "button";
    chipCancel.innerHTML = icon("close", 12);
    chipCancel.title = "Cancel reply";
    var form = el("form", "comment-form");
    chipCancel.addEventListener("click", function () { clearReplyTarget(wrap); });
    chip.appendChild(chipCancel);
    wrap.appendChild(chip);
    var av = el("span"); av.innerHTML = avatarHTML(state.me);
    var input = el("textarea");
    input.rows = 1; input.placeholder = "Write a comment…"; input.maxLength = 500;
    input.setAttribute("aria-label", "Write a comment");
    attachMentionAutocomplete(input); // @/# সাজেশন — Enter-হ্যান্ডলারের আগে বসাই
    // Enter = পাঠাই, Shift+Enter = নতুন লাইন
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        if (form.requestSubmit) form.requestSubmit();
        else form.dispatchEvent(new Event("submit", { cancelable: true }));
      }
    });
    var btn = el("button", "btn btn-primary", "Send");
    btn.type = "submit";
    // ছবিযুক্ত মন্তব্য (v8.15): একটাই ছবি — আপলোডে item 1-এর কম্প্রেশন পথ ব্যবহৃত হয়
    var photoFile = null;
    var photoInput = document.createElement("input");
    photoInput.type = "file"; photoInput.accept = "image/jpeg,image/png,image/gif,image/webp"; photoInput.className = "hidden";
    photoInput.setAttribute("aria-label", "Attach photo");
    var preview = el("div", "comment-photo-preview hidden");
    var previewImg = el("img"); previewImg.alt = "Photo to attach";
    var previewRemove = el("button", "comment-photo-remove");
    previewRemove.type = "button"; previewRemove.innerHTML = icon("close", 14);
    previewRemove.title = t("remove_photo");
    previewRemove.setAttribute("aria-label", t("remove_photo"));
    previewRemove.addEventListener("click", function () {
      photoFile = null; photoInput.value = "";
      if (previewImg.src && previewImg.src.indexOf("blob:") === 0) URL.revokeObjectURL(previewImg.src);
      previewImg.src = ""; preview.classList.add("hidden");
    });
    preview.appendChild(previewImg); preview.appendChild(previewRemove);
    photoInput.addEventListener("change", function () {
      var f = photoInput.files && photoInput.files[0];
      if (!f) return;
      if (!/^image\//.test(f.type) || f.type === "image/svg+xml") { toast(t("only_images_allowed"), "error"); photoInput.value = ""; return; }
      if (f.size > 5 * 1024 * 1024) { toast("Image is larger than 5 MB", "error"); photoInput.value = ""; return; }
      photoFile = f;
      previewImg.src = URL.createObjectURL(f);
      preview.classList.remove("hidden");
    });
    var attachBtn = el("button", "comment-attach-btn");
    attachBtn.type = "button"; attachBtn.innerHTML = icon("photo", 20);
    attachBtn.title = t("attach_photo");
    attachBtn.setAttribute("aria-label", t("attach_photo"));
    attachBtn.addEventListener("click", function () { photoInput.click(); });
    form.appendChild(av); form.appendChild(input); form.appendChild(attachBtn); form.appendChild(btn);
    wrap.appendChild(preview);
    wrap.appendChild(form);
    wrap.appendChild(photoInput);
    var submitting = false;
    form.addEventListener("submit", async function (ev) {
      ev.preventDefault();
      if (submitting) return; // Enter বারবার চাপলেও একটাই কমেন্ট (B3)
      var text = input.value.trim();
      if (!text && !photoFile) { toast("Write something first", "error"); return; }
      submitting = true;
      btn.disabled = true; input.disabled = true; attachBtn.disabled = true;
      var sentPhoto = photoFile;
      try {
        var parentId = wrap.dataset.parentId || null;
        var parentUserId = wrap.dataset.parentUserId || null;
        var imageUrl = null;
        if (sentPhoto) imageUrl = await uploadImageTo(sentPhoto, "comment-photos");
        var row = { post_id: postId, user_id: state.me.id, content: text };
        if (parentId) row.parent_id = parentId;
        if (imageUrl) row.image_url = imageUrl;
        var ins = await sb.from("comments").insert(row);
        if (ins.error) throw ins.error;
        // সফল: ফর্ম খালি করে তবেই রিলোড (খসড়া-সংরক্ষণ যেন পাঠানো লেখা ফেরত না আনে)
        input.value = "";
        clearReplyTarget(wrap);
        photoFile = null; photoInput.value = "";
        if (previewImg.src && previewImg.src.indexOf("blob:") === 0) URL.revokeObjectURL(previewImg.src);
        previewImg.src = ""; preview.classList.add("hidden");
        loadComments(postId, area, card);
        if (postAuthorId) await notify(postAuthorId, "comment", postId);
        if (parentUserId && parentUserId !== postAuthorId) {
          await notify(parentUserId, "comment", postId, "reply"); // B9: reply আলাদা লেখা
        }
        // যাদের ইতিমধ্যে comment নোটিফিকেশন গেছে, mention দিয়ে দ্বিতীয়টা নয় (B3)
        await notifyMentions(text, postId, "comment",
          [postAuthorId, parentUserId].filter(Boolean));
      } catch (e) {
        toast(errMsg(e), "error");
      } finally {
        submitting = false;
        btn.disabled = false; input.disabled = false; attachBtn.disabled = false;
      }
    });
    return wrap;
  }

  // ---------------- কম্পোজার (ফুল-স্ক্রিন "New post" পেজ) ----------------
  // ফিডের পিল বা টপবারের "+" মেনু থেকে খোলে। অবস্থা একটাই অবজেক্টে থাকে।
  var ncState = null;
  var ncBusy = false; // পোস্ট/ড্রাফট/শিডিউল চলাকালীন দ্বিতীয় সাবমিট আটকাই (B2)
  var composerReturn = null; // { page, param } — ✕ চাপলে এখানে ফিরে যাই
  function clearComposerDom() {
    $("ncText").value = ""; $("ncText").style.height = "";
    $("ncLocationInput").value = "";
    $("ncLocationRow").classList.add("hidden");
    $("ncFeelingList").classList.add("hidden");
    $("ncSwatchRow").classList.add("hidden");
    $("ncAudienceMenu").classList.add("hidden");
    paintNcAudience(); paintNcChips(); paintNcPreview(); paintNcBg(); paintNcPoll();
    syncNcPostBtn();
  }
  // সরাসরি #composer রাউট/রিফ্রেশ: খালি কিন্তু কাজের কম্পোজার (B2)
  function initComposerRoute() {
    if (ncState) return;
    ncState = ncFreshState();
    if (!composerReturn) composerReturn = { page: "feed", param: undefined };
    clearComposerDom();
  }
  var NC_FEELINGS = ["happy", "blessed", "excited", "sad", "tired", "grateful", "in love", "celebrating"];
  var NC_BACKGROUNDS = ["#e41e3f", "#f5533d", "#ff8a00", "#7c4dff", "#1b4fb8", "#00a400", "#ec407a", "#242526"];
  var NC_AUDIENCE_LABELS = { public: "Public", friends: "Friends", only_me: "Only me" };

  function ncFreshState() {
    return {
      imageFiles: [], videoFile: null, audience: "public",
      tags: [],            // [{ id, name }]
      location: "", feeling: "", bg: "",
      poll: null,         // null বা { options: ["", ""] } (২–৪টি)
      groupId: null, groupName: "",  // গ্রুপে পোস্ট করলে গ্রুপের id/নাম
      pageId: null, pageName: "",    // পেজে পোস্ট করলে পেজের id/নাম
      // ড্রাফট থেকে ফেরানো (v30): আগেই আপলোড করা মিডিয়ার URL + ড্রাফটের id
      imageUrls: [],      // [url, ...] — নতুন ফাইলের সঙ্গে মিলিয়ে প্রকাশ হয়
      videoUrl: null,     // আগেই আপলোড করা ভিডিওর URL
      draftId: null,      // ড্রাফট থেকে ফেরানো হলে তার id (প্রকাশে মুছে যায়)
      // ভয়েস পোস্ট (v35): রেকর্ড করা Blob, বা ড্রাফট থেকে ফেরানো URL + দৈর্ঘ্য
      audioFile: null,
      audioUrl: null,
      audioDuration: null,
    };
  }

  function openComposer(opts) {
    opts = opts || {};
    if (!state.me) return;
    if (state.page !== "composer") {
      var r = parseHashRoute();
      composerReturn = (r && r.page !== "composer") ? r
        : { page: state.page, param: state.page === "profile" ? state.profileId : undefined };
    }
    if (ncVoiceRec) cancelPostVoiceRecording();
    ncState = ncFreshState();
    if (opts.groupId) { ncState.groupId = opts.groupId; ncState.groupName = opts.groupName || ""; ncState.audience = "public"; }
    if (opts.pageId) { ncState.pageId = opts.pageId; ncState.pageName = opts.pageName || ""; ncState.audience = "public"; }
    clearComposerDom();
    navTo("composer");
    if (opts.media === "photo") $("ncPhotoFile").click();
    else if (opts.media === "video") $("ncVideoFile").click();
    else if (opts.media === "photoVideo") $("ncMediaFile").click();
    else setTimeout(function () { $("ncText").focus(); }, 60);
  }
  function closeComposer() {
    if (ncVoiceRec) cancelPostVoiceRecording(); // মাইক ধরে রেখে কম্পোজার বন্ধ নয়
    ncVoiceStarting++;
    ncState = null;
    clearComposerDom();
    var r = composerReturn || { page: "feed", param: undefined };
    composerReturn = null;
    if (r.page === "messages" && r.param) { routeToPage(r); return; }
    navTo(r.page || "feed", r.param);
  }
  $("composerCloseBtn").addEventListener("click", closeComposer);
  $("composerPill").addEventListener("click", function () { openComposer(); });
  // "What's on your mind?"-এর পাশের Photo/Video বাটন — সরাসরি ছবি/ভিডিও বাছাই মোডে কম্পোজার
  $("composerMediaBtn").addEventListener("click", function () { openComposer({ media: "photoVideo" }); });
  // ফিডের ছোট অবতার: কম্পোজার নয় — ক্লিকে নিজের প্রোফাইলে যায় (v5.2)
  $("composerAvatar").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });
  $("composerAvatarFallback").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });

  // --- অডিয়েন্স পিল (Public / Friends / Only me) ---
  function paintNcAudience() {
    var locked = !!(ncState && (ncState.groupId || ncState.pageId));
    $("ncAudienceBtn").disabled = locked;
    $("ncAudienceBtn").style.opacity = locked ? "0.75" : "";
    if (!ncState) { $("ncAudienceLabel").textContent = t("public_a"); return; }
    if (locked) ncState.audience = "public";
    var ncAudKey = { public: "public_a", friends: "friends_a", only_me: "only_me" }[ncState.audience] || "public_a";
    $("ncAudienceLabel").textContent = t(ncAudKey);
    $("ncAudienceIcon").innerHTML = icon(audienceIconName(ncState.audience), 14);
    document.querySelectorAll("#ncAudienceMenu [data-nc-audience]").forEach(function (b) {
      b.classList.toggle("aud-selected", b.getAttribute("data-nc-audience") === ncState.audience);
    });
  }
  $("ncAudienceBtn").addEventListener("click", function (ev) {
    ev.stopPropagation();
    if (ncState && (ncState.groupId || ncState.pageId)) return; // গ্রুপ/পেজে অডিয়েন্স Public-ই
    togglePopover($("ncAudienceMenu"), this);
  });
  document.querySelectorAll("#ncAudienceMenu [data-nc-audience]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (ncState) ncState.audience = b.getAttribute("data-nc-audience");
      $("ncAudienceMenu").classList.add("hidden");
      paintNcAudience();
    });
  });

  // --- সিলেক্ট করা ট্যাগ / ফিলিং / লোকেশনের চিপস (লেখকের সারির নিচে) ---
  function paintNcChips() {
    var wrap = $("ncChips");
    wrap.innerHTML = "";
    if (!ncState) { wrap.classList.add("hidden"); return; }
    var any = false;
    function chipX(title, onClick) {
      var x = el("button", "nc-chip-x"); x.type = "button"; x.title = title;
      x.innerHTML = icon("close", 12);
      x.addEventListener("click", onClick);
      return x;
    }
    ncState.tags.forEach(function (t) {
      any = true;
      var chip = el("span", "nc-chip");
      chip.innerHTML = icon("friends", 14) + "<span>" + esc(t.name) + "</span>";
      chip.appendChild(chipX("Remove tag", function () {
        ncState.tags = ncState.tags.filter(function (y) { return y.id !== t.id; });
        paintNcChips();
      }));
      wrap.appendChild(chip);
    });
    if (ncState.groupId) {
      any = true;
      var gchip = el("span", "nc-chip");
      gchip.innerHTML = icon("groups", 14) + "<span>" + esc(ncState.groupName || "Group") + "</span>";
      gchip.appendChild(chipX("Post to feed instead", function () {
        ncState.groupId = null; ncState.groupName = "";
        paintNcChips();
      }));
      wrap.appendChild(gchip);
    }
    if (ncState.pageId) {
      any = true;
      var pchip = el("span", "nc-chip");
      pchip.innerHTML = icon("flag", 14) + "<span>" + esc(ncState.pageName || "Page") + "</span>";
      pchip.appendChild(chipX("Post to feed instead", function () {
        ncState.pageId = null; ncState.pageName = "";
        paintNcChips();
      }));
      wrap.appendChild(pchip);
    }
    if (ncState.feeling) {
      any = true;
      var fchip = el("span", "nc-chip");
      fchip.innerHTML = "<span>" + esc(ncState.feeling) + "</span>";
      fchip.appendChild(chipX("Remove feeling", function () {
        ncState.feeling = "";
        paintNcChips();
      }));
      wrap.appendChild(fchip);
    }
    if (ncState.location) {
      any = true;
      var lchip = el("span", "nc-chip");
      lchip.innerHTML = icon("pin", 14) + "<span>at " + esc(ncState.location) + "</span>";
      lchip.appendChild(chipX("Remove location", function () {
        ncState.location = "";
        $("ncLocationInput").value = "";
        paintNcChips();
      }));
      wrap.appendChild(lchip);
    }
    wrap.classList.toggle("hidden", !any);
    paintNcScheduleBtn(); // গ্রুপ/পেজে নির্ধারণ লুকিয়ে যায় (v30)
  }

  // --- ট্যাগ পিকার (বন্ধুদের তালিকা + সার্চ + চেকবক্স) ---
  var tagCandidates = []; // [{ id, name, username, avatar_url, verified }]
  $("ncTagBtn").addEventListener("click", async function () {
    $("tagModal").classList.remove("hidden");
    $("tagSearch").value = "";
    var list = $("tagList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var ids = Array.from(state.friends).filter(function (id) { return !isBlockedEither(id); });
      var map = await fetchProfilesByIds(ids);
      tagCandidates = ids.map(function (id) { return map[id]; }).filter(function (p) { return !!p; });
      tagCandidates.sort(function (a, b) { return (a.name || "").localeCompare(b.name || ""); });
      renderTagList("");
    } catch (e) {
      list.innerHTML = '<div class="empty-note">Could not load your friends.</div>';
    }
  });
  function renderTagList(q) {
    var list = $("tagList");
    list.innerHTML = "";
    var query = (q || "").trim().toLowerCase();
    var rows = tagCandidates.filter(function (p) {
      if (!query) return true;
      return (p.name || "").toLowerCase().indexOf(query) !== -1 ||
        (p.username || "").toLowerCase().indexOf(query) !== -1;
    });
    if (!rows.length) {
      list.innerHTML = '<div class="empty-note">No friends to tag yet.</div>';
      return;
    }
    rows.forEach(function (p) {
      var row = el("label", "tag-row");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!(ncState && ncState.tags.some(function (t) { return t.id === p.id; }));
      cb.addEventListener("change", function () {
        if (!ncState) return;
        if (cb.checked) {
          if (!ncState.tags.some(function (t) { return t.id === p.id; })) {
            ncState.tags.push({ id: p.id, name: p.name });
          }
        } else {
          ncState.tags = ncState.tags.filter(function (t) { return t.id !== p.id; });
        }
        paintNcChips();
      });
      row.appendChild(cb);
      var av = el("span"); av.innerHTML = avatarHTML(p);
      row.appendChild(av);
      var meta = el("span", "tag-row-meta");
      meta.innerHTML = "<b>" + esc(p.name || "User") + "</b>";
      row.appendChild(meta);
      list.appendChild(row);
    });
  }
  $("tagSearch").addEventListener("input", function () { renderTagList(this.value); });
  function closeTagModal() { $("tagModal").classList.add("hidden"); }
  $("tagCloseBtn").addEventListener("click", closeTagModal);
  $("tagDoneBtn").addEventListener("click", closeTagModal);
  $("tagModal").addEventListener("click", function (ev) { if (ev.target === this) closeTagModal(); });

  // --- লোকেশন (চিপে ট্যাপ → টেক্সট ইনপুট সারি) ---
  $("ncLocationBtn").addEventListener("click", function () {
    var row = $("ncLocationRow");
    row.classList.toggle("hidden");
    if (!row.classList.contains("hidden")) $("ncLocationInput").focus();
  });
  $("ncLocationInput").addEventListener("input", function () {
    if (!ncState) return;
    ncState.location = this.value.trim();
    paintNcChips();
  });
  $("ncLocationClear").addEventListener("click", function () {
    if (ncState) ncState.location = "";
    $("ncLocationInput").value = "";
    $("ncLocationRow").classList.add("hidden");
    paintNcChips();
  });

  // --- ফিলিং / অ্যাক্টিভিটি (প্রিসেট তালিকা) ---
  function paintNcFeelingList() {
    var list = $("ncFeelingList");
    list.innerHTML = "";
    NC_FEELINGS.forEach(function (f) {
      var phrase = "feeling " + f;
      var b = el("button", "feeling-opt" + (ncState && ncState.feeling === phrase ? " selected" : ""), phrase);
      b.type = "button";
      b.addEventListener("click", function () {
        if (!ncState) return;
        ncState.feeling = ncState.feeling === phrase ? "" : phrase;
        $("ncFeelingList").classList.add("hidden");
        paintNcChips();
      });
      list.appendChild(b);
    });
  }
  $("ncFeelingBtn").addEventListener("click", function () {
    paintNcFeelingList();
    $("ncFeelingList").classList.toggle("hidden");
  });

  // --- মিডিয়া (ছবি অথবা ভিডিও — একসাথে একটি ধরন; ছবি সর্বোচ্চ ১০টি, v8.3) ---
  var NC_MAX_PHOTOS = 10;
  function paintNcPreview() {
    var wrap = $("ncPreview");
    var img = $("ncPreviewImg"), vid = $("ncPreviewVideo"), thumbs = $("ncPhotoThumbs");
    var aud = $("ncPreviewAudio");
    var photos = (ncState && ncState.imageFiles) || [];
    // ড্রাফট থেকে ফেরানো ছবি (v30): URL-স্ট্রিং — File-এর পাশাপাশি দেখাই
    var savedPhotos = (ncState && ncState.imageUrls) || [];
    var totalPhotos = photos.length + savedPhotos.length;
    if (totalPhotos === 1) {
      img.src = photos.length ? URL.createObjectURL(photos[0]) : savedPhotos[0];
      img.classList.remove("hidden");
      thumbs.classList.add("hidden");
      thumbs.innerHTML = "";
      vid.classList.add("hidden");
      aud.classList.add("hidden");
      wrap.classList.remove("hidden");
    } else if (totalPhotos > 1) {
      img.classList.add("hidden");
      vid.classList.add("hidden");
      aud.classList.add("hidden");
      thumbs.innerHTML = "";
      photos.forEach(function (f, i) {
        var th = el("div", "nc-thumb");
        var tim = el("img");
        tim.src = URL.createObjectURL(f);
        tim.alt = "Photo " + (i + 1);
        th.appendChild(tim);
        var x = el("button", "mini-x nc-thumb-x");
        x.type = "button"; x.title = "Remove photo";
        x.innerHTML = icon("close", 14);
        x.addEventListener("click", function () {
          if (!ncState) return;
          ncState.imageFiles.splice(i, 1);
          paintNcPreview();
          syncNcPostBtn();
        });
        th.appendChild(x);
        thumbs.appendChild(th);
      });
      savedPhotos.forEach(function (u, j) {
        var th = el("div", "nc-thumb");
        var tim = el("img");
        tim.src = u;
        tim.alt = "Photo " + (photos.length + j + 1);
        th.appendChild(tim);
        var x = el("button", "mini-x nc-thumb-x");
        x.type = "button"; x.title = "Remove photo";
        x.innerHTML = icon("close", 14);
        x.addEventListener("click", function () {
          if (!ncState) return;
          ncState.imageUrls.splice(j, 1);
          paintNcPreview();
          syncNcPostBtn();
        });
        th.appendChild(x);
        thumbs.appendChild(th);
      });
      thumbs.classList.remove("hidden");
      wrap.classList.remove("hidden");
    } else if (ncState && (ncState.videoFile || ncState.videoUrl)) {
      vid.src = ncState.videoFile ? URL.createObjectURL(ncState.videoFile) : ncState.videoUrl;
      vid.classList.remove("hidden");
      img.classList.add("hidden");
      aud.classList.add("hidden");
      thumbs.classList.add("hidden");
      thumbs.innerHTML = "";
      wrap.classList.remove("hidden");
    } else if (ncState && (ncState.audioFile || ncState.audioUrl)) {
      // ভয়েস পোস্ট (v35): রেকর্ডিংয়ের প্রিভিউ প্লেয়ার
      aud.src = ncState.audioFile ? URL.createObjectURL(ncState.audioFile) : ncState.audioUrl;
      aud.classList.remove("hidden");
      img.classList.add("hidden");
      vid.classList.add("hidden");
      thumbs.classList.add("hidden");
      thumbs.innerHTML = "";
      wrap.classList.remove("hidden");
    } else {
      wrap.classList.add("hidden");
      thumbs.classList.add("hidden");
      thumbs.innerHTML = "";
      img.removeAttribute("src");
      try { vid.pause(); } catch (e) { /* noop */ }
      vid.removeAttribute("src");
      if (vid.load) vid.load();
      try { aud.pause(); } catch (e) { /* noop */ }
      aud.removeAttribute("src");
      if (aud.load) aud.load();
      aud.classList.add("hidden");
    }
  }
  function ncSetMedia(kind, file) {
    if (!ncState || !file) return;
    if (Array.isArray(file) && !file.length) return;
    if (ncVoiceRec) { toast(t("voice_media_conflict"), "error"); return; }
    if (kind === "photo") {
      var arr = Array.isArray(file) ? file : [file];
      var room = NC_MAX_PHOTOS - ncState.imageFiles.length - ncState.imageUrls.length;
      if (arr.length > room) {
        toast(t("max_photos").replace("{n}", String(NC_MAX_PHOTOS)), "error");
        arr = arr.slice(0, Math.max(room, 0));
      }
      ncState.imageFiles = ncState.imageFiles.concat(arr);
      ncState.videoFile = null; ncState.videoUrl = null; $("ncVideoFile").value = "";
    }
    else { ncState.videoFile = file; ncState.videoUrl = null; ncState.imageFiles = []; ncState.imageUrls = []; $("ncPhotoFile").value = ""; }
    // ভয়েস পোস্ট (v35): ছবি/ভিডিও এলে ভয়েস বাতিল (এক পোস্টে এক মিডিয়া)
    ncState.audioFile = null; ncState.audioUrl = null; ncState.audioDuration = null;
    if (ncState.bg) { ncState.bg = ""; paintNcBg(); } // মিডিয়া এলে ব্যাকগ্রাউন্ড বাতিল (FB-নিয়ম)
    if (ncState.poll) { ncState.poll = null; paintNcPoll(); } // মিডিয়া এলে পোলও বাতিল
    paintNcPreview();
    syncNcPostBtn();
  }
  $("ncPhotoTile").addEventListener("click", function () { $("ncPhotoFile").click(); });
  $("ncVideoTile").addEventListener("click", function () { $("ncVideoFile").click(); });
  function ncValidPhotos(files) {
    var ok = files.filter(function (f) {
      return f.type && f.type.indexOf("image/") === 0 && f.type !== "image/svg+xml" && f.size <= 5 * 1024 * 1024;
    });
    if (ok.length !== files.length) toast("Only images up to 5 MB can be posted", "error");
    return ok;
  }
  $("ncPhotoFile").addEventListener("change", function () {
    var files = ncValidPhotos(this.files ? Array.prototype.slice.call(this.files) : []);
    if (files.length) ncSetMedia("photo", files);
    this.value = ""; // একই ফাইল আবার বেছে নেওয়া যায় (আরও ছবি যোগ করতে)
  });
  // Photo/Video বাটনের যৌথ ইনপুট: ভিডিও থাকলে ভিডিও, নইলে ছবি(গুলো)
  $("ncMediaFile").addEventListener("change", function () {
    var files = this.files ? Array.prototype.slice.call(this.files) : [];
    this.value = "";
    if (!files.length) return;
    var vid = files.filter(function (f) { return f.type && f.type.indexOf("video/") === 0; })[0];
    if (vid) {
      if (vid.size > 50 * 1024 * 1024) { toast("Video is larger than 50 MB", "error"); return; }
      if (files.length > 1) toast("Only the video was added — post photos separately", "info");
      ncSetMedia("video", vid);
    } else {
      var photos = ncValidPhotos(files);
      if (photos.length) ncSetMedia("photo", photos);
    }
  });
  $("ncVideoFile").addEventListener("change", function () {
    var f = this.files && this.files[0];
    if (!f) return;
    if (!f.type || f.type.indexOf("video/") !== 0) { toast("Only video files are allowed", "error"); this.value = ""; return; }
    if (f.size > 50 * 1024 * 1024) {
      toast("Video is larger than 50 MB", "error");
      this.value = "";
      return;
    }
    ncSetMedia("video", f);
  });
  $("ncPreviewRemove").addEventListener("click", function () {
    if (!ncState) return;
    ncState.imageFiles = []; ncState.imageUrls = [];
    ncState.videoFile = null; ncState.videoUrl = null;
    ncState.audioFile = null; ncState.audioUrl = null; ncState.audioDuration = null;
    $("ncPhotoFile").value = ""; $("ncVideoFile").value = "";
    paintNcPreview();
    syncNcPostBtn();
  });

  // --- ভয়েস পোস্ট (v35): Voice টাইল → রেকর্ড → Stop-এ প্রিভিউ, Cancel-এ বাতিল ---
  $("ncVoiceTile").addEventListener("click", function () {
    if (!ncState) return;
    startPostVoiceRecording();
  });
  $("ncVoiceStopBtn").addEventListener("click", function () { stopPostVoiceRecording(true); });
  $("ncVoiceCancelBtn").addEventListener("click", function () { cancelPostVoiceRecording(); });

  // --- ব্যাকগ্রাউন্ড রং (শুধু টেক্সট-পোস্টে; মিডিয়া থাকলে নয়) ---
  function paintNcBg() {
    var ta = $("ncText");
    var bg = ncState ? ncState.bg : "";
    ta.classList.toggle("nc-text-colored", !!bg);
    ta.style.background = bg || "";
    document.querySelectorAll("#ncSwatchRow .swatch").forEach(function (s) {
      s.classList.toggle("selected", (s.getAttribute("data-bg") || "") === (bg || ""));
    });
  }
  (function buildSwatches() {
    var row = $("ncSwatchRow");
    var def = el("button", "swatch swatch-default", "Aa");
    def.type = "button";
    def.setAttribute("data-bg", "");
    def.title = "No background";
    def.addEventListener("click", function () {
      if (ncState) { ncState.bg = ""; paintNcBg(); }
    });
    row.appendChild(def);
    NC_BACKGROUNDS.forEach(function (c) {
      var s = el("button", "swatch");
      s.type = "button";
      s.setAttribute("data-bg", c);
      s.style.background = c;
      s.title = "Background color";
      s.addEventListener("click", function () {
        if (!ncState) return;
        if ((ncState.imageFiles && ncState.imageFiles.length) || (ncState.imageUrls && ncState.imageUrls.length) ||
            ncState.videoFile || ncState.videoUrl || ncState.audioFile || ncState.audioUrl || ncVoiceRec) {
          toast("Backgrounds work with text-only posts — remove the photo or video first", "error");
          return;
        }
        if (ncState.poll) { ncState.poll = null; paintNcPoll(); } // ব্যাকগ্রাউন্ড + পোল একসাথে নয়
        ncState.bg = ncState.bg === c ? "" : c;
        paintNcBg();
      });
      row.appendChild(s);
    });
  })();
  $("ncBgTile").addEventListener("click", function () {
    $("ncSwatchRow").classList.toggle("hidden");
  });

  // --- পোল (২–৪টি অপশন; টেক্সট-পোস্টে — মিডিয়া/ব্যাকগ্রাউন্ডের সঙ্গে নয়) ---
  function ncPollValid() {
    if (!ncState || !ncState.poll) return false;
    var filled = ncState.poll.options.map(function (o) { return (o || "").trim().toLowerCase(); })
      .filter(function (o) { return o.length > 0; });
    if (filled.length < 2) return false;
    return new Set(filled).size === filled.length; // একই অপশন দুবার নয়
  }
  // পোল থাকলে তা বৈধ হতেই হবে — অর্ধেক পোল নীরবে ফেলে দিই না (B2)
  function ncPollBlocksSubmit() {
    if (ncState && ncState.poll && !ncPollValid()) { toast(t("poll_need_options"), "error"); return true; }
    return false;
  }
  function paintNcPoll() {
    var row = $("ncPollRow");
    if (!ncState || !ncState.poll) { row.classList.add("hidden"); return; }
    row.classList.remove("hidden");
    var wrap = $("ncPollOpts");
    wrap.innerHTML = "";
    ncState.poll.options.forEach(function (opt, i) {
      var line = el("div", "nc-poll-line");
      var input = document.createElement("input");
      input.type = "text";
      input.className = "nc-poll-opt";
      input.maxLength = 80;
      input.placeholder = "Option " + (i + 1);
      input.value = opt;
      input.setAttribute("aria-label", "Poll option " + (i + 1));
      input.addEventListener("input", function () {
        if (ncState && ncState.poll) ncState.poll.options[i] = this.value;
        syncNcPostBtn();
      });
      line.appendChild(input);
      if (ncState.poll.options.length > 2) {
        var x = el("button", "mini-x-inline"); x.type = "button"; x.title = "Remove option";
        x.innerHTML = icon("close", 16);
        x.addEventListener("click", function () {
          if (!ncState || !ncState.poll) return;
          ncState.poll.options.splice(i, 1);
          paintNcPoll(); syncNcPostBtn();
        });
        line.appendChild(x);
      }
      wrap.appendChild(line);
    });
    $("ncPollAddOpt").classList.toggle("hidden", ncState.poll.options.length >= 4);
  }
  $("ncPollTile").addEventListener("click", function () {
    if (!ncState) return;
    if (ncVoiceRec) { toast(t("voice_media_conflict"), "error"); return; }
    if ((ncState.imageFiles && ncState.imageFiles.length) || (ncState.imageUrls && ncState.imageUrls.length) || ncState.videoFile || ncState.videoUrl || ncState.audioFile || ncState.audioUrl) {
      toast("Polls work with text posts — remove the photo or video first", "error");
      return;
    }
    if (ncState.poll) { ncState.poll = null; }
    else {
      ncState.poll = { options: ["", ""] };
      if (ncState.bg) { ncState.bg = ""; paintNcBg(); } // পোল + রঙিন ব্যাকগ্রাউন্ড একসাথে নয়
    }
    paintNcPoll();
    syncNcPostBtn();
  });
  $("ncPollRemove").addEventListener("click", function () {
    if (!ncState) return;
    ncState.poll = null;
    paintNcPoll(); syncNcPostBtn();
  });
  $("ncPollAddOpt").addEventListener("click", function () {
    if (!ncState || !ncState.poll) return;
    if (ncState.poll.options.length >= 4) return;
    ncState.poll.options.push("");
    paintNcPoll();
    var inputs = document.querySelectorAll("#ncPollOpts .nc-poll-opt");
    if (inputs.length) inputs[inputs.length - 1].focus();
  });

  // --- টেক্সট + Post বাটন ---
  function syncNcPostBtn() {
    var btn = $("composerPostBtn");
    if (!btn) return;
    var has = false;
    if (ncState) {
      has = $("ncText").value.trim().length > 0 || (ncState.imageFiles && ncState.imageFiles.length > 0) ||
        (ncState.imageUrls && ncState.imageUrls.length > 0) || !!ncState.videoFile || !!ncState.videoUrl || !!ncState.audioFile || !!ncState.audioUrl || ncPollValid();
    }
    btn.disabled = !has || ncBusy;
  }
  $("ncText").addEventListener("input", function () {
    this.style.height = "auto";
    this.style.height = Math.min(this.scrollHeight, 320) + "px";
    syncNcPostBtn();
  });
  attachMentionAutocomplete($("ncText"));

  $("composerPostBtn").addEventListener("click", async function () {
    if (!ncState || ncBusy) return;
    if (ncVoiceRec) { toast(t("voice_media_conflict"), "error"); return; }
    if (ncPollBlocksSubmit()) return;
    var snap = ncState; // স্ন্যাপশট: আপলোডের মধ্যে কম্পোজার বদলালেও এই পোস্টই যাবে
    var text = $("ncText").value.trim();
    var files = (snap.imageFiles || []).slice(), vfile = snap.videoFile;
    var wantPoll = ncPollValid();
    if (wantPoll && !text) { toast(t("poll_question_required"), "error"); return; }
    if (!text && !files.length && !(snap.imageUrls || []).length && !vfile && !snap.videoUrl && !wantPoll && !snap.audioFile && !snap.audioUrl) { toast("Write something, add a photo or video, or create a poll", "error"); return; }
    var btn = this;
    ncBusy = true;
    btn.disabled = true; btn.textContent = "Posting…";
    try {
      var imageUrls = (snap.imageUrls || []).slice(), videoUrl = snap.videoUrl || null;
      for (var fi = 0; fi < files.length; fi++) imageUrls.push(await uploadImage(files[fi], "post"));
      if (vfile) videoUrl = await uploadMediaFile(vfile, "videos", 50);
      var audioUrl = snap.audioUrl || null, audioDuration = snap.audioDuration || null;
      if (snap.audioFile) {
        audioUrl = await uploadMediaFile(snap.audioFile, "voice-posts", 25);
        audioDuration = snap.audioDuration || null;
      }
      var imageUrl = imageUrls.length ? imageUrls[0] : null;
      var ins = await sb.from("posts").insert({
        user_id: state.me.id, content: text, image_url: imageUrl, video_url: videoUrl,
        audio_url: audioUrl, audio_duration: audioDuration,
        visibility: (snap.pageId || snap.groupId) ? "public" : (snap.audience || "public"),
        tagged: snap.tags.map(function (t) { return t.id; }),
        location: snap.location ? snap.location.trim() : null,
        feeling: snap.feeling || null,
        bg_color: (!imageUrls.length && !videoUrl && !audioUrl && text && snap.bg) ? snap.bg : null,
        is_poll: wantPoll,
        group_id: snap.groupId || null,
        page_id: snap.pageId || null,
      }).select("id").single();
      if (ins.error) throw ins.error;
      var newId = ins.data && ins.data.id;
      if (newId) {
        if (imageUrls.length > 1) {
          var imIns = await sb.from("post_images").insert(
            imageUrls.map(function (u, i) { return { post_id: newId, image_url: u, position: i }; }));
          if (imIns.error) {
            // ছবি হারিয়ে "Posted" বলি না — পোস্ট ফিরিয়ে নিই, ড্রাফট থাকে
            await sb.from("posts").delete().eq("id", newId);
            throw imIns.error;
          }
        }
        if (wantPoll) {
          var pollTexts = snap.poll.options
            .map(function (o) { return (o || "").trim(); })
            .filter(function (o) { return o.length > 0; });
          var oins = await sb.from("poll_options").insert(
            pollTexts.map(function (txt, i) { return { post_id: newId, option_text: txt, position: i }; }));
          if (oins.error) {
            await sb.from("posts").delete().eq("id", newId);
            throw oins.error;
          }
        }
        // নোটিফিকেশন ব্যর্থ হলে পোস্ট ডুপ্লিকেট হয় না — best-effort
        try {
          for (var i = 0; i < snap.tags.length; i++) {
            // গ্রুপ/পেজ পোস্ট জোর করে public — only_me বাছলেও ট্যাগ নোটিফিকেশন যায় (B9)
            if (snap.audience !== "only_me" || snap.groupId || snap.pageId)
              await notify(snap.tags[i].id, "tag", newId);
          }
          await notifyMentions(text, newId, "post", snap.tags.map(function (tg) { return tg.id; }));
        } catch (e) { /* পোস্ট হয়ে গেছে */ }
      }
      if (snap.draftId) {
        try { await sb.from("post_drafts").delete().eq("id", snap.draftId); } catch (e) { /* ড্রাফট মোছা ঐচ্ছিক */ }
      }
      toast("Posted", "success");
      if (ncState === snap) {
        ncState = null; clearComposerDom();
        if (snap.pageId) navTo("page", snap.pageId);
        else if (snap.groupId) navTo("group", snap.groupId);
        else navTo("feed");
      }
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      ncBusy = false;
      btn.textContent = t("post");
      syncNcPostBtn();
    }
  });

  // ---------------- ড্রাফট + নির্ধারিত পোস্ট (v30) ----------------
  // ক্রন সার্ভার নেই — নির্ধারিত পোস্ট posts.status='scheduled' + scheduled_at
  // হিসেবে বসে; ফিড/প্রোফাইল query-time-এ (isDuePost) সময় না আসা পর্যন্ত
  // লুকিয়ে রাখে, সময় এলে আপনা-আপনি দেখায় (created_at = scheduled_at)।
  // সীমা (সৎভাবে): নির্ধারিত পোস্ট প্রকাশের সময় ট্যাগ/মেনশন নোটিফিকেশন
  // যায় না — সার্ভার-সাইড ট্রিগার ছাড়া সময়মতো নোটিফাই করার উপায় নেই।
  function toLocalInputValue(input) {
    // Date অথবা ISO স্ট্রিং — দুটোই চলবে (ইভেন্ট এডিট স্ট্রিং পাঠায়,
    // নির্ধারিত পোস্ট Date পাঠায়; আগে দ্বিতীয় সংজ্ঞা প্রথমটাকে override
    // করে ইভেন্ট এডিট ভেঙে দিয়েছিল: d.getFullYear is not a function)
    var d = input instanceof Date ? input : new Date(input);
    if (isNaN(d.getTime())) return "";
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      "T" + p(d.getHours()) + ":" + p(d.getMinutes());
  }
  function fmtSchedTime(iso) {
    try {
      return new Date(iso).toLocaleString(undefined,
        { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
    } catch (e) { return iso || ""; }
  }
  function ncPollTexts(snap) {
    snap = snap || ncState;
    if (!snap || !snap.poll) return [];
    return snap.poll.options.map(function (o) { return (o || "").trim(); })
      .filter(function (o) { return o.length > 0; });
  }
  function ncHasContent() {
    if (!ncState) return false;
    return $("ncText").value.trim().length > 0 ||
      (ncState.imageFiles && ncState.imageFiles.length > 0) ||
      (ncState.imageUrls && ncState.imageUrls.length > 0) ||
      !!ncState.videoFile || !!ncState.videoUrl || !!ncState.audioFile || !!ncState.audioUrl || ncPollValid();
  }
  // কম্পোজারের নতুন মিডিয়া আপলোড করে ড্রাফটের পুরনো URL-এর সঙ্গে মিলিয়ে দেয়
  async function collectNcMedia(snap) {
    snap = snap || ncState;
    var imageUrls = (snap.imageUrls || []).slice();
    var files = (snap.imageFiles || []).slice();
    for (var fi = 0; fi < files.length; fi++) imageUrls.push(await uploadImage(files[fi], "post"));
    var videoUrl = snap.videoUrl || null;
    if (snap.videoFile) videoUrl = await uploadMediaFile(snap.videoFile, "videos", 50);
    var audioUrl = snap.audioUrl || null, audioDuration = snap.audioDuration || null;
    if (snap.audioFile) {
      audioUrl = await uploadMediaFile(snap.audioFile, "voice-posts", 25);
      audioDuration = snap.audioDuration || null;
    }
    return { imageUrls: imageUrls, videoUrl: videoUrl, audioUrl: audioUrl, audioDuration: audioDuration };
  }
  // নির্ধারণ (Schedule) শুধু ব্যক্তিগত পোস্টে — গ্রুপ/পেজে নয়
  function paintNcScheduleBtn() {
    var b = $("ncScheduleBtn");
    if (!b) return;
    b.classList.toggle("hidden", !!(ncState && (ncState.groupId || ncState.pageId)));
  }

  // --- ড্রাফট সংরক্ষণ ---
  async function saveDraftFromComposer() {
    if (!ncState || ncBusy) return;
    if (ncVoiceRec) { toast(t("voice_media_conflict"), "error"); return; }
    if (ncPollBlocksSubmit()) return;
    if (!ncHasContent()) { toast(t("draft_empty"), "error"); return; }
    var snap = ncState, text = $("ncText").value.trim();
    var btn = $("ncSaveDraftBtn");
    ncBusy = true; btn.disabled = true;
    try {
      var media = await collectNcMedia(snap);
      var row = {
        user_id: state.me.id, content: text,
        image_urls: media.imageUrls, video_url: media.videoUrl,
        audio_url: media.audioUrl, audio_duration: media.audioDuration,
        visibility: (snap.pageId || snap.groupId) ? "public" : (snap.audience || "public"),
        tagged: snap.tags.map(function (tg) { return tg.id; }),
        location: snap.location ? snap.location.trim() : null,
        feeling: snap.feeling || null,
        bg_color: (!media.imageUrls.length && !media.videoUrl && !media.audioUrl && text && snap.bg) ? snap.bg : null,
        is_poll: !!(snap.poll && ncPollTexts(snap).length >= 2),
        poll_options: ncPollTexts(snap),
        group_id: snap.groupId || null,
        page_id: snap.pageId || null,
        updated_at: new Date().toISOString(),
      };
      var res;
      if (snap.draftId) {
        res = await sb.from("post_drafts").update(row).eq("id", snap.draftId).select("id").single();
      } else {
        res = await sb.from("post_drafts").insert(row).select("id").single();
      }
      if (res.error) throw res.error;
      toast(t("draft_saved"), "success");
      if (ncState === snap) closeComposer();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      ncBusy = false; btn.disabled = false; syncNcPostBtn();
    }
  }
  $("ncSaveDraftBtn").addEventListener("click", saveDraftFromComposer);

  // --- নির্ধারিত পোস্ট (Schedule) ---
  $("ncScheduleBtn").addEventListener("click", function () {
    if (!ncState || ncBusy) return;
    if (ncVoiceRec) { toast(t("voice_media_conflict"), "error"); return; }
    if (ncPollBlocksSubmit()) return;
    if (ncState.groupId || ncState.pageId) { toast(t("schedule_personal_only"), "error"); return; }
    if (ncState.poll && !$("ncText").value.trim()) { toast(t("poll_question_required"), "error"); return; }
    if (!ncHasContent()) { toast(t("draft_empty"), "error"); return; }
    var d = new Date(Date.now() + 24 * 3600 * 1000); // ডিফল্ট: আগামীকাল সকাল ৯টা
    d.setHours(9, 0, 0, 0);
    var input = $("schedInput");
    input.min = toLocalInputValue(new Date(Date.now() + 60 * 1000));
    input.value = toLocalInputValue(d);
    $("schedError").classList.add("hidden");
    $("scheduleModal").classList.remove("hidden");
  });
  $("schedCloseBtn").addEventListener("click", function () { $("scheduleModal").classList.add("hidden"); });
  $("schedCancelBtn").addEventListener("click", function () { $("scheduleModal").classList.add("hidden"); });
  $("schedForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (!ncState || ncBusy) return;
    var errEl = $("schedError");
    var val = $("schedInput").value;
    var at = val ? new Date(val) : null;
    if (!at || isNaN(at.getTime()) || at.getTime() <= Date.now() + 60 * 1000) {
      errEl.textContent = t("schedule_in_past");
      errEl.classList.remove("hidden");
      return;
    }
    var snap = ncState, text = $("ncText").value.trim();
    var btn = $("schedSaveBtn");
    ncBusy = true; btn.disabled = true;
    try {
      var media = await collectNcMedia(snap);
      // আপলোডে সময় পেরিয়ে গেলে অতীতে শিডিউল নয় (B2)
      if (at.getTime() <= Date.now()) throw new Error(t("schedule_in_past"));
      var ins = await sb.from("posts").insert({
        user_id: state.me.id, content: text, image_url: media.imageUrls.length ? media.imageUrls[0] : null,
        video_url: media.videoUrl,
        audio_url: media.audioUrl, audio_duration: media.audioDuration,
        visibility: snap.audience || "public",
        tagged: snap.tags.map(function (tg) { return tg.id; }),
        location: snap.location ? snap.location.trim() : null,
        feeling: snap.feeling || null,
        bg_color: (!media.imageUrls.length && !media.videoUrl && !media.audioUrl && text && snap.bg) ? snap.bg : null,
        is_poll: !!(snap.poll && ncPollTexts(snap).length >= 2),
        group_id: null, page_id: null,
        status: "scheduled",
        scheduled_at: at.toISOString(),
        created_at: at.toISOString(),
      }).select("id").single();
      if (ins.error) throw ins.error;
      var newId = ins.data && ins.data.id;
      if (newId) {
        if (media.imageUrls.length > 1) {
          var imIns = await sb.from("post_images").insert(
            media.imageUrls.map(function (u, i) { return { post_id: newId, image_url: u, position: i }; }));
          if (imIns.error) { await sb.from("posts").delete().eq("id", newId); throw imIns.error; }
        }
        if (snap.poll && ncPollTexts(snap).length >= 2) {
          var oins = await sb.from("poll_options").insert(
            ncPollTexts(snap).map(function (txt, i) { return { post_id: newId, option_text: txt, position: i }; }));
          if (oins.error) {
            await sb.from("posts").delete().eq("id", newId);
            throw oins.error;
          }
        }
      }
      if (snap.draftId) {
        try { await sb.from("post_drafts").delete().eq("id", snap.draftId); } catch (e) { /* noop */ }
      }
      $("scheduleModal").classList.add("hidden");
      toast(t("post_scheduled") + " • " + fmtSchedTime(at.toISOString()), "success");
      if (ncState === snap) closeComposer();
    } catch (e) {
      errEl.textContent = errMsg(e);
      errEl.classList.remove("hidden");
    } finally {
      ncBusy = false; btn.disabled = false; syncNcPostBtn();
    }
  });

  // --- ড্রাফট ও নির্ধারিত পোস্টের তালিকা (মোডাল) ---
  $("ncDraftsBtn").addEventListener("click", openDraftsModal);
  $("draftsCloseBtn").addEventListener("click", function () { $("draftsModal").classList.add("hidden"); });
  function draftSnippet(d) {
    var c = (d.content || "").trim();
    if (c) return c.length > 120 ? c.slice(0, 120) + "…" : c;
    if (d.image_urls && d.image_urls.length) return t("draft_photo");
    if (d.video_url) return t("draft_video");
    if (d.audio_url) return t("draft_voice");
    if (d.is_poll) return t("poll");
    return "";
  }
  function schedSnippet(p) {
    var c = (p.content || "").trim();
    if (c) return c.length > 120 ? c.slice(0, 120) + "…" : c;
    if (p.image_url) return t("draft_photo");
    if (p.video_url) return t("draft_video");
    if (p.audio_url) return t("draft_voice");
    if (p.is_poll) return t("poll");
    return "";
  }
  async function openDraftsModal() {
    $("draftsModal").classList.remove("hidden");
    await loadDraftsModal();
  }
  var draftsSeq = 0;
  async function loadDraftsModal() {
    var seq = ++draftsSeq;
    await publishDueScheduled(); // মেয়াদ পেরোনো শিডিউল আগে প্রকাশ — তালিকায় নয়
    var dList = $("draftsList"), sList = $("schedList");
    dList.innerHTML = '<div class="loading-row">Loading…</div>';
    sList.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var dr = await sb.from("post_drafts").select("*").eq("user_id", state.me.id)
        .order("updated_at", { ascending: false });
      if (dr.error) throw dr.error;
      if (seq !== draftsSeq) return;
      var drafts = dr.data || [];
      dList.innerHTML = "";
      if (!drafts.length) {
        dList.innerHTML = '<div class="empty-note">' + esc(t("no_drafts")) + "</div>";
      }
      drafts.forEach(function (d) {
        var row = el("div", "draft-row");
        var meta = el("div", "draft-meta");
        var tx = el("div", "draft-text"); tx.textContent = draftSnippet(d);
        var tm = el("div", "draft-time"); tm.textContent = timeAgo(d.updated_at || d.created_at);
        meta.appendChild(tx); meta.appendChild(tm);
        var acts = el("div", "draft-actions");
        var resume = el("button", "btn btn-light btn-sm"); resume.type = "button";
        resume.textContent = t("resume");
        resume.addEventListener("click", function () { resumeDraft(d); });
        var del = el("button", "btn btn-light btn-sm"); del.type = "button";
        del.textContent = t("delete_btn");
        del.addEventListener("click", async function () {
          if (!confirm(t("delete_draft_confirm"))) return;
          var r = await sb.from("post_drafts").delete().eq("id", d.id);
          if (r.error) { toast(errMsg(r.error), "error"); return; }
          toast(t("draft_deleted"), "success");
          loadDraftsModal();
        });
        acts.appendChild(resume); acts.appendChild(del);
        row.appendChild(meta); row.appendChild(acts);
        dList.appendChild(row);
      });
    } catch (e) {
      dList.innerHTML = '<div class="empty-note">Could not load drafts. ' + esc(errMsg(e)) + "</div>";
    }
    try {
      var sr = await sb.from("posts")
        .select("id, content, image_url, video_url, audio_url, is_poll, scheduled_at, created_at")
        .eq("user_id", state.me.id).eq("status", "scheduled")
        .order("scheduled_at", { ascending: true });
      if (sr.error) throw sr.error;
      if (seq !== draftsSeq) return;
      var sched = (sr.data || []).filter(function (x) { return new Date(x.scheduled_at).getTime() > Date.now(); });
      sList.innerHTML = "";
      if (!sched.length) {
        sList.innerHTML = '<div class="empty-note">' + esc(t("no_scheduled")) + "</div>";
      }
      sched.forEach(function (p) {
        var row = el("div", "draft-row");
        var meta = el("div", "draft-meta");
        var tx = el("div", "draft-text"); tx.textContent = schedSnippet(p);
        var tm = el("div", "draft-time"); tm.textContent = fmtSchedTime(p.scheduled_at);
        meta.appendChild(tx); meta.appendChild(tm);
        var acts = el("div", "draft-actions");
        var nowBtn = el("button", "btn btn-light btn-sm"); nowBtn.type = "button";
        nowBtn.textContent = t("post_now");
        nowBtn.addEventListener("click", async function () {
          var r = await sb.from("posts").update(
            { status: "published", scheduled_at: null, created_at: new Date().toISOString() })
            .eq("id", p.id).eq("status", "scheduled").select("id");
          if (r.error || !(r.data && r.data.length)) { toast(r.error ? errMsg(r.error) : t("schedule_in_past"), "error"); loadDraftsModal(); return; }
          toast(t("posted_now"), "success");
          loadDraftsModal();
        });
        var timeInput = document.createElement("input");
        timeInput.type = "datetime-local";
        timeInput.className = "sched-edit-input";
        timeInput.value = toLocalInputValue(new Date(p.scheduled_at));
        timeInput.min = toLocalInputValue(new Date(Date.now() + 60 * 1000));
        timeInput.setAttribute("aria-label", t("schedule_time_label"));
        var saveTime = el("button", "btn btn-light btn-sm"); saveTime.type = "button";
        saveTime.textContent = t("save");
        saveTime.addEventListener("click", async function () {
          var at = timeInput.value ? new Date(timeInput.value) : null;
          if (!at || isNaN(at.getTime()) || at.getTime() <= Date.now() + 60 * 1000) {
            toast(t("schedule_in_past"), "error");
            return;
          }
          var r = await sb.from("posts").update(
            { scheduled_at: at.toISOString(), created_at: at.toISOString() })
            .eq("id", p.id).eq("status", "scheduled").select("id");
          if (r.error || !(r.data && r.data.length)) { toast(r.error ? errMsg(r.error) : t("schedule_in_past"), "error"); loadDraftsModal(); return; }
          toast(t("time_updated"), "success");
          loadDraftsModal();
        });
        var cancel = el("button", "btn btn-light btn-sm"); cancel.type = "button";
        cancel.textContent = t("cancel_btn");
        cancel.addEventListener("click", async function () {
          if (!confirm(t("cancel_scheduled_confirm"))) return;
          var r = await sb.from("posts").delete().eq("id", p.id).eq("status", "scheduled").select("id");
          if (r.error || !(r.data && r.data.length)) { toast(r.error ? errMsg(r.error) : t("schedule_in_past"), "error"); loadDraftsModal(); return; }
          toast(t("scheduled_cancelled"), "success");
          loadDraftsModal();
        });
        acts.appendChild(nowBtn); acts.appendChild(timeInput); acts.appendChild(saveTime); acts.appendChild(cancel);
        row.appendChild(meta); row.appendChild(acts);
        sList.appendChild(row);
      });
    } catch (e) {
      sList.innerHTML = '<div class="empty-note">Could not load scheduled posts. ' + esc(errMsg(e)) + "</div>";
    }
  }
  // ড্রাফট কম্পোজারে ফেরানো — ড্রাফট সারি তখনই মোছে না; প্রকাশ/আবার
  // সংরক্ষণের সময় মোছে, যাতে কম্পোজার বন্ধ করলেও ড্রাফট হারায় না (v30)
  async function resumeDraft(d) {
    if (ncVoiceRec) cancelPostVoiceRecording();
    var tagMap = {};
    if (d.tagged && d.tagged.length) {
      try { tagMap = await fetchProfilesByIds(d.tagged); } catch (e) { /* নাম না পেলে ট্যাগ বাদ */ }
    }
    var groupName = "", pageName = "";
    if (d.group_id) {
      try {
        var g = await sb.from("groups").select("name").eq("id", d.group_id).maybeSingle();
        groupName = (g.data && g.data.name) || "";
      } catch (e) { /* noop */ }
    }
    if (d.page_id) {
      try {
        var pg = await sb.from("pages").select("name").eq("id", d.page_id).maybeSingle();
        pageName = (pg.data && pg.data.name) || "";
      } catch (e) { /* noop */ }
    }
    openComposer();
    ncState.draftId = d.id;
    ncState.audience = d.visibility || "public";
    ncState.tags = (d.tagged || []).map(function (id) {
      return { id: id, name: (tagMap[id] && tagMap[id].name) || "" };
    }).filter(function (x) { return !!x.name; });
    ncState.location = d.location || "";
    ncState.feeling = d.feeling || "";
    ncState.bg = d.bg_color || "";
    ncState.imageUrls = (d.image_urls || []).slice();
    ncState.videoUrl = d.video_url || null;
    ncState.audioUrl = d.audio_url || null;
    ncState.audioDuration = (d.audio_duration != null) ? d.audio_duration : null;
    if (Array.isArray(d.poll_options) && d.poll_options.length) {
      ncState.poll = { options: d.poll_options.slice() };
      while (ncState.poll.options.length < 2) ncState.poll.options.push("");
    }
    ncState.groupId = d.group_id || null; ncState.groupName = groupName;
    ncState.pageId = d.page_id || null; ncState.pageName = pageName;
    $("ncText").value = d.content || "";
    $("ncLocationInput").value = ncState.location;
    if (ncState.location) $("ncLocationRow").classList.remove("hidden");
    paintNcAudience(); paintNcChips(); paintNcPreview(); paintNcBg(); paintNcPoll(); syncNcPostBtn();
    $("draftsModal").classList.add("hidden");
  }

  // ---------------- রিলস (ভার্টিক্যাল ভিডিও ফিড) ----------------
  // পোস্টের video_url থাকা পোস্টগুলোই রিল (আলাদা টেবিল নয়)।
  // পেজটা Instagram-ধাঁচে ইমারসিভ: টপবার লুকানো, ভিডিও পুরো স্ক্রিন জুড়ে,
  // ডানে অ্যাকশন রেল, নিচে-বাঁয়ে লেখক + Follow বাটন। রিল তৈরি হয় টপবারের
  // "+" মেনু থেকে (পুরনো Reels-হেডার/Upload বাটন সরিয়ে দেওয়া হয়েছে)।
  var reelObserver = null;
  var reelsSeq = 0;
  var reelPendingFile = null;
  function setupReelObserver() {
    if (reelObserver || !("IntersectionObserver" in window)) return;
    reelObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var v = en.target.querySelector("video");
        if (!v) return;
        if (en.intersectionRatio >= 0.6) {
          if (!v._userPaused) playVideoSmart(v);
          var pid = en.target.getAttribute("data-reel-id");
          var puid = en.target.getAttribute("data-reel-author");
          if (pid && !en.target._viewLogged) {
            en.target._viewLogged = true;
            logPostView({ id: pid, user_id: puid });
          }
        } else {
          v._autoPausing = true;
          try { v.pause(); } catch (e) { /* noop */ }
        }
      });
    }, { root: $("reelsList"), threshold: [0, 0.6, 1] });
  }
  function observeReelSlide(slide) {
    setupReelObserver();
    if (reelObserver) reelObserver.observe(slide);
  }
  function releaseReels() {
    var list = $("reelsList");
    if (reelObserver) { try { reelObserver.disconnect(); } catch (e) { /* noop */ } reelObserver = null; }
    if (list) list.querySelectorAll("video").forEach(function (v) {
      v._autoPausing = true;
      try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) { /* noop */ }
    });
  }
  // ভিডিও পোস্ট ব্যাচে ব্যাচে এনে দৃশ্যমান ৫০টা ভরি (ফিল্টারে স্লট নষ্ট নয়)
  async function fetchVideoPosts() {
    var out = [];
    var seen = {};
    for (var batch = 0; batch < 6 && out.length < 50; batch++) {
      var res = await sb.from("posts").select(POST_SELECT)
        .not("video_url", "is", null)
        .order("created_at", { ascending: false })
        .range(batch * 50, batch * 50 + 49);
      if (res.error) throw res.error;
      var raw = res.data || [];
      if (!raw.length) break;
      var posts = await enrichPosts(raw.map(normalizePost));
      posts.forEach(function (p) {
        if (!seen[p.id] && canViewPost(p) && !isHiddenPost(p.id)) {
          seen[p.id] = true;
          out.push(p);
        }
      });
      if (raw.length < 50) break;
    }
    return out.slice(0, 50);
  }
  async function loadReels() {
    var seq = ++reelsSeq;
    $("reelsLoading").classList.remove("hidden");
    $("reelsEmpty").classList.add("hidden");
    var list = $("reelsList");
    releaseReels();
    list.innerHTML = "";
    try {
      var posts = await fetchVideoPosts();
      if (seq !== reelsSeq) return;
      $("reelsLoading").classList.add("hidden");
      if (!posts.length) {
        $("reelsEmpty").classList.remove("hidden");
        return;
      }
      posts.forEach(function (p) { list.appendChild(reelSlide(p)); });
    } catch (e) {
      if (seq !== reelsSeq) return;
      $("reelsLoading").classList.add("hidden");
      list.innerHTML = '<div class="empty-note">Could not load reels. ' + esc(errMsg(e)) + "</div>";
    }
  }
  // ---------------- গ্রুপ ----------------
  var groupsSeq = 0, groupSeq = 0;
  var currentGroup = null;        // খোলা গ্রুপ { id, name, description, privacy, rules, created_by, ... }
  var currentGroupMembers = [];   // [{ user_id, role, profiles }]
  var myGroupIds = new Set();
  var myJoinRequestId = null;     // খোলা ব্যক্তিগত গ্রুপে আমার মুলতুবি অনুরোধের id (না থাকলে null)

  async function groupMemberCounts(ids) {
    var counts = {};
    if (!ids.length) return counts;
    try {
      // v55 RPC: private গ্রুপের সদস্য-তালিকা বন্ধ, কিন্তু সংখ্যা ঠিক থাকে;
      // ১০০০-সারির cap-ও নেই (B8)
      var rpc = await sb.rpc("group_member_counts", { p_ids: ids });
      if (!rpc.error && rpc.data) {
        rpc.data.forEach(function (x) { counts[x.group_id] = +x.member_count || 0; });
        return counts;
      }
      var rows = await fetchAllRows(function () {
        return sb.from("group_members").select("group_id").in("group_id", ids);
      });
      rows.forEach(function (x) { counts[x.group_id] = (counts[x.group_id] || 0) + 1; });
    } catch (e) { /* সদস্য-সংখ্যা ঐচ্ছিক */ }
    return counts;
  }
  function renderGroupList(wrap, groups, counts) {
    wrap.innerHTML = "";
    groups.forEach(function (g) {
      var row = el("button", "group-row");
      row.type = "button";
      var n = counts[g.id] || 0;
      row.innerHTML = '<span class="group-row-ico">' + icon("groups", 22) + '</span>' +
        '<span class="group-row-meta"><span class="group-row-name">' + esc(g.name) + "</span><br>" +
        '<span class="group-row-desc">' + esc((g.description || "").slice(0, 90)) + ((g.description || "").length > 90 ? "…" : "") + "</span><br>" +
        '<span class="group-row-count">' + bn(n) + (n === 1 ? " member" : " members") + "</span>" +
        (g.privacy === "private" ? '<br><span class="group-privacy-badge">' + icon("lock", 12) + " " + esc(t("group_private")) + "</span>" : "") + "</span>";
      row.addEventListener("click", function () { navTo("group", g.id); });
      wrap.appendChild(row);
    });
  }
  async function loadGroups() {
    var seq = ++groupsSeq;
    try {
      var r = await sb.from("groups").select("id, name, description, privacy, created_by, created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var all = r.data || [];
      await refreshMyGroups();
      // B8: আমার গ্রুপ নতুন ১০০-র বাইরে হলেও "My groups"-এ থাকবে
      var missingMine = Array.from(myGroupIds).filter(function (gid) {
        return !all.some(function (g) { return g.id === gid; });
      });
      if (missingMine.length) {
        var mr2 = await sb.from("groups")
          .select("id, name, description, privacy, created_by, created_at")
          .in("id", missingMine);
        if (!mr2.error) all = all.concat(mr2.data || []);
      }
      var counts = await groupMemberCounts(all.map(function (g) { return g.id; }));
      if (seq !== groupsSeq) return;
      var mine = all.filter(function (g) { return myGroupIds.has(g.id); });
      var rest = all.filter(function (g) { return !myGroupIds.has(g.id); });
      renderGroupList($("myGroupsList"), mine, counts);
      renderGroupList($("allGroupsList"), rest, counts);
      $("myGroupsEmpty").classList.toggle("hidden", mine.length > 0);
      $("allGroupsEmpty").classList.toggle("hidden", all.length > 0);
    } catch (e) {
      toast("Couldn't load groups: " + errMsg(e), "error");
    }
  }
  $("createGroupBtn").addEventListener("click", function () {
    $("groupCreateForm").classList.remove("hidden");
    $("groupNameInput").focus();
  });
  $("groupCreateCancel").addEventListener("click", function () {
    $("groupCreateForm").classList.add("hidden");
    $("groupNameInput").value = ""; $("groupDescInput").value = "";
    $("groupPrivacyInput").value = "public";
  });
  $("groupCreateSubmit").addEventListener("click", async function () {
    var name = $("groupNameInput").value.trim();
    var desc = $("groupDescInput").value.trim();
    if (!name) { toast("Give your group a name", "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      // v8.6: গোপনীয়তা বাছাই — ব্যক্তিগত হলে শুধু সদস্যরা পোস্ট দেখে,
      // যোগ দিতে অ্যাডমিনের অনুমোদন লাগে
      var privacy = $("groupPrivacyInput").value === "private" ? "private" : "public";
      var ins = await sb.from("groups").insert({ name: name, description: desc, privacy: privacy, created_by: state.me.id }).select("id").single();
      if (ins.error) throw ins.error;
      var gid = ins.data && ins.data.id;
      if (!gid) throw new Error("Group was not created");
      var mi = await sb.from("group_members").insert({ group_id: gid, user_id: state.me.id, role: "admin" });
      if (mi.error) {
        // সদস্যপদ বসেনি — অনাথ গ্রুপ ফেলে রাখি না (B8)
        try { await sb.from("groups").delete().eq("id", gid); } catch (e2) { /* noop */ }
        throw mi.error;
      }
      myGroupIds.add(gid);
      $("groupCreateForm").classList.add("hidden");
      $("groupNameInput").value = ""; $("groupDescInput").value = "";
      $("groupPrivacyInput").value = "public";
      toast("Group created");
      navTo("group", gid);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  // গ্রুপের মেটা লাইন (সদস্য-সংখ্যা + গোপনীয়তা + নির্মাতা-নোট) এক জায়গায়
  function paintGrpMeta() {
    if (!currentGroup) return;
    $("grpMeta").textContent = bn(currentGroupMembers.length) +
      (currentGroupMembers.length === 1 ? " member" : " members") +
      " · " + (currentGroup.privacy === "private" ? t("group_private") : t("group_public")) +
      (currentGroup.created_by === state.me.id ? " · Created by you" : "");
  }

  async function loadGroup(gid) {
    var seq = ++groupSeq;
    if (!gid) { navTo("groups"); return; }
    try {
      var r = await sb.from("groups").select("id, name, description, privacy, rules, created_by, created_at").eq("id", gid).single();
      if (r.error) throw r.error;
      var g = r.data;
      if (!g) { toast("Group not found", "error"); navTo("groups"); return; }
      var memberRows = await fetchAllRows(function () {
        return sb.from("group_members")
          .select("user_id, role, profiles!group_members_user_id_fkey ( id, name, username, avatar_url, verified )")
          .eq("group_id", gid).order("created_at", { ascending: true });
      });
      var isMember = memberRows.some(function (x) { return x.user_id === state.me.id; });
      var isCreator = g.created_by === state.me.id;
      var isAdmin = memberRows.some(function (x) { return x.user_id === state.me.id && x.role === "admin"; });
      var isPrivate = g.privacy === "private";
      // ব্যক্তিগত গ্রুপের ভেতর (পোস্ট/সদস্য-তালিকা) শুধু সদস্যরাই দেখে
      var canSeeInside = isMember || !isPrivate;
      // ব্যক্তিগত গ্রুপে সদস্য না হলে আমার মুলতুবি অনুরোধ আছে কি না
      var pendingReqId = null;
      if (isPrivate && !isMember) {
        try {
          var qr = await sb.from("group_join_requests").select("id")
            .eq("group_id", gid).eq("user_id", state.me.id).maybeSingle();
          if (qr.data && qr.data.id) pendingReqId = qr.data.id;
        } catch (e) { /* অনুরোধ না থাকলে Join-ই দেখাই */ }
      }
      var posts = [];
      if (canSeeInside) {
        var pr = await sb.from("posts").select(POST_SELECT).eq("group_id", gid)
          .order("created_at", { ascending: false }).limit(50);
        if (pr.error) throw pr.error;
        posts = await enrichPosts((pr.data || []).map(normalizePost));
        posts = posts.filter(function (p) { return canViewPost(p); });
      }
      if (seq !== groupSeq) return; // পুরনো লোড currentGroup দখল করবে না (B8)
      currentGroup = g;
      currentGroupMembers = memberRows;
      myJoinRequestId = pendingReqId;
      if (isMember) myGroupIds.add(gid); else myGroupIds.delete(gid);
      $("grpName").textContent = g.name;
      $("grpDesc").textContent = g.description || "";
      paintGrpMeta();
      var joinBtn = $("grpJoinBtn");
      var cancelBtn = $("grpCancelReqBtn");
      $("grpAddBtn").classList.toggle("hidden", !isAdmin); // শুধু অ্যাডমিন বন্ধু যোগ করতে পারে
      $("grpEditBtn").classList.toggle("hidden", !isAdmin); // v8.6: অ্যাডমিন গ্রুপ সম্পাদনা করে
      // নিয়ম — থাকলে সবাই দেখে (ভেতরে ঢুকতে না পারলেও, সিদ্ধান্ত নিতে সাহায্য করে)
      $("grpRulesCard").classList.toggle("hidden", !(g.rules || "").trim());
      $("grpRulesText").textContent = g.rules || "";
      // ব্যক্তিগত গ্রুপে সদস্য নয় — পোস্ট/সদস্য/কম্পোজার লুকিয়ে নোটিশ দেখাই
      $("grpPrivateNotice").classList.toggle("hidden", canSeeInside);
      $("grpPostList").classList.toggle("hidden", !canSeeInside);
      $("grpPostEmpty").classList.toggle("hidden", !canSeeInside || posts.length > 0);
      $("grpComposerCard").classList.toggle("hidden", !isMember);
      $("grpMemberList").classList.toggle("hidden", !canSeeInside);
      $("grpMembersTitle").classList.toggle("hidden", !canSeeInside);
      if (isCreator) {
        joinBtn.classList.add("hidden"); // নির্মাতা গ্রুপ ছাড়তে পারে না — অ্যাডমিন থাকে
        cancelBtn.classList.add("hidden");
      } else if (isMember) {
        joinBtn.classList.remove("hidden");
        joinBtn.textContent = "Leave group";
        joinBtn.className = "btn btn-light";
        joinBtn.disabled = false;
        cancelBtn.classList.add("hidden");
      } else if (isPrivate) {
        // ব্যক্তিগত: সরাসরি যোগ নয় — অনুরোধ পাঠাতে হয়, অ্যাডমিন অনুমোদন করে
        joinBtn.classList.remove("hidden");
        joinBtn.textContent = myJoinRequestId ? t("request_sent") : t("request_to_join");
        joinBtn.className = "btn btn-primary";
        joinBtn.disabled = !!myJoinRequestId;
        cancelBtn.classList.toggle("hidden", !myJoinRequestId);
      } else {
        joinBtn.classList.remove("hidden");
        joinBtn.textContent = "Join group";
        joinBtn.className = "btn btn-primary";
        joinBtn.disabled = false;
        cancelBtn.classList.add("hidden");
      }
      var mlist = $("grpMemberList");
      mlist.innerHTML = "";
      if (canSeeInside) currentGroupMembers.forEach(appendMemberRow);
      setAvatar("grpComposerAvatar", "grpComposerAvatarFallback", state.me);
      var wrap = $("grpPostList");
      releaseFeedVideos(wrap);
      wrap.innerHTML = "";
      posts.forEach(function (p) { wrap.appendChild(postCard(p)); });
      // অ্যাডমিনের কাছে মুলতুবি যোগদানের অনুরোধের তালিকা (v8.6)
      if (isAdmin) loadGroupJoinRequests(gid, seq);
      else { $("grpRequestsCard").classList.add("hidden"); }
    } catch (e) {
      toast("Couldn't load group: " + errMsg(e), "error");
      navTo("groups");
    }
  }
  // গ্রুপ-অনুরোধের নোটিফিকেশন: detail "request:<group-id>" / "approved:<group-id>"
  async function notifyGroupRequest(recipientId, kind, groupId) {
    await notify(recipientId, "group_request", null, kind + ":" + groupId);
  }
  async function notifyGroupAdminsOfRequest(groupId) {
    // অ্যাডমিন + নির্মাতা সবাইকে (নিজেকে নয়) — একজনের বেশি অ্যাডমিন থাকতে পারে
    var ids = {};
    currentGroupMembers.forEach(function (x) {
      if (x.role === "admin" && x.user_id && x.user_id !== state.me.id) ids[x.user_id] = true;
    });
    if (currentGroup && currentGroup.created_by && currentGroup.created_by !== state.me.id) ids[currentGroup.created_by] = true;
    var list = Object.keys(ids);
    for (var i = 0; i < list.length; i++) {
      await notifyGroupRequest(list[i], "request", groupId);
    }
  }
  $("grpJoinBtn").addEventListener("click", async function () {
    if (!currentGroup) return;
    var btn = this; btn.disabled = true;
    var isMember = currentGroupMembers.some(function (x) { return x.user_id === state.me.id; });
    try {
      var res;
      if (isMember) {
        res = await sb.from("group_members").delete().eq("group_id", currentGroup.id).eq("user_id", state.me.id).select("id");
        if (res.error) throw res.error;
        if (!res.data || !res.data.length) throw new Error("Could not leave the group");
        myGroupIds.delete(currentGroup.id);
        toast("You left " + currentGroup.name);
      } else if (currentGroup.privacy === "private") {
        // ব্যক্তিগত গ্রুপ: অনুরোধ পাঠাই — সরাসরি সদস্য হওয়া যায় না (v25 পলিসি)
        if (myJoinRequestId) { loadGroup(currentGroup.id); return; }
        res = await sb.from("group_join_requests").insert({ group_id: currentGroup.id, user_id: state.me.id });
        if (res.error) throw res.error;
        await notifyGroupAdminsOfRequest(currentGroup.id);
        toast(t("group_requested"));
      } else {
        res = await sb.from("group_members").insert({ group_id: currentGroup.id, user_id: state.me.id, role: "member" });
        if (res.error) throw res.error;
        myGroupIds.add(currentGroup.id);
        toast("You joined " + currentGroup.name);
      }
      loadGroup(currentGroup.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  $("grpCancelReqBtn").addEventListener("click", async function () {
    if (!currentGroup || !myJoinRequestId) return;
    var btn = this; btn.disabled = true;
    try {
      var res = await sb.from("group_join_requests").delete().eq("id", myJoinRequestId).select("id");
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("Request no longer exists");
      myJoinRequestId = null;
      toast(t("request_cancelled"));
      loadGroup(currentGroup.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  // ---------------- যোগদানের অনুরোধ (অ্যাডমিন: অনুমোদন/প্রত্যাখ্যান) ----------------
  async function loadGroupJoinRequests(gid, seq) {
    gid = gid || (currentGroup && currentGroup.id);
    if (!gid) return;
    var card = $("grpRequestsCard"), list = $("grpRequestsList");
    card.classList.remove("hidden");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var reqs = await fetchAllRows(function () {
        return sb.from("group_join_requests").select("id, user_id, created_at")
          .eq("group_id", gid).order("created_at", { ascending: true });
      });
      var map = await fetchProfilesByIds(reqs.map(function (x) { return x.user_id; }));
      if (!currentGroup || currentGroup.id !== gid) return; // অন্য গ্রুপে চলে গেছি
      if (seq != null && seq !== groupSeq) return;
      list.innerHTML = "";
      reqs.forEach(function (req) {
        var p = map[req.user_id] || { name: "User" };
        var row = el("div", "person-row");
        var av = el("span"); av.innerHTML = avatarHTML(p);
        row.appendChild(av);
        var info = el("div", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div><div class="p-user">' +
          esc(timeAgo(req.created_at)) + "</div>";
        row.appendChild(info);
        var acts = el("div", "person-actions wrap");
        var okBtn = el("button", "btn btn-primary", t("approve"));
        okBtn.type = "button";
        okBtn.addEventListener("click", function () { approveJoinRequest(req, p, okBtn); });
        acts.appendChild(okBtn);
        var noBtn = el("button", "btn btn-light", t("decline"));
        noBtn.type = "button";
        noBtn.addEventListener("click", function () { declineJoinRequest(req, noBtn); });
        acts.appendChild(noBtn);
        row.appendChild(acts);
        list.appendChild(row);
      });
      $("grpRequestsEmpty").classList.toggle("hidden", reqs.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load join requests: " + errMsg(e), "error");
    }
  }
  async function approveJoinRequest(req, person, btn) {
    if (!currentGroup || !req) return;
    btn.disabled = true;
    try {
      // v55 atomic RPC: সদস্য যোগ + অনুরোধ মোছা একসাথে (আগে মাঝখানে
      // ব্যর্থ হলে অনুরোধ আটকে যেত, B8)
      var rpc = await sb.rpc("approve_group_join_request", { p_request_id: req.id });
      if (rpc.error) throw rpc.error;
      if (rpc.data !== true) throw new Error("Request no longer exists");
      await notifyGroupRequest(req.user_id, "approved", currentGroup.id);
      toast(t("request_approved").replace("{name}", (person && person.name) || "User"), "success");
      loadGroup(currentGroup.id);
    } catch (e) {
      btn.disabled = false;
      toast(errMsg(e), "error");
    }
  }
  async function declineJoinRequest(req, btn) {
    if (!currentGroup || !req) return;
    btn.disabled = true;
    try {
      var del = await sb.from("group_join_requests").delete().eq("id", req.id).select("id");
      if (del.error) throw del.error;
      if (!del.data || !del.data.length) throw new Error("Request no longer exists");
      toast(t("request_declined"));
      loadGroup(currentGroup.id);
    } catch (e) {
      btn.disabled = false;
      toast(errMsg(e), "error");
    }
  }

  // ---------------- গ্রুপ সম্পাদনা (অ্যাডমিন: নাম/বিবরণ/গোপনীয়তা/নিয়ম) ----------------
  function openGroupEditModal() {
    if (!currentGroup) return;
    $("grpEditName").value = currentGroup.name || "";
    $("grpEditDesc").value = currentGroup.description || "";
    $("grpEditPrivacy").value = currentGroup.privacy === "private" ? "private" : "public";
    $("grpEditRules").value = currentGroup.rules || "";
    $("groupEditModal").classList.remove("hidden");
    $("grpEditName").focus();
  }
  function closeGroupEditModal() { $("groupEditModal").classList.add("hidden"); }
  $("grpEditBtn").addEventListener("click", openGroupEditModal);
  $("groupEditCloseBtn").addEventListener("click", closeGroupEditModal);
  $("grpEditCancelBtn").addEventListener("click", closeGroupEditModal);
  $("groupEditModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeGroupEditModal();
  });
  $("grpEditSave").addEventListener("click", async function () {
    if (!currentGroup) return;
    var name = $("grpEditName").value.trim();
    if (!name) { toast(t("group_name_required"), "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      var upd = await sb.from("groups").update({
        name: name,
        description: $("grpEditDesc").value.trim(),
        privacy: $("grpEditPrivacy").value === "private" ? "private" : "public",
        rules: $("grpEditRules").value.trim(),
      }).eq("id", currentGroup.id).select("id");
      if (upd.error) throw upd.error;
      if (!upd.data || !upd.data.length) throw new Error("Group not found");
      closeGroupEditModal();
      toast(t("group_updated"), "success");
      loadGroup(currentGroup.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  $("grpComposerPill").addEventListener("click", function () {
    if (!currentGroup) return;
    openComposer({ groupId: currentGroup.id, groupName: currentGroup.name });
  });

  function appendMemberRow(mm) {
    var p = mm.profiles || { name: "User" };
    var wrap = el("div", "member-row-wrap");
    var row = el("button", "member-row");
    row.type = "button";
    row.innerHTML = avatarHTML(p) + '<span class="member-row-meta"><b>' + nameHtml(p) + "</b><br>" +
      '<span class="member-row-sub">' + (mm.role === "admin" ? "Admin" : "Member") + "</span></span>";
    row.addEventListener("click", function () { navTo("profile", p.id); });
    wrap.appendChild(row);
    // নির্মাতা যেকোনো সদস্য, অ্যাডমিন শুধু সাধারণ সদস্য সরাতে পারে (B8)
    var iAmAdmin = currentGroupMembers.some(function (x) { return x.user_id === state.me.id && x.role === "admin"; });
    var iAmCreator = currentGroup && currentGroup.created_by === state.me.id;
    if (p.id && p.id !== state.me.id && currentGroup && p.id !== currentGroup.created_by &&
        (iAmCreator || (iAmAdmin && mm.role !== "admin"))) {
      var rmBtn = el("button", "btn btn-light", t("remove_member"));
      rmBtn.addEventListener("click", function () { removeMemberFromGroup(mm, wrap, rmBtn); });
      wrap.appendChild(rmBtn);
    }
    $("grpMemberList").appendChild(wrap);
  }

  async function removeMemberFromGroup(mm, wrap, btn) {
    if (!currentGroup || !mm || !mm.profiles || !mm.profiles.id) return;
    var name = mm.profiles.name || "User";
    btn.disabled = true;
    try {
      var res = await sb.from("group_members").delete()
        .eq("group_id", currentGroup.id).eq("user_id", mm.profiles.id).select("id");
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("Could not remove this member");
      currentGroupMembers = currentGroupMembers.filter(function (x) { return x.user_id !== mm.profiles.id; });
      wrap.remove();
      paintGrpMeta();
      toast(t("removed_from_group").replace("{name}", name), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't remove: " + errMsg(e), "error");
    }
  }

  // ---------------- গ্রুপে সদস্য যোগ করা (শুধু অ্যাডমিন; migration v9-এর পলিসি) ----------------
  var addMembersCache = [];
  function openAddMembersPicker() {
    if (!currentGroup) return;
    $("addMembersModal").classList.remove("hidden");
    $("addMembersSearch").value = "";
    loadAddMembersFriends();
  }
  function closeAddMembersPicker() { $("addMembersModal").classList.add("hidden"); }
  $("grpAddBtn").addEventListener("click", openAddMembersPicker);
  $("addMembersCloseBtn").addEventListener("click", closeAddMembersPicker);
  $("addMembersModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeAddMembersPicker();
  });
  $("addMembersSearch").addEventListener("input", function () {
    renderAddMembersList(this.value.trim());
  });
  async function loadAddMembersFriends() {
    var list = $("addMembersList");
    list.innerHTML = "";
    try {
      var memberIds = new Set(currentGroupMembers.map(function (m) { return m.user_id; }));
      var ids = Array.from(state.friends).filter(function (id) {
        return id !== state.me.id && !memberIds.has(id) && !isBlockedEither(id);
      });
      var map = await fetchProfilesByIds(ids);
      addMembersCache = ids.map(function (id) { return map[id]; })
        .filter(function (p) { return p && !p.is_banned; });
    } catch (e) { addMembersCache = []; }
    renderAddMembersList($("addMembersSearch").value.trim());
  }
  function renderAddMembersList(q) {
    var list = $("addMembersList");
    list.innerHTML = "";
    var needle = (q || "").toLowerCase();
    var rows = addMembersCache.filter(function (p) {
      if (!needle) return true;
      return (p.name || "").toLowerCase().indexOf(needle) !== -1 ||
        (p.username || "").toLowerCase().indexOf(needle) !== -1;
    });
    rows.forEach(function (p) {
      var row = el("div", "person-row");
      var av = el("span"); av.innerHTML = avatarHTML(p);
      row.appendChild(av);
      var info = el("div", "person-info");
      info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>';
      row.appendChild(info);
      var acts = el("div", "person-actions");
      var addBtn = el("button", "btn btn-light", t("add"));
      addBtn.type = "button";
      addBtn.addEventListener("click", function () { addMemberToGroup(p, addBtn); });
      acts.appendChild(addBtn);
      row.appendChild(acts);
      list.appendChild(row);
    });
    $("addMembersEmpty").classList.toggle("hidden", rows.length > 0);
  }
  async function addMemberToGroup(person, btn) {
    if (!currentGroup || !person) return;
    btn.disabled = true;
    try {
      var ins = await sb.from("group_members").insert({
        group_id: currentGroup.id, user_id: person.id, role: "member",
      });
      if (ins.error) throw ins.error;
      // স্থানীয় অবস্থা সঙ্গে সঙ্গে হালনাগাদ করি — মোডাল খোলা রেখেই
      currentGroupMembers.push({ user_id: person.id, role: "member", profiles: person });
      appendMemberRow({ user_id: person.id, role: "member", profiles: person });
      paintGrpMeta();
      addMembersCache = addMembersCache.filter(function (p) { return p.id !== person.id; });
      renderAddMembersList($("addMembersSearch").value.trim());
      toast(t("added_to_group").replace("{name}", person.name || "User"), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't add: " + errMsg(e), "error");
    }
  }

  // ---------------- পেজ (batch-2 item 11) ----------------
  // গ্রুপের ধাঁচ: pages ≈ groups, page_admins ≈ group_members(admin),
  // page_followers ≈ follows। পেজের পোস্ট posts.page_id-এ থাকে (v20)।
  var pagesSeq = 0, pageSeq = 0;
  var currentPage = null;        // খোলা পেজ { id, name, category, about, avatar_url, cover_url, created_by, ... }
  var currentPageAdmins = [];    // [{ user_id, profiles }]
  var currentPageFollowers = []; // [{ user_id, profiles }]
  var currentPagePosts = [];
  var currentPageTab = "posts";  // posts | photos | about

  async function pageFollowerCounts(ids) {
    var counts = {};
    if (!ids.length) return counts;
    try {
      var rpc = await sb.rpc("page_follower_counts", { p_ids: ids });
      if (!rpc.error && rpc.data) {
        rpc.data.forEach(function (x) { counts[x.page_id] = +x.follower_count || 0; });
        return counts;
      }
      var rows = await fetchAllRows(function () {
        return sb.from("page_followers").select("page_id").in("page_id", ids);
      });
      rows.forEach(function (x) { counts[x.page_id] = (counts[x.page_id] || 0) + 1; });
    } catch (e) { /* ফলোয়ার-সংখ্যা ঐচ্ছিক */ }
    return counts;
  }
  function renderPageList(wrap, pages, counts) {
    wrap.innerHTML = "";
    pages.forEach(function (pg) {
      var row = el("button", "group-row");
      row.type = "button";
      var n = counts[pg.id] || 0;
      var av = pg.avatar_url
        ? '<img class="avatar-img" src="' + esc(pg.avatar_url) + '" alt="">'
        : '<span class="group-row-ico">' + icon("flag", 22) + "</span>";
      row.innerHTML = av +
        '<span class="group-row-meta"><span class="group-row-name">' + esc(pg.name) + "</span><br>" +
        '<span class="group-row-desc">' + esc(pg.category || "Page") + "</span><br>" +
        '<span class="group-row-count">' + bn(n) + (n === 1 ? " follower" : " followers") + "</span></span>";
      row.addEventListener("click", function () { navTo("page", pg.id); });
      wrap.appendChild(row);
    });
  }
  async function loadPages() {
    var seq = ++pagesSeq;
    try {
      var r = await sb.from("pages").select("id, name, category, about, avatar_url, cover_url, created_by, created_at")
        .order("created_at", { ascending: false }).limit(100);
      if (r.error) throw r.error;
      var all = r.data || [];
      await refreshMyPages();
      var wantIds = Array.from(state.myPageAdminIds).concat(Array.from(state.myPageIds))
        .filter(function (pid) { return !all.some(function (pg) { return pg.id === pid; }); });
      if (wantIds.length) {
        var wr = await sb.from("pages")
          .select("id, name, category, about, avatar_url, cover_url, created_by, created_at")
          .in("id", wantIds);
        if (!wr.error) all = all.concat(wr.data || []);
      }
      var counts = await pageFollowerCounts(all.map(function (pg) { return pg.id; }));
      if (seq !== pagesSeq) return;
      var mine = all.filter(function (pg) { return isPageAdmin(pg.id); });
      var followed = all.filter(function (pg) { return !isPageAdmin(pg.id) && isPageFollower(pg.id); });
      var rest = all.filter(function (pg) { return !isPageAdmin(pg.id) && !isPageFollower(pg.id); });
      renderPageList($("myPagesList"), mine, counts);
      renderPageList($("followedPagesList"), followed, counts);
      renderPageList($("allPagesList"), rest, counts);
      $("myPagesEmpty").classList.toggle("hidden", mine.length > 0);
      $("followedPagesEmpty").classList.toggle("hidden", followed.length > 0);
      $("allPagesEmpty").classList.toggle("hidden", all.length > 0);
    } catch (e) {
      toast("Couldn't load pages: " + errMsg(e), "error");
    }
  }
  $("createPageBtn").addEventListener("click", function () {
    $("pageCreateForm").classList.remove("hidden");
    $("pageNameInput").focus();
  });
  $("pageCreateCancel").addEventListener("click", function () {
    $("pageCreateForm").classList.add("hidden");
    $("pageNameInput").value = ""; $("pageCategoryInput").value = ""; $("pageAboutInput").value = "";
    $("pageAvatarInput").value = ""; $("pageCoverInput").value = "";
  });
  $("pageCreateSubmit").addEventListener("click", async function () {
    var name = $("pageNameInput").value.trim();
    var category = $("pageCategoryInput").value.trim();
    var about = $("pageAboutInput").value.trim();
    if (!name) { toast(t("page_name_required"), "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      var avatarUrl = null, coverUrl = null;
      if ($("pageAvatarInput").files && $("pageAvatarInput").files[0]) {
        avatarUrl = await uploadImage($("pageAvatarInput").files[0], "page-avatar");
      }
      if ($("pageCoverInput").files && $("pageCoverInput").files[0]) {
        coverUrl = await uploadImage($("pageCoverInput").files[0], "page-cover");
      }
      var ins = await sb.from("pages").insert({
        name: name, category: category, about: about,
        avatar_url: avatarUrl, cover_url: coverUrl, created_by: state.me.id,
      }).select("id").single();
      if (ins.error) throw ins.error;
      var pid = ins.data && ins.data.id;
      if (!pid) throw new Error("Page was not created");
      // নির্মাতা নিজেই প্রথম অ্যাডমিন (RLS: page_admins_insert_admin —
      // is_page_admin(নির্মাতা) সত্য, তাই এই insert চলে)
      var ai = await sb.from("page_admins").insert({ page_id: pid, user_id: state.me.id });
      if (ai.error) {
        try { await sb.from("pages").delete().eq("id", pid); } catch (e2) { /* noop */ }
        throw ai.error;
      }
      state.myPageAdminIds.add(pid);
      $("pageCreateForm").classList.add("hidden");
      $("pageNameInput").value = ""; $("pageCategoryInput").value = ""; $("pageAboutInput").value = "";
      $("pageAvatarInput").value = ""; $("pageCoverInput").value = "";
      toast(t("page_created"), "success");
      navTo("page", pid);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  function setPageTab(tab) {
    currentPageTab = tab;
    document.querySelectorAll("#pageTabs [data-ptab-view]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-ptab-view") === tab);
    });
    $("pageViewPosts").classList.toggle("hidden", tab !== "posts");
    $("pageViewPhotos").classList.toggle("hidden", tab !== "photos");
    $("pageViewAbout").classList.toggle("hidden", tab !== "about");
    $("pageViewInsights").classList.toggle("hidden", tab !== "insights");
    // ইনসাইটস ট্যাব খুললেই ডেটা তুলি (অ্যাডমিন ছাড়া ট্যাবটি লুকানো থাকে,
    // তবু রক্ষণশীলভাবে ভেতরেও পরীক্ষা করি)
    if (tab === "insights") loadPageInsights();
  }
  document.querySelectorAll("#pageTabs [data-ptab-view]").forEach(function (b) {
    b.addEventListener("click", function () { setPageTab(b.getAttribute("data-ptab-view")); });
  });

  // ---- পেজ ইনসাইটস (v49, batch-3 item 27) ---------------------------------
  // সব সংখ্যা আসল সারি থেকেই: ফলোয়ার page_followers.created_at থেকে,
  // ভিউ page_post_view_counts RPC থেকে (v49), লাইক normalizePost-এর
  // likeCount থেকে (likes-এর select পলিসি using(true))। কোনো অনুমান বা
  // নমুনা-সংখ্যা নেই — সারি না থাকলে ০-ই দেখায়।
  var INSIGHTS_WEEKS = 8;
  var pageInsightsSeq = 0;

  // সপ্তাহের বাকেট: created_at সারি → শেষ Nটি ৭-দিনের বাকেট (আজ শেষ,
  // স্থানীয় তারিখে — ক্যালেন্ডারের মতোই)। লেবেল বাকেটের প্রথম দিন।
  function insightsWeekBuckets(rows, weeks) {
    var now = new Date();
    var todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    // B8: rolling ৭-দিনের বাকেট, লেবেল = বাকেটের প্রথম দিন; চলতি
    // বাকেট = আজসহ শেষ ৭ দিন (আগে লেবেল ছিল বাকেটের শেষ দিন)
    var buckets = [];
    var firstStart = todayStart - (weeks * 7 - 1) * 86400000;
    for (var i = 0; i < weeks; i++) {
      var start = firstStart + i * 7 * 86400000;
      var d = new Date(start);
      buckets.push({ start: start, label: d.getDate() + " " + MONTH_NAMES[d.getMonth()], count: 0 });
    }
    (rows || []).forEach(function (r) {
      var t = new Date(r.created_at).getTime();
      if (isNaN(t)) return;
      var idx = Math.floor((t - firstStart) / (7 * 86400000));
      if (idx >= weeks) idx = weeks - 1; // ভবিষ্যতের ঘড়ি-গরমিল চলতি সপ্তাহে
      if (idx >= 0) buckets[idx].count++;
    });
    return buckets;
  }

  // ফলোয়ার-বৃদ্ধির উল্লম্ব বার চার্ট (ইনলাইন SVG — কোনো বাইরের লাইব্রেরি নয়)
  function insightsFollowersSvg(buckets) {
    var W = 560, H = 190, PAD_B = 24, PAD_T = 26, GAP = 8;
    var max = 0;
    buckets.forEach(function (b) { if (b.count > max) max = b.count; });
    var bw = (W - GAP * (buckets.length - 1)) / buckets.length;
    var h = "";
    buckets.forEach(function (b, i) {
      var x = i * (bw + GAP);
      var bh = max ? Math.max(2, Math.round((b.count / max) * (H - PAD_T - PAD_B))) : 0;
      var y = H - PAD_B - bh;
      h += '<rect class="ins-bar" x="' + x.toFixed(1) + '" y="' + y + '" width="' + bw.toFixed(1) + '" height="' + bh + '" rx="3"/>';
      h += '<text class="ins-chart-num" x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 6) + '">' + bn(b.count) + "</text>";
      h += '<text class="ins-chart-label" x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 6) + '">' + esc(b.label) + "</text>";
    });
    return '<svg class="ins-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(t("insights_followers_week")) + '">' + h + "</svg>";
  }

  // সেরা পোস্টের সারির সংক্ষিপ্ত বিবরণ: লেখা (৪৮ অক্ষর) বা মাধ্যমের ধরন
  function postInsightsSnippet(p) {
    var s = (p.content || "").replace(/\s+/g, " ").trim();
    if (s) return s.length > 48 ? s.slice(0, 48) + "…" : s;
    if (p.image_url) return "Photo post";
    if (p.video_url) return "Video post";
    if (p.audio_url) return t("voice_post");
    return "Post";
  }

  // সেরা পোস্টের এক সারি: বিবরণ + ভিউ/লাইক সংখ্যা + দুটি অনুভূমিক SVG বার
  // (নীল = ভিউ, সবুজ = লাইক); ক্লিক করলে পোস্টটি খোলে
  function insightsTopPostRow(p, max) {
    var btn = el("button", "ins-post-row");
    btn.type = "button";
    var vw = max ? Math.max(p.insViews ? 4 : 0, Math.round((p.insViews / max) * 100)) : 0;
    var lw = max ? Math.max((p.likeCount || 0) ? 4 : 0, Math.round(((p.likeCount || 0) / max) * 100)) : 0;
    btn.innerHTML =
      '<span class="ins-post-snippet">' + esc(postInsightsSnippet(p)) + "</span>" +
      '<span class="ins-post-counts">' + bn(p.insViews) + " " + esc(t("post_views")) + " · " + bn(p.likeCount || 0) + " " + esc(t("insights_likes_label")) + "</span>" +
      '<svg class="ins-post-bars" viewBox="0 0 100 16" preserveAspectRatio="none" aria-hidden="true">' +
      '<rect class="ins-bar" x="0" y="1" width="' + vw + '" height="5" rx="2.5"/>' +
      '<rect class="ins-bar-likes" x="0" y="10" width="' + lw + '" height="5" rx="2.5"/></svg>';
    btn.addEventListener("click", function () { navTo("post", p.id); });
    return btn;
  }

  // ইনসাইটস তোলা + আঁকা (অ্যাডমিন-শুধু; ট্যাব খুললেই চলে)
  async function loadPageInsights() {
    var seq = ++pageInsightsSeq;
    if (!currentPage || !isPageAdmin(currentPage.id)) return;
    var wrap = $("pageViewInsights");
    if (!wrap) return;
    $("pgInsLoading").classList.remove("hidden");
    $("pgInsBody").classList.add("hidden");
    try {
      // ফলোয়ার: created_at সারি (select পলিসি using(true) — v20);
      // ১০০০-সারির ক্যাপ আছে, তাই মোট ফলোয়ারও এই তালিকার দৈর্ঘ্যই
      var followers = await fetchAllRows(function () {
        return sb.from("page_followers").select("created_at").eq("page_id", currentPage.id);
      });
      var buckets = insightsWeekBuckets(followers, INSIGHTS_WEEKS);
      var newWeek = buckets.length ? buckets[buckets.length - 1].count : 0;
      // ভিউ: পেজের সব পোস্টের সংখ্যা এক RPC-তে (v49 — অন্য অ্যাডমিনের
      // পোস্টের ভিউও দেয়, কারণ কলকারী পেজ-অ্যাডমিন)
      var vc = await sb.rpc("page_post_view_counts", { p_page_id: currentPage.id });
      if (vc.error) throw vc.error;
      var vmap = {};
      (vc.data || []).forEach(function (r) { vmap[r.post_id] = +r.view_count || 0; });
      // মোট ভিউ: RPC সব পোস্টেরই দেয়। মোট লাইক: সব পেজ-পোস্টের likes
      // (B8: আগে শুধু সর্বশেষ ৫০ পোস্টের যোগফলকে "মোট" বলা হতো)
      var posts = (currentPagePosts || []).slice();
      var totalViews = 0, totalLikes = 0;
      Object.keys(vmap).forEach(function (k) { totalViews += vmap[k]; });
      posts.forEach(function (p) { p.insViews = vmap[p.id] || 0; });
      try {
        var allPostIds = (await fetchAllRows(function () {
          return sb.from("posts").select("id").eq("page_id", currentPage.id);
        })).map(function (x) { return x.id; });
        for (var ci = 0; ci < allPostIds.length; ci += 200) {
          var chunk = allPostIds.slice(ci, ci + 200);
          var likeRows = await fetchAllRows(function () {
            return sb.from("likes").select("post_id").in("post_id", chunk);
          });
          totalLikes += likeRows.length;
        }
      } catch (e2) {
        posts.forEach(function (p) { totalLikes += p.likeCount || 0; });
      }
      if (seq !== pageInsightsSeq) return;
      // সারাংশ কার্ড
      $("pgInsFollowers").textContent = bn(followers.length);
      $("pgInsNewWeek").textContent = bn(newWeek);
      $("pgInsViews").textContent = bn(totalViews);
      $("pgInsLikes").textContent = bn(totalLikes);
      // ফলোয়ার চার্ট
      var chartWrap = $("pgInsFollowersChart");
      if (followers.length) {
        chartWrap.innerHTML = insightsFollowersSvg(buckets);
        $("pgInsFollowersEmpty").classList.add("hidden");
      } else {
        chartWrap.innerHTML = "";
        $("pgInsFollowersEmpty").classList.remove("hidden");
      }
      // সেরা পোস্ট (ভিউ অনুযায়ী, সর্বোচ্চ ১০)
      var top = posts.slice().sort(function (a, b) {
        return (b.insViews - a.insViews) || ((b.likeCount || 0) - (a.likeCount || 0));
      }).slice(0, 10);
      var list = $("pgInsTopPosts");
      list.innerHTML = "";
      if (!top.length) {
        $("pgInsTopEmpty").classList.remove("hidden");
      } else {
        $("pgInsTopEmpty").classList.add("hidden");
        var max = 0;
        top.forEach(function (p) {
          if (p.insViews > max) max = p.insViews;
          if ((p.likeCount || 0) > max) max = p.likeCount || 0;
        });
        top.forEach(function (p) { list.appendChild(insightsTopPostRow(p, max)); });
      }
      $("pgInsLoading").classList.add("hidden");
      $("pgInsBody").classList.remove("hidden");
    } catch (e) {
      if (seq !== pageInsightsSeq) return;
      $("pgInsLoading").classList.add("hidden");
      toast(t("insights_failed") + ": " + errMsg(e), "error");
    }
  }

  async function loadPage(pid) {
    var seq = ++pageSeq;
    if (!pid) { navTo("pages"); return; }
    try {
      var r = await sb.from("pages").select("id, name, category, about, avatar_url, cover_url, created_by, created_at").eq("id", pid).single();
      if (r.error) throw r.error;
      var pg = r.data;
      if (!pg) { toast(t("page_not_found"), "error"); navTo("pages"); return; }
      var adminRows = await fetchAllRows(function () {
        return sb.from("page_admins")
          .select("user_id, profiles!page_admins_user_id_fkey ( id, name, username, avatar_url, verified )")
          .eq("page_id", pid).order("created_at", { ascending: true });
      });
      var followerRows = await fetchAllRows(function () {
        return sb.from("page_followers")
          .select("user_id, profiles!page_followers_user_id_fkey ( id, name, username, avatar_url, verified )")
          .eq("page_id", pid).order("created_at", { ascending: false });
      });
      var pr = await sb.from("posts").select(POST_SELECT).eq("page_id", pid)
        .order("created_at", { ascending: false }).limit(50);
      if (pr.error) throw pr.error;
      var posts = await enrichPosts((pr.data || []).map(normalizePost));
      posts = posts.filter(function (p) { return canViewPost(p); });
      // মোট পোস্ট সংখ্যা exact count (B8: আগে সর্বশেষ ৫০-ই "মোট" ছিল)
      var postTotal = posts.length;
      try {
        var pc = await sb.from("posts").select("id", { count: "exact", head: true })
          .eq("page_id", pid);
        if (!pc.error && pc.count != null) postTotal = pc.count;
      } catch (e2) { /* লোড হওয়া সংখ্যাই থাকে */ }
      if (seq !== pageSeq) return; // পুরনো লোড currentPage দখল করবে না (B8)
      currentPage = pg;
      currentPageAdmins = adminRows;
      currentPageFollowers = followerRows;
      currentPagePosts = posts;
      var iAmAdmin = isPageAdmin(pid);
      var iAmCreator = pg.created_by === state.me.id;
      // ইনসাইটস ট্যাব শুধু অ্যাডমিনের; অন্য পেজে গেলে চলমান লোড বাতিল
      pageInsightsSeq++;
      $("pageInsightsTabBtn").classList.toggle("hidden", !iAmAdmin);
      // হেডার: কভার + অবতার + নাম + বিভাগ + সংখ্যা
      var cover = $("pageCover");
      if (pg.cover_url) {
        cover.src = pg.cover_url; cover.classList.remove("hidden");
        $("pageCoverFallback").classList.add("hidden");
      } else {
        cover.classList.add("hidden");
        $("pageCoverFallback").classList.remove("hidden");
      }
      setAvatar("pageAvatar", "pageAvatarFallback", { name: pg.name, avatar_url: pg.avatar_url });
      $("pageName").textContent = pg.name;
      $("pageCategory").textContent = pg.category || "Page";
      $("pageCounts").innerHTML = "<b>" + bn(currentPageFollowers.length) + "</b> " +
        (currentPageFollowers.length === 1 ? "follower" : "followers") +
        " · <b>" + bn(postTotal) + "</b> " + (postTotal === 1 ? "post" : "posts");
      $("pageAboutShort").textContent = pg.about || "";
      // ফলো বাটন (নির্মাতাও ফলো করতে পারে — নিজের পেজের খবর ফিডে পেতে)
      var followBtn = $("pageFollowBtn");
      followBtn.classList.remove("hidden");
      followBtn.innerHTML = followLabel(isPageFollower(pid));
      followBtn.className = isPageFollower(pid) ? "btn btn-light" : "btn btn-primary";
      $("pageEditBtn").classList.toggle("hidden", !iAmAdmin);
      $("pageDeleteBtn").classList.toggle("hidden", !(iAmCreator || isAdmin()));
      $("pageComposerCard").classList.toggle("hidden", !iAmAdmin);
      if (iAmAdmin) setAvatar("pageComposerAvatar", "pageComposerAvatarFallback", { name: pg.name, avatar_url: pg.avatar_url });
      setPageTab("posts");
      // পোস্ট তালিকা
      var wrap = $("pagePostList");
      releaseFeedVideos(wrap);
      wrap.innerHTML = "";
      posts.forEach(function (p) { wrap.appendChild(postCard(p)); });
      $("pagePostEmpty").classList.toggle("hidden", posts.length > 0);
      // ছবি ট্যাব
      var photoUrls = [];
      posts.forEach(function (p) {
        (p.images && p.images.length ? p.images : (p.image_url ? [p.image_url] : []))
          .forEach(function (u) { photoUrls.push(u); });
      });
      var gw = $("pagePhotos");
      gw.innerHTML = "";
      photoUrls.forEach(function (u) {
        var img = document.createElement("img");
        img.src = u; img.alt = "Page photo"; img.loading = "lazy";
        img.addEventListener("click", function () { openLightbox(u); });
        gw.appendChild(img);
      });
      $("pagePhotosEmpty").classList.toggle("hidden", photoUrls.length > 0);
      // পরিচিতি ট্যাব: বিবরণ + নির্মাতা + অ্যাডমিন তালিকা
      $("pageAboutText").textContent = pg.about || "";
      $("pageAboutCategory").textContent = pg.category || "—";
      var creator = (currentPageAdmins.filter(function (a) { return a.user_id === pg.created_by; })[0] || {}).profiles;
      $("pageAboutCreator").textContent = creator ? creator.name : "";
      $("pageAboutCreated").textContent = timeAgo(pg.created_at);
      renderPageAdminList();
      paintPageAddAdmin();
    } catch (e) {
      toast("Couldn't load page: " + errMsg(e), "error");
      navTo("pages");
    }
  }
  function renderPageAdminList() {
    var list = $("pageAdminList");
    if (!list || !currentPage) return;
    list.innerHTML = "";
    var iAmCreator = currentPage.created_by === state.me.id;
    currentPageAdmins.forEach(function (a) {
      var p = a.profiles || { name: "User" };
      var wrap = el("div", "member-row-wrap");
      var row = el("button", "member-row");
      row.type = "button";
      row.innerHTML = avatarHTML(p) + '<span class="member-row-meta"><b>' + nameHtml(p) + "</b><br>" +
        '<span class="member-row-sub">Admin' + (p.id === currentPage.created_by ? " · Creator" : "") + "</span></span>";
      row.addEventListener("click", function () { navTo("profile", p.id); });
      wrap.appendChild(row);
      // নির্মাতা অন্য অ্যাডমিনকে সরাতে পারে; অ্যাডমিন নিজের পদ ছাড়তে পারে
      // (নির্মাতা নিজেকে সরাতে পারে না — পেজের মালিক থাকে)
      var canRemove = (iAmCreator && p.id !== currentPage.created_by) ||
        (p.id === state.me.id && p.id !== currentPage.created_by);
      if (canRemove) {
        var rmBtn = el("button", "btn btn-light", t("remove_admin"));
        rmBtn.addEventListener("click", function () { removePageAdmin(a, wrap, rmBtn); });
        wrap.appendChild(rmBtn);
      }
      list.appendChild(wrap);
    });
  }
  async function removePageAdmin(a, wrap, btn) {
    if (!currentPage || !a || !a.profiles || !a.profiles.id) return;
    btn.disabled = true;
    try {
      var res = await sb.from("page_admins").delete()
        .eq("page_id", currentPage.id).eq("user_id", a.profiles.id).select("id");
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("Could not remove this admin");
      currentPageAdmins = currentPageAdmins.filter(function (x) { return x.user_id !== a.profiles.id; });
      if (a.profiles.id === state.me.id) {
        state.myPageAdminIds.delete(currentPage.id);
        loadPage(currentPage.id); // নিজের অ্যাডমিন পদ গেলে ভিউ আবার আঁকি
      } else {
        wrap.remove();
        paintPageAddAdmin();
      }
      toast(t("admin_removed"), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't remove: " + errMsg(e), "error");
    }
  }
  // অ্যাডমিন যোগ: ফলোয়ারদের মধ্যে যারা এখনো অ্যাডমিন নয় (শুধু নির্মাতা)
  function paintPageAddAdmin() {
    var wrap = $("pageAddAdminWrap");
    if (!wrap || !currentPage) return;
    var iAmCreator = currentPage.created_by === state.me.id;
    wrap.classList.toggle("hidden", !iAmCreator);
    if (!iAmCreator) return;
    var adminIds = {};
    currentPageAdmins.forEach(function (a) { adminIds[a.user_id] = true; });
    var sel = $("pageAddAdminSelect");
    sel.innerHTML = "";
    var cands = currentPageFollowers.filter(function (f) { return f.user_id && !adminIds[f.user_id]; });
    cands.forEach(function (f) {
      var p = f.profiles || {};
      var opt = document.createElement("option");
      opt.value = f.user_id;
      opt.textContent = (p.name || "User");
      sel.appendChild(opt);
    });
    $("pageAddAdminEmpty").classList.toggle("hidden", cands.length > 0);
    $("pageAddAdminBtn").disabled = cands.length === 0;
  }
  $("pageAddAdminBtn").addEventListener("click", async function () {
    if (!currentPage) return;
    var uid = $("pageAddAdminSelect").value;
    if (!uid) return;
    var btn = this; btn.disabled = true;
    try {
      var ins = await sb.from("page_admins").insert({ page_id: currentPage.id, user_id: uid });
      if (ins.error) throw ins.error;
      var map = await fetchProfilesByIds([uid]);
      if (map[uid]) currentPageAdmins.push({ user_id: uid, profiles: map[uid] });
      renderPageAdminList();
      paintPageAddAdmin();
      toast(t("admin_added"), "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  $("pageFollowBtn").addEventListener("click", async function () {
    if (!currentPage) return;
    var btn = this; btn.disabled = true;
    var following = isPageFollower(currentPage.id);
    try {
      if (following) {
        var d = await sb.from("page_followers").delete()
          .eq("page_id", currentPage.id).eq("user_id", state.me.id).select("id");
        if (d.error) throw d.error;
        if (!d.data || !d.data.length) throw new Error(t("page_not_found"));
        state.myPageIds.delete(currentPage.id);
        toast(t("page_unfollowed"));
      } else {
        var ins = await sb.from("page_followers").insert({ page_id: currentPage.id, user_id: state.me.id });
        if (ins.error) throw ins.error;
        state.myPageIds.add(currentPage.id);
        // পেজের অ্যাডমিনদের জানাই (নিজেকে নয়) — 'follow' নোটিফিকেশন,
        // detail 'page' দিয়ে (notifText 'follow' পড়ে: "started following you")
        var admins = currentPageAdmins.map(function (a) { return a.user_id; });
        for (var i = 0; i < admins.length; i++) {
          try { await notify(admins[i], "follow", null, "page:" + currentPage.id); } catch (e) { /* ঐচ্ছিক */ } // B9: কোন পেজ, ক্লিকে পেজ খোলে
        }
        toast(t("page_followed"), "success");
      }
      loadPage(currentPage.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  $("pageComposerPill").addEventListener("click", function () {
    if (!currentPage) return;
    openComposer({ pageId: currentPage.id, pageName: currentPage.name });
  });
  // ---- পেজ সম্পাদনা (অ্যাডমিন) ----
  $("pageEditBtn").addEventListener("click", function () {
    if (!currentPage) return;
    $("pageEditNameInput").value = currentPage.name || "";
    $("pageEditCategoryInput").value = currentPage.category || "";
    $("pageEditAboutInput").value = currentPage.about || "";
    $("pageEditAvatarInput").value = "";
    $("pageEditCoverInput").value = "";
    $("pageEditForm").classList.remove("hidden");
    $("pageEditNameInput").focus();
  });
  $("pageEditCancel").addEventListener("click", function () {
    $("pageEditForm").classList.add("hidden");
  });
  $("pageEditSubmit").addEventListener("click", async function () {
    if (!currentPage) return;
    var name = $("pageEditNameInput").value.trim();
    if (!name) { toast(t("page_name_required"), "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      var patch = {
        name: name,
        category: $("pageEditCategoryInput").value.trim(),
        about: $("pageEditAboutInput").value.trim(),
      };
      if ($("pageEditAvatarInput").files && $("pageEditAvatarInput").files[0]) {
        patch.avatar_url = await uploadImage($("pageEditAvatarInput").files[0], "page-avatar");
      }
      if ($("pageEditCoverInput").files && $("pageEditCoverInput").files[0]) {
        patch.cover_url = await uploadImage($("pageEditCoverInput").files[0], "page-cover");
      }
      var upd = await sb.from("pages").update(patch).eq("id", currentPage.id).select("id");
      if (upd.error) throw upd.error;
      if (!upd.data || !upd.data.length) throw new Error(t("page_not_found"));
      $("pageEditForm").classList.add("hidden");
      toast(t("page_updated"), "success");
      loadPage(currentPage.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });
  // ---- পেজ মোছা (নির্মাতা বা সাইট-অ্যাডমিন) — FK-নিরাপদ ক্রম ----
  $("pageDeleteBtn").addEventListener("click", async function () {
    if (!currentPage) return;
    if (!confirm(t("delete_page_confirm").replace("{name}", currentPage.name || ""))) return;
    var btn = this; btn.disabled = true;
    try {
      var dp = await sb.from("posts").delete().eq("page_id", currentPage.id);
      if (dp.error) throw dp.error;
      var df = await sb.from("page_followers").delete().eq("page_id", currentPage.id);
      if (df.error) throw df.error;
      var da = await sb.from("page_admins").delete().eq("page_id", currentPage.id);
      if (da.error) throw da.error;
      var dg = await sb.from("pages").delete().eq("id", currentPage.id).select("id");
      if (dg.error) throw dg.error;
      if (!dg.data || !dg.data.length) throw new Error(t("page_not_found"));
      state.myPageIds.delete(currentPage.id);
      state.myPageAdminIds.delete(currentPage.id);
      toast(t("page_deleted"), "success");
      navTo("pages");
    } catch (e) {
      toast(errMsg(e), "error");
      btn.disabled = false;
    }
  });

  // ওয়াচ ট্যাব — সব ভিডিও পোস্ট ফিড-ধাঁচের কার্ডে (রিলসের মতো নয়, পুরো পোস্ট:
  // রিঅ্যাকশন/মন্তব্য/শেয়ারসহ)। visibility ফিল্টার canViewPost দিয়ে।
  var watchSeq = 0;
  async function loadWatch() {
    var seq = ++watchSeq;
    $("watchLoading").classList.remove("hidden");
    $("watchEmpty").classList.add("hidden");
    var wrap = $("watchList");
    // পুরনো কার্ড আগে সরাই — অ্যাকাউন্ট বদলালে আগের জনের ভিডিও দেখা যাবে না
    releaseFeedVideos(wrap);
    wrap.innerHTML = "";
    try {
      var posts = await fetchVideoPosts();
      if (seq !== watchSeq) return;
      $("watchLoading").classList.add("hidden");
      if (!posts.length) {
        $("watchEmpty").classList.remove("hidden");
        return;
      }
      posts.forEach(function (p) { wrap.appendChild(postCard(p)); });
    } catch (e) {
      if (seq !== watchSeq) return;
      $("watchLoading").classList.add("hidden");
      releaseFeedVideos(wrap);
      wrap.innerHTML = '<div class="empty-note">Could not load videos. ' + esc(errMsg(e)) + "</div>";
    }
  }
  function paintReelCounts(slide, p) {
    var likeC = slide.querySelector("[data-reel-like-count]");
    if (likeC) likeC.textContent = bn(p.likeCount);
    var cmtC = slide.querySelector("[data-reel-comment-count]");
    if (cmtC) cmtC.textContent = bn(p.commentCount);
    var shrC = slide.querySelector("[data-reel-share-count]");
    if (shrC) shrC.textContent = bn(p.shareCount || 0);
  }
  function paintReelMuteBtns() {
    document.querySelectorAll(".reel-mute-btn").forEach(function (b) {
      b.innerHTML = icon(soundOn ? "speaker" : "speakerOff", 20);
      b.title = soundOn ? "Mute" : "Unmute";
    });
  }
  // রিলের রিঅ্যাকশন বাটনের মুখ: রিঅ্যাকশন না থাকলে সাদা থাম্ব আইকন,
  // থাকলে পোস্টের মতোই রঙিন মুখ (like = SVG, বাকিগুলো ইমোজি গ্লিফ)
  function reelFaceHtml(myType) {
    if (!myType) return icon("like", 28);
    if (myType === "like") return reactionSvg("like", 30);
    return reactionEmojiHtml(myType, 28);
  }
  function reelSlide(p) {
    var slide = el("div", "reel-slide");
    slide.setAttribute("data-reel-id", p.id);
    slide.setAttribute("data-reel-author", p.user_id);
    var author = p.author || {};
    var isMine = p.user_id === state.me.id;

    var vid = document.createElement("video");
    vid.className = "reel-video";
    vid.src = p.video_url;
    vid.loop = true;
    vid.playsInline = true;
    vid.preload = "metadata";
    wireSoundSync(vid); // গ্লোবাল সাউন্ড সেটিং (item 5)
    slide.appendChild(vid);

    // ট্যাপে play/pause (নিজে পজ করলে অটোপ্লে আবার চালু করে না)
    vid.addEventListener("click", function () {
      if (vid.paused) { vid._userPaused = false; playVideoSmart(vid); }
      else { vid._userPaused = true; vid.pause(); }
    });
    vid.addEventListener("error", function () {
      slide.classList.add("reel-video-error");
      if (!slide.querySelector(".reel-error-note")) {
        slide.appendChild(el("div", "reel-error-note", "Video could not be loaded"));
      }
    }, true);

    // মিউট বাটন (বাঁ-উপরে) — গ্লোবাল সাউন্ড অবস্থা বদলায়
    var muteBtn = el("button", "reel-mute-btn");
    muteBtn.type = "button";
    muteBtn.innerHTML = icon(soundOn ? "speaker" : "speakerOff", 20);
    muteBtn.title = soundOn ? "Mute" : "Unmute";
    muteBtn.setAttribute("aria-label", muteBtn.title);
    muteBtn.addEventListener("click", function (ev) {
      ev.stopPropagation();
      setSoundOn(!soundOn);
    });
    slide.appendChild(muteBtn);

    // ডানদিকের অ্যাকশন রেল (রিঅ্যাকশন / মন্তব্য / শেয়ার)
    var rail = el("div", "reel-rail");

    var reactWrap = el("div", "reel-action-wrap");
    var likeBtn = el("button", "reel-action-btn");
    likeBtn.type = "button";
    likeBtn.setAttribute("aria-label", "React");
    function paintReelLike() {
      likeBtn.innerHTML = reelFaceHtml(p.myReaction) +
        '<span class="reel-count" data-reel-like-count>' + bn(p.likeCount) + "</span>";
    }
    function applyReelReaction(type) {
      // card=null পাঠাই — স্লাইডের বাটন নিজে রং করি। setPostReaction আশাবাদী
      // অবস্থা সঙ্গে সঙ্গে বসায়; ব্যর্থতায় rollback হলে দেরির রং-করায় মিলে যায়।
      var done = setPostReaction(p, type, null, likeBtn);
      paintReelLike();
      paintReelCounts(slide, p);
      if (done && done.then) done.then(function () { paintReelLike(); paintReelCounts(slide, p); });
    }
    paintReelLike();
    // পোস্টের মতোই আচরণ: ট্যাপ = লাইক টগল, লং-প্রেস/হোভার = রিঅ্যাকশন পিকার
    attachReactionPress(likeBtn, {
      onToggle: function () { applyReelReaction(p.myReaction ? null : "like"); },
      onPick: function (type) { applyReelReaction(type); },
    });
    reactWrap.appendChild(likeBtn);
    rail.appendChild(reactWrap);

    var cmtWrap = el("div", "reel-action-wrap");
    var cmtBtn = el("button", "reel-action-btn");
    cmtBtn.type = "button";
    cmtBtn.setAttribute("aria-label", "Comments");
    cmtBtn.innerHTML = icon("comment", 28) +
      '<span class="reel-count" data-reel-comment-count>' + bn(p.commentCount) + "</span>";
    cmtBtn.addEventListener("click", function () { navTo("post", p.id); });
    cmtWrap.appendChild(cmtBtn);
    rail.appendChild(cmtWrap);

    var shrWrap = el("div", "reel-action-wrap");
    var shrBtn = el("button", "reel-action-btn");
    shrBtn.type = "button";
    shrBtn.setAttribute("aria-label", "Share");
    shrBtn.innerHTML = icon("share", 28) +
      '<span class="reel-count" data-reel-share-count>' + bn(p.shareCount || 0) + "</span>";
    shrBtn.addEventListener("click", function () { openShareSheet(p); });
    shrWrap.appendChild(shrBtn);
    rail.appendChild(shrWrap);

    slide.appendChild(rail);

    // নিচের ওভারলে: লেখক সারি (অবতার + নাম + Follow) + ক্যাপশন
    var meta = el("div", "reel-meta");
    var authorRow = el("div", "reel-author-row");
    var authorBtn = el("button", "reel-author");
    authorBtn.type = "button";
    if (p.page) {
      // পেজের রিলে পেজই লেখক (ব্যক্তিগত প্রোফাইল নয়)
      authorBtn.innerHTML = avatarHTML({ name: p.page.name, avatar_url: p.page.avatar_url }) +
        '<span class="reel-author-name">' + esc(p.page.name || "Page") + "</span>";
      authorBtn.addEventListener("click", function () { navTo("page", p.page_id); });
    } else {
      authorBtn.innerHTML = avatarHTML(author) +
        '<span class="reel-author-name">' + nameHtml(author) + "</span>" +
        (p.group ? '<span class="reel-group-name"> · ' + esc(p.group.name || "") + "</span>" : "");
      authorBtn.addEventListener("click", function () { navTo("profile", p.user_id); });
    }
    authorRow.appendChild(authorBtn);
    if (!p.page && !isMine && !state.friends.has(p.user_id) &&
        !isBlockedEither(p.user_id) && !(author && author.is_banned)) {
      // Follow বাটন নেই (2026-12-11) — রিলেও শুধু Add Friend
      var followBtn = el("button", "reel-follow-btn" + (state.friendReqOut[p.user_id] ? " following" : ""));
      followBtn.type = "button";
      followBtn.textContent = state.friendReqOut[p.user_id] ? "Request sent"
        : (state.friendReqIn[p.user_id] ? "Accept" : "Add Friend");
      followBtn.setAttribute("data-reel-friend", p.user_id);
      followBtn.addEventListener("click", function (ev) {
        ev.stopPropagation();
        if (state.friendReqOut[p.user_id] || state.friends.has(p.user_id)) return;
        var paintAll = function () {
          document.querySelectorAll('[data-reel-friend="' + p.user_id + '"]').forEach(function (b) {
            b.textContent = state.friends.has(p.user_id) ? "Friends"
              : (state.friendReqOut[p.user_id] ? "Request sent" : "Add Friend");
            b.classList.toggle("following", !!(state.friends.has(p.user_id) || state.friendReqOut[p.user_id]));
          });
        };
        var done = state.friendReqIn[p.user_id]
          ? acceptFriendRequest(state.friendReqIn[p.user_id])
          : sendFriendRequest(p.user_id);
        // action এখন afterFriendChange await করে — শেষ হলেই সত্যি অবস্থা (B7)
        guardBtn(followBtn, done.then(paintAll));
      });
      authorRow.appendChild(followBtn);
    }
    meta.appendChild(authorRow);
    if (p.content) {
      var cap = el("div", "reel-caption");
      cap.innerHTML = richTextHtml(p.content);
      cap.title = "Tap to expand";
      cap.addEventListener("click", function () { cap.classList.toggle("expanded"); });
      meta.appendChild(cap);
    }
    slide.appendChild(meta);

    observeReelSlide(slide);
    return slide;
  }
  function pauseAllReels() {
    document.querySelectorAll("#reelsList video").forEach(function (v) {
      try { v.pause(); } catch (e) { /* noop */ }
    });
  }
  var reelSubmitting = false;
  var reelPreviewUrl = null;
  function closeReelModal() {
    if (reelSubmitting) return; // আপলোড চলাকালে বন্ধ নয়
    $("reelModal").classList.add("hidden");
    reelPendingFile = null;
    $("reelForm").reset();
    $("reelFileName").textContent = "";
    var pv = $("reelPreview");
    pv.classList.add("hidden");
    pv.removeAttribute("src");
    if (pv.load) pv.load();
    if (reelPreviewUrl) { try { URL.revokeObjectURL(reelPreviewUrl); } catch (e) {} reelPreviewUrl = null; }
  }
  $("reelCloseBtn").addEventListener("click", closeReelModal);
  $("reelCancelBtn").addEventListener("click", closeReelModal);
  $("reelModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeReelModal();
  });
  // রিল তৈরি: টপবারের "+" মেনুর "Reel post" থেকে ফাইল বাছাই → কম্পোজার মোডাল
  function handleReelFile(f) {
    if (!f) return;
    if (!/^video\//.test(f.type || "")) { toast("Only video files are allowed", "error"); return; }
    if (f.size > 50 * 1024 * 1024) { toast("Video is larger than 50 MB", "error"); return; }
    pauseAllReels();
    reelPendingFile = f;
    $("reelFileName").textContent = "Video: " + f.name;
    $("reelCaption").value = "";
    $("reelAudience").value = "public";
    var pv = $("reelPreview");
    if (reelPreviewUrl) { try { URL.revokeObjectURL(reelPreviewUrl); } catch (e) {} }
    reelPreviewUrl = URL.createObjectURL(f);
    pv.src = reelPreviewUrl;
    pv.classList.remove("hidden");
    $("reelModal").classList.remove("hidden");
  }
  $("createReelFile").addEventListener("change", function () {
    handleReelFile(this.files && this.files[0]);
    this.value = "";
  });
  $("reelForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    if (reelSubmitting) return;
    if (!reelPendingFile) { toast("Choose a video first", "error"); return; }
    // আপলোডের আগেই সব snapshot — মাঝপথে ফর্ম বদলালে/বন্ধ হলে
    // only_me রিল public হয়ে যাবে না
    var file = reelPendingFile;
    var caption = $("reelCaption").value.trim();
    var audience = $("reelAudience").value || "public";
    if (["public", "friends", "only_me"].indexOf(audience) === -1) audience = "public";
    var btn = $("reelSubmitBtn");
    reelSubmitting = true;
    btn.disabled = true; btn.textContent = "Posting…";
    var uploadedUrl = null;
    try {
      var url = await uploadMediaFile(file, "videos", 50);
      uploadedUrl = url;
      var ins = await sb.from("posts").insert({
        user_id: state.me.id,
        content: caption,
        image_url: null, video_url: url,
        visibility: audience,
      });
      if (ins.error) throw ins.error;
      reelSubmitting = false;
      closeReelModal();
      toast("Reel posted", "success");
      if (state.page === "reels") loadReels();
      else if (state.page === "feed") loadFeed();
    } catch (e) {
      if (uploadedUrl) deleteMediaByUrl(uploadedUrl);
      toast(errMsg(e), "error");
    } finally {
      reelSubmitting = false;
      btn.disabled = false; btn.textContent = "Post reel";
    }
  });

  // ---------------- প্রোফাইল ----------------
  var profileSeq = 0;
  var profilePostsCursor = null, profilePostsOwner = null, profilePostsBusy = false;
  function clearProfileSurfaces() {
    // আগের প্রোফাইলের কিছুই নতুনটার নিচে ঝলক/ক্লিকযোগ্য থাকবে না (B10)
    ["profilePosts", "profilePhotos", "profileFriends", "profileViewers",
     "stripGrid", "aboutRows", "introList"].forEach(function (id) {
      var elx = $(id); if (elx) elx.innerHTML = "";
    });
    ["profHighlights", "profileAlbums"].forEach(function (id) {
      var elx = $(id); if (elx) { elx.innerHTML = ""; elx.classList.add("hidden"); }
    });
    $("profileAlbumsWrap").classList.add("hidden");
    $("friendsStrip").classList.add("hidden");
    $("introCard").classList.add("hidden");
    $("profMutual").classList.add("hidden"); $("profMutual").textContent = "";
    $("profBio").innerHTML = "";
    $("viewersSummary").textContent = "";
    $("profilePostsMore").classList.add("hidden");
    $("profFollowerCount").textContent = "0";
    $("profFollowingCount").textContent = "0";
    $("profPostCount").textContent = "0";
    state.profileHighlights = []; state.profileHighlightsOwner = null;
    state.profileAlbums = []; state.profileAlbumsOwner = null;
    profilePostsCursor = null; profilePostsOwner = null;
  }
  async function loadProfile(userId) {
    var seq = ++profileSeq;
    clearProfileSurfaces();
    $("profilePosts").innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      if (!state.me) return;
      // @username দিয়ে খোলা (মেনশন লিংক #profile/@user) — username দিয়ে খুঁজি
      if (userId && userId.charAt(0) === "@") {
        var uname = userId.slice(1).toLowerCase();
        if (!validUsername(uname)) { toast("Profile not found", "error"); navTo("feed"); return; }
        var ur = await sb.from("profiles").select(PROFILE_COLS).eq("username", uname).maybeSingle();
        if (seq !== profileSeq) return;
        if (ur.error) throw ur.error;
        if (!ur.data) { toast("Profile not found", "error"); navTo("feed"); return; }
        userId = ur.data.id;
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId || "")) {
        toast("Profile not found", "error"); navTo("feed"); return;
      }
      var r = await sb.from("profiles").select(PROFILE_COLS).eq("id", userId).maybeSingle();
      if (seq !== profileSeq) return;
      if (r.error) throw r.error;
      if (!r.data) { toast("Profile not found", "error"); navTo("feed"); return; }
      var p = r.data;
      state.profileId = userId;
      var _dm = {}; _dm[p.id] = p;
      await mergeProfileDetails(_dm); // বিবরণ শুধু অনুমোদিত দর্শক (B10/v57)
      await mergeVisibleDobs(_dm); // dob শুধু নিজে/বন্ধু/অ্যাডমিন (B9)
      if (seq !== profileSeq || !state.me) return;
      var mine = p.id === state.me.id;
      // blocked (দুই দিকই) / banned: শুধু নাম+ছবির কার্ড, আর কিছু নয় (B10)
      var unavailable = !mine && !isAdmin() && (isBlockedEither(p.id) || !!p.is_banned);
      // ব্যক্তিগত অ্যাকাউন্ট + ফলোয়ার/বন্ধু নই + অ্যাডমিন নই → লক (v27)
      var locked = !unavailable && !!p.is_private && !mine && !isFollowing(p.id)
        && !state.friends.has(p.id) && !isAdmin();
      state.profileLocked = locked || unavailable;
      var cover = $("profCover"), coverFb = $("profCoverFallback");
      if (p.cover_url && !unavailable) { cover.src = p.cover_url; cover.classList.remove("hidden"); coverFb.classList.add("hidden"); }
      else { cover.classList.add("hidden"); coverFb.classList.remove("hidden"); }
      setAvatar("profAvatar", "profAvatarFallback", p);
      cover.style.cursor = (p.cover_url && !unavailable) ? "pointer" : "";
      cover.onclick = (p.cover_url && !unavailable) ? function () { openLightbox(p.cover_url); } : null;
      var pav = $("profAvatar");
      pav.style.cursor = (p.avatar_url && !unavailable) ? "pointer" : "";
      pav.onclick = (p.avatar_url && !unavailable) ? function () { openLightbox(p.avatar_url); } : null;
      var mutEl = $("profMutual");
      if (!mine && !locked && !unavailable) paintMutual(mutEl, p.id);
      $("profName").innerHTML = nameHtml(p);
      $("profBio").classList.toggle("hidden", locked || unavailable);
      $("profBio").innerHTML = (locked || unavailable) ? "" : richTextHtml(p.bio || "");
      paintStatusBubble(p, locked || unavailable);
      if (locked || unavailable) {
        $("introCard").classList.add("hidden");
        $("aboutRows").innerHTML = "";
        $("aboutEmpty").classList.add("hidden");
        $("aboutEditBtn").classList.add("hidden");
      } else {
        renderIntro(p);
        renderAbout(p);
      }
      $("editProfileBtn").classList.toggle("hidden", !mine);
      paintVerifyProfileBtn();
      $("profCoverCam").classList.toggle("hidden", !mine);
      $("profAvatarCam").classList.toggle("hidden", !mine);
      $("profViewersTab").classList.toggle("hidden", !mine);
      if (!mine && !unavailable) logProfileView(p.id);
      renderProfileActions(p);
      $("profTabs").classList.toggle("hidden", locked || unavailable);
      $("profLocked").classList.toggle("hidden", !locked);
      $("profUnavailable").classList.toggle("hidden", !unavailable);
      if (locked || unavailable) {
        ["profViewPosts", "profViewPhotos", "profViewFriends", "profViewAbout", "profViewViewers"]
          .forEach(function (id) { $(id).classList.add("hidden"); });
        $("profilePosts").innerHTML = "";
        $("profilePostsEmpty").classList.add("hidden");
      }
      $("profPostsTitle").textContent = mine ? "Posts" : p.name + "'s posts";
      state.profileTab = "posts";
      renderProfileTab();
      if (!unavailable) await loadProfileCounts(userId);
      if (seq !== profileSeq) return;
      if (locked || unavailable) return;
      loadProfileFriends(userId);
      loadHighlights(userId, p);
      loadAlbums(userId, p);
      profilePostsOwner = userId;
      var fetched = await fetchPosts([userId], 50);
      if (seq !== profileSeq) return;
      profilePostsCursor = fetched.rawCount >= 50 ? fetched.rawCursor : null;
      var posts = fetched.filter(function (post) { return canViewPost(post); });
      posts.sort(function (a, b) {
        if (!!a.is_pinned !== !!b.is_pinned) return b.is_pinned ? 1 : -1;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
      var wrap = $("profilePosts");
      releaseFeedVideos(wrap);
      wrap.innerHTML = "";
      posts.forEach(function (post) { wrap.appendChild(postCard(post)); });
      $("profilePostsEmpty").classList.toggle("hidden", posts.length > 0 || !!profilePostsCursor);
      $("profilePostsMore").classList.toggle("hidden", !profilePostsCursor);
      renderProfilePhotos(posts);
    } catch (e) {
      if (seq !== profileSeq) return;
      clearProfileSurfaces();
      $("profilePosts").innerHTML = "";
      toast("Couldn't load profile: " + errMsg(e), "error");
    }
  }
  // প্রোফাইল পোস্টের পরের পাতা (আগে ৫০-এই আটকে থাকত, B10)
  async function loadMoreProfilePosts() {
    if (profilePostsBusy || !profilePostsCursor || !profilePostsOwner) return;
    if (state.profileId !== profilePostsOwner) return;
    profilePostsBusy = true;
    var btn = $("profilePostsMore");
    btn.disabled = true;
    try {
      var fetched = await fetchPosts([profilePostsOwner], 50, null, profilePostsCursor);
      if (state.profileId !== profilePostsOwner) return;
      profilePostsCursor = fetched.rawCount >= 50 ? fetched.rawCursor : null;
      var posts = fetched.filter(function (post) { return canViewPost(post); });
      var wrap = $("profilePosts");
      posts.forEach(function (post) { wrap.appendChild(postCard(post)); });
      if (posts.length) $("profilePostsEmpty").classList.add("hidden");
      btn.classList.toggle("hidden", !profilePostsCursor);
      appendProfilePhotos(posts);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      profilePostsBusy = false;
      btn.disabled = false;
    }
  }
  $("profilePostsMore").addEventListener("click", loadMoreProfilePosts);

  // প্রোফাইল সাব-ট্যাব (Posts / Photos / Friends / About)
  function renderProfileTab() {
    if (state.profileLocked) {
      ["profViewPosts", "profViewPhotos", "profViewFriends", "profViewAbout", "profViewViewers"]
        .forEach(function (id) { $(id).classList.add("hidden"); });
      return;
    }
    var tab = state.profileTab || "posts";
    document.querySelectorAll("#profTabs .ptab").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-ptab-view") === tab);
    });
    $("profViewPosts").classList.toggle("hidden", tab !== "posts");
    $("profViewPhotos").classList.toggle("hidden", tab !== "photos");
    $("profViewFriends").classList.toggle("hidden", tab !== "friends");
    $("profViewAbout").classList.toggle("hidden", tab !== "about");
    $("profViewViewers").classList.toggle("hidden", tab !== "viewers");
    if (tab === "viewers") loadProfileViewers();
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
  function profilePhotoUrls(posts) {
    var urls = [], seen = {};
    (posts || []).forEach(function (p) {
      var imgs = (p.images && p.images.length) ? p.images : (p.image_url ? [p.image_url] : []);
      imgs.forEach(function (u) {
        if (u && !seen[u]) { seen[u] = true; urls.push(u); }
      });
    });
    return urls;
  }
  function appendProfilePhotos(posts) {
    var grid = $("profilePhotos");
    var existing = {};
    grid.querySelectorAll("img").forEach(function (im) { existing[im.src] = true; });
    profilePhotoUrls(posts).forEach(function (url) {
      if (existing[url]) return;
      var item = el("button", "gallery-item");
      var img = el("img");
      img.src = url; img.alt = "Photo"; img.loading = "lazy";
      item.appendChild(img);
      item.addEventListener("click", function () { openLightbox(url); });
      grid.appendChild(item);
    });
    $("profilePhotosEmpty").classList.toggle("hidden", grid.children.length > 0);
  }
  function renderProfilePhotos(posts) {
    $("profilePhotos").innerHTML = "";
    appendProfilePhotos(posts);
  }

  // About ট্যাব — সব পরিচিতি এক পর্দায়; খালি ঘর নিজের প্রোফাইলে
  // "Add …" হিসেবে দেখায় (ট্যাপে এডিট মোডাল খোলে), অন্যের প্রোফাইলে লুকানো
  function renderAbout(p) {
    var rows = $("aboutRows");
    rows.innerHTML = "";
    var mine = p.id === state.me.id;
    function addRow(ico, label, valueHtml, emptyLabel) {
      if (!valueHtml && !mine) return;
      var row = el("div", "info-row");
      var val = valueHtml || ('<button class="linklike" data-about-edit type="button">' + esc(emptyLabel) + "</button>");
      row.innerHTML = '<span class="info-label">' + icon(ico, 18) + " " + esc(label) + '</span><span class="info-value">' + val + "</span>";
      rows.appendChild(row);
    }
    if (p.status_note) addRow("comment", "Status note", esc(p.status_note), "");
    else if (mine) addRow("comment", "Status note", "", "Add a status note");
    if (p.city) addRow("pin", "Lives in", "<b>" + esc(p.city) + "</b>", "");
    else if (mine) addRow("pin", "Lives in", "", "Add your city");
    if (p.work) addRow("briefcase", "Works at", "<b>" + esc(p.work) + "</b>", "");
    else if (mine) addRow("briefcase", "Works at", "", "Add your work");
    if (p.education) addRow("cap", "Studied at", "<b>" + esc(p.education) + "</b>", "");
    else if (mine) addRow("cap", "Studied at", "", "Add your education");
    if (p.website) {
      var w = String(p.website).trim();
      var href = /^https?:\/\//i.test(w) ? w : "https://" + w;
      addRow("link", "Website", '<a href="' + esc(href) + '" target="_blank" rel="noopener">' + esc(w) + "</a>", "");
    } else if (mine) addRow("link", "Website", "", "Add a website");
    if (p.dob) addRow("calendar", "Birthday", esc(fmtFullDate(p.dob)), "");
    else if (mine) addRow("calendar", "Birthday", "", "Add your birthday");
    if (p.gender) addRow("smile", "Gender", esc(p.gender), "");
    else if (mine) addRow("smile", "Gender", "", "Add your gender");
    if (p.created_at) addRow("clock", "Joined", esc(fmtFullDate(p.created_at)), "");
    $("aboutEditBtn").classList.toggle("hidden", !mine);
    $("aboutEmpty").classList.toggle("hidden", rows.children.length > 0);
  }
  $("aboutEditBtn").addEventListener("click", openEditModal);
  $("aboutRows").addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-about-edit]");
    if (b) openEditModal();
  });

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
    if (p.dob) row("calendar", "Born <b>" + esc(fmtFullDate(p.dob)) + "</b>");
    $("introCard").classList.toggle("hidden", rows.length === 0);
    $("introList").innerHTML = rows.map(function (x) {
      return '<div class="intro-row">' + x + "</div>";
    }).join("");
  }

  // প্রোফাইলের অ্যাকশন এলাকা — সম্পর্ক অনুযায়ী বাটন
  function renderProfileActions(p) {
    var b1 = $("friendBtn"), b2 = $("friendBtn2");
    var msgBtn = $("profileMsgBtn"), blockBtn = $("blockBtn");
    var qrBtn = $("qrBtn");
    var askBtn = $("profileAskBtn"), askInboxBtn = $("profileAskInboxBtn");
    var fsBtn = $("friendshipBtn");
    var reportBtn = $("reportProfileBtn");
    b1.classList.add("hidden"); b2.classList.add("hidden");
    msgBtn.classList.add("hidden"); blockBtn.classList.add("hidden");
    qrBtn.classList.add("hidden");
    askBtn.classList.add("hidden"); askInboxBtn.classList.add("hidden");
    fsBtn.classList.add("hidden");
    reportBtn.classList.add("hidden"); reportBtn.onclick = null;
    b1.onclick = null; b2.onclick = null; msgBtn.onclick = null; blockBtn.onclick = null;
    qrBtn.onclick = null;
    askBtn.onclick = null; askInboxBtn.onclick = null;
    fsBtn.onclick = null;
    // QR বাটন — নিজের ও অন্যের প্রোফাইল দুটোতেই (লক করা প্রোফাইলেও);
    // blocked/banned প্রোফাইলে নয় (B10)
    if (p.id === state.me.id || (!isBlockedEither(p.id) && !p.is_banned)) {
      qrBtn.classList.remove("hidden");
      qrBtn.onclick = function () { openQrModal(p); };
    }
    // নিজের প্রোফাইলে বেনামে প্রশ্নের ইনবক্স (v8.24)
    if (p.id === state.me.id) {
      askInboxBtn.classList.remove("hidden");
      askInboxBtn.onclick = function () { navTo("askinbox"); };
      return;
    }
    if (p.is_banned && !isAdmin()) return; // banned প্রোফাইলে কোনো অ্যাকশন নয় (B10)
    if (state.blockedMe.has(p.id)) return; // তিনি আমাকে ব্লক করেছেন — নীরবে কিছুই দেখাই না
    // প্রোফাইল রিপোর্ট (B10) — blocked হলেও রিপোর্ট করা যায়
    reportBtn.classList.remove("hidden");
    reportBtn.onclick = function () { openReportProfile(p); };
    // বেনামে প্রশ্ন (v8.24) — তিনি বন্ধ করলে বাটন দেখাই না; লক করা
    // প্রোফাইলেও প্রশ্ন পাঠানো যায় (পোস্ট দেখা যায় না, প্রশ্ন যায়)
    if (p.ask_enabled !== false && !p.is_banned && !isBlockedEither(p.id)) {
      askBtn.classList.remove("hidden");
      askBtn.onclick = function () { navTo("ask", p.username); };
    }
    var st = friendState(p.id);
    if (st === "blocked") {
      b1.innerHTML = "Unblock";
      b1.className = "btn btn-light";
      b1.classList.remove("hidden");
      b1.onclick = function () { guardBtn(b1, unblockUser(p.id)); };
      return;
    }
    // কোনো Follow বাটন নেই (2026-12-11, শাহিদ ভাইয়ের নির্দেশ) — শুধু
    // Add Friend; বন্ধু হলেই ব্যক্তিগত প্রোফাইলও খোলে।
    blockBtn.classList.remove("hidden");
    blockBtn.onclick = function () { guardBtn(blockBtn, blockUser(p.id)); };
    msgBtn.classList.remove("hidden");
    msgBtn.onclick = function () { openChatWith(p); };
    if (st === "stranger") {
      b1.innerHTML = icon("plus", 18) + " Add Friend";
      b1.className = "btn btn-primary";
      b1.classList.remove("hidden");
      b1.onclick = function () { guardBtn(b1, sendFriendRequest(p.id)); };
    } else if (st === "outgoing") {
      b1.innerHTML = icon("clock", 18) + " Request sent · Cancel";
      b1.className = "btn btn-light";
      b1.classList.remove("hidden");
      b1.onclick = function () { guardBtn(b1, cancelFriendRequest(p.id)); };
    } else if (st === "incoming") {
      b1.innerHTML = icon("check", 18) + " Accept";
      b1.className = "btn btn-primary";
      b1.classList.remove("hidden");
      b1.onclick = function () {
        guardBtn(b1, acceptFriendRequest(state.friendReqIn[p.id]));
      };
      b2.textContent = "Delete";
      b2.className = "btn btn-light";
      b2.classList.remove("hidden");
      b2.onclick = function () {
        guardBtn(b2, declineFriendRequest(state.friendReqIn[p.id]));
      };
    } else if (st === "friends") {
      b1.innerHTML = icon("check", 18) + " Friends";
      b1.className = "btn btn-light";
      b1.classList.remove("hidden");
      b1.onclick = function () { guardBtn(b1, unfriend(p.id)); };
      // বন্ধুত্ব পেজ (v8.29) — শুধু বন্ধুর প্রোফাইলেই দেখাই (প্রোফাইলে
      // কোনো ⋯ মেনু নেই, তাই অ্যাকশন-সারির বাটনই এর জায়গা)
      fsBtn.classList.remove("hidden");
      fsBtn.onclick = function () { navTo("friendship", p.id); };
    }
  }

  // ---------------- প্রোফাইল QR কোড (batch-3 item 9, v8.16) ----------------
  // ভেন্ডর করা ছোট QR এনকোডার — কোনো বাইরের API/লাইব্রেরি নয়, অফলাইনেও চলে।
  // Byte mode, EC level M, version 1–10 স্বয়ংক্রিয়; মাস্ক পেনাল্টি-স্কোরে বাছাই
  // (ISO/IEC 18004; রেফারেন্স qrcode লাইব্রেরির সঙ্গে যাচাই করা)।
  // ---- QR ENCODER START ----
  var QR_EC_M = [ // version 1..10, EC level M — [count, total, data] গ্রুপ
    [[1, 26, 16]], [[1, 44, 28]], [[1, 70, 44]], [[2, 50, 32]], [[2, 67, 43]],
    [[4, 43, 27]], [[4, 49, 31]], [[2, 60, 38], [2, 61, 39]],
    [[3, 58, 36], [2, 59, 37]], [[4, 69, 43], [1, 70, 44]],
  ];
  var QR_ALIGN = [ // version 1..10 — alignment pattern কেন্দ্র
    [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  ];
  var QR_EXP = [], QR_LOG = [];
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) { QR_EXP[i] = x; QR_LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11D; }
    QR_EXP[255] = QR_EXP[0];
  })();
  function qrGfMul(a, b) { return (!a || !b) ? 0 : QR_EXP[(QR_LOG[a] + QR_LOG[b]) % 255]; }
  function qrRsDivisor(degree) {
    var result = [], i, j, root = 1;
    for (i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    for (i = 0; i < degree; i++) {
      for (j = 0; j < result.length; j++) {
        result[j] = qrGfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = qrGfMul(root, 2);
    }
    return result;
  }
  function qrRsCompute(data, divisor) {
    var result = [], i, j;
    for (i = 0; i < divisor.length; i++) result.push(0);
    for (i = 0; i < data.length; i++) {
      var factor = data[i] ^ result.shift();
      result.push(0);
      for (j = 0; j < divisor.length; j++) result[j] ^= qrGfMul(divisor[j], factor);
    }
    return result;
  }
  function qrDataCodewords(version) {
    var total = 0;
    QR_EC_M[version - 1].forEach(function (g) { total += g[0] * g[2]; });
    return total;
  }
  function qrUtf8Bytes(s) {
    var bytes = [], i, c, c2, cp;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) bytes.push(c);
      else if (c < 0x800) { bytes.push(0xC0 | (c >> 6)); bytes.push(0x80 | (c & 0x3F)); }
      else if (c >= 0xD800 && c < 0xDC00 && i + 1 < s.length) {
        c2 = s.charCodeAt(i + 1);
        if (c2 >= 0xDC00 && c2 < 0xE000) {
          cp = 0x10000 + ((c - 0xD800) << 10) + (c2 - 0xDC00); i++;
          bytes.push(0xF0 | (cp >> 18)); bytes.push(0x80 | ((cp >> 12) & 0x3F));
          bytes.push(0x80 | ((cp >> 6) & 0x3F)); bytes.push(0x80 | (cp & 0x3F));
        } else bytes.push(0xEF, 0xBF, 0xBD);
      } else { bytes.push(0xE0 | (c >> 12)); bytes.push(0x80 | ((c >> 6) & 0x3F)); bytes.push(0x80 | (c & 0x3F)); }
    }
    return bytes;
  }
  function qrMaskBit(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return (r * c) % 2 + (r * c) % 3 === 0;
      case 6: return ((r * c) % 2 + (r * c) % 3) % 2 === 0;
      default: return ((r * c) % 3 + (r + c) % 2) % 2 === 0;
    }
  }
  function qrFormatBits(mask) {
    var data = mask; // EC level M → ফরম্যাট বিট 00
    var rem = data, i;
    for (i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    return ((data << 10) | rem) ^ 0x5412;
  }
  function qrVersionBits(version) {
    var rem = version, i;
    for (i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1F25);
    return (version << 12) | rem;
  }
  // ফাংশন প্যাটার্নসহ বেস ম্যাট্রিক্স — mods-এ null = ডেটা এলাকা
  function qrBaseMatrix(version, size) {
    var mods = new Array(size * size), func = new Array(size * size).fill(false), i, j;
    function setF(rr, cc, dark) {
      if (rr < 0 || cc < 0 || rr >= size || cc >= size) return;
      mods[rr * size + cc] = !!dark; func[rr * size + cc] = true;
    }
    for (i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); } // টাইমিং
    function finder(cx, cy) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy));
        setF(cy + dy, cx + dx, dist !== 2 && dist !== 4);
      }
    }
    finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
    var pos = QR_ALIGN[version - 1], n = pos.length;
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) continue;
      var ax = pos[i], ay = pos[j];
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++)
        setF(ay + dy, ax + dx, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
    // ফরম্যাট তথ্যের জায়গা রিজার্ভ (মান পরে বসে; 6 নম্বর টাইমিং লাইন নয়)
    for (i = 0; i < 9; i++) if (i !== 6) { setF(8, i, false); setF(i, 8, false); }
    for (i = 0; i < 8; i++) { setF(8, size - 1 - i, false); setF(size - 1 - i, 8, false); }
    setF(size - 8, 8, false); // ডার্ক মডিউল (row size-8, col 8)
    if (version >= 7) for (i = 0; i < 18; i++) { // ভার্সন তথ্যের জায়গা
      setF((i / 3) | 0, i % 3 + size - 11, false);
      setF(i % 3 + size - 11, (i / 3) | 0, false);
    }
    return { mods: mods, func: func };
  }
  function qrApplyMask(base, dataBits, size, mask, test) {
    var mods = base.mods.slice(), func = base.func, bitIdx = 0, right, vert, j;
    for (right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (vert = 0; vert < size; vert++) {
        for (j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          var idx = y * size + x;
          if (func[idx]) continue;
          var dark = bitIdx < dataBits.length ? !!dataBits[bitIdx] : false;
          bitIdx++;
          if (qrMaskBit(mask, y, x)) dark = !dark;
          mods[idx] = dark;
        }
      }
    }
    if (!test) { // আসল ফরম্যাট + ভার্সন তথ্য (টেস্টে সব হালকা থাকে)
      var fmt = qrFormatBits(mask), i;
      for (i = 0; i <= 5; i++) mods[i * size + 8] = !!((fmt >> i) & 1); // (row i, col 8)
      mods[7 * size + 8] = !!((fmt >> 6) & 1); // (row 7, col 8)
      mods[8 * size + 8] = !!((fmt >> 7) & 1); // (row 8, col 8)
      mods[8 * size + 7] = !!((fmt >> 8) & 1); // (row 8, col 7)
      for (i = 9; i < 15; i++) mods[8 * size + 14 - i] = !!((fmt >> i) & 1); // (row 8, col 14-i)
      for (i = 0; i < 8; i++) mods[8 * size + size - 1 - i] = !!((fmt >> i) & 1); // (row 8, col size-1-i)
      for (i = 8; i < 15; i++) mods[(size - 15 + i) * size + 8] = !!((fmt >> i) & 1); // (row size-15+i, col 8)
      mods[(size - 8) * size + 8] = true; // ডার্ক মডিউল (row size-8, col 8)
      if (size >= 45) {
        var vb = qrVersionBits((size - 17) / 4);
        for (i = 0; i < 18; i++) {
          var bit = !!((vb >> i) & 1);
          mods[((i / 3) | 0) * size + i % 3 + size - 11] = bit;
          mods[(i % 3 + size - 11) * size + ((i / 3) | 0)] = bit;
        }
      }
    }
    return mods;
  }
  function qrPenalty(mods, size) {
    var score = 0, r, c, l, i;
    var container = new Array(size + 1).fill(0);
    for (r = 0; r < size; r++) {
      var prev = mods[r * size], len = 0;
      for (c = 0; c < size; c++) {
        if (mods[r * size + c] === prev) len++;
        else { if (len >= 5) container[len]++; len = 1; prev = mods[r * size + c]; }
      }
      if (len >= 5) container[len]++;
    }
    for (c = 0; c < size; c++) {
      var prev2 = mods[c], len2 = 0;
      for (r = 0; r < size; r++) {
        if (mods[r * size + c] === prev2) len2++;
        else { if (len2 >= 5) container[len2]++; len2 = 1; prev2 = mods[r * size + c]; }
      }
      if (len2 >= 5) container[len2]++;
    }
    for (l = 5; l <= size; l++) score += container[l] * (l - 2);
    for (r = 0; r < size - 1; r++) for (c = 0; c < size - 1; c++) {
      var v = mods[r * size + c];
      if (v === mods[r * size + c + 1] && v === mods[(r + 1) * size + c] && v === mods[(r + 1) * size + c + 1]) score += 3;
    }
    function level3(get) {
      var s = 0;
      for (i = 0; i <= size - 11; i++) {
        var b = [];
        for (var k = 0; k < 11; k++) b.push(get(i + k));
        if (b[1] === false && b[4] === true && b[5] === false && b[6] === true && b[9] === false) {
          if ((b[0] && b[2] && b[3] && !b[7] && !b[8] && !b[10]) ||
              (!b[0] && !b[2] && !b[3] && b[7] && b[8] && b[10])) s += 40;
        }
      }
      return s;
    }
    for (r = 0; r < size; r++) score += level3(function (k) { return mods[r * size + k]; });
    for (c = 0; c < size; c++) score += level3(function (k) { return mods[k * size + c]; });
    var dark = 0;
    for (i = 0; i < size * size; i++) if (mods[i]) dark++;
    score += Math.floor(Math.abs(dark * 100 / (size * size) - 50) / 5) * 10;
    return score;
  }
  // টেক্সট → QR ম্যাট্রিক্স; বেশি লম্বা হলে null (v10-M: ২১৩ বাইট)
  function qrEncodeText(text) {
    var bytes = qrUtf8Bytes(text == null ? "" : String(text));
    var version = 0, dataCw = 0, v;
    for (v = 1; v <= 10; v++) {
      var dc = qrDataCodewords(v);
      if (4 + (v <= 9 ? 8 : 16) + bytes.length * 8 <= dc * 8) { version = v; dataCw = dc; break; }
    }
    if (!version) return null;
    var bits = [], i, j, p;
    function put(val, len) { for (var k = len - 1; k >= 0; k--) bits.push((val >> k) & 1); }
    put(4, 4);
    put(bytes.length, version <= 9 ? 8 : 16);
    for (i = 0; i < bytes.length; i++) put(bytes[i], 8);
    var capBits = dataCw * 8;
    for (p = 0; p < Math.min(4, capBits - bits.length); p++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    var data = [];
    for (i = 0; i < bits.length; i += 8) {
      var b = 0;
      for (j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      data.push(b);
    }
    for (p = 0; data.length < dataCw; p++) data.push(p % 2 === 0 ? 0xEC : 0x11);
    var blocks = [], off = 0;
    QR_EC_M[version - 1].forEach(function (g) {
      for (var k = 0; k < g[0]; k++) {
        var d = data.slice(off, off + g[2]); off += g[2];
        blocks.push({ data: d, ec: qrRsCompute(d, qrRsDivisor(g[1] - g[2])) });
      }
    });
    var finalBytes = [], maxData = 0;
    blocks.forEach(function (bl) { if (bl.data.length > maxData) maxData = bl.data.length; });
    for (i = 0; i < maxData; i++) blocks.forEach(function (bl) { if (i < bl.data.length) finalBytes.push(bl.data[i]); });
    var ecLen = blocks[0].ec.length;
    for (i = 0; i < ecLen; i++) blocks.forEach(function (bl) { finalBytes.push(bl.ec[i]); });
    var dataBits = [];
    finalBytes.forEach(function (by) { for (var k = 7; k >= 0; k--) dataBits.push((by >> k) & 1); });
    var size = version * 4 + 17;
    var base = qrBaseMatrix(version, size);
    var bestMask = 0, bestScore = Infinity, m;
    for (m = 0; m < 8; m++) {
      var sc = qrPenalty(qrApplyMask(base, dataBits, size, m, true), size);
      if (sc < bestScore) { bestScore = sc; bestMask = m; }
    }
    return { version: version, size: size, mask: bestMask, modules: qrApplyMask(base, dataBits, size, bestMask, false) };
  }
  function qrDraw(canvas, encoded) {
    var ctx = canvas.getContext("2d");
    if (!ctx || !encoded) return false;
    var size = encoded.size, quiet = 4;
    var scale = Math.max(4, Math.floor(440 / (size + quiet * 2)));
    var px = (size + quiet * 2) * scale;
    canvas.width = px; canvas.height = px;
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, px, px);
    ctx.fillStyle = "#000000";
    for (var r = 0; r < size; r++) for (var c = 0; c < size; c++)
      if (encoded.modules[r * size + c]) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
    return true;
  }
  // ---- QR ENCODER END ----

  function profileLink(p) {
    // ইউজারনেম UI-তে কোথাও দেখা যায় না — শুধু প্রোফাইল লিংকেই থাকে
    var seg = (p && p.username) ? "@" + p.username : (p && p.id) || p;
    return location.origin + location.pathname + "#profile/" + seg;
  }
  var qrProfile = null;
  function openQrModal(p) {
    if (!p) return;
    qrProfile = p;
    var url = profileLink(p);
    var enc = qrEncodeText(url);
    $("qrAvatarWrap").innerHTML = avatarHTML(p);
    $("qrName").textContent = p.name || "";
    $("qrUrlText").textContent = ""; // username শুধু কপি-করা লিংকের ভেতরে (B10)
    var ok = qrDraw($("qrCanvas"), enc);
    $("qrCanvas").classList.toggle("hidden", !ok);
    $("qrDownloadBtn").disabled = !ok;
    $("qrShareBtn").disabled = !ok;
    if (!ok) toast(t("qr_too_long"), "error");
    $("qrModal").classList.remove("hidden");
  }
  function closeQrModal() { qrProfile = null; $("qrModal").classList.add("hidden"); }
  function qrDownload() {
    if (!qrProfile) return;
    var name = "digitalsheba-profile-qr.png";
    function save(blob) {
      var objUrl = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = objUrl; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { try { URL.revokeObjectURL(objUrl); } catch (e) { /* noop */ } }, 5000);
      toast(t("qr_downloaded"), "success");
    }
    try {
      if ($("qrCanvas").toBlob) { $("qrCanvas").toBlob(function (blob) { if (blob) save(blob); else toast(t("qr_download_failed"), "error"); }, "image/png"); return; }
      var a2 = document.createElement("a");
      a2.href = $("qrCanvas").toDataURL("image/png"); a2.download = name;
      document.body.appendChild(a2); a2.click(); a2.remove();
      toast(t("qr_downloaded"), "success");
    } catch (e) { toast(t("qr_download_failed"), "error"); }
  }
  function qrCopyLink() {
    if (!qrProfile) return;
    var url = profileLink(qrProfile);
    function done(ok) { toast(ok ? t("qr_link_copied") : t("copy_failed"), ok ? "success" : "error"); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(function () { done(true); }, function () { done(fallbackCopy(url)); });
    else done(fallbackCopy(url));
  }
  async function qrShare() {
    if (!qrProfile) return;
    var url = profileLink(qrProfile);
    if (navigator.share) {
      try {
        var blob = await new Promise(function (resolve) {
          if ($("qrCanvas").toBlob) $("qrCanvas").toBlob(function (b) { resolve(b); }, "image/png");
          else resolve(null);
        });
        if (blob && navigator.canShare) {
          var file = new File([blob], "digitalsheba-profile-qr.png", { type: "image/png" });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: (qrProfile.name || "DigitalSheba"), text: url });
            toast(t("qr_shared"), "success");
            return;
          }
        }
        await navigator.share({ title: (qrProfile.name || "DigitalSheba"), text: url, url: url });
        toast(t("qr_shared"), "success");
      } catch (e) { /* ব্যবহারকারী শেয়ার বাতিল করেছেন — কিছু করার নেই */ }
      return;
    }
    qrCopyLink(); // native share না থাকলে লিংক কপিই ফলব্যাক
  }
  $("qrCloseBtn").addEventListener("click", closeQrModal);
  $("qrModal").addEventListener("click", function (ev) { if (ev.target === this) closeQrModal(); });
  $("qrDownloadBtn").addEventListener("click", qrDownload);
  $("qrShareBtn").addEventListener("click", function () { qrShare(); });
  $("qrCopyBtn").addEventListener("click", qrCopyLink);

  // ---------------- বেনামে প্রশ্ন (NGL-ধাঁচে; batch-3 item 17, v8.24) ----------------
  // #ask/<username> — লগইন ছাড়াও খোলা যায় (showGuestAsk); প্রশ্নকারী কে,
  // তা কোথাও সংরক্ষিত হয় না — insert-এ শুধু target_id + question যায়।
  // মালিকের ইনবক্স #askinbox; উত্তর দিলে answer_anon_question RPC পোস্ট
  // তৈরি করে + প্রশ্নে উত্তর বসায় (এক লেনদেনে); Q&A কার্ড postCard-এ
  // আঁকা হয় (anon_question join, POST_SELECT)।
  var askTarget = null;      // খোলা ask পেজের প্রোফাইল সারি
  var askCooldownUntil = 0;  // একটানা পাঠানো ঠেকাতে: সফল পাঠানোর পর ১৫ সেকেন্ড
  var askSeq = 0, askInboxSeq = 0, askInboxCursor = null, askSending = false;
  function resetAskState() {
    askSeq++; askInboxSeq++;
    askTarget = null; askInboxCursor = null; askSending = false;
    paintBadge($("askInboxBadge"), 0);
  }
  function codePointLen(s) { return Array.from(String(s || "")).length; }
  function askLink(username) {
    return location.origin + location.pathname + "#ask/" + username;
  }
  function paintAskCount() {
    $("askCount").textContent = codePointLen($("askInput").value || "") + "/500";
  }
  function showAskState(which) {
    // which: "loading" | "main" | "off" | "notfound"
    $("askLoading").classList.toggle("hidden", which !== "loading");
    $("askMain").classList.toggle("hidden", which !== "main");
    $("askOffWrap").classList.toggle("hidden", which !== "off");
    $("askNotFoundWrap").classList.toggle("hidden", which !== "notfound");
  }
  async function loadAskPage(param) {
    var uname = String(param || "").replace(/^@/, "").toLowerCase();
    var seq = ++askSeq;
    askTarget = null;
    $("askLoginBtn").classList.toggle("hidden", !!state.me);
    showAskState("loading");
    if (!uname) { showAskState("notfound"); return; }
    try {
      var r = await sb.from("profiles").select("id, name, username, avatar_url, verified, ask_enabled, is_banned").eq("username", uname).maybeSingle();
      if (seq !== askSeq) return;
      if (r.error) throw r.error;
      if (!r.data) { showAskState("notfound"); return; }
      askTarget = r.data;
      if (askTarget.ask_enabled === false || askTarget.is_banned) { showAskState("off"); return; }
      setAvatar("askAvatar", "askAvatarFallback", askTarget);
      $("askName").innerHTML = nameHtml(askTarget);
      var mine = !!(state.me && askTarget.id === state.me.id);
      $("askOwnWrap").classList.toggle("hidden", !mine);
      if (mine) $("askOwnLink").textContent = askLink(askTarget.username);
      // নিজের পেজে/ব্লক থাকলে ফর্ম নয় (সার্ভারও আটকায় — raw RLS error নয়)
      var canAsk = !mine && !(state.me && isBlockedEither(askTarget.id));
      $("askFormWrap").classList.toggle("hidden", !canAsk);
      $("askSelfNote").classList.toggle("hidden", canAsk);
      $("askSentWrap").classList.add("hidden");
      $("askInput").value = "";
      paintAskCount();
      showAskState("main");
    } catch (e) {
      if (seq !== askSeq) return;
      toast(errMsg(e), "error");
      showAskState("notfound");
    }
  }
  async function sendAskQuestion() {
    if (!askTarget || askSending) return;
    var target = askTarget;
    var q = ($("askInput").value || "").trim();
    if (!q) { toast(t("ask_empty"), "error"); return; }
    if (codePointLen(q) > 500) { toast(t("ask_too_long"), "error"); return; }
    if (Date.now() < askCooldownUntil) { toast(t("ask_cooldown"), "error"); return; }
    askSending = true;
    var btn = $("askSendBtn");
    btn.disabled = true;
    try {
      var ins = await sb.from("anon_questions").insert({ target_id: target.id, question: q });
      if (ins.error) throw ins.error;
      askCooldownUntil = Date.now() + 15000;
      if (askTarget && askTarget.id === target.id) {
        $("askFormWrap").classList.add("hidden");
        $("askSentWrap").classList.remove("hidden");
      }
      toast(t("ask_sent"), "success");
    } catch (e) {
      // RLS আটকালে (বন্ধ/ব্লক/banned/spam-সীমা) কাঁচা ইংরেজি error নয়
      var msg = String((e && e.message) || "");
      toast(/row-level security|too many questions/i.test(msg)
        ? t("ask_off") : t("ask_failed") + ": " + errMsg(e), "error");
    } finally {
      askSending = false;
      btn.disabled = false;
    }
  }
  function askInboxRow(q) {
    var row = el("div", "card ask-row");
    row.setAttribute("data-ask-id", q.id);
    var head = '<div class="qa-q-label">' + icon("help", 14) + "<span>" + esc(t("ask_q_label")) + " · " + esc(timeAgo(q.created_at)) + "</span></div>" +
      '<div class="qa-q-text">' + esc(q.question || "") + "</div>";
    if (q.answer && q.post_id) {
      row.innerHTML = head +
        '<div class="ask-a"><div class="ask-a-label">' + esc(t("ask_answered")) + "</div><div>" + esc(q.answer) + "</div></div>" +
        '<div class="ask-actions">' +
        '<button type="button" class="btn btn-light ask-view-post">' + esc(t("ask_view_post")) + "</button>" +
        '<button type="button" class="btn btn-light ask-del">' + esc(t("ask_delete")) + "</button></div>";
    } else {
      row.innerHTML = head +
        (q.answer ? '<div class="ask-a"><div class="ask-a-label">' + esc(t("ask_answered")) + "</div><div>" + esc(q.answer) + "</div></div>" : "") +
        '<textarea class="ask-answer-input" rows="3" maxlength="1000" placeholder="' + esc(t("ask_answer_ph")) + '"></textarea>' +
        '<div class="ask-actions"><button type="button" class="btn btn-primary ask-answer-btn">' + esc(t("ask_post_answer")) + '</button>' +
        '<button type="button" class="btn btn-light ask-del">' + esc(t("ask_delete")) + "</button></div>";
    }
    row.querySelector(".ask-del").addEventListener("click", function () { deleteAskQuestion(q.id, row); });
    var vp = row.querySelector(".ask-view-post");
    if (vp) vp.addEventListener("click", function () { navTo("post", q.post_id); });
    var ansBtn = row.querySelector(".ask-answer-btn");
    if (ansBtn) ansBtn.addEventListener("click", function () {
      answerAskQuestion(q, row.querySelector(".ask-answer-input").value, ansBtn);
    });
    return row;
  }
  async function loadAskInbox(append) {
    if (!state.me) return;
    var meId = state.me.id;
    var seq = append ? askInboxSeq : ++askInboxSeq;
    var list = $("askInboxList");
    if (!append) {
      askInboxCursor = null;
      list.innerHTML = '<div class="loading-row">Loading…</div>';
      $("askInboxEmpty").classList.add("hidden");
      $("askInboxMore").classList.add("hidden");
      refreshAskBadge();
    }
    try {
      var query = sb.from("anon_questions")
        .select("id, question, answer, answered_at, post_id, created_at")
        .eq("target_id", meId)
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .limit(51);
      if (append && askInboxCursor) {
        query = query.or("created_at.lt." + askInboxCursor.created_at +
          ",and(created_at.eq." + askInboxCursor.created_at + ",id.lt." + askInboxCursor.id + ")");
      }
      var r = await query;
      if (seq !== askInboxSeq || !state.me || state.me.id !== meId) return;
      if (r.error) throw r.error;
      var rows = r.data || [];
      var hasMore = rows.length > 50;
      rows = rows.slice(0, 50);
      if (rows.length) askInboxCursor = rows[rows.length - 1];
      if (!append) list.innerHTML = "";
      rows.forEach(function (q) { list.appendChild(askInboxRow(q)); });
      $("askInboxEmpty").classList.toggle("hidden", list.children.length > 0);
      $("askInboxMore").classList.toggle("hidden", !hasMore);
    } catch (e) {
      if (seq !== askInboxSeq) return;
      if (!append) list.innerHTML = "";
      toast(errMsg(e), "error");
    }
  }
  async function answerAskQuestion(q, answer, btn) {
    var a = String(answer || "").trim();
    if (!a) { toast(t("ask_answer_empty"), "error"); return; }
    if (codePointLen(a) > 1000) { toast(t("ask_answer_too_long"), "error"); return; }
    btn.disabled = true;
    try {
      var res = await sb.rpc("answer_anon_question", { p_question_id: q.id, p_answer: a });
      if (res.error) throw res.error;
      var d = res.data || {};
      if (!d.ok) throw new Error(d.error || "answer_failed");
      toast(t("ask_answer_posted"), "success");
      await loadAskInbox();
      refreshAskBadge();
    } catch (e) {
      toast(t("ask_answer_failed") + ": " + errMsg(e), "error");
      btn.disabled = false;
    }
  }
  async function deleteAskQuestion(id, row) {
    if (!confirm(t("ask_confirm_delete"))) return;
    try {
      var d = await sb.from("anon_questions").delete().eq("id", id).select("id");
      if (d.error) throw d.error;
      if (!d.data || !d.data.length) throw new Error(t("ask_failed"));
      if (row) row.remove();
      toast(t("ask_deleted"), "success");
      refreshAskBadge();
      if (!$("askInboxList").children.length) $("askInboxEmpty").classList.remove("hidden");
    } catch (e) { toast(errMsg(e), "error"); }
  }
  // মেনু ব্যাজ: উত্তর না দেওয়া প্রশ্নের সংখ্যা (best-effort)
  async function refreshAskBadge() {
    var badge = $("askInboxBadge");
    if (!badge || !state.me) return;
    var meId = state.me.id;
    try {
      var r = await sb.from("anon_questions").select("id", { count: "exact", head: true }).eq("target_id", meId).is("answer", null);
      if (!state.me || state.me.id !== meId) return;
      if (!r.error) paintBadge(badge, r.count || 0);
    } catch (e) { /* ব্যাজ ঐচ্ছিক */ }
  }
  $("askInput").addEventListener("input", paintAskCount);
  $("askSendBtn").addEventListener("click", function () { sendAskQuestion(); });
  $("askAgainBtn").addEventListener("click", function () {
    $("askSentWrap").classList.add("hidden");
    $("askFormWrap").classList.remove("hidden");
    $("askInput").value = "";
    paintAskCount();
    $("askInput").focus();
  });
  $("askCopyLinkBtn").addEventListener("click", function () {
    if (!askTarget) return;
    var url = askLink(askTarget.username);
    function done() { toast(t("ask_link_copied"), "success"); }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { fallbackCopy(url); done(); });
    else { fallbackCopy(url); done(); }
  });
  $("askInboxLinkBtn").addEventListener("click", function () { navTo("askinbox"); });
  $("askInboxMore").addEventListener("click", function () { loadAskInbox(true); });
  function askBackToAuth() {
    document.body.classList.remove("guest-ask");
    $("appView").classList.add("hidden");
    $("authView").classList.remove("hidden");
    lastRoute = "";
  }
  $("askBackBtn").addEventListener("click", function () {
    if (!state.me) { askBackToAuth(); return; }
    if (askTarget) navTo("profile", askTarget.id);
    else navTo("feed");
  });
  $("askLoginBtn").addEventListener("click", askBackToAuth);

  async function loadProfileCounts(userId) {
    $("profFollowerCount").textContent = "0";
    $("profFollowingCount").textContent = "0";
    $("profPostCount").textContent = "0";
    try {
      // B10/v57: banned/blocked বাদে follower/following, দর্শকের
      // দেখা-যাওয়া পোস্টই গোনা হয় (আগের সরাসরি count মিলত না)
      var r = await sb.rpc("get_profile_counts", { p_user_id: userId });
      if (state.profileId !== userId) return;
      var row = (!r.error && r.data && r.data[0]) || null;
      if (row) {
        $("profFollowerCount").textContent = fmtCompact(Number(row.followers) || 0);
        $("profFollowingCount").textContent = fmtCompact(Number(row.following) || 0);
        $("profPostCount").textContent = fmtCompact(Number(row.posts) || 0);
      }
      if (state.me && userId === state.me.id) {
        var views = await sb.from("profile_views").select("viewer_id", { count: "exact", head: true }).eq("profile_id", userId);
        if (state.profileId !== userId) return;
        var n = views.error ? 0 : (views.count || 0);
        $("profViewersTab").textContent = t("viewers_tab") + (n ? " (" + bn(n) + ")" : "");
      }
    } catch (e) { /* গণনা ব্যর্থ হলে 0 থাকে */ }
  }

  // অন্যের প্রোফাইল দেখলে ভিউ লিখি — fire-and-forget, দিনে একবারই
  // (view_day ইউনিক; একই দিনে আবার দেখলে শুধু viewed_at তাজা হয়)
  async function logProfileView(profileId) {
    try {
      if (!state.me || !profileId || profileId === state.me.id) return;
      if (state.blockedMe.has(profileId) || state.blockedByMe.has(profileId)) return;
      var now = new Date();
      await sb.from("profile_views").upsert({
        viewer_id: state.me.id,
        profile_id: profileId,
        view_day: now.toISOString().slice(0, 10),
        viewed_at: now.toISOString()
      }, { onConflict: "viewer_id,profile_id,view_day" });
    } catch (e) { /* ভিউ লেখা ঐচ্ছিক — প্রোফাইল লোড আটকায় না */ }
  }

  // অন্যের পোস্ট দেখলে ভিউ লিখি (v46) — fire-and-forget, দিনে একবারই
  // (view_day ইউনিক; একই দিনে আবার দেখলে শুধু viewed_at তাজা হয়)।
  // ভিউ = পোস্ট-কার্ড রেন্ডার হওয়া (ফিড/প্রোফাইল/একক পোস্ট) — স্ক্রল না
  // করলেও কার্ড তৈরি হলেই গোনা হয়; নিজের পোস্ট ও ব্লক করা জনের পোস্টে
  // লেখা হয় না। শেয়ার-এমবেড (sharedEmbedHtml) postCard নয়, তাই সেখানে
  // ভিউ লেখা হয় না — আসল পোস্টের কার্ডেই লেখা হয়।
  async function logPostView(p) {
    try {
      if (!state.me || !p || !p.id) return;
      if (p.user_id === state.me.id) return;
      if (isBlockedEither(p.user_id)) return;
      var now = new Date();
      await sb.from("post_views").upsert({
        viewer_id: state.me.id,
        post_id: p.id,
        view_day: now.toISOString().slice(0, 10),
        viewed_at: now.toISOString()
      }, { onConflict: "viewer_id,post_id,view_day" });
    } catch (e) { /* ভিউ লেখা ঐচ্ছিক — পোস্ট রেন্ডার আটকায় না */ }
  }

  // নিজের প্রোফাইলের দর্শক — শুধু মালিক দেখে (RLS-ও একই নিয়মে বাঁধা)
  var profileViewersSeq = 0;
  async function loadProfileViewers() {
    var seq = ++profileViewersSeq;
    var list = $("profileViewers");
    var empty = $("profileViewersEmpty");
    var summary = $("viewersSummary");
    if (!state.me || state.profileId !== state.me.id) {
      list.innerHTML = "";
      summary.textContent = "";
      empty.classList.remove("hidden");
      return;
    }
    var meId = state.me.id;
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    empty.classList.add("hidden");
    try {
      var total = await sb.from("profile_views").select("viewer_id", { count: "exact", head: true }).eq("profile_id", meId);
      var r = await sb.from("profile_views").select("viewer_id, viewed_at")
        .eq("profile_id", meId).order("viewed_at", { ascending: false }).limit(200);
      if (seq !== profileViewersSeq || !state.me || state.me.id !== meId) return;
      if (r.error) throw r.error;
      var rows = r.data || [];
      var latest = {}, order = [];
      rows.forEach(function (v) {
        if (!latest[v.viewer_id]) { latest[v.viewer_id] = v; order.push(v.viewer_id); }
      });
      var visible = order.filter(function (id) { return !isBlockedEither(id); });
      var profiles = await fetchProfilesByIds(visible);
      if (seq !== profileViewersSeq || !state.me || state.me.id !== meId) return;
      // banned/মুছে-যাওয়া দর্শক তালিকাতেও নয়, গণনাতেও নয় (B10)
      visible = visible.filter(function (id) { return profiles[id] && !profiles[id].is_banned; });
      var totalViews = total.error ? rows.length : (total.count || 0);
      summary.textContent = t("viewers_summary").replace("{v}", bn(totalViews)).replace("{p}", bn(visible.length));
      list.innerHTML = "";
      visible.forEach(function (id) {
        var p = profiles[id];
        var row = el("div", "person-row");
        var av = el("span"); av.innerHTML = avatarWithDot(p);
        row.appendChild(av);
        var info = el("button", "person-info");
        info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
          '<div class="p-user">' + icon("eye", 14) + " " + esc(timeAgo(latest[id].viewed_at)) + "</div>" +
          '<div class="p-mutual hidden"></div>';
        info.addEventListener("click", function () { navTo("profile", p.id); });
        row.appendChild(info);
        paintMutual(info.querySelector(".p-mutual"), p.id);
        list.appendChild(row);
      });
      empty.classList.toggle("hidden", list.children.length > 0);
    } catch (e) {
      if (seq !== profileViewersSeq) return;
      list.innerHTML = "";
      empty.classList.remove("hidden");
    }
  }
  // কোনো প্রোফাইলের বন্ধুদের id — accepted অনুরোধ + পারস্পরিক ফলো
  // (অন্যের প্রোফাইলে RLS-এর কারণে দর্শকের কাছে দৃশ্যমান অংশটুকুই পাওয়া যায়)
  async function fetchProfileFriendIds(userId) {
    var ids = new Set();
    var fr = await fetchAllRows(function () {
      return sb.from("friend_requests").select("sender_id, receiver_id")
        .eq("status", "accepted")
        .or("sender_id.eq." + userId + ",receiver_id.eq." + userId);
    });
    fr.forEach(function (x) {
      ids.add(x.sender_id === userId ? x.receiver_id : x.sender_id);
    });
    var f1 = await fetchAllRows(function () {
      return sb.from("follows").select("following_id").eq("follower_id", userId);
    });
    var f2 = await fetchAllRows(function () {
      return sb.from("follows").select("follower_id").eq("following_id", userId);
    });
    var followers = new Set(f2.map(function (x) { return x.follower_id; }));
    f1.forEach(function (x) {
      if (followers.has(x.following_id)) ids.add(x.following_id);
    });
    ids.delete(userId);
    return Array.from(ids);
  }

  // পারস্পরিক বন্ধু — দর্শকের বন্ধু তালিকা ∩ লক্ষ্যের (দৃশ্যমান) বন্ধু তালিকা।
  // friend_requests RLS-তে অন্য দুজনের accepted সারি দেখা যায় না, তাই লক্ষ্যের
  // বন্ধু তালিকা মূলত পারস্পরিক ফলো (সবার জন্য দৃশ্যমান) থেকে আসে — সম্ভব সেরা সঠিক গণনা।
  async function mutualFriendCount(targetId) {
    if (!state.me || !targetId || targetId === state.me.id) return 0;
    state._mutualCache = state._mutualCache || {};
    state._mutualInflight = state._mutualInflight || {};
    if (state._mutualCache[targetId] != null) return state._mutualCache[targetId];
    if (state._mutualInflight[targetId]) return state._mutualInflight[targetId];
    var meId = state.me.id;
    var job = (async function () {
      var ids = await fetchProfileFriendIds(targetId);
      var cand = ids.filter(function (id) {
        return id !== meId && state.friends.has(id) && !isBlockedEither(id);
      });
      var profs = cand.length ? await fetchProfilesByIds(cand) : {};
      return cand.filter(function (id) { return profs[id] && !profs[id].is_banned; }).length;
    })();
    state._mutualInflight[targetId] = job;
    try {
      var n = await job;
      // অ্যাকাউন্ট বদলে গেলে পুরনো গণনা cache করি না (B7)
      if (state.me && state.me.id === meId) state._mutualCache[targetId] = n;
      return n;
    } catch (e) {
      return 0; // ব্যর্থ গণনা cache নয় — পরে আবার চেষ্টা হবে (B7)
    } finally {
      delete state._mutualInflight[targetId];
    }
  }
  async function paintMutual(elm, targetId) {
    if (!elm) return;
    elm.setAttribute("data-mutual-for", targetId);
    var n = await mutualFriendCount(targetId);
    // একই element অন্য প্রোফাইলের জন্য পুনঃব্যবহার হলে পুরনো গণনা নয় (B7)
    if (n > 0 && document.contains(elm) && elm.getAttribute("data-mutual-for") === targetId) {
      elm.textContent = bn(n) + (n === 1 ? " mutual friend" : " mutual friends");
      elm.classList.remove("hidden");
    }
  }

  // বন্ধু সংখ্যা + Friends স্ট্রিপ + Friends সাব-ট্যাবের তালিকা
  var profileFriendsSeq = 0;
  async function loadProfileFriends(userId) {
    var seq = ++profileFriendsSeq;
    try {
      $("profileFriends").innerHTML = '<div class="loading-row">Loading…</div>';
      var ids = await fetchProfileFriendIds(userId);
      var visible = ids.filter(function (id) { return !isBlockedEither(id); });
      var profiles = await fetchProfilesByIds(visible);
      if (seq !== profileFriendsSeq || state.profileId !== userId) return;
      var ordered = visible.map(function (id) { return profiles[id]; })
        .filter(function (p) { return !!p && !p.is_banned; });
      // স্ট্রিপ: সর্বোচ্চ ৬ জন (৩ কলাম × ২ সারি)
      var strip = $("stripGrid");
      strip.innerHTML = "";
      ordered.slice(0, 6).forEach(function (p) {
        var item = el("button", "strip-item");
        item.innerHTML = avatarHTML(p) + '<span class="strip-name">' + esc(p.name) + "</span>";
        item.addEventListener("click", function () { navTo("profile", p.id); });
        strip.appendChild(item);
      });
      // count তালিকার সঙ্গেই মেলে — ব্লক/banned/মুছে-যাওয়া বাদ (B7)
      $("stripCount").textContent = ordered.length + (ordered.length === 1 ? " friend" : " friends");
      $("friendsStrip").classList.toggle("hidden", ordered.length === 0);
      // Friends সাব-ট্যাব: পূর্ণ তালিকা
      var list = $("profileFriends");
      list.innerHTML = "";
      ordered.forEach(function (p) { list.appendChild(profileFriendRow(p)); });
      $("profileFriendsEmpty").classList.toggle("hidden", ordered.length > 0);
    } catch (e) {
      if (seq !== profileFriendsSeq) return;
      // লোড ব্যর্থ হলে "Loading…" আটকে রাখি না
      $("profileFriends").innerHTML = "";
      $("profileFriendsEmpty").classList.remove("hidden");
    }
  }

  // ---------------- বন্ধুত্ব পেজ (batch-3 item 22, v8.29) ----------------
  // বন্ধুর প্রোফাইলের "See friendship" বাটন থেকে (#friendship/<id>):
  // বন্ধুত্ব-শুরুর তারিখ, পারস্পরিক বন্ধু, একে অপরকে ট্যাগ/মেনশন করা
  // পোস্ট, ভাগ করা গ্রুপ ও ইভেন্ট। শুধু বন্ধুরাই দেখতে পায় — বন্ধু না
  // হলে (বা ব্লক থাকলে) কোনো ডেটা না এনেই "not friends" দেখাই।
  var friendshipSeq = 0, friendshipUserId = null;
  function friendshipMentions(post, other) {
    if (!post || !other) return false;
    if ((post.tagged || []).indexOf(other.id) !== -1) return true;
    var u = (other.username || "").toLowerCase();
    if (!u) return false;
    // শব্দ-সীমানাসহ মিল — @shahid2 যেন @shahid-এর পোস্ট না হয় (B10)
    return extractMentions(post.content || "").indexOf(u) !== -1;
  }
  function friendshipRow(title, sub, onClick) {
    var row = el("button", "person-row fs-row");
    var av = el("span", "avatar-fallback");
    av.textContent = (title || "?").trim().charAt(0).toUpperCase() || "?";
    row.appendChild(av);
    var info = el("span", "person-info");
    info.innerHTML = '<div class="p-name">' + esc(title) + "</div>" +
      (sub ? '<div class="p-user">' + esc(sub) + "</div>" : "");
    row.appendChild(info);
    if (onClick) row.addEventListener("click", onClick);
    return row;
  }
  async function loadFriendshipPage(userId) {
    var seq = ++friendshipSeq;
    friendshipUserId = userId || null;
    var head = $("fsHead"), notFriends = $("fsNotFriends"), body = $("fsBody");
    head.classList.add("hidden"); notFriends.classList.add("hidden"); body.classList.add("hidden");
    $("fsLoading").classList.remove("hidden");
    if (!userId || !state.me || userId === state.me.id || !isFriend(userId) || isBlockedEither(userId)) {
      $("fsLoading").classList.add("hidden");
      notFriends.classList.remove("hidden");
      return;
    }
    try {
      var me = state.me.id, other = userId;
      var profs = await fetchProfilesByIds([other]);
      var p = profs[other];
      if (!p) throw new Error("profile not found");
      // (ক) বন্ধুত্ব-শুরুর তারিখ: গৃহীত friend_requests সারির accepted_at
      // (migration v45 ট্রিগার; পুরনো সারিতে created_at-এ backfill)।
      // পারস্পরিক-ফলো-শুধু বন্ধুত্বে কোনো সারি নেই — তারিখ দেখাই না।
      var since = null;
      try {
        var fr = await sb.from("friend_requests").select("accepted_at, created_at")
          .eq("status", "accepted")
          .or("and(sender_id.eq." + me + ",receiver_id.eq." + other + ")" +
              ",and(sender_id.eq." + other + ",receiver_id.eq." + me + ")")
          .maybeSingle();
        if (!fr.error && fr.data) since = fr.data.accepted_at || fr.data.created_at;
      } catch (e) { /* তারিখ ঐচ্ছিক */ }
      // (খ) পারস্পরিক বন্ধু — আমার বন্ধু ∩ লক্ষ্যের (দৃশ্যমান) বন্ধু
      var mutualIds = [];
      try {
        var theirIds = await fetchProfileFriendIds(other);
        mutualIds = theirIds.filter(function (id) { return state.friends.has(id) && !isBlockedEither(id); });
        var _mp = await fetchProfilesByIds(mutualIds);
        mutualIds = mutualIds.filter(function (id) { return _mp[id] && !_mp[id].is_banned; });
      } catch (e) { /* ঐচ্ছিক */ }
      var mutualProfs = await fetchProfilesByIds(mutualIds);
      // (গ) একে অপরকে ট্যাগ/মেনশন করা পোস্ট (দুজনেরই, নতুন আগে; সর্বোচ্চ ৫০)
      var togetherPosts = [];
      try {
        var all = await fetchPosts([me, other], 200);
        togetherPosts = all.filter(function (post) { return canViewPost(post) && !isHiddenPost(post.id); }).filter(function (post) {
          if (post.user_id === me) return friendshipMentions(post, p);
          if (post.user_id === other) return friendshipMentions(post, state.me);
          return false;
        });
      } catch (e) { /* ঐচ্ছিক */ }
      // (ঘ) ভাগ করা গ্রুপ — দুজনেই সদস্য এমন গ্রুপ (group_members select_all)
      var sharedGroups = [];
      try {
        var gmMe = await sb.from("group_members").select("group_id").eq("user_id", me);
        var gmOt = await sb.from("group_members").select("group_id").eq("user_id", other);
        var mine = {};
        (gmMe.data || []).forEach(function (x) { mine[x.group_id] = true; });
        var sharedIds = [];
        (gmOt.data || []).forEach(function (x) { if (mine[x.group_id]) sharedIds.push(x.group_id); });
        if (sharedIds.length) {
          var gr = await sb.from("groups").select("id, name, privacy").in("id", sharedIds);
          sharedGroups = gr.data || [];
          var counts = await groupMemberCounts(sharedIds);
          sharedGroups.forEach(function (g) { g.memberCount = counts[g.id] || 0; });
        }
      } catch (e) { /* ঐচ্ছিক */ }
      // (ঙ) ভাগ করা ইভেন্ট — দুজনেই Going/Interested RSVP করা ইভেন্ট
      // (event_rsvps select_all; Not going ভাগ করা নয়)
      var sharedEvents = [];
      try {
        var rvMe = await sb.from("event_rsvps").select("event_id, status").eq("user_id", me).in("status", ["going", "interested"]);
        var rvOt = await sb.from("event_rsvps").select("event_id, status").eq("user_id", other).in("status", ["going", "interested"]);
        var myRsvp = {};
        (rvMe.data || []).forEach(function (x) { myRsvp[x.event_id] = x.status; });
        var evRows = [];
        (rvOt.data || []).forEach(function (x) { if (myRsvp[x.event_id]) evRows.push({ id: x.event_id, mine: myRsvp[x.event_id], theirs: x.status }); });
        if (evRows.length) {
          var er = await sb.from("events").select("id, title, starts_at, location").in("id", evRows.map(function (x) { return x.id; }));
          var byId = {};
          (er.data || []).forEach(function (e) { byId[e.id] = e; });
          evRows.forEach(function (x) {
            var e = byId[x.id];
            if (e) { e.myRsvp = x.mine; e.theirRsvp = x.theirs; sharedEvents.push(e); }
          });
          sharedEvents.sort(function (a, b) { return new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime(); });
        }
      } catch (e) { /* ঐচ্ছিক */ }
      if (seq !== friendshipSeq) return;
      // ---- রেন্ডার ----
      $("fsLoading").classList.add("hidden");
      $("fsAvatarMe").innerHTML = avatarHTML(state.me);
      $("fsAvatarOther").innerHTML = avatarHTML(p);
      $("fsNames").textContent = (state.me.name || "") + " & " + (p.name || "");
      $("fsSince").textContent = since
        ? t("friends_since").replace("{date}", fmtFullDate(since))
        : "";
      $("fsSince").classList.toggle("hidden", !since);
      head.classList.remove("hidden");
      body.classList.remove("hidden");
      $("fsMutualTitle").textContent = t("mutual_friends") + " (" + bn(mutualIds.length) + ")";
      var mList = $("fsMutualList"); mList.innerHTML = "";
      mutualIds.forEach(function (id) {
        var mp = mutualProfs[id];
        if (mp) mList.appendChild(profileFriendRow(mp));
      });
      $("fsMutualEmpty").classList.toggle("hidden", mutualIds.length > 0);
      $("fsPostsTitle").textContent = t("posts_together") + " (" + bn(togetherPosts.length) + ")";
      var pList = $("fsPostsList"); pList.innerHTML = "";
      togetherPosts.forEach(function (post) { pList.appendChild(postCard(post)); });
      $("fsPostsEmpty").classList.toggle("hidden", togetherPosts.length > 0);
      $("fsGroupsTitle").textContent = t("shared_groups") + " (" + bn(sharedGroups.length) + ")";
      var gList = $("fsGroupsList"); gList.innerHTML = "";
      sharedGroups.forEach(function (g) {
        var sub = t("members_count").replace("{n}", bn(g.memberCount || 0)) +
          " · " + (g.privacy === "private" ? t("group_private") : t("group_public"));
        gList.appendChild(friendshipRow(g.name, sub, function () { navTo("group", g.id); }));
      });
      $("fsGroupsEmpty").classList.toggle("hidden", sharedGroups.length > 0);
      $("fsEventsTitle").textContent = t("shared_events") + " (" + bn(sharedEvents.length) + ")";
      var eList = $("fsEventsList"); eList.innerHTML = "";
      var myFirst = (state.me.name || "").trim().split(/\s+/)[0] || "";
      var theirFirst = (p.name || "").trim().split(/\s+/)[0] || "";
      sharedEvents.forEach(function (e) {
        var sub = fmtFullDate(e.starts_at) +
          (e.location ? " · " + e.location : "") +
          " · " + myFirst + ": " + t(e.myRsvp === "going" ? "rsvp_going" : "rsvp_interested") +
          " · " + theirFirst + ": " + t(e.theirRsvp === "going" ? "rsvp_going" : "rsvp_interested");
        eList.appendChild(friendshipRow(e.title, sub, function () { navTo("event", e.id); }));
      });
      $("fsEventsEmpty").classList.toggle("hidden", sharedEvents.length > 0);
    } catch (e) {
      if (seq !== friendshipSeq) return;
      $("fsLoading").classList.add("hidden");
      notFriends.classList.remove("hidden");
    }
  }
  $("fsBackBtn").addEventListener("click", function () {
    if (friendshipUserId) navTo("profile", friendshipUserId);
    else navTo("feed");
  });

  function profileFriendRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      (p.bio && (!p.is_private || p.id === state.me.id || state.friends.has(p.id) || isFollowing(p.id))
        ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "") +
      '<div class="p-mutual hidden"></div>';
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    paintMutual(info.querySelector(".p-mutual"), p.id);
    return row;
  }

  // স্ট্যাটাস বাবল (urgent 6b, ডেমো 2026-12-11): ছবির উপরে স্পিচ বাবল
  function paintStatusBubble(p, locked) {
    var note = $("profNote");
    if (!note) return;
    var mine = p && state.me && p.id === state.me.id;
    if (locked || (!mine && !(p && p.status_note))) {
      note.classList.add("hidden"); note.textContent = "";
      note.classList.remove("note-empty"); note.disabled = true;
      return;
    }
    note.classList.remove("hidden");
    note.disabled = !mine;
    note.classList.toggle("note-empty", mine && !p.status_note);
    note.textContent = p.status_note || t("add_status");
    note.title = mine ? t("status_title") : "";
  }
  function openStatusModal() {
    $("statusInput").value = (state.me && state.me.status_note) || "";
    $("statusClearBtn").classList.toggle("hidden", !(state.me && state.me.status_note));
    $("statusModal").classList.remove("hidden");
    $("statusInput").focus();
  }
  function closeStatusModal() { $("statusModal").classList.add("hidden"); }
  async function saveStatus(value) {
    if (!state.me) return;
    var meId = state.me.id;
    var up = await sb.from("profiles").update({ status_note: value || null }).eq("id", meId).select(PROFILE_COLS).single();
    if (up.error) throw up.error;
    if (!state.me || state.me.id !== meId) return;
    state.me = Object.assign({}, state.me, up.data, { status_note: value || null });
    paintStatusBubble(state.me, false);
    if (state.profileId === meId) loadProfile(meId);
  }
  $("profNote").addEventListener("click", function () {
    if (state.profileId === state.me.id) openStatusModal();
  });
  $("statusCloseBtn").addEventListener("click", closeStatusModal);
  $("statusCancelBtn").addEventListener("click", closeStatusModal);
  $("statusModal").addEventListener("click", function (ev) { if (ev.target === this) closeStatusModal(); });
  $("statusForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var btn = $("statusSaveBtn");
    btn.disabled = true;
    try {
      await saveStatus($("statusInput").value.trim());
      closeStatusModal();
      toast(t("status_saved"), "success");
    } catch (e) { toast(errMsg(e), "error"); }
    finally { btn.disabled = false; }
  });
  $("statusClearBtn").addEventListener("click", async function () {
    this.disabled = true;
    try {
      await saveStatus("");
      closeStatusModal();
      toast(t("status_cleared"), "success");
    } catch (e) { toast(errMsg(e), "error"); }
    finally { this.disabled = false; }
  });

  // প্রোফাইল এডিট মোডাল
  function openEditModal() {
    if (!state.me) return;
    $("editName").value = state.me.name || "";
    $("editBio").value = state.me.bio || "";
    $("editCity").value = state.me.city || "";
    $("editWork").value = state.me.work || "";
    $("editEducation").value = state.me.education || "";
    $("editWebsite").value = state.me.website || "";
    $("editNote").value = state.me.status_note || "";
    $("editDob").value = state.me.dob ? String(state.me.dob).slice(0, 10) : "";
    $("editGender").value = state.me.gender || "";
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
    if (!state.me) return;
    var meId = state.me.id;
    var btn = $("editSaveBtn");
    btn.disabled = true; btn.textContent = "Saving…";
    var uploaded = [];
    try {
      var nameVal = $("editName").value.trim();
      if (!nameVal) { toast(t("name_required"), "error"); return; }
      var websiteVal = $("editWebsite").value.trim() || null;
      if (websiteVal) {
        var wtest = /^https?:\/\//i.test(websiteVal) ? websiteVal : "https://" + websiteVal;
        var wurl = null;
        try { wurl = new URL(wtest); } catch (e) { wurl = null; }
        if (!wurl || !/^https?:$/.test(wurl.protocol) || wurl.hostname.indexOf(".") === -1
            || /\s/.test(websiteVal)) {
          toast("Please enter a valid website", "error"); return;
        }
        websiteVal = wurl.href.replace(/\/$/, "");
      }
      var dobVal = $("editDob").value || null;
      if (dobVal) {
        var dobDate = parseDateOnly(dobVal);
        var todayD = new Date(); todayD.setHours(23, 59, 59, 999);
        if (!dobDate || dobDate.getTime() > todayD.getTime()
            || dobDate.getTime() < new Date(1900, 0, 1).getTime()) {
          toast("Date of birth can't be in the future", "error");
          return;
        }
      }
      var patch = {
        name: nameVal,
        bio: $("editBio").value.trim(),
        city: $("editCity").value.trim() || null,
        work: $("editWork").value.trim() || null,
        education: $("editEducation").value.trim() || null,
        website: websiteVal,
        status_note: $("editNote").value.trim() || null,
        dob: dobVal,
        gender: $("editGender").value || state.me.gender || null,
      };
      var oldAvatar = state.me.avatar_url, oldCover = state.me.cover_url;
      var avFile = $("editAvatarFile").files[0];
      var cvFile = $("editCoverFile").files[0];
      if (avFile) { patch.avatar_url = await uploadImage(avFile, "avatar"); uploaded.push(patch.avatar_url); }
      if (cvFile) { patch.cover_url = await uploadImage(cvFile, "cover"); uploaded.push(patch.cover_url); }
      if (!state.me || state.me.id !== meId) return; // অ্যাকাউন্ট বদল — অন্যের গায়ে নয়
      var up = await sb.from("profiles").update(patch).eq("id", meId).select(PROFILE_COLS).single();
      if (up.error) throw up.error;
      uploaded = [];
      if (!state.me || state.me.id !== meId) return;
      state.me = Object.assign({}, state.me, patch, up.data);
      state.me.dob = dobVal;
      if (patch.avatar_url && oldAvatar && oldAvatar !== patch.avatar_url) deleteMediaByUrl(oldAvatar);
      if (patch.cover_url && oldCover && oldCover !== patch.cover_url) deleteMediaByUrl(oldCover);
      paintMe();
      closeEditModal();
      toast("Profile updated", "success");
      if (state.page === "settings") fillSettings();
      if (state.page === "account") loadAccountPage();
      loadProfile(meId);
    } catch (e) {
      uploaded.forEach(function (u) { deleteMediaByUrl(u); });
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "Save";
    }
  });

  // প্রোফাইলে ক্যামেরা বাটন — দ্রুত অ্যাভাটার/কভার বদল (নিজের প্রোফাইলে)
  $("profAvatarCam").addEventListener("click", function () { $("avatarQuickFile").click(); });
  $("profCoverCam").addEventListener("click", function () { $("coverQuickFile").click(); });
  $("avatarQuickFile").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f || !state.me) return;
    var meId = state.me.id;
    var oldUrl = state.me.avatar_url;
    try {
      var url = await uploadImage(f, "avatar");
      if (!state.me || state.me.id !== meId) return;
      var up = await sb.from("profiles").update({ avatar_url: url }).eq("id", meId).select(PROFILE_COLS).single();
      if (up.error) { deleteMediaByUrl(url); throw up.error; }
      if (!state.me || state.me.id !== meId) return;
      state.me = Object.assign({}, state.me, up.data);
      if (oldUrl && oldUrl !== url) deleteMediaByUrl(oldUrl);
      paintMe();
      toast("Profile photo updated", "success");
      loadProfile(meId);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  });
  $("coverQuickFile").addEventListener("change", async function () {
    var f = this.files && this.files[0];
    this.value = "";
    if (!f || !state.me) return;
    var meId = state.me.id;
    var oldUrl = state.me.cover_url;
    try {
      var url = await uploadImage(f, "cover");
      if (!state.me || state.me.id !== meId) return;
      var up = await sb.from("profiles").update({ cover_url: url }).eq("id", meId).select(PROFILE_COLS).single();
      if (up.error) { deleteMediaByUrl(url); throw up.error; }
      if (!state.me || state.me.id !== meId) return;
      state.me = Object.assign({}, state.me, up.data);
      if (oldUrl && oldUrl !== url) deleteMediaByUrl(oldUrl);
      paintMe();
      toast("Cover photo updated", "success");
      loadProfile(meId);
    } catch (e) {
      toast(errMsg(e), "error");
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
      navTo("people", b.getAttribute("data-ptab"));
    });
  });
  async function countOnlineFriends() {
    var ids = Array.from(state.friends).filter(function (id) { return !isBlockedEither(id); });
    if (!ids.length) return 0;
    try {
      var n = 0;
      for (var i = 0; i < ids.length; i += 200) {
        var r = await sb.from("profiles").select("id, last_seen, show_active, is_banned")
          .in("id", ids.slice(i, i + 200));
        if (r.error) throw r.error;
        n += (r.data || []).filter(function (x) { return !x.is_banned && isOnline(x); }).length;
      }
      return n;
    } catch (e) { return 0; }
  }
  async function paintOnlineChip() {
    if (state.peopleTab !== "requests" && state.peopleTab !== "friends") return;
    var tab = state.peopleTab;
    var n = await countOnlineFriends();
    if (state.peopleTab !== tab) return; // ট্যাব বদলে গেছে (B7)
    $("peopleOnlineChip").innerHTML = '<span class="dot"></span> ' + bn(n) + " friends online";
  }

  // ilike প্যাটার্ন escape (B7): %/_ wildcard নয়, or() grammar ভাঙে না
  function ilikePat(q) {
    return "%" + String(q).replace(/[\\%_*]/g, "\\$&").replace(/[,()"]/g, " ") + "%"; // B9: * -ও PostgREST wildcard
  }
  var peopleSeq = 0;
  async function loadPeople(query) {
    paintPeopleTabs();
    var seq = ++peopleSeq;
    if (state.peopleTab === "requests") return loadFriendRequestsTab(seq);
    if (state.peopleTab === "friends") return loadFriendsTab(seq);
    if (state.peopleTab === "suggest") return loadSuggestionsTab(seq);
    return loadDirectory(query, seq);
  }

  async function loadDirectory(query, seq) {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    // B9: @username / #tag লিখলে চিহ্নটা বাদ দিয়ে খুঁজি
    var rawQuery = (query || "").trim();
    var isHashtagQuery = rawQuery.charAt(0) === "#";
    query = rawQuery.replace(/^[@#]/, "").trim();
    try {
      var rows = [], offset = 0;
      while (rows.length < 60 && offset < 600) {
        var q = sb.from("profiles").select(PROFILE_COLS).neq("id", state.me.id)
          .order("created_at", { ascending: false }).range(offset, offset + 59);
        if (query) q = q.or("name.ilike." + ilikePat(query) + ",username.ilike." + ilikePat(query));
        var r = await q;
        if (r.error) throw r.error;
        var batch = r.data || [];
        batch.forEach(function (pr) {
          if (!isBlockedEither(pr.id) && !pr.is_banned && rows.length < 60) rows.push(pr);
        });
        offset += batch.length;
        if (batch.length < 60) break;
      }
      if (seq !== peopleSeq) return;
      // B9: exact username / নামের শুরুতে মিল আগে
      if (query) {
        var ql = query.toLowerCase();
        rows.sort(function (a, b) {
          function score(pr) {
            if ((pr.username || "").toLowerCase() === ql) return 0;
            if ((pr.name || "").toLowerCase().indexOf(ql) === 0) return 1;
            if ((pr.username || "").toLowerCase().indexOf(ql) === 0) return 2;
            return 3;
          }
          return score(a) - score(b);
        });
      }
      await mergeProfileDetailsRows(rows);
      if (seq !== peopleSeq) return;
      list.innerHTML = "";
      rows.forEach(function (pr) { list.appendChild(personRow(pr)); });
      var postCount = 0, pageCount = 0, groupCount = 0, eventCount = 0;
      var partialFail = false;
      if (query) {
        if (isHashtagQuery) {
          var hbtn = el("button", "btn btn-light", "#" + query);
          hbtn.type = "button";
          hbtn.addEventListener("click", function () { navTo("hashtag", query); });
          list.appendChild(hbtn);
        }
        // পেজ (নাম/বিভাগ)
        try {
          var pgr = await sb.from("pages").select("id, name, category, about, avatar_url")
            .or("name.ilike." + ilikePat(query) + ",category.ilike." + ilikePat(query))
            .order("created_at", { ascending: false }).limit(10);
          if (seq !== peopleSeq) return;
          if (pgr.error) throw pgr.error;
          if ((pgr.data || []).length) {
            var foundPages = pgr.data;
            pageCount = foundPages.length;
            var pcounts = await pageFollowerCounts(foundPages.map(function (pg) { return pg.id; }));
            if (seq !== peopleSeq) return;
            list.appendChild(el("h3", "search-section-title", t("pages")));
            var pwrap = el("div");
            list.appendChild(pwrap);
            renderPageList(pwrap, foundPages, pcounts);
          }
        } catch (e) { partialFail = true; }
        // B9: গ্রুপও খুঁজি (নাম/বিবরণ)
        try {
          var ggr = await sb.from("groups").select("id, name, description, privacy, created_by, created_at")
            .or("name.ilike." + ilikePat(query) + ",description.ilike." + ilikePat(query))
            .order("created_at", { ascending: false }).limit(10);
          if (seq !== peopleSeq) return;
          if (ggr.error) throw ggr.error;
          if ((ggr.data || []).length) {
            groupCount = ggr.data.length;
            var gcounts = await groupMemberCounts(ggr.data.map(function (g) { return g.id; }));
            if (seq !== peopleSeq) return;
            list.appendChild(el("h3", "search-section-title", t("groups")));
            var gwrap = el("div");
            list.appendChild(gwrap);
            renderGroupList(gwrap, ggr.data, gcounts);
          }
        } catch (e) { partialFail = true; }
        // B9: ইভেন্টও খুঁজি (শিরোনাম/জায়গা); blocked/banned নির্মাতা বাদ
        try {
          var egr = await sb.from("events")
            .select("id, title, description, location, starts_at, ends_at, cover_url, created_by, created_at")
            .or("title.ilike." + ilikePat(query) + ",location.ilike." + ilikePat(query))
            .order("starts_at", { ascending: false }).limit(20);
          if (seq !== peopleSeq) return;
          if (egr.error) throw egr.error;
          var evCreators = await fetchProfilesByIds((egr.data || []).map(function (e) { return e.created_by; }));
          if (seq !== peopleSeq) return;
          var foundEvents = (egr.data || []).filter(function (e) {
            var c = evCreators[e.created_by];
            return e.created_by === state.me.id || isAdmin() ||
              (!isBlockedEither(e.created_by) && !(c && c.is_banned));
          }).slice(0, 10);
          if (foundEvents.length) {
            eventCount = foundEvents.length;
            list.appendChild(el("h3", "search-section-title", t("events")));
            foundEvents.forEach(function (e) {
              list.appendChild(renderEventRow(e, { going: 0, interested: 0, not_going: 0 }, evCreators[e.created_by]));
            });
          }
        } catch (e) { partialFail = true; }
        // পোস্ট (visibility + লুকানো মেনে; পূর্ণ না হওয়া পর্যন্ত ব্যাচ)
        try {
          var found = [], poffset = 0;
          while (found.length < 20 && poffset < 200) {
            var pr2 = await sb.from("posts").select(POST_SELECT)
              .ilike("content", ilikePat(isHashtagQuery ? "#" + query : query))
              .order("created_at", { ascending: false }).range(poffset, poffset + 49);
            if (pr2.error) throw pr2.error;
            var pbatch = pr2.data || [];
            var enriched = await enrichPosts(pbatch.map(normalizePost).filter(isDuePost));
            enriched.forEach(function (post) {
              if (found.length < 20 && canViewPost(post) && !isHiddenPost(post.id)) found.push(post);
            });
            poffset += pbatch.length;
            if (pbatch.length < 50) break;
          }
          if (seq !== peopleSeq) return;
          postCount = found.length;
          if (found.length) {
            list.appendChild(el("h3", "search-section-title", t("posts") || "Posts"));
            found.forEach(function (post) { list.appendChild(postCard(post)); });
          }
        } catch (e) { partialFail = true; }
        if (partialFail && seq === peopleSeq)
          list.appendChild(el("p", "about-text", "Some results couldn't be loaded. Try again."));
      }
      if (seq !== peopleSeq) return;
      var anyFound = rows.length > 0 || postCount > 0 || pageCount > 0 || groupCount > 0 || eventCount > 0;
      if (!anyFound) {
        $("peopleEmpty").querySelector("h3").textContent = "No one found";
        $("peopleEmpty").querySelector("p").textContent = "Try searching with a different name or username.";
      }
      $("peopleEmpty").classList.toggle("hidden", anyFound);
    } catch (e) {
      if (seq !== peopleSeq) return;
      list.innerHTML = "";
      $("peopleEmpty").classList.remove("hidden");
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }

  async function fetchProfilesByIds(ids) {
    var map = {};
    var uniq = Array.from(new Set(ids.filter(Boolean)));
    // chunk: .in() URL দৈর্ঘ্য + ১০০০-সারি cap দুটোই এড়াই (B7)
    for (var i = 0; i < uniq.length; i += 200) {
      var r = await sb.from("profiles").select(PROFILE_COLS).in("id", uniq.slice(i, i + 200));
      if (r.error) throw r.error;
      (r.data || []).forEach(function (p) { map[p.id] = p; });
    }
    await mergeProfileDetails(map);
    return map;
  }

  async function loadFriendRequestsTab(seq) {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    paintOnlineChip();
    try {
      var reqs = Object.keys(state.friendReqIn).map(function (k) { return state.friendReqIn[k]; });
      reqs.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
      var profiles = await fetchProfilesByIds(reqs.map(function (x) { return x.sender_id; }));
      var freqs = Object.keys(state.followReqIn).map(function (k) { return state.followReqIn[k]; });
      freqs.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
      var fprofiles = await fetchProfilesByIds(freqs.map(function (x) { return x.requester_id; }));
      if (seq !== peopleSeq) return;
      list.innerHTML = "";
      var rendered = 0;
      reqs.forEach(function (req) {
        var pr = profiles[req.sender_id];
        if (!pr || pr.is_banned || isBlockedEither(pr.id)) return;
        list.appendChild(requestRow(pr, req));
        rendered++;
      });
      // ফলো অনুরোধ (ব্যক্তিগত অ্যাকাউন্ট, v27) — একই ট্যাবে আলাদা ভাগে;
      // heading শুধু সারি থাকলেই (B7: খালি heading ঝুলে থাকত)
      var frows = freqs.filter(function (req) {
        var fp = fprofiles[req.requester_id];
        return fp && !fp.is_banned && !isBlockedEither(fp.id);
      });
      if (frows.length) {
        list.appendChild(el("h3", "section-title", t("follow_requests_h")));
        frows.forEach(function (req) {
          list.appendChild(followReqRow(fprofiles[req.requester_id], req));
          rendered++;
        });
      }
      var empty = rendered === 0;
      $("peopleEmpty").classList.toggle("hidden", !empty);
      if (empty) {
        $("peopleEmpty").querySelector("h3").textContent = "No requests";
        $("peopleEmpty").querySelector("p").textContent = "Friend and follow requests you receive will appear here.";
      }
    } catch (e) {
      if (seq !== peopleSeq) return;
      list.innerHTML = "";
      $("peopleEmpty").classList.add("hidden");
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }
  // ফলো অনুরোধের সারি — বন্ধুত্বের অনুরোধের মতো, তবে "Follow request" লেবেলসহ
  function followReqRow(p, req) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      '<div class="p-bio">' + esc(t("follow_req_label")) + " · " + esc(timeAgo(req.created_at)) + "</div>" +
      '<div class="p-mutual hidden"></div>';
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    paintMutual(info.querySelector(".p-mutual"), p.id);
    var acts = el("div", "person-actions");
    var conf = el("button", "btn btn-primary", "Confirm");
    conf.setAttribute("data-followreq-accept", req.id);
    var del = el("button", "btn btn-light", "Delete");
    del.setAttribute("data-followreq-decline", req.id);
    acts.appendChild(conf); acts.appendChild(del);
    row.appendChild(acts);
    return row;
  }
  function requestRow(p, req) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      '<div class="p-bio">' + esc(timeAgo(req.created_at)) + "</div>" +
      '<div class="p-mutual hidden"></div>';
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    paintMutual(info.querySelector(".p-mutual"), p.id);
    var acts = el("div", "person-actions");
    var conf = el("button", "btn btn-primary", "Confirm");
    conf.setAttribute("data-req-accept", req.id);
    var del = el("button", "btn btn-light", "Delete");
    del.setAttribute("data-req-decline", req.id);
    acts.appendChild(conf); acts.appendChild(del);
    row.appendChild(acts);
    return row;
  }

  // ---------------- জন্মদিন (আগামী ৩০ দিন) ----------------
  function birthdayInYear(birth, year) {
    // ২৯ ফেব্রুয়ারি জন্ম: অধিবর্ষ ছাড়া বছরে ২৮ ফেব্রুয়ারি (সার্ভার v54-এর
    // নোটিফিকেশন নিয়মের সঙ্গে একই; আগে JS overflow-এ ১ মার্চ হতো — B7)
    var day = birth.getDate();
    if (birth.getMonth() === 1 && day === 29 &&
        !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) day = 28;
    return new Date(year, birth.getMonth(), day);
  }
  function nextBirthday(dobStr) {
    var birth = parseDateOnly(dobStr);
    if (!birth || birth.getTime() > Date.now()) return null;
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var cand = birthdayInYear(birth, today.getFullYear());
    if (cand.getTime() < today.getTime()) cand = birthdayInYear(birth, today.getFullYear() + 1);
    var days = Math.round((cand.getTime() - today.getTime()) / 86400000);
    return { days: days, age: cand.getFullYear() - birth.getFullYear(), date: cand };
  }
  function birthdayLabel(info) {
    var turns = t("turns").replace("{n}", bn(info.age));
    if (info.days === 0) return t("today") + " · " + turns;
    if (info.days === 1) return t("tomorrow") + " · " + turns;
    return info.date.getDate() + " " + MONTH_NAMES[info.date.getMonth()] + " · " +
      t("in_days").replace("{n}", bn(info.days)) + " · " + turns;
  }
  function birthdayRow(p, info) {
    var row = el("div", "person-row birthday-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var infoEl = el("button", "person-info");
    infoEl.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      '<div class="p-bio">' + esc(birthdayLabel(info)) + "</div>";
    infoEl.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(infoEl);
    var acts = el("div", "person-actions");
    var wishBtn = el("button", "btn btn-light", t("wish"));
    wishBtn.addEventListener("click", function () { openChatWith(p); });
    acts.appendChild(wishBtn);
    row.appendChild(acts);
    return row;
  }

  async function loadFriendsTab(seq) {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    paintOnlineChip();
    try {
      var ids = Array.from(state.friends).filter(function (id) { return !isBlockedEither(id); });
      var profiles = await fetchProfilesByIds(ids);
      await mergeVisibleDobs(profiles); // বন্ধুদের জন্মদিনের জন্য dob (B9)
      if (seq !== peopleSeq) return;
      var visibleIds = ids.filter(function (id) {
        return profiles[id] && !profiles[id].is_banned;
      });
      list.innerHTML = "";
      var bdays = visibleIds.map(function (id) { return profiles[id]; })
        .map(function (pr) { return { p: pr, info: nextBirthday(pr.dob) }; })
        .filter(function (x) { return x.info && x.info.days <= 30; })
        .sort(function (a, b) { return a.info.days - b.info.days; });
      if (bdays.length) {
        var bTitle = el("h3", "section-title");
        bTitle.innerHTML = icon("gift", 18) + " " + esc(t("birthdays"));
        list.appendChild(bTitle);
        bdays.forEach(function (x) { list.appendChild(birthdayRow(x.p, x.info)); });
      }
      visibleIds.forEach(function (id) { list.appendChild(friendRow(profiles[id])); });
      var empty = visibleIds.length === 0;
      $("peopleEmpty").classList.toggle("hidden", !empty);
      if (empty) {
        $("peopleEmpty").querySelector("h3").textContent = "No friends yet";
        $("peopleEmpty").querySelector("p").textContent = "Add friends from the Suggestions tab.";
      }
    } catch (e) {
      if (seq !== peopleSeq) return;
      list.innerHTML = "";
      $("peopleEmpty").classList.add("hidden");
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }
  function friendRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      '<div class="p-mutual hidden"></div>';
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    paintMutual(info.querySelector(".p-mutual"), p.id);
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

  async function loadSuggestionsTab(seq) {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      // filter-এর পর ৬০ জন পূর্ণ না হওয়া পর্যন্ত ব্যাচে আনি (B7)
      var rows = [], offset = 0;
      while (rows.length < 60 && offset < 600) {
        var r = await sb.from("profiles").select(PROFILE_COLS).neq("id", state.me.id)
          .order("created_at", { ascending: false }).range(offset, offset + 59);
        if (r.error) throw r.error;
        var batch = r.data || [];
        batch.forEach(function (pr) {
          if (rows.length >= 60) return;
          if (isBlockedEither(pr.id) || pr.is_banned || state.friends.has(pr.id) ||
              state.friendReqIn[pr.id] || state.friendReqOut[pr.id] ||
              state.followReqIn[pr.id] || state.followReqOut[pr.id]) return;
          rows.push(pr);
        });
        offset += batch.length;
        if (batch.length < 60) break;
      }
      await mergeProfileDetailsRows(rows);
      if (seq !== peopleSeq) return;
      // "People you may know": friends-of-friends first (mutual count desc),
      // then newest — mutual counts come from the cached mutualFriendCount.
      var counts = await Promise.all(rows.map(function (pr) { return mutualFriendCount(pr.id); }));
      if (seq !== peopleSeq) return;
      var ranked = rows.map(function (pr, i) { return { p: pr, n: counts[i] || 0 }; });
      ranked.sort(function (a, b) {
        if (b.n !== a.n) return b.n - a.n;
        return new Date(b.p.created_at) - new Date(a.p.created_at);
      });
      var fof = ranked.filter(function (x) { return x.n > 0; });
      var fresh = ranked.filter(function (x) { return x.n === 0; });
      list.innerHTML = "";
      if (fof.length) {
        var t1 = el("h3", "section-title");
        t1.innerHTML = icon("friends", 18) + " " + esc(t("friends_of_friends"));
        list.appendChild(t1);
        fof.forEach(function (x) { list.appendChild(suggestRow(x.p)); });
      }
      if (fresh.length) {
        var t2 = el("h3", "section-title");
        t2.innerHTML = icon("plus", 18) + " " + esc(t("new_people"));
        list.appendChild(t2);
        fresh.forEach(function (x) { list.appendChild(suggestRow(x.p)); });
      }
      var empty = rows.length === 0;
      $("peopleEmpty").classList.toggle("hidden", !empty);
      if (empty) {
        $("peopleEmpty").querySelector("h3").textContent = "No suggestions";
        $("peopleEmpty").querySelector("p").textContent = "New people will appear here.";
      }
    } catch (e) {
      if (seq !== peopleSeq) return;
      list.innerHTML = "";
      $("peopleEmpty").classList.add("hidden");
      toast("Couldn't load: " + errMsg(e), "error");
    }
  }
  function suggestRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      (p.bio && !p.is_private ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "") +
      '<div class="p-mutual hidden"></div>';
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    paintMutual(info.querySelector(".p-mutual"), p.id);
    var acts = el("div", "person-actions");
    acts.innerHTML = friendBtnHTML(p); // আসল অবস্থা — hardcode নয় (B7)
    row.appendChild(acts);
    return row;
  }

  function personRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarWithDot(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>' +
      (p.bio && !p.is_private ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "") +
      '<div class="p-mutual hidden"></div>';
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    paintMutual(info.querySelector(".p-mutual"), p.id);
    var acts = el("div", "person-actions");
    acts.innerHTML = friendBtnHTML(p);
    if (!isBlockedEither(p.id) && !p.is_banned) {
      var msgBtn = el("button", "btn btn-light");
      msgBtn.innerHTML = icon("messenger", 18);
      msgBtn.title = "Send message";
      msgBtn.addEventListener("click", function () { openChatWith(p); });
      acts.appendChild(msgBtn);
    }
    row.appendChild(acts);
    return row;
  }

  // ---------------- কন্টাক্ট কলাম ----------------
  async function loadContacts() {
    try {
      var rows = [], offset = 0;
      while (rows.length < 15 && offset < 150) {
        var r = await sb.from("profiles").select(PROFILE_COLS).neq("id", state.me.id)
          .order("created_at", { ascending: false }).range(offset, offset + 14);
        if (r.error) throw r.error;
        var batch = r.data || [];
        batch.forEach(function (pr) {
          if (!isBlockedEither(pr.id) && !pr.is_banned && rows.length < 15) rows.push(pr);
        });
        offset += batch.length;
        if (batch.length < 15) break;
      }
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

  // নোটিফিকেশনের ধরনগুলো (migration v24-এর চেকের সাথে একই তালিকা)
  var NOTIF_TYPES = ["like", "comment", "follow", "follow_request", "friend_request", "friend_accept",
    "share", "tag", "mention", "story_reaction", "call", "group_request", "verification",
    "birthday", "memory", "event_reminder", "ludo_invite"];
  // আমার নোটিফিকেশন পছন্দ — type → enabled; সারি না থাকলে চালু (ডিফল্ট on)
  var notifPrefs = {};
  async function refreshNotifPrefs() {
    if (!state.me) return;
    var meId = state.me.id;
    try {
      var r = await sb.from("notification_preferences").select("type, enabled").eq("user_id", meId);
      if (r.error) throw r.error; // B9: error-এ সব-on ধরে নেব না
      if (!state.me || state.me.id !== meId) return;
      var map = {};
      (r.data || []).forEach(function (row) { map[row.type] = row.enabled !== false; });
      notifPrefs = map;
    } catch (e) { /* শেষ ভালো পছন্দই থাকে (B9) */ }
  }
  function notifTypeOn(type) { return notifPrefs[type] !== false; }
  // ---------------- নোটিফিকেশন ----------------
  var NOTIF_TEXT = {
    like: "liked your post",
    comment: "commented on your post",
    follow: "started following you",
    follow_request: "sent you a follow request",
    friend_request: "sent you a friend request",
    friend_accept: "accepted your friend request",
    share: "shared your post",
    tag: "tagged you in a post",
    mention: "mentioned you in a post",
    ludo_invite: "invited you to play Ludo",
    story_reaction: "reacted to your story",
    verification: "reviewed your verification request",
    birthday: "has a birthday today",
  };
  // detail (রিঅ্যাকশনের ধরন) অনুযায়ী বার্তা — যেমন "loved your post"
  function notifText(n) {
    if (n.type === "call") return n.detail || "called you";
    if (n.type === "comment" && n.detail === "reply") return "replied to your comment";
    if (n.type === "follow" && (n.detail || "").indexOf("page") === 0) return "started following your page";
    if (n.type === "mention") return n.detail === "comment" ? "mentioned you in a comment" : "mentioned you in a post";
    if (n.type === "like") {
      var d = n.detail || "";
      if (d.indexOf("comment:") === 0) {
        var ct = d.slice("comment:".length);
        if (ct === "like" || !ct) return "liked your comment";
        if (ct === "love") return "loved your comment";
        return "gave a " + reactionMeta(ct).label + " reaction to your comment";
      }
      if (!d || d === "like") return "liked your post";
      if (d === "love") return "loved your post";
      return "gave a " + reactionMeta(d).label + " reaction to your post";
    }
    if (n.type === "story_reaction") {
      var sd = n.detail || "";
      if (!sd || sd === "like") return "liked your story";
      if (sd === "love") return "loved your story";
      return "gave a " + reactionMeta(sd).label + " reaction to your story";
    }
    if (n.type === "group_request") {
      // detail: "request:<group-id>" (অ্যাডমিনকে) বা "approved:<group-id>" (অনুরোধকারীকে)
      var gd = (n.detail || "").split(":");
      if (gd[0] === "approved") return "approved your request to join the group";
      return "requested to join your group";
    }
    if (n.type === "verification") {
      // detail: "approved" / "rejected" (অ্যাডমিনের সিদ্ধান্ত)
      if (n.detail === "approved") return "approved your verification request";
      if (n.detail === "rejected") return "rejected your verification request";
      return "reviewed your verification request";
    }
    if (n.type === "memory") {
      // detail: "1y" (১ বছর) / "6m" (৬ মাস) — actor নিজেই, post_id-তে
      // ক্লিকে পুরনো পোস্ট খোলে (renderNotifications-এর post_id শাখা)
      if (n.detail === "6m") return "posted this 6 months ago — see your memory";
      return "posted this 1 year ago — see your memory";
    }
    if (n.type === "event_reminder") {
      // detail: ইভেন্টের শিরোনাম — actor ইভেন্টের নির্মাতা, ক্লিকে
      // ইভেন্ট পেজ খোলে (renderNotifications-এর event_id শাখা)
      return "has an event tomorrow: " + (n.detail || "");
    }
    return NOTIF_TEXT[n.type] || "activity";
  }
  // নোটিফিকেশন ফিল্টার (All / Unread) — লোড-সময়ের স্ন্যাপশট থেকে ফিল্টার করি,
  // কারণ পেজ খুললেই সব পড়া হিসেবে চিহ্নিত হয়ে যায়
  var notifFilter = "all";
  var notifCache = [];
  var notifSeq = 0;
  var notifHasMore = false;
  var notifChannel = null;
  // B9: অ্যাকাউন্ট বদল/লগআউটে নোটিফিকেশন state পুরো মুছি — আগের জনের
  // তালিকা/পছন্দ/ব্যাজ পরের অ্যাকাউন্টে যাবে না
  function resetNotifState() {
    notifSeq++;
    notifCache = [];
    notifPrefs = {};
    notifFilter = "all";
    notifHasMore = false;
    pushSubState = "";
    if (notifChannel) {
      try { sb.removeChannel(notifChannel); } catch (e) { /* noop */ }
      notifChannel = null;
    }
    try {
      paintBadge($("notifBadge"), 0);
      paintBadge($("notifBadgeB"), 0);
      var lm = $("notifLoadMoreBtn"); if (lm) lm.classList.add("hidden");
      document.querySelectorAll("#notifTabs .tab-btn").forEach(function (x) {
        x.classList.toggle("active", x.getAttribute("data-ntab") === "all");
      });
    } catch (e) { /* DOM না থাকলে noop */ }
  }
  // B9: লাইভ নোটিফিকেশন — অ্যাপ খোলা থাকলেও ব্যাজ/তালিকা হালনাগাদ হয়
  function subscribeNotifRealtime() {
    if (!state.me || notifChannel) return;
    var meId = state.me.id;
    try {
      notifChannel = sb.channel("notifs-" + meId)
        .on("postgres_changes",
          { event: "INSERT", schema: "public", table: "notifications", filter: "user_id=eq." + meId },
          function () {
            if (!state.me || state.me.id !== meId) return;
            refreshBadges();
            if (!$("page-notifications").classList.contains("hidden")) loadNotifications();
          })
        .subscribe();
    } catch (e) { notifChannel = null; }
  }
  var NOTIF_PAGE = 60;
  async function fetchNotifPage(meId, beforeIso) {
    var q = sb.from("notifications")
      .select("*, profiles!notifications_actor_id_fkey ( id, name, username, avatar_url, verified, is_banned )")
      .eq("user_id", meId).order("created_at", { ascending: false }).limit(NOTIF_PAGE);
    if (beforeIso) q = q.lt("created_at", beforeIso);
    var r = await q;
    if (r.error) throw r.error;
    return r.data || [];
  }
  function visibleNotifs(rows) {
    return (rows || []).filter(function (n) {
      return notifTypeOn(n.type) && !isBlockedEither(n.actor_id) &&
        !(n.profiles && n.profiles.is_banned);
    });
  }
  async function loadNotifications() {
    if (!state.me) return;
    var meId = state.me.id;
    var seq = ++notifSeq;
    var list = $("notifList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      // বন্ধ/ব্লক/banned সারিতে পাতা ছোট হলে পরের পাতা এনে পূর্ণ করি (B9)
      var rows = [], before = null, guard = 0;
      while (rows.length < NOTIF_PAGE && guard++ < 5) {
        var page = await fetchNotifPage(meId, before);
        if (!page.length) { notifHasMore = false; break; }
        rows = rows.concat(visibleNotifs(page));
        before = page[page.length - 1].created_at;
        notifHasMore = page.length === NOTIF_PAGE;
        if (!notifHasMore) break;
      }
      if (seq !== notifSeq || !state.me || state.me.id !== meId) return;
      notifCache = rows;
      renderNotifications();
      // B9: শুধু দেখানো সারিগুলোই পড়া চিহ্নিত — অদেখা/ফিল্টার-করা/সদ্য-আসা নয়
      var unreadIds = rows.filter(function (n) { return !n.is_read; })
        .map(function (n) { return n.id; });
      if (unreadIds.length) {
        var up = await sb.from("notifications").update({ is_read: true })
          .eq("user_id", meId).in("id", unreadIds);
        if (!up.error && state.me && state.me.id === meId) refreshBadges();
      }
    } catch (e) {
      if (seq !== notifSeq) return;
      list.innerHTML = "";
      notifCache = [];
      toast("Couldn't load notifications: " + errMsg(e), "error");
    }
  }
  async function loadMoreNotifications() {
    if (!state.me || !notifCache.length) return;
    var meId = state.me.id;
    var seq = notifSeq;
    var btn = $("notifLoadMoreBtn");
    if (btn) btn.disabled = true;
    try {
      var before = notifCache[notifCache.length - 1].created_at;
      var rows = [], guard = 0;
      while (rows.length < NOTIF_PAGE && guard++ < 5) {
        var page = await fetchNotifPage(meId, before);
        if (!page.length) { notifHasMore = false; break; }
        rows = rows.concat(visibleNotifs(page));
        before = page[page.length - 1].created_at;
        notifHasMore = page.length === NOTIF_PAGE;
        if (!notifHasMore) break;
      }
      if (seq !== notifSeq || !state.me || state.me.id !== meId) return;
      var have = {};
      notifCache.forEach(function (n) { have[n.id] = true; });
      rows.forEach(function (n) { if (!have[n.id]) notifCache.push(n); });
      renderNotifications();
    } catch (e) {
      toast("Couldn't load notifications: " + errMsg(e), "error");
    } finally { if (btn) btn.disabled = false; }
  }
  // চ্যাট ফিল্টার (All / Unread) — লোড-সময়ের স্ন্যাপশট থেকে ফিল্টার করি
  var convFilter = "all";
  var convCache = [];
  // ফিল্টার অনুযায়ী নোটিফিকেশন তালিকা আঁকি
  function renderNotifications() {
    var list = $("notifList");
    list.innerHTML = "";
    var shown = notifFilter === "unread"
      ? notifCache.filter(function (n) { return !n.is_read; })
      : notifCache;
    function appendNotif(n) {
      var actor = n.profiles || { name: "Someone" };
      var row = el("div", "notif-row" + (n.is_read ? "" : " unread"));
      row.innerHTML = avatarHTML(actor) +
        '<span class="notif-text"><b>' + nameHtml(actor) + "</b> " + esc(notifText(n)) +
        '<br><span class="notif-time">' + esc(timeAgo(n.created_at)) + "</span></span>";
      row.addEventListener("click", function (ev) {
        if (ev.target.closest(".req-actions")) return; // বাটনে ক্লিক হলে নেভিগেশন নয়
        if (n.post_id) navTo("post", n.post_id);
        else if (n.event_id) navTo("event", n.event_id);
        else if (n.type === "ludo_invite") {
          // detail: "ludo:<game-id>" — ক্লিকে গেমের রুম খোলে
          var lgid = (n.detail || "").split(":")[1];
          if (lgid) navTo("ludogame", lgid);
          else navTo("ludo");
        }
        else if (n.type === "call") navTo("messages");
        else if (n.type === "follow" && (n.detail || "").indexOf("page:") === 0)
          navTo("page", n.detail.slice(5));
        else if (n.type === "verification") navTo("settings");
        else if (n.type === "story_reaction") navTo("feed");
        else if (n.type === "group_request") {
          // detail: "request:<group-id>" / "approved:<group-id>"
          var gid = (n.detail || "").split(":")[1];
          if (gid) navTo("group", gid);
          else navTo("groups");
        }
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
      // ফলো অনুরোধ হলে ইনলাইন গ্রহণ/মুছুন বাটন (v27)
      if (n.type === "follow_request" && state.followReqIn[n.actor_id]) {
        var facts = el("div", "req-actions");
        var facc = el("button", "btn btn-primary", "Accept");
        facc.setAttribute("data-notif-followreq-accept", n.actor_id);
        var fdec = el("button", "btn btn-light", "Delete");
        fdec.setAttribute("data-notif-followreq-decline", n.actor_id);
        facts.appendChild(facc); facts.appendChild(fdec);
        row.querySelector(".notif-text").appendChild(facts);
      }
      list.appendChild(row);
    }
    // FB-ধাঁচে ভাগ: আগে "New" (অপঠিত), তারপর "Earlier"
    var freshN = shown.filter(function (n) { return !n.is_read; });
    var earlierN = shown.filter(function (n) { return n.is_read; });
    if (freshN.length) {
      list.appendChild(el("h4", "notif-section", "New"));
      freshN.forEach(appendNotif);
    }
    if (earlierN.length) {
      list.appendChild(el("h4", "notif-section", "Earlier"));
      earlierN.forEach(appendNotif);
    }
    var empty = $("notifEmpty");
    empty.classList.toggle("hidden", shown.length > 0);
    var lmBtn = $("notifLoadMoreBtn");
    if (lmBtn) lmBtn.classList.toggle("hidden", !notifHasMore || notifFilter !== "all");
    if (!shown.length) {
      var h = empty.querySelector("h3"), p = empty.querySelector("p");
      if (notifFilter === "unread") {
        if (h) h.textContent = "No unread notifications";
        if (p) p.textContent = "You're all caught up — new likes, comments and follows will appear here.";
      } else {
        if (h) h.textContent = "No notifications";
        if (p) p.textContent = "Likes, comments and follows on your posts will appear here.";
      }
    }
  }
  // ফিল্টার ট্যাব — ক্লিকে সক্রিয় ট্যাব বদলে তালিকা আবার আঁকি
  document.querySelectorAll("#notifTabs [data-ntab]").forEach(function (b) {
    b.addEventListener("click", function () {
      notifFilter = b.getAttribute("data-ntab");
      document.querySelectorAll("#notifTabs .tab-btn").forEach(function (x) {
        x.classList.toggle("active", x === b);
      });
      renderNotifications();
    });
  });
  $("markAllReadBtn").addEventListener("click", async function () {
    var btn = this;
    btn.disabled = true;
    try {
      var r = await sb.from("notifications").update({ is_read: true })
        .eq("user_id", state.me.id).eq("is_read", false);
      if (r.error) throw r.error;
      notifCache.forEach(function (n) { n.is_read = true; });
      renderNotifications();
      refreshBadges();
      toast("All notifications marked as read");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false;
    }
  });

  var _nlm = $("notifLoadMoreBtn");
  if (_nlm) _nlm.addEventListener("click", loadMoreNotifications);

  async function refreshBadges() {
    if (!state.me) return;
    var meId = state.me.id;
    try {
      // বন্ধ করা ধরনের অপঠিত নোটিফিকেশন ব্যাজে গুনি না (v24 পছন্দ)
      var nq = sb.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", meId).eq("is_read", false);
      var off = NOTIF_TYPES.filter(function (ty) { return !notifTypeOn(ty); });
      if (off.length) nq = nq.not("type", "in", "(" + off.join(",") + ")");
      var blockedActors = Array.from(state.blockedByMe || []).concat(Array.from(state.blockedMe || []));
      if (blockedActors.length) nq = nq.not("actor_id", "in", "(" + blockedActors.join(",") + ")");
      var n = await nq;
      // রিসিট বন্ধ + স্থানীয় পড়া আছে: সারি এনে এই ডিভাইসে পড়াগুলো বাদ দিয়ে
      // গুনি (head-count কুয়েরিতে প্রতি-পিয়ার সময় ফিল্টার করা যায় না)।
      // ১০০০ সারির ক্যাপ: এর বেশি অপঠিত থাকলে গণনা সেখানেই থামে (লগে নোট)।
      var m;
      var blockedIds = Array.from(state.blockedByMe || []).concat(Array.from(state.blockedMe || []));
      if (state.me.hide_read_receipts && Object.keys(localRead1to1).length) {
        var mr = await sb.from("messages").select("id,sender_id,created_at")
          .eq("receiver_id", state.me.id).eq("is_read", false).limit(1000);
        var cnt = 0;
        (mr.data || []).forEach(function (x) {
          if (blockedIds.indexOf(x.sender_id) !== -1) return;
          var lr = localRead1to1[x.sender_id];
          if (!lr || new Date(x.created_at) > new Date(lr)) cnt++;
        });
        m = { count: cnt };
      } else {
        var mq = sb.from("messages").select("id", { count: "exact", head: true })
          .eq("receiver_id", state.me.id).eq("is_read", false);
        if (blockedIds.length) mq = mq.not("sender_id", "in", "(" + blockedIds.join(",") + ")");
        m = await mq;
      }
      if (!state.me || state.me.id !== meId) return; // অ্যাকাউন্ট বদল (B9)
      paintBadge($("notifBadge"), n.count || 0);
      paintBadge($("notifBadgeB"), n.count || 0);
      lastMsgUnread1to1 = m.count || 0;
      paintBadge($("msgBadge"), lastMsgUnread1to1 + groupUnreadTotal);
      paintBadge($("msgBadgeB"), lastMsgUnread1to1 + groupUnreadTotal);
      // মেসেজ ব্যাজ: ডেস্কটপ সেন্টার ন্যাভ + মোবাইল ট্যাব বারের Message ট্যাবে
    } catch (e) { /* ব্যাজ ঐচ্ছিক */ }
    // গ্রুপের অপঠিত (last_read_at-এর পরের, নিজের পাঠানো নয় এমন মেসেজ) আলাদা
    // গুনি — ব্যাজে ১-১-এর সাথে যোগ হয়; ব্যর্থ হলে ১-১ ব্যাজই থাকে
    refreshGroupUnread().then(function () {
      paintBadge($("msgBadge"), lastMsgUnread1to1 + groupUnreadTotal);
      paintBadge($("msgBadgeB"), lastMsgUnread1to1 + groupUnreadTotal);
    });
  }
  var lastMsgUnread1to1 = 0;
  // আমার গ্রুপগুলোর last_read_at — loadConversations ভরে, refreshBadges পড়ে
  var myGroupChatIds = new Set();
  var myGroupReads = {};
  var groupUnreadTotal = 0;
  // রিড রিসিট বন্ধ থাকলে (v47) নিজের পড়া শুধু এই ডিভাইসে মনে রাখি
  // (localStorage, ব্যবহারকারী-ভিত্তিক কী) — সার্ভারে is_read / last_read_at
  // লেখা হয় না, তাই প্রেরক "Seen" দেখে না, কিন্তু আমার ব্যাজ ঠিকমতো
  // পরিষ্কার হয়। localStorage-এ থাকায় রিলোডের পরেও ব্যাজ আটকায় না।
  var localRead1to1 = {}; // peerId -> iso (শেষ পড়া মেসেজের created_at)
  var localReadGroup = {}; // groupId -> iso (শেষ পড়া মেসেজের created_at)
  function localReadsKey() { return "ds_local_reads_" + (state.me ? state.me.id : "anon"); }
  function loadLocalReads() {
    localRead1to1 = {}; localReadGroup = {};
    try {
      var raw = JSON.parse(localStorage.getItem(localReadsKey()) || "{}");
      if (raw && raw.p) localRead1to1 = raw.p;
      if (raw && raw.g) localReadGroup = raw.g;
    } catch (e) { /* noop */ }
  }
  function saveLocalReads() {
    try { localStorage.setItem(localReadsKey(), JSON.stringify({ p: localRead1to1, g: localReadGroup })); } catch (e) { /* noop */ }
  }
  function markLocalRead1to1(peerId, iso) {
    if (!peerId || !iso) return;
    if (!localRead1to1[peerId] || iso > localRead1to1[peerId]) { localRead1to1[peerId] = iso; saveLocalReads(); }
  }
  function markLocalReadGroup(gid, iso) {
    if (!gid || !iso) return;
    if (!localReadGroup[gid] || iso > localReadGroup[gid]) { localReadGroup[gid] = iso; saveLocalReads(); }
  }
  // গ্রুপের কার্যকর পড়ার সময়: সার্ভারের last_read_at আর এই ডিভাইসের
  // স্থানীয় চিহ্ন — যেটা নতুন সেটাই ধরি (রিসিট বন্ধ থাকলে সার্ভারেরটা
  // পুরনো থাকে, স্থানীয়টাই ব্যাজ পরিষ্কার রাখে)।
  function effectiveGroupRead(gid) {
    var db = myGroupReads[gid], lc = localReadGroup[gid];
    if (db && lc) return db > lc ? db : lc;
    return db || lc || null;
  }
  async function refreshGroupUnread() {
    if (!state.me) return;
    try {
      // সদস্যপদ প্রতিবার হালনাগাদ — নতুন গ্রুপে যোগ/ছাড়া সাথে সাথে ধরা পড়ে
      var mem = await sb.from("conversation_members").select("conversation_id, last_read_at").eq("user_id", state.me.id);
      if (mem.error) throw mem.error;
      var ids = [];
      (mem.data || []).forEach(function (x) {
        ids.push(x.conversation_id);
        if (!myGroupReads[x.conversation_id] || (x.last_read_at && x.last_read_at > myGroupReads[x.conversation_id])) {
          myGroupReads[x.conversation_id] = x.last_read_at;
        }
      });
      myGroupChatIds = new Set(ids);
      if (!ids.length) { groupUnreadTotal = 0; return; }
      // প্রতি গ্রুপে আলাদা গণনা — এক গ্রুপের পড়ার সময় অন্য গ্রুপের
      // অপঠিত লুকিয়ে ফেলতে পারে না; ব্লক করা প্রেরক গুনি না
      var blockedIds = Array.from(state.blockedByMe || []).concat(Array.from(state.blockedMe || []));
      var counts = await Promise.all(ids.map(async function (gid) {
        var lr = effectiveGroupRead(gid);
        var q = sb.from("messages").select("sender_id, created_at")
          .eq("conversation_id", gid).neq("sender_id", state.me.id).limit(1000);
        if (lr) q = q.gt("created_at", lr);
        var gm = await q;
        if (gm.error) return 0;
        var n = 0;
        (gm.data || []).forEach(function (x) {
          if (blockedIds.indexOf(x.sender_id) !== -1) return;
          if (!lr || new Date(x.created_at) > new Date(lr)) n++;
        });
        return n;
      }));
      groupUnreadTotal = counts.reduce(function (a, b) { return a + b; }, 0);
    } catch (e) { /* গ্রুপ ব্যাজ ঐচ্ছিক */ }
  }
  function paintBadge(elm, count) {
    if (!elm) return;
    if (count > 0) { elm.textContent = count > 99 ? "99+" : bn(count); elm.classList.remove("hidden"); } // B9
    else elm.classList.add("hidden");
  }

  // ---------------- মেসেজ / চ্যাট ----------------
  var convLoadSeq = 0;
  async function loadConversations() {
    var seq = ++convLoadSeq;
    var list = $("convList");
    if (!convCache.length) list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      // সাম্প্রতিক মেসেজ পেজ ধরে আনি (এক ব্যস্ত চ্যাট যেন অন্য চ্যাটকে
      // তালিকা থেকে ঠেলে বের করে না দেয়) — সর্বোচ্চ ৫০০০ সারি
      var allRows = [];
      for (var off = 0; off < 5000; off += 1000) {
        var r = await sb.from("messages")
          .select("*")
          .or("sender_id.eq." + state.me.id + ",receiver_id.eq." + state.me.id)
          .is("conversation_id", null) // গ্রুপ মেসেজ এখানে নয়
          .order("created_at", { ascending: false }).range(off, off + 999);
        if (r.error) throw r.error;
        allRows = allRows.concat(r.data || []);
        if (!r.data || r.data.length < 1000) break;
      }
      if (seq !== convLoadSeq) return; // নতুন লোড শুরু হয়ে গেছে
      allRows.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
      var byPeer = {};
      allRows.forEach(function (m) {
        if (m.conversation_id) return; // সুরক্ষা: গ্রুপ মেসেজ ১-১ তালিকায় নয়
        var peerId = m.sender_id === state.me.id ? m.receiver_id : m.sender_id;
        if (!byPeer[peerId]) byPeer[peerId] = { peerId: peerId, last: m, unread: 0 };
        // রিসিট বন্ধ থাকলে এই ডিভাইসে পড়া মেসেজ অপঠিত গুনি না (v47)
        var lr1 = m.receiver_id === state.me.id ? localRead1to1[m.sender_id] : null;
        if (m.receiver_id === state.me.id && !m.is_read && (!lr1 || new Date(m.created_at) > new Date(lr1))) byPeer[peerId].unread++;
      });
      var peerIds = Object.keys(byPeer);
      var profiles = {};
      if (peerIds.length) {
        var pr = await sb.from("profiles").select(PROFILE_COLS).in("id", peerIds);
        if (pr.error) throw pr.error;
        (pr.data || []).forEach(function (p) { profiles[p.id] = p; });
      }
      // স্ন্যাপশট ক্যাশে রাখি — ফিল্টার ট্যাব বদলালে নতুন ফেচ ছাড়াই আঁকা যায়
      var entries = peerIds
        .filter(function (pid) { return !isBlockedEither(pid); }) // ব্লক করা/ব্লককারী চ্যাট লুকানো
        .map(function (pid) {
          return { peerId: pid, last: byPeer[pid].last, unread: byPeer[pid].unread,
                   profile: profiles[pid] || { id: pid, name: "User", username: "" } };
        });
      // ---- গ্রুপ চ্যাট: আমার সদস্যপদ + প্রতিটি গ্রুপের শেষ মেসেজ ----
      var memR = await sb.from("conversation_members").select("conversation_id, role, last_read_at").eq("user_id", state.me.id);
      if (memR.error) throw memR.error;
      if (seq !== convLoadSeq) return;
      var mems = memR.data || [];
      myGroupChatIds = new Set();
      mems.forEach(function (x) {
        myGroupChatIds.add(x.conversation_id);
        // মেমরির নতুন পড়ার সময় DB-র পুরনো মান দিয়ে পেছনে নিই না
        if (!myGroupReads[x.conversation_id] || (x.last_read_at && x.last_read_at > myGroupReads[x.conversation_id])) {
          myGroupReads[x.conversation_id] = x.last_read_at;
        }
      });
      if (mems.length) {
        var gids = mems.map(function (x) { return x.conversation_id; });
        var cr = await sb.from("conversations").select("*").in("id", gids);
        if (cr.error) throw cr.error;
        var convs = {};
        (cr.data || []).forEach(function (c) { convs[c.id] = c; });
        var gmRows = [];
        for (var goff = 0; goff < 5000; goff += 1000) {
          var gm = await sb.from("messages").select("*").in("conversation_id", gids)
            .order("created_at", { ascending: false }).range(goff, goff + 999);
          if (gm.error) throw gm.error;
          gmRows = gmRows.concat(gm.data || []);
          if (!gm.data || gm.data.length < 1000) break;
        }
        if (seq !== convLoadSeq) return;
        gmRows.sort(function (a, b) { return new Date(b.created_at) - new Date(a.created_at); });
        var byGroup = {};
        gmRows.forEach(function (m) {
          if (isBlockedEither(m.sender_id) && m.sender_id !== state.me.id) {
            // ব্লক করা প্রেরকের মেসেজ অপঠিত গুনি না, তবে শেষ মেসেজ হিসেবেও দেখাই না
            if (!byGroup[m.conversation_id]) byGroup[m.conversation_id] = { last: null, unread: 0 };
            return;
          }
          var g = byGroup[m.conversation_id] || (byGroup[m.conversation_id] = { last: m, unread: 0 });
          if (!g.last) g.last = m;
          var lr = effectiveGroupRead(m.conversation_id);
          if (m.sender_id !== state.me.id && (!lr || new Date(m.created_at) > new Date(lr))) g.unread++;
        });
        var senderIds = [];
        Object.keys(byGroup).forEach(function (gid) {
          if (!byGroup[gid].last) return;
          var s = byGroup[gid].last.sender_id;
          if (s && senderIds.indexOf(s) === -1) senderIds.push(s);
        });
        groupLastSenders = senderIds.length ? await fetchProfilesByIds(senderIds) : {};
        mems.forEach(function (x) {
          var c = convs[x.conversation_id];
          if (!c) return;
          var g = byGroup[x.conversation_id];
          entries.push({
            groupId: x.conversation_id, group: c, myRole: x.role,
            myLastRead: effectiveGroupRead(x.conversation_id),
            last: g ? g.last : null, unread: g ? g.unread : 0,
            sortAt: g && g.last ? g.last.created_at : c.created_at,
          });
        });
      }
      entries.sort(function (a, b) {
        var ta = a.sortAt || (a.last && a.last.created_at) || "";
        var tb = b.sortAt || (b.last && b.last.created_at) || "";
        return new Date(tb) - new Date(ta);
      });
      if (seq !== convLoadSeq) return;
      convCache = entries;
      renderConversations();
    } catch (e) {
      if (seq !== convLoadSeq) return;
      if (!convCache.length) { list.innerHTML = ""; renderConversations(); }
      toast("Couldn't load chats: " + errMsg(e), "error");
    }
  }
  // গ্রুপের শেষ মেসেজের প্রেরকের প্রোফাইল (তালিকায় "নাম: বার্তা" দেখাতে)
  var groupLastSenders = {};
  function convTimeLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    var lbl = dayLabel(iso);
    if (lbl === "Today") return clockTime(iso);
    if (lbl === "Yesterday") return "Yesterday";
    return d.getDate() + "/" + (d.getMonth() + 1) + "/" + String(d.getFullYear()).slice(2);
  }
  // ফিল্টার অনুযায়ী কথোপকথন তালিকা আঁকি
  function renderConversations() {
    var list = $("convList");
    list.innerHTML = "";
    var shown = convFilter === "unread"
      ? convCache.filter(function (c) { return c.unread > 0; })
      : convCache;
    shown.forEach(function (c) {
      if (c.groupId) {
        var g = c.group;
        var initial = (g.name || "G").trim().charAt(0).toUpperCase();
        var row = el("button", "conv-row" + (state.chatGroup && state.chatGroup.id === c.groupId ? " active" : ""));
        var lastTxt = c.last
          ? esc(groupLastSenderName(c.last, c.groupId)) + ": " + lastPreviewHtml(c.last)
          : esc(t("group_no_messages"));
        row.innerHTML = '<span class="avatar-wrap"><span class="avatar-fallback group-avatar">' + esc(initial) + "</span></span>" +
          '<span class="conv-info"><span class="conv-name">' + esc(g.name || t("group_chat")) + "</span>" +
          (c.last ? '<span class="conv-time">' + esc(convTimeLabel(c.last.created_at)) + "</span>" : "") + "<br>" +
          '<span class="conv-last' + (c.unread ? " unread" : "") + '">' + lastTxt + "</span></span>" +
          (c.unread ? '<span class="conv-badge">' + bn(c.unread) + "</span>" : "");
        row.addEventListener("click", function () { openGroupChatById(c.groupId); });
        list.appendChild(row);
        return;
      }
      var pid = c.peerId;
      var p = c.profile;
      var row1 = el("button", "conv-row" + (state.chatPeer && state.chatPeer.id === pid ? " active" : ""));
      row1.innerHTML = avatarWithDot(p) +
        '<span class="conv-info"><span class="conv-name">' + chatNameHtml(p, null) + "</span>" +
        (c.last ? '<span class="conv-time">' + esc(convTimeLabel(c.last.created_at)) + "</span>" : "") + "<br>" +
        '<span class="conv-last' + (c.unread ? " unread" : "") + '">' +
        (c.last.sender_id === state.me.id ? "You: " : "") + lastPreviewHtml(c.last) + "</span></span>" +
        (c.unread ? '<span class="conv-badge">' + bn(c.unread) + "</span>" : "");
      row1.addEventListener("click", function () { openChatWith(p); });
      list.appendChild(row1);
    });
    var empty = $("convEmpty");
    empty.classList.toggle("hidden", shown.length > 0);
    if (!shown.length) {
      var h = empty.querySelector("h3"), pp = empty.querySelector("p");
      if (convFilter === "unread") {
        if (h) h.textContent = "No unread chats";
        if (pp) pp.textContent = "You're all caught up — new messages will appear here.";
      } else {
        if (h) h.textContent = "No chats yet";
        if (pp) pp.textContent = "Go to someone's profile and tap \"Message\" to start a chat here.";
      }
    }
  }
  function groupLastSenderName(m, groupId) {
    if (m.sender_id === state.me.id) return "You";
    var p = groupLastSenders[m.sender_id];
    return p ? chatDisplayName(p, groupId) : "User";
  }
  // ফিল্টার ট্যাব — ক্লিকে সক্রিয় ট্যাব বদলে তালিকা আবার আঁকি
  document.querySelectorAll("#convTabs [data-ctab]").forEach(function (b) {
    b.addEventListener("click", function () {
      convFilter = b.getAttribute("data-ctab");
      document.querySelectorAll("#convTabs .tab-btn").forEach(function (x) {
        x.classList.toggle("active", x === b);
      });
      renderConversations();
    });
  });

  // কলের রেকর্ড (call_info: '<kind>:<outcome>') থেকে পাঠযোগ্য লেবেল
  function callInfoLabel(callInfo) {
    var s = String(callInfo || "");
    var idx = s.indexOf(":");
    var kind = idx === -1 ? "audio" : s.slice(0, idx);
    var outcome = idx === -1 ? "" : s.slice(idx + 1);
    var k = kind === "video" ? "Video call" : "Audio call";
    if (outcome.indexOf("ended") === 0) {
      var dur = outcome.slice(5).trim();
      return { text: k + (dur ? " · " + dur : ""), missed: false, kind: kind };
    }
    if (outcome === "missed") return { text: "Missed " + (kind === "video" ? "video call" : "audio call"), missed: true, kind: kind };
    if (outcome === "declined") return { text: k + " declined", missed: true, kind: kind };
    if (outcome === "busy") return { text: "Call busy", missed: true, kind: kind };
    return { text: k, missed: false, kind: kind };
  }

  // কথোপকথন তালিকায় শেষ মেসেজের প্রিভিউ
  function lastPreviewHtml(m) {
    if (m.call_info) {
      var ci = callInfoLabel(m.call_info);
      return icon(ci.kind === "video" ? "videoCam" : "phone", 13) + " " + esc(ci.text);
    }
    if (m.audio_url) return icon("mic", 13) + " Voice message";
    if (m.video_url) return icon("videoCam", 13) + " Video";
    if (isLocationMsg(m)) return icon("pin", 13) + " Location";
    if (isStickerMsg(m)) return icon("smile", 13) + " " + t("sticker_snippet");
    if (m.image_url && !(m.content || "").trim()) {
      return icon("photo", 13) + " Photo";
    }
    return esc(m.content || "");
  }

  // মোবাইলে কথোপকথন খোলা থাকলে চ্যাট শেলকে visualViewport-এর দৃশ্যমান এলাকায়
  // বসাই: কিবোর্ড উঠলে শেল সঙ্কুচিত হয় আর ইনপুট বার কিবোর্ডের ঠিক উপরে থাকে।
  // চ্যাট ছাড়লেই লিসেনার সরিয়ে ফেলি (closeChatView / navTo থেকে ডাকা হয়)।
  var chatVvApply = null;
  function chatTopbarH() {
    var v = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--topbar-h"), 10);
    return isNaN(v) ? 56 : v;
  }
  function startChatViewportFit() {
    stopChatViewportFit();
    if (!window.visualViewport) return;
    if (!window.matchMedia || !window.matchMedia("(max-width: 760px)").matches) return;
    var shell = document.querySelector("#page-messages .chat-shell");
    if (!shell) return;
    var vv = window.visualViewport;
    chatVvApply = function () {
      if (!document.body.classList.contains("chat-open")) return;
      if (!window.matchMedia("(max-width: 760px)").matches) {
        shell.style.top = ""; shell.style.height = "";
        return;
      }
      var th = chatTopbarH();
      shell.style.top = (vv.offsetTop + th) + "px";
      shell.style.height = Math.max(220, vv.height - th) + "px";
      if (document.activeElement === $("chatInput")) {
        var wrap = $("chatMessages");
        if (wrap) wrap.scrollTop = wrap.scrollHeight;
      }
    };
    vv.addEventListener("resize", chatVvApply);
    vv.addEventListener("scroll", chatVvApply);
    chatVvApply();
  }
  function stopChatViewportFit() {
    if (window.visualViewport && chatVvApply) {
      window.visualViewport.removeEventListener("resize", chatVvApply);
      window.visualViewport.removeEventListener("scroll", chatVvApply);
    }
    chatVvApply = null;
    var shell = document.querySelector("#page-messages .chat-shell");
    if (shell) { shell.style.top = ""; shell.style.height = ""; }
  }

  // ---------------- চ্যাটের ডাকনাম + চ্যাটের রং (batch-3 item 12, v8.19) ----------------
  // ডাকনাম শুধু যে দেয় সেই দেখে (setter-ভিত্তিক — অন্যের ডাকনাম কখনো ফাঁস
  // হয় না); রং চ্যাট-ভিত্তিক — ১-১-এ জোড়ার দুজন, গ্রুপে সব সদস্য একই রং
  // দেখে। রং #chatWindowCol-এর --chat-accent ভেরিয়েবলে বসে; নিজের বাবল +
  // হেডারের নিচের রেখা + পাঠানো বোতাম তা ব্যবহার করে (styles.css)।
  var CHAT_COLORS = ["#1b4fb8", "#8b5cf6", "#e1306c", "#e03131", "#f76707", "#2f9e44", "#0ca678"];
  var chatNick1to1 = {};   // target_id -> nickname (১-১, আমার দেওয়া)
  var chatNickGroup = {};  // conversation_id -> { target_id -> nickname }
  var chatColor1to1 = {};  // peer_id -> color (১-১, জোড়ার ভাগ করা রং)
  function chatNicknameFor(targetId, groupId) {
    if (!targetId) return "";
    if (groupId) {
      var g = chatNickGroup[groupId];
      return (g && g[targetId]) || "";
    }
    return chatNick1to1[targetId] || "";
  }
  function chatDisplayName(p, groupId) {
    if (!p) return "User";
    return chatNicknameFor(p.id, groupId) || p.name || "User";
  }
  // ডাকনাম + (থাকলে) ভেরিফায়েড ব্যাজ — চ্যাটের ভেতরে নাম দেখাতে এটাই
  function chatNameHtml(p, groupId) {
    return esc(chatDisplayName(p, groupId)) + badgeHtml(p);
  }
  function chatColorForPeer(peerId) { return (peerId && chatColor1to1[peerId]) || null; }
  function currentChatColor() {
    if (state.chatGroup) return state.chatGroup.accent_color || null;
    if (state.chatPeer) return chatColorForPeer(state.chatPeer.id);
    return null;
  }
  function applyChatColor(color) {
    var col = $("chatWindowCol");
    if (!col) return;
    if (color) col.style.setProperty("--chat-accent", color);
    else col.style.removeProperty("--chat-accent");
  }
  // বুটে আমার সব ডাকনাম + ১-১ রং এক কুয়েরিতে আনি (best-effort — না এলে
  // আসল নাম + ডিফল্ট নীলেই চলবে)
  async function refreshChatCustomizations() {
    try {
      var nr = await sb.from("chat_nicknames").select("target_id, conversation_id, nickname").eq("setter_id", state.me.id).limit(1000);
      if (nr.error) throw nr.error;
      chatNick1to1 = {}; chatNickGroup = {};
      (nr.data || []).forEach(function (x) {
        if (!x.nickname) return;
        if (x.conversation_id) {
          (chatNickGroup[x.conversation_id] = chatNickGroup[x.conversation_id] || {})[x.target_id] = x.nickname;
        } else chatNick1to1[x.target_id] = x.nickname;
      });
    } catch (e) { /* ডাকনাম না এলে আসল নামেই চলবে */ }
    try {
      var cr = await sb.from("chat_colors").select("peer_a, peer_b, color")
        .or("peer_a.eq." + state.me.id + ",peer_b.eq." + state.me.id);
      if (cr.error) throw cr.error;
      chatColor1to1 = {};
      (cr.data || []).forEach(function (x) {
        if (!x.color) return;
        chatColor1to1[x.peer_a === state.me.id ? x.peer_b : x.peer_a] = x.color;
      });
    } catch (e) { /* রং না এলে ডিফল্ট নীলেই চলবে */ }
  }
  // ১-১ ডাকনাম সংরক্ষণ/মোছা (ফাঁকা নাম = মোছা) — RPC set_chat_nickname
  async function saveChatNickname() {
    var peer = state.chatPeer;
    if (!peer) return;
    var name = ($("chatNickInput").value || "").trim();
    var btn = $("chatNickSaveBtn"); btn.disabled = true;
    try {
      var r = await sb.rpc("set_chat_nickname", { p_target_id: peer.id, p_conversation_id: null, p_nickname: name || null });
      if (r.error) throw r.error;
      if (name) chatNick1to1[peer.id] = name; else delete chatNick1to1[peer.id];
      if (state.chatPeer && state.chatPeer.id === peer.id) {
        $("chatPeerName").innerHTML = chatNameHtml(peer, null);
        $("chatNickRemoveBtn").classList.toggle("hidden", !name);
      }
      renderConversations(); // তালিকায় ডাকনাম
      toast(t(name ? "nickname_saved" : "nickname_removed"), "success");
    } catch (e) {
      toast("Couldn't save nickname: " + errMsg(e), "error");
    } finally { btn.disabled = false; }
  }
  // গ্রুপে এক সদস্যের ডাকনাম — ইনপুট বদলালেই সংরক্ষণ হয় (change ইভেন্ট)
  async function saveGroupNickname(targetId, nickname) {
    var g = state.chatGroup;
    if (!g) return;
    var name = (nickname || "").trim();
    try {
      var r = await sb.rpc("set_chat_nickname", { p_target_id: targetId, p_conversation_id: g.id, p_nickname: name || null });
      if (r.error) throw r.error;
      var map = chatNickGroup[g.id] = chatNickGroup[g.id] || {};
      if (name) map[targetId] = name; else delete map[targetId];
      if (state.chatGroup && state.chatGroup.id === g.id) loadChatMessages(true);
      toast(t(name ? "nickname_saved" : "nickname_removed"), "success");
    } catch (e) {
      toast("Couldn't save nickname: " + errMsg(e), "error");
      renderChatGroupNickList(); // ব্যর্থ হলে ইনপুট আগের মানে ফেরে
    }
  }
  // গ্রুপ সেটিংসে সদস্যদের ডাকনাম-ইনপুটের তালিকা (নিজের সারি বাদে)
  async function renderChatGroupNickList() {
    var g = state.chatGroup;
    var list = $("chatGroupNickList");
    if (!g || !list) return;
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var mr = await sb.from("conversation_members").select("user_id").eq("conversation_id", g.id).order("joined_at", { ascending: true });
      if (mr.error) throw mr.error;
      var ids = (mr.data || []).map(function (x) { return x.user_id; }).filter(function (id) { return id !== state.me.id; });
      var map = await fetchProfilesByIds(ids);
      if (!state.chatGroup || state.chatGroup.id !== g.id) return;
      list.innerHTML = "";
      ids.forEach(function (id) {
        var p = map[id] || { id: id, name: "User", username: "" };
        var row = el("div", "chat-nick-row");
        var av = el("span"); av.innerHTML = avatarHTML(p);
        row.appendChild(av);
        var meta = el("span", "chat-nick-meta");
        meta.innerHTML = "<b>" + esc(p.name || "User") + "</b>";
        row.appendChild(meta);
        var inp = el("input");
        inp.type = "text"; inp.maxLength = 30; inp.autocomplete = "off";
        inp.value = chatNicknameFor(id, g.id);
        inp.placeholder = t("nickname_ph").replace("{name}", p.name || "User");
        inp.setAttribute("aria-label", t("nickname_ph").replace("{name}", p.name || "User"));
        inp.addEventListener("change", function () { saveGroupNickname(id, inp.value); });
        row.appendChild(inp);
        list.appendChild(row);
      });
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load members: " + errMsg(e), "error");
    }
  }
  // চ্যাটের রং সংরক্ষণ — ১-১-এ জোড়ার RPC, গ্রুপে সদস্যদের RPC (null = ডিফল্ট)
  async function saveChatColor(color) {
    var grp = state.chatGroup;
    var peer = state.chatPeer;
    if (!peer && !grp) return;
    try {
      var r;
      if (grp) {
        r = await sb.rpc("set_group_chat_color", { p_conversation_id: grp.id, p_color: color });
        if (r.error) throw r.error;
        grp.accent_color = color;
      } else {
        r = await sb.rpc("set_chat_color_1to1", { p_peer_id: peer.id, p_color: color });
        if (r.error) throw r.error;
        if (color) chatColor1to1[peer.id] = color; else delete chatColor1to1[peer.id];
      }
      // এর মধ্যে অন্য চ্যাট খুলে গেলে তার রং বদলাই না
      var still = grp ? (state.chatGroup && state.chatGroup.id === grp.id)
                      : (state.chatPeer && state.chatPeer.id === peer.id);
      if (still) { applyChatColor(color); paintChatColorRow(); }
      toast(t(color ? "color_saved" : "color_removed"), "success");
    } catch (e) {
      toast("Couldn't change colour: " + errMsg(e), "error");
    }
  }
  function paintChatColorRow() {
    var row = $("chatColorRow");
    if (!row) return;
    row.innerHTML = "";
    var cur = currentChatColor();
    var def = el("button", "chat-color-swatch chat-color-default" + (!cur ? " selected" : ""));
    def.type = "button";
    def.title = t("chat_color_default");
    def.setAttribute("aria-label", t("chat_color_default"));
    def.addEventListener("click", function () { saveChatColor(null); });
    row.appendChild(def);
    CHAT_COLORS.forEach(function (c) {
      var b = el("button", "chat-color-swatch" + (cur === c ? " selected" : ""));
      b.type = "button";
      b.style.background = c;
      b.title = c;
      b.setAttribute("aria-label", c);
      b.addEventListener("click", function () { saveChatColor(c); });
      row.appendChild(b);
    });
  }
  function openChatSettings() {
    var isGroup = !!state.chatGroup;
    if (!state.chatPeer && !isGroup) return;
    var title = isGroup ? (state.chatGroup.name || t("group_chat")) : chatDisplayName(state.chatPeer, null);
    $("chatSettingsTitle").textContent = title + " — " + t("chat_settings");
    $("chatNickSection").classList.toggle("hidden", isGroup);
    $("chatGroupNickSection").classList.toggle("hidden", !isGroup);
    if (!isGroup) {
      var inp = $("chatNickInput");
      inp.value = chatNicknameFor(state.chatPeer.id, null);
      inp.placeholder = t("nickname_ph").replace("{name}", state.chatPeer.name || "User");
      $("chatNickRemoveBtn").classList.toggle("hidden", !chatNicknameFor(state.chatPeer.id, null));
    } else {
      renderChatGroupNickList();
    }
    paintChatColorRow();
    $("chatSettingsModal").classList.remove("hidden");
  }
  function closeChatSettings() { $("chatSettingsModal").classList.add("hidden"); }
  $("chatSettingsCloseBtn").addEventListener("click", closeChatSettings);
  $("chatSettingsModal").addEventListener("click", function (ev) { if (ev.target === this) closeChatSettings(); });
  $("chatSettingsBtn").addEventListener("click", openChatSettings);
  $("chatNickSaveBtn").addEventListener("click", saveChatNickname);
  $("chatNickRemoveBtn").addEventListener("click", function () { $("chatNickInput").value = ""; saveChatNickname(); });

  function openChatWith(profile, skipRoute) {
    if (state.me && profile.id === state.me.id) {
      toast("You can't message yourself", "error");
      return;
    }
    if (isBlockedEither(profile.id)) {
      toast("You can't message this person", "error");
      return;
    }
    parkChatDraft();
    cancelVoiceRecording();
    state.chatPeer = profile;
    state.chatGroup = null;
    groupSenders = {};
    clearReplyTo();
    clearChatSearch();
    var csb = $("chatSearchBar");
    if (csb) csb.classList.add("hidden");
    navTo("messages", undefined, true);
    $("chatPlaceholder").classList.add("hidden");
    $("chatWindowCol").classList.remove("hidden");
    $("chatListCol").classList.add("mobile-hidden");
    $("chatGroupAvatar").classList.add("hidden");
    $("chatCallBtns").classList.remove("hidden");
    setAvatar("chatPeerAvatar", "chatPeerFallback", profile);
    $("chatPeerName").innerHTML = chatNameHtml(profile, null);
    paintChatPresence(profile);
    applyChatColor(chatColorForPeer(profile.id));
    $("chatPeerName").style.cursor = "pointer";
    $("chatPeerName").onclick = function () { navTo("profile", profile.id); };
    restoreChatDraft();
    refreshChatCustomizations().then(function () {
      if (state.chatPeer && state.chatPeer.id === profile.id) {
        $("chatPeerName").innerHTML = chatNameHtml(state.chatPeer, null);
        applyChatColor(chatColorForPeer(profile.id));
        renderConversations();
      }
    });
    loadChatMessages(true);
    startChatLive();
    startTypingChannel(profile.id);
    loadConversations();
    if (!skipRoute) pushRoute("messages/" + profile.id);
  }
  function closeChatView() {
    // চ্যাট ছেড়ে গেলে এই পিয়ারের সঙ্গে চলমান কল থাকলে শেষ করি
    if (call && state.chatPeer && call.peer && call.peer.id === state.chatPeer.id) {
      endCallFromControl();
    }
    parkChatDraft();
    cancelVoiceRecording();
    clearReplyTo();
    document.body.classList.remove("chat-open");
    stopChatViewportFit();
    $("chatWindowCol").classList.add("hidden");
    $("chatPlaceholder").classList.remove("hidden");
    $("chatListCol").classList.remove("mobile-hidden");
    stopChat();
    state.chatPeer = null;
    state.chatGroup = null;
    groupSenders = {};
    if (state.me && state.page === "messages") startChatLive(); // তালিকা লাইভ থাকে
    applyChatColor(null); // চ্যাট ছাড়লে রং মোছে — পরের চ্যাট নিজের রং নেয়
    $("chatCallBtns").classList.remove("hidden");
    $("chatGroupAvatar").classList.add("hidden");
    loadConversations();
  }

  // ---------------- গ্রুপ চ্যাট খোলা ----------------
  // এই গ্রুপের মেসেজ-প্রেরকদের প্রোফাইল (বাবলে নাম দেখাতে)
  var groupSenders = {};
  function paintGroupHeader() {
    var g = state.chatGroup;
    if (!g) return;
    $("chatPeerAvatar").classList.add("hidden");
    $("chatPeerFallback").classList.add("hidden");
    var ga = $("chatGroupAvatar");
    ga.textContent = (g.name || "G").trim().charAt(0).toUpperCase();
    ga.classList.remove("hidden");
    $("chatPeerName").textContent = g.name || t("group_chat");
    $("chatPeerName").style.cursor = "pointer";
    $("chatPeerName").onclick = function () { openGroupMembersModal(); };
    var pres = $("chatPeerPresence");
    pres.textContent = t("members_count").replace("{n}", bn((g.members || []).length));
    pres.classList.remove("hidden");
    pres.classList.remove("online");
    pres.classList.remove("typing");
    $("chatCallBtns").classList.remove("hidden"); // গ্রুপ কল আছে (v8.25) — বোতাম ১-১ ও গ্রুপ দুই জায়গাতেই চলে
    applyChatColor(g.accent_color || null);
  }
  async function openGroupChatById(gid) {
    try {
      var cr = await sb.from("conversations").select("*").eq("id", gid).maybeSingle();
      if (cr.error) throw cr.error;
      if (!cr.data) { toast(t("group_not_found"), "error"); navTo("messages"); return; }
      var mr = await sb.from("conversation_members").select("user_id, role, last_read_at").eq("conversation_id", gid);
      if (mr.error) throw mr.error;
      var members = mr.data || [];
      var mine = members.filter(function (x) { return x.user_id === state.me.id; })[0];
      if (!mine) { toast(t("group_not_found"), "error"); navTo("messages"); return; }
      var conv = cr.data;
      conv.members = members;
      conv.myRole = mine.role || "member";
      // সার্ভারের last_read_at + এই ডিভাইসের স্থানীয় চিহ্ন — নতুনটাই ধরি
      // (রিসিট বন্ধ থাকলে সার্ভারেরটা পুরনো থাকে; মেমরির নতুন মান হারাই না)
      if (!myGroupReads[gid] || (mine.last_read_at && mine.last_read_at > myGroupReads[gid])) myGroupReads[gid] = mine.last_read_at;
      conv.myLastRead = effectiveGroupRead(gid);
      openGroupChat(conv);
    } catch (e) {
      toast("Couldn't open group: " + errMsg(e), "error");
      navTo("messages");
    }
  }
  function openGroupChat(conv, skipRoute) {
    parkChatDraft();
    cancelVoiceRecording();
    stopTypingChannel(); // আগের ১-১ পিয়ারকে "typing" যাবে না
    state.chatGroup = conv;
    state.chatPeer = null;
    groupSenders = {};
    clearReplyTo();
    clearChatSearch();
    var csb = $("chatSearchBar");
    if (csb) csb.classList.add("hidden");
    navTo("messages", undefined, true);
    $("chatPlaceholder").classList.add("hidden");
    $("chatWindowCol").classList.remove("hidden");
    $("chatListCol").classList.add("mobile-hidden");
    paintGroupHeader();
    restoreChatDraft();
    refreshChatCustomizations().then(function () {
      if (state.chatGroup && state.chatGroup.id === conv.id) renderConversations();
    });
    loadChatMessages(true);
    startChatLive();
    loadConversations();
    if (!skipRoute) pushRoute("messages/group/" + conv.id);
  }

  // ---------------- নতুন গ্রুপ চ্যাট তৈরি ----------------
  var newGroupPicked = new Set();
  var newGroupFriendsCache = [];
  function openNewGroupModal() {
    newGroupPicked = new Set();
    $("newGroupName").value = "";
    $("newGroupSearch").value = "";
    $("newGroupModal").classList.remove("hidden");
    loadNewGroupFriends();
  }
  function closeNewGroupModal() { $("newGroupModal").classList.add("hidden"); }
  $("newGroupBtn").addEventListener("click", openNewGroupModal);
  $("newGroupCloseBtn").addEventListener("click", closeNewGroupModal);
  $("newGroupCancelBtn").addEventListener("click", closeNewGroupModal);
  $("newGroupModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeNewGroupModal();
  });
  $("newGroupSearch").addEventListener("input", function () {
    renderNewGroupList(this.value.trim());
  });
  async function loadNewGroupFriends() {
    var list = $("newGroupList");
    list.innerHTML = "";
    try {
      var ids = Array.from(state.friends).filter(function (id) {
        return id !== state.me.id && !isBlockedEither(id);
      });
      var map = await fetchProfilesByIds(ids);
      newGroupFriendsCache = ids.map(function (id) { return map[id]; }).filter(Boolean);
    } catch (e) { newGroupFriendsCache = []; }
    renderNewGroupList($("newGroupSearch").value.trim());
  }
  function renderNewGroupList(q) {
    var list = $("newGroupList");
    list.innerHTML = "";
    var needle = (q || "").toLowerCase();
    var rows = newGroupFriendsCache.filter(function (p) {
      if (!needle) return true;
      return (p.name || "").toLowerCase().indexOf(needle) !== -1 ||
        (p.username || "").toLowerCase().indexOf(needle) !== -1;
    });
    rows.forEach(function (p) {
      var row = el("label", "person-row group-pick-row");
      row.innerHTML = '<input type="checkbox" class="group-pick-check"' +
        (newGroupPicked.has(p.id) ? " checked" : "") + ">" +
        avatarHTML(p) +
        '<span class="person-info"><span class="p-name">' + nameHtml(p) + "</span></span>";
      var box = row.querySelector("input");
      box.addEventListener("change", function () {
        if (box.checked) newGroupPicked.add(p.id); else newGroupPicked.delete(p.id);
      });
      list.appendChild(row);
    });
    $("newGroupEmpty").classList.toggle("hidden", rows.length > 0);
  }
  $("newGroupCreateBtn").addEventListener("click", async function () {
    var name = $("newGroupName").value.trim();
    if (!name) { toast(t("group_name_required"), "error"); return; }
    if (name.length > 100) { toast("Group name is too long (max 100 characters)", "error"); return; }
    if (newGroupPicked.size === 0) { toast(t("pick_one_friend"), "error"); return; }
    var btn = this; btn.disabled = true;
    var conv = null;
    try {
      var cr = await sb.from("conversations").insert({ created_by: state.me.id, name: name }).select().single();
      if (cr.error) throw cr.error;
      conv = cr.data;
      var rows = [{ conversation_id: conv.id, user_id: state.me.id, role: "admin" }];
      newGroupPicked.forEach(function (id) { rows.push({ conversation_id: conv.id, user_id: id, role: "member" }); });
      var mr = await sb.from("conversation_members").insert(rows);
      if (mr.error) throw mr.error;
      closeNewGroupModal();
      toast(t("group_created"), "success");
      conv.members = rows.map(function (x) { return { user_id: x.user_id, role: x.role }; });
      conv.myRole = "admin";
      conv.myLastRead = new Date().toISOString();
      myGroupChatIds.add(conv.id);
      myGroupReads[conv.id] = conv.myLastRead;
      openGroupChat(conv);
    } catch (e) {
      // সদস্য যোগ ব্যর্থ হলে অনাথ গ্রুপ ফেলে রাখি না
      if (conv) { try { await sb.from("conversations").delete().eq("id", conv.id); } catch (e2) { /* noop */ } }
      toast("Couldn't create group: " + errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  // ---------------- গ্রুপ চ্যাটের সদস্য তালিকা ----------------
  async function openGroupMembersModal() {
    var g = state.chatGroup;
    if (!g) return;
    $("grpChatTitle").textContent = g.name || t("group_chat");
    $("groupMembersModal").classList.remove("hidden");
    await loadGroupChatMembers();
  }
  function closeGroupMembersModal() { $("groupMembersModal").classList.add("hidden"); }
  $("groupMembersCloseBtn").addEventListener("click", closeGroupMembersModal);
  $("groupMembersModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeGroupMembersModal();
  });
  async function loadGroupChatMembers() {
    var g = state.chatGroup;
    if (!g) return;
    var list = $("grpChatMemberList");
    list.innerHTML = '<div class="loading-row">Loading…</div>';
    try {
      var mr = await sb.from("conversation_members").select("user_id, role").eq("conversation_id", g.id).order("joined_at", { ascending: true });
      if (mr.error) throw mr.error;
      if (!state.chatGroup || state.chatGroup.id !== g.id) return;
      var members = mr.data || [];
      g.members = members;
      var mine = members.filter(function (x) { return x.user_id === state.me.id; })[0];
      g.myRole = mine ? mine.role : "member";
      var map = await fetchProfilesByIds(members.map(function (x) { return x.user_id; }));
      list.innerHTML = "";
      $("grpChatCount").textContent = t("members_count").replace("{n}", bn(members.length));
      paintGroupHeader(); // সদস্য সংখ্যা হেডারেও হালনাগাদ
      // নাম বদলানো — শুধু অ্যাডমিন দেখে; টাইপ করার সময় মান মুছে ফেলি না
      $("grpChatRenameWrap").classList.toggle("hidden", g.myRole !== "admin");
      var rInput = $("grpChatRenameInput");
      if (g.myRole === "admin" && document.activeElement !== rInput) rInput.value = g.name || "";
      members.forEach(function (mm) {
        var p = map[mm.user_id] || { id: mm.user_id, name: "User", username: "" };
        var wrap = el("div", "member-row-wrap");
        var row = el("button", "member-row");
        row.type = "button";
        var nick = chatNicknameFor(p.id, g.id);
        row.innerHTML = avatarHTML(p) + '<span class="member-row-meta"><b>' + chatNameHtml(p, g.id) + "</b><br>" +
          '<span class="member-row-sub">' + (mm.role === "admin" ? "Admin" : "Member") +
          (nick ? " · " + esc(p.name || "User") : "") +
          (mm.user_id === state.me.id ? " · You" : "") + "</span></span>";
        row.addEventListener("click", function () { closeGroupMembersModal(); navTo("profile", p.id); });
        wrap.appendChild(row);
        // অ্যাডমিন অন্য সদস্যকে সরাতে পারে — নিজেকে বা নির্মাতাকে নয়
        if (g.myRole === "admin" && p.id && p.id !== state.me.id && p.id !== g.created_by) {
          var rmBtn = el("button", "btn btn-light", t("remove_member"));
          rmBtn.addEventListener("click", function () { removeGroupChatMember(mm, p, wrap, rmBtn); });
          wrap.appendChild(rmBtn);
        }
        // অ্যাডমিন করা/সরানো — শুধু নির্মাতা; নিজেকে বা নির্মাতাকে নয়
        if (g.created_by === state.me.id && p.id && p.id !== state.me.id && p.id !== g.created_by) {
          var admBtn = el("button", "btn btn-light", mm.role === "admin" ? t("remove_admin") : t("make_admin"));
          admBtn.addEventListener("click", function () { toggleGroupChatAdmin(mm, p, admBtn); });
          wrap.appendChild(admBtn);
        }
        list.appendChild(wrap);
      });
      // নির্মাতা গ্রুপ ছাড়তে পারে না — অ্যাডমিন থাকে; বাকিরা ছাড়তে পারে
      var isCreator = g.created_by === state.me.id;
      $("grpChatLeaveBtn").classList.toggle("hidden", isCreator);
      $("grpChatDeleteBtn").classList.toggle("hidden", !isCreator);
      $("grpChatAddWrap").classList.toggle("hidden", g.myRole !== "admin");
      if (g.myRole === "admin") loadGroupChatAddFriends();
    } catch (e) {
      list.innerHTML = "";
      toast("Couldn't load members: " + errMsg(e), "error");
    }
  }
  async function removeGroupChatMember(mm, p, wrap, btn) {
    var g = state.chatGroup;
    if (!g) return;
    if (!window.confirm("Remove " + (p.name || "this member") + " from the group?")) return;
    btn.disabled = true;
    try {
      var res = await sb.from("conversation_members").delete()
        .eq("conversation_id", g.id).eq("user_id", p.id).select();
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("You don't have permission to remove this member");
      wrap.remove();
      g.members = (g.members || []).filter(function (x) { return x.user_id !== p.id; });
      $("grpChatCount").textContent = t("members_count").replace("{n}", bn(g.members.length));
      paintGroupHeader();
      if (g.myRole === "admin") loadGroupChatAddFriends(); // সরানো বন্ধু আবার যোগ-তালিকায় আসে
      toast(t("removed_from_group").replace("{name}", p.name || "User"), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't remove: " + errMsg(e), "error");
    }
  }
  // গ্রুপ চ্যাটের নাম বদলানো (শুধু অ্যাডমিন — RLS: conversations_update_admin)
  async function renameGroupChat() {
    var g = state.chatGroup;
    if (!g) return;
    var input = $("grpChatRenameInput");
    var name = (input.value || "").trim();
    if (!name) { toast(t("group_name_required"), "error"); return; }
    if (name.length > 100) { toast("Group name is too long (max 100 characters)", "error"); return; }
    if (name === g.name) return;
    var btn = $("grpChatRenameBtn"); btn.disabled = true;
    try {
      var res = await sb.from("conversations").update({ name: name }).eq("id", g.id).select();
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("You don't have permission to rename this group");
      g.name = name;
      $("grpChatTitle").textContent = name;
      paintGroupHeader();
      loadConversations(); // তালিকায় নতুন নাম
      toast(t("group_renamed"), "success");
    } catch (e) {
      toast("Couldn't rename: " + errMsg(e), "error");
    } finally { btn.disabled = false; }
  }
  $("grpChatRenameBtn").addEventListener("click", renameGroupChat);
  // অ্যাডমিন করা/সরানো (শুধু নির্মাতা — RLS: conversation_members_update_creator_admin)
  async function toggleGroupChatAdmin(mm, p, btn) {
    var g = state.chatGroup;
    if (!g) return;
    var newRole = mm.role === "admin" ? "member" : "admin";
    btn.disabled = true;
    try {
      var res = await sb.from("conversation_members").update({ role: newRole })
        .eq("conversation_id", g.id).eq("user_id", p.id).select();
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("You don't have permission to change admins");
      mm.role = newRole;
      toast(t(newRole === "admin" ? "made_admin" : "admin_removed").replace("{name}", p.name || "User"), "success");
      loadGroupChatMembers(); // ভূমিকা ও বোতাম হালনাগাদ
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't change admin: " + errMsg(e), "error");
    }
  }
  // গ্রুপ চ্যাটে সদস্য যোগ করা (শুধু অ্যাডমিন)
  var grpChatAddCache = [];
  $("grpChatAddSearch").addEventListener("input", function () {
    renderGroupChatAddList(this.value.trim());
  });
  async function loadGroupChatAddFriends() {
    $("grpChatAddSearch").value = "";
    try {
      var memberIds = new Set((state.chatGroup.members || []).map(function (m) { return m.user_id; }));
      var ids = Array.from(state.friends).filter(function (id) {
        return id !== state.me.id && !memberIds.has(id) && !isBlockedEither(id);
      });
      var map = await fetchProfilesByIds(ids);
      grpChatAddCache = ids.map(function (id) { return map[id]; }).filter(Boolean);
    } catch (e) { grpChatAddCache = []; }
    renderGroupChatAddList("");
  }
  function renderGroupChatAddList(q) {
    var list = $("grpChatAddList");
    list.innerHTML = "";
    var needle = (q || "").toLowerCase();
    var rows = grpChatAddCache.filter(function (p) {
      if (!needle) return true;
      return (p.name || "").toLowerCase().indexOf(needle) !== -1 ||
        (p.username || "").toLowerCase().indexOf(needle) !== -1;
    });
    rows.forEach(function (p) {
      var row = el("div", "person-row");
      var av = el("span"); av.innerHTML = avatarHTML(p);
      row.appendChild(av);
      var info = el("div", "person-info");
      info.innerHTML = '<div class="p-name">' + nameHtml(p) + '</div>';
      row.appendChild(info);
      var acts = el("div", "person-actions");
      var addBtn = el("button", "btn btn-light", t("add"));
      addBtn.type = "button";
      addBtn.addEventListener("click", function () { addGroupChatMember(p, addBtn); });
      acts.appendChild(addBtn);
      row.appendChild(acts);
      list.appendChild(row);
    });
    $("grpChatAddEmpty").classList.toggle("hidden", rows.length > 0);
  }
  async function addGroupChatMember(person, btn) {
    var g = state.chatGroup;
    if (!g || !person) return;
    btn.disabled = true;
    try {
      var ins = await sb.from("conversation_members").insert({
        conversation_id: g.id, user_id: person.id, role: "member",
      });
      if (ins.error) throw ins.error;
      g.members.push({ user_id: person.id, role: "member" });
      $("grpChatCount").textContent = t("members_count").replace("{n}", bn(g.members.length));
      paintGroupHeader();
      grpChatAddCache = grpChatAddCache.filter(function (p) { return p.id !== person.id; });
      renderGroupChatAddList($("grpChatAddSearch").value.trim());
      loadGroupChatMembers(); // তালিকায় নতুন সদস্য দেখাই
      toast(t("added_to_group").replace("{name}", person.name || "User"), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't add: " + errMsg(e), "error");
    }
  }
  $("grpChatLeaveBtn").addEventListener("click", async function () {
    var g = state.chatGroup;
    if (!g) return;
    if (!window.confirm("Leave this group?")) return;
    var btn = this; btn.disabled = true;
    try {
      var res = await sb.from("conversation_members").delete()
        .eq("conversation_id", g.id).eq("user_id", state.me.id).select();
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("Couldn't leave the group");
      myGroupChatIds.delete(g.id);
      delete myGroupReads[g.id];
      closeGroupMembersModal();
      closeChatView();
      toast(t("group_left"), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't leave: " + errMsg(e), "error");
    }
  });
  $("grpChatDeleteBtn").addEventListener("click", async function () {
    var g = state.chatGroup;
    if (!g) return;
    if (!window.confirm(t("delete_group_confirm"))) return;
    var btn = this; btn.disabled = true;
    try {
      var res = await sb.from("conversations").delete().eq("id", g.id).select();
      if (res.error) throw res.error;
      if (!res.data || !res.data.length) throw new Error("You don't have permission to delete this group");
      myGroupChatIds.delete(g.id);
      delete myGroupReads[g.id];
      closeGroupMembersModal();
      closeChatView();
      toast(t("group_deleted"), "success");
    } catch (e) {
      btn.disabled = false;
      toast("Couldn't delete: " + errMsg(e), "error");
    }
  });
  $("chatBackBtn").addEventListener("click", function () {
    closeChatView();
    pushRoute("messages");
  });

  // ---------------- চ্যাট রিপ্লাই (quoted reply) ----------------
  // কোন মেসেজের জবাব দিচ্ছি (null = সাধারণ মেসেজ)
  var replyToMsg = null;
  // উদ্ধৃতিতে দেখানোর ছোট সারাংশ — লেখা না থাকলে মিডিয়ার ধরন
  // লোকেশন মেসেজ (একবারের geolocation শেয়ার, batch-3 item 13): স্থানাঙ্ক
  // messages.location_lat/location_lng-এ থাকে; কোনো লাইভ ট্র্যাকিং নয়।
  function isLocationMsg(m) {
    return !!(m && m.location_lat != null && m.location_lng != null);
  }
  function locationMapsUrl(m) {
    return "https://www.google.com/maps?q=" +
      encodeURIComponent(m.location_lat + "," + m.location_lng);
  }
  function fmtCoord(v) { return Number(v).toFixed(5); }
  // ম্যাপ কার্ড: পিন আইকন + স্থানাঙ্ক + "Open in Maps" লিংক (নতুন ট্যাবে)।
  // কোনো বাইরের ম্যাপ টাইল/ছবি লোড হয় না — কার্ডটা পুরো অফলাইন-নিরাপদ।
  function locationCardHtml(m) {
    return '<div class="msg-location">' +
      '<span class="msg-location-ic">' + icon("pin", 22) + '</span>' +
      '<span class="msg-location-body"><span class="msg-location-title">' + esc(t("shared_location")) + '</span>' +
      '<span class="msg-location-coords">' + esc(fmtCoord(m.location_lat) + ", " + fmtCoord(m.location_lng)) + '</span></span>' +
      '<a class="msg-location-link" href="' + esc(locationMapsUrl(m)) + '" target="_blank" rel="noopener">' + esc(t("open_in_maps")) + '</a>' +
      '</div>';
  }
  function msgSnippet(m) {
    if ((m.content || "").trim()) {
      var s = m.content.trim().replace(/\s+/g, " ");
      return s.length > 80 ? s.slice(0, 80) + "…" : s;
    }
    if (m.image_url) return "Photo";
    if (m.video_url) return "Video";
    if (m.audio_url) return "Voice message";
    if (isLocationMsg(m)) return t("location_snippet");
    if (isStickerMsg(m)) return t("sticker_snippet");
    if (m.call_info) return "Call";
    return "Message";
  }
  function setReplyTo(m) {
    replyToMsg = m;
    var peer = state.chatPeer;
    var name = m.sender_id === state.me.id ? "You" : (peer ? chatDisplayName(peer, null)
      : chatDisplayName(groupSenders[m.sender_id], state.chatGroup ? state.chatGroup.id : null));
    $("chatReplyAuthor").textContent = "Replying to " + name;
    $("chatReplySnippet").textContent = msgSnippet(m);
    $("chatReplyBar").classList.remove("hidden");
    $("chatInput").focus();
  }
  function clearReplyTo() {
    replyToMsg = null;
    var bar = $("chatReplyBar");
    if (bar) bar.classList.add("hidden");
  }
  $("chatReplyCancel").addEventListener("click", clearReplyTo);

  // ---------------- চ্যাটে খোঁজা (search in conversation) ----------------
  // লোড করা মেসেজগুলোর মধ্যে খোঁজে — কোনো নতুন কুয়েরি নয়, শুধু DOM ফিল্টার,
  // তাই নতুন মেসেজ এলে loadChatMessages রি-রেন্ডারের পর ফিল্টার আবার লাগে
  var chatSearchQuery = "";
  function applyChatSearchFilter() {
    var wrap = $("chatMessages");
    if (!wrap) return;
    var q = (chatSearchQuery || "").trim().toLowerCase();
    var old = $("chatSearchEmpty");
    if (old) old.remove();
    var rows = wrap.querySelectorAll(".msg-row[data-msg-id], .msg-call-wrap[data-msg-id]");
    var shown = 0;
    rows.forEach(function (row) {
      // মেসেজের আসল লেখা + প্রেরকের নামে খুঁজি — সময়/"Seen" মিলবে না
      var m = chatRowsById[row.getAttribute("data-msg-id")];
      var hay = "";
      if (m) {
        hay = (m.content || "") + " " + msgSnippet(m);
        if (m.call_info) hay += " " + callInfoLabel(m.call_info).text;
        if (isStickerMsg(m)) {
          hay += " " + stickerGlyph(m);
          var stk = stickerFor(m.sticker_id);
          if (stk) hay += " " + stk.item.label;
        }
        if (m.sender_id === state.me.id) hay += " " + (state.me.name || "");
        else if (state.chatGroup) hay += " " + chatDisplayName(groupSenders[m.sender_id], state.chatGroup.id);
        else if (state.chatPeer) hay += " " + chatDisplayName(state.chatPeer, null);
      }
      var match = !q || hay.toLowerCase().indexOf(q) !== -1;
      row.classList.toggle("hidden", !match);
      if (match) shown++;
    });
    var typingRow = wrap.querySelector(".msg-typing-row");
    if (typingRow) typingRow.classList.toggle("hidden", !!q);
    var loadOlderBtn = wrap.querySelector(".chat-load-older");
    if (loadOlderBtn) loadOlderBtn.classList.toggle("hidden", !!q);
    wrap.querySelectorAll(".msg-day-sep").forEach(function (sep) {
      sep.classList.toggle("hidden", !!q);
    });
    var count = $("chatSearchCount");
    if (count) {
      if (q) {
        count.textContent = shown === 1 ? t("search_result_one") : t("search_results").replace("{n}", String(shown));
        count.classList.remove("hidden");
      } else {
        count.classList.add("hidden");
      }
    }
    if (q && shown === 0) {
      var empty = el("div", "chat-search-empty", t("search_no_results").replace("{q}", chatSearchQuery.trim()));
      empty.id = "chatSearchEmpty";
      wrap.appendChild(empty);
    }
  }
  function clearChatSearch() {
    chatSearchQuery = "";
    var inp = $("chatSearchInput");
    if (inp) inp.value = "";
    applyChatSearchFilter();
  }
  $("chatSearchBtn").addEventListener("click", function () {
    var bar = $("chatSearchBar");
    var opening = bar.classList.contains("hidden");
    bar.classList.toggle("hidden");
    if (opening) { $("chatSearchInput").focus(); }
    else { clearChatSearch(); }
  });
  $("chatSearchInput").addEventListener("input", function () {
    chatSearchQuery = $("chatSearchInput").value;
    applyChatSearchFilter();
  });
  $("chatSearchClose").addEventListener("click", function () {
    clearChatSearch();
    $("chatSearchBar").classList.add("hidden");
  });

  var lastChatIds = "";
  // ---------------- মেসেজ রিঅ্যাকশন ----------------
  // msgReactions[messageId] = { counts: {type: n}, total: n, myType: "love"|null }
  var msgReactions = {};
  function buildMsgReactions(rows) {
    var map = {};
    (rows || []).forEach(function (x) {
      var e = map[x.message_id] || (map[x.message_id] = { counts: {}, total: 0, myType: null });
      e.counts[x.type] = (e.counts[x.type] || 0) + 1;
      e.total++;
      if (state.me && x.user_id === state.me.id) e.myType = x.type;
    });
    return map;
  }
  function paintMsgReactions(m, holder) {
    holder = holder || document.querySelector('[data-msg-reacts="' + m.id + '"]');
    if (!holder) return;
    holder.innerHTML = "";
    var data = msgReactions[m.id];
    if (!data || !data.total) return;
    Object.keys(data.counts).forEach(function (type) {
      var n = data.counts[type];
      if (!n) return;
      var chip = el("button", "msg-react-chip" + (data.myType === type ? " mine" : ""));
      chip.type = "button";
      chip.title = reactionMeta(type).label;
      chip.setAttribute("aria-label", reactionMeta(type).label + " × " + n);
      chip.innerHTML = reactionEmojiHtml(type, 14) + "<span>" + bn(n) + "</span>";
      chip.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var fresh = msgReactions[m.id] || data;
        setMessageReaction(m, fresh.myType === type ? null : type);
      });
      holder.appendChild(chip);
    });
  }
  var msgReactBusy = {};
  async function setMessageReaction(m, newType) {
    if (msgReactBusy[m.id]) return; // একসাথে দুই ট্যাপে হিসাব নষ্ট হবে না
    var data = msgReactions[m.id] || (msgReactions[m.id] = { counts: {}, total: 0, myType: null });
    var prevType = data.myType;
    if (prevType === newType) return;
    // আশাবাদী হালনাগাদ — চিপগুলো সাথে সাথে বদলায়
    if (prevType) { data.counts[prevType]--; data.total--; }
    if (newType) { data.counts[newType] = (data.counts[newType] || 0) + 1; data.total++; }
    data.myType = newType;
    paintMsgReactions(m);
    msgReactBusy[m.id] = true;
    try {
      if (newType) {
        var up = await sb.from("message_reactions").upsert(
          { message_id: m.id, user_id: state.me.id, type: newType },
          { onConflict: "message_id,user_id" }
        );
        if (up.error) throw up.error;
      } else {
        var d = await sb.from("message_reactions").delete()
          .eq("message_id", m.id).eq("user_id", state.me.id);
        if (d.error) throw d.error;
      }
    } catch (e) {
      // ব্যর্থ হলে আগের অবস্থায় ফেরত
      if (newType) { data.counts[newType]--; data.total--; }
      if (prevType) { data.counts[prevType] = (data.counts[prevType] || 0) + 1; data.total++; }
      data.myType = prevType;
      paintMsgReactions(m);
      toast(errMsg(e), "error");
    } finally {
      delete msgReactBusy[m.id];
    }
  }
  // পিকার থেকে একই রিঅ্যাকশন আবার বাছলে তুলে নেওয়া হয় (toggle)
  function pickMessageReaction(m, type) {
    var data = msgReactions[m.id];
    setMessageReaction(m, data && data.myType === type ? null : type);
  }
  // বাবলে লং-প্রেস (মোবাইল) = রিঅ্যাকশন পিকার; ডেস্কটপে ••• মেনুর React
  function attachMsgLongPress(bubble, m) {
    var timer = null;
    function cancel() { if (timer) { clearTimeout(timer); timer = null; } }
    bubble.addEventListener("pointerdown", function (ev) {
      if (ev.pointerType === "mouse") return;
      cancel();
      timer = setTimeout(function () {
        timer = null;
        if (navigator.vibrate) { try { navigator.vibrate(10); } catch (e) { /* noop */ } }
        openPicker(bubble, function (type) { pickMessageReaction(m, type); });
      }, 500);
    });
    bubble.addEventListener("pointerup", cancel);
    bubble.addEventListener("pointercancel", cancel);
    bubble.addEventListener("pointerleave", cancel);
    bubble.addEventListener("pointermove", cancel);
  }

  var chatLoadSeq = 0;
  function chatStillCurrent(peer, groupId) {
    return groupId ? !!(state.chatGroup && state.chatGroup.id === groupId)
                   : !!(state.chatPeer && peer && state.chatPeer.id === peer.id);
  }
  // আগের ৩০০ মেসেজ আনি (থ্রেডের উপরের বোতাম)
  async function loadOlderChatMessages(btn) {
    var peer = state.chatPeer;
    var groupId = state.chatGroup ? state.chatGroup.id : null;
    var key = chatKeyOf(peer, state.chatGroup);
    var known = chatHistOlder.concat(Object.keys(chatRowsById).map(function (id) { return chatRowsById[id]; }));
    if (!known.length) return;
    known.sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); });
    var oldest = known[0].created_at;
    if (btn) btn.disabled = true;
    try {
      var q;
      if (groupId) {
        q = sb.from("messages").select("*").eq("conversation_id", groupId);
      } else {
        q = sb.from("messages").select("*")
          .or("and(sender_id.eq." + state.me.id + ",receiver_id.eq." + peer.id + ")" +
              ",and(sender_id.eq." + peer.id + ",receiver_id.eq." + state.me.id + ")");
      }
      var r = await q.lt("created_at", oldest)
        .order("created_at", { ascending: false }).limit(300);
      if (r.error) throw r.error;
      if (chatKeyOf(state.chatPeer, state.chatGroup) !== key) return;
      var rows = r.data || [];
      if (rows.length < 300) chatHistExhausted = true;
      var have = {};
      chatHistOlder.forEach(function (m) { have[m.id] = true; });
      rows.forEach(function (m) { if (!have[m.id]) chatHistOlder.push(m); });
      var wrap = $("chatMessages");
      var prevH = wrap.scrollHeight;
      lastChatIds = "";
      await loadChatMessages(false);
      wrap.scrollTop += wrap.scrollHeight - prevH; // পড়ার জায়গা ধরে রাখি
    } catch (e) {
      toast("Couldn't load earlier messages: " + errMsg(e), "error");
      if (btn) btn.disabled = false;
    }
  }
  async function loadChatMessages(scrollAlways) {
    if (!state.chatPeer && !state.chatGroup) return;
    var peer = state.chatPeer;
    var isGroup = !!state.chatGroup;
    var groupId = isGroup ? state.chatGroup.id : null;
    var key = chatKeyOf(peer, state.chatGroup);
    if (chatHistKey !== key) {
      chatHistKey = key; chatHistOlder = []; chatHistExhausted = false; lastChatIds = "";
    }
    var seq = ++chatLoadSeq;
    try {
      // সবচেয়ে নতুন ৩০০ মেসেজ (আগে পুরনো ৩০০ আসত — নতুন মেসেজ
      // দেখাই যেত না, "মেসেজ যাচ্ছে না" অভিযোগের মূল কারণ, B5)
      var r;
      if (isGroup) {
        r = await sb.from("messages").select("*")
          .eq("conversation_id", groupId)
          .order("created_at", { ascending: false }).limit(300);
      } else {
        r = await sb.from("messages").select("*")
          .or("and(sender_id.eq." + state.me.id + ",receiver_id.eq." + peer.id + ")" +
              ",and(sender_id.eq." + peer.id + ",receiver_id.eq." + state.me.id + ")")
          .order("created_at", { ascending: false }).limit(300);
      }
      if (r.error) throw r.error;
      if (seq !== chatLoadSeq || !chatStillCurrent(peer, groupId)) return;
      var latest = (r.data || []).slice();
      var hasOlder = latest.length >= 300;
      var byId = {};
      chatHistOlder.concat(latest).forEach(function (m) { byId[m.id] = m; });
      var msgs = Object.keys(byId).map(function (id) { return byId[id]; });
      msgs.sort(function (a, b) {
        var d = new Date(a.created_at) - new Date(b.created_at);
        return d !== 0 ? d : String(a.id).localeCompare(String(b.id));
      });
      // গ্রুপে প্রেরকদের নাম দেখাতে তাদের প্রোফাইল আনি
      var senders = groupSenders;
      if (isGroup) {
        var sids = [];
        msgs.forEach(function (m) { if (sids.indexOf(m.sender_id) === -1) sids.push(m.sender_id); });
        if (sids.length) senders = await fetchProfilesByIds(sids);
        if (seq !== chatLoadSeq || !chatStillCurrent(peer, groupId)) return;
      }
      // রিঅ্যাকশন ১০০ করে ভাগে আনি (বড় থ্রেডে ক্যাপে কাটা পড়বে না)
      var reactRows = [];
      for (var ci = 0; ci < msgs.length; ci += 100) {
        try {
          var chunk = msgs.slice(ci, ci + 100).map(function (m) { return m.id; });
          var rr = await sb.from("message_reactions").select("message_id,user_id,type")
            .in("message_id", chunk);
          if (!rr.error) reactRows = reactRows.concat(rr.data || []);
        } catch (e) { /* রিঅ্যাকশন না এলে মেসেজ তবু দেখাবে */ }
      }
      if (seq !== chatLoadSeq || !chatStillCurrent(peer, groupId)) return;
      var baseKey = key + "|" + msgs.map(function (m) {
        return m.id + ":" + (m.content || "").length + ":" + (m.call_info || "");
      }).join(",") + "|" +
        reactRows.map(function (x) { return x.message_id + ":" + x.user_id + ":" + x.type; }).sort().join(",");
      var readKey = msgs.map(function (m) { return m.is_read ? "1" : "0"; }).join("");
      var idsKey = baseKey + "|" + readKey;
      if (idsKey === lastChatIds && !scrollAlways) return; // বদল না হলে রি-রেন্ডার নয়
      groupSenders = senders;
      msgReactions = buildMsgReactions(reactRows);
      chatRowsById = byId;
      var onlyReadChanged = !scrollAlways && lastChatIds &&
        lastChatIds.slice(0, lastChatIds.lastIndexOf("|")) === baseKey;
      lastChatIds = idsKey;
      if (onlyReadChanged) {
        // শুধু Seen বদলেছে — পুরো থ্রেড আবার আঁকি না (চলমান ভয়েস/ভিডিও থামবে না)
        msgs.forEach(function (m) {
          if (m.sender_id !== state.me.id || !m.is_read) return;
          var row = document.querySelector('[data-msg-id="' + m.id + '"] .msg-time, [data-msg-id="' + m.id + '"] .msg-sticker-time');
          if (row && row.textContent.indexOf("Seen") === -1) row.textContent += " · Seen";
        });
      } else {
      // রিপ্লাইয়ের মা-মেসেজগুলো জোগাড় করি (বেশিরভাগই লোড করাগুলোর মধ্যেই থাকে)
      var msgById = {};
      msgs.forEach(function (m) { msgById[m.id] = m; });
      var missingParents = [];
      msgs.forEach(function (m) {
        if (m.parent_id && !msgById[m.parent_id] && missingParents.indexOf(m.parent_id) === -1) missingParents.push(m.parent_id);
      });
      if (missingParents.length) {
        try {
          var pr = await sb.from("messages").select("id, content, image_url, audio_url, video_url, location_lat, location_lng, sticker_id, sender_id, call_info").in("id", missingParents);
          (pr.data || []).forEach(function (pm) { msgById[pm.id] = pm; });
        } catch (e) { /* মা-মেসেজ না পেলে উদ্ধৃতি ছাড়াই দেখাবে */ }
      }
      if (seq !== chatLoadSeq || !chatStillCurrent(peer, groupId)) return;
      var wrap = $("chatMessages");
      var nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 140;
      wrap.innerHTML = "";
      if ((hasOlder || chatHistOlder.length) && !chatHistExhausted) {
        var olderBtn = el("button", "chat-load-older", "Load earlier messages");
        olderBtn.type = "button";
        olderBtn.addEventListener("click", function () { loadOlderChatMessages(olderBtn); });
        wrap.appendChild(olderBtn);
      }
      if (msgs.length === 0) {
        if (isGroup) {
          wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">' + icon("messenger", 48) + '</div><h3>' + esc(t("group_no_messages")) + "</h3><p>Send the first message to the group.</p></div>";
        } else {
          wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">' + icon("messenger", 48) + '</div><h3>New conversation</h3><p>Send the first message to ' +
            esc(chatDisplayName(peer, null)) + ".</p></div>";
        }
      }
      var lastDayKey = "";
      msgs.forEach(function (m) {
        // দিন বদলালে মাঝখানে তারিখের লেবেল (Today / Yesterday / 5 December 2026)
        var dk = dayKey(m.created_at);
        if (dk && dk !== lastDayKey) {
          lastDayKey = dk;
          var sep = el("div", "msg-day-sep");
          sep.appendChild(el("span", null, dayLabel(m.created_at)));
          wrap.appendChild(sep);
        }
        var mineMsg = m.sender_id === state.me.id;
        // কলের রেকর্ড — বাবল নয়, মাঝখানে সিস্টেম সারি
        if (m.call_info) {
          var ci = callInfoLabel(m.call_info);
          var callWrap = el("div", "msg-call-wrap");
          var pill = el("div", "msg-call-row" + (ci.missed ? " missed" : ""));
          pill.innerHTML = icon(ci.kind === "video" ? "videoCam" : "phone", 15) +
            "<span>" + esc(ci.text) + "</span>" +
            '<span class="msg-call-time">' + esc(clockTime(m.created_at)) + "</span>";
          callWrap.appendChild(pill);
          wrap.appendChild(callWrap);
          return;
        }
        var row = el("div", "msg-row" + (mineMsg ? " mine" : ""));
        row.setAttribute("data-msg-id", m.id);
        if (!mineMsg) {
          var av = el("span");
          av.innerHTML = avatarHTML(isGroup ? (groupSenders[m.sender_id] || { name: "User" }) : peer);
          row.appendChild(av);
        }
        var col = el("div", "msg-bubble-col");
        // গ্রুপে অন্যের বাবলের উপরে তার নাম দেখাই (ডাকনাম থাকলে সেটাই)
        if (isGroup && !mineMsg) {
          var sn = el("div", "msg-sender-name");
          sn.textContent = chatDisplayName(groupSenders[m.sender_id], groupId);
          col.appendChild(sn);
        }
        // স্টিকার (batch-3 item 26) — বাবল নয়: বড় গ্লিফ + নিচে ছোট সময়।
        // কোট/রিঅ্যাকশন/লং-প্রেস/মেনু সাধারণ মেসেজের মতোই চলে।
        var bubble = null;
        var stkEl = null;
        if (isGroup && !mineMsg && isBlockedEither(m.sender_id)) {
          bubble = el("div", "msg-bubble msg-blocked");
          bubble.innerHTML = "<div><i>Blocked user</i></div>" +
            '<div class="msg-time">' + esc(clockTime(m.created_at)) + "</div>";
        } else if (isStickerMsg(m)) {
          stkEl = el("div", "msg-sticker");
          stkEl.textContent = stickerGlyph(m);
          var stkFound = stickerFor(m.sticker_id);
          if (stkFound) stkEl.title = stkFound.item.label;
          col.appendChild(stkEl);
          var stkTime = el("div", "msg-sticker-time");
          stkTime.textContent = clockTime(m.created_at) + (mineMsg && m.is_read ? " · Seen" : "");
          col.appendChild(stkTime);
          bubble = stkEl;
        } else {
          bubble = el("div", "msg-bubble");
          var inner = "";
          if (m.image_url) {
            inner += '<img class="msg-image" src="' + esc(m.image_url) + '" alt="Photo" loading="lazy">';
          }
          if (m.audio_url) {
            inner += '<audio class="msg-audio" controls preload="metadata" src="' + esc(m.audio_url) + '"></audio>';
          }
          if (m.video_url) {
            inner += '<video class="msg-video" controls playsinline preload="metadata" src="' + esc(m.video_url) + '"></video>';
          }
          if (isLocationMsg(m)) inner += locationCardHtml(m);
          if ((m.content || "").trim()) inner += "<div>" + richTextHtml(m.content) + "</div>";
          inner += '<div class="msg-time">' + esc(clockTime(m.created_at)) +
            (mineMsg && m.is_read ? " · Seen" : "") + "</div>";
          bubble.innerHTML = inner;
        }
        // রিপ্লাই হলে বাবলের উপরে উদ্ধৃতি (quote) দেখাই
        if (m.parent_id && msgById[m.parent_id]) {
          var pm = msgById[m.parent_id];
          var q = el("div", "msg-quote");
          var qName = pm.sender_id === state.me.id ? "You" : (isGroup ? chatDisplayName(groupSenders[pm.sender_id], groupId) : chatDisplayName(peer, null));
          q.innerHTML = '<span class="msg-quote-author">' + esc(qName) + '</span><span class="msg-quote-text">' + esc(msgSnippet(pm)) + "</span>";
          if (stkEl) col.insertBefore(q, stkEl);
          else bubble.insertBefore(q, bubble.firstChild);
        }
        var msgImg = bubble.querySelector(".msg-image");
        if (msgImg) {
          msgImg.addEventListener("click", function () { openLightbox(m.image_url); });
          msgImg.addEventListener("load", function () {
            if (scrollAlways || nearBottom) wrap.scrollTop = wrap.scrollHeight;
          });
        }
        col.appendChild(bubble);
        var reacts = el("div", "msg-reactions");
        reacts.setAttribute("data-msg-reacts", m.id);
        col.appendChild(reacts);
        paintMsgReactions(m, reacts);
        attachMsgLongPress(bubble, m);
        row.appendChild(col);
        // ... মেনু — Reply সবার মেসেজে, Delete শুধু নিজেরটায়
        var menu = el("span", "msg-menu");
        var menuBtn = el("button", "msg-menu-btn");
        menuBtn.type = "button";
        menuBtn.title = "Message options";
        menuBtn.innerHTML = icon("dots", 16);
        var menuList = el("div", "post-menu-list hidden");
        var replyItem = el("button");
        replyItem.innerHTML = icon("reply", 16) + " Reply";
        replyItem.addEventListener("click", function () {
          menuList.classList.add("hidden");
          setReplyTo(m);
        });
        menuList.appendChild(replyItem);
        var reactItem = el("button");
        reactItem.innerHTML = reactionEmojiHtml("love", 16) + " React";
        reactItem.addEventListener("click", function () {
          menuList.classList.add("hidden");
          openPicker(bubble, function (type) { pickMessageReaction(m, type); });
        });
        menuList.appendChild(reactItem);
        if ((m.content || "").trim()) {
          var copyItem = el("button");
          copyItem.innerHTML = icon("copy", 16) + " Copy text";
          copyItem.addEventListener("click", function () {
            menuList.classList.add("hidden");
            copyPostText(m);
          });
          menuList.appendChild(copyItem);
        }
        if (mineMsg) {
          var delItem = el("button", "danger");
          delItem.innerHTML = icon("trash", 16) + " Delete for everyone";
          delItem.addEventListener("click", async function () {
            menuList.classList.add("hidden");
            if (!window.confirm("Delete this message for everyone?")) return;
            delItem.disabled = true;
            var d = await sb.from("messages").delete().eq("id", m.id).eq("sender_id", state.me.id).select();
            if (d.error || !d.data || !d.data.length) {
              toast(d.error ? errMsg(d.error) : "Couldn't delete message", "error");
              delItem.disabled = false; return;
            }
            deleteMediaByUrl(m.image_url);
            deleteMediaByUrl(m.audio_url);
            deleteMediaByUrl(m.video_url);
            chatHistOlder = chatHistOlder.filter(function (x) { return x.id !== m.id; });
            lastChatIds = "";
            loadChatMessages(true);
            loadConversations();
          });
          menuList.appendChild(delItem);
        }
        menuBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          togglePopover(menuList, menuBtn);
        });
        menu.appendChild(menuBtn); menu.appendChild(menuList);
        row.appendChild(menu);
        wrap.appendChild(row);
      });
      renderTypingRow();
      if (scrollAlways || nearBottom) wrap.scrollTop = wrap.scrollHeight;
      applyChatSearchFilter(); // খোঁজা চালু থাকলে রি-রেন্ডারের পরও ফিল্টার থাকবে
      }
      // পড়া হিসেবে চিহ্নিত শুধু যখন সত্যিই চ্যাটটা দেখছি — অন্য পেজে
      // থাকলে প্রেরক "Seen" দেখবে না, অপঠিত ব্যাজও থাকবে (B5)
      var viewing = state.page === "messages" && !document.hidden &&
        chatStillCurrent(peer, groupId);
      if (viewing && isGroup) {
        var lr = effectiveGroupRead(groupId);
        var gUnread = msgs.filter(function (m) {
          return m.sender_id !== state.me.id && !isBlockedEither(m.sender_id) &&
            (!lr || new Date(m.created_at) > new Date(lr));
        });
        if (gUnread.length) {
          var gLatest = null;
          gUnread.forEach(function (m) { if (!gLatest || m.created_at > gLatest) gLatest = m.created_at; });
          if (state.chatGroup && state.chatGroup.id === groupId) state.chatGroup.myLastRead = gLatest;
          if (!myGroupReads[groupId] || gLatest > myGroupReads[groupId]) myGroupReads[groupId] = gLatest;
          groupUnreadTotal = Math.max(0, groupUnreadTotal - gUnread.length);
          if (state.me.hide_read_receipts) {
            markLocalReadGroup(groupId, gLatest);
          } else {
            sb.from("conversation_members").update({ last_read_at: gLatest })
              .eq("conversation_id", groupId).eq("user_id", state.me.id)
              .then(function (res) { if (res && res.error) lastChatIds = ""; });
          }
          convCache.forEach(function (c) { if (c.groupId === groupId) c.unread = 0; });
          renderConversations();
          refreshBadges();
        }
      } else if (viewing) {
        var unread = msgs.filter(function (m) { return m.receiver_id === state.me.id && !m.is_read; });
        if (unread.length) {
          if (state.me.hide_read_receipts) {
            var latest = null;
            unread.forEach(function (m) { if (!latest || m.created_at > latest) latest = m.created_at; });
            markLocalRead1to1(peer.id, latest);
          } else {
            var ur = await sb.from("messages").update({ is_read: true })
              .eq("receiver_id", state.me.id).eq("sender_id", peer.id).eq("is_read", false);
            if (ur.error) lastChatIds = ""; // পরের পোলে আবার চেষ্টা হবে
          }
          convCache.forEach(function (c) { if (c.peerId === peer.id) c.unread = 0; });
          renderConversations();
          refreshBadges();
        }
      }
    } catch (e) {
      if (scrollAlways && chatStillCurrent(peer, groupId)) {
        toast("Couldn't load messages: " + errMsg(e), "error");
      }
    }
  }

  var convListRefreshTimer = null;
  function scheduleConvListRefresh() {
    if (state.page !== "messages") return;
    if (convListRefreshTimer) clearTimeout(convListRefreshTimer);
    convListRefreshTimer = setTimeout(function () {
      convListRefreshTimer = null;
      if (state.page === "messages") loadConversations();
    }, 600);
  }
  function startChatLive() {
    stopChatTimersOnly();
    // Realtime: নতুন/বদলানো/মোছা মেসেজ এলেই আপডেট। প্রতিবার অনন্য
    // টপিক — আগের চ্যানেল ছাড়ার আগেই একই নামে নতুন চ্যানেল নিলে
    // supabase-js পুরনোটাই ফেরত দিয়ে হ্যান্ডলার হারিয়ে ফেলতে পারে (B5)
    try {
      state.chatChannel = sb.channel("chat-" + state.me.id + "-" + Date.now())
        .on("postgres_changes",
          { event: "*", schema: "public", table: "messages" },
          function (payload) {
            var m = payload.new && payload.new.id ? payload.new : payload.old;
            if (!m) return;
            if (m.conversation_id) {
              if (!myGroupChatIds.has(m.conversation_id)) {
                // নতুন গ্রুপে যোগ হয়েছি হয়তো — সদস্যপদ হালনাগাদ করে দেখি
                refreshGroupUnread();
                return;
              }
              if (state.chatGroup && state.chatGroup.id === m.conversation_id) {
                loadChatMessages(false);
              }
              refreshBadges();
              scheduleConvListRefresh();
              return;
            }
            if (m.sender_id === state.me.id || m.receiver_id === state.me.id) {
              if (state.chatPeer &&
                  (m.sender_id === state.chatPeer.id || m.receiver_id === state.chatPeer.id)) {
                loadChatMessages(false);
              }
              refreshBadges();
              scheduleConvListRefresh();
            }
          })
        .on("postgres_changes",
          { event: "*", schema: "public", table: "message_reactions" },
          function () {
            if ((state.chatPeer || state.chatGroup) && state.page === "messages") {
              lastChatIds = ""; // জোর করে রি-রেন্ডার (মেসেজের id বদলায়নি)
              loadChatMessages(false);
            }
          })
        .subscribe(function (status) {
          // সংযোগ ফিরলে একবার মিলিয়ে নিই (মাঝখানের মেসেজ হারাবে না)
          if (status === "SUBSCRIBED" && state.page === "messages") {
            if (state.chatPeer || state.chatGroup) loadChatMessages(false);
            scheduleConvListRefresh();
            refreshBadges();
          }
        });
    } catch (e) { /* Realtime না চললেও পোলিং আছে */ }
    // পোলিং ফলব্যাক (প্রতি ৪ সেকেন্ড) — ১-১ ও গ্রুপ দুটোতেই
    var presenceTick = 0;
    state.chatTimer = setInterval(function () {
      if ((state.chatPeer || state.chatGroup) && state.page === "messages") {
        loadChatMessages(false);
        presenceTick++;
        if (state.chatPeer && presenceTick % 8 === 0) refreshChatPeerPresence();
      }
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
  function stopChat() { stopChatTimersOnly(); stopTypingChannel(); }
  // লগআউট/অ্যাকাউন্ট বদলে চ্যাটের সব অবস্থা মুছি — আগের ব্যবহারকারীর
  // থ্রেড, ড্রাফট, তালিকা, ব্যাজ যেন পরের অ্যাকাউন্টে না দেখা যায় (B5)
  function resetChatState() {
    try { cancelVoiceRecording(); } catch (e) { /* noop */ }
    stopChat();
    stopChatViewportFit();
    state.chatPeer = null;
    state.chatGroup = null;
    groupSenders = {};
    groupLastSenders = {};
    convCache = [];
    myGroupChatIds = new Set();
    myGroupReads = {};
    groupUnreadTotal = 0;
    chatNick1to1 = {}; chatNickGroup = {}; chatColor1to1 = {};
    chatDrafts = {};
    chatHistKey = null; chatHistOlder = []; chatHistExhausted = false;
    chatRowsById = {};
    msgReactions = {};
    clearReplyTo();
    clearChatSearch();
    var inp = $("chatInput"); if (inp) inp.value = "";
    var cm = $("chatMessages"); if (cm) cm.innerHTML = "";
    var cl = $("convList"); if (cl) cl.innerHTML = "";
    var cw = $("chatWindowCol"); if (cw) cw.classList.add("hidden");
    var cp = $("chatPlaceholder"); if (cp) cp.classList.remove("hidden");
    var lc = $("chatListCol"); if (lc) lc.classList.remove("mobile-hidden");
    document.body.classList.remove("chat-open");
    applyChatColor(null);
    paintBadge($("msgBadge"), 0);
    paintBadge($("msgBadgeB"), 0);
  }
  // প্রতি-চ্যাট ড্রাফট: চ্যাট বদলালে লেখা আগের চ্যাটেই থাকে, ভুল জায়গায় যায় না
  var chatDrafts = {};
  var chatHistKey = null;      // কোন চ্যাটের পুরনো ইতিহাস ধরে আছি
  var chatHistOlder = [];      // "আগের মেসেজ" দিয়ে আনা পুরনো সারি
  var chatHistExhausted = false;
  var chatRowsById = {};       // লোড করা মেসেজ (খোঁজার জন্য)
  function chatKeyOf(peer, group) {
    return group ? "g:" + group.id : (peer ? "p:" + peer.id : null);
  }
  function parkChatDraft() {
    var k = chatKeyOf(state.chatPeer, state.chatGroup);
    if (k) chatDrafts[k] = $("chatInput").value;
  }
  function restoreChatDraft() {
    var k = chatKeyOf(state.chatPeer, state.chatGroup);
    $("chatInput").value = (k && chatDrafts[k]) || "";
    syncMicSend();
  }

  // ---------------- টাইপিং ইন্ডিকেটর + চ্যাট উপস্থিতি ----------------
  var typingState = {
    channel: null, peerId: null, peerTyping: false,
    expireTimer: null, idleTimer: null, lastSent: 0, sentTrue: false,
  };
  function typingChannelName(a, b) {
    return "typing-" + (a < b ? a + "-" + b : b + "-" + a);
  }
  function startTypingChannel(peerId) {
    stopTypingChannel();
    if (!state.me || !peerId) return;
    typingState.peerId = peerId;
    try {
      var ch = sb.channel(typingChannelName(state.me.id, peerId),
        { config: { broadcast: { self: false } } });
      ch.on("broadcast", { event: "typing" }, function (msg) {
        var pl = (msg && msg.payload) || {};
        if (pl.from !== peerId) return;
        if (!state.chatPeer || state.chatPeer.id !== peerId) return;
        if (pl.typing) showPeerTyping(); else hidePeerTyping();
      });
      ch.subscribe();
      typingState.channel = ch;
    } catch (e) { /* টাইপিং না চললেও চ্যাট চলবে */ }
  }
  function stopTypingChannel() {
    if (typingState.idleTimer) { clearTimeout(typingState.idleTimer); typingState.idleTimer = null; }
    if (typingState.sentTrue) { typingState.sentTrue = false; sendTypingFlag(false); }
    typingState.lastSent = 0;
    hidePeerTyping();
    if (typingState.channel) {
      try { sb.removeChannel(typingState.channel); } catch (e) { /* noop */ }
      typingState.channel = null;
    }
    typingState.peerId = null;
  }
  function showPeerTyping() {
    typingState.peerTyping = true;
    if (typingState.expireTimer) clearTimeout(typingState.expireTimer);
    typingState.expireTimer = setTimeout(hidePeerTyping, 3500);
    renderTypingRow();
    paintChatPresence(state.chatPeer); // হেডারে "typing…" দেখাই
  }
  function hidePeerTyping() {
    typingState.peerTyping = false;
    if (typingState.expireTimer) { clearTimeout(typingState.expireTimer); typingState.expireTimer = null; }
    var wrap = $("chatMessages");
    var ex = wrap && wrap.querySelector(".msg-typing-row");
    if (ex) ex.remove();
    paintChatPresence(state.chatPeer); // হেডারে আগের উপস্থিতি লেখায় ফেরত
  }
  function renderTypingRow() {
    var wrap = $("chatMessages");
    if (!wrap || !state.chatPeer) return;
    var ex = wrap.querySelector(".msg-typing-row");
    if (!typingState.peerTyping || typingState.peerId !== state.chatPeer.id) {
      if (ex) ex.remove();
      return;
    }
    if (ex) return;
    var row = el("div", "msg-row msg-typing-row");
    var av = el("span");
    av.innerHTML = avatarHTML(state.chatPeer);
    row.appendChild(av);
    var bub = el("div", "msg-bubble typing-bubble");
    bub.innerHTML = '<span class="tdot"></span><span class="tdot"></span><span class="tdot"></span>';
    bub.setAttribute("aria-label", "Typing");
    row.appendChild(bub);
    var nearBottom = wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 140;
    wrap.appendChild(row);
    if (nearBottom) wrap.scrollTop = wrap.scrollHeight;
  }
  function sendTypingFlag(isTyping) {
    var ch = typingState.channel;
    if (!ch || !state.me) return;
    try {
      ch.send({ type: "broadcast", event: "typing", payload: { from: state.me.id, typing: isTyping } });
    } catch (e) { /* noop */ }
  }
  function onChatTypingInput() {
    if (!typingState.channel) return;
    var now = Date.now();
    if (now - typingState.lastSent >= 2000) {
      typingState.lastSent = now;
      typingState.sentTrue = true;
      sendTypingFlag(true);
    }
    if (typingState.idleTimer) clearTimeout(typingState.idleTimer);
    typingState.idleTimer = setTimeout(function () {
      if (typingState.sentTrue) { typingState.sentTrue = false; sendTypingFlag(false); }
    }, 2500);
  }
  function stopMyTyping() {
    if (typingState.idleTimer) { clearTimeout(typingState.idleTimer); typingState.idleTimer = null; }
    if (typingState.sentTrue) { typingState.sentTrue = false; sendTypingFlag(false); }
  }
  // চ্যাট হেডারের উপস্থিতি লেখা: "Active now" / "Active 2h ago" (বন্ধ থাকলে লুকানো)
  function presenceText(p) {
    if (!p || p.show_active === false || !p.last_seen) return "";
    if (isOnline(p)) return "Active now";
    var mins = Math.floor((Date.now() - new Date(p.last_seen).getTime()) / 60000);
    if (mins < 1) return "Active just now";
    if (mins < 60) return "Active " + mins + "m ago";
    var hrs = Math.floor(mins / 60);
    if (hrs < 24) return "Active " + hrs + "h ago";
    return "Active " + Math.floor(hrs / 24) + "d ago";
  }
  function paintChatPresence(p) {
    var elm = $("chatPeerPresence");
    if (!elm) return;
    if (p && typingState.peerTyping && typingState.peerId === p.id) {
      elm.textContent = t("typing");
      elm.classList.remove("hidden");
      elm.classList.remove("online");
      elm.classList.add("typing");
      return;
    }
    var txt = presenceText(p);
    elm.textContent = txt;
    elm.classList.toggle("hidden", !txt);
    elm.classList.toggle("online", txt === "Active now");
    elm.classList.remove("typing");
  }
  async function refreshChatPeerPresence() {
    var peer = state.chatPeer;
    if (!peer) return;
    try {
      var r = await sb.from("profiles").select(PROFILE_COLS).eq("id", peer.id).maybeSingle();
      if (r.data && state.chatPeer && state.chatPeer.id === peer.id) {
        state.chatPeer = r.data;
        setAvatar("chatPeerAvatar", "chatPeerFallback", r.data);
        $("chatPeerName").innerHTML = chatNameHtml(r.data, null);
        paintChatPresence(r.data);
      }
    } catch (e) { /* উপস্থিতি ঐচ্ছিক */ }
  }

  // এই চ্যাটের মেসেজ-সারি: গ্রুপে conversation_id, ১-১-এ receiver_id
  // (migration-v17-এর messages_one_target_check ঠিক একটাই ঠিকানা চায়)
  function chatTarget() {
    if (state.chatGroup) return { groupId: state.chatGroup.id };
    if (state.chatPeer) return { peerId: state.chatPeer.id };
    return null;
  }
  function sameChatTarget(t) {
    if (!t) return false;
    return t.groupId ? !!(state.chatGroup && state.chatGroup.id === t.groupId)
                     : !!(state.chatPeer && state.chatPeer.id === t.peerId);
  }
  function chatInsertRowFor(target, extra) {
    var row = { sender_id: state.me.id, content: "" };
    if (target && target.groupId) row.conversation_id = target.groupId;
    else row.receiver_id = target ? target.peerId : null;
    Object.keys(extra || {}).forEach(function (k) { row[k] = extra[k]; });
    return row;
  }
  function chatInsertRow(extra) { return chatInsertRowFor(chatTarget(), extra); }
  // পাঠানোর মুহূর্তে ধরা ঠিকানায়ই মেসেজ যাবে — আপলোড চলাকালে চ্যাট
  // বদলালেও ভুল মানুষের কাছে যাবে না (B5)
  async function insertChatMessage(target, extra) {
    var ins = await sb.from("messages").insert(chatInsertRowFor(target, extra));
    if (ins.error) throw ins.error;
    if (sameChatTarget(target)) {
      clearReplyTo();
      lastChatIds = "";
      loadChatMessages(true);
    }
    loadConversations();
  }
  var chatSendBusy = {};

  $("chatForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var target = chatTarget();
    if (!target) return;
    var input = $("chatInput");
    var text = input.value.trim();
    if (!text) return;
    if (text.length > 4000) { toast("Message is too long (max 4000 characters)", "error"); return; }
    var busyKey = target.groupId ? "g:" + target.groupId : "p:" + target.peerId;
    if (chatSendBusy[busyKey]) return; // ডবল Enter-এ ডবল মেসেজ নয়
    chatSendBusy[busyKey] = true;
    var parentId = replyToMsg ? replyToMsg.id : null;
    input.value = "";
    delete chatDrafts[busyKey];
    syncMicSend();
    stopMyTyping();
    $("chatSendBtn").disabled = true;
    try {
      await insertChatMessage(target, { content: text, parent_id: parentId });
    } catch (e) {
      // ব্যর্থ হলে লেখা ফেরত — তবে অন্য চ্যাটের/নতুন ড্রাফটের উপর নয়
      if (sameChatTarget(target) && !input.value) {
        input.value = text;
        syncMicSend();
      } else {
        chatDrafts[busyKey] = text;
      }
      toast("Couldn't send message: " + errMsg(e), "error");
    } finally {
      delete chatSendBusy[busyKey];
      $("chatSendBtn").disabled = false;
    }
  });

  // চ্যাটে ছবি পাঠানো (লেখাসহ বা লেখা ছাড়া)
  $("chatFile").addEventListener("change", async function () {
    $("chatAttachMenu").classList.add("hidden");
    var f = this.files && this.files[0];
    this.value = "";
    var target = chatTarget();
    if (!f || !target) return;
    var text = $("chatInput").value.trim();
    var parentId = replyToMsg ? replyToMsg.id : null;
    var url = null;
    try {
      url = await uploadImageTo(f, "chat");
      await insertChatMessage(target, { content: text, image_url: url, parent_id: parentId });
      if (sameChatTarget(target) && $("chatInput").value.trim() === text) {
        $("chatInput").value = "";
        syncMicSend();
      }
    } catch (e) {
      if (url) deleteMediaByUrl(url); // অনাথ ফাইল রাখি না
      toast("Couldn't send photo: " + errMsg(e), "error");
    }
  });

  // অ্যাটাচ মেনু (Photo / Video) খোলা-বন্ধ
  $("chatAttachBtn").addEventListener("click", function (ev) {
    ev.stopPropagation();
    $("chatAttachMenu").classList.toggle("hidden");
  });
  document.addEventListener("click", function (ev) {
    var menu = $("chatAttachMenu");
    if (menu && !menu.classList.contains("hidden") && !ev.target.closest(".chat-attach-wrap")) menu.classList.add("hidden");
    var sp = $("stickerPicker");
    if (sp && !sp.classList.contains("hidden") && !ev.target.closest(".chat-attach-wrap")) closeStickerPicker();
  });

  // লেখা থাকলে Send, না থাকলে মাইক বাটন
  function syncMicSend() {
    var has = $("chatInput").value.trim().length > 0;
    $("chatSendBtn").classList.toggle("hidden", !has);
    $("chatMicBtn").classList.toggle("hidden", has);
  }
  $("chatInput").addEventListener("input", syncMicSend);
  $("chatInput").addEventListener("input", onChatTypingInput);
  $("chatInput").addEventListener("blur", stopMyTyping);

  // চ্যাটে ভিডিও পাঠানো (সর্বোচ্চ ৫০ MB)
  $("chatVideoFile").addEventListener("change", async function () {
    $("chatAttachMenu").classList.add("hidden");
    var f = this.files && this.files[0];
    this.value = "";
    var target = chatTarget();
    if (!f || !target) return;
    if (!/^video\//.test(f.type || "")) { toast("Only video files are allowed", "error"); return; }
    if (f.size > 50 * 1024 * 1024) { toast("Video is larger than 50 MB", "error"); return; }
    var text = $("chatInput").value.trim();
    var parentId = replyToMsg ? replyToMsg.id : null;
    var url = null;
    try {
      url = await uploadMediaFile(f, "chat-videos", 50);
      await insertChatMessage(target, { content: text, video_url: url, parent_id: parentId });
      if (sameChatTarget(target) && $("chatInput").value.trim() === text) {
        $("chatInput").value = "";
        syncMicSend();
      }
    } catch (e) {
      if (url) deleteMediaByUrl(url);
      toast("Couldn't send video: " + errMsg(e), "error");
    }
  });

  // চ্যাটে একবারের লোকেশন শেয়ার (batch-3 item 13): অ্যাটাচ মেনুর Location
  // বোতামে একবার navigator.geolocation পড়ে (getCurrentPosition — কোনো
  // watchPosition / ধারাবাহিক ট্র্যাকিং নয়), স্থানাঙ্ক মেসেজ হিসেবে পাঠায়।
  // মেসেজটি ম্যাপ কার্ড আকারে রেন্ডার হয়; ট্যাপে Google Maps-এ খোলে।
  var chatLocBusy = false;
  function shareChatLocation() {
    var target = chatTarget();
    if (!target || chatLocBusy) return;
    var parentId = replyToMsg ? replyToMsg.id : null;
    if (!navigator.geolocation || !navigator.geolocation.getCurrentPosition) {
      toast(t("location_unsupported"), "error");
      return;
    }
    chatLocBusy = true;
    navigator.geolocation.getCurrentPosition(async function (pos) {
      chatLocBusy = false;
      var lat = pos && pos.coords ? pos.coords.latitude : null;
      var lng = pos && pos.coords ? pos.coords.longitude : null;
      if (typeof lat !== "number" || typeof lng !== "number" || isNaN(lat) || isNaN(lng) ||
          lat < -90 || lat > 90 || lng < -180 || lng > 180) {
        toast(t("location_failed"), "error");
        return;
      }
      try {
        await insertChatMessage(target, {
          content: "", location_lat: lat, location_lng: lng, parent_id: parentId,
        });
        toast(t("location_shared"));
      } catch (e) {
        toast("Couldn't send location: " + errMsg(e), "error");
      }
    }, function (err) {
      chatLocBusy = false;
      // PositionError code 1 = অনুমতি প্রত্যাখ্যান; 2/3 = পাওয়া যায়নি/সময় শেষ
      if (err && err.code === 1) toast(t("location_denied"), "error");
      else toast(t("location_failed"), "error");
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
  }
  $("chatLocBtn").addEventListener("click", function () {
    $("chatAttachMenu").classList.add("hidden");
    shareChatLocation();
  });

  // ---------------- চ্যাট স্টিকার (batch-3 item 26, v8.33) ----------------
  // স্টিকারগুলো অ্যাপের ভেতরেই ডেটা — বড় গ্লিফ, কোনো বাইরের স্টিকার API,
  // ছবি বা স্টোরেজ ফাইল নয়। মেসেজে শুধু sticker_id ("<pack>:<id>") যায়
  // (migration-v48); গ্লিফটা রেন্ডারের সময় এই তালিকা থেকে মেলে। অচেনা
  // sticker_id এলে 🙂 ফলব্যাক দেখায় — কখনো ভাঙা/ফাঁকা মেসেজ হয় না।
  var STICKER_PACKS = [
    { id: "faces", nameKey: "sticker_pack_faces", items: [
      { id: "laugh", glyph: "😂", label: "Laughing" },
      { id: "love", glyph: "😍", label: "In love" },
      { id: "cry", glyph: "😭", label: "Crying" },
      { id: "angry", glyph: "😡", label: "Angry" },
      { id: "cool", glyph: "😎", label: "Cool" },
      { id: "think", glyph: "🤔", label: "Thinking" },
      { id: "sleep", glyph: "😴", label: "Sleepy" },
      { id: "party", glyph: "🥳", label: "Partying" },
      { id: "silly", glyph: "😜", label: "Silly" },
      { id: "starstruck", glyph: "🤩", label: "Starstruck" },
      { id: "angel", glyph: "😇", label: "Angel" },
      { id: "mindblown", glyph: "🤯", label: "Mind blown" },
    ] },
    { id: "hearts", nameKey: "sticker_pack_hearts", items: [
      { id: "heart", glyph: "❤️", label: "Heart" },
      { id: "two_hearts", glyph: "💕", label: "Two hearts" },
      { id: "sparkling", glyph: "💖", label: "Sparkling heart" },
      { id: "kiss", glyph: "😘", label: "Kiss" },
      { id: "arrow", glyph: "💘", label: "Heart with arrow" },
      { id: "gift_heart", glyph: "💝", label: "Heart gift" },
      { id: "growing", glyph: "💗", label: "Growing heart" },
      { id: "beating", glyph: "💓", label: "Beating heart" },
      { id: "revolving", glyph: "💞", label: "Revolving hearts" },
      { id: "letter", glyph: "💌", label: "Love letter" },
      { id: "decoration", glyph: "💟", label: "Heart decoration" },
      { id: "hands", glyph: "🫶", label: "Heart hands" },
    ] },
    { id: "fun", nameKey: "sticker_pack_fun", items: [
      { id: "popper", glyph: "🎉", label: "Party popper" },
      { id: "confetti", glyph: "🎊", label: "Confetti" },
      { id: "fire", glyph: "🔥", label: "Fire" },
      { id: "hundred", glyph: "💯", label: "100 points" },
      { id: "clap", glyph: "👏", label: "Clapping" },
      { id: "cheer", glyph: "🙌", label: "Cheering" },
      { id: "thumbs_up", glyph: "👍", label: "Thumbs up" },
      { id: "balloon", glyph: "🎈", label: "Balloon" },
      { id: "sparkles", glyph: "✨", label: "Sparkles" },
      { id: "star", glyph: "⭐", label: "Star" },
      { id: "pizza", glyph: "🍕", label: "Pizza" },
      { id: "gift", glyph: "🎁", label: "Gift" },
    ] },
  ];
  function stickerFor(stickerId) {
    if (!stickerId || typeof stickerId !== "string") return null;
    var parts = stickerId.split(":");
    if (parts.length !== 2) return null;
    var pack = null;
    STICKER_PACKS.forEach(function (p) { if (p.id === parts[0]) pack = p; });
    if (!pack) return null;
    var item = null;
    pack.items.forEach(function (it) { if (it.id === parts[1]) item = it; });
    return item ? { pack: pack, item: item } : null;
  }
  function isStickerMsg(m) { return !!(m && m.sticker_id); }
  function stickerGlyph(m) {
    var found = stickerFor(m && m.sticker_id);
    return found ? found.item.glyph : "🙂";
  }
  var stickerPackId = STICKER_PACKS[0].id;
  function paintStickerPicker() {
    var grid = $("stickerGrid");
    if (!grid) return;
    var pack = null;
    STICKER_PACKS.forEach(function (p) { if (p.id === stickerPackId) pack = p; });
    if (!pack) { pack = STICKER_PACKS[0]; stickerPackId = pack.id; }
    var tabs = document.querySelectorAll("#stickerPicker .sticker-pack-tab");
    tabs.forEach(function (tab) {
      tab.classList.toggle("active", tab.getAttribute("data-pack") === pack.id);
    });
    grid.innerHTML = "";
    pack.items.forEach(function (it) {
      var btn = el("button", "sticker-item");
      btn.type = "button";
      btn.textContent = it.glyph;
      btn.title = it.label;
      btn.setAttribute("aria-label", it.label);
      btn.setAttribute("data-sticker", pack.id + ":" + it.id);
      btn.addEventListener("click", function () { sendSticker(pack.id + ":" + it.id); });
      grid.appendChild(btn);
    });
  }
  function openStickerPicker() {
    $("chatAttachMenu").classList.add("hidden");
    paintStickerPicker();
    $("stickerPicker").classList.remove("hidden");
  }
  function closeStickerPicker() {
    var p = $("stickerPicker");
    if (p) p.classList.add("hidden");
  }
  $("chatStickerBtn").addEventListener("click", function () {
    if ($("stickerPicker").classList.contains("hidden")) openStickerPicker();
    else closeStickerPicker();
  });
  document.querySelectorAll("#stickerPicker .sticker-pack-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      stickerPackId = tab.getAttribute("data-pack");
      paintStickerPicker();
    });
  });
  var stickerBusy = false;
  async function sendSticker(stickerId) {
    var target = chatTarget();
    if (!stickerFor(stickerId) || !target || stickerBusy) return;
    stickerBusy = true;
    closeStickerPicker();
    try {
      await insertChatMessage(target, {
        content: "", sticker_id: stickerId,
        parent_id: replyToMsg ? replyToMsg.id : null,
      });
    } catch (e) {
      toast(t("sticker_failed") + ": " + errMsg(e), "error");
    } finally {
      stickerBusy = false;
    }
  }

  // ---------------- ভয়েস মেসেজ (রেকর্ডিং) ----------------
  var voiceRec = null; // { recorder, stream, chunks, mime, timer, startedAt, target, parentId }
  var voiceStartToken = 0;
  var VOICE_MSG_MAX_MS = 5 * 60 * 1000;
  function fmtRecTime(ms) {
    var s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  function voiceExt(mime) {
    var m = String(mime || "").toLowerCase();
    if (m.indexOf("ogg") !== -1) return "ogg";
    if (m.indexOf("mp4") !== -1 || m.indexOf("aac") !== -1 || m.indexOf("m4a") !== -1) return "m4a";
    return "webm";
  }
  // MediaRecorder-এর জন্য ব্রাউজার-সমর্থিত অডিও mime বাছাই (চ্যাট ভয়েস +
  // ভয়েস পোস্ট — দুজনেই একই helper ব্যবহার করে)
  function pickAudioMime() {
    var candidates = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
    for (var i = 0; i < candidates.length; i++) {
      try { if (window.MediaRecorder && window.MediaRecorder.isTypeSupported(candidates[i])) return candidates[i]; }
      catch (e) { /* পরেরটি চেষ্টা */ }
    }
    return "";
  }
  function showVoiceBar(show) {
    $("voiceRecBar").classList.toggle("hidden", !show);
    $("chatForm").classList.toggle("hidden", show);
  }
  function stopVoiceStream() {
    if (!voiceRec) return;
    if (voiceRec.timer) { clearInterval(voiceRec.timer); voiceRec.timer = null; }
    if (voiceRec.stream) {
      voiceRec.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
      voiceRec.stream = null;
    }
  }
  async function startVoiceRecording() {
    var target = chatTarget();
    if (voiceRec || !target) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      toast("Voice recording isn't supported in this browser", "error");
      return;
    }
    var token = ++voiceStartToken;
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      toast("Microphone permission denied — allow microphone access to send a voice message", "error");
      return;
    }
    // অনুমতির অপেক্ষায় চ্যাট বদলে গেলে/বন্ধ হলে মাইক ছেড়ে দিই
    if (token !== voiceStartToken || voiceRec || !sameChatTarget(target)) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
      return;
    }
    var mime = pickAudioMime();
    var rec;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (e) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      toast("Voice recording isn't supported in this browser", "error");
      return;
    }
    var vr = {
      recorder: rec, stream: stream, chunks: [],
      mime: rec.mimeType || mime || "audio/webm",
      timer: null, startedAt: Date.now(),
      target: target, parentId: replyToMsg ? replyToMsg.id : null, sending: false,
    };
    voiceRec = vr;
    rec.ondataavailable = function (e) { if (e.data && e.data.size) vr.chunks.push(e.data); };
    rec.onerror = function () {
      if (voiceRec === vr && !vr.sending) {
        cancelVoiceRecording();
        toast("Voice recording failed", "error");
      }
    };
    rec.start(250);
    $("voiceRecTime").textContent = "0:00";
    showVoiceBar(true);
    vr.timer = setInterval(function () {
      if (voiceRec !== vr) return;
      var elapsed = Date.now() - vr.startedAt;
      $("voiceRecTime").textContent = fmtRecTime(elapsed);
      if (elapsed >= VOICE_MSG_MAX_MS) sendVoiceRecording(); // সর্বোচ্চ ৫ মিনিট
    }, 250);
  }
  function cancelVoiceRecording() {
    voiceStartToken++;
    if (!voiceRec) { showVoiceBar(false); return; }
    if (voiceRec.sending) return; // পাঠানো চলাকালে বাতিলে আটকে যাবে না
    var vr = voiceRec;
    voiceRec = null;
    try { vr.recorder.onstop = null; vr.recorder.stop(); } catch (e) { /* noop */ }
    if (vr.timer) clearInterval(vr.timer);
    if (vr.stream) vr.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
    showVoiceBar(false);
  }
  async function sendVoiceRecording() {
    if (!voiceRec || voiceRec.sending) return;
    var vr = voiceRec;
    vr.sending = true;
    $("voiceSendBtn").disabled = true;
    var url = null;
    try {
      var stopped = new Promise(function (res) {
        vr.recorder.onstop = res;
        setTimeout(res, 3000); // stop আটকে গেলেও ঝুলে থাকবে না
      });
      try { vr.recorder.stop(); } catch (e) { /* noop */ }
      await stopped;
      stopVoiceStream();
      if (voiceRec === vr) voiceRec = null;
      showVoiceBar(false);
      var blob = new Blob(vr.chunks, { type: vr.mime });
      if (!blob.size) { toast("Recording was empty", "error"); return; }
      var file = new File([blob], "voice-" + Date.now() + "." + voiceExt(vr.mime), { type: vr.mime });
      url = await uploadMediaFile(file, "voice", 25);
      await insertChatMessage(vr.target, {
        content: "", audio_url: url, parent_id: vr.parentId,
      });
    } catch (e) {
      if (url) deleteMediaByUrl(url);
      toast("Couldn't send voice message: " + errMsg(e), "error");
    } finally {
      if (voiceRec === vr) voiceRec = null;
      showVoiceBar(false);
      $("voiceSendBtn").disabled = false;
    }
  }
  $("chatMicBtn").addEventListener("click", function () { startVoiceRecording(); });
  $("voiceCancelBtn").addEventListener("click", function () { cancelVoiceRecording(); });
  $("voiceSendBtn").addEventListener("click", function () { sendVoiceRecording(); });

  // ---------------- ভয়েস পোস্ট (রেকর্ডিং) — batch-3 item 11 (v35) ----------------
  // কম্পোজারে ভয়েস রেকর্ড করে পোস্ট করা যায়; রেকর্ডিং ncState.audioFile-এ
  // Blob হিসেবে থাকে, প্রকাশের সময় uploadMediaFile("voice-posts", 25 MB)-এ
  // আপলোড হয়ে posts.audio_url + audio_duration হয়। সর্বোচ্চ ৫ মিনিট —
  // সময় শেষ হলে আপনা-আপনি থেমে রেকর্ডিংটি রেখে দেওয়া হয়।
  var ncVoiceRec = null; // { recorder, stream, chunks, mime, timer, startedAt }
  var ncVoiceStarting = 0; // getUserMedia অপেক্ষার টোকেন (বন্ধ করলে বাতিল)
  var VOICE_POST_MAX_MS = 5 * 60 * 1000;
  function paintNcVoiceRec() {
    var row = $("ncVoiceRecRow");
    if (!row) return;
    row.classList.toggle("hidden", !ncVoiceRec);
    if (ncVoiceRec) $("ncVoiceRecTime").textContent = fmtRecTime(Date.now() - ncVoiceRec.startedAt);
  }
  function stopNcVoiceStream() {
    if (!ncVoiceRec) return;
    if (ncVoiceRec.timer) { clearInterval(ncVoiceRec.timer); ncVoiceRec.timer = null; }
    if (ncVoiceRec.stream) {
      ncVoiceRec.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
      ncVoiceRec.stream = null;
    }
  }
  async function startPostVoiceRecording() {
    if (!ncState) return;
    if (ncVoiceRec) return;
    if ((ncState.imageFiles && ncState.imageFiles.length) || (ncState.imageUrls && ncState.imageUrls.length) ||
        ncState.videoFile || ncState.videoUrl || ncState.audioFile || ncState.audioUrl || ncState.poll) {
      toast(t("voice_media_conflict"), "error");
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
      toast(t("mic_not_supported"), "error");
      return;
    }
    var startToken = ++ncVoiceStarting;
    var stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      toast(t("mic_denied"), "error");
      return;
    }
    if (startToken !== ncVoiceStarting || state.page !== "composer" || !ncState) {
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      return;
    }
    var mime = pickAudioMime();
    var rec;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    } catch (e) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      toast(t("mic_not_supported"), "error");
      return;
    }
    var vr = {
      recorder: rec, stream: stream, chunks: [],
      mime: rec.mimeType || mime || "audio/webm",
      timer: null, startedAt: Date.now(),
    };
    ncVoiceRec = vr;
    rec.ondataavailable = function (e) { if (e.data && e.data.size) vr.chunks.push(e.data); };
    rec.start(250);
    if (ncState.bg) { ncState.bg = ""; paintNcBg(); } // ভয়েস এলে ব্যাকগ্রাউন্ড বাতিল (মিডিয়া-নিয়ম)
    paintNcVoiceRec();
    vr.timer = setInterval(function () {
      if (!ncVoiceRec || ncVoiceRec !== vr) return;
      // কম্পোজার ছেড়ে গেলে রেকর্ডিং বাতিল — মাইক ধরে রাখি না
      if (state.page !== "composer") { cancelPostVoiceRecording(); return; }
      var elapsed = Date.now() - vr.startedAt;
      $("ncVoiceRecTime").textContent = fmtRecTime(elapsed);
      if (elapsed >= VOICE_POST_MAX_MS) {
        stopPostVoiceRecording(true);
        toast(t("voice_too_long"), "info");
      }
    }, 250);
  }
  function cancelPostVoiceRecording() {
    if (!ncVoiceRec) { paintNcVoiceRec(); return; }
    var vr = ncVoiceRec;
    ncVoiceRec = null;
    try { vr.recorder.onstop = null; vr.recorder.stop(); } catch (e) { /* noop */ }
    if (vr.timer) clearInterval(vr.timer);
    if (vr.stream) vr.stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
    paintNcVoiceRec();
  }
  async function stopPostVoiceRecording(save) {
    if (!ncVoiceRec) return;
    var vr = ncVoiceRec;
    var stopped = new Promise(function (res) { vr.recorder.onstop = res; });
    try { vr.recorder.stop(); } catch (e) { /* noop */ }
    await stopped;
    stopNcVoiceStream(); // ncVoiceRec এখনো vr — টাইমার + স্ট্রিম এখানেই বন্ধ হয়
    ncVoiceRec = null;
    paintNcVoiceRec();
    if (!save) return;
    var blob = new Blob(vr.chunks, { type: vr.mime });
    if (!blob.size) { toast(t("voice_empty"), "error"); return; }
    if (!ncState) return;
    if ((ncState.imageFiles && ncState.imageFiles.length) || (ncState.imageUrls && ncState.imageUrls.length) ||
        ncState.videoFile || ncState.videoUrl || ncState.poll) {
      toast(t("voice_media_conflict"), "error"); return;
    }
    ncState.audioFile = new File([blob], "voice-post-" + Date.now() + "." + voiceExt(vr.mime), { type: vr.mime });
    ncState.audioUrl = null;
    ncState.audioDuration = Math.max(1, Math.round((Date.now() - vr.startedAt) / 1000));
    paintNcPreview();
    syncNcPostBtn();
  }

  // ---------------- অডিও / HD ভিডিও কল (WebRTC + Realtime broadcast সিগন্যালিং) ----------------
  // সিগন্যালিং: আমার ইনবক্স চ্যানেল "calls-<আমার id>", পিয়ারের কাছে পাঠাই "calls-<পিয়ারের id>"।
  // ICE: শুধু Google STUN — কোনো TURN সার্ভার নেই (কিছু কঠোর নেটওয়ার্কে কল নাও লাগতে পারে)।
  // লগের নিয়ম: কলের মেসেজ-রেকর্ড শুধু কলারই লেখে (ডুপ্লিকেট এড়াতে)।
  var call = null;        // সক্রিয় কলের সব অবস্থা একটাই অবজেক্টে
  var callInbox = null;   // লগইন থাকা পর্যন্ত আমার ইনবক্স চ্যানেল
  var callStartPending = false; // getUserMedia অপেক্ষায় থাকলে দ্বিতীয় শুরু নয়
  var lastBusyReplyAt = 0;
  function isUuidLike(v) {
    return typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
  }
  function stopStreamTracks(stream) {
    if (stream) stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
  }
  // চ্যানেল সরানো একটু দেরি করে — সদ্য-তৈরি চ্যানেলে queue করা শেষ
  // বার্তা (decline/cancel/end/leave) SUBSCRIBED হওয়ার আগেই মুছে গেলে
  // বার্তাটাই হারিয়ে যেত, অপর পক্ষ পুরো ৩০ সেকেন্ড রিং শুনত (B6)
  function removeChannelSoon(ch, delay) {
    if (!ch) return;
    setTimeout(function () { try { sb.removeChannel(ch); } catch (e) { /* noop */ } }, delay || 1500);
  }
  // broadcast payload-এর নাম/ছবি/verified বিশ্বাস নয় — DB প্রোফাইলই সত্য (B6)
  async function canonicalProfile(uid) {
    if (!isUuidLike(uid)) return null;
    try {
      var map = await fetchProfilesByIds([uid]);
      var prof = map[uid];
      if (!prof || prof.is_banned) return null;
      return { id: prof.id, name: prof.name, username: prof.username,
        avatar_url: prof.avatar_url || null, verified: !!prof.verified };
    } catch (e) { return null; }
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (ch) {
      var r = (Math.random() * 16) | 0;
      var v = ch === "x" ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }
  function fmtCallDuration(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }
  function myMiniProfile() {
    return {
      id: state.me.id, name: state.me.name, username: state.me.username,
      avatar_url: state.me.avatar_url || null, verified: !!state.me.verified,
    };
  }
  function freshCallState() {
    return {
      id: null, kind: "audio", role: "caller", peer: null, state: "outgoing",
      pc: null, localStream: null,
      peerChannel: null, peerChannelReady: false, peerSendQueue: [],
      timeoutId: null, ringTimer: null, timerInt: null, disconnectTimer: null,
      connectedAt: null, iceQueue: [], facingMode: "user",
      muted: false, camOff: false, hint: "",
    };
  }

  // ---- চ্যানেল ----
  function subscribeCallInbox() {
    if (!state.me || callInbox) return;
    try {
      var ch = sb.channel("calls-" + state.me.id, { config: { broadcast: { self: false } } });
      ["invite", "accept", "reject", "cancel", "offer", "answer", "ice", "end", "busy"]
        .forEach(function (evName) {
          ch.on("broadcast", { event: evName }, function (msg) {
            handleCallEvent(evName, (msg && msg.payload) || {});
          });
        });
    // গ্রুপ কলের আমন্ত্রণ/উত্তরও একই ইনবক্সে আসে (v8.25)
    ["gcall-invite", "gcall-busy", "gcall-decline", "gcall-cancel"]
      .forEach(function (evName) {
        ch.on("broadcast", { event: evName }, function (msg) {
          handleGroupCallInboxEvent(evName, (msg && msg.payload) || {});
        });
      });
      callInbox = ch;
      ch.subscribe(function (status) {
        // join ব্যর্থ হলে চিরদিনের জন্য মৃত ইনবক্স নয় — আবার চেষ্টা (B6)
        if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED")
            && callInbox === ch && state.me) {
          callInbox = null;
          try { sb.removeChannel(ch); } catch (e) { /* noop */ }
          setTimeout(function () { if (state.me && !callInbox) subscribeCallInbox(); }, 3000);
        }
      });
    } catch (e) { /* কল না চললেও বাকি অ্যাপ চলবে */ }
  }
  function unsubscribeCallInbox() {
    if (callInbox) {
      try { sb.removeChannel(callInbox); } catch (e) { /* noop */ }
      callInbox = null;
    }
  }
  // পিয়ারের চ্যানেলে ইভেন্ট পাঠাই (চ্যানেল তৈরি/সাবস্ক্রাইব প্রয়োজনে এখানেই)
  function sendToPeer(event, payload) {
    if (!call || !call.peer) return;
    var c = call;
    if (!c.peerChannel) {
      c.peerChannelReady = false;
      c.peerSendQueue = [];
      var ch = sb.channel("calls-" + c.peer.id);
      c.peerChannel = ch;
      ch.subscribe(function (status) {
        if (status === "SUBSCRIBED") {
          c.peerChannelReady = true;
          var q = c.peerSendQueue || [];
          c.peerSendQueue = [];
          q.forEach(function (m) { try { ch.send(m); } catch (e) { /* noop */ } });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          c.peerChannelReady = false; // মৃত চ্যানেলে "ready" ভান নয় (B6)
        }
      });
    }
    var msg = { type: "broadcast", event: event, payload: payload };
    if (c.peerChannelReady) { try { c.peerChannel.send(msg); } catch (e) { /* noop */ } }
    else if (c.peerSendQueue.length < 100) c.peerSendQueue.push(msg);
  }
  // ব্যস্ত থাকলে কলারকে 'busy' জানাই (সক্রিয় কল না থাকায় আলাদা অস্থায়ী চ্যানেল)
  function sendBusyReply(toId, callId) {
    if (!isUuidLike(toId)) return;
    var now = Date.now();
    if (now - lastBusyReplyAt < 1000) return; // invite spam-এ চ্যানেল-বন্যা নয়
    lastBusyReplyAt = now;
    try {
      var ch = sb.channel("calls-" + toId);
      removeChannelSoon(ch, 2500); // SUBSCRIBED না হলেও চ্যানেল ফাঁস নয়
      ch.subscribe(function (status) {
        if (status === "SUBSCRIBED") {
          try { ch.send({ type: "broadcast", event: "busy", payload: { callId: callId } }); } catch (e) { /* noop */ }
        }
      });
    } catch (e) { /* noop */ }
  }

  // ---- রিংটোন (WebAudio দুই-স্বর লুপ; বাইরের ফাইল নেই) ----
  var ringCtx = null, ringTimer = null;
  function ringBurst() {
    if (!ringCtx) return;
    try {
      var t0 = ringCtx.currentTime + 0.05;
      [440, 480].forEach(function (freq) {
        var o = ringCtx.createOscillator();
        var g = ringCtx.createGain();
        o.type = "sine";
        o.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.06, t0 + 0.05);
        g.gain.setValueAtTime(0.06, t0 + 1.05);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.2);
        o.connect(g); g.connect(ringCtx.destination);
        o.start(t0); o.stop(t0 + 1.25);
      });
    } catch (e) { /* noop */ }
  }
  function startRingtone() {
    stopRingtone();
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ringCtx = new AC();
      if (ringCtx.resume) { var rp = ringCtx.resume(); if (rp && rp.catch) rp.catch(function () {}); }
      ringBurst();
      ringTimer = setInterval(ringBurst, 3000);
    } catch (e) { ringCtx = null; }
  }
  function stopRingtone() {
    if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
    if (ringCtx) { try { ringCtx.close(); } catch (e) { /* noop */ } ringCtx = null; }
  }

  // ---- মিডিয়া ----
  function getCallMedia(kind) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return Promise.reject(new Error("Calls aren't supported in this browser"));
    }
    var audio = { echoCancellation: true, noiseSuppression: true };
    if (kind === "video") {
      return navigator.mediaDevices.getUserMedia({
        audio: audio,
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30 },
          facingMode: "user",
        },
      });
    }
    return navigator.mediaDevices.getUserMedia({ audio: audio });
  }

  // ---- UI ----
  function showCallScreen(which) {
    $("callOverlay").classList.toggle("hidden", !which);
    $("callIncoming").classList.toggle("hidden", which !== "incoming");
    $("callOutgoing").classList.toggle("hidden", which !== "outgoing");
    $("callActive").classList.toggle("hidden", which !== "active");
  }
  function paintCallStatus() {
    if (!call) return;
    var s = $("callActiveStatus");
    if (call.hint) s.textContent = call.hint;
    else if (call.connectedAt) s.textContent = fmtCallDuration((Date.now() - call.connectedAt) / 1000);
    else s.textContent = "Connecting…";
  }
  function paintCallControls() {
    if (!call) return;
    $("callMuteBtn").innerHTML = icon(call.muted ? "micOff" : "mic", 24);
    $("callMuteBtn").classList.toggle("off", !!call.muted);
    $("callCamBtn").innerHTML = icon(call.camOff ? "videoOff" : "videoCam", 24);
    $("callCamBtn").classList.toggle("off", !!call.camOff);
    $("callSwitchBtn").innerHTML = icon("switchCam", 24);
  }
  function paintActiveScreen() {
    if (!call) return;
    setAvatar("callActiveAvatar", "callActiveFallback", call.peer);
    $("callActiveName").innerHTML = nameHtml(call.peer);
    var isVideo = call.kind === "video";
    $("callActive").classList.toggle("audio-call", !isVideo);
    $("remoteVideo").classList.toggle("hidden", !isVideo);
    $("callAvatarPulse").classList.toggle("hidden", isVideo);
    $("localVideo").classList.toggle("hidden", !isVideo || call.camOff);
    $("callCamBtn").classList.toggle("hidden", !isVideo);
    $("callSwitchBtn").classList.toggle("hidden", !isVideo);
    if (isVideo && call.localStream) $("localVideo").srcObject = call.localStream;
    paintCallControls();
    paintCallStatus();
  }

  // ---- কলের রেকর্ড লেখা (শুধু কলার) ----
  async function logCallMessage(outcome, peerIdArg, kindArg) {
    var peerId = peerIdArg || (call && call.peer && call.peer.id);
    var kind = kindArg || (call && call.kind);
    if (!peerId || !state.me) return;
    try {
      var ins = await sb.from("messages").insert({
        sender_id: state.me.id, receiver_id: peerId, content: "",
        call_info: kind + ":" + outcome,
      });
      if (ins.error) throw ins.error;
      if (state.chatPeer && state.chatPeer.id === peerId) {
        lastChatIds = "";
        loadChatMessages(true);
      }
      loadConversations();
    } catch (e) { /* রেকর্ড না লেখা গেলে কল তাতে আটকায় না */ }
  }

  // ---- পরিষ্কার ----
  function cleanupCall() {
    stopRingtone();
    if (!call) { showCallScreen(null); return; }
    var c = call;
    call = null;
    if (c.timeoutId) clearTimeout(c.timeoutId);
    if (c.ringTimer) clearTimeout(c.ringTimer);
    if (c.timerInt) clearInterval(c.timerInt);
    if (c.disconnectTimer) clearTimeout(c.disconnectTimer);
    if (c.pc) {
      try {
        c.pc.onicecandidate = null; c.pc.ontrack = null;
        c.pc.oniceconnectionstatechange = null; c.pc.close();
      } catch (e) { /* noop */ }
    }
    if (c.localStream) {
      c.localStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
    }
    if (c.peerChannel) {
      // queue-তে শেষ বার্তা থাকলে চ্যানেলটা একটু বাঁচিয়ে রাখি (B6)
      if (!c.peerChannelReady || (c.peerSendQueue && c.peerSendQueue.length)) removeChannelSoon(c.peerChannel, 2500);
      else { try { sb.removeChannel(c.peerChannel); } catch (e) { /* noop */ } }
    }
    var rv = $("remoteVideo"); if (rv) { try { rv.srcObject = null; } catch (e) { /* noop */ } }
    var lv = $("localVideo"); if (lv) { try { lv.srcObject = null; } catch (e) { /* noop */ } }
    showCallScreen(null);
  }
  // লগআউট/ট্যাব বন্ধ — 'end' জানিয়ে সব বন্ধ (এখানে কোনো লগ লেখা হয় না)
  function teardownCallOnExit() {
    if (call) {
      try { sendToPeer("end", { callId: call.id }); } catch (e) { /* noop */ }
      cleanupCall();
    }
    if (gcall) {
      try { sendToGroup("leave", { callId: gcall.id, from: { id: state.me ? state.me.id : null } }); } catch (e) { /* noop */ }
      cleanupGroupCall();
    }
    // রুমে থাকলে লগআউট/সেশন-শেষে মাইক+মেশ লগইন পর্দার পেছনে চলবে না (B6)
    try { if (typeof room !== "undefined" && room) leaveRoom({ silent: true }); } catch (e) { /* noop */ }
    try { stopRoomsListLive(); } catch (e) { /* noop */ }
    unsubscribeCallInbox();
  }
  window.addEventListener("beforeunload", function () {
    if (call) { try { sendToPeer("end", { callId: call.id }); } catch (e) { /* noop */ } }
    if (gcall) { try { sendToGroup("leave", { callId: gcall.id, from: { id: state.me ? state.me.id : null } }); } catch (e) { /* noop */ } }
    // রুম: DB ছাড়ার best-effort (heartbeat cleanup-ই আসল ভরসা, v53)
    try { if (typeof room !== "undefined" && room) leaveRoom({ silent: true }); } catch (e) { /* noop */ }
  });

  // ---- যাওয়া কল ----
  async function startCall(kind) {
    var peer = state.chatPeer;
    if (!peer || !state.me) return;
    if (peer.id === state.me.id) { toast("You can't call yourself", "error"); return; }
    if (peer.is_banned) { toast("You can't call this person", "error"); return; }
    if (call || gcall || room || callStartPending) { toast("You're already in a call", "error"); return; }
    if (isBlockedEither(peer.id)) { toast("You can't call this person", "error"); return; }
    var meId = state.me.id;
    callStartPending = true;
    var stream;
    try {
      stream = await getCallMedia(kind);
    } catch (e) {
      callStartPending = false;
      toast(kind === "video"
        ? "Couldn't access camera/microphone — check permissions"
        : "Couldn't access microphone — check permissions", "error");
      return;
    }
    callStartPending = false;
    // অনুমতির অপেক্ষায় লগআউট/অন্য কল/ব্লক হয়ে গেলে এই মিডিয়া ছেড়ে দিই (B6)
    if (call || gcall || room || !state.me || state.me.id !== meId || isBlockedEither(peer.id)) {
      stopStreamTracks(stream);
      return;
    }
    var c = freshCallState();
    c.id = uuid();
    c.kind = kind;
    c.role = "caller";
    c.state = "outgoing";
    c.peer = {
      id: peer.id, name: peer.name, username: peer.username,
      avatar_url: peer.avatar_url || null, verified: !!peer.verified,
    };
    c.localStream = stream;
    call = c;
    setAvatar("callOutAvatar", "callOutFallback", c.peer);
    $("callOutName").innerHTML = nameHtml(c.peer);
    $("callOutStatus").textContent = "Calling…";
    showCallScreen("outgoing");
    sendToPeer("invite", { callId: c.id, kind: kind, from: myMiniProfile() });
    c.timeoutId = setTimeout(function () {
      if (!call || call !== c || c.state !== "outgoing") return;
      sendToPeer("cancel", { callId: c.id });
      // B9: আগে call record, তারপর notification (guard record যাচাই করে)
      logCallMessage("missed").then(function () {
        notify(c.peer.id, "call", null, c.kind === "video" ? "Missed video call" : "Missed audio call");
      });
      toast("No answer", "error");
      cleanupCall();
    }, 30000);
  }

  // ---- আসা কল ----
  async function onInvite(payload) {
    var from = payload && payload.from;
    if (!from || !isUuidLike(from.id) || !payload.callId) return;
    if (from.id === state.me.id) return; // নিজেকে কল নয়
    if (call && call.id === payload.callId) return; // একই invite-এর duplicate — busy পাঠালে নিজের কলই মরে (B6)
    if (isBlockedEither(from.id)) return;
    if (call || gcall || room) { sendBusyReply(from.id, payload.callId); return; }
    // payload-এর পরিচয় নয়, DB প্রোফাইল (নাম/verified জাল করা যাবে না)
    var prof = await canonicalProfile(from.id);
    if (!prof || !state.me || isBlockedEither(from.id)) return;
    if (call && call.id === payload.callId) return;
    if (call || gcall || room) { sendBusyReply(from.id, payload.callId); return; }
    var c = freshCallState();
    c.id = payload.callId;
    c.kind = payload.kind === "video" ? "video" : "audio";
    c.role = "callee";
    c.state = "incoming";
    c.peer = prof;
    call = c;
    setAvatar("callIncAvatar", "callIncFallback", prof);
    $("callIncName").innerHTML = nameHtml(prof);
    $("callIncStatus").textContent = c.kind === "video" ? "Incoming video call…" : "Incoming audio call…";
    showCallScreen("incoming");
    startRingtone();
    if (navigator.vibrate) { try { navigator.vibrate([400, 200, 400]); } catch (e) { /* noop */ } }
    c.ringTimer = setTimeout(function () {
      // ৩০ সেকেন্ডে উত্তর না দিলে নিজে থেকে বন্ধ — লগ কলারই লিখবে
      if (call && call === c && c.state === "incoming") cleanupCall();
    }, 30000);
  }
  async function acceptCall() {
    if (!call || call.state !== "incoming") return;
    var c = call;
    stopRingtone();
    if (c.ringTimer) { clearTimeout(c.ringTimer); c.ringTimer = null; }
    c.state = "connecting"; // ডাবল-ট্যাপে দ্বিতীয়বার accept ঢোকা রোধ
    // অনুমতির অপেক্ষায় Decline মৃত বোতাম নয় — active পর্দা + End দেখাই,
    // আর কঠিন timeout থাকে যেন অনির্দিষ্ট ঝুলে না থাকে (B6)
    showCallScreen("active");
    paintActiveScreen();
    c.timeoutId = setTimeout(function () {
      if (call === c && !c.connectedAt) { sendToPeer("reject", { callId: c.id }); cleanupCall(); }
    }, 35000);
    var stream;
    try {
      stream = await getCallMedia(c.kind);
    } catch (e) {
      toast(c.kind === "video"
        ? "Couldn't access camera/microphone — check permissions"
        : "Couldn't access microphone — check permissions", "error");
      if (call === c) { sendToPeer("reject", { callId: c.id }); cleanupCall(); }
      return;
    }
    if (call !== c) { // অপেক্ষা করতে করতে কল শেষ হয়ে গেছে
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
      return;
    }
    c.localStream = stream;
    c.state = "connecting";
    showCallScreen("active");
    paintActiveScreen();
    sendToPeer("accept", { callId: c.id });
    // কলার offer না পাঠালে অনির্দিষ্ট ঝুলে না থেকে নিজে থেকে বন্ধ
    c.timeoutId = setTimeout(function () {
      if (call === c && !c.connectedAt) cleanupCall();
    }, 35000);
  }
  function declineCall() {
    if (!call || (call.state !== "incoming" && call.state !== "connecting")) return;
    sendToPeer("reject", { callId: call.id });
    cleanupCall();
  }

  // ---- End বাটন (অবস্থা অনুযায়ী) ----
  function endCallFromControl() {
    if (!call) return;
    var c = call;
    if (c.state === "incoming") { declineCall(); return; }
    if (c.state === "outgoing") {
      sendToPeer("cancel", { callId: c.id });
      logCallMessage("missed", c.peer.id, c.kind).then(function () {
        notify(c.peer.id, "call", null, c.kind === "video" ? "Missed video call" : "Missed audio call");
      });
      cleanupCall();
      return;
    }
    sendToPeer("end", { callId: c.id });
    if (c.role === "caller") {
      logCallMessage("ended " + fmtCallDuration(c.connectedAt ? (Date.now() - c.connectedAt) / 1000 : 0), c.peer.id, c.kind);
    }
    cleanupCall();
  }

  // ---- WebRTC ----
  function createPeerConnection() {
    var c = call;
    if (!c || c.pc) return;
    var pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
      ] });
    } catch (e) { return; }
    c.pc = pc;
    if (c.localStream) {
      c.localStream.getTracks().forEach(function (t) { pc.addTrack(t, c.localStream); });
    }
    pc.onicecandidate = function (e) {
      if (e.candidate && call === c) {
        sendToPeer("ice", { callId: c.id, candidate: e.candidate.toJSON() });
      }
    };
    pc.ontrack = function (e) {
      if (call !== c) return;
      var rv = $("remoteVideo");
      if (e.streams && e.streams[0]) rv.srcObject = e.streams[0];
      else {
        if (!rv.srcObject) rv.srcObject = new MediaStream();
        rv.srcObject.addTrack(e.track);
      }
      if (rv.play) { var pp = rv.play(); if (pp && pp.catch) pp.catch(function () {}); }
    };
    pc.oniceconnectionstatechange = function () {
      if (call !== c) return;
      var s = pc.iceConnectionState;
      if (s === "connected" || s === "completed") {
        if (c.disconnectTimer) { clearTimeout(c.disconnectTimer); c.disconnectTimer = null; }
        onCallConnected();
      } else if (s === "closed") {
        endCallDueToDisconnect();
      } else if (s === "disconnected" || s === "failed") {
        if (c.connectedAt) { c.hint = "Reconnecting…"; paintCallStatus(); }
        // নেটওয়ার্ক বদলালে ICE restart-এর সুযোগ (caller আবার offer করে)
        if (s === "failed" && c.role === "caller" && pc.restartIce && !c.iceRestarted) {
          c.iceRestarted = true;
          try { pc.restartIce(); } catch (e) { /* noop */ }
          (async function () {
            try {
              var offer = await pc.createOffer({ iceRestart: true });
              await pc.setLocalDescription(offer);
              if (call === c) sendToPeer("offer", { callId: c.id, sdp: { type: offer.type, sdp: offer.sdp } });
            } catch (e) { /* noop */ }
          })();
        }
        if (!c.disconnectTimer) {
          c.disconnectTimer = setTimeout(function () {
            if (call !== c || !c.pc) return;
            var st = c.pc.iceConnectionState;
            if (st === "disconnected" || st === "failed" || st === "closed") endCallDueToDisconnect();
          }, s === "failed" ? 10000 : 15000);
        }
      }
    };
  }
  function onCallConnected() {
    if (!call) return;
    call.hint = "";
    if (!call.connectedAt) {
      call.connectedAt = Date.now();
      if (call.timerInt) clearInterval(call.timerInt);
      call.timerInt = setInterval(paintCallStatus, 500);
      capVideoBitrate();
    }
    paintCallStatus();
  }
  // HD লক্ষ্য: ভিডিও সেন্ডারের বিটরেট ~2.5 Mbps-এ সীমাবদ্ধ (সমর্থন না করলে নীরব)
  function capVideoBitrate() {
    if (!call || !call.pc || call.kind !== "video") return;
    try {
      call.pc.getSenders().forEach(function (sender) {
        if (!sender.track || sender.track.kind !== "video" || !sender.setParameters) return;
        var params = sender.getParameters() || {};
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = 2500000;
        var pr = sender.setParameters(params);
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      });
    } catch (e) { /* noop */ }
  }
  function endCallDueToDisconnect() {
    if (!call) return;
    var c = call;
    try { sendToPeer("end", { callId: c.id }); } catch (e) { /* noop */ }
    if (c.role === "caller" && c.state !== "outgoing") {
      logCallMessage("ended " + fmtCallDuration(c.connectedAt ? (Date.now() - c.connectedAt) / 1000 : 0), c.peer.id, c.kind);
    }
    cleanupCall();
  }
  async function beginCallerConnection() {
    var c = call;
    if (!c || c.role !== "caller") return;
    if (c.timeoutId) { clearTimeout(c.timeoutId); c.timeoutId = null; }
    c.state = "connecting";
    showCallScreen("active");
    paintActiveScreen();
    createPeerConnection();
    if (!c.pc) { cleanupCall(); return; }
    // answer/সংযোগ না এলে ৩৫ সেকেন্ড পর নিজে থেকে বন্ধ
    c.timeoutId = setTimeout(function () {
      if (call === c && !c.connectedAt) {
        try { sendToPeer("end", { callId: c.id }); } catch (e) { /* noop */ }
        cleanupCall();
      }
    }, 35000);
    try {
      var offer = await c.pc.createOffer();
      await c.pc.setLocalDescription(offer);
      if (call !== c) return;
      sendToPeer("offer", { callId: c.id, sdp: { type: offer.type, sdp: offer.sdp } });
    } catch (e) { /* সংযোগ ব্যর্থ হলে ICE টাইমআউট পথ পরিষ্কার করবে */ }
  }
  async function handleOffer(payload) {
    var c = call;
    // accept-এর আগে offer এলে উত্তর নয় (আগে একমুখী কল + pre-accept মিডিয়া হতো, B6);
    // ICE-restart offer-ও connecting/active অবস্থাতেই আসে
    if (!c || c.role !== "callee" || !payload.sdp) return;
    if (c.state !== "connecting" && c.state !== "active") return;
    createPeerConnection();
    if (!c.pc) return;
    // localStream পরে এলে ট্র্যাক যোগ নিশ্চিত করি
    if (c.localStream && c.pc.getSenders && !c.pc.getSenders().length) {
      c.localStream.getTracks().forEach(function (t) { try { c.pc.addTrack(t, c.localStream); } catch (e) { /* noop */ } });
    }
    try {
      await c.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      flushIceQueue();
      var answer = await c.pc.createAnswer();
      await c.pc.setLocalDescription(answer);
      if (call !== c) return;
      sendToPeer("answer", { callId: c.id, sdp: { type: answer.type, sdp: answer.sdp } });
    } catch (e) { /* noop */ }
  }
  async function handleAnswer(payload) {
    var c = call;
    if (!c || c.role !== "caller" || !c.pc || !payload.sdp) return;
    if (c.pc.signalingState && c.pc.signalingState !== "have-local-offer") return;
    try {
      await c.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      flushIceQueue();
    } catch (e) { /* noop */ }
  }
  function flushIceQueue() {
    if (!call || !call.pc) return;
    var q = call.iceQueue || [];
    call.iceQueue = [];
    q.forEach(function (cand) {
      try {
        var pr = call.pc.addIceCandidate(new RTCIceCandidate(cand));
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      } catch (e) { /* noop */ }
    });
  }
  function handleRemoteIce(payload) {
    if (!call || !payload.candidate) return;
    if (call.pc && call.pc.remoteDescription) {
      try {
        var pr = call.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      } catch (e) { /* noop */ }
    } else if (call.iceQueue.length < 100) {
      call.iceQueue.push(payload.candidate);
    }
  }

  // ---- ইনবক্স ইভেন্ট বণ্টন ----
  function handleCallEvent(event, payload) {
    if (!state.me) return;
    if (event === "invite") { onInvite(payload); return; }
    if (!call || !payload || payload.callId !== call.id) return;
    if (event === "accept") {
      if (call.role === "caller" && call.state === "outgoing") beginCallerConnection();
    } else if (event === "reject") {
      if (call.role === "caller" && call.state === "outgoing") {
        toast("Declined", "error");
        logCallMessage("declined");
        cleanupCall();
      }
    } else if (event === "busy") {
      if (call.role === "caller" && call.state === "outgoing") {
        toast("Busy", "error");
        logCallMessage("busy");
        cleanupCall();
      }
    } else if (event === "cancel") {
      if (call.state === "incoming" || call.state === "connecting") cleanupCall(); // কলার রেখে দিয়েছে
    } else if (event === "end") {
      if (call.state === "outgoing") return; // stale/forged end রিং করা কল মারবে না
      if (call.role === "caller") {
        logCallMessage("ended " + fmtCallDuration(call.connectedAt ? (Date.now() - call.connectedAt) / 1000 : 0), call.peer.id, call.kind);
      }
      cleanupCall();
    } else if (event === "offer") {
      handleOffer(payload);
    } else if (event === "answer") {
      handleAnswer(payload);
    } else if (event === "ice") {
      handleRemoteIce(payload);
    }
  }

  // ---- কল কন্ট্রোল (১-১ ও গ্রুপ — গ্রুপ খোলা থাকলে গ্রুপ কল শুরু হয়, v8.25) ----
  function startCallOrGroup(kind) {
    if (state.chatGroup) startGroupCall(kind);
    else startCall(kind);
  }
  $("callAudioBtn").addEventListener("click", function () { startCallOrGroup("audio"); });
  $("callVideoBtn").addEventListener("click", function () { startCallOrGroup("video"); });
  $("callAcceptBtn").addEventListener("click", function () { acceptCall(); });
  $("callDeclineBtn").addEventListener("click", function () { declineCall(); });
  $("callOutEndBtn").addEventListener("click", function () { endCallFromControl(); });
  $("callEndBtn").addEventListener("click", function () { endCallFromControl(); });
  $("callMuteBtn").addEventListener("click", function () {
    if (!call || !call.localStream) return;
    call.muted = !call.muted;
    call.localStream.getAudioTracks().forEach(function (t) { t.enabled = !call.muted; });
    paintCallControls();
  });
  $("callCamBtn").addEventListener("click", function () {
    if (!call || !call.localStream) return;
    call.camOff = !call.camOff;
    call.localStream.getVideoTracks().forEach(function (t) { t.enabled = !call.camOff; });
    $("localVideo").classList.toggle("hidden", call.camOff || call.kind !== "video");
    paintCallControls();
  });
  var callSwitching = false;
  $("callSwitchBtn").addEventListener("click", async function () {
    if (!call || call.kind !== "video" || !call.pc || !call.localStream || callSwitching) return;
    callSwitching = true;
    var c = call;
    var newStream = null;
    var next = c.facingMode === "user" ? "environment" : "user";
    try {
      var stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30 },
          facingMode: next,
        },
      });
      newStream = stream;
      if (call !== c) { stopStreamTracks(stream); return; }
      var newTrack = stream.getVideoTracks()[0];
      if (!newTrack) { stopStreamTracks(stream); return; }
      var sender = null;
      c.pc.getSenders().forEach(function (s) { if (s.track && s.track.kind === "video") sender = s; });
      if (sender) await sender.replaceTrack(newTrack);
      if (call !== c) { stopStreamTracks(stream); return; }
      var old = c.localStream.getVideoTracks()[0];
      if (old) { c.localStream.removeTrack(old); try { old.stop(); } catch (e) { /* noop */ } }
      c.localStream.addTrack(newTrack);
      newTrack.enabled = !c.camOff;
      $("localVideo").srcObject = c.localStream;
      c.facingMode = next;
      newStream = null; // ট্র্যাক এখন কলের — বন্ধ নয়
    } catch (e) {
      if (newStream) stopStreamTracks(newStream); // ব্যর্থ switch-এ ক্যামেরা ফাঁস নয়
      toast("Couldn't switch camera", "error");
    } finally { callSwitching = false; }
  });

  // ---------------- গ্রুপ কল (মেশ WebRTC, সর্বোচ্চ ৪ জন — batch-3 item 18, v8.25) ----------------
  // সিগন্যালিং ১-১ কলের মতোই Realtime broadcast: আমন্ত্রণ যায় প্রত্যেক
  // সদস্যের ব্যক্তিগত "calls-<id>" ইনবক্সে (gcall-invite); কলের ভেতরের সব
  // সিগন্যালিং যায় "gcall-<conversationId>" গ্রুপ চ্যানেলে। মেশ: প্রতি
  // জোড়ায় একটি RTCPeerConnection; ছোট user id-র দিক offer করে (glare নেই)।
  // ICE: শুধু Google STUN — কোনো TURN নেই (১-১ কলের মতোই সীমা)। কোনো
  // ডেটাবেস পরিবর্তন নেই — কলের অবস্থা পুরোপুরি ক্ষণস্থায়ী (ephemeral)।
  var gcall = null;        // সক্রিয় গ্রুপ কলের সব অবস্থা একটাই অবজেক্টে
  var GCALL_MAX_PEERS = 4; // নিজেসহ সর্বোচ্চ ৪ জন
  var GCALL_ALONE_MS = 15000; // আমন্ত্রিত যোগ দেওয়ার পর ১৫ সেকেন্ডে কেউ না এলে নিজে থেকে বেরিয়ে যায়

  function freshGroupCallState() {
    return {
      id: null, kind: "audio", role: "caller", state: "active",
      conversationId: null, groupName: "", peer: null,
      localStream: null, peers: {}, peerOrder: [],
      channel: null, channelReady: false, sendQueue: [],
      ringTimer: null, aloneTimer: null, timerInt: null,
      noAnswerTimer: null, joinRetryTimer: null,
      invitees: {}, memberIds: {}, switching: false,
      connectedAt: null, everConnected: false,
      muted: false, camOff: false, facingMode: "user",
    };
  }
  function gcallPeerCount() {
    return gcall ? Object.keys(gcall.peers).length + 1 : 0;
  }
  // সদস্যের ইনবক্সে একটা ইভেন্ট পাঠাই (অস্থায়ী চ্যানেল — sendBusyReply-এর ধাঁচে)
  function sendGroupCallToUser(userId, event, payload) {
    if (!isUuidLike(userId)) return;
    try {
      var ch = sb.channel("calls-" + userId);
      removeChannelSoon(ch, 2500); // SUBSCRIBED না হলেও ফাঁস নয় (B6)
      ch.subscribe(function (status) {
        if (status === "SUBSCRIBED") {
          try { ch.send({ type: "broadcast", event: event, payload: payload }); } catch (e) { /* noop */ }
        }
      });
    } catch (e) { /* noop */ }
  }

  // ---- UI ----
  function showGroupCallScreen(which) {
    $("gcallOverlay").classList.toggle("hidden", !which);
    $("gcallIncoming").classList.toggle("hidden", which !== "incoming");
    $("gcallActive").classList.toggle("hidden", which !== "active");
  }
  function paintGroupCallStatus() {
    if (!gcall) return;
    var s = $("gcallStatus");
    var n = gcallPeerCount();
    if (gcall.connectedAt) s.textContent = fmtCallDuration((Date.now() - gcall.connectedAt) / 1000) + " · " + t("in_call_count").replace("{n}", bn(n));
    else s.textContent = t("waiting_for_others");
  }
  function paintGroupCallControls() {
    if (!gcall) return;
    $("gcallMuteBtn").innerHTML = icon(gcall.muted ? "micOff" : "mic", 24);
    $("gcallMuteBtn").classList.toggle("off", !!gcall.muted);
    $("gcallCamBtn").innerHTML = icon(gcall.camOff ? "videoOff" : "videoCam", 24);
    $("gcallCamBtn").classList.toggle("off", !!gcall.camOff);
    $("gcallSwitchBtn").innerHTML = icon("switchCam", 24);
    var isVideo = gcall.kind === "video";
    $("gcallCamBtn").classList.toggle("hidden", !isVideo);
    $("gcallSwitchBtn").classList.toggle("hidden", !isVideo);
  }
  function gcallTileHtml(id, nameHtml, isLocal) {
    return '<div class="gcall-tile' + (isLocal ? " local" : "") + '" data-gcall-tile="' + esc(id) + '">' +
      '<video class="gcall-tile-video hidden" autoplay playsinline' + (isLocal ? " muted" : "") + '></video>' +
      '<div class="gcall-tile-avatar">' + esc((nameHtml || "?").replace(/<[^>]*>/g, "").trim().charAt(0).toUpperCase() || "?") + "</div>" +
      '<div class="gcall-tile-name">' + nameHtml + "</div>" +
      '<div class="gcall-tile-muted hidden">' + icon("micOff", 15) + "</div>" +
      "</div>";
  }
  // টাইল গ্রিড নতুন করে আঁকি; ভিডিও এলিমেন্ট নতুন হওয়ায় srcObject আবার বসাই
  function paintGroupCallTiles() {
    var grid = $("gcallGrid");
    if (!grid || !gcall) return;
    var c = gcall;
    var isVideo = c.kind === "video";
    var html = gcallTileHtml("me", esc(t("you_name")), true);
    c.peerOrder.forEach(function (id) {
      var p = c.peers[id];
      if (p) html += gcallTileHtml(id, nameHtml(p.profile || { name: "User" }), false);
    });
    grid.innerHTML = html;
    var lv = grid.querySelector('[data-gcall-tile="me"] video');
    if (lv && c.localStream) {
      try { lv.srcObject = c.localStream; } catch (e) { /* noop */ }
      lv.classList.toggle("hidden", !isVideo || c.camOff);
      grid.querySelector('[data-gcall-tile="me"] .gcall-tile-avatar').classList.toggle("hidden", isVideo && !c.camOff);
      grid.querySelector('[data-gcall-tile="me"] .gcall-tile-muted').classList.toggle("hidden", !c.muted);
    }
    c.peerOrder.forEach(function (id) {
      var p = c.peers[id];
      if (!p) return;
      var tile = null;
      grid.querySelectorAll("[data-gcall-tile]").forEach(function (elx) {
        if (elx.getAttribute("data-gcall-tile") === id) tile = elx;
      });
      if (!tile) return;
      var v = tile.querySelector("video");
      var showVideo = isVideo && !p.camOff && !!p.stream;
      if (v && p.stream) {
        try { v.srcObject = p.stream; } catch (e) { /* noop */ }
        if (v.play) { var vp = v.play(); if (vp && vp.catch) vp.catch(function () {}); }
      }
      if (v) v.classList.toggle("hidden", !showVideo);
      tile.querySelector(".gcall-tile-avatar").classList.toggle("hidden", showVideo);
      tile.querySelector(".gcall-tile-muted").classList.toggle("hidden", !p.muted);
    });
    var nameEl = $("gcallActiveName");
    if (nameEl) nameEl.textContent = c.groupName || t("group_chat");
    paintGroupCallStatus();
  }

  // ---- গ্রুপ চ্যানেল ----
  function joinGroupCallChannel() {
    var c = gcall;
    if (!c) return;
    try {
      var ch = sb.channel("gcall-" + c.conversationId, { config: { broadcast: { self: false } } });
      ["join", "here", "offer", "answer", "ice", "state", "leave", "full"].forEach(function (evName) {
        ch.on("broadcast", { event: "gcall-" + evName }, function (msg) {
          handleGroupCallChannelEvent(evName, (msg && msg.payload) || {});
        });
      });
      c.channel = ch;
      ch.subscribe(function (status) {
        if (status === "SUBSCRIBED" && gcall === c) {
          c.channelReady = true;
          var q = c.sendQueue || [];
          c.sendQueue = [];
          q.forEach(function (m) { try { ch.send(m); } catch (e) { /* noop */ } });
          // পুনঃসংযোগে join আবার জানাই — একবারের join হারালে মেশ হতো না
          if (c.state === "active" && c.role === "callee" && !Object.keys(c.peers).length) {
            sendToGroup("join", { callId: c.id, from: myMiniProfile(), muted: c.muted, camOff: c.camOff });
          }
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          c.channelReady = false;
        }
      });
    } catch (e) { /* চ্যানেল না হলে কল তাতে আটকায় না — আমন্ত্রণ আগেই গেছে */ }
  }
  function sendToGroup(event, payload) {
    if (!gcall) return;
    var c = gcall;
    var msg = { type: "broadcast", event: "gcall-" + event, payload: payload };
    if (c.channelReady && c.channel) { try { c.channel.send(msg); } catch (e) { /* noop */ } }
    else if (c.sendQueue.length < 100) c.sendQueue.push(msg);
  }

  // ---- শুরু করা কল ----
  async function startGroupCall(kind) {
    var g = state.chatGroup;
    if (!g || !state.me) return;
    if (call || gcall || room || callStartPending) { toast(t("group_call_busy"), "error"); return; }
    var meId = state.me.id;
    callStartPending = true;
    var members;
    try {
      // ক্যাশ করা সদস্য তালিকা নয় — সবসময় তাজা (যোগ/বাদ পড়া সদস্য, B6)
      var mr = await sb.from("conversation_members").select("user_id").eq("conversation_id", g.id);
      if (mr.error) throw mr.error;
      members = mr.data || [];
    } catch (e) {
      callStartPending = false;
      toast(t("group_call_failed"), "error");
      return;
    }
    if (!state.me || state.me.id !== meId) { callStartPending = false; return; }
    if (!members.some(function (m) { return m.user_id === meId; })) {
      callStartPending = false;
      toast(t("group_call_failed"), "error");
      return;
    }
    var others = members.filter(function (m) {
      return m.user_id !== meId && !isBlockedEither(m.user_id);
    });
    if (!others.length) { callStartPending = false; toast(t("group_call_no_members"), "error"); return; }
    var stream;
    try {
      stream = await getCallMedia(kind);
    } catch (e) {
      callStartPending = false;
      toast(kind === "video"
        ? "Couldn't access camera/microphone — check permissions"
        : "Couldn't access microphone — check permissions", "error");
      return;
    }
    callStartPending = false;
    if (call || gcall || room || !state.me || state.me.id !== meId) {
      stopStreamTracks(stream);
      return;
    }
    var c = freshGroupCallState();
    c.id = uuid();
    c.kind = kind;
    c.role = "caller";
    c.state = "active";
    c.conversationId = g.id;
    c.groupName = g.name || t("group_chat");
    c.localStream = stream;
    members.forEach(function (m) { c.memberIds[m.user_id] = true; });
    others.forEach(function (m) { c.invitees[m.user_id] = true; });
    gcall = c;
    showGroupCallScreen("active");
    paintGroupCallTiles();
    paintGroupCallControls();
    joinGroupCallChannel();
    others.forEach(function (m) {
      sendGroupCallToUser(m.user_id, "gcall-invite", {
        callId: c.id, kind: kind, groupId: g.id, groupName: c.groupName, from: myMiniProfile(),
      });
    });
    // কেউ না এলে অনির্দিষ্ট "Waiting…" নয় (B6)
    c.noAnswerTimer = setTimeout(function () {
      if (gcall === c && !Object.keys(c.peers).length) {
        toast(t("group_call_no_answer"), "error");
        leaveGroupCall();
      }
    }, 45000);
  }

  // ---- আসা কল ----
  async function onGroupCallInvite(payload) {
    var from = payload && payload.from;
    if (!from || !isUuidLike(from.id) || !payload.callId || !payload.groupId) return;
    if (from.id === state.me.id) return;
    if (gcall && gcall.id === payload.callId) return; // duplicate invite
    if (isBlockedEither(from.id)) return;
    if (call || gcall || room) {
      sendGroupCallToUser(from.id, "gcall-busy", { callId: payload.callId, from: { id: state.me.id } });
      return;
    }
    // সদস্যপদ + আসল প্রোফাইল/গ্রুপের নাম DB থেকে যাচাই (B6)
    var prof = await canonicalProfile(from.id);
    if (!prof || !state.me) return;
    var memberIds = {};
    var groupName = payload.groupName || t("group_chat");
    try {
      var mm = await sb.from("conversation_members").select("user_id").eq("conversation_id", payload.groupId);
      if (mm.error) return;
      (mm.data || []).forEach(function (m) { memberIds[m.user_id] = true; });
      if (!memberIds[state.me.id] || !memberIds[from.id]) return;
      var cv = await sb.from("conversations").select("name").eq("id", payload.groupId).maybeSingle();
      if (cv && cv.data && cv.data.name) groupName = cv.data.name;
    } catch (e) { return; }
    if (!state.me || isBlockedEither(from.id)) return;
    if (call || gcall || room) {
      sendGroupCallToUser(from.id, "gcall-busy", { callId: payload.callId, from: { id: state.me.id } });
      return;
    }
    var c = freshGroupCallState();
    c.id = payload.callId;
    c.kind = payload.kind === "video" ? "video" : "audio";
    c.role = "callee";
    c.state = "incoming";
    c.conversationId = payload.groupId;
    c.groupName = groupName;
    c.peer = prof;
    c.memberIds = memberIds;
    gcall = c;
    from = prof;
    $("gcallIncAvatar").textContent = (c.groupName || "G").trim().charAt(0).toUpperCase();
    $("gcallIncGroup").textContent = c.groupName;
    $("gcallIncFrom").textContent = t("group_call_from").replace("{name}", from.name || "");
    $("gcallIncStatus").textContent = t("group_call_incoming") + " · " + (c.kind === "video" ? "Video" : "Audio");
    showGroupCallScreen("incoming");
    startRingtone();
    if (navigator.vibrate) { try { navigator.vibrate([400, 200, 400]); } catch (e) { /* noop */ } }
    c.ringTimer = setTimeout(function () {
      // ৩০ সেকেন্ডে উত্তর না দিলে নিজে থেকে বন্ধ — লগ কলারই লিখবে
      if (gcall && gcall === c && c.state === "incoming") cleanupGroupCall();
    }, 30000);
  }
  async function acceptGroupCall() {
    if (!gcall || gcall.state !== "incoming") return;
    var c = gcall;
    stopRingtone();
    if (c.ringTimer) { clearTimeout(c.ringTimer); c.ringTimer = null; }
    c.state = "connecting"; // ডাবল-ট্যাপে দ্বিতীয়বার accept ঢোকা রোধ
    showGroupCallScreen("active"); // অপেক্ষায় End বোতাম কাজ করবে
    paintGroupCallTiles();
    paintGroupCallControls();
    var stream;
    try {
      stream = await getCallMedia(c.kind);
    } catch (e) {
      toast(c.kind === "video"
        ? "Couldn't access camera/microphone — check permissions"
        : "Couldn't access microphone — check permissions", "error");
      if (gcall === c) {
        sendGroupCallToUser(c.peer.id, "gcall-decline", { callId: c.id, from: { id: state.me.id } });
        cleanupGroupCall();
      }
      return;
    }
    if (gcall !== c) { // অপেক্ষা করতে করতে কল শেষ হয়ে গেছে
      stream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
      return;
    }
    c.localStream = stream;
    c.state = "active";
    showGroupCallScreen("active");
    paintGroupCallTiles();
    paintGroupCallControls();
    joinGroupCallChannel();
    sendToGroup("join", { callId: c.id, from: myMiniProfile(), muted: c.muted, camOff: c.camOff });
    // join হারিয়ে গেলে আবার পাঠাই যতক্ষণ কেউ না আসে (B6)
    c.joinRetryTimer = setInterval(function () {
      if (gcall !== c || Object.keys(c.peers).length) {
        if (c.joinRetryTimer) { clearInterval(c.joinRetryTimer); c.joinRetryTimer = null; }
        return;
      }
      sendToGroup("join", { callId: c.id, from: myMiniProfile(), muted: c.muted, camOff: c.camOff });
    }, 3000);
    // কলার চ্যানেলে না থাকলে (ইতিমধ্যে বেরিয়ে গেছে) ১৫ সেকেন্ড পর নিজে থেকে বেরিয়ে যাই
    c.aloneTimer = setTimeout(function () {
      if (gcall === c && Object.keys(c.peers).length === 0) {
        toast(t("group_call_no_answer"), "error");
        leaveGroupCall();
      }
    }, GCALL_ALONE_MS);
  }
  function declineGroupCall() {
    if (!gcall || (gcall.state !== "incoming" && gcall.state !== "connecting")) return;
    var c = gcall;
    sendGroupCallToUser(c.peer.id, "gcall-decline", { callId: c.id, from: { id: state.me.id } });
    cleanupGroupCall();
  }

  // ---- বেরিয়ে যাওয়া / পরিষ্কার ----
  function leaveGroupCall() {
    if (!gcall) return;
    var c = gcall;
    try { sendToGroup("leave", { callId: c.id, from: { id: state.me.id } }); } catch (e) { /* noop */ }
    // এখনো রিং হওয়া আমন্ত্রিতদের cancel — নইলে কলার ছাড়াই কল গড়ে ওঠে (B6)
    if (c.role === "caller") {
      Object.keys(c.invitees || {}).forEach(function (uid) {
        if (!c.peers[uid]) sendGroupCallToUser(uid, "gcall-cancel", { callId: c.id, from: { id: state.me.id } });
      });
    }
    // লগ শুধু কলারই লেখে (ডুপ্লিকেট এড়াতে) — গ্রুপ চ্যাটে সিস্টেম সারি হিসেবে দেখায়
    if (c.role === "caller") {
      if (c.everConnected && c.connectedAt) logGroupCallMessage(c.conversationId, c.kind, "ended " + fmtCallDuration((Date.now() - c.connectedAt) / 1000));
      else if (!c.everConnected) logGroupCallMessage(c.conversationId, c.kind, "missed");
    }
    cleanupGroupCall();
  }
  function cleanupGroupCall() {
    stopRingtone();
    if (!gcall) { showGroupCallScreen(null); return; }
    var c = gcall;
    gcall = null;
    if (c.ringTimer) clearTimeout(c.ringTimer);
    if (c.aloneTimer) clearTimeout(c.aloneTimer);
    if (c.noAnswerTimer) clearTimeout(c.noAnswerTimer);
    if (c.joinRetryTimer) clearInterval(c.joinRetryTimer);
    if (c.timerInt) clearInterval(c.timerInt);
    Object.keys(c.peers).forEach(function (id) { gcallClosePeer(c, id); });
    if (c.channel) {
      if (!c.channelReady || (c.sendQueue && c.sendQueue.length)) removeChannelSoon(c.channel, 2500);
      else { try { sb.removeChannel(c.channel); } catch (e) { /* noop */ } }
    }
    if (c.localStream) {
      c.localStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) { /* noop */ } });
    }
    var grid = $("gcallGrid");
    if (grid) grid.innerHTML = ""; // বেরিয়ে গেলে পুরোনো টাইল না থাকে
    showGroupCallScreen(null);
  }
  async function logGroupCallMessage(conversationId, kind, outcome) {
    if (!state.me) return;
    try {
      var ins = await sb.from("messages").insert({
        sender_id: state.me.id, conversation_id: conversationId, content: "",
        call_info: kind + ":" + outcome,
      });
      if (ins.error) throw ins.error;
      if (state.chatGroup && state.chatGroup.id === conversationId) {
        lastChatIds = "";
        loadChatMessages(true);
      }
      loadConversations();
    } catch (e) { /* রেকর্ড না লেখা গেলে কল তাতে আটকায় না */ }
  }

  // ---- পিয়ার ব্যবস্থাপনা (মেশ) ----
  function gcallAddPeer(profile, muted, camOff) {
    var c = gcall;
    if (!c || !profile || !isUuidLike(profile.id) || profile.id === state.me.id) return null;
    if (isBlockedEither(profile.id)) return null;
    if (c.memberIds && Object.keys(c.memberIds).length && !c.memberIds[profile.id]) return null;
    if (!c.peers[profile.id]) {
      c.peers[profile.id] = {
        profile: profile, pc: null, stream: null,
        muted: !!muted, camOff: !!camOff, connected: false, iceQueue: [],
        disconnectTimer: null,
      };
      c.peerOrder.push(profile.id);
      // টাইলের পরিচয় DB প্রোফাইল দিয়ে বদলাই (payload জাল নয়)
      canonicalProfile(profile.id).then(function (prof) {
        if (gcall === c && prof && c.peers[profile.id]) {
          c.peers[profile.id].profile = prof;
          paintGroupCallTiles();
        }
      });
    } else if (muted !== undefined) {
      c.peers[profile.id].muted = !!muted;
      c.peers[profile.id].camOff = !!camOff;
    }
    paintGroupCallTiles();
    return c.peers[profile.id];
  }
  function gcallRemovePeer(peerId) {
    var c = gcall;
    if (!c || !c.peers[peerId]) return;
    gcallClosePeer(c, peerId);
    delete c.peers[peerId];
    c.peerOrder = c.peerOrder.filter(function (id) { return id !== peerId; });
    paintGroupCallTiles();
    // শেষ পিয়ার চলে গেলে অনির্দিষ্ট একা বসে থাকা নয় (B6)
    if (!Object.keys(c.peers).length && c.state === "active" && !c.aloneTimer) {
      c.aloneTimer = setTimeout(function () {
        if (gcall === c && !Object.keys(c.peers).length) leaveGroupCall();
      }, GCALL_ALONE_MS);
    }
  }
  function gcallClosePeer(c, peerId) {
    var p = c.peers[peerId];
    if (!p) return;
    if (p.disconnectTimer) { clearTimeout(p.disconnectTimer); p.disconnectTimer = null; }
    if (p.pc) {
      try {
        p.pc.onicecandidate = null; p.pc.ontrack = null;
        p.pc.oniceconnectionstatechange = null; p.pc.close();
      } catch (e) { /* noop */ }
      p.pc = null;
    }
    p.stream = null;
  }
  function onGroupCallPeerConnected() {
    if (!gcall) return;
    gcall.everConnected = true;
    if (!gcall.connectedAt) {
      gcall.connectedAt = Date.now();
      if (gcall.timerInt) clearInterval(gcall.timerInt);
      gcall.timerInt = setInterval(paintGroupCallStatus, 500);
    }
    paintGroupCallStatus();
  }
  // মেশে ভিডিও বিটরেট কম রাখি (১-১-এ ২.৫ Mbps; ৩ জন পিয়ারে মোট বোঝা কমাতে ১ Mbps)
  function gcallCapVideoBitrate(pc) {
    if (!gcall || !pc || gcall.kind !== "video") return;
    try {
      pc.getSenders().forEach(function (sender) {
        if (!sender.track || sender.track.kind !== "video" || !sender.setParameters) return;
        var params = sender.getParameters() || {};
        if (!params.encodings || !params.encodings.length) params.encodings = [{}];
        params.encodings[0].maxBitrate = 1000000;
        var pr = sender.setParameters(params);
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      });
    } catch (e) { /* noop */ }
  }
  function gcallCreatePeerConnection(peerId) {
    var c = gcall;
    if (!c) return null;
    var peer = c.peers[peerId];
    if (!peer) return null;
    var pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
      ] });
    } catch (e) { return null; }
    peer.pc = pc;
    if (c.localStream) {
      c.localStream.getTracks().forEach(function (t) { pc.addTrack(t, c.localStream); });
    }
    pc.onicecandidate = function (e) {
      if (e.candidate && gcall === c) {
        sendToGroup("ice", { callId: c.id, from: { id: state.me.id }, to: peerId, candidate: e.candidate.toJSON() });
      }
    };
    pc.ontrack = function (e) {
      if (gcall !== c) return;
      var p = c.peers[peerId];
      if (!p) return;
      if (e.streams && e.streams[0]) p.stream = e.streams[0];
      else if (typeof MediaStream !== "undefined") {
        if (!p.stream) p.stream = new MediaStream();
        p.stream.addTrack(e.track);
      }
      paintGroupCallTiles();
    };
    pc.oniceconnectionstatechange = function () {
      if (gcall !== c) return;
      var p = c.peers[peerId];
      if (!p) return;
      var s = pc.iceConnectionState;
      if (s === "connected" || s === "completed") {
        p.connected = true;
        if (p.disconnectTimer) { clearTimeout(p.disconnectTimer); p.disconnectTimer = null; }
        onGroupCallPeerConnected();
        gcallCapVideoBitrate(pc);
      } else if (s === "disconnected" || s === "failed" || s === "closed") {
        p.connected = false;
        paintGroupCallStatus();
        // ক্র্যাশ/নেট-হারানো পিয়ার চিরদিনের ভূত টাইল নয় (B6)
        if (!p.disconnectTimer) {
          p.disconnectTimer = setTimeout(function () {
            if (gcall === c && c.peers[peerId] === p) gcallRemovePeer(peerId);
          }, s === "closed" ? 1000 : 8000);
        }
      }
    };
    return pc;
  }
  function gcallFlushIce(peer) {
    if (!gcall || !peer.pc) return;
    var q = peer.iceQueue || [];
    peer.iceQueue = [];
    q.forEach(function (cand) {
      try {
        var pr = peer.pc.addIceCandidate(new RTCIceCandidate(cand));
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      } catch (e) { /* noop */ }
    });
  }
  async function gcallMakeOffer(peerId) {
    var c = gcall;
    if (!c) return;
    var peer = c.peers[peerId];
    if (!peer || peer.pc) return; // ইতিমধ্যে offer চলছে/হয়েছে — দ্বিতীয় offer নয়
    var pc = gcallCreatePeerConnection(peerId);
    if (!pc) return;
    try {
      var offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (gcall !== c || c.peers[peerId] !== peer) return;
      sendToGroup("offer", { callId: c.id, from: { id: state.me.id }, to: peerId, sdp: { type: offer.type, sdp: offer.sdp } });
    } catch (e) {
      // ব্যর্থ PC আটকে থাকলে জোড়া চিরদিন মৃত — সরিয়ে আবার চেষ্টার পথ রাখি
      if (c.peers[peerId] === peer && peer.pc === pc) { try { pc.close(); } catch (e2) { /* noop */ } peer.pc = null; }
    }
  }
  async function gcallHandleOffer(payload) {
    var c = gcall;
    if (!c || !payload.from || !isUuidLike(payload.from.id) || !payload.sdp) return;
    if (!c.peers[payload.from.id] && gcallPeerCount() >= GCALL_MAX_PEERS) {
      sendToGroup("full", { callId: c.id, to: payload.from.id }); // সরাসরি offer-এও cap (B6)
      return;
    }
    var peer = gcallAddPeer(payload.from); // join/here আগেই আসার কথা; না এলে এখানেই টাইল যোগ হয়
    if (!peer) return;
    if (!peer.pc) gcallCreatePeerConnection(payload.from.id);
    if (!peer.pc) return;
    try {
      // glare: নিজের offer চলমান থাকলে rollback করে দূরেরটা নিই
      if (peer.pc.signalingState === "have-local-offer" && peer.pc.setLocalDescription) {
        try { await peer.pc.setLocalDescription({ type: "rollback" }); } catch (e) { /* noop */ }
      }
      await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      gcallFlushIce(peer);
      var answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      if (gcall !== c || c.peers[payload.from.id] !== peer) return;
      sendToGroup("answer", { callId: c.id, from: { id: state.me.id }, to: payload.from.id, sdp: { type: answer.type, sdp: answer.sdp } });
    } catch (e) {
      if (c.peers[payload.from.id] === peer && peer.pc) {
        try { peer.pc.close(); } catch (e2) { /* noop */ }
        peer.pc = null;
      }
    }
  }
  async function gcallHandleAnswer(payload) {
    var c = gcall;
    if (!c || !payload.from || !payload.sdp) return;
    var peer = c.peers[payload.from.id];
    if (!peer || !peer.pc) return;
    if (peer.pc.signalingState && peer.pc.signalingState !== "have-local-offer") return;
    try {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      gcallFlushIce(peer);
    } catch (e) { /* noop */ }
  }
  function gcallHandleIce(payload) {
    var c = gcall;
    if (!c || !payload.from || !payload.candidate) return;
    var peer = c.peers[payload.from.id];
    if (!peer) return;
    if (peer.pc && peer.pc.remoteDescription) {
      try {
        var pr = peer.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      } catch (e) { /* noop */ }
    } else if (peer.iceQueue.length < 100) {
      peer.iceQueue.push(payload.candidate);
    }
  }

  // ---- ইনবক্স ইভেন্ট (আমন্ত্রণ/ব্যস্ত/প্রত্যাখ্যান) ----
  function handleGroupCallInboxEvent(event, payload) {
    if (!state.me || !payload) return;
    if (event === "gcall-invite") { onGroupCallInvite(payload); return; }
    if (event === "gcall-cancel") {
      if (gcall && payload.callId === gcall.id && gcall.state !== "active") cleanupGroupCall();
      return;
    }
    // busy/decline ট্র্যাক করি: সবাই না বললে ৪৫ সেকেন্ড অপেক্ষা নয় (B6)
    if ((event === "gcall-busy" || event === "gcall-decline") && gcall
        && payload.callId === gcall.id && gcall.role === "caller") {
      var uid = payload.from && payload.from.id;
      if (uid && gcall.invitees[uid]) delete gcall.invitees[uid];
      if (!Object.keys(gcall.invitees).length && !Object.keys(gcall.peers).length) {
        toast(t("group_call_no_answer"), "error");
        leaveGroupCall();
      }
    }
  }
  // ---- গ্রুপ চ্যানেলের ইভেন্ট বণ্টন ----
  function handleGroupCallChannelEvent(event, payload) {
    var c = gcall;
    if (!c || !payload || payload.callId !== c.id) return;
    if (event === "join") {
      var from = payload.from;
      if (!from || !from.id || from.id === state.me.id) return;
      if (gcallPeerCount() >= GCALL_MAX_PEERS && !c.peers[from.id]) {
        sendToGroup("full", { callId: c.id, to: from.id });
        return;
      }
      if (!gcallAddPeer(from, payload.muted, payload.camOff)) return;
      if (c.invitees[from.id]) delete c.invitees[from.id];
      if (c.noAnswerTimer) { clearTimeout(c.noAnswerTimer); c.noAnswerTimer = null; }
      sendToGroup("here", { callId: c.id, from: myMiniProfile(), muted: c.muted, camOff: c.camOff });
      if (state.me.id < from.id) gcallMakeOffer(from.id);
      if (c.aloneTimer) { clearTimeout(c.aloneTimer); c.aloneTimer = null; }
    } else if (event === "here") {
      var hereFrom = payload.from;
      if (!hereFrom || !hereFrom.id || hereFrom.id === state.me.id) return;
      if (!c.peers[hereFrom.id]) {
        if (gcallPeerCount() >= GCALL_MAX_PEERS) return; // পূর্ণ — টাইল যোগ নয়, offer নয়
        if (!gcallAddPeer(hereFrom, payload.muted, payload.camOff)) return;
      } else {
        c.peers[hereFrom.id].muted = !!payload.muted;
        c.peers[hereFrom.id].camOff = !!payload.camOff;
      }
      if (c.invitees[hereFrom.id]) delete c.invitees[hereFrom.id];
      if (c.noAnswerTimer) { clearTimeout(c.noAnswerTimer); c.noAnswerTimer = null; }
      if (state.me.id < hereFrom.id) gcallMakeOffer(hereFrom.id);
      if (c.aloneTimer) { clearTimeout(c.aloneTimer); c.aloneTimer = null; }
    } else if (event === "leave") {
      if (payload.from && payload.from.id && payload.from.id !== state.me.id) gcallRemovePeer(payload.from.id);
    } else if (event === "full") {
      if (payload.to === state.me.id) {
        toast(t("group_call_full"), "error");
        leaveGroupCall();
      }
    } else if (event === "state") {
      var sp = payload.from;
      if (sp && sp.id && c.peers[sp.id]) {
        c.peers[sp.id].muted = !!payload.muted;
        c.peers[sp.id].camOff = !!payload.camOff;
        paintGroupCallTiles();
      }
    } else if (event === "offer") {
      if (payload.to === state.me.id) gcallHandleOffer(payload);
    } else if (event === "answer") {
      if (payload.to === state.me.id) gcallHandleAnswer(payload);
    } else if (event === "ice") {
      if (payload.to === state.me.id) gcallHandleIce(payload);
    }
  }

  // ---- গ্রুপ কল কন্ট্রোল ----
  function gcallSendState() {
    if (!gcall) return;
    sendToGroup("state", { callId: gcall.id, from: { id: state.me.id }, muted: gcall.muted, camOff: gcall.camOff });
  }
  $("gcallAcceptBtn").addEventListener("click", function () { acceptGroupCall(); });
  $("gcallDeclineBtn").addEventListener("click", function () { declineGroupCall(); });
  $("gcallEndBtn").addEventListener("click", function () { leaveGroupCall(); });
  $("gcallMuteBtn").addEventListener("click", function () {
    if (!gcall || !gcall.localStream) return;
    gcall.muted = !gcall.muted;
    gcall.localStream.getAudioTracks().forEach(function (t) { t.enabled = !gcall.muted; });
    gcallSendState();
    paintGroupCallControls();
    paintGroupCallTiles();
  });
  $("gcallCamBtn").addEventListener("click", function () {
    if (!gcall || !gcall.localStream) return;
    gcall.camOff = !gcall.camOff;
    gcall.localStream.getVideoTracks().forEach(function (t) { t.enabled = !gcall.camOff; });
    gcallSendState();
    paintGroupCallControls();
    paintGroupCallTiles();
  });
  $("gcallSwitchBtn").addEventListener("click", async function () {
    if (!gcall || gcall.kind !== "video" || !gcall.localStream || gcall.switching) return;
    var c = gcall;
    c.switching = true;
    var newStream = null;
    var next = c.facingMode === "user" ? "environment" : "user";
    try {
      var stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30 },
          facingMode: next,
        },
      });
      newStream = stream;
      if (gcall !== c) { stopStreamTracks(stream); return; }
      var newTrack = stream.getVideoTracks()[0];
      if (!newTrack) { stopStreamTracks(stream); return; }
      var replacements = [];
      Object.keys(c.peers).forEach(function (id) {
        var pc = c.peers[id].pc;
        if (!pc) return;
        pc.getSenders().forEach(function (s) {
          if (s.track && s.track.kind === "video" && s.replaceTrack) replacements.push(s.replaceTrack(newTrack));
        });
      });
      await Promise.allSettled(replacements);
      if (gcall !== c) { stopStreamTracks(stream); return; }
      var old = c.localStream.getVideoTracks()[0];
      if (old) { c.localStream.removeTrack(old); try { old.stop(); } catch (e) { /* noop */ } }
      c.localStream.addTrack(newTrack);
      newTrack.enabled = !c.camOff;
      paintGroupCallTiles();
      c.facingMode = next;
      newStream = null;
    } catch (e) {
      if (newStream) stopStreamTracks(newStream);
      toast("Couldn't switch camera", "error");
    } finally { c.switching = false; }
  });

  // ---------------- লাইভ অডিও রুম (batch-3 item 19, v8.26) ----------------
  // হোস্ট + সর্বোচ্চ ৮ জন স্পিকার কথা বলেন, বাকিরা শোনেন। উপস্থিতি
  // audio_rooms + audio_room_participants টেবিলে (migration v42) — যোগদান/
  // ভূমিকা/শেষ করা SERVER-যাচাইসহ RPC-তে। অডিও গ্রুপ কলের ধাঁচে WebRTC
  // মেশে চলে ("room-<id>" চ্যানেল, অডিও-শুধু, ছোট user id offer করে)।
  // শ্রোতারাও মেশে থাকে (পিয়ার সংযোগ আছে, মাইক ট্র্যাক নেই) — তাই
  // স্পিকার হলে সঙ্গে সঙ্গে তাঁদের অডিও পৌঁছায়। হোস্ট চলে গেলে রুম শেষ
  // হয় (উপস্থিতি-ভিত্তিক — লাইভ রুমের হোস্ট ছাড়া অস্তিত্ব নেই)।
  var room = null;               // সক্রিয় রুমের সব অবস্থা একটাই অবজেক্টে
  var ROOM_MAX_SPEAKERS = 8;     // হোস্টসহ সর্বোচ্চ ৮ জন স্পিকার
  var ROOM_POLL_MS = 4000;       // তালিকা/রোস্টার পোলিং (Realtime-এর ব্যাকআপ)
  var roomSeq = 0;               // লোড রেস থেকে বাঁচতে ক্রমিক
  var roomListSeq = 0;
  var roomLoadingRid = null;
  var lastRoomCleanupAt = 0;
  var roomListChannel = null;    // তালিকার Realtime চ্যানেল
  var roomListTimer = null;      // তালিকার পোলিং
  var roomProfiles = {};         // রুমের অংশগ্রহণকারীদের প্রোফাইল (id → profile)

  function freshRoomState() {
    return {
      id: null, title: "", hostId: null, role: "listener",
      localStream: null, peers: {}, peerOrder: [],
      roster: [], // [{user_id, role, joined_at}] — DB-ই সত্য
      channel: null, channelReady: false, sendQueue: [],
      dbChannel: null, pollTimer: null, speakTimer: null, heartbeatTimer: null,
      audioCtx: null, analysers: {}, joined: false, roleGen: 0, roleBusy: false,
      lastPaintKey: "",
      muted: false, connectedAt: null, everConnected: false,
    };
  }
  function roomProfileOf(uid) {
    return roomProfiles[uid] || { id: uid, name: "User", username: "", avatar_url: null };
  }
  function roomRoleOf(uid) {
    if (!room) return null;
    for (var i = 0; i < room.roster.length; i++) {
      if (room.roster[i].user_id === uid) return room.roster[i].role;
    }
    return null;
  }
  function roomSpeakerCount() {
    if (!room) return 0;
    var n = 0;
    room.roster.forEach(function (p) { if (p.role === "host" || p.role === "speaker") n++; });
    return n;
  }
  function roomIsSpeaker() {
    return !!room && (room.role === "host" || room.role === "speaker");
  }

  // ---- রুমের তালিকা ----
  function stopRoomsListLive() {
    if (roomListTimer) { clearInterval(roomListTimer); roomListTimer = null; }
    if (roomListChannel) {
      try { sb.removeChannel(roomListChannel); } catch (e) { /* noop */ }
      roomListChannel = null;
    }
  }
  function startRoomsListLive() {
    if (roomListChannel || roomListTimer) return; // প্রতি পোলে চ্যানেল ভাঙা-গড়া নয়

    try {
      roomListChannel = sb.channel("rooms-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "audio_rooms" },
          function () { if (state.page === "rooms") loadRoomsLobby(); })
        .on("postgres_changes", { event: "*", schema: "public", table: "audio_room_participants" },
          function () { if (state.page === "rooms") loadRoomsLobby(); })
        .subscribe();
    } catch (e) { /* Realtime না চললেও পোলিং আছে */ }
    roomListTimer = setInterval(function () {
      if (state.page === "rooms") loadRoomsLobby();
    }, ROOM_POLL_MS + 1000);
  }
  async function loadRoomsLobby() {
    var seq = ++roomListSeq;
    var list = $("roomsList");
    if (!list.children.length) {
      $("roomsEmpty").classList.add("hidden");
      $("roomsLoading").classList.remove("hidden");
    }
    try {
      // ভূত রুম (হোস্ট ট্যাব বন্ধ) সার্ভারে পরিষ্কার — মাঝে মাঝে (v53)
      if (Date.now() - lastRoomCleanupAt > 60000) {
        lastRoomCleanupAt = Date.now();
        try { var cl = sb.rpc("room_cleanup_stale"); if (cl && cl.then) await cl; } catch (e) { /* noop */ }
      }
      var r = await sb.from("audio_rooms").select("*").eq("status", "live")
        .order("created_at", { ascending: false }).limit(50);
      if (r.error) throw r.error;
      var rooms = r.data || [];
      var ids = [];
      rooms.forEach(function (rm) { ids.push(rm.host_id); });
      var parts = [];
      if (rooms.length) {
        var pr = await sb.from("audio_room_participants").select("room_id, user_id, role")
          .in("room_id", rooms.map(function (rm) { return rm.id; }));
        if (!pr.error) parts = pr.data || [];
        parts.forEach(function (p) { ids.push(p.user_id); });
      }
      var profiles = await fetchProfilesByIds(ids);
      if (seq !== roomListSeq) return;
      list.innerHTML = "";
      var counts = {};
      parts.forEach(function (p) {
        counts[p.room_id] = counts[p.room_id] || { speakers: 0, listeners: 0 };
        if (p.role === "host" || p.role === "speaker") counts[p.room_id].speakers++;
        else counts[p.room_id].listeners++;
      });
      var mine = {};
      parts.forEach(function (p) { if (p.user_id === state.me.id) mine[p.room_id] = true; });
      $("roomsLoading").classList.add("hidden");
      rooms.forEach(function (rm) {
        list.appendChild(roomLobbyRow(rm, profiles[rm.host_id], counts[rm.id] || { speakers: 0, listeners: 0 }, !!mine[rm.id]));
      });
      $("roomsEmpty").classList.toggle("hidden", rooms.length > 0);
      startRoomsListLive();
    } catch (e) {
      $("roomsLoading").classList.add("hidden");
      startRoomsListLive(); // প্রথম লোড ব্যর্থ হলেও পোলিং চলবে
      toast("Couldn't load audio rooms: " + errMsg(e), "error");
    }
  }
  function roomLobbyRow(rm, host, counts, mine) {
    var row = el("div", "room-row");
    row.innerHTML =
      '<span class="room-live-badge">' + esc(t("live_now")) + "</span>" +
      '<span class="room-info"><b>' + esc(rm.title || "") + "</b><br>" +
      '<span class="room-sub">' + nameHtml(host || { name: "User" }) + " · " +
      bn(counts.speakers) + " " + esc(t("speakers_label")) + " · " +
      bn(counts.listeners) + " " + esc(t("listeners_label")) + "</span></span>";
    var btn = el("button", "btn " + (mine ? "btn-light" : "btn-primary"), t(mine ? "open_game" : "join_game"));
    btn.addEventListener("click", function () { navTo("room", rm.id); });
    row.appendChild(btn);
    return row;
  }
  // রুম তৈরি — মোডাল থেকে নাম নিয়ে সারি বানাই, তারপর নিজে host হিসেবে ঢুকি
  function openRoomCreateModal() {
    $("roomTitleInput").value = "";
    $("roomCreateModal").classList.remove("hidden");
    setTimeout(function () { try { $("roomTitleInput").focus(); } catch (e) { /* noop */ } }, 50);
  }
  function closeRoomCreateModal() { $("roomCreateModal").classList.add("hidden"); }
  $("roomsCreateBtn").addEventListener("click", function () { openRoomCreateModal(); });
  $("roomCreateClose").addEventListener("click", function () { closeRoomCreateModal(); });
  $("roomCreateCancel").addEventListener("click", function () { closeRoomCreateModal(); });
  $("roomCreateModal").addEventListener("click", function (ev) {
    if (ev.target === this) closeRoomCreateModal();
  });
  $("roomTitleInput").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") { ev.preventDefault(); $("roomCreateSubmit").click(); }
  });
  $("roomCreateSubmit").addEventListener("click", async function () {
    var title = $("roomTitleInput").value.trim();
    if (!title) { toast(t("room_title_required"), "error"); return; }
    if (call || gcall || room) { toast(t("group_call_busy"), "error"); return; }
    var btn = this; btn.disabled = true;
    try {
      try { var cl2 = sb.rpc("room_cleanup_stale"); if (cl2 && cl2.then) await cl2; } catch (e) { /* noop */ }
      var ins = await sb.from("audio_rooms").insert({
        host_id: state.me.id, title: title.slice(0, 80), status: "live",
      }).select("*").single();
      if (ins.error) throw ins.error;
      if (!ins.data || !ins.data.id) throw new Error("Room was not created");
      closeRoomCreateModal();
      toast(t("room_created"));
      navTo("room", ins.data.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally { btn.disabled = false; }
  });

  // ---- রুমে ঢোকা ----
  function abandonRoomJoin(rid, role) {
    // join-এর পর মাঝপথে সরে গেলে DB সারি ফেলে যাই না (B6)
    try {
      if (role === "host") {
        var r = sb.rpc("room_end", { p_room_id: rid });
        if (r && r.then) r.then(function () {}, function () {});
      } else if (state.me) {
        var del = sb.from("audio_room_participants").delete()
          .eq("room_id", rid).eq("user_id", state.me.id);
        if (del && del.then) del.then(function () {}, function () {});
      }
    } catch (e) { /* noop */ }
  }
  async function loadRoom(rid) {
    if (room && room.id === rid) { paintRoom(); return; } // একই রুমে আবার ঢোকা = আগের সেশন ফাঁস নয়
    if (roomLoadingRid === rid) return;
    // অন্য রুমে থাকলে আগেরটা ছাড়ি (হোস্ট হলে সেটা শেষ হয়)
    if (room && room.id !== rid) leaveRoom({ silent: true });
    roomLoadingRid = rid;
    var seq = ++roomSeq;
    $("roomLoading").classList.remove("hidden");
    $("roomEmpty").classList.add("hidden");
    $("roomView").classList.add("hidden");
    if (!rid) { roomLoadingRid = null; navTo("rooms"); return; }
    if (call || gcall) { roomLoadingRid = null; toast(t("group_call_busy"), "error"); navTo("rooms"); return; }
    try {
      var r = await sb.from("audio_rooms").select("*").eq("id", rid).maybeSingle();
      if (r.error) throw r.error;
      if (seq !== roomSeq || state.page !== "room") { roomLoadingRid = null; return; }
      if (!r.data) {
        roomLoadingRid = null;
        $("roomLoading").classList.add("hidden");
        $("roomEmptyText").textContent = t("room_not_found");
        $("roomEmpty").classList.remove("hidden");
        return;
      }
      if (r.data.status !== "live") {
        roomLoadingRid = null;
        $("roomLoading").classList.add("hidden");
        $("roomEmptyText").textContent = t("room_ended");
        $("roomEmpty").classList.remove("hidden");
        return;
      }
      var j = await sb.rpc("room_join", { p_room_id: rid });
      if (j.error) throw j.error;
      if (!j.data || j.data.ok !== true) {
        roomLoadingRid = null;
        if (j.data && j.data.error === "room_ended") toast(t("room_ended"), "error");
        else toast(t("room_not_found"), "error");
        navTo("rooms");
        return;
      }
      if (seq !== roomSeq || state.page !== "room" || call || gcall) {
        roomLoadingRid = null;
        abandonRoomJoin(rid, j.data.role);
        return;
      }
      var c = freshRoomState();
      c.id = rid;
      c.title = r.data.title || "";
      c.hostId = r.data.host_id;
      c.role = j.data.role || "listener";
      room = c;
      // স্পিকার/হোস্ট হলে মাইক নিই; না পেলেও রুমে থাকি (শ্রোতা হিসেবে)
      if (roomIsSpeaker()) {
        try {
          c.localStream = await getCallMedia("audio");
        } catch (e) {
          toast("Couldn't access microphone — check permissions", "error");
        }
        if (seq !== roomSeq || state.page !== "room" || room !== c) {
          if (c.localStream) stopStreamTracks(c.localStream);
          roomLoadingRid = null;
          abandonRoomJoin(rid, c.role);
          return;
        }
      }
      await roomReloadRoster(rid, seq);
      if (seq !== roomSeq || state.page !== "room" || room !== c) {
        roomLoadingRid = null;
        abandonRoomJoin(rid, c.role);
        return;
      }
      c.joined = true;
      roomLoadingRid = null;
      $("roomLoading").classList.add("hidden");
      $("roomView").classList.remove("hidden");
      paintRoom();
      joinRoomChannel();
      startRoomLive(rid);
      roomSendToChannel("join", { roomId: rid, from: myMiniProfile(), role: c.role, muted: c.muted });
      roomEnsurePeerConnections();
      toast(t("room_joined"));
    } catch (e) {
      roomLoadingRid = null;
      $("roomLoading").classList.add("hidden");
      $("roomEmptyText").textContent = t("room_not_found");
      $("roomEmpty").classList.remove("hidden");
      toast(errMsg(e), "error");
    }
  }
  // রোস্টার DB থেকে তাজা করি — ভূমিকা/যোগদান/প্রস্থানের একমাত্র সত্য
  async function roomReloadRoster(rid, seq) {
    if (!room || room.id !== rid) return;
    var c = room;
    try {
      var rr = await sb.from("audio_rooms").select("*").eq("id", rid).maybeSingle();
      if (room !== c) return;
      if (!rr.error && rr.data) {
        c.title = rr.data.title || c.title;
        c.hostId = rr.data.host_id;
        // broadcast মিস হলেও DB বললে রুম শেষ — মাইকসহ বেরিয়ে যাই (B6)
        if (rr.data.status !== "live" && c.joined) {
          toast(t("room_ended"));
          cleanupRoom();
          navTo("rooms");
          return;
        }
      }
      var pr = await sb.from("audio_room_participants").select("room_id, user_id, role, joined_at")
        .eq("room_id", rid).order("joined_at", { ascending: true });
      if (pr.error) throw pr.error;
      if (seq !== undefined && seq !== roomSeq) return;
      if (room !== c) return;
      c.roster = pr.data || [];
      var ids = c.roster.map(function (p) { return p.user_id; });
      roomProfiles = await fetchProfilesByIds(ids);
      if (room !== c) return;
      // কিক/সরানো হলে নিজে থেকে বেরিয়ে যাই
      if (c.joined && state.me && roomRoleOf(state.me.id) === null) {
        toast(t("room_left"));
        cleanupRoom();
        navTo("rooms");
        return;
      }
      // DB ভূমিকার সঙ্গে স্থানীয় ভূমিকা মেলাই (missed promote/demote)
      if (c.joined && state.me) {
        var dbRole = roomRoleOf(state.me.id);
        if (dbRole && dbRole !== c.role) {
          if (dbRole === "listener" && roomIsSpeaker()) becomeRoomListener();
          else if (dbRole !== "listener" && !roomIsSpeaker()) { c.role = dbRole; becomeRoomSpeaker(); }
          else c.role = dbRole;
        }
      }
      Object.keys(c.peers).forEach(function (pid) {
        if (roomRoleOf(pid) === null || isBlockedEither(pid)) roomRemovePeer(pid);
      });
      if (c.joined) roomEnsurePeerConnections();
      paintRoom();
    } catch (e) { /* পোলিং ব্যর্থ হলে চুপচাপ পরের বার চেষ্টা */ }
  }
  // শুধু স্পিকারদের সঙ্গে সংযোগ — শ্রোতা-শ্রোতা মেশ নয় (O(n²) কমে, B6)
  function roomEnsurePeerConnections() {
    var c = room;
    if (!c || !state.me) return;
    c.roster.forEach(function (p) {
      if (p.user_id === state.me.id || isBlockedEither(p.user_id)) return;
      var peerIsSpeaker = p.role === "host" || p.role === "speaker";
      if (!roomIsSpeaker() && !peerIsSpeaker) return;
      var peer = roomAddPeer(roomProfileOf(p.user_id));
      if (peer && state.me.id < p.user_id) roomMakeOffer(p.user_id, false);
    });
  }
  function startRoomLive(rid) {
    if (!room || room.id !== rid) return;
    try {
      room.dbChannel = sb.channel("roomdb-" + rid)
        .on("postgres_changes",
          { event: "*", schema: "public", table: "audio_room_participants", filter: "room_id=eq." + rid },
          function () { roomReloadRoster(rid); })
        .on("postgres_changes",
          { event: "UPDATE", schema: "public", table: "audio_rooms", filter: "id=eq." + rid },
          function () { roomReloadRoster(rid); })
        .subscribe();
    } catch (e) { /* Realtime না চললেও পোলিং আছে */ }
    room.pollTimer = setInterval(function () {
      if (room && room.id === rid && state.page === "room") roomReloadRoster(rid);
    }, ROOM_POLL_MS);
    room.speakTimer = setInterval(roomSpeakingTick, 400);
    // heartbeat: ট্যাব বন্ধ/ক্র্যাশ হলে সার্ভার stale ধরে পরিষ্কার করবে (v53)
    var beat = function () {
      try { var hb = sb.rpc("room_heartbeat", { p_room_id: rid }); if (hb && hb.then) hb.then(function () {}, function () {}); } catch (e) { /* noop */ }
    };
    beat();
    room.heartbeatTimer = setInterval(beat, 20000);
  }
  function stopRoomLive() {
    if (!room) return;
    if (room.pollTimer) { clearInterval(room.pollTimer); room.pollTimer = null; }
    if (room.speakTimer) { clearInterval(room.speakTimer); room.speakTimer = null; }
    if (room.heartbeatTimer) { clearInterval(room.heartbeatTimer); room.heartbeatTimer = null; }
    if (room.dbChannel) {
      try { sb.removeChannel(room.dbChannel); } catch (e) { /* noop */ }
      room.dbChannel = null;
    }
  }

  // ---- রুমের ভিউ আঁকা ----
  function roomTileHtml(id, profile, role, isLocal) {
    var roleKey = role === "host" ? "host_label" : "speaker_label";
    return '<div class="room-tile' + (isLocal ? " local" : "") + '" data-room-tile="' + esc(id) + '">' +
      '<audio class="room-remote-audio hidden" autoplay playsinline></audio>' +
      '<div class="room-tile-avatar">' + esc((profile.name || "?").trim().charAt(0).toUpperCase() || "?") + "</div>" +
      '<div class="room-tile-name">' + nameHtml(profile) + "</div>" +
      '<div class="room-tile-role">' + esc(t(roleKey)) + "</div>" +
      '<div class="room-tile-muted hidden">' + icon("micOff", 15) + "</div>" +
      "</div>";
  }
  function paintRoom() {
    if (!room) return;
    var c = room;
    // প্রতি ৪ সেকেন্ডের পোলে অডিও এলিমেন্ট ভেঙে গড়া নয় — বদল হলেই আঁকি
    var paintKey = JSON.stringify([
      c.title, c.hostId, c.role, c.muted, !!c.localStream,
      c.roster.map(function (p) { return p.user_id + ":" + p.role; }),
      Object.keys(c.peers).sort().map(function (id) {
        return id + ":" + (c.peers[id].muted ? 1 : 0) + ":" + (c.peers[id].stream ? 1 : 0);
      }),
    ]);
    if (paintKey === c.lastPaintKey && $("roomSpeakers").children.length) {
      paintRoomControls();
      return;
    }
    c.lastPaintKey = paintKey;
    var host = roomProfileOf(c.hostId);
    $("roomTitle").textContent = c.title || "";
    $("roomHostLine").innerHTML = esc(t("host_label")) + ": " + nameHtml(host);
    var sp = roomSpeakerCount();
    var li = Math.max(0, c.roster.length - sp);
    $("roomCounts").textContent = bn(sp) + " " + t("speakers_label") + " · " + bn(li) + " " + t("listeners_label");
    // স্পিকার গ্রিড: হোস্ট/স্পিকাররা যোগদানের ক্রমে (আমি প্রথমে)
    var speakers = c.roster.filter(function (p) { return p.role === "host" || p.role === "speaker"; });
    speakers.sort(function (a, b) {
      if (a.user_id === state.me.id) return -1;
      if (b.user_id === state.me.id) return 1;
      return new Date(a.joined_at) - new Date(b.joined_at);
    });
    var grid = $("roomSpeakers");
    var html = "";
    speakers.forEach(function (p) {
      html += roomTileHtml(p.user_id, roomProfileOf(p.user_id), p.role, p.user_id === state.me.id);
    });
    grid.innerHTML = html;
    // দূরের স্পিকারের অডিও তাঁর টাইলের <audio>-তে বসাই
    speakers.forEach(function (p) {
      if (p.user_id === state.me.id) return;
      var peer = c.peers[p.user_id];
      var tile = null;
      grid.querySelectorAll("[data-room-tile]").forEach(function (elx) {
        if (elx.getAttribute("data-room-tile") === p.user_id) tile = elx;
      });
      if (!tile) return;
      var au = tile.querySelector("audio");
      if (au && peer && peer.stream) {
        try { au.srcObject = peer.stream; } catch (e) { /* noop */ }
        au.classList.remove("hidden");
        if (au.play) { var ap = au.play(); if (ap && ap.catch) ap.catch(function () {}); }
      }
      tile.querySelector(".room-tile-muted").classList.toggle("hidden", !(peer && peer.muted));
    });
    var myTile = grid.querySelector('[data-room-tile="' + state.me.id + '"]');
    if (myTile) myTile.querySelector(".room-tile-muted").classList.toggle("hidden", !c.muted);
    // শ্রোতা তালিকা: হোস্টের জন্য প্রত্যেকের পাশে Promote বোতাম
    var listeners = c.roster.filter(function (p) { return p.role === "listener"; });
    var llist = $("roomListeners");
    llist.innerHTML = "";
    listeners.forEach(function (p) {
      var prof = roomProfileOf(p.user_id);
      var row = el("div", "room-listener-row");
      row.innerHTML = avatarHTML(prof) +
        '<span class="room-listener-info"><b>' + nameHtml(prof) + "</b><br>" +
        '<span class="room-sub">' + esc(t("listening_label")) + "</span></span>";
      if (c.hostId === state.me.id) {
        var pb = el("button", "btn btn-light", t("promote_to_speaker"));
        pb.addEventListener("click", function () { roomPromote(p.user_id); });
        row.appendChild(pb);
        var kb = el("button", "btn btn-light", t("kick_from_room"));
        kb.addEventListener("click", function () { roomKick(p.user_id); });
        row.appendChild(kb);
      }
      llist.appendChild(row);
    });
    // হোস্ট নিজের স্পিকার টাইলে Demote বোতাম দেখেন না — নিজের ভূমিকা বদলায় না
    var amHost = c.hostId === state.me.id;
    speakers.forEach(function (p) {
      if (!amHost || p.user_id === state.me.id || p.role === "host") return;
      var tile = grid.querySelector('[data-room-tile="' + p.user_id + '"]');
      if (!tile) return;
      var db = el("button", "btn btn-light room-demote-btn", t("demote_to_listener"));
      db.addEventListener("click", function () { roomDemote(p.user_id); });
      tile.appendChild(db);
    });
    paintRoomControls();
  }
  function paintRoomControls() {
    if (!room) return;
    var c = room;
    var sp = roomIsSpeaker();
    var mb = $("roomMuteBtn");
    mb.disabled = !sp; // মাইক না থাকলে বোতামটাই retry
    mb.title = sp && !c.localStream ? t("retry_mic") : "Mute";
    mb.innerHTML = icon(c.muted ? "micOff" : "mic", 24);
    mb.classList.toggle("off", !!c.muted);
    mb.classList.toggle("hidden", !sp);
    $("roomStatusLine").textContent = sp
      ? (c.localStream ? t("you_are_speaking") : t("you_are_listening"))
      : t("you_are_listening");
    var amHost = c.hostId === state.me.id;
    $("roomEndBtn").classList.toggle("hidden", !amHost);
    $("roomLeaveBtn").classList.toggle("hidden", amHost);
  }
  $("roomMuteBtn").addEventListener("click", function () {
    if (!room || !roomIsSpeaker()) return;
    if (!room.localStream) { becomeRoomSpeaker(); return; } // মাইক retry
    room.muted = !room.muted;
    room.localStream.getAudioTracks().forEach(function (tr) { tr.enabled = !room.muted; });
    roomSendToChannel("state", { roomId: room.id, from: { id: state.me.id }, muted: room.muted });
    paintRoom();
  });
  $("roomLeaveBtn").addEventListener("click", function () {
    leaveRoom({});
    toast(t("room_left"));
    navTo("rooms");
  });
  $("roomEndBtn").addEventListener("click", function () {
    if (!room) return;
    if (!confirm(t("confirm_end_room"))) return;
    endRoom();
  });

  // ---- কথা বলার ইঙ্গিত (AnalyserNode — না থাকলে চুপচাপ বাদ) ----
  function roomEnsureAnalyser(id, stream) {
    try {
      if (!stream || !stream.getAudioTracks || !stream.getAudioTracks().length) return null;
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!room.audioCtx) room.audioCtx = new AC();
      if (!room.audioCtx.createAnalyser || !room.audioCtx.createMediaStreamSource) return null;
      var src = room.audioCtx.createMediaStreamSource(stream);
      var an = room.audioCtx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      return an;
    } catch (e) { return null; }
  }
  function roomSpeakingTick() {
    if (!room) return;
    try {
      var ids = ["me"].concat(room.peerOrder);
      ids.forEach(function (id) {
        var tile = document.querySelector('[data-room-tile="' + (id === "me" ? state.me.id : id) + '"]');
        if (!tile) return;
        var stream = id === "me" ? room.localStream : (room.peers[id] && room.peers[id].stream);
        if (!stream) { tile.classList.remove("speaking"); return; }
        var an = room.analysers[id];
        if (!an) {
          an = roomEnsureAnalyser(id, stream);
          if (!an) return;
          room.analysers[id] = an;
        }
        var buf = new Uint8Array(an.fftSize || 512);
        an.getByteTimeDomainData(buf);
        var sum = 0;
        for (var i = 0; i < buf.length; i++) { var d = buf[i] - 128; sum += d * d; }
        var rms = Math.sqrt(sum / buf.length);
        tile.classList.toggle("speaking", rms > 8);
      });
    } catch (e) { /* ইঙ্গিত না চললে রুম তাতে আটকায় না */ }
  }

  // ---- রুমের মেশ (অডিও-শুধু) ----
  function joinRoomChannel() {
    var c = room;
    if (!c) return;
    try {
      var ch = sb.channel("room-" + c.id, { config: { broadcast: { self: false } } });
      ["join", "here", "offer", "answer", "ice", "state", "leave", "promote", "demote", "ended"].forEach(function (evName) {
        ch.on("broadcast", { event: "room-" + evName }, function (msg) {
          handleRoomChannelEvent(evName, (msg && msg.payload) || {});
        });
      });
      c.channel = ch;
      ch.subscribe(function (status) {
        if (status === "SUBSCRIBED" && room === c) {
          c.channelReady = true;
          var q = c.sendQueue || [];
          c.sendQueue = [];
          q.forEach(function (m) { try { ch.send(m); } catch (e) { /* noop */ } });
          roomSendToChannel("join", { roomId: c.id, from: myMiniProfile(), role: c.role, muted: c.muted });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          c.channelReady = false;
        }
      });
    } catch (e) { /* চ্যানেল না হলে রুম তাতে আটকায় না — রোস্টার DB থেকেই আসে */ }
  }
  function roomSendToChannel(event, payload) {
    if (!room) return;
    var c = room;
    var msg = { type: "broadcast", event: "room-" + event, payload: payload };
    if (c.channelReady && c.channel) { try { c.channel.send(msg); } catch (e) { /* noop */ } }
    else if (c.sendQueue.length < 100) c.sendQueue.push(msg);
  }
  function roomAddPeer(profile) {
    var c = room;
    if (!c || !profile || !isUuidLike(profile.id) || profile.id === state.me.id) return null;
    if (isBlockedEither(profile.id)) return null;
    if (!c.peers[profile.id]) {
      c.peers[profile.id] = {
        profile: profile, pc: null, stream: null,
        muted: false, connected: false, iceQueue: [],
      };
      c.peerOrder.push(profile.id);
    } else {
      c.peers[profile.id].profile = profile;
    }
    return c.peers[profile.id];
  }
  function roomRemovePeer(peerId) {
    var c = room;
    if (!c || !c.peers[peerId]) return;
    roomClosePeer(c, peerId);
    delete c.peers[peerId];
    c.peerOrder = c.peerOrder.filter(function (id) { return id !== peerId; });
    if (c.analysers[peerId]) delete c.analysers[peerId];
  }
  function roomClosePeer(c, peerId) {
    var p = c.peers[peerId];
    if (!p) return;
    if (p.disconnectTimer) { clearTimeout(p.disconnectTimer); p.disconnectTimer = null; }
    if (p.pc) {
      try {
        p.pc.onicecandidate = null; p.pc.ontrack = null;
        p.pc.oniceconnectionstatechange = null; p.pc.close();
      } catch (e) { /* noop */ }
      p.pc = null;
    }
    p.stream = null;
  }
  function roomCreatePeerConnection(peerId) {
    var c = room;
    if (!c) return null;
    var peer = c.peers[peerId];
    if (!peer) return null;
    var pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
      ] });
    } catch (e) { return null; }
    peer.pc = pc;
    // স্পিকার হলে নিজের মাইক ট্র্যাক যোগ করি; শ্রোতার কোনো ট্র্যাক নেই
    if (c.localStream) {
      c.localStream.getAudioTracks().forEach(function (tr) {
        try { pc.addTrack(tr, c.localStream); } catch (e) { /* noop */ }
      });
    }
    pc.onicecandidate = function (e) {
      if (e.candidate && room === c) {
        roomSendToChannel("ice", { roomId: c.id, from: { id: state.me.id }, to: peerId, candidate: e.candidate.toJSON() });
      }
    };
    pc.ontrack = function (e) {
      if (room !== c) return;
      var p = c.peers[peerId];
      if (!p) return;
      if (e.streams && e.streams[0]) p.stream = e.streams[0];
      else if (typeof MediaStream !== "undefined") {
        if (!p.stream) p.stream = new MediaStream();
        p.stream.addTrack(e.track);
      }
      paintRoom();
    };
    pc.oniceconnectionstatechange = function () {
      if (room !== c) return;
      var p = c.peers[peerId];
      if (!p) return;
      var s = pc.iceConnectionState;
      if (s === "connected" || s === "completed") {
        p.connected = true;
        c.everConnected = true;
        if (!c.connectedAt) c.connectedAt = Date.now();
      } else if (s === "disconnected" || s === "failed" || s === "closed") {
        p.connected = false;
        // মৃত PC সরিয়ে roster থেকে আবার offer-এর পথ রাখি
        if (!p.disconnectTimer) {
          p.disconnectTimer = setTimeout(function () {
            if (room === c && c.peers[peerId] === p && p.pc === pc) {
              try { pc.close(); } catch (e) { /* noop */ }
              p.pc = null; p.stream = null; p.disconnectTimer = null;
              c.lastPaintKey = "";
              if (state.me && state.me.id < peerId) roomMakeOffer(peerId, false);
              paintRoom();
            }
          }, s === "closed" ? 1000 : 8000);
        }
      }
      if (s === "connected" || s === "completed") {
        if (p.disconnectTimer) { clearTimeout(p.disconnectTimer); p.disconnectTimer = null; }
      }
    };
    return pc;
  }
  function roomFlushIce(peer) {
    if (!room || !peer.pc) return;
    var q = peer.iceQueue || [];
    peer.iceQueue = [];
    q.forEach(function (cand) {
      try {
        var pr = peer.pc.addIceCandidate(new RTCIceCandidate(cand));
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      } catch (e) { /* noop */ }
    });
  }
  async function roomMakeOffer(peerId, renegotiate) {
    var c = room;
    if (!c) return;
    var peer = c.peers[peerId];
    if (!peer) return;
    if (peer.pc && !renegotiate) return; // ইতিমধ্যে offer চলছে/হয়েছে
    var pc = peer.pc || roomCreatePeerConnection(peerId);
    if (!pc) return;
    try {
      var offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      if (room !== c || c.peers[peerId] !== peer) return;
      roomSendToChannel("offer", { roomId: c.id, from: { id: state.me.id }, to: peerId, sdp: { type: offer.type, sdp: offer.sdp } });
    } catch (e) {
      if (c.peers[peerId] === peer && peer.pc === pc) { try { pc.close(); } catch (e2) { /* noop */ } peer.pc = null; }
    }
  }
  async function roomHandleOffer(payload) {
    var c = room;
    if (!c || !payload.from || !isUuidLike(payload.from.id) || !payload.sdp) return;
    var senderRole = roomRoleOf(payload.from.id);
    if (!senderRole) { roomReloadRoster(c.id); return; } // roster-এ নেই এমন কারো offer নয়
    if (!roomIsSpeaker() && senderRole === "listener") return; // শ্রোতা-শ্রোতা নয়
    var peer = roomAddPeer(roomProfileOf(payload.from.id));
    if (!peer) return;
    if (!peer.pc) roomCreatePeerConnection(payload.from.id);
    if (!peer.pc) return;
    try {
      if (peer.pc.signalingState === "have-local-offer") {
        try { await peer.pc.setLocalDescription({ type: "rollback" }); } catch (e) { /* noop */ }
      }
      await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      roomFlushIce(peer);
      var answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      if (room !== c || c.peers[payload.from.id] !== peer) return;
      roomSendToChannel("answer", { roomId: c.id, from: { id: state.me.id }, to: payload.from.id, sdp: { type: answer.type, sdp: answer.sdp } });
    } catch (e) {
      if (c.peers[payload.from.id] === peer && peer.pc) {
        try { peer.pc.close(); } catch (e2) { /* noop */ }
        peer.pc = null;
      }
    }
  }
  async function roomHandleAnswer(payload) {
    var c = room;
    if (!c || !payload.from || !payload.sdp) return;
    var peer = c.peers[payload.from.id];
    if (!peer || !peer.pc) return;
    if (peer.pc.signalingState && peer.pc.signalingState !== "have-local-offer") return;
    try {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      roomFlushIce(peer);
    } catch (e) { /* noop */ }
  }
  function roomHandleIce(payload) {
    var c = room;
    if (!c || !payload.from || !payload.candidate) return;
    var peer = c.peers[payload.from.id];
    if (!peer) return;
    if (peer.pc && peer.pc.remoteDescription) {
      try {
        var pr = peer.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        if (pr && pr.catch) pr.catch(function () { /* noop */ });
      } catch (e) { /* noop */ }
    } else if (peer.iceQueue.length < 100) {
      peer.iceQueue.push(payload.candidate);
    }
  }
  function handleRoomChannelEvent(event, payload) {
    var c = room;
    if (!c || !payload || payload.roomId !== c.id) return;
    if (event === "join" || event === "here") {
      var from = payload.from;
      if (!from || !isUuidLike(from.id) || from.id === state.me.id) return;
      if (!roomRoleOf(from.id)) { roomReloadRoster(c.id); return; }
      var peerRole = roomRoleOf(from.id);
      if (roomIsSpeaker() || peerRole !== "listener") {
        var rp = roomAddPeer(roomProfileOf(from.id));
        if (rp) rp.muted = !!payload.muted;
      }
      if (event === "join") {
        roomSendToChannel("here", { roomId: c.id, from: myMiniProfile(), role: c.role, muted: c.muted });
      }
      if (state.me.id < from.id && (roomIsSpeaker() || peerRole !== "listener")) roomMakeOffer(from.id, false);
      c.lastPaintKey = "";
      paintRoom();
    } else if (event === "leave") {
      if (payload.from && payload.from.id && payload.from.id !== state.me.id && roomRoleOf(payload.from.id)) {
        roomRemovePeer(payload.from.id);
        c.roster = c.roster.filter(function (p) { return p.user_id !== payload.from.id; });
        c.lastPaintKey = "";
        paintRoom();
        roomReloadRoster(c.id);
      }
    } else if (event === "state") {
      var sp = payload.from;
      if (sp && sp.id && c.peers[sp.id]) {
        c.peers[sp.id].muted = !!payload.muted;
        c.lastPaintKey = "";
        paintRoom();
      }
    } else if (event === "promote" || event === "demote") {
      // শুধু হোস্টের broadcast-ই ভূমিকা বদলাবে (DB-ই শেষ সত্য, poll মেলাবে)
      if (!payload.from || payload.from.id !== c.hostId) return;
      var targetId = payload.to;
      if (!targetId) return;
      var newRole = event === "promote" ? "speaker" : "listener";
      c.roster.forEach(function (p) { if (p.user_id === targetId) p.role = newRole; });
      if (targetId === state.me.id) {
        if (event === "promote") becomeRoomSpeaker();
        else becomeRoomListener();
      }
      paintRoom();
    } else if (event === "ended") {
      if (!payload.from || payload.from.id !== c.hostId) return; // যে কেউ রুম শেষ করতে পারবে না
      toast(t("room_ended"));
      cleanupRoom();
      navTo("rooms");
    } else if (event === "offer") {
      if (payload.to === state.me.id) roomHandleOffer(payload);
    } else if (event === "answer") {
      if (payload.to === state.me.id) roomHandleAnswer(payload);
    } else if (event === "ice") {
      if (payload.to === state.me.id) roomHandleIce(payload);
    }
  }

  // ---- স্পিকার হওয়া / শ্রোতা হওয়া ----
  async function becomeRoomSpeaker() {
    var c = room;
    if (!c || c.roleBusy) return;
    c.roleBusy = true;
    var gen = ++c.roleGen;
    var stream;
    try {
      stream = await getCallMedia("audio");
    } catch (e) {
      c.roleBusy = false;
      toast("Couldn't access microphone — check permissions", "error");
      paintRoomControls();
      return;
    }
    c.roleBusy = false;
    // অপেক্ষায় demote/leave হলে মাইক চালু হবে না (B6)
    if (room !== c || gen !== c.roleGen || (c.joined && roomRoleOf(state.me.id) === "listener")) {
      stopStreamTracks(stream);
      return;
    }
    if (c.localStream) stopStreamTracks(c.localStream);
    c.localStream = stream;
    if (c.role !== "host") c.role = "speaker";
    c.muted = false;
    roomEnsurePeerConnections();
    // প্রত্যেক পিয়ারের সংযোগে মাইক ট্র্যাক যোগ করে নতুন করে offer করি
    Object.keys(c.peers).forEach(function (pid) {
      var pc = c.peers[pid].pc;
      if (!pc) return;
      c.localStream.getAudioTracks().forEach(function (tr) {
        try { pc.addTrack(tr, c.localStream); } catch (e) { /* noop */ }
      });
    });
    Object.keys(c.peers).forEach(function (pid) { roomMakeOffer(pid, true); });
    roomSendToChannel("state", { roomId: c.id, from: { id: state.me.id }, muted: false });
    paintRoom();
  }
  function becomeRoomListener() {
    var c = room;
    if (!c) return;
    c.roleGen++; // চলমান mic-prompt বাতিল
    c.roleBusy = false;
    if (c.localStream) {
      c.localStream.getTracks().forEach(function (tr) { try { tr.stop(); } catch (e) { /* noop */ } });
      c.localStream = null;
    }
    c.role = "listener";
    c.muted = false;
    // প্রত্যেক সংযোগ থেকে অডিও sender সরিয়ে নতুন করে offer করি
    Object.keys(c.peers).forEach(function (pid) {
      var pc = c.peers[pid].pc;
      if (!pc) return;
      try {
        pc.getSenders().forEach(function (s) {
          if (s.track && s.track.kind === "audio" && pc.removeTrack) pc.removeTrack(s);
        });
      } catch (e) { /* noop */ }
    });
    Object.keys(c.peers).forEach(function (pid) {
      if (roomRoleOf(pid) === "listener") roomRemovePeer(pid);
      else roomMakeOffer(pid, true);
    });
    roomSendToChannel("state", { roomId: c.id, from: { id: state.me.id }, muted: false });
    c.lastPaintKey = "";
    paintRoom();
  }
  // ---- হোস্টের নিয়ন্ত্রণ ----
  async function roomPromote(userId) {
    if (!room) return;
    var c = room;
    if (roomSpeakerCount() >= ROOM_MAX_SPEAKERS) { toast(t("room_speakers_full"), "error"); return; }
    try {
      var r = await sb.rpc("room_set_role", { p_room_id: c.id, p_user_id: userId, p_role: "speaker" });
      if (r.error) throw r.error;
      if (!r.data || r.data.ok !== true) {
        if (r.data && r.data.error === "speakers_full") toast(t("room_speakers_full"), "error");
        else toast(errMsg(r.data && r.data.error ? new Error(r.data.error) : new Error("Failed")), "error");
        return;
      }
      if (room !== c) return;
      roomSendToChannel("promote", { roomId: c.id, from: { id: state.me.id }, to: userId });
      roomReloadRoster(c.id);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function roomDemote(userId) {
    if (!room) return;
    var c = room;
    try {
      var r = await sb.rpc("room_set_role", { p_room_id: c.id, p_user_id: userId, p_role: "listener" });
      if (r.error) throw r.error;
      if (!r.data || r.data.ok !== true) { toast(t("room_not_found"), "error"); return; }
      if (room !== c) return;
      roomSendToChannel("demote", { roomId: c.id, from: { id: state.me.id }, to: userId });
      roomReloadRoster(c.id);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  async function roomKick(userId) {
    if (!room || room.hostId !== state.me.id) return;
    var c = room;
    try {
      var del = await sb.from("audio_room_participants").delete()
        .eq("room_id", c.id).eq("user_id", userId).select("user_id");
      if (del.error) throw del.error;
      if (room !== c) return;
      roomRemovePeer(userId);
      c.roster = c.roster.filter(function (p) { return p.user_id !== userId; });
      c.lastPaintKey = "";
      paintRoom();
      roomReloadRoster(c.id);
    } catch (e) { toast(errMsg(e), "error"); }
  }

  // ---- রুম ছাড়া / শেষ করা / পরিষ্কার ----
  function leaveRoom(opts) {
    opts = opts || {};
    if (!room) return;
    var c = room;
    try { roomSendToChannel("leave", { roomId: c.id, from: { id: state.me.id } }); } catch (e) { /* noop */ }
    if (c.role === "host" || c.hostId === state.me.id) {
      // হোস্ট চলে গেলে রুম শেষ — সবাইকে জানাই, তারপর DB-তে শেষ করি
      try { roomSendToChannel("ended", { roomId: c.id, from: { id: state.me.id } }); } catch (e) { /* noop */ }
      // lazy builder: .then() ছাড়া RPC যেতই না — রুম DB-তে live থেকে যেত (B6 মূল বাগ)
      try { var er = sb.rpc("room_end", { p_room_id: c.id }); if (er && er.then) er.then(function () {}, function () {}); } catch (e) { /* noop */ }
    } else {
      // PostgREST বিল্ডার অলস (lazy) — .then() না লাগালে মুছে ফেলার
      // অনুরোধ আদৌ যায় না, তাই এখানে স্পষ্ট করে চালাই
      try {
        var del = sb.from("audio_room_participants").delete()
          .eq("room_id", c.id).eq("user_id", state.me.id);
        if (del && typeof del.then === "function") del.then(function () {}, function () {});
      } catch (e) { /* noop */ }
    }
    cleanupRoom();
  }
  function endRoom() {
    if (!room) return;
    var c = room;
    try { roomSendToChannel("ended", { roomId: c.id, from: { id: state.me.id } }); } catch (e) { /* noop */ }
    try { var er2 = sb.rpc("room_end", { p_room_id: c.id }); if (er2 && er2.then) er2.then(function () {}, function () {}); } catch (e) { /* noop */ }
    cleanupRoom();
    toast(t("room_ended"));
    navTo("rooms");
  }
  function cleanupRoom() {
    stopRoomLive();
    if (!room) return;
    var c = room;
    room = null;
    roomSeq++;
    Object.keys(c.peers).forEach(function (id) { roomClosePeer(c, id); });
    if (c.channel) {
      if (!c.channelReady || (c.sendQueue && c.sendQueue.length)) removeChannelSoon(c.channel, 2500);
      else { try { sb.removeChannel(c.channel); } catch (e) { /* noop */ } }
    }
    if (c.localStream) stopStreamTracks(c.localStream);
    roomProfiles = {};
    var grid = $("roomSpeakers"); if (grid) grid.innerHTML = "";
    var ll = $("roomListeners"); if (ll) ll.innerHTML = "";
    if (c.audioCtx) {
      try { c.audioCtx.close(); } catch (e) { /* noop */ }
    }
  }

  // ---------------- সেটিংস ----------------
  function fillSettings() {
    if (!state.me) return;
    $("setName").value = state.me.name || "";
    $("setBio").value = state.me.bio || "";
    $("setEmail").textContent = (state.user && state.user.email) || "";
    $("showActiveToggle").checked = state.me.show_active !== false;
    $("readReceiptsToggle").checked = state.me.hide_read_receipts !== true;
    var pt = $("privateToggle");
    if (pt) pt.checked = !!state.me.is_private;
    var at = $("askToggle");
    if (at) at.checked = state.me.ask_enabled !== false;
    var dt = $("darkToggle");
    if (dt) dt.checked = document.documentElement.getAttribute("data-theme") === "dark";
    $("setBlockCount").textContent = bn(state.blockedByMe.size);
    var hc = $("setHiddenCount");
    if (hc) hc.textContent = bn(state.hiddenPosts.size);
    paintPushSettings(); // পুশ টগলের আসল অবস্থা (supported/denied/on/off) দেখায়
    paintNotifPrefs(); // নোটিফিকেশন পছন্দের টগল সারিগুলো আঁকে
    paintVerificationSettings(); // যাচাইয়ের অনুরোধের অবস্থা (v28)
  }
  // নোটিফিকেশন পছন্দ — প্রতি ধরনে একটি টগল সারি (migration v24)।
  // সারিগুলো JS-এ বানাই (১০ ধরনের একই মার্কআপ HTML-এ লিখলে ডুপ্লিকেশন);
  // টগল বদলালে notification_preferences-এ upsert হয়, ব্যর্থ হলে টগল ফেরে।
  function paintNotifPrefs() {
    var list = $("notifPrefsList");
    if (!list || !state.me) return;
    list.innerHTML = ""; // B9: ভাষা বদলালে লেবেলও বদলায় (আগে একবারই বানাত)
    if (true) {
      NOTIF_TYPES.forEach(function (ty) {
        var row = el("div", "settings-row set-item row-toggle");
        var label = el("span", "set-label");
        label.innerHTML = '<span class="set-ico">' + icon("bell", 20) + "</span><span>" + esc(t("notif_pref_" + ty)) + "</span>";
        row.appendChild(label);
        var sw = el("label", "switch");
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.setAttribute("data-ntype", ty);
        cb.checked = notifTypeOn(ty);
        var track = el("span", "track");
        sw.appendChild(cb); sw.appendChild(track);
        row.appendChild(sw);
        // সারির লেখায় ট্যাপ করলেও সুইচ বদলায় (FB-ধাঁচে) — এই সারিগুলো
        // fillSettings-এর row-toggle হ্যান্ডলারের পরে তৈরি হয়, তাই নিজের
        // হ্যান্ডলার লাগে
        row.addEventListener("click", function (ev) {
          if (ev.target.closest(".switch")) return;
          cb.click();
        });
        cb.addEventListener("change", async function () {
          var on = cb.checked;
          var meId = state.me.id;
          cb.disabled = true;
          try {
            var up = await sb.from("notification_preferences").upsert(
              { user_id: meId, type: ty, enabled: on },
              { onConflict: "user_id,type" });
            if (up.error) throw up.error;
            if (!state.me || state.me.id !== meId) return; // অ্যাকাউন্ট বদল (B9)
            notifPrefs[ty] = on;
            refreshBadges();
            toast(t("notif_pref_saved"), "success");
          } catch (e) {
            cb.checked = !on;
            toast(errMsg(e), "error");
          }
          cb.disabled = false;
        });
        list.appendChild(row);
      });
    }
    list.querySelectorAll('input[data-ntype]').forEach(function (cb) {
      cb.checked = notifTypeOn(cb.getAttribute("data-ntype"));
    });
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
  // সেটিংসের টগল সারি: লেখার ওপর ট্যাপ করলেও সুইচ বদলায় (FB-ধাঁচে)
  document.querySelectorAll(".settings-row.row-toggle").forEach(function (row) {
    row.addEventListener("click", function (ev) {
      if (ev.target.closest(".switch")) return;
      var cb = row.querySelector('input[type="checkbox"]');
      if (cb) cb.click();
    });
  });
  // ব্যক্তিগত অ্যাকাউন্ট টগল (migration v27) — চালু করলে শুধু ফলোয়াররা
  // পোস্ট/বিবরণ দেখে; নতুন ফলো করতে অনুরোধ লাগে। বর্তমান ফলোয়াররা থাকে।
  $("privateToggle").addEventListener("change", async function () {
    var on = this.checked;
    this.disabled = true;
    try {
      var up = await sb.from("profiles").update({ is_private: on })
        .eq("id", state.me.id).select(PROFILE_COLS).single();
      if (up.error) throw up.error;
      state.me = Object.assign({}, state.me, up.data); // dob থাকে (B9)
      toast(on ? t("private_account_on") : t("private_account_off"), "success");
    } catch (e) {
      this.checked = !on;
      toast(errMsg(e), "error");
    }
    this.disabled = false;
  });
  // বেনামে প্রশ্ন টগল (migration v41) — বন্ধ করলে #ask পেজে আর প্রশ্ন আসে না
  // (INSERT পলিসিই আটকায়); আগের প্রশ্ন/উত্তর থেকে যায়
  $("askToggle").addEventListener("change", async function () {
    var on = this.checked;
    var meId = state.me && state.me.id;
    this.disabled = true;
    try {
      var up = await sb.from("profiles").update({ ask_enabled: on })
        .eq("id", meId).select(PROFILE_COLS).single();
      if (up.error) throw up.error;
      if (!state.me || state.me.id !== meId) return;
      state.me = Object.assign({}, state.me, up.data); // dob থাকে (B9)
      toast(on ? t("ask_enabled_on") : t("ask_enabled_off"), "success");
    } catch (e) {
      this.checked = !on;
      toast(errMsg(e), "error");
    }
    this.disabled = false;
  });
  // সক্রিয় অবস্থা টগল — বন্ধ করলে last_seen মুছে যায়
  $("showActiveToggle").addEventListener("change", async function () {
    var on = this.checked;
    this.disabled = true;
    try {
      var patch = { show_active: on };
      if (!on) patch.last_seen = null;
      var up = await sb.from("profiles").update(patch).eq("id", state.me.id).select(PROFILE_COLS).single();
      if (up.error) throw up.error;
      state.me = Object.assign({}, state.me, up.data); // dob থাকে (B9)
      if (on) touchPresence();
      toast(on ? "Active status turned on" : "Active status turned off", "success");
    } catch (e) {
      this.checked = !on;
      toast(errMsg(e), "error");
    }
    this.disabled = false;
  });
  // রিড রিসিট টগল (v47) — বন্ধ করলে আমার পড়া আর প্রেরককে জানানো হয় না
  // (is_read / last_read_at লেখা হয় না); চালু করলে আগের আচরণ ফেরে।
  $("readReceiptsToggle").addEventListener("change", async function () {
    var on = this.checked;
    this.disabled = true;
    try {
      var up = await sb.from("profiles").update({ hide_read_receipts: !on })
        .eq("id", state.me.id).select(PROFILE_COLS).single();
      if (up.error) throw up.error;
      state.me = Object.assign({}, state.me, up.data); // dob থাকে (B9)
      toast(on ? t("read_receipts_on") : t("read_receipts_off"), "success");
    } catch (e) {
      this.checked = !on;
      toast(errMsg(e), "error");
    }
    this.disabled = false;
  });
  // যাচাইয়ের অনুরোধ (migration v28) — সেটিংসের বোতাম + মোডাল
  $("verifyRequestBtn").addEventListener("click", openVerifyReqModal);
  $("verifyReqProfileBtn").addEventListener("click", openVerifyReqModal);
  $("verifyCancelBtn").addEventListener("click", cancelMyVerifReq);
  $("verifyReqCloseBtn").addEventListener("click", closeVerifyReqModal);
  $("verifyReqCancelBtn").addEventListener("click", closeVerifyReqModal);
  $("verifyReqModal").addEventListener("click", function (ev) { if (ev.target === this) closeVerifyReqModal(); });
  $("verifyReqForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    await submitVerifyReq();
  });
  // নিজের ডেটা ডাউনলোড + অ্যাকাউন্ট মোছা (batch-3 item 14, v8.21)
  $("downloadDataBtn").addEventListener("click", function () { downloadMyData(this); });
  $("deleteAccountRow").addEventListener("click", openDeleteAccountModal);
  $("deleteAccountCloseBtn").addEventListener("click", closeDeleteAccountModal);
  $("deleteAccountCancelBtn").addEventListener("click", closeDeleteAccountModal);
  $("deleteAccountModal").addEventListener("click", function (ev) { if (ev.target === this) closeDeleteAccountModal(); });
  $("deleteAccountDownloadBtn").addEventListener("click", function () { downloadMyData(this); });
  $("deleteAccountUsername").addEventListener("input", function () {
    $("deleteAccountConfirmBtn").disabled = (this.value || "").trim() !== (state.me && state.me.username);
  });
  $("deleteAccountConfirmBtn").addEventListener("click", confirmDeleteAccount);
  $("deleteAccountSignOutBtn").addEventListener("click", function () { closeDeleteAccountModal(); doLogout(); });
  $("settingsForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var sBtn = this.querySelector('button[type="submit"]');
    if (sBtn) sBtn.disabled = true;
    try {
      if (!state.me) return;
      var meId = state.me.id;
      var setNameVal = $("setName").value.trim();
      if (!setNameVal) { toast(t("name_required"), "error"); return; }
      var setBioVal = $("setBio").value.trim();
      var up = await sb.from("profiles")
        .update({ name: setNameVal, bio: setBioVal })
        .eq("id", meId).select(PROFILE_COLS).single();
      if (up.error) throw up.error;
      if (!state.me || state.me.id !== meId) return;
      state.me = Object.assign({}, state.me, up.data, { bio: setBioVal });
      paintMe();
      toast("Settings saved", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      if (sBtn) sBtn.disabled = false;
    }
  });
  $("passwordForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var pw = $("setNewPassword").value;
    if (!pw || pw.length < 6) { toast("Password must be at least 6 characters", "error"); return; }
    var pBtn = this.querySelector('button[type="submit"]');
    if (pBtn) pBtn.disabled = true;
    try {
      var r = await sb.auth.updateUser({ password: pw });
      if (r.error) throw r.error;
      $("setNewPassword").value = "";
      toast("Password changed", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      if (pBtn) pBtn.disabled = false;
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
    $("accDob").textContent = p.dob ? fmtFullDate(p.dob) : "—";
    $("accGender").textContent = p.gender || "—";
    $("accJoined").textContent = bnDate(p.created_at);
  }
  $("accEditBtn").addEventListener("click", function () { openEditModal(); });

  // আমার ডেটা ডাউনলোড (JSON) — সম্পূর্ণ ক্লায়েন্ট-সাইড; একই downloadMyData
  // সেটিংসের "Your data" কার্ড ও মোছার মোডালের বোতামেও চলে (v8.21)
  $("downloadDataBtnAccount").addEventListener("click", function () { downloadMyData(this); });

  // ---------------- নিরাপত্তা: সব ডিভাইস থেকে লগআউট ----------------
  $("globalLogoutBtn").addEventListener("click", async function () {
    if (!confirm("Log out of all devices? You'll need to log in again.")) return;
    userInitiatedLogout = true;
    try {
      teardownCallOnExit();
      resetChatState();
      if (state.presenceTimer) { clearInterval(state.presenceTimer); state.presenceTimer = null; }
      await sb.auth.signOut({ scope: "global" });
    } catch (e) { /* সেশন যেভাবেই হোক শেষ */ }
    state.user = null; state.me = null; resetFriendState(); state.savedPosts = new Set();
    showLoginScreen();
    toast("Logged out of all devices");
    userInitiatedLogout = false;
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
        item.addEventListener("click", function () { openLightbox(p.image_url); });
        grid.appendChild(item);
      });
      $("galleryEmpty").classList.toggle("hidden", rows.length > 0);
    } catch (e) {
      grid.innerHTML = "";
      toast("Couldn't load gallery: " + errMsg(e), "error");
    }
  }

  // ---------------- শুরু ----------------
  (async function init() {
    try {
      // অথ রিডাইরেক্ট (#access_token=…&type=…) হলে: getSession দিয়ে supabase-js-কে
      // হ্যাশটি খেতে দিই, তারপর URL পরিষ্কার করি যেন রাউটারের সঙ্গে ধাক্কা না লাগে।
      var authCb = isAuthCallbackHash();
      var authRecovery = authCb && (location.hash || "").indexOf("type=recovery") !== -1;
      // মেয়াদোত্তীর্ণ/অবৈধ ইমেইল লিংক (#error=...&error_code=otp_expired):
      // সেশন আসে না — নীরব লগইন স্ক্রিন না দেখিয়ে কারণটা জানাই।
      var authLinkError = /(?:^|[#?&])error(_code)?=/.test((location.hash || "") + (location.search || ""));
      // সাইট সেটিংস আগে লোড করি — ব্র্যান্ড নাম প্রথম পেইন্ট থেকেই ঠিক থাকে,
      // আর enterApp-এর রক্ষণাবেক্ষণ/সাইনআপ গেট সঠিক মান পায়
      await loadSiteSettings();
      var res = await sb.auth.getSession();
      if (authCb) {
        try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { /* noop */ }
        lastRoute = "";
        // পাসওয়ার্ড রিকভারি লিংক হলে লগইনের পর সরাসরি Security পেজে নিয়ে যাই
        if (authRecovery) pendingRoute = { page: "security" };
      }
      var session = res.data && res.data.session;
      if (session && session.user) {
        await enterApp(session.user); // enterApp ঠিকানা বারের রাউট নিজেই প্রয়োগ করে
        if (authRecovery && !$("appView").classList.contains("hidden")) {
          toast("Set a new password below to finish resetting your password", "success");
        }
      } else {
        $("bootLoader").classList.add("hidden");
        var r = parseHashRoute();
        if (r && r.page === "legal") {
          lastRoute = currentHashRoute();
          showGuestLegal(r.param);
        } else if (r && r.page === "ask") {
          lastRoute = currentHashRoute();
          showGuestAsk(r.param);
        } else {
          if (r && !authCb) pendingRoute = r; // লগইনের পর এই ভিউতেই যাবে
          $("authView").classList.remove("hidden");
          showAuthTab("login");
          if (authLinkError) {
            setAuthMsg("That email link is invalid or has expired. Log in below — or tap “Forgotten password?” to get a new reset link.", false);
          }
        }
      }
    } catch (e) {
      $("bootLoader").classList.add("hidden");
      $("authView").classList.remove("hidden");
      if (configured) toast("Connection problem: " + errMsg(e), "error");
    }
  })();
})();
