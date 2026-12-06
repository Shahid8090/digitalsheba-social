// ============================================================================
// DigitalSheba Social — কনফিগারেশন
// Supabase Dashboard → Project Settings → API থেকে দুটি মান কপি করে বসান:
//   1) Project URL      → SUPABASE_URL
//   2) anon public key  → SUPABASE_ANON_KEY
// শুধু এই ফাইলটাই বদলাতে হবে; বাকি সব কোড এখান থেকেই মান পড়ে।
// ============================================================================
window.APP_CONFIG = {
  SUPABASE_URL: "https://zpgpcyksjqkrgfxhotpw.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwZ3BjeWtzanFrcmdmeGhvdHB3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NzMxMDQsImV4cCI6MjExMjA0OTEwNH0.XTSNfIHLaIvLB6lHJgOsbX4kEbwRIqC0gmdBYhXy5x0",
  // Web Push (VAPID) public key — PUBLIC by design, safe to ship. The matching
  // private key lives ONLY in push-secrets.local.txt + the send-push Edge
  // Function secrets; it must never be committed or put in the deploy zip.
  // Generated 2026-12-07 (batch-2 item 9, v8.1).
  VAPID_PUBLIC_KEY: "BG4z63aDy2CAauoMC995OHvhtH1b1lMMHtrurAlN5m8VV5OpJkrGFDbsSxV0MgUOEYE3V5KbwtBpGxAScQLsuUQ",
};
