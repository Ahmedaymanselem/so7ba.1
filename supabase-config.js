/* SO7BA browser configuration. */
window.SO7BA_SUPABASE = {
  url: "https://hwrqnpotgemiwifemohb.supabase.co",
  key: "sb_publishable_dft0W0uPmf7vUJWlqtVYSQ_hHzKvU7d"
};
window.SO7BA_DB = window.SO7BA_SUPABASE;
try { window.SO7BA_DB_CLIENT = window.supabase.createClient(window.SO7BA_DB.url, window.SO7BA_DB.key); } catch (e) { window.SO7BA_DB_CLIENT = null; }

/* Web Push public key (VAPID). The private half lives in the push function secrets. */
window.SO7BA_VAPID = "BCNetsdk_eGiSvn__pAUcycRV9EPEAWu6LuwneRCjFTCLDgjdSv-Lr3_CdgWE1cOlgKs8h49Al10oljfAWXBxKE";
