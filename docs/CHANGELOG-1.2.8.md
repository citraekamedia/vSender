# vSender 1.2.8 — Chat opening hotfix

- Navigate to WhatsApp Web's public click-to-chat URL instead of selecting search results by unstable DOM selectors.
- Verify complete recipient phone number from the active conversation or dedicated contact information fields before sending; uncertain identity fails closed.
- Explicit invalid-number dialogs are distinguished from generic search failures.
- Bound content-script messaging and chat readiness timeouts; wait for pending retry deadlines rather than terminating a queue early.
- Avoid automatic resending after uncertain send or browser restart during a send. Pause to require manual inspection. Do not automatically dispatch a second send action if the UI confirmation times out.
- Preserve existing CSV/XLSX, templates, media, queue, scheduling, and onboarding.
- Tests use mocked browser/DOM state and synthetic contacts only. Live WhatsApp Web testing is still required, including a saved contact with a visible name and an unsaved contact who has consented.
- Navigation reloads the WhatsApp Web tab; avoid keeping unsent drafts in that tab during testing.
- A green "Sent" status reflects the existing UI-based confirmation, not a WhatsApp delivery receipt.

## Local verification
```sh
npm ci
npm test -- --runInBand
npm run lint
npm run validate:manifest
npm run package
```
