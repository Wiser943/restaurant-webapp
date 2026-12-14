// Shared chat engine for every support screen (customer, rider and admin).
//
// It behaves like a normal messaging app:
//   - bubbles on the left (them) and right (you), grouped, with day dividers
//   - time on every message and "sent / read" ticks on yours
//   - messages show instantly, with a retry button if sending fails
//   - new messages arrive on their own (polling, plus sockets when available)
//   - stays at the bottom, or shows a "new messages" button if you scrolled up
//   - Enter sends on desktop; on phones Enter is a new line and the arrow sends
//
// Usage:
//   const chat = ChatUI.create(rootEl, {
//     me: 'customer' | 'supplier' | 'admin',
//     fetchThread: (after) => api.get(...),           // -> { messages, seenUpTo }
//     send: ({ message, orderNumber }) => api.post(...), // -> { message }
//     quick: [{ label, text, icon }],                  // optional chips above the box
//     orderAttach: true,                               // optional "# order" button
//   });
//   chat.load();

const ChatUI = (() => {
  const POLL_MS = 3500;

  function esc(str) {
    const d = document.createElement('div');
    d.textContent = str == null ? '' : String(str);
    return d.innerHTML;
  }

  // Escaped text with links made clickable.
  function richText(str) {
    return esc(str).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
  }

  function initials(name) {
    return (name || '?').trim().split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() || '?';
  }

  function timeLabel(d) {
    return new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  function dayLabel(d) {
    const date = new Date(d);
    const today = new Date();
    const yesterday = new Date(Date.now() - 86400000);
    if (date.toDateString() === today.toDateString()) return 'Today';
    if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
    const sameYear = date.getFullYear() === today.getFullYear();
    return date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
  }

  // "now", "5m", "3:40 pm", "Yesterday", "8 Dec": for conversation lists.
  function shortWhen(d) {
    const date = new Date(d);
    const diff = Date.now() - date.getTime();
    if (diff < 60 * 1000) return 'now';
    if (date.toDateString() === new Date().toDateString()) return timeLabel(d);
    if (date.toDateString() === new Date(Date.now() - 86400000).toDateString()) return 'Yesterday';
    return date.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }

  // Make a chat container fill the rest of the screen below whatever is above it.
  function fit(el, bottomGap = 12) {
    const apply = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
      el.style.setProperty('--cx-h', `${Math.max(380, Math.floor(vh - top - bottomGap))}px`);
    };
    apply();
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', apply);
    setTimeout(apply, 250); // after fonts/nav finish laying out
    return apply;
  }

  function create(root, opts) {
    const me = opts.me;
    let messages = [];
    let seenUpTo = null;
    let attachedOrder = null;
    let pollTimer = null;
    let unseenBelow = 0;
    let destroyed = false;
    let loaded = false;

    root.classList.add('cx-shell');
    root.innerHTML = `
      <div class="cx-slot cx-head" data-slot="head"></div>
      <div class="cx-slot cx-banner" data-slot="banner"></div>
      <div class="cx-scroll" data-el="scroll" role="log" aria-live="polite"></div>
      <button type="button" class="cx-jump" data-el="jump" hidden><i class="fa-solid fa-arrow-down"></i> <span data-el="jump-count"></span></button>
      <div class="cx-quick" data-el="quick" hidden></div>
      <div class="cx-attach" data-el="attach" hidden></div>
      <form class="cx-composer" data-el="composer" autocomplete="off">
        ${opts.orderAttach ? '<button type="button" class="cx-icon-btn" data-el="attach-btn" aria-label="Refer to an order" title="Refer to an order"><i class="fa-solid fa-receipt"></i></button>' : ''}
        <textarea data-el="input" rows="1" placeholder="${esc(opts.placeholder || 'Type a message')}" enterkeyhint="send"></textarea>
        <button type="submit" class="cx-send" data-el="send" aria-label="Send" disabled><i class="fa-solid fa-paper-plane"></i></button>
      </form>
    `;

    const $ = (name) => root.querySelector(`[data-el="${name}"]`);
    const scrollEl = $('scroll');
    const input = $('input');
    const sendBtn = $('send');

    const nearBottom = () => scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 90;
    const toBottom = () => { scrollEl.scrollTop = scrollEl.scrollHeight; };

    // ----- rendering -----
    function isMine(m) { return m.sender === me; }

    function bubbleHtml(m, pos) {
      const mine = isMine(m);
      const seen = mine && !m._pending && !m._failed && seenUpTo && new Date(m.createdAt) <= new Date(seenUpTo);
      let tick = '';
      if (mine) {
        if (m._failed) tick = '<i class="fa-solid fa-circle-exclamation cx-tick failed"></i>';
        else if (m._pending) tick = '<i class="fa-regular fa-clock cx-tick"></i>';
        else if (seen) tick = '<i class="fa-solid fa-check-double cx-tick seen"></i>';
        else tick = '<i class="fa-solid fa-check cx-tick"></i>';
      }
      // Who is talking, when it isn't obvious from the thread itself.
      let who = '';
      if (!mine && pos.first && opts.showSender !== false) {
        const label = m.sender === 'supplier' ? `${m.senderName} · Rider` : m.sender === 'admin' && me !== 'admin' ? (m.senderName ? `${m.senderName} · Support` : 'Support') : m.senderName;
        if (label) who = `<span class="cx-who">${esc(label)}</span>`;
      }
      return `
        <div class="cx-row ${mine ? 'mine' : 'theirs'} ${pos.first ? 'first' : ''} ${pos.last ? 'last' : ''}" data-id="${esc(m._id)}">
          <div class="cx-bubble ${m._failed ? 'failed' : ''}" ${m._failed ? 'data-retry="1" role="button" tabindex="0"' : ''}>
            ${who}
            ${m.orderNumber ? `<span class="cx-order-tag"><i class="fa-solid fa-receipt"></i> Order #${esc(m.orderNumber)}</span>` : ''}
            <span class="cx-text">${richText(m.message)}</span>
            <span class="cx-meta">${m._failed ? 'Not sent. Tap to retry' : timeLabel(m.createdAt)} ${tick}</span>
          </div>
        </div>`;
    }

    function render({ stick = false } = {}) {
      const wasNear = nearBottom();
      const prevTop = scrollEl.scrollTop;

      if (!messages.length) {
        scrollEl.innerHTML = loaded
          ? `<div class="cx-empty"><i class="fa-regular fa-comments"></i><p>${esc(opts.emptyText || 'No messages yet. Say hello!')}</p></div>`
          : '<div class="cx-empty"><i class="fa-solid fa-spinner fa-spin"></i></div>';
        return;
      }

      let html = '';
      let lastDay = '';
      messages.forEach((m, i) => {
        const day = new Date(m.createdAt).toDateString();
        if (day !== lastDay) { html += `<div class="cx-day">${esc(dayLabel(m.createdAt))}</div>`; lastDay = day; }
        const prev = messages[i - 1];
        const next = messages[i + 1];
        const closeTo = (a, b) => a && b && a.sender === b.sender && new Date(a.createdAt).toDateString() === new Date(b.createdAt).toDateString()
          && Math.abs(new Date(b.createdAt) - new Date(a.createdAt)) < 5 * 60 * 1000;
        html += bubbleHtml(m, { first: !closeTo(prev, m), last: !closeTo(m, next) });
      });
      scrollEl.innerHTML = html;

      if (stick || wasNear) { toBottom(); unseenBelow = 0; updateJump(); }
      else scrollEl.scrollTop = prevTop;
    }

    function updateJump() {
      const jump = $('jump');
      const show = !nearBottom() && unseenBelow > 0;
      jump.hidden = !show;
      $('jump-count').textContent = unseenBelow > 1 ? `${unseenBelow} new messages` : 'New message';
    }
    scrollEl.addEventListener('scroll', () => { if (nearBottom()) unseenBelow = 0; updateJump(); });
    $('jump').addEventListener('click', () => { toBottom(); unseenBelow = 0; updateJump(); });

    // ----- merging server data -----
    function merge(incoming, seen) {
      let added = 0;
      let incomingFromThem = 0;
      const byId = new Map(messages.map((m) => [String(m._id), m]));
      for (const m of incoming || []) {
        const id = String(m._id);
        if (byId.has(id)) continue;
        // A message we sent a moment ago may come back from the poll before
        // the send call returns. Drop the matching placeholder.
        const dupIdx = messages.findIndex((x) => x._pending && x.sender === m.sender && x.message === m.message);
        if (dupIdx !== -1) messages.splice(dupIdx, 1);
        messages.push(m);
        byId.set(id, m);
        added += 1;
        if (!isMine(m)) incomingFromThem += 1;
      }
      if (seen !== undefined) seenUpTo = seen || seenUpTo;
      messages.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      return { added, incomingFromThem };
    }

    function lastServerTime() {
      const real = messages.filter((m) => !m._pending && !m._failed);
      return real.length ? real[real.length - 1].createdAt : null;
    }

    async function poll({ initial = false } = {}) {
      if (destroyed) return;
      try {
        const data = await opts.fetchThread(initial ? null : lastServerTime());
        const near = nearBottom();
        const { added, incomingFromThem } = merge(data.messages, data.seenUpTo);
        loaded = true;
        if (initial) { render({ stick: true }); }
        else if (added || data.seenUpTo) {
          if (incomingFromThem && !near) unseenBelow += incomingFromThem;
          render();
          updateJump();
        }
        if (incomingFromThem && !initial) {
          if (opts.onIncoming) opts.onIncoming(); else if (window.Sound && Sound.ping) Sound.ping();
        }
        if (opts.onChange && (added || initial)) opts.onChange(messages);
      } catch (err) {
        if (initial) { loaded = true; render(); if (opts.onError) opts.onError(err); }
        /* a failed background poll is silent; the next one retries */
      }
    }

    function startPolling() {
      stopPolling();
      pollTimer = setInterval(() => { if (!document.hidden) poll(); }, opts.pollMs || POLL_MS);
    }
    function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
    const onVisible = () => { if (!document.hidden) poll(); };
    document.addEventListener('visibilitychange', onVisible);

    // ----- sending -----
    async function deliver(temp) {
      temp._pending = true; temp._failed = false;
      render({ stick: true });
      try {
        const data = await opts.send({ message: temp.message, orderNumber: temp.orderNumber });
        const saved = data.message;
        const idx = messages.indexOf(temp);
        // If polling already delivered it, the placeholder was removed in merge().
        if (idx !== -1) {
          const already = messages.some((m) => String(m._id) === String(saved._id));
          if (already) messages.splice(idx, 1); else messages[idx] = saved;
        }
        render({ stick: true });
        if (opts.onChange) opts.onChange(messages);
        if (opts.onSent) opts.onSent(saved);
      } catch (err) {
        temp._pending = false; temp._failed = true; temp._error = err.message;
        render({ stick: true });
        if (opts.onError) opts.onError(err);
      }
    }

    function submit() {
      const text = input.value.trim();
      if (!text) return;
      const temp = {
        _id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        sender: me,
        senderName: 'You',
        message: text,
        orderNumber: attachedOrder || undefined,
        createdAt: new Date().toISOString(),
      };
      messages.push(temp);
      input.value = '';
      autoGrow();
      refreshSendState();
      clearQuickHighlight();
      deliver(temp);
      input.focus();
    }

    scrollEl.addEventListener('click', (e) => {
      const bubble = e.target.closest('[data-retry]');
      if (!bubble) return;
      const id = bubble.closest('.cx-row').dataset.id;
      const temp = messages.find((m) => m._id === id);
      if (temp) deliver(temp);
    });

    // ----- composer -----
    function autoGrow() {
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 130)}px`;
    }
    function refreshSendState() { sendBtn.disabled = !input.value.trim(); }
    input.addEventListener('input', () => { autoGrow(); refreshSendState(); });
    // Desktop: Enter sends, Shift+Enter is a new line. Phones: Enter is a new line.
    const hasKeyboard = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && hasKeyboard) { e.preventDefault(); submit(); }
    });
    $('composer').addEventListener('submit', (e) => { e.preventDefault(); submit(); });

    // ----- quick chips -----
    let activeQuick = null;
    function clearQuickHighlight() { activeQuick = null; renderQuick(); }
    function renderQuick() {
      const el = $('quick');
      const chips = opts.quick || [];
      el.hidden = !chips.length;
      el.innerHTML = chips.map((q, i) => `<button type="button" class="cx-chip ${activeQuick === i ? 'active' : ''}" data-i="${i}">${q.icon ? `<i class="fa-solid ${q.icon}"></i>` : ''}${esc(q.label)}</button>`).join('');
    }
    $('quick').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-i]');
      if (!btn) return;
      const q = (opts.quick || [])[Number(btn.dataset.i)];
      activeQuick = Number(btn.dataset.i);
      input.value = q.text;
      autoGrow(); refreshSendState(); renderQuick();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });

    // ----- referenced order -----
    function renderAttach() {
      const el = $('attach');
      if (!attachedOrder) { el.hidden = true; el.innerHTML = ''; return; }
      el.hidden = false;
      el.innerHTML = `<span class="cx-attach-chip"><i class="fa-solid fa-receipt"></i> Order #${esc(attachedOrder)}<button type="button" aria-label="Remove order" data-clear="1"><i class="fa-solid fa-xmark"></i></button></span>`;
    }
    $('attach').addEventListener('click', (e) => { if (e.target.closest('[data-clear]')) { attachedOrder = null; renderAttach(); } });
    const attachBtn = $('attach-btn');
    if (attachBtn) {
      attachBtn.addEventListener('click', async () => {
        const value = await UI.prompt('Which order is this about?', { title: 'Refer to an order', placeholder: 'e.g. MT-261211-AB12CD', confirmText: 'Attach' });
        if (value && value.trim()) { attachedOrder = value.trim().toUpperCase().replace(/^#/, ''); renderAttach(); }
      });
    }

    // ----- public controller -----
    const ctrl = {
      root,
      slot: (name) => root.querySelector(`[data-slot="${name}"]`),
      get messages() { return messages; },
      async load() { loaded = false; messages = []; seenUpTo = null; render(); await poll({ initial: true }); startPolling(); },
      receive(msg) { // from a socket
        const { added, incomingFromThem } = merge([msg]);
        if (!added) return;
        const near = nearBottom();
        if (incomingFromThem && !near) unseenBelow += incomingFromThem;
        render(); updateJump();
        if (incomingFromThem) { if (opts.onIncoming) opts.onIncoming(); else if (window.Sound && Sound.ping) Sound.ping(); }
        if (opts.onChange) opts.onChange(messages);
      },
      setAttachedOrder(n) { attachedOrder = n ? String(n).toUpperCase() : null; renderAttach(); },
      setQuick(chips) { opts.quick = chips; renderQuick(); },
      setPlaceholder(t) { input.placeholder = t; },
      focus() { input.focus(); },
      reset() { stopPolling(); messages = []; seenUpTo = null; loaded = false; unseenBelow = 0; render(); },
      pause: stopPolling,
      destroy() { destroyed = true; stopPolling(); document.removeEventListener('visibilitychange', onVisible); },
    };

    renderQuick();
    render();
    return ctrl;
  }

  return { create, fit, esc, initials, shortWhen, dayLabel, timeLabel, richText };
})();
