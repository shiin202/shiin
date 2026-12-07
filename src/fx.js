// Fundo decorativo: partículas conectadas e grade em perspectiva.
(() => {
  const canvas = document.getElementById('bg');
  const ctx = canvas.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const frameInterval = 1000 / 30;
  let width, height, particles = [], phase = 0, speed = 1, last = 0, frame = 0;

  function draw(delta) {
    phase = (phase + delta * 0.000085 * speed) % 1;
    ctx.clearRect(0, 0, width, height);
    const horizon = height * 0.59;
    ctx.strokeStyle = '#00f0ff0b';
    ctx.beginPath();
    for (let i = -20; i <= 20; i++) {
      ctx.moveTo(width / 2 + i * 40, horizon);
      ctx.lineTo(width / 2 + i * 260, height);
    }
    ctx.stroke();
    for (let i = 0; i < 14; i++) {
      const progress = (i / 14 + phase) % 1;
      const y = horizon + progress ** 2.2 * (height - horizon);
      ctx.globalAlpha = progress;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.fillStyle = '#a0dcff9c';
    for (const point of particles) {
      point.x += point.vx * delta * speed;
      point.y += point.vy * delta * speed;
      if (point.x < 0 || point.x > width) point.vx *= -1;
      if (point.y < 0 || point.y > height) point.vy *= -1;
      ctx.beginPath();
      ctx.arc(point.x, point.y, point.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < particles.length; i++) {
      const point = particles[i];
      for (let j = i + 1; j < particles.length; j++) {
        const neighbor = particles[j];
        const distance = (point.x - neighbor.x) ** 2 + (point.y - neighbor.y) ** 2;
        if (distance >= 12000) continue;
        ctx.strokeStyle = `rgba(140,115,255,${0.16 * (1 - distance / 12000)})`;
        ctx.beginPath();
        ctx.moveTo(point.x, point.y);
        ctx.lineTo(neighbor.x, neighbor.y);
        ctx.stroke();
      }
    }
  }

  function animate(now) {
    if (now - last >= frameInterval - 1) {
      draw(Math.min(now - last, frameInterval * 2));
      last = now;
    }
    frame = requestAnimationFrame(animate);
  }

  function updateMotion() {
    cancelAnimationFrame(frame);
    if (document.hidden || reducedMotion.matches) return;
    last = performance.now();
    frame = requestAnimationFrame(animate);
  }

  function resize() {
    width = canvas.width = innerWidth;
    height = canvas.height = innerHeight;
    particles = Array.from({ length: Math.min(95, Math.round(width * height / 23000)) }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.012,
      vy: (Math.random() - 0.5) * 0.012,
      radius: 0.45 + Math.random() * 1.2
    }));
    draw(0);
  }

  canvas.setAttribute('aria-hidden', 'true');
  window.fxBoost = on => { speed = on ? 2 : 1; };
  addEventListener('resize', resize);
  document.addEventListener('visibilitychange', updateMotion);
  reducedMotion.addEventListener('change', updateMotion);
  resize();
  updateMotion();
})();
