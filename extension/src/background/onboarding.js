// Imported by service worker to display onboarding exactly once per installation.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'install') return;
  const { onboardingCompleted } = await chrome.storage.local.get('onboardingCompleted');
  if (!onboardingCompleted) {
    await chrome.tabs.create({ url: chrome.runtime.getURL('src/popup/onboarding.html') });
  }
});