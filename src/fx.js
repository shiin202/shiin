// Fundo animado: partículas conectadas + grade em perspectiva
(() => {
  const c = document.getElementById('bg'), x = c.getContext('2d');
  let W, H, pts = [], t = 0, speed = 1;
  const resize = () => { W = c.width = innerWidth; H = c.height = innerHeight; pts = Array.from({ length: Math.round(W * H / 22000) }, () => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .35, vy: (Math.random() - .5) * .35, r: Math.random() * 1.6 + .4 })); };
  addEventListener('resize', resize); resize();
  window.fxBoost = on => { speed = on ? 6 : 1; };
  (function loop() {
    t += .004 * speed;
    x.clearRect(0, 0, W, H);
    // grade
    x.strokeStyle = 'rgba(0,240,255,0.05)'; x.lineWidth = 1;
    const hz = H * .62;
    for (let i = -20; i <= 20; i++) { x.beginPath(); x.moveTo(W / 2 + i * 40, hz); x.lineTo(W / 2 + i * 260, H); x.stroke(); }
    for (let j = 0; j < 14; j++) { const p = ((j / 14 + t) % 1); const y = hz + Math.pow(p, 2.2) * (H - hz); x.globalAlpha = p; x.beginPath(); x.moveTo(0, y); x.lineTo(W, y); x.stroke(); }
    x.globalAlpha = 1;
    // partículas
    for (const p of pts) {
      p.x += p.vx * speed; p.y += p.vy * speed;
      if (p.x < 0 || p.x > W) p.vx *= -1; if (p.y < 0 || p.y > H) p.vy *= -1;
      x.fillStyle = 'rgba(160,220,255,.7)'; x.beginPath(); x.arc(p.x, p.y, p.r, 0, 7); x.fill();
    }
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const a = pts[i], b = pts[j], d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      if (d < 14000) { x.strokeStyle = `rgba(140,90,255,${.18 * (1 - d / 14000)})`; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); }
    }
    requestAnimationFrame(loop);
  })();
})();
