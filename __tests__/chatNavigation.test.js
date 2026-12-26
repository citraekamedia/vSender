import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { jest } from '@jest/globals';

const source = path => readFileSync(new URL('../extension/src/' + path, import.meta.url), 'utf8');

function contentContext({ title = '', aria = '', composer = true, dialogs = [] } = {}) {
  const header = { querySelector: () => null };
  const input = { getAttribute: () => aria };
  const titleEl = { getAttribute: () => title, textContent: title };
  const document = {
    body: {},
    querySelector: selector => {
      if (selector === '#main header') return header;
      if (selector === '#main footer [contenteditable="true"]') return composer ? input : null;
      if (selector.includes('conversation-info-header-chat-title')) return titleEl;
      return null;
    },
    querySelectorAll: () => dialogs
  };
  const context = vm.createContext({
    document, window: {}, chrome: { runtime: { id: 'test', onMessage: { addListener() {} } } },
    console, setTimeout, clearTimeout
  });
  vm.runInContext(source('content/contentScript.js').replace(
    /\n  init\(\);\n}/,
    '\n  globalThis.testAPI = { matchesPhone, isChatAlreadyOpen, detectInvalidNumberPopup, handleOpenChat };\n}'
  ), context);
  return context.testAPI;
}

function workerContext({ verifyResponse = {success: true}, sendResponse = {success: true} } = {}) {
  const update = jest.fn(async () => ({}));
  const sendMessage = jest.fn((_tabId, message, cb) => {
    const reply = message.type === 'CHECK_READY' ? {ready: true}
      : message.type === 'WAIT_OPEN_CHAT' ? verifyResponse : sendResponse;
    cb(reply);
  });
  const chrome = {
    runtime: { onMessage: { addListener() {} } },
    tabs: { update, get: async () => ({status: 'complete'}), sendMessage, onRemoved: { addListener() {} } },
    alarms: { onAlarm: { addListener() {} } }
  };
  const context = vm.createContext({ chrome, importScripts() {}, console, setTimeout, clearTimeout });
  vm.runInContext(source('background/serviceWorker.js').replace(/\ninit\(\);\s*$/, '\nqueueMeta.isStopped = false; globalThis.testAPI = {openChatForItem,sendCurrentChatMessage,queueMeta};'), context);
  return { ...context.testAPI, update, sendMessage };
}

describe('recipient verification', () => {
  test('requires exact international digits', () => {
    const api = contentContext({title: '+62 812-3456-7890'});
    expect(api.isChatAlreadyOpen('6281234567890')).toBe(true);
    expect(api.isChatAlreadyOpen('6289994567890')).toBe(false);
    expect(api.matchesPhone('+62812345678901', '6281234567890')).toBe(false);
  });
  test('does not accept named contact without verified number or missing composer', async () => {
    expect((await contentContext({title:'Budi'}).handleOpenChat('6281234567890')).success).toBe(false);
    expect(contentContext({title:'+6281234567890',composer:false}).isChatAlreadyOpen('6281234567890')).toBe(false);
  });
  test('only treats explicit invalid-number dialog as permanent', () => {
    expect(contentContext({dialogs:[{textContent:'No results found'}]}).detectInvalidNumberPopup()).toBeNull();
    expect(contentContext({dialogs:[{textContent:'Phone number shared via URL is invalid'}]}).detectInvalidNumberPopup().invalidNumber).toBe(true);
  });
});
describe('background navigation', () => {
  test('uses public URL and waits for explicit recipient verification', async () => {
    const worker = workerContext();
    expect((await worker.openChatForItem(1,'6281234567890')).success).toBe(true);
    expect(worker.update).toHaveBeenCalledWith(1,{url:'https://web.whatsapp.com/send?phone=6281234567890'});
    expect(worker.sendMessage.mock.calls.some(c => c[1].type === 'WAIT_OPEN_CHAT')).toBe(true);
  });
  test('does not report an unverified recipient as success', async () => {
    const worker = workerContext({verifyResponse:{success:false,error:'mismatch'}});
    expect((await worker.openChatForItem(1,'6281234567890')).success).toBe(false);
  });
  test('does not send when paused', async () => {
    const worker = workerContext();
    worker.queueMeta.isPaused = true;
    expect((await worker.sendCurrentChatMessage(1,{phone:'6281234567890'})).stopped).toBe(true);
    expect(worker.sendMessage).not.toHaveBeenCalled();
  });
  test('failed send is treated as uncertain and is not retryable', async () => {
    const worker = workerContext({sendResponse:{success:false,error:'No response'}});
    const result = await worker.sendCurrentChatMessage(1,{phone:'6281234567890',message:'Test'});
    expect(result).toMatchObject({success:false,permanent:true,uncertain:true});
  });
});
