/**
 * 60fps Holographic Iron Man Arc Reactor Visualizer
 * Reacts dynamically to live audio FFT spectrum, JARVIS state, and HUD protocol theme.
 */
export class ArcReactorRenderer {
  constructor(canvas, getSpectrumFn) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.getSpectrum = getSpectrumFn || (() => new Float32Array(64));

    this.state = 'standby'; // standby | connecting | listening | thinking | speaking | local
    this.smoothedEnergy = 0;
    this.rotation = 0;
    this.particles = Array.from({ length: 28 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / 28,
      radiusScale: 0.72 + Math.random() * 0.3,
      speed: (Math.random() * 0.008 + 0.003) * (i % 2 === 0 ? 1 : -1),
      size: 1.2 + Math.random() * 1.8,
      alpha: 0.35 + Math.random() * 0.55,
    }));

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.rafId = requestAnimationFrame((t) => this.render(t));
  }

  setState(nextState) {
    this.state = nextState;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const size = Math.max(220, Math.min(rect.width || 360, rect.height || 360));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(size * dpr);
    this.canvas.height = Math.floor(size * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.size = size;
  }

  readThemeColors() {
    const styles = getComputedStyle(document.documentElement);
    return {
      primary: styles.getPropertyValue('--primary').trim() || '#00e5ff',
      primaryRgb: styles.getPropertyValue('--primary-rgb').trim() || '0, 229, 255',
      accent: styles.getPropertyValue('--accent').trim() || '#ffb300',
      accentRgb: styles.getPropertyValue('--accent-rgb').trim() || '255, 179, 0',
      success: styles.getPropertyValue('--success').trim() || '#00ffa3',
    };
  }

  render(now) {
    const ctx = this.ctx;
    const size = this.size || 360;
    const cx = size / 2;
    const cy = size / 2;
    const baseR = size * 0.35;
    const theme = this.readThemeColors();

    const spectrum = this.getSpectrum();
    let sum = 0;
    for (let i = 0; i < spectrum.length; i++) sum += spectrum[i];
    const instantEnergy = sum / spectrum.length;
    this.smoothedEnergy += (instantEnergy - this.smoothedEnergy) * 0.18;

    const speedMul =
      this.state === 'thinking' ? 2.6 :
      this.state === 'speaking' ? 1.85 :
      this.state === 'connecting' ? 2.2 :
      this.state === 'listening' ? 1.25 : 0.65;

    this.rotation += 0.008 * speedMul;
    const pulse = Math.sin(now * 0.0032) * 0.5 + 0.5;
    const energy = this.smoothedEnergy;

    ctx.clearRect(0, 0, size, size);

    // 1. Ambient Core Glow
    const glowR = baseR * (1.28 + energy * 0.35 + pulse * 0.05);
    const activeRgb = this.state === 'thinking' ? theme.accentRgb : theme.primaryRgb;
    const bgGlow = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, glowR);
    bgGlow.addColorStop(0, `rgba(${activeRgb}, ${0.32 + energy * 0.35})`);
    bgGlow.addColorStop(0.55, `rgba(${theme.primaryRgb}, ${0.12 + energy * 0.14})`);
    bgGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = bgGlow;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();

    // 2. Outer Compass Ring + Degree Ticks
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.rotation * 0.32);
    const outerR = baseR * 1.18;
    ctx.strokeStyle = `rgba(${theme.primaryRgb}, 0.25)`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, outerR, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      const major = i % 5 === 0;
      const r1 = outerR - (major ? 7 : 3.5);
      const r2 = outerR + (major ? 4 : 1.5);
      ctx.strokeStyle = major
        ? `rgba(${theme.primaryRgb}, 0.72)`
        : `rgba(${theme.primaryRgb}, 0.24)`;
      ctx.lineWidth = major ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Counter-rotating Segmented Gyroscopic Arcs
    const arcSpecs = [
      { r: baseR * 1.03, dir: -1.1, count: 4, span: 0.42, width: 3.2, color: theme.primary, alpha: 0.75 },
      { r: baseR * 0.89, dir: 1.5, count: 6, span: 0.26, width: 2.0, color: this.state === 'thinking' ? theme.accent : theme.primary, alpha: 0.65 },
      { r: baseR * 0.64, dir: -1.9, count: 3, span: 0.65, width: 2.6, color: theme.accent, alpha: this.state === 'speaking' || this.state === 'thinking' ? 0.85 : 0.35 },
    ];

    for (const spec of arcSpecs) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.rotation * spec.dir);
      ctx.strokeStyle = spec.color;
      ctx.globalAlpha = spec.alpha;
      ctx.lineWidth = spec.width;
      ctx.shadowColor = spec.color;
      ctx.shadowBlur = 10;
      const step = (Math.PI * 2) / spec.count;
      for (let i = 0; i < spec.count; i++) {
        const start = i * step;
        ctx.beginPath();
        ctx.arc(0, 0, spec.r, start, start + step * spec.span);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Real-time 64-bar Radial Audio Spectrum Ring
    const barCount = 64;
    const specBaseR = baseR * 0.73;
    ctx.save();
    ctx.translate(cx, cy);
    for (let i = 0; i < barCount; i++) {
      const a = (i / barCount) * Math.PI * 2 - Math.PI / 2;
      const amp = spectrum[i] || 0;
      const idleWave = 0.05 + 0.04 * Math.sin(now * 0.004 + i * 0.45);
      const barLen = (amp * 0.95 + idleWave) * baseR * 0.34;

      const x1 = Math.cos(a) * specBaseR;
      const y1 = Math.sin(a) * specBaseR;
      const x2 = Math.cos(a) * (specBaseR + barLen);
      const y2 = Math.sin(a) * (specBaseR + barLen);

      ctx.strokeStyle = this.state === 'speaking'
        ? `rgba(${theme.primaryRgb}, ${0.5 + amp * 0.5})`
        : this.state === 'thinking'
          ? `rgba(${theme.accentRgb}, ${0.5 + amp * 0.5})`
          : `rgba(${theme.primaryRgb}, ${0.35 + amp * 0.65})`;
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.restore();

    // 5. Inner Stark Palladium Core Geometry (Hexagon + Triangle + Luminous Core)
    ctx.save();
    ctx.translate(cx, cy);
    const coreR = baseR * (0.42 + energy * 0.07 + pulse * 0.02);

    // Inner bright ring
    ctx.strokeStyle = theme.primary;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = theme.primary;
    ctx.shadowBlur = 18 + energy * 16;
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.stroke();

    // Rotating inner hexagon
    ctx.save();
    ctx.rotate(-this.rotation * 0.9);
    ctx.strokeStyle = `rgba(${theme.primaryRgb}, 0.72)`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const px = Math.cos(a) * (coreR * 0.78);
      const py = Math.sin(a) * (coreR * 0.78);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // Glowing plasma center
    const plasma = ctx.createRadialGradient(0, 0, 2, 0, 0, coreR * 0.62);
    plasma.addColorStop(0, '#ffffff');
    plasma.addColorStop(0.35, `rgba(${activeRgb}, 0.92)`);
    plasma.addColorStop(1, `rgba(${theme.primaryRgb}, 0.04)`);
    ctx.fillStyle = plasma;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 0.62, 0, Math.PI * 2);
    ctx.fill();

    // Center "J.A.R.V.I.S" micro reticle cross
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    const cross = coreR * 0.22;
    ctx.beginPath();
    ctx.moveTo(-cross, 0); ctx.lineTo(-cross * 0.35, 0);
    ctx.moveTo(cross * 0.35, 0); ctx.lineTo(cross, 0);
    ctx.moveTo(0, -cross); ctx.lineTo(0, -cross * 0.35);
    ctx.moveTo(0, cross * 0.35); ctx.lineTo(0, cross);
    ctx.stroke();
    ctx.restore();

    // 6. Floating Orbiting Energy Particles
    ctx.save();
    ctx.translate(cx, cy);
    for (const p of this.particles) {
      p.angle += p.speed * speedMul;
      const pr = baseR * p.radiusScale + energy * 14;
      const x = Math.cos(p.angle) * pr;
      const y = Math.sin(p.angle) * pr;
      ctx.fillStyle = `rgba(${theme.primaryRgb}, ${p.alpha})`;
      ctx.beginPath();
      ctx.arc(x, y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    this.rafId = requestAnimationFrame((t) => this.render(t));
  }
}
