// Sales page: simple totals, a daily bar chart (plain CSS, no chart library),
// best sellers, promo use and how payments were confirmed.

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

function tile(label, value, sub) {
  return `<div class="card" style="padding:14px 16px;">
    <p class="helper-text" style="margin:0 0 4px;">${label}</p>
    <p style="margin:0; font-family:var(--font-display); font-size:22px;">${value}</p>
    ${sub ? `<p class="helper-text" style="margin:2px 0 0; font-size:12px;">${sub}</p>` : ''}
  </div>`;
}

function dailyChart(perDay, days) {
  // Fill gaps so quiet days show as empty bars instead of being skipped.
  const byDate = new Map(perDay.map((d) => [d.date, d]));
  const out = [];
  const end = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(end.getTime() - i * 86400000);
    const key = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(dt);
    out.push(byDate.get(key) || { date: key, orders: 0, revenue: 0 });
  }
  const max = Math.max(1, ...out.map((d) => d.revenue));
  const bars = out.map((d) => {
    const h = Math.round((d.revenue / max) * 100);
    return `<div title="${d.date}: ${currency(d.revenue)} · ${d.orders} order${d.orders === 1 ? '' : 's'}" style="flex:1; min-width:3px; display:flex; align-items:flex-end;">
      <div style="width:100%; height:${Math.max(h, d.revenue ? 4 : 1)}%; background:${d.revenue ? 'var(--orange)' : 'var(--glass-border)'}; border-radius:3px 3px 0 0;"></div>
    </div>`;
  }).join('');
  return `<div class="card" style="padding:16px; margin-bottom:16px;">
    <p class="eyebrow" style="margin-bottom:10px;">Revenue per day</p>
    <div style="display:flex; gap:2px; height:120px;">${bars}</div>
    <div class="helper-text" style="display:flex; justify-content:space-between; font-size:11px; margin-top:6px;"><span>${out[0].date}</span><span>${out[out.length - 1].date}</span></div>
  </div>`;
}

function listCard(title, rows, empty) {
  return `<div class="card" style="padding:16px; margin-bottom:16px;">
    <p class="eyebrow" style="margin-bottom:10px;">${title}</p>
    ${rows.length ? rows.join('') : `<p class="helper-text" style="margin:0;">${empty}</p>`}
  </div>`;
}

async function loadStats() {
  const admin = await requireAdmin();
  if (!admin) return;
  const root = document.getElementById('stats-root');
  const days = Number(document.getElementById('range-select').value);
  root.innerHTML = '<p class="helper-text">Loading…</p>';
  try {
    const d = await api.get(`/admin/stats?days=${days}`);
    const s = d.summary;
    const aiPaid = d.paidBy.ai || 0;
    const adminPaid = d.paidBy.admin || 0;
    const bank = aiPaid + adminPaid;

    root.innerHTML = `
      ${d.deliveriesNeedingReview ? `<div class="card" style="padding:12px 16px; margin-bottom:16px; border-color:var(--red);"><i class="fa-solid fa-triangle-exclamation"></i> ${d.deliveriesNeedingReview} open order${d.deliveriesNeedingReview === 1 ? '' : 's'} where the delivery fee could not be quoted. Check them on the Orders page.</div>` : ''}
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-bottom:16px;">
        ${tile('Revenue', currency(s.revenue), `${s.orders} order${s.orders === 1 ? '' : 's'}`)}
        ${tile('Average order', currency(s.avgOrder))}
        ${tile('Delivery fees', currency(s.deliveryFees))}
        ${tile('Rider tips', currency(s.tips), `Discounts given: ${currency(s.discounts)}`)}
      </div>
      ${dailyChart(d.perDay, days)}
      ${listCard('Best sellers', d.topItems.map((i, n) => `
        <div style="display:flex; justify-content:space-between; padding:6px 0; font-size:14px;">
          <span>${n + 1}. ${esc(i.name)}</span><span class="helper-text" style="margin:0;">${i.quantity} sold · ${currency(i.revenue)}</span>
        </div>`), 'No orders in this period yet.')}
      ${listCard('Promo codes used', d.coupons.map((c) => `
        <div style="display:flex; justify-content:space-between; padding:6px 0; font-size:14px;">
          <span style="font-family:var(--font-mono);">${esc(c.code)}</span><span class="helper-text" style="margin:0;">${c.uses} use${c.uses === 1 ? '' : 's'} · ${currency(c.discount)} off</span>
        </div>`), 'No promo codes used.')}
      ${listCard('How bank transfers were confirmed', bank ? [
        `<div style="display:flex; justify-content:space-between; padding:6px 0; font-size:14px;"><span><i class="fa-solid fa-wand-magic-sparkles"></i> Automatically (AI)</span><strong>${aiPaid}</strong></div>`,
        `<div style="display:flex; justify-content:space-between; padding:6px 0; font-size:14px;"><span><i class="fa-solid fa-user-check"></i> By you</span><strong>${adminPaid}</strong></div>`,
      ] : [], 'No bank-transfer orders yet.')}
    `;
  } catch (err) {
    root.innerHTML = `<p class="error-text">Could not load sales: ${esc(err.message)}</p>`;
  }
}

document.getElementById('range-select').addEventListener('change', loadStats);
loadStats();
