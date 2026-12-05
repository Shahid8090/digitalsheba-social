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

> **Note:** The site's UI language is **English** (v2 onwards).

## ধাপ ২ — API কী বসান

1. Supabase Dashboard → **Project Settings → API**
2. `config.js` ফাইল খুলে বসান:
   - **Project URL** → `SUPABASE_URL`
   - **anon public** কী → `SUPABASE_ANON_KEY`

## ধাপ ৩ — ইমেইল নিশ্চিতকরণ বন্ধ করুন (সুপারিশকৃত)

তাৎক্ষণিক সাইনআপের জন্য: **Authentication → Providers → Email** →
**"Confirm email" বন্ধ** করে দিন। চালু রাখলেও চলবে — তখন ব্যবহারকারীকে প্রথমে
ইমেইলের লিংকে ক্লিক করে নিশ্চিত করতে হবে, অ্যাপ সেই বার্তাই দেখাবে।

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
