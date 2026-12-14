// Invite page: the customer's personal code + QR code, share buttons, and the
// friends who have joined with it.

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str == null ? '' : String(str);
  return d.innerHTML;
}

let invite = null;

function inviteLink() {
  return `${window.location.origin}/signup.html?ref=${invite.referralCode}`;
}

function inviteMessage() {
  const r = invite.rules;
  return `I order from VC Kitchen. Join with my code ${invite.referralCode} and we both get ${currency(r.referralRewardNaira)} off your first order: ${inviteLink()}`;
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    UI.toast(okMsg, { type: 'success' });
  } catch (e) {
    UI.toast('Could not copy. Please copy it by hand.', { type: 'danger' });
  }
}

// A printable/shareable picture: brand, QR and code on white.
function buildPoster() {
  const W = 720, H = 900;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1b1108';
  ctx.font = '700 44px Georgia, serif';
  ctx.fillText('VC Kitchen', W / 2, 90);
  ctx.fillStyle = '#6b5a48';
  ctx.font = '26px system-ui, sans-serif';
  ctx.fillText(`Join with my code and we both get ${currency(invite.rules.referralRewardNaira)} off`, W / 2, 140);

  const qrCanvas = document.createElement('canvas');
  QR.draw(qrCanvas, inviteLink(), { size: 560, margin: 2 });
  ctx.drawImage(qrCanvas, (W - 560) / 2, 190, 560, 560);

  ctx.fillStyle = '#1b1108';
  ctx.font = '700 64px ui-monospace, Menlo, Consolas, monospace';
  ctx.fillText(invite.referralCode, W / 2, 830);
  ctx.fillStyle = '#6b5a48';
  ctx.font = '22px system-ui, sans-serif';
  ctx.fillText('Scan with your phone camera', W / 2, 872);
  return c;
}

async function saveQr() {
  const canvas = buildPoster();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) { UI.toast('Could not create the image.', { type: 'danger' }); return; }
  const file = new File([blob], `vc-kitchen-invite-${invite.referralCode}.png`, { type: 'image/png' });

  // On phones, hand the picture straight to WhatsApp, Photos, etc.
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'VC Kitchen invite', text: inviteMessage() }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  UI.toast('QR image saved', { type: 'success' });
}

async function shareInvite() {
  if (navigator.share) {
    try { await navigator.share({ title: 'VC Kitchen', text: inviteMessage(), url: inviteLink() }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  copyText(inviteMessage(), 'Invite message copied');
}

function friendRow(f) {
  const when = new Date(f.joinedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' });
  return `
    <div class="inv-friend">
      <span class="inv-avatar">${esc(f.name.charAt(0).toUpperCase())}</span>
      <span class="inv-friend-text"><strong>${esc(f.name)}</strong><small>Joined ${when}</small></span>
      <span class="inv-chip ${f.rewarded ? 'done' : ''}">${f.rewarded ? '<i class="fa-solid fa-check"></i> Rewarded' : 'Waiting for 1st order'}</span>
    </div>`;
}

function render() {
  const r = invite.rules;
  const reward = currency(r.referralRewardNaira);
  const root = document.getElementById('invite-content');

  root.innerHTML = `
    <div class="page-head">
      <h1 class="display">Give ${reward}, get ${reward}</h1>
      <p>Share your personal code or QR code. When a friend joins and their first order is delivered, you both get a promo code.</p>
    </div>

    <div class="card inv-card">
      <div class="inv-qr-wrap"><canvas id="qr-canvas" role="img" aria-label="Your invite QR code"></canvas></div>
      <p class="helper-text" style="margin:10px 0 4px; text-align:center;">Your code</p>
      <button type="button" class="inv-code" id="code-btn" aria-label="Copy invite code">
        <span>${esc(invite.referralCode)}</span><i class="fa-regular fa-copy"></i>
      </button>
      <p class="helper-text" style="margin:8px 0 0; text-align:center;">Have a friend scan this with their camera, or send them the link.</p>
    </div>

    <div class="inv-actions">
      <button type="button" class="btn btn-primary" id="share-btn"><i class="fa-solid fa-share-nodes"></i> Share</button>
      <a class="btn btn-ghost" id="wa-btn" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(inviteMessage())}"><i class="fa-brands fa-whatsapp"></i> WhatsApp</a>
      <button type="button" class="btn btn-ghost" id="copy-link-btn"><i class="fa-solid fa-link"></i> Copy link</button>
      <button type="button" class="btn btn-ghost" id="save-qr-btn"><i class="fa-solid fa-download"></i> Save QR</button>
    </div>

    <p class="eyebrow" style="margin:26px 0 10px;">How it works</p>
    <ol class="inv-steps">
      <li><span>1</span><div><strong>Send your code</strong>Share the link, or let them scan your QR code.</div></li>
      <li><span>2</span><div><strong>They join and order</strong>Their first order must be at least ${currency(r.referralMinOrder)} of food.</div></li>
      <li><span>3</span><div><strong>You both get ${reward} off</strong>It arrives as a single-use promo code in <a href="rewards.html">Rewards</a> once that order is delivered.</div></li>
    </ol>

    <p class="eyebrow" style="margin:26px 0 10px;">Your friends</p>
    <div class="inv-stats">
      <div class="card"><strong>${invite.invited}</strong><span>joined</span></div>
      <div class="card"><strong>${invite.rewardedCount}</strong><span>rewarded</span></div>
      <div class="card"><strong>${currency(invite.rewardedCount * r.referralRewardNaira)}</strong><span>earned</span></div>
    </div>
    <div id="friends-list">
      ${invite.friends.length ? invite.friends.map(friendRow).join('') : '<p class="helper-text">No one has joined yet. Share your code to get started.</p>'}
    </div>
    <p class="helper-text" style="margin-top:14px;">New customers only. Each person can use one invite code, and rewards are paid once per friend.</p>
  `;

  try {
    QR.draw(document.getElementById('qr-canvas'), inviteLink(), { size: 230 });
  } catch (e) {
    document.querySelector('.inv-qr-wrap').innerHTML = '<p class="helper-text">Could not draw the QR code. Use the link below.</p>';
  }

  document.getElementById('code-btn').addEventListener('click', () => copyText(invite.referralCode, 'Invite code copied'));
  document.getElementById('share-btn').addEventListener('click', shareInvite);
  document.getElementById('copy-link-btn').addEventListener('click', () => copyText(inviteLink(), 'Invite link copied'));
  document.getElementById('save-qr-btn').addEventListener('click', saveQr);
}

async function loadInvite() {
  const root = document.getElementById('invite-content');
  try {
    invite = await api.get('/rewards');
    render();
  } catch (err) {
    if (err.status === 401 || /log ?in|not authorized/i.test(err.message)) {
      root.innerHTML = `<div class="empty-state"><h2 class="display">Log in to get your invite code</h2><p class="helper-text">Your code and QR code are personal to you.</p><a class="btn btn-primary" href="login.html?next=invite.html" style="margin-top:12px;">Log in</a></div>`;
    } else {
      root.innerHTML = `<p class="error-text">${esc(err.message)}</p><button class="btn btn-ghost btn-sm" onclick="loadInvite()">Try again</button>`;
    }
  }
}

loadInvite();
