'use strict';

function parseXPostUrl(value) {
  try {
    const url = new URL(value);
    if (!/^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(url.origin)
      || url.username || url.password) return null;

    const match = /^\/(?:i\/(?:web\/)?|([a-z0-9_]+)\/)(?:status|statuses)\/(\d{1,24})(?:\/(?:photo|video)\/\d+)?\/?$/i.exec(url.pathname);
    if (!match) return null;
    const [, handle, id] = match;
    return { id, handle, url: `https://x.com/${handle || 'i/web'}/status/${id}` };
  } catch {
    return null;
  }
}

(() => {
  'use strict';
  if (globalThis.clipperDriveXPlugin) return;
  globalThis.clipperDriveXPlugin = true;

  const cards = 'article, [role="article"], [data-testid="tweet"]';
  const quoteSelector = '[data-testid="quoteTweet"], [data-testid="quotedTweet"], [role="link"], [data-href*="/status/"]';
  const textSelector = '[data-testid="tweetText" i], [data-testid="tweet-text" i], [data-testid="postText" i], div[lang][dir]';
  const headerSelector = '[data-testid="User-Name" i], [data-testid="userName" i]';
  const moreSelector = '[data-testid="tweet-text-show-more-link"], [data-testid="tweetTextShowMore"]';
  const buttonSelector = '[data-clipper-drive-x-button]';
  const bookmarkSelector = '[data-testid="bookmark" i], [data-testid="removeBookmark" i], [data-testid="unbookmark" i], [data-testid*="bookmark" i][role="button"], button[data-testid*="bookmark" i], [data-engagement-action="bookmark"] button, button[data-engagement-action="bookmark"]';
  const shareSelector = '[data-testid="share" i], [data-testid="shareButton" i], button[aria-label="Share post" i], button[aria-label="Share" i], button[data-engagement-action="share"], [data-engagement-action="share"] button';
  const replySelector = '[data-testid="reply"], button[data-engagement-action="reply"], [data-engagement-action="reply"] button';

  function visible(node) {
    return Boolean(node?.getClientRects().length && !node.closest('[hidden], [aria-hidden="true"]') && getComputedStyle(node).visibility !== 'hidden');
  }

  function quoteIn(card) {
    const candidates = [...card.querySelectorAll(quoteSelector), ...card.querySelectorAll(cards)];
    return candidates.find(node => visible(node) && !node.closest(textSelector) && !node.querySelector(replySelector) && (
      node.matches('[data-testid="quoteTweet"], [data-testid="quotedTweet"]') ||
      (node.querySelector(headerSelector) && node.querySelector(`${textSelector}, [data-testid="tweetPhoto"], video`)) ||
      node.querySelector(textSelector)
    ));
  }

  function scoped(card, quote, selector) {
    return [...card.querySelectorAll(selector)].filter(node => visible(node) && (!quote || !quote.contains(node)) &&
      (!card.matches(cards) || node.closest(cards) === card));
  }

  function postLink(node) {
    const value = node?.href || node?.getAttribute('href') || node?.getAttribute('data-href');
    try { return value ? parseXPostUrl(new URL(value, location.href).href) : null; } catch { return null; }
  }

  function renderedText(element, scope) {
    if (!element) return { value: '', clipped: false };
    const whole = element.innerText || '';
    let bottom = Infinity;
    // A quote can have full text in the DOM while CSS renders a shorter preview.
    for (let node = element; node && scope.contains(node); node = node.parentElement) {
      const style = getComputedStyle(node);
      if (['hidden', 'clip'].includes(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
        bottom = Math.min(bottom, node.getBoundingClientRect().top + node.clientTop + node.clientHeight);
      }
    }
    if (!Number.isFinite(bottom)) return { value: whole, clipped: false };

    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let offset = 0;
    let fallback = '';
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!visible(text.parentElement) || text.parentElement.closest(moreSelector)) continue;
      function fits(length) {
        range.setStart(text, 0);
        range.setEnd(text, length);
        return [...range.getClientRects()].every(rect => rect.top < bottom - 1);
      }
      let length = text.length;
      if (!fits(length)) {
        let low = 0;
        let high = length;
        while (low < high) {
          const middle = Math.ceil((low + high) / 2);
          if (fits(middle)) low = middle;
          else high = middle - 1;
        }
        length = low;
      }
      const part = text.data.slice(0, length);
      fallback += part;
      const index = whole.indexOf(part, offset);
      if (part && index !== -1) offset = index + part.length;
      if (length < text.length) return { value: (offset ? whole.slice(0, offset) : fallback).trimEnd() + '…', clipped: true };
    }
    return { value: whole, clipped: false };
  }

  function readMedia(card, quote) {
    const media = [];
    const seen = new Set();
    function add(item) {
      if (!item.url || seen.has(item.url)) return;
      seen.add(item.url);
      media.push(item);
    }
    for (const image of scoped(card, quote, '[data-testid="tweetPhoto"] img, img[src*="pbs.twimg.com/media/"]')) {
      add({ type: 'photo', url: image.currentSrc || image.src, alt: image.alt });
    }
    for (const video of scoped(card, quote, 'video')) {
      const directSource = [...video.querySelectorAll('source[src]')].find(source => /^https?:\/\//.test(source.src));
      const url = /^https?:\/\//.test(video.src) ? video.src : directSource?.src || video.currentSrc || video.src;
      const poster = video.poster || video.closest('[data-testid="videoPlayer"]')?.querySelector('img')?.currentSrc;
      if (url) add({ type: 'video', url, poster, element: video });
      else if (poster) add({ type: 'poster', url: poster });
      else add({ type: 'unavailable', url: `unavailable-${media.length}` });
    }
    for (const image of scoped(card, quote, '[data-testid="videoPlayer"] img, [data-testid="videoComponent"] img')) {
      if (image.closest('[data-testid="videoPlayer"], [data-testid="videoComponent"]')?.querySelector('video')) continue;
      add({ type: 'poster', url: image.currentSrc || image.src, alt: image.alt });
    }
    return media;
  }

  function readPost(card, quote) {
    const header = scoped(card, quote, headerSelector)[0];
    const headerTime = header?.querySelector('time');
    const time = visible(headerTime) ? headerTime : scoped(card, quote, 'time')[0];
    const text = scoped(card, quote, textSelector)[0];
    const statusLinks = scoped(card, quote, 'a[href*="/status/"], a[href*="/statuses/"]')
      .filter(anchor => !anchor.closest(textSelector));
    const rowId = /^tweet-(\d+)$/.exec(card.closest('[data-key^="tweet-"]')?.getAttribute('data-key') || '')?.[1];
    const pagePost = parseXPostUrl(location.href);
    const post = [time?.closest('a'), ...statusLinks, card].map(postLink).find(Boolean)
      || (rowId && !card.matches(quoteSelector) && (pagePost?.id === rowId ? pagePost : parseXPostUrl(`https://x.com/i/web/status/${rowId}`)));
    const rendered = renderedText(text, card);
    const more = scoped(card, quote, moreSelector)[0];
    const moreLabel = more?.innerText.trim();
    const textValue = moreLabel && rendered.value.endsWith(moreLabel)
      ? rendered.value.slice(0, -moreLabel.length).trimEnd() : rendered.value;
    const rawText = text?.innerText;
    const quoteHeader = !header && card.matches(quoteSelector) && rawText && card.innerText.includes(rawText)
      ? card.innerText.slice(0, card.innerText.indexOf(rawText)).trim() : '';
    const profileLinks = scoped(card, quote, 'a[href]').filter(anchor => /^\/[a-z0-9_]+\/?$/i.test(anchor.pathname) && !anchor.closest(textSelector));
    const profile = profileLinks.find(anchor => /^@[a-z0-9_]+$/i.test(anchor.innerText.trim()));
    const headerText = header?.innerText || quoteHeader;
    const handle = post?.handle || /@([A-Za-z0-9_]{1,30})/.exec(headerText || profile?.innerText || '')?.[1] || '';
    const authorLink = (header ? [...header.querySelectorAll('a[href]')] : profileLinks).find(anchor => anchor.pathname.toLowerCase() === `/${handle.toLowerCase()}` && anchor.innerText.trim() && !anchor.innerText.trim().startsWith('@'));
    const author = authorLink?.innerText.trim() || headerText.split(/\n|@/)[0].trim() || handle;
    const links = text ? [...text.querySelectorAll('a[href]')].filter(visible).map(anchor => (
      /^https?:\/\//i.test(anchor.title) ? anchor.title : anchor.href
    )) : [];
    return { id: post?.id || '', url: post?.url || '', handle, author, postedAt: time?.dateTime || time?.innerText || '',
      text: textValue, links: [...new Set(links)], media: readMedia(card, quote),
      truncated: Boolean(more || rendered.clipped) };
  }

  function readCard(card) {
    if (!visible(card)) return null;
    const quote = quoteIn(card);
    const post = readPost(card, quote);
    if (!post.id || (!post.text && !post.media.length && !quote)) return null;
    if (quote) post.quote = readPost(quote, null);
    return post;
  }

  let notice;
  let noticeTimer;
  function showStatus(message, state = 'failed') {
    if (!notice?.isConnected) {
      notice = document.createElement('div');
      notice.setAttribute('role', 'status');
      notice.className = 'clipper-drive-notice';
      document.body.append(notice);
    }
    clearTimeout(noticeTimer);
    notice.textContent = message;
    if (state === 'saved') noticeTimer = setTimeout(() => notice.remove(), 12000);
    if (state === 'failed') {
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = 'Dismiss';
      close.className = 'clipper-drive-notice-dismiss';
      close.addEventListener('click', () => notice.remove());
      notice.append(close);
    }
  }

  function serializablePost(post) {
    return { ...post, media: post.media.map(({ element, ...media }) => media),
      ...(post.quote ? { quote: serializablePost(post.quote) } : {}) };
  }

  async function savePost(post, button) {
    if (button.disabled) return;
    button.disabled = true;
    showStatus('Saving this X post to Google Drive…', 'saving');
    const api = typeof browser !== 'undefined' ? browser : chrome;
    const requestId = crypto.randomUUID();
    let watchdog;
    let rejectTimeout;
    const timeout = new Promise((_, reject) => { rejectTimeout = reject; });
    function resetWatchdog() {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => rejectTimeout(new Error('Google Drive save stopped responding. Check the last save status in extension settings and your Google Drive folder before retrying.')), 45000);
    }
    function progress(message) {
      if (message?.action !== 'drive:saveProgress' || message.requestId !== requestId) return;
      resetWatchdog();
      showStatus(message.message, message.state);
    }
    api.runtime.onMessage.addListener(progress);
    resetWatchdog();
    try {
      const request = { action: 'drive:saveXPost', requestId, post: serializablePost(post) };
      const response = typeof browser !== 'undefined' ? browser.runtime.sendMessage(request) : new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(request, reply => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(reply);
        });
      });
      const reply = await Promise.race([response, timeout]);
      if (!reply?.ok) throw new Error(reply?.error || 'The extension did not respond.');
      const folder = reply.folder ? reply.folder.replace(/\/$/, '') + '/' : '';
      showStatus('Saved to Google Drive: ' + folder + reply.file + (reply.attachments ? ' (' + reply.attachments + ' media files)' : ''), 'saved');
    } catch (error) { showStatus('Save failed: ' + (error.message || 'Could not save this post.')); }
    finally { clearTimeout(watchdog); api.runtime.onMessage.removeListener(progress); button.disabled = false; }
  }

  function actionSlot(control, bar) {
    let slot = control.closest('button, [role="button"]') || control;
    // Keep the native control's wrapper intact, including when bookmark and share sit in a nested flex row.
    while (slot.parentElement && slot.parentElement !== bar) {
      const parent = slot.parentElement;
      if ([...parent.querySelectorAll('button, [role="button"]')].some(button => !slot.contains(button) && !button.matches(buttonSelector))) break;
      slot = parent;
    }
    return slot;
  }

  function addButton(card) {
    const bookmark = scoped(card, null, bookmarkSelector).at(-1);
    const reply = scoped(card, null, replySelector).at(-1);
    const share = scoped(card, null, shareSelector).at(-1);
    const control = bookmark || share || reply;
    if (!control) return;

    let bar = control.closest('[role="group"]');
    if (!bar || !card.contains(bar)) {
      // Some X layouts use unlabelled flex rows for their action controls.
      bar = control.parentElement;
      while (bar && bar !== card && ![bookmark, reply, share].some(other => other && other !== control && bar.contains(other))) {
        bar = bar.parentElement;
      }
      if (!bar || bar === card) bar = control.parentElement;
    }
    if (!bar || !card.contains(bar)) return;

    let button = [...card.querySelectorAll(buttonSelector)].find(candidate => candidate.closest(cards) === card);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'clipper-drive-x-button';
      button.setAttribute('data-clipper-drive-x-button', '');
      button.title = 'Save this post to Google Drive';
      button.setAttribute('aria-label', button.title);
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.isTrusted) return;
        const selected = readCard(card);
        if (selected) void savePost(selected, button);
        else showStatus('Could not identify this post. Try again once it has finished loading.');
      });
    }

    const icon = control.querySelector('svg');
    if (icon) button.style.setProperty('--clipper-x-icon-color', getComputedStyle(icon).color);
    if (bookmark && bar.contains(bookmark)) {
      const slot = actionSlot(bookmark, bar);
      if (slot.nextElementSibling !== button) slot.after(button);
    } else if (share && bar.contains(share)) {
      const slot = actionSlot(share, bar);
      if (slot.previousElementSibling !== button) slot.before(button);
    } else if (bar.lastElementChild !== button) {
      bar.append(button);
    }
  }

  function observeButtons() {
    const pending = new Set();
    let scheduled = false;
    function queue(node) {
      if (!(node instanceof Element) || node.closest(buttonSelector)) return;
      const card = node.closest(cards);
      if (card) pending.add(card);
      for (const child of node.querySelectorAll(cards)) pending.add(child);
      if (!scheduled && pending.size) {
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          for (const item of pending) if (item.isConnected) addButton(item);
          pending.clear();
        });
      }
    }
    new MutationObserver(records => {
      for (const record of records) {
        const card = record.target instanceof Element && record.target.closest(cards);
        if (card) queue(card);
        for (const node of record.addedNodes) queue(node);
      }
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'data-testid', 'data-engagement-action', 'role', 'aria-hidden'] });
    queue(document.body);
  }

  observeButtons();
})();
