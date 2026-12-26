# Indonesian onboarding

The static onboarding page opens on a fresh installation via `chrome.runtime.onInstalled`.
To register the listener in a classic Manifest V3 service worker, add:

```js
importScripts("onboarding.js");
```

at the top level of `src/background/serviceWorker.js`. See the linked pull request for the integration.
The guide can also be opened directly using `chrome.runtime.getURL("src/popup/onboarding.html")`.
