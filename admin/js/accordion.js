// Turns the long, scrolling admin settings page into a short list of
// drop-down sections. Every <h1 class="display"> heading becomes a
// collapsible header, and everything under it (until the next heading) goes
// inside. Open/closed state is remembered per section.
//
//   Accordion.build(containerEl)         group the children of a container
//   Accordion.badge('Kitchen status', 'Open', 'good')   small status chip on a header

const Accordion = (() => {
  const STORE = 'vck_admin_acc_open';
  const ICONS = [
    [/payment check/i, 'fa-wand-magic-sparkles'],
    [/kitchen/i, 'fa-store'],
    [/meal of the day/i, 'fa-star'],
    [/reward/i, 'fa-gift'],
    [/bank/i, 'fa-building-columns'],
    [/contact/i, 'fa-address-book'],
    [/delivery staff|rider/i, 'fa-motorcycle'],
    [/banner|ads/i, 'fa-rectangle-ad'],
  ];

  const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const iconFor = (t) => (ICONS.find(([re]) => re.test(t)) || [null, 'fa-gear'])[1];

  function readOpen() {
    try { return new Set(JSON.parse(localStorage.getItem(STORE) || '[]')); } catch (e) { return new Set(); }
  }
  function writeOpen(set) {
    try { localStorage.setItem(STORE, JSON.stringify([...set])); } catch (e) { /* ignore */ }
  }

  function build(container, { tools = true } = {}) {
    if (!container) return;
    const open = readOpen();
    const hashKey = decodeURIComponent((window.location.hash || '').replace('#', ''));
    const kids = [...container.children];
    let current = null;

    kids.forEach((el) => {
      if (el.matches && el.matches('h1.display')) {
        const title = el.textContent.trim();
        const key = slug(title);
        const details = document.createElement('details');
        details.className = 'acc';
        details.dataset.acc = key;
        details.id = key;
        details.open = open.has(key) || hashKey === key;
        details.innerHTML = `
          <summary>
            <span class="acc-icon"><i class="fa-solid ${iconFor(title)}"></i></span>
            <span class="acc-title">${title}</span>
            <span class="acc-badge" hidden></span>
            <i class="fa-solid fa-chevron-down acc-chevron"></i>
          </summary>
          <div class="acc-body"></div>`;
        details.addEventListener('toggle', () => {
          const s = readOpen();
          if (details.open) s.add(key); else s.delete(key);
          writeOpen(s);
          syncToggleAll();
        });
        container.insertBefore(details, el);
        el.remove();
        current = details.querySelector('.acc-body');
      } else if (current) {
        current.appendChild(el);
      }
    });

    if (tools) addToggleAll(container);
    syncToggleAll();
  }

  // One "Open all / Close all" button for the whole page.
  function addToggleAll(container) {
    if (document.querySelector('.acc-tools')) return;
    const anchor = container.querySelector('#switches-root, :scope > .acc');
    if (!anchor) return;
    const tools = document.createElement('div');
    tools.className = 'acc-tools';
    tools.innerHTML = '<button type="button" class="btn btn-ghost btn-sm"></button>';
    container.insertBefore(tools, anchor);
    tools.querySelector('button').addEventListener('click', () => {
      const all = [...document.querySelectorAll('.acc')];
      const anyClosed = all.some((d) => !d.open);
      all.forEach((d) => { d.open = anyClosed; });
    });
  }

  function syncToggleAll() {
    const btn = document.querySelector('.acc-tools button');
    if (!btn) return;
    const all = [...document.querySelectorAll('.acc')];
    btn.innerHTML = all.some((d) => !d.open)
      ? '<i class="fa-solid fa-angles-down"></i> Open all'
      : '<i class="fa-solid fa-angles-up"></i> Close all';
  }

  function badge(title, text, kind = '') {
    const el = document.querySelector(`[data-acc="${slug(title)}"] .acc-badge`);
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
    el.className = `acc-badge ${kind}`;
  }

  return { build, badge };
})();
