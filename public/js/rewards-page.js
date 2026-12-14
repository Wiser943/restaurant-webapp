// Rewards page: points balance, redeem for a promo code, invite friends,
// and the list of codes earned so far.

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

let rewardsData = null;

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    UI.toast(okMsg, { type: 'success' });
  } catch (e) {
    UI.toast('Could not copy. Please copy it by hand.', { type: 'danger' });
  }
}

function inviteLink() {
  return `${window.location.origin}/signup.html?ref=${rewardsData.referralCode}`;
}

function renderRewards() {
  const d = rewardsData;
  const root = document.getElementById('rewards-content');
  const r = d.rules;

  root.innerHTML = `
    <div class="card rw-balance">
      <span class="helper-text">Your points</span>
      <strong>${d.points}</strong>
      <span class="helper-text">You earn ${r.pointsPerHundredNaira} point${r.pointsPerHundredNaira === 1 ? '' : 's'} for every ₦100 of food on a delivered order.</span>
    </div>

    <p class="eyebrow" style="margin:20px 0 8px;">Turn points into a promo code</p>
    <div class="rw-tiers">
      ${r.tiers.map((t) => `
        <button type="button" class="card rw-tier" data-points="${t.points}" ${d.points < t.points ? 'disabled' : ''}>
          <strong>${currency(t.naira)} off</strong>
          <span class="helper-text">${t.points} points</span>
        </button>`).join('')}
    </div>

    <p class="eyebrow" style="margin:24px 0 8px;">Invite a friend</p>
    <div class="card" style="padding:16px;">
      <p style="margin:0 0 10px; font-size:14.5px; line-height:1.5;">When a friend joins with your code and their first order of at least ${currency(r.referralMinOrder)} is delivered, <strong>you both get ${currency(r.referralRewardNaira)} off</strong>.</p>
      <div class="offer-code-row">
        <span class="offer-code">${esc(d.referralCode)}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="copy-ref-btn"><i class="fa-regular fa-copy"></i> Copy</button>
      </div>
      <button type="button" class="btn btn-primary btn-block" id="share-btn" style="margin-top:12px;"><i class="fa-solid fa-share-nodes"></i> Share invite link</button>
      <a class="btn btn-ghost btn-block" href="invite.html" style="margin-top:8px;"><i class="fa-solid fa-qrcode"></i> Show my QR code</a>
      <p class="helper-text" style="margin:10px 0 0; text-align:center;">${d.invited} friend${d.invited === 1 ? '' : 's'} joined with your code</p>
    </div>

    <p class="eyebrow" style="margin:24px 0 8px;">Your codes</p>
    <div id="rw-codes">
      ${d.rewards.length ? d.rewards.map((x) => `
        <div class="card rw-code">
          <div>
            <span class="offer-code" style="display:inline-block;">${esc(x.couponCode)}</span>
            <p class="helper-text" style="margin:6px 0 0;">${currency(x.amount)} off · ${esc(x.note || (x.kind === 'points_redeemed' ? `${x.pointsSpent} points` : ''))}</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm copy-code" data-code="${esc(x.couponCode)}"><i class="fa-regular fa-copy"></i></button>
        </div>`).join('') : '<p class="helper-text">No codes yet. They show up here when you earn them.</p>'}
    </div>
    <p class="helper-text" style="margin-top:12px;">Each code works once and expires in about 6 weeks. Paste it into the promo box at checkout.</p>
  `;

  document.getElementById('copy-ref-btn').addEventListener('click', () => copyText(d.referralCode, 'Invite code copied'));
  document.getElementById('share-btn').addEventListener('click', async () => {
    const text = `Order from VC Kitchen with my code ${d.referralCode} and we both get ${currency(r.referralRewardNaira)} off: ${inviteLink()}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'VC Kitchen', text, url: inviteLink() }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    copyText(text, 'Invite message copied');
  });
  root.querySelectorAll('.copy-code').forEach((b) => b.addEventListener('click', () => copyText(b.dataset.code, 'Code copied')));
  root.querySelectorAll('.rw-tier').forEach((b) => b.addEventListener('click', () => redeem(Number(b.dataset.points))));
}

async function redeem(points) {
  const tier = rewardsData.rules.tiers.find((t) => t.points === points);
  const ok = await UI.confirm(`Spend ${points} points for ${currency(tier.naira)} off your next order?`, { title: 'Redeem points', confirmText: 'Redeem' });
  if (!ok) return;
  try {
    const res = await api.post('/rewards/redeem', { points });
    UI.toast(`Your code is ${res.code}`, { type: 'success' });
    await loadRewards();
  } catch (err) {
    UI.toast(err.message, { type: 'danger' });
  }
}

async function loadRewards() {
  const root = document.getElementById('rewards-content');
  try {
    rewardsData = await api.get('/rewards');
    renderRewards();
  } catch (err) {
    if (err.status === 401 || /log ?in|not authorized/i.test(err.message)) {
      root.innerHTML = `<div class="empty-state"><h2 class="display">Log in to see your rewards</h2><a class="btn btn-primary" href="login.html?next=rewards.html" style="margin-top:12px;">Log in</a></div>`;
    } else {
      root.innerHTML = `<p class="error-text">${esc(err.message)}</p><button class="btn btn-ghost btn-sm" onclick="loadRewards()">Try again</button>`;
    }
  }
}

loadRewards();
