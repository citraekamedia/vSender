/**
 * Content Script - WhatsApp Web Injected Script
 *
 * Handles chat opening/search and message sending inside WhatsApp Web.
 * Chat opening and sending are deliberately separated so background
 * orchestration can survive page reloads.
 *
 * v1.2.8 — production build
 */

// Set to true only during local development
const DEBUG = false;

function isExtensionValid() {
  try {
    return typeof chrome !== 'undefined' && !!chrome.runtime && !!chrome.runtime.id;
  } catch {
    return false;
  }
}

if (!isExtensionValid()) {
  // Extension context is invalidated or not available; do not initialize
} else {
  // If an older instance or listener was previously registered, disarm its cleanup hook
  if (typeof window.__waBulkSenderCleanup === 'function') {
    try { window.__waBulkSenderCleanup(); } catch {}
  }
  window.__waBulkSenderRuntimeId = chrome.runtime.id;
  window.waBulkSenderInjected = true;

  function dbg(...args) { if (DEBUG) console.log('[WAAutomation]', ...args); }

  function safeSendMessage(message) {
    if (!isExtensionValid()) return Promise.resolve(null);
    try {
      return chrome.runtime.sendMessage(message).catch(err => {
        if (err?.message?.includes('Extension context invalidated')) return null;
        dbg('safeSendMessage error:', err?.message);
        return null;
      });
    } catch {
      return Promise.resolve(null);
    }
  }


  const WASelectors = {
    // Compose
    messageInput: '[data-testid="conversation-compose-box-input"], div[role="textbox"][contenteditable="true"][aria-label*="Type a message"], div[role="textbox"][contenteditable="true"][data-tab="10"], footer [contenteditable="true"]',
    sendButton: '[data-testid="compose-btn-send"], footer button[aria-label="Send"], footer span[data-icon="send"], footer span[data-icon="wds-ic-send-filled"], footer span[data-icon*="send"], footer button:has(span[data-icon*="send"])',

    // Attachments & Media — selector order: testid first, then aria-label, avoid over-broad icons
    chatPanel: '#main',
    chatHeader: '[data-testid="conversation-header"], header.pane-chat-header',
    chatContactName: '#main [data-testid="conversation-info-header-chat-title"], #main header span[dir="auto"][title]',
    attachButton: '[data-testid="attach-menu-plus"], [data-testid="conversation-clip"], footer [data-icon="plus"], footer [data-icon="attach-menu-plus"], footer button[aria-label="Attach"], footer [data-testid="clip"]',
    mediaFileInput: 'input[type="file"][accept*="image"], input[type="file"]',
    mediaPreview: '[data-testid="media-caption-input-container"], [data-testid="media-viewer-modal"], div[data-animate-media-viewer="true"], div[role="dialog"]:has([data-testid="media-caption-input-container"])',
    mediaCaptionInput: '[data-testid="media-caption-input-container"] [contenteditable="true"], [data-testid="media-caption-input-container"] [role="textbox"], div[contenteditable="true"][aria-label*="caption" i], div[contenteditable="true"][aria-label*="Add a caption" i]',
    mediaSendButton: '[data-testid="send"], [data-testid="compose-btn-send"], span[data-icon="send"], div[role="button"][aria-label="Send"], button[aria-label="Send"], [data-testid="media-preview-send"]',

    // State detection – fallbacks are critical for WA Business
    startupScreen: '[data-testid="startup"]',
    qrCode: '[data-testid="qrcode"], canvas[aria-label="Scan me!"]',
    invalidNumberPopup: '[data-testid="popup-contents"], [role="dialog"]',
    okButton: '[data-testid="popup-controls-ok"], [role="dialog"] button',

    // Side panel – CRITICAL: WA Web uses #side, WA Business uses #pane-side
    sidePanel: '#side, #pane-side',

    // In-page chat opening & navigation
    newChatButton: 'button[aria-label="New chat"], [data-testid="chatlist-header-new-chat-action"], span[data-icon="new-chat-outline"], span[data-icon="chat"], button:has(span[data-icon*="chat"]), [data-testid="menu-bar-chat"]',
    newChatSearchInput: 'input[data-tab="3"], div[data-tab="3"], [role="textbox"][aria-label*="Search"], input[aria-label*="Search"], [data-testid="chat-list-search"] input',
    backButton: 'button[aria-label="Back"], span[data-icon="back"], [data-testid="back"]',

    // Left panel selectors (for injected button)
    leftPanelRailButtons: 'button[aria-label="Chats"], div[role="button"][aria-label="Chats"], [data-testid="menu-bar-chats"], [data-testid="menu-bar-chat"], span[data-icon="chats-filled"], span[data-icon="chats-outline"], span[data-icon="chat-refreshed"], button[aria-label="Status"], div[role="button"][aria-label="Status"], span[data-icon="status-outline"], span[data-icon="status-refreshed"], button[aria-label="Channels"], div[role="button"][aria-label="Channels"], span[data-icon="newsletter-outline"], button[aria-label="Communities"], div[role="button"][aria-label="Communities"], span[data-icon="community-outline"]',
    leftPanelSideHeader: '#side header, #pane-side header'
  };

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function waitForElement(selector, timeout = 10000, context = document) {
    return new Promise((resolve) => {
      if (!isExtensionValid()) {
        resolve(null);
        return;
      }
      const existing = context.querySelector(selector);
      if (existing) {
        resolve(existing);
        return;
      }

      const observer = new MutationObserver(() => {
        if (!isExtensionValid()) {
          observer.disconnect();
          resolve(null);
          return;
        }
        const el = context.querySelector(selector);
        if (el) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(el);
        }
      });

      observer.observe(document.body, {
        childList: true,
        subtree: true
      });

      const timer = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeout);
    });
  }

  async function waitForCondition(checkFn, timeout = 10000, interval = 200) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      // Guard: page may have navigated away or context invalidated mid-poll
      if (!isExtensionValid() || !document.body) return null;
      try {
        const result = checkFn();
        if (result) return result;
      } catch (e) {
        // DOM may be torn down during navigation — bail safely
        dbg('waitForCondition DOM error, stopping poll', e.message);
        return null;
      }
      await sleep(interval);
    }
    return null;
  }

  async function isWhatsAppReady() {
    // Check for QR code / login screen
    const qr = document.querySelector(WASelectors.qrCode);
    if (qr) {
      dbg('QR code detected – not ready');
      return false;
    }

    // Check for startup/loading screen
    const startup = document.querySelector(WASelectors.startupScreen);
    if (startup) {
      dbg('Startup screen detected – not ready');
      return false;
    }

    // Primary: check for the side panel (#side for WA Web, #pane-side for WA Business)
    const side = document.querySelector(WASelectors.sidePanel);
    if (side) return true;

    // Fallback: check for the #app container with chat panel rendered
    const app = document.getElementById('app');
    if (app) {
      const hasChatPanel = document.querySelector(WASelectors.chatPanel);
      if (hasChatPanel) return true;
    }

    dbg('No ready indicators found');
    return false;
  }

  function detectInvalidNumberPopup() {
    for (const popup of document.querySelectorAll('[data-testid="popup-contents"], [role="dialog"]')) {
      const text = (popup.textContent || '').trim();
      if (/phone number (?:shared via url )?is invalid|not on whatsapp|not registered on whatsapp|nomor telepon.{0,40}(?:tidak valid|tidak terdaftar)|nomor.{0,30}tidak ada di whatsapp/i.test(text)) {
        return { success: false, invalidNumber: true, error: text.slice(0, 200) };
      }
    }
    return null;
  }

  /**
   * Check if an element actually contains the expected text.
   * @param {Element} element
   * @param {string} expectedText
   * @returns {boolean}
   */
  /**
   * Set text in a contenteditable element reliably for WhatsApp Web.
   * @param {Element} element - The contenteditable element
   * @param {string} text - Text to set
   * @returns {Promise<boolean>} Whether text was successfully set
   */
  async function setInputText(element, text) {
    element.focus();

    // Clear any existing content first
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);

    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].length > 0) {
        document.execCommand('insertText', false, lines[i]);
      }
      if (i < lines.length - 1) {
        element.dispatchEvent(new KeyboardEvent('keydown', {
          bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: true
        }));
      }
    }

    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));

    return !!(await waitForCondition(() => verifyInputHasText(element, text), 1500, 100));
  }

  async function simulateTyping(element, text, charDelay = 50) {
    element.focus();
    document.execCommand('selectAll', false, null);
    document.execCommand('delete', false, null);

    for (const char of text) {
      if (char === '\n') {
        element.dispatchEvent(new KeyboardEvent('keydown', {
          bubbles: true, cancelable: true, key: 'Enter', code: 'Enter', keyCode: 13, shiftKey: true
        }));
      } else {
        document.execCommand('insertText', false, char);
      }
      element.dispatchEvent(new InputEvent('input', { bubbles: true }));
      const jitter = charDelay * 0.3;
      const delay = charDelay + (Math.random() * 2 - 1) * jitter;
      await sleep(Math.max(10, delay));
    }
  }

  // Match a complete phone number, never a suffix, name or arbitrary header text.
  function matchesPhone(value, expected) {
    const candidates = String(value || '').match(/\+?\d[\d ().-]{5,24}\d/g) || [];
    return candidates.some(candidate => candidate.replace(/\D/g, '') === expected);
  }

  function isChatAlreadyOpen(digits) {
    const header = document.querySelector('#main header');
    const input = document.querySelector('#main footer [contenteditable="true"]');
    if (!header || !input) return false;
    const title = document.querySelector(WASelectors.chatContactName);
    return matchesPhone(input.getAttribute('aria-label'), digits)
      || matchesPhone(title?.getAttribute('title'), digits)
      || matchesPhone(title?.textContent, digits);
  }

  async function isChatOpenOrVerify(digits) {
    if (!/^[1-9]\d{6,14}$/.test(digits)) return false;
    if (isChatAlreadyOpen(digits)) return true;

    // Saved contacts may have a name rather than a number in the header.
    // Use only the dedicated contact information drawer, never a generic section.
    const header = document.querySelector('#main header');
    if (!header || !document.querySelector('#main footer [contenteditable="true"]')) return false;
    const profile = header.querySelector('[data-testid="conversation-info-header"], [title="Profile details"]');
    const drawerSelector = '[data-testid="contact-info-drawer"], [data-testid="drawer-right"]';
    if (!profile || document.querySelector(drawerSelector)) return false;
    profile.click();
    const drawer = await waitForElement(drawerSelector, 3000);
    if (!drawer) return false;
    const number = await waitForCondition(() => {
      const fields = drawer.querySelectorAll('[data-testid="contact-info-phone-number"], [data-testid="phone-number"], a[href^="tel:"]');
      return Array.from(fields).some(field => matchesPhone(field.getAttribute('href') || field.textContent, digits));
    }, 3000);
    const close = drawer.querySelector('[data-testid="btn-closer"], button[aria-label="Close"], button[aria-label="Tutup"]');
    if (!close) return false;
    close.click();
    const closed = await waitForCondition(() => !document.querySelector(drawerSelector), 3000);
    return !!number && !!closed && document.querySelector('#main header') === header;
  }

  async function handleOpenChat(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!/^[1-9]\d{6,14}$/.test(digits)) {
      return { success: false, invalidNumber: true, error: 'Invalid international phone number' };
    }
    const invalid = detectInvalidNumberPopup();
    if (invalid) return invalid;
    if (await isChatOpenOrVerify(digits)) return { success: true, method: 'verified_open' };
    return { success: false, error: 'Recipient could not be verified in the active chat' };
  }

  async function waitForOpenedChat(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!/^[1-9]\d{6,14}$/.test(digits)) return { success: false, invalidNumber: true, error: 'Invalid international phone number' };
    const state = await waitForCondition(() => detectInvalidNumberPopup()
      || (document.querySelector('#main footer [contenteditable="true"]') && { composer: true }), 25000, 250);
    if (state?.invalidNumber) return state;
    if (!state) return { success: false, error: 'Chat did not load; check WhatsApp Web login and connectivity' };
    // The composer can render for the previous conversation before the new
    // header updates. Allow the complete recipient identity to settle first.
    const settled = await waitForCondition(() => detectInvalidNumberPopup()
      || (isChatAlreadyOpen(digits) && { success: true }), 5000, 250);
    if (settled?.invalidNumber) return settled;
    const verified = settled?.success || await isChatOpenOrVerify(digits);
    return verified ? { success: true, method: 'verified_navigation' }
      : { success: false, error: 'Chat opened but exact recipient could not be verified; inspect manually' };
  }

  async function sendTextMessage(message, humanTyping = false) {
    const input = await waitForElement(WASelectors.messageInput, 10000);
    if (!input) return { success: false, error: 'Message input not found' };

    input.click();
    input.focus();
    await sleep(300);

    if (humanTyping) {
      await simulateTyping(input, message, 40);
    } else {
      const insertSuccess = await setInputText(input, message);
      if (!insertSuccess) return { success: false, error: 'Message text could not be verified' };
    }

    await sleep(300);

    // Step 1: Attempt to send via Send button click (single click only)
    const sendBtn = await waitForElement(WASelectors.sendButton, 5000);
    if (sendBtn) {
      const clickTarget = sendBtn.closest('button') || sendBtn.closest('[role="button"]') || sendBtn;
      if (typeof clickTarget.click === 'function') {
        clickTarget.click();
      } else {
        clickTarget.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      }
    } else {
      // Fallback: If no send button appeared, trigger Enter key once on the input
      triggerEnterKey(input);
    }

    // Step 2: Wait for input text to clear (indicates message was consumed and sent by WhatsApp)
    const inputCleared = await waitForCondition(() => {
      const curInput = document.querySelector(WASelectors.messageInput);
      if (!curInput) return false;
      const curText = (curInput.textContent || curInput.innerText || '').trim();
      return curText === '';
    }, 4000, 150);

    if (!inputCleared) {
      return { success: false, error: 'Message input did not clear after send attempt' };
    }

    await sleep(800);
    return { success: true };
  }

  function verifyInputHasText(element, expectedText) {
    const currentText = (element.textContent || element.innerText || '').trim();
    const currentHtml = (element.innerHTML || '').replace(/<[^>]+>/g, ' ').trim();
    const strippedExpected = expectedText.replace(/\s+/g, '').substring(0, 30);
    const strippedCurrent = currentText.replace(/\s+/g, '');
    const strippedHtml = currentHtml.replace(/\s+/g, '');
    const found = strippedCurrent.includes(strippedExpected) || strippedHtml.includes(strippedExpected);
    if (!found) {
      dbg('verifyInputHasText check:', {
        expected: strippedExpected,
        current: strippedCurrent.substring(0, 50),
        html: strippedHtml.substring(0, 50)
      });
    }
    return found;
  }

  function dataUrlToFile(dataUrl, filename = 'image.png') {
    try {
      const arr = dataUrl.split(',');
      if (arr.length < 2) return null;
      const mimeMatch = arr[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/png';
      const bstr = atob(arr[1]);
      let n = bstr.length;
      const u8arr = new Uint8Array(n);
      while (n--) {
        u8arr[n] = bstr.charCodeAt(n);
      }
      return new File([u8arr], filename, { type: mime });
    } catch (err) {
      dbg('dataUrlToFile conversion error:', err);
      return null;
    }
  }

  function simulateClick(el) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const clientX = rect.left + (rect.width > 0 ? rect.width / 2 : 10);
    const clientY = rect.top + (rect.height > 0 ? rect.height / 2 : 10);

    const pointerOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX,
      clientY,
      button: 0,
      buttons: 1,
      pointerId: 1,
      isPrimary: true
    };

    const mouseOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX,
      clientY,
      button: 0,
      buttons: 1
    };

    if (typeof PointerEvent !== 'undefined') {
      try {
        el.dispatchEvent(new PointerEvent('pointerover', pointerOpts));
        el.dispatchEvent(new PointerEvent('pointerenter', pointerOpts));
        el.dispatchEvent(new PointerEvent('pointerdown', pointerOpts));
        el.dispatchEvent(new PointerEvent('pointerup', { ...pointerOpts, buttons: 0 }));
      } catch (e) {
        dbg('PointerEvent dispatch error:', e.message);
      }
    }

    if (typeof MouseEvent !== 'undefined') {
      try {
        el.dispatchEvent(new MouseEvent('mouseover', mouseOpts));
        el.dispatchEvent(new MouseEvent('mouseenter', mouseOpts));
        el.dispatchEvent(new MouseEvent('mousedown', mouseOpts));
        el.dispatchEvent(new MouseEvent('mouseup', { ...mouseOpts, buttons: 0 }));
      } catch (e) {
        dbg('MouseEvent dispatch error:', e.message);
      }
    }

    if (typeof el.click === 'function') {
      el.click();
    } else if (typeof MouseEvent !== 'undefined') {
      try {
        el.dispatchEvent(new MouseEvent('click', { ...mouseOpts, buttons: 0 }));
      } catch (e) {
        dbg('MouseEvent click dispatch error:', e.message);
      }
    }
  }

  function triggerEnterKey(el) {
    if (!el) return;
    const enterOpts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true
    };
    el.dispatchEvent(new KeyboardEvent('keydown', enterOpts));
    el.dispatchEvent(new KeyboardEvent('keypress', enterOpts));
    el.dispatchEvent(new KeyboardEvent('keyup', enterOpts));
  }

  function isMediaModalActive() {
    // 1. Caption input container or contenteditable caption element (unique to media preview)
    const captionContainer = document.querySelector('[data-testid="media-caption-input-container"]');
    if (captionContainer && captionContainer.isConnected) {
      const rect = captionContainer.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }

    const captionInput = document.querySelector('div[contenteditable="true"][aria-label*="caption" i], div[contenteditable="true"][aria-label*="Add a caption" i]');
    if (captionInput && captionInput.isConnected) {
      const rect = captionInput.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }

    // 2. Media editor tools (crop, draw, undo) which only exist in the media modal
    const editorTool = document.querySelector('span[data-icon="media-editor-crop"], span[data-icon="crop"], span[data-icon="media-draw-tool"], span[data-icon="media-undo"]');
    if (editorTool && editorTool.isConnected) {
      const rect = editorTool.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }

    // 3. Media viewer modal or animated container
    const mediaModal = document.querySelector('[data-testid="media-viewer-modal"], div[data-animate-media-viewer="true"]');
    if (mediaModal && mediaModal.isConnected) {
      const rect = mediaModal.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }

    // 4. Send button specifically for media preview
    const mediaSend = document.querySelector('[data-testid="media-preview-send"]');
    if (mediaSend && mediaSend.isConnected) {
      const rect = mediaSend.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return true;
    }

    return false;
  }

  function getMediaModalContainer() {
    const anchor = document.querySelector('[data-testid="media-caption-input-container"]')
      || document.querySelector('div[contenteditable="true"][aria-label*="caption" i]')
      || document.querySelector('span[data-icon="media-editor-crop"]')
      || document.querySelector('[data-testid="media-viewer-modal"]')
      || document.querySelector('div[data-animate-media-viewer="true"]');

    if (!anchor || !anchor.isConnected) return null;

    const rect = anchor.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return null;

    let cur = anchor;
    let modalWrapper = anchor;
    while (cur && cur !== document.body && cur.id !== 'main') {
      if (cur.getAttribute('role') === 'dialog' || cur.dataset?.animateMediaViewer === 'true' || cur.getAttribute('data-testid') === 'media-viewer-modal') {
        return cur;
      }
      modalWrapper = cur;
      cur = cur.parentElement;
    }
    return modalWrapper;
  }

  function findMediaSendButton() {
    const selectors = [
      '[data-testid="send"]',
      '[data-testid="compose-btn-send"]',
      '[data-testid="media-preview-send"]',
      'div[role="button"][aria-label="Send"]',
      'button[aria-label="Send"]',
      'span[data-icon="send"]',
      'span[data-icon="send-light"]',
      'span[data-icon="wds-ic-send-filled"]',
      'span[data-icon="wds-ic-send-outline"]',
      'span[data-icon*="send"]',
      'div[role="button"]:has(span[data-icon*="send"])',
      'button:has(span[data-icon*="send"])',
      'div[data-tab="11"]'
    ];

    // 1. Search inside active media preview container first
    const container = getMediaModalContainer();
    if (container) {
      for (const sel of selectors) {
        try {
          const found = container.querySelectorAll(sel);
          for (const el of found) {
            const rect = el.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) {
              return el;
            }
          }
        } catch {}
      }
    }

    // 2. Global search: pick the last visible send button strictly outside #main footer
    const all = document.querySelectorAll(selectors.join(','));
    for (let i = all.length - 1; i >= 0; i--) {
      const el = all[i];
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        if (!el.closest('#main footer') && !el.closest('footer')) {
          return el;
        }
      }
    }

    return null;
  }

  async function sendMediaMessage(media, caption = '', humanTyping = false) {
    if (!media || !media.dataUrl) {
      return { success: false, error: 'No media data provided' };
    }

    const file = dataUrlToFile(media.dataUrl, media.filename || 'image.png');
    if (!file) {
      return { success: false, error: 'Failed to parse image data' };
    }

    dbg('Preparing media file:', file.name, file.type, file.size);

    // 1. First attempt: Dispatch synthetic paste event with ClipboardEvent & DataTransfer
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);

    const pasteEvent = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dataTransfer
    });

    const chatTarget = document.querySelector(WASelectors.messageInput)
      || document.querySelector(WASelectors.chatPanel)
      || document.body;

    if (chatTarget.focus) chatTarget.focus();
    chatTarget.dispatchEvent(pasteEvent);

    // 2. Check if media preview appears
    let previewOpened = await waitForCondition(() => isMediaModalActive(), 4000, 200);

    // Fallback: If paste didn't trigger preview, try clicking Attach menu and file input
    if (!previewOpened) {
      dbg('Paste did not trigger media preview, trying attach button fallback');
      const attachBtn = document.querySelector(WASelectors.attachButton);
      if (attachBtn) {
        const clickTarget = attachBtn.closest('button') || attachBtn.closest('[role="button"]') || attachBtn;
        simulateClick(clickTarget);
        await sleep(600);

        const fileInput = document.querySelector(WASelectors.mediaFileInput);
        if (fileInput) {
          try {
            fileInput.files = dataTransfer.files;
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            fileInput.dispatchEvent(new Event('input', { bubbles: true }));
          } catch (e) {
            dbg('Failed to assign fileInput.files:', e.message);
          }
        }
      }

      previewOpened = await waitForCondition(() => isMediaModalActive(), 6000, 300);
    }

    if (!previewOpened) {
      return { success: false, error: 'Media preview dialog did not appear' };
    }

    dbg('Media preview opened successfully');
    await sleep(800);

    let captionInputEl = null;
    // 3. Inject caption if provided
    if (caption && caption.trim()) {
      captionInputEl = await waitForElement(WASelectors.mediaCaptionInput, 5000);
      if (captionInputEl) {
        captionInputEl.focus();
        await sleep(200);
        if (humanTyping) {
          await simulateTyping(captionInputEl, caption, 35);
        } else {
          if (!await setInputText(captionInputEl, caption)) {
            return { success: false, error: 'Caption could not be verified; media not sent' };
          }
        }
        await sleep(500);
      } else {
        return { success: false, error: 'Caption input not found; media not sent' };
      }
    }

    // 4. Dispatch send action
    dbg('Dispatching media send action');
    const mediaSendBtn = findMediaSendButton();
    let sendDispatched = false;

    if (mediaSendBtn) {
      const sendTarget = mediaSendBtn.closest('button')
        || mediaSendBtn.closest('[role="button"]')
        || mediaSendBtn.parentElement
        || mediaSendBtn;
      simulateClick(sendTarget);
      sendDispatched = true;
    } else if (captionInputEl && captionInputEl.isConnected) {
      captionInputEl.focus();
      triggerEnterKey(captionInputEl);
      sendDispatched = true;
    }

    if (!sendDispatched) {
      return { success: false, error: 'Could not locate send button or caption input to dispatch media' };
    }

    // 5. Positively wait for media preview modal to unmount / dismiss
    // Generous 12s timeout allows WhatsApp to process media and upload
    const modalDismissed = await waitForCondition(() => !isMediaModalActive(), 12000, 300);

    if (!modalDismissed || isMediaModalActive()) {
      return { success: false, error: 'Media send status uncertain; verify manually before sending again' };
    }

    dbg('Media send completed successfully');

    // Safety buffer for WhatsApp CDN upload and DOM stabilization
    await sleep(1500);

    return { success: true };
  }

  async function handleMessage(message) {
    const { type, payload = {} } = message;
    switch (type) {
      case 'CHECK_READY': return { ready: await isWhatsAppReady() };
      case 'OPEN_CHAT': return handleOpenChat(payload.phone);
      case 'WAIT_OPEN_CHAT': return waitForOpenedChat(payload.phone);
      case 'SEND_IN_CURRENT_CHAT': {
        const expectedDigits = payload.expectedPhone ? String(payload.expectedPhone).replace(/\D/g, '') : '';
        const now = Date.now();

        // Global DOM & window-level lock: Drop any concurrent/duplicate send calls
        if (
          window.__vsenderGlobalSending ||
          document.documentElement.dataset.vsenderSending === 'true' ||
          (expectedDigits && window.__vsenderLastSendPhone === expectedDigits && now - (window.__vsenderLastSendTime || 0) < 4000)
        ) {
          dbg('Duplicate send call suppressed by global lock/debounce for recipient:', expectedDigits);
          return { success: false, error: 'Duplicate or concurrent send suppressed; verify the conversation manually' };
        }

        window.__vsenderGlobalSending = true;
        window.__vsenderLastSendPhone = expectedDigits;
        window.__vsenderLastSendTime = now;
        document.documentElement.dataset.vsenderSending = 'true';

        try {
          if (!expectedDigits) return { success: false, error: 'Missing expected recipient' };
          if (expectedDigits) {
            const isVerified = await isChatOpenOrVerify(expectedDigits);
            if (!isVerified) {
              dbg(`Safety abort: Active chat does not match expected recipient ${expectedDigits}`);
              return {
                success: false,
                error: `Chat recipient mismatch: active conversation does not match target ${expectedDigits}`
              };
            }
          }
          if (payload.media && payload.media.dataUrl) {
            return await sendMediaMessage(payload.media, payload.text || '', payload.humanTyping === true);
          }
          return await sendTextMessage(payload.text || '', payload.humanTyping === true);
        } finally {
          setTimeout(() => {
            window.__vsenderGlobalSending = false;
            document.documentElement.dataset.vsenderSending = 'false';
          }, 1200);
        }
      }
      case 'PING': return { pong: true, timestamp: Date.now() };
      default: return { success: false, error: `Unknown message type: ${type}` };
    }
  }

  if (isExtensionValid() && chrome.runtime?.onMessage) {
    if (window.__waBulkSenderMessageListener) {
      try { chrome.runtime.onMessage.removeListener(window.__waBulkSenderMessageListener); } catch {}
    }
    const messageListener = (message, sender, sendResponse) => {
      if (!isExtensionValid()) return false;
      handleMessage(message).then(sendResponse).catch(err => {
        sendResponse({ success: false, error: err.message });
      });
      return true;
    };
    window.__waBulkSenderMessageListener = messageListener;
    chrome.runtime.onMessage.addListener(messageListener);
  }

  function findLeftPanelTarget() {
    // 1. Primary: WhatsApp Web Left Navigation Rail (vertical rail on far left)
    const railButtons = document.querySelectorAll(WASelectors.leftPanelRailButtons);
    for (const el of railButtons) {
      const btn = el.closest('button, [role="button"]') || el;
      if (!btn) continue;

      let cur = btn;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        const parent = cur.parentElement;
        if (!parent) break;
        // Check if parent contains multiple rail navigation items
        const navButtons = parent.querySelectorAll(
          'button, [role="button"], span[data-icon*="chat"], span[data-icon*="status"], span[data-icon*="community"], span[data-icon*="newsletter"]'
        );
        if (navButtons.length > 1) {
          return {
            type: 'rail',
            container: parent,
            referenceNode: null,
            placement: 'append'
          };
        }
        cur = parent;
      }

      if (btn.parentElement) {
        return {
          type: 'rail',
          container: btn.parentElement,
          referenceNode: null,
          placement: 'append'
        };
      }
    }

    // 2. Secondary: Left side panel header options (#side header or #pane-side header)
    const sideHeader = document.querySelector(WASelectors.leftPanelSideHeader);
    if (sideHeader) {
      const optionsContainer = sideHeader.querySelector(
        '[data-testid="chatlist-header-options-container"], [role="toolbar"], div:has(button[aria-label="New chat"]), div:has(span[data-icon="new-chat-outline"])'
      );
      if (optionsContainer) {
        return {
          type: 'side_header_options',
          container: optionsContainer,
          placement: 'prepend'
        };
      }
      return {
        type: 'side_header',
        container: sideHeader,
        placement: 'append'
      };
    }

    // 3. Fallback: New chat button inside #side
    const newChat = document.querySelector('#side button[aria-label="New chat"], #side span[data-icon="new-chat-outline"]')?.closest('button');
    if (newChat && newChat.parentElement) {
      return {
        type: 'side_new_chat',
        container: newChat.parentElement,
        referenceNode: newChat,
        placement: 'before'
      };
    }

    return null;
  }

  function injectBulkSenderButton() {
    const existingBtn = document.getElementById('wa-bulk-sender-btn');
    if (existingBtn) {
      if (existingBtn.isConnected) {
        // If currently in a fallback side_header location, but the left rail is now available, upgrade to rail
        if (!existingBtn.classList.contains('vsender-target-rail')) {
          const railButtons = document.querySelectorAll(WASelectors.leftPanelRailButtons);
          if (railButtons.length > 0) {
            existingBtn.remove();
          } else {
            return;
          }
        } else {
          return;
        }
      } else {
        existingBtn.remove();
      }
    }

    const targetInfo = findLeftPanelTarget();
    if (!targetInfo || !targetInfo.container) return;

    const buttonWrapper = document.createElement('div');
    buttonWrapper.id = 'wa-bulk-sender-btn';
    buttonWrapper.className = `vsender-target-${targetInfo.type}`;
    buttonWrapper.title = 'vSender - Bulk Sender';

    const iconUrl = isExtensionValid() ? chrome.runtime.getURL('icons/icon48.png') : '';

    buttonWrapper.innerHTML = `
      <button class="vsender-btn" type="button" aria-label="vSender - Bulk Sender" title="vSender - Bulk Sender">
        <img src="${iconUrl}" alt="vSender" class="vsender-icon-img" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='block';" />
        <svg class="vsender-icon-svg" viewBox="0 0 24 24" fill="#25D366">
          <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/>
        </svg>
      </button>
    `;

    buttonWrapper.querySelector('button').addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      safeSendMessage({ type: 'OPEN_POPUP' });
    });

    if (targetInfo.placement === 'prepend') {
      targetInfo.container.prepend(buttonWrapper);
    } else if (targetInfo.placement === 'before' && targetInfo.referenceNode) {
      targetInfo.container.insertBefore(buttonWrapper, targetInfo.referenceNode);
    } else {
      targetInfo.container.appendChild(buttonWrapper);
    }
  }

  async function init() {
    if (!isExtensionValid()) return;
    dbg('Content script loaded');

    if (await isWhatsAppReady()) {
      injectBulkSenderButton();
    }

    const observer = new MutationObserver(() => {
      if (!isExtensionValid()) {
        observer.disconnect();
        return;
      }
      const existing = document.getElementById('wa-bulk-sender-btn');
      if (!existing || (!existing.classList.contains('vsender-target-rail') && document.querySelector(WASelectors.leftPanelRailButtons))) {
        if (findLeftPanelTarget()) injectBulkSenderButton();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });

    window.__waBulkSenderCleanup = () => {
      try { observer.disconnect(); } catch {}
      if (window.__waBulkSenderMessageListener && chrome.runtime?.onMessage) {
        try { chrome.runtime.onMessage.removeListener(window.__waBulkSenderMessageListener); } catch {}
        window.__waBulkSenderMessageListener = null;
      }
      const existingBtn = document.getElementById('wa-bulk-sender-btn');
      if (existingBtn) existingBtn.remove();
    };

    safeSendMessage({ type: 'CONTENT_SCRIPT_READY' });
  }

  init();
}
