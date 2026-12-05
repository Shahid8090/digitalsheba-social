# DigitalSheba Social — সেটআপ গাইড

Facebook-ধাঁচের সোশ্যাল ওয়েবসাইট (পোস্ট, লাইক, মন্তব্য, ফলো, নোটিফিকেশন, রিয়েলটাইম চ্যাট)।
ব্যাকএন্ড: **Supabase** (Auth + Postgres + Storage + Realtime)। ফ্রন্টএন্ড: এই ফোল্ডারের স্ট্যাটিক ফাইল।

## ধাপ ১ — ডাটাবেস তৈরি করুন

1. Supabase Dashboard → আপনার প্রজেক্ট → **SQL Editor**
2. `schema.sql` ফাইলের পুরো লেখা কপি করে পেস্ট করুন → **Run**
   - এতে সব টেবিল (profiles, posts, likes, comments, follows, notifications, messages,
     friend_requests, saves, blocks), RLS পলিসি, `media` স্টোরেজ বাকেট ও Realtime সেটিং তৈরি হয়ে যাবে।

> **আগের (v1) ডাটাবেস থাকলে:** schema.sql আবার না চালিয়ে শুধু `migration-v2.sql`
> ফাইলটি SQL Editor-এ একবার Run করুন — এতে v2-এর নতুন কলাম (city, work, education,
> website, status_note, last_seen, show_active, verified), নতুন টেবিল (friend_requests,
> saves, blocks) ও নোটিফিকেশনের বাড়তি type যোগ হবে। পুরনো ডেটা অক্ষত থাকবে।

> **আগের (v2) ডাটাবেস থাকলে (v3 আপডেট):** একইভাবে `migration-v3.sql` ফাইলটি
> SQL Editor-এ একবার Run করুন — এতে যোগ হবে: রিঅ্যাকশন (likes.type, নতুন
> comment_likes টেবিল), পোস্টের visibility/shared_post_id/is_edited, কমেন্টের
> parent_id (রিপ্লাই)/is_edited, messages.image_url (চ্যাটে ছবি), নতুন stories,
> story_views ও reports টেবিল, profiles.dob/gender এবং নোটিফিকেশনের 'share'
> type + detail কলাম। পুরনো ডেটা অক্ষত থাকবে।

> **আগের (v3) ডাটাবেস থাকলে (v4 আপডেট):** একইভাবে `migration-v4.sql` ফাইলটি
> SQL Editor-এ একবার Run করুন — এতে যোগ হবে: posts.video_url (ভিডিও পোস্ট ও
> রিলস), messages.audio_url / video_url / call_info (ভয়েস মেসেজ, ভিডিও মেসেজ,
> কলের রেকর্ড) এবং নোটিফিকেশনের 'call' type (মিসড কল)। পুরনো ডেটা অক্ষত থাকবে।

> **Note:** The site's UI language is **English** (v2 onwards).

> **v4.2 আপডেট:** কোনো ডাটাবেস বদল লাগে না — শুধু ফাইলগুলো (`index.html`,
> `styles.css`, `app.js`, `favicon.svg`) আবার আপলোড করলেই হবে। (পারস্পরিক বন্ধু,
> চ্যাটে টাইপিং ইন্ডিকেটর ও দিনের বিভাজক, লিংকিফাই + See more, ফিড ভিডিও
> অটোপ্লে, সেশন-মেয়াদ পাহারা — সবই ক্লায়েন্ট-সাইড।)

> **আগের (v4) ডাটাবেস থাকলে (v5 আপডেট):** একইভাবে `migration-v5.sql` ফাইলটি
> SQL Editor-এ Run করুন — posts টেবিলে নতুন কলাম যোগ হবে (tagged,
> location, feeling, bg_color) আর নোটিফিকেশনে 'tag' type চালু হবে (কেউ
> পোস্টে ট্যাগ করলে নোটিফিকেশন)। পুরনো ডেটা অক্ষত থাকবে। v5-এ যা নতুন:
> Instagram-ধাঁচে ফুল-স্ক্রিন রিলস (টপবার লুকানো), টপবারের "+" Create মেনু,
> ফুল-স্ক্রিন "New post" কম্পোজার (ট্যাগ/লোকেশন/ফিলিং/রঙিন ব্যাকগ্রাউন্ড),
> অন্য অ্যাপে শেয়ার + লিংক কপি, "DS" অ্যানিমেটেড লোডিং স্ক্রিন, আর সব
> ভিডিওতে একটাই গ্লোবাল সাউন্ড সেটিং।

## ধাপ ২ — API কী বসান

1. Supabase Dashboard → **Project Settings → API**
2. `config.js` ফাইল খুলে বসান:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** কী → `SUPABASE_ANON_KEY`

## ধাপ ৩ — ইমেইল যাচাই (লিংক-ভিত্তিক) — মালিকের ড্যাশবোর্ড ধাপ

সাইনআপে ইমেইল যাচাই হয় **কনফার্মেশন লিংক** দিয়ে: ব্যবহারকারী ইমেইলে একটি
লিংক পান, তাতে ক্লিক করলেই অ্যাকাউন্ট সক্রিয় হয়, তারপর সাইটে ফিরে লগ ইন করেন।

> **কেন কোড নয়?** Supabase-এর ইমেইল টেমপ্লেট সম্পাদনা করতে **কাস্টম SMTP**
> লাগে; কাস্টম SMTP ছাড়া ড্যাশবোর্ড টেমপ্লেট বদলাতে দেয় না, আর ডিফল্ট
> টেমপ্লেটে শুধু লিংক থাকে — কোনো ৬-সংখ্যার কোড থাকে না। তাই যাচাই লিংক-ভিত্তিক।
> পরে কাস্টম SMTP সেট করলে টেমপ্লেটে `{{ .Token }}` রেখে কোড-ভিত্তিক
> যাচাইও চালু করা যাবে (তখন কোড-লেখার স্ক্রিন আবার যোগ করতে হবে)।

ড্যাশবোর্ডে যা লাগবে:

1. **Authentication → Providers → Email** → **"Confirm email" চালু** করুন।
2. **Authentication → URL Configuration**:
   - **Site URL** = সাইটের ঠিকানা (যেমন `https://digitalsheba.pro.bd`)
   - **Redirect URLs**-এ একই ঠিকানাটি যোগ করুন — নাহলে কনফার্মেশন/রিসেট
     লিংকে ক্লিক করলে ব্যবহারকারী সাইটে ফিরতে পারবেন না।

"Confirm email" **বন্ধ** রাখলেও সাইট চলবে — তখন সাইনআপের সঙ্গে সঙ্গে সরাসরি
অ্যাকাউন্টে ঢোকা যাবে (লিংক লাগবে না)।

## ধাপ ৪ — সাইটটি অনলাইনে দিন (Netlify)

1. [app.netlify.com](https://app.netlify.com) → **Add new site → Deploy manually**
2. এই পুরো ফোল্ডারটি (`index.html`, `styles.css`, `config.js`, `app.js`) টেনে আপলোড করুন
3. একটি ঠিকানা পাবেন, যেমন: `digitalsheba-social.netlify.app`

(Vercel-এও একইভাবে ফোল্ডারটি ডেপ্লয় করা যায়।)

## ধাপ ৫ — নিজের ডোমেইন জুড়ুন (digitalsheba.pro.bd)

1. Netlify → **Site settings → Domain management → Add custom domain** →
   `digitalsheba.pro.bd` যোগ করুন
2. ready.bd ড্যাশবোর্ড → আপনার ডোমেইনের **DNS** →
   একটি **CNAME** রেকর্ড যোগ করুন:
   - Name/Host: (সাবডোমেইন অংশ, যেমন শুধু ডোমেইনটি নিজেই হলে `@` বা খালি)
   - Target/Value: `digitalsheba-social.netlify.app` (আপনার Netlify ঠিকানা)
3. কয়েক মিনিট অপেক্ষা করুন — Netlify নিজে থেকেই ফ্রি SSL (HTTPS) চালু করে দেবে।

ব্যস! এবার `https://digitalsheba.pro.bd` খুললেই সাইট লাইভ।

## অডিও / ভিডিও কল (v4) — যেভাবে কাজ করে

- কল হয় **WebRTC** দিয়ে; সিগন্যালিং (কে কল করছে, accept/reject, SDP, ICE)
  যায় **Supabase Realtime broadcast** চ্যানেল `calls-<user_id>` দিয়ে — কলের
  জন্য আলাদা কোনো টেবিল নেই। চ্যাটের ইতিহাসে শুধু কলের রেকর্ড (সময়সহ) থাকে।
- ভিডিও কলের লক্ষ্য **HD 720p** (1280×720), বিটরেট সর্বোচ্চ ~2.5 Mbps।
- ICE-এর জন্য শুধু **Google STUN** সার্ভার ব্যবহার হয় — **কোনো TURN সার্ভার
  নেই**। ফলে কিছু কঠোর/সিমেট্রিক NAT বা মোবাইল নেটওয়ার্কে কল সংযুক্ত
  নাও হতে পারে; বেশিরভাগ সাধারণ Wi-Fi/মোবাইল নেটওয়ার্কে কল চলবে।
- কল পেতে হলে অন্য পক্ষকে সাইটে লগ ইন থাকতে হবে (ইনবক্স চ্যানেল তখনই খোলা থাকে)।

## ফাইল পরিচিতি

| ফাইল | কাজ |
|---|---|
| `index.html` | পুরো অ্যাপের কাঠামো (SPA) |
| `styles.css` | Facebook-ধাঁচের ডিজাইন, ডার্ক মোডসহ |
| `app.js` | সব ফিচারের লজিক (অথ, ফিড, প্রোফাইল, চ্যাট…) |
| `config.js` | শুধু এখানে Supabase URL ও anon key বসাতে হয় |
| `favicon.svg` | ব্রাউজার ট্যাবের আইকন (নীল বর্গে সাদা "DS") |
| `schema.sql` | ডাটাবেসের সবকিছু — একবার Run করলেই তৈরি |
| `migration-v2.sql` | v1 ডাটাবেসকে v2-তে নেওয়ার মাইগ্রেশন (শুধু পুরনো সেটআপে) |
| `migration-v3.sql` | v2 ডাটাবেসকে v3-তে নেওয়ার মাইগ্রেশন (রিঅ্যাকশন, স্টোরি, রিপোর্ট…) |
| `migration-v4.sql` | v3 ডাটাবেসকে v4-তে নেওয়ার মাইগ্রেশন (ভিডিও পোস্ট/রিলস, ভয়েস ও ভিডিও মেসেজ, কল) |
| `migration-v5.sql` | v4 ডাটাবেসকে v5-তে নেওয়ার মাইগ্রেশন (পোস্টে ট্যাগ/লোকেশন/ফিলিং/রঙিন ব্যাকগ্রাউন্ড কলাম + 'tag' নোটিফিকেশন) |
