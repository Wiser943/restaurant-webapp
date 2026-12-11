// Offers page: lists the promo codes an admin has chosen to make public.

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

function offerHeadline(o) {
  return o.type === 'percent'
    ? { big: `${o.value}%`, small: 'off your food' }
    : { big: currency(o.value), small: 'off your food' };
}

function offerDetails(o) {
  const lines = [];
  if (o.minOrderAmount > 0) lines.push(`Spend at least ${currency(o.minOrderAmount)}`);
  else lines.push('No minimum spend');
  if (o.type === 'percent' && o.maxDiscount) lines.push(`Saves up to ${currency(o.maxDiscount)}`);
  if (o.expiresAt) {
    lines.push(`Ends ${new Date(o.expiresAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}`);
  }
  if (o.oneUsePerCustomer) lines.push('One use per customer');
  return lines;
}

async function copyCode(code, btn) {
  try {
    await navigator.clipboard.writeText(code);
  } catch (e) {
    // Older browsers / non-secure pages: select-and-copy fallback.
    const ta = document.createElement('textarea');
    ta.value = code;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (err) { /* ignore */ }
    ta.remove();
  }
  const original = btn.innerHTML;
  btn.innerHTML = '<i class="fa-solid fa-check"></i> Copied';
  UI.toast(`${code} copied. Paste it at checkout.`, { type: 'success' });
  setTimeout(() => { btn.innerHTML = original; }, 1800);
}

async function loadOffers() {
  const wrap = document.getElementById('offers-content');
  try {
    const data = await api.get('/coupons/public');
    const offers = data.offers || [];

    if (!offers.length) {
      wrap.innerHTML = `
        <div class="empty-state">
          <h2 class="display">No offers right now</h2>
          <p class="helper-text">New codes show up here first. Turn on promotion notifications in your profile to hear about them.</p>
          <a class="btn btn-primary" href="index.html" style="margin-top:12px;">Browse the menu</a>
        </div>`;
      return;
    }

    wrap.innerHTML = offers.map((o) => {
      const h = offerHeadline(o);
      return `
        <article class="card offer-card">
          <div class="offer-value"><strong>${esc(h.big)}</strong><span>${esc(h.small)}</span></div>
          <div class="offer-body">
            <ul>${offerDetails(o).map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
            <div class="offer-code-row">
              <span class="offer-code">${esc(o.code)}</span>
              <button type="button" class="btn btn-ghost btn-sm copy-code-btn" data-code="${esc(o.code)}"><i class="fa-regular fa-copy"></i> Copy</button>
            </div>
          </div>
        </article>`;
    }).join('');

    wrap.querySelectorAll('.copy-code-btn').forEach((btn) => {
      btn.addEventListener('click', () => copyCode(btn.dataset.code, btn));
    });
  } catch (err) {
    wrap.innerHTML = `<p class="error-text">Could not load offers. ${esc(err.message)}</p>
      <button class="btn btn-ghost btn-sm" onclick="loadOffers()">Try again</button>`;
  }
}

loadOffers();
