/* Único lugar do endereço do Apps Script.
   Cole o URL que termina em /exec depois de implantar o app da web.
   Vazio: a aba Aguardando aprovação aparece, mas não grava na planilha. */
window.UJUMP_CONFIG = {
  approvalWebAppUrl: "https://script.google.com/macros/s/AKfycbyYriL9avePJkZiFG1MSoPScuQJKPeDmeWInfo2-JPwBzeqMCvmg7Y7K8GU57IK5vHn/exec",
  vapidPublicKey: "BKaUNrBNcqDtie6KpOn2E4EzanrSNWvmFY2XuNMAAV_iAWJ2Tdx24jH8o68zw8vlg_HwBT2ulDgvC-eDYyDkjN8",
  pushApiUrl: "https://ijjhtfryawtjoxvprjix.supabase.co/functions/v1/ujump-push",
  aiApiUrl: "https://ijjhtfryawtjoxvprjix.supabase.co/functions/v1/demandas-ai",
  uploadApiUrl: "https://ijjhtfryawtjoxvprjix.supabase.co/functions/v1/ujump-upload",
};
