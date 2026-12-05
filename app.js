/* ============================================================================
   DigitalSheba Social — মূল অ্যাপ লজিক
   Supabase (Auth + Postgres + Storage + Realtime) দিয়ে চালিত SPA।
   কনফিগ: config.js → window.APP_CONFIG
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
  var BN_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  function bn(n) { return String(n).replace(/\d/g, function (d) { return BN_DIGITS[+d]; }); }

  function timeAgo(iso) {
    var then = new Date(iso).getTime();
    var diff = Math.floor((Date.now() - then) / 1000);
    if (isNaN(diff) || diff < 0) diff = 0;
    if (diff < 45) return "এইমাত্র";
    if (diff < 3600) return bn(Math.max(1, Math.floor(diff / 60))) + " মিনিট আগে";
    if (diff < 86400) return bn(Math.floor(diff / 3600)) + " ঘণ্টা আগে";
    if (diff < 86400 * 7) return bn(Math.floor(diff / 86400)) + " দিন আগে";
    var d = new Date(iso);
    var months = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
    return bn(d.getDate()) + " " + months[d.getMonth()] + " " + bn(d.getFullYear());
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
    if (!e) return "কিছু একটা ভুল হয়েছে";
    var m = e.message || String(e);
    if (/invalid login credentials/i.test(m)) return "ইমেইল বা পাসওয়ার্ড মেলেনি";
    if (/already registered/i.test(m)) return "এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট আছে";
    if (/email not confirmed/i.test(m)) return "আগে ইমেইল নিশ্চিত করুন, তারপর লগইন করুন";
    if (/duplicate key|username/i.test(m)) return "এই ইউজারনেমটি আগেই নেওয়া হয়েছে";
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

  // ---------------- গ্লোবাল স্টেট ----------------
  var state = {
    user: null,          // auth user
    me: null,            // আমার প্রোফাইল row
    page: "feed",
    profileId: null,     // যে প্রোফাইল দেখা হচ্ছে
    following: new Set(),// যাদের ফলো করি
    chatPeer: null,      // খোলা চ্যাটের প্রোফাইল
    chatTimer: null,
    chatChannel: null,
    composerImageFile: null,
  };

  // ---------------- থিম ----------------
  function applyTheme(t) {
    if (t === "dark") document.documentElement.setAttribute("data-theme", "dark");
    else document.documentElement.removeAttribute("data-theme");
    $("themeBtn").textContent = t === "dark" ? "☀️" : "🌙";
  }
  applyTheme(localStorage.getItem("ds_theme") || "light");
  function toggleTheme() {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    localStorage.setItem("ds_theme", next);
    applyTheme(next);
  }
  $("themeBtn").addEventListener("click", toggleTheme);
  $("themeBtnSettings").addEventListener("click", toggleTheme);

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
      setAuthMsg("ইউজারনেম ঠিক করুন: ছোট হাতের a–z, 0–9, _ বা . দিয়ে ৩–২৪ অক্ষর।", false);
      return;
    }
    var btn = $("signupBtn");
    btn.disabled = true; btn.textContent = "অপেক্ষা করুন…";
    (async function () {
      try {
        var taken = await sb.from("profiles").select("id").eq("username", username).maybeSingle();
        if (taken.data) throw new Error("এই ইউজারনেমটি আগেই নেওয়া হয়েছে");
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
          toast("অ্যাকাউন্ট তৈরি হয়েছে! স্বাগতম 🎉", "success");
          await enterApp(res.data.user);
        } else {
          setAuthMsg("অ্যাকাউন্ট তৈরি হয়েছে! ইমেইলে পাঠানো লিংকে ক্লিক করে নিশ্চিত করুন, তারপর লগইন করুন।", true);
          showAuthTab("login");
        }
      } catch (e) {
        setAuthMsg(errMsg(e), false);
      } finally {
        btn.disabled = false; btn.textContent = "অ্যাকাউন্ট খুলুন";
      }
    })();
  });

  $("loginForm").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var btn = $("loginBtn");
    btn.disabled = true; btn.textContent = "অপেক্ষা করুন…";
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
        btn.disabled = false; btn.textContent = "লগইন করুন";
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
      name: meta.name || (user.email || "ব্যবহারকারী").split("@")[0],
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
      toast("প্রোফাইল লোড করা যায়নি: " + errMsg(e), "error");
      return;
    }
    $("authView").classList.add("hidden");
    $("bootLoader").classList.add("hidden");
    $("appView").classList.remove("hidden");
    paintMe();
    await refreshFollowing();
    navTo("feed");
    refreshBadges();
    loadContacts();
  }

  function paintMe() {
    if (!state.me) return;
    setAvatar("meAvatarTop", "meAvatarTopFallback", state.me);
    setAvatar("sideAvatar", "sideAvatarFallback", state.me);
    setAvatar("composerAvatar", "composerAvatarFallback", state.me);
    $("meNameTop").textContent = state.me.name;
    $("sideName").textContent = state.me.name;
  }

  async function doLogout() {
    stopChat();
    await sb.auth.signOut();
    state.user = null; state.me = null; state.following = new Set();
    $("appView").classList.add("hidden");
    $("authView").classList.remove("hidden");
  }
  $("logoutBtnSide").addEventListener("click", doLogout);
  $("logoutBtnSettings").addEventListener("click", doLogout);

  // ---------------- নেভিগেশন ----------------
  var PAGES = ["feed", "post", "profile", "people", "notifications", "messages", "settings"];
  function navTo(page, param) {
    state.page = page;
    PAGES.forEach(function (p) {
      $("page-" + p).classList.toggle("hidden", p !== page);
    });
    document.querySelectorAll("[data-nav]").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-nav") === page);
    });
    window.scrollTo({ top: 0 });
    if (page === "feed") loadFeed();
    else if (page === "people") loadPeople($("peopleSearch").value.trim());
    else if (page === "notifications") loadNotifications();
    else if (page === "messages") loadConversations();
    else if (page === "settings") fillSettings();
    else if (page === "profile") loadProfile(param || (state.me && state.me.id));
    else if (page === "post") loadSinglePost(param);
  }
  document.addEventListener("click", function (ev) {
    var t = ev.target.closest("[data-nav]");
    if (t) navTo(t.getAttribute("data-nav"));
  });
  $("logoBtn").addEventListener("click", function () { navTo("feed"); });
  $("meChip").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });
  $("sideProfile").addEventListener("click", function () { if (state.me) navTo("profile", state.me.id); });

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
        toast("আনফলো করা হয়েছে");
      } else {
        var i = await sb.from("follows").insert({ follower_id: state.me.id, following_id: targetId });
        if (i.error) throw i.error;
        state.following.add(targetId);
        await notify(targetId, "follow", null);
        toast("ফলো করা হয়েছে ✅", "success");
      }
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function followBtnHTML(profile) {
    if (profile.id === state.me.id) return "";
    var on = isFollowing(profile.id);
    return '<button class="btn ' + (on ? "btn-light" : "btn-primary") + ' follow-toggle" data-follow="' +
      profile.id + '">' + (on ? "ফলো করছেন ✓" : "ফলো করুন") + "</button>";
  }
  document.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-follow]");
    if (!b) return;
    var id = b.getAttribute("data-follow");
    toggleFollow(id, b).then(function () {
      // সব ফলো বাটনের লেখা হালনাগাদ
      document.querySelectorAll('[data-follow="' + id + '"]').forEach(function (x) {
        var on = isFollowing(id);
        x.textContent = on ? "ফলো করছেন ✓" : "ফলো করুন";
        x.className = "btn " + (on ? "btn-light" : "btn-primary") + " follow-toggle";
      });
      if (state.page === "profile" && state.profileId === id) loadProfileCounts(id);
    });
  });

  // ---------------- ছবি আপলোড ----------------
  async function uploadImage(file, kind) {
    if (!file) return null;
    if (!/^image\//.test(file.type)) throw new Error("শুধু ছবি ফাইল দেওয়া যাবে");
    if (file.size > 5 * 1024 * 1024) throw new Error("ছবি ৫ MB-এর বেশি বড়");
    var ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    var path = state.me.id + "/" + kind + "-" + Date.now() + "." + ext;
    var up = await sb.storage.from("media").upload(path, file, { upsert: true, contentType: file.type });
    if (up.error) throw up.error;
    return sb.storage.from("media").getPublicUrl(path).data.publicUrl;
  }

  // ---------------- ফিড ও পোস্ট ----------------
  var POST_SELECT =
    "id, user_id, content, image_url, created_at, " +
    "profiles!posts_user_id_fkey ( id, name, username, avatar_url ), " +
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
      var posts = await fetchPosts(ids, 50);
      var wrap = $("feedList");
      wrap.innerHTML = "";
      if (posts.length === 0) {
        // নতুন ব্যবহারকারীর ফিড খালি থাকলে সবার সাম্প্রতিক পোস্ট দেখাই
        posts = await fetchPosts(null, 20);
        if (posts.length > 0) {
          var note = el("div", "card");
          note.innerHTML = "🌍 <b>সবার সাম্প্রতিক পোস্ট</b> — মানুষকে ফলো করলে তাদের পোস্ট আপনার ফিডে আগে আসবে।";
          wrap.appendChild(note);
        }
      }
      posts.forEach(function (p) { wrap.appendChild(postCard(p)); });
      $("feedEmpty").classList.toggle("hidden", posts.length > 0);
    } catch (e) {
      toast("ফিড লোড করা যায়নি: " + errMsg(e), "error");
    } finally {
      $("feedLoading").classList.add("hidden");
    }
  }

  async function loadSinglePost(postId) {
    var wrap = $("singlePostWrap");
    wrap.innerHTML = '<div class="loading-row">লোড হচ্ছে…</div>';
    try {
      var r = await sb.from("posts").select(POST_SELECT).eq("id", postId).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) {
        wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">🔍</div><h3>পোস্টটি পাওয়া যায়নি</h3><p>হয়তো মুছে ফেলা হয়েছে।</p></div>';
        return;
      }
      wrap.innerHTML = "";
      var card = postCard(normalizePost(r.data));
      wrap.appendChild(card);
      toggleComments(card, true);
    } catch (e) {
      wrap.innerHTML = '<div class="empty-state"><h3>লোড করা যায়নি</h3><p>' + esc(errMsg(e)) + "</p></div>";
    }
  }

  function postCard(p) {
    var card = el("div", "card post-card");
    card.setAttribute("data-post-id", p.id);
    var mine = p.user_id === state.me.id;
    var author = p.author || { name: "ব্যবহারকারী", username: "", avatar_url: null };

    var head = el("div", "post-head");
    var authorBtn = el("button", "post-author");
    authorBtn.innerHTML = avatarHTML(author) +
      '<span><span class="post-author-name">' + esc(author.name) + "</span><br>" +
      '<span class="post-time">' + esc(timeAgo(p.created_at)) + (author.username ? " · @" + esc(author.username) : "") + "</span></span>";
    authorBtn.addEventListener("click", function () { navTo("profile", p.user_id); });
    head.appendChild(authorBtn);

    var menu = el("div", "post-menu");
    var menuBtn = el("button", "post-menu-btn", "•••");
    var menuList = el("div", "post-menu-list hidden");
    var shareItem = el("button", null, "🔗 লিংক কপি করুন");
    shareItem.addEventListener("click", function () { sharePost(p.id); menuList.classList.add("hidden"); });
    menuList.appendChild(shareItem);
    if (mine) {
      var delItem = el("button", "danger", "🗑️ পোস্ট মুছুন");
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
      img.src = p.image_url; img.alt = "পোস্টের ছবি"; img.loading = "lazy";
      card.appendChild(img);
    }

    var stats = el("div", "post-stats");
    var likeStat = el("span", null, "👍 " + bn(p.likeCount));
    likeStat.setAttribute("data-like-count", "");
    var cmtStat = el("span", null, bn(p.commentCount) + "টি মন্তব্য");
    cmtStat.setAttribute("data-comment-count", "");
    stats.appendChild(likeStat); stats.appendChild(cmtStat);
    card.appendChild(stats);

    var actions = el("div", "post-actions");
    var likeBtn = el("button", "post-action" + (p.likedByMe ? " liked" : ""), "👍 লাইক");
    likeBtn.setAttribute("data-like-btn", "");
    likeBtn.addEventListener("click", function () { toggleLike(p, likeBtn, likeStat); });
    var cmtBtn = el("button", "post-action", "💬 মন্তব্য");
    cmtBtn.addEventListener("click", function () { toggleComments(card); });
    var shareBtn = el("button", "post-action", "↗️ শেয়ার");
    shareBtn.addEventListener("click", function () { sharePost(p.id); });
    actions.appendChild(likeBtn); actions.appendChild(cmtBtn); actions.appendChild(shareBtn);
    card.appendChild(actions);

    var area = el("div", "comments-area hidden");
    area.setAttribute("data-comments-area", "");
    card.appendChild(area);
    return card;
  }

  function sharePost(postId) {
    var link = location.origin + location.pathname + "#post/" + postId;
    function done() { toast("পোস্টের লিংক কপি হয়েছে 🔗", "success"); }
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
      likeStat.textContent = "👍 " + bn(p.likeCount);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false;
    }
  }

  async function deletePost(postId, card) {
    if (!confirm("এই পোস্টটি মুছে ফেলবেন? এটি আর ফেরত আনা যাবে না।")) return;
    try {
      var d = await sb.from("posts").delete().eq("id", postId).eq("user_id", state.me.id);
      if (d.error) throw d.error;
      card.remove();
      toast("পোস্ট মুছে ফেলা হয়েছে");
      if (state.page === "profile") loadProfile(state.profileId);
    } catch (e) {
      toast(errMsg(e), "error");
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
    area.innerHTML = '<div class="loading-row">মন্তব্য লোড হচ্ছে…</div>';
    try {
      var r = await sb.from("comments")
        .select("id, content, created_at, user_id, profiles!comments_user_id_fkey ( id, name, username, avatar_url )")
        .eq("post_id", postId).order("created_at", { ascending: true });
      if (r.error) throw r.error;
      area.innerHTML = "";
      (r.data || []).forEach(function (c) { area.appendChild(commentRow(c, postId, area, card)); });
      area.appendChild(commentForm(postId, area, card));
      var cnt = card.querySelector("[data-comment-count]");
      if (cnt) cnt.textContent = bn((r.data || []).length) + "টি মন্তব্য";
    } catch (e) {
      area.innerHTML = '<div class="loading-row">মন্তব্য লোড করা যায়নি</div>';
    }
  }

  function commentRow(c, postId, area, card) {
    var row = el("div", "comment-row");
    var author = c.profiles || { name: "ব্যবহারকারী" };
    var av = el("span");
    av.innerHTML = avatarHTML(author);
    av.style.cursor = "pointer";
    av.addEventListener("click", function () { navTo("profile", c.user_id); });
    row.appendChild(av);
    var bubble = el("div", "comment-bubble");
    var html = '<div class="c-name">' + esc(author.name) + '</div><div class="c-text">' + esc(c.content) + "</div>" +
      '<div class="comment-meta">' + esc(timeAgo(c.created_at));
    if (c.user_id === state.me.id) html += ' · <button class="comment-del" type="button">মুছুন</button>';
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
    input.type = "text"; input.placeholder = "মন্তব্য লিখুন…"; input.maxLength = 500;
    var btn = el("button", "btn btn-primary", "পাঠান");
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
    if (!text && !file) { toast("কিছু লিখুন বা একটি ছবি যোগ করুন", "error"); return; }
    var btn = this;
    btn.disabled = true; btn.textContent = "পোস্ট হচ্ছে…";
    try {
      var imageUrl = null;
      if (file) imageUrl = await uploadImage(file, "post");
      var ins = await sb.from("posts").insert({ user_id: state.me.id, content: text, image_url: imageUrl });
      if (ins.error) throw ins.error;
      $("composerText").value = "";
      state.composerImageFile = null;
      $("composerFile").value = "";
      $("composerPreview").classList.add("hidden");
      toast("পোস্ট করা হয়েছে ✅", "success");
      loadFeed();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "পোস্ট করুন";
    }
  });

  // ---------------- প্রোফাইল ----------------
  async function loadProfile(userId) {
    state.profileId = userId;
    try {
      var r = await sb.from("profiles").select("*").eq("id", userId).maybeSingle();
      if (r.error) throw r.error;
      if (!r.data) { toast("প্রোফাইল পাওয়া যায়নি", "error"); navTo("feed"); return; }
      var p = r.data;
      var cover = $("profCover"), coverFb = $("profCoverFallback");
      if (p.cover_url) { cover.src = p.cover_url; cover.classList.remove("hidden"); coverFb.classList.add("hidden"); }
      else { cover.classList.add("hidden"); coverFb.classList.remove("hidden"); }
      setAvatar("profAvatar", "profAvatarFallback", p);
      $("profName").textContent = p.name;
      $("profUsername").textContent = "@" + p.username;
      $("profBio").textContent = p.bio || "";
      var mine = p.id === state.me.id;
      $("editProfileBtn").classList.toggle("hidden", !mine);
      $("profileMsgBtn").classList.toggle("hidden", mine);
      var fb = $("followBtn");
      fb.classList.toggle("hidden", mine);
      if (!mine) {
        var on = isFollowing(p.id);
        fb.textContent = on ? "ফলো করছেন ✓" : "ফলো করুন";
        fb.className = "btn " + (on ? "btn-light" : "btn-primary");
        fb.onclick = function () {
          toggleFollow(p.id, fb).then(function () { loadProfile(p.id); });
        };
        $("profileMsgBtn").onclick = function () { openChatWith(p); };
      }
      $("profPostsTitle").textContent = mine ? "আমার পোস্টসমূহ" : p.name + "-এর পোস্টসমূহ";
      await loadProfileCounts(userId);
      var posts = await fetchPosts([userId], 50);
      var wrap = $("profilePosts");
      wrap.innerHTML = "";
      posts.forEach(function (post) { wrap.appendChild(postCard(post)); });
      $("profilePostsEmpty").classList.toggle("hidden", posts.length > 0);
    } catch (e) {
      toast("প্রোফাইল লোড করা যায়নি: " + errMsg(e), "error");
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

  // প্রোফাইল এডিট মোডাল
  function openEditModal() {
    $("editName").value = state.me.name || "";
    $("editBio").value = state.me.bio || "";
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
    btn.disabled = true; btn.textContent = "সংরক্ষণ হচ্ছে…";
    try {
      var patch = { name: $("editName").value.trim(), bio: $("editBio").value.trim() };
      var avFile = $("editAvatarFile").files[0];
      var cvFile = $("editCoverFile").files[0];
      if (avFile) patch.avatar_url = await uploadImage(avFile, "avatar");
      if (cvFile) patch.cover_url = await uploadImage(cvFile, "cover");
      var up = await sb.from("profiles").update(patch).eq("id", state.me.id).select().single();
      if (up.error) throw up.error;
      state.me = up.data;
      paintMe();
      closeEditModal();
      toast("প্রোফাইল হালনাগাদ হয়েছে ✅", "success");
      loadProfile(state.me.id);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      btn.disabled = false; btn.textContent = "সংরক্ষণ করুন";
    }
  });

  // ---------------- মানুষ ----------------
  async function loadPeople(query) {
    var list = $("peopleList");
    list.innerHTML = '<div class="loading-row">লোড হচ্ছে…</div>';
    try {
      var q = sb.from("profiles").select("*").neq("id", state.me.id)
        .order("created_at", { ascending: false }).limit(60);
      if (query) q = q.or("name.ilike.%" + query + "%,username.ilike.%" + query + "%");
      var r = await q;
      if (r.error) throw r.error;
      list.innerHTML = "";
      (r.data || []).forEach(function (p) { list.appendChild(personRow(p)); });
      $("peopleEmpty").classList.toggle("hidden", (r.data || []).length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("লোড করা যায়নি: " + errMsg(e), "error");
    }
  }
  function personRow(p) {
    var row = el("div", "person-row");
    var av = el("span"); av.innerHTML = avatarHTML(p);
    row.appendChild(av);
    var info = el("button", "person-info");
    info.innerHTML = '<div class="p-name">' + esc(p.name) + '</div><div class="p-user">@' + esc(p.username) + "</div>" +
      (p.bio ? '<div class="p-bio">' + esc(p.bio) + "</div>" : "");
    info.addEventListener("click", function () { navTo("profile", p.id); });
    row.appendChild(info);
    var acts = el("div", "person-actions");
    acts.innerHTML = followBtnHTML(p);
    var msgBtn = el("button", "btn btn-light", "💬");
    msgBtn.title = "মেসেজ পাঠান";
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
      var wrap = $("contactsList");
      wrap.innerHTML = "";
      (r.data || []).forEach(function (p) {
        var b = el("button", "contact-row");
        b.innerHTML = avatarHTML(p) + "<span>" + esc(p.name) + "</span>";
        b.addEventListener("click", function () { navTo("profile", p.id); });
        wrap.appendChild(b);
      });
      $("contactsEmpty").classList.toggle("hidden", (r.data || []).length > 0);
    } catch (e) { /* ডান কলাম ঐচ্ছিক */ }
  }

  // ---------------- নোটিফিকেশন ----------------
  var NOTIF_TEXT = {
    like: "আপনার পোস্টে লাইক দিয়েছেন 👍",
    comment: "আপনার পোস্টে মন্তব্য করেছেন 💬",
    follow: "আপনাকে ফলো করা শুরু করেছেন 👥",
  };
  async function loadNotifications() {
    var list = $("notifList");
    list.innerHTML = '<div class="loading-row">লোড হচ্ছে…</div>';
    try {
      var r = await sb.from("notifications")
        .select("*, profiles!notifications_actor_id_fkey ( id, name, username, avatar_url )")
        .eq("user_id", state.me.id).order("created_at", { ascending: false }).limit(60);
      if (r.error) throw r.error;
      list.innerHTML = "";
      (r.data || []).forEach(function (n) {
        var actor = n.profiles || { name: "কেউ" };
        var row = el("button", "notif-row" + (n.is_read ? "" : " unread"));
        row.innerHTML = avatarHTML(actor) +
          '<span class="notif-text"><b>' + esc(actor.name) + "</b> " + esc(NOTIF_TEXT[n.type] || "কার্যকলাপ") +
          '<br><span class="notif-time">' + esc(timeAgo(n.created_at)) + "</span></span>";
        row.addEventListener("click", function () {
          if (n.post_id) navTo("post", n.post_id);
          else navTo("profile", n.actor_id);
        });
        list.appendChild(row);
      });
      $("notifEmpty").classList.toggle("hidden", (r.data || []).length > 0);
      // পেজ খুললেই সব পড়া হিসেবে চিহ্নিত
      await sb.from("notifications").update({ is_read: true })
        .eq("user_id", state.me.id).eq("is_read", false);
      refreshBadges();
    } catch (e) {
      list.innerHTML = "";
      toast("নোটিফিকেশন লোড করা যায়নি: " + errMsg(e), "error");
    }
  }
  $("markAllReadBtn").addEventListener("click", async function () {
    await sb.from("notifications").update({ is_read: true })
      .eq("user_id", state.me.id).eq("is_read", false);
    document.querySelectorAll(".notif-row.unread").forEach(function (x) { x.classList.remove("unread"); });
    refreshBadges();
    toast("সব নোটিফিকেশন পড়া হয়েছে");
  });

  async function refreshBadges() {
    if (!state.me) return;
    try {
      var n = await sb.from("notifications").select("id", { count: "exact", head: true })
        .eq("user_id", state.me.id).eq("is_read", false);
      var m = await sb.from("messages").select("id", { count: "exact", head: true })
        .eq("receiver_id", state.me.id).eq("is_read", false);
      paintBadge($("notifBadge"), n.count || 0);
      paintBadge($("msgBadge"), m.count || 0);
    } catch (e) { /* ব্যাজ ঐচ্ছিক */ }
  }
  function paintBadge(elm, count) {
    if (count > 0) { elm.textContent = bn(count); elm.classList.remove("hidden"); }
    else elm.classList.add("hidden");
  }

  // ---------------- মেসেজ / চ্যাট ----------------
  async function loadConversations() {
    var list = $("convList");
    list.innerHTML = '<div class="loading-row">লোড হচ্ছে…</div>';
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
        var c = byPeer[pid];
        var p = profiles[pid] || { name: "ব্যবহারকারী", username: "" };
        var row = el("button", "conv-row" + (state.chatPeer && state.chatPeer.id === pid ? " active" : ""));
        row.innerHTML = avatarHTML(p) +
          '<span class="conv-info"><span class="conv-name">' + esc(p.name) + "</span><br>" +
          '<span class="conv-last' + (c.unread ? " unread" : "") + '">' +
          (c.last.sender_id === state.me.id ? "আপনি: " : "") + esc(c.last.content) + "</span></span>" +
          (c.unread ? '<span class="conv-badge">' + bn(c.unread) + "</span>" : "");
        row.addEventListener("click", function () { openChatWith(p); });
        list.appendChild(row);
      });
      $("convEmpty").classList.toggle("hidden", peerIds.length > 0);
    } catch (e) {
      list.innerHTML = "";
      toast("চ্যাট লোড করা যায়নি: " + errMsg(e), "error");
    }
  }

  function openChatWith(profile) {
    state.chatPeer = profile;
    navTo("messages");
    $("chatPlaceholder").classList.add("hidden");
    $("chatWindowCol").classList.remove("hidden");
    $("chatListCol").classList.add("mobile-hidden");
    setAvatar("chatPeerAvatar", "chatPeerFallback", profile);
    $("chatPeerName").textContent = profile.name;
    $("chatPeerUsername").textContent = "@" + profile.username;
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
        wrap.innerHTML = '<div class="empty-state"><div class="empty-ico">👋</div><h3>নতুন কথোপকথন</h3><p>' +
          esc(peer.name) + "-কে প্রথম মেসেজটি পাঠান।</p></div>";
      }
      msgs.forEach(function (m) {
        var row = el("div", "msg-row" + (m.sender_id === state.me.id ? " mine" : ""));
        var bubble = el("div", "msg-bubble");
        bubble.innerHTML = esc(m.content) + '<div class="msg-time">' + esc(clockTime(m.created_at)) +
          (m.sender_id === state.me.id && m.is_read ? " · দেখা হয়েছে" : "") + "</div>";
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
      toast("মেসেজ পাঠানো যায়নি: " + errMsg(e), "error");
    }
  });

  // ---------------- সেটিংস ----------------
  function fillSettings() {
    if (!state.me) return;
    $("setName").value = state.me.name || "";
    $("setBio").value = state.me.bio || "";
  }
  $("settingsForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    try {
      var up = await sb.from("profiles")
        .update({ name: $("setName").value.trim(), bio: $("setBio").value.trim() })
        .eq("id", state.me.id).select().single();
      if (up.error) throw up.error;
      state.me = up.data;
      paintMe();
      toast("সেটিংস সংরক্ষিত হয়েছে ✅", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  });
  $("passwordForm").addEventListener("submit", async function (ev) {
    ev.preventDefault();
    var pw = $("setNewPassword").value;
    if (!pw || pw.length < 6) { toast("পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে", "error"); return; }
    try {
      var r = await sb.auth.updateUser({ password: pw });
      if (r.error) throw r.error;
      $("setNewPassword").value = "";
      toast("পাসওয়ার্ড বদলানো হয়েছে ✅", "success");
    } catch (e) {
      toast(errMsg(e), "error");
    }
  });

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
      if (configured) toast("সংযোগে সমস্যা: " + errMsg(e), "error");
    }
  })();

  window.addEventListener("hashchange", function () {
    var postId = checkHash();
    if (postId && state.me) navTo("post", postId);
  });
})();
