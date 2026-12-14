// Draws a QR code onto a <canvas>.
//
//   QR.draw(canvas, 'https://example.com/signup.html?ref=ABC123', { size: 240 });
//
// Always black on white with a clear border (the "quiet zone"), because
// scanners need that contrast, whatever light/dark theme the page is using.
// Error correction level M recovers from roughly 15% damage, which is plenty
// for a code shown on a phone screen or printed.

const QR = {
  draw(canvas, text, { size = 240, margin = 4 } = {}) {
    const { QRCode, ErrorCorrectLevel } = window.QRCodeLib;
    const qr = new QRCode(-1, ErrorCorrectLevel.M); // -1 = pick the smallest size that fits
    qr.addData(text);
    qr.make();

    const count = qr.getModuleCount();
    const cells = count + margin * 2;
    // Whole pixels per module keeps the edges crisp; scale for retina screens.
    const ratio = Math.max(1, Math.round(window.devicePixelRatio || 1));
    const px = Math.max(1, Math.floor((size * ratio) / cells));
    const full = px * cells;

    canvas.width = full;
    canvas.height = full;
    canvas.style.width = `${full / ratio}px`;
    canvas.style.height = `${full / ratio}px`;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, full, full);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) ctx.fillRect((c + margin) * px, (r + margin) * px, px, px);
      }
    }
    return canvas;
  },
};
