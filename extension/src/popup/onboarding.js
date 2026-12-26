"use strict";
document.getElementById("openWA").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://web.whatsapp.com/" });
});
document.getElementById("openPopupHint").addEventListener("click", async () => {
  await chrome.storage.local.set({ onboardingCompleted: true });
  window.close();
});