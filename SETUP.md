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

> **Note:** The site's UI language is **English** (v2 onwards).

## ধাপ ২ — API কী বসান

1. Supabase Dashboard → **Project Settings → API**
2. `config.js` ফাইল খুলে বসান:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** কী → `SUPABASE_ANON_KEY`

## ধাপ ৩ — ইমেইল যাচাই (৬-সংখ্যার কোড) — মালিকের ড্যাশবোর্ড ধাপ

v3 থেকে সাইনআপে **৬-সংখ্যার কোড** দিয়ে ইমেইল যাচাইয়ের সিস্টেম আছে। এটি চালু
করতে Supabase ড্যাশবোর্ডে দুটি ধাপ লাগবে (এগুলো কোডে করা যায় না):

1. **Authentication → Providers → Email** → **"Confirm email" চালু** করুন।
2. **Authentication → Email Templates → "Confirm signup"** টেমপ্লেটে
   `{{ .Token }}` লেখাটি অবশ্যই রাখুন — এতে ব্যবহারকারী ইমেইলে ৬-সংখ্যার কোড
   পাবেন, যা সাইটের যাচাই স্ক্রিনে বসালেই অ্যাকাউন্ট সক্রিয় হবে।

"Confirm email" **বন্ধ** রাখলেও সাইট চলবে — তখন সাইনআপের সঙ্গে সঙ্গে সরাসরি
অ্যাকাউন্টে ঢোকা যাবে (কোড লাগবে না)। কোড সিস্টেম শুধু চালু থাকলেই কাজ করে।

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

## ফাইল পরিচিতি

| ফাইল | কাজ |
|---|---|
| `index.html` | পুরো অ্যাপের কাঠামো (SPA) |
| `styles.css` | Facebook-ধাঁচের ডিজাইন, ডার্ক মোডসহ |
| `app.js` | সব ফিচারের লজিক (অথ, ফিড, প্রোফাইল, চ্যাট…) |
| `config.js` | শুধু এখানে Supabase URL ও anon key বসাতে হয় |
| `schema.sql` | ডাটাবেসের সবকিছু — একবার Run করলেই তৈরি |
| `migration-v2.sql` | v1 ডাটাবেসকে v2-তে নেওয়ার মাইগ্রেশন (শুধু পুরনো সেটআপে) |
| `migration-v3.sql` | v2 ডাটাবেসকে v3-তে নেওয়ার মাইগ্রেশন (রিঅ্যাকশন, স্টোরি, রিপোর্ট…) |
