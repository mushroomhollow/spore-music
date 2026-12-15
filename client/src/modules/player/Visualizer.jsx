import { useEffect, useMemo, useRef, useState } from 'react';
import { Music } from 'lucide-react';
import { usePlayer } from './PlayerContext';
import useCoverFallback from './useCoverFallback';
import { PRESETS, loadPrefs, savePrefs } from './visualizerPresets';

// Music visualizer: five designs (bars / wave / radial / tunnel / warp) plus
// Off, which shows the cover art instead. Each design keeps its own settings,
// persisted per design in localStorage.
//
// Efficiency:
//  - The analyser and its MediaElementSource live in PlayerContext, created
//    once per page load.
//  - Buffers and star/ring arrays are allocated once per mount; nothing is
//    allocated per point.
//  - requestAnimationFrame runs only while the view is open AND audio plays.
//  - The loop reads live prefs through a ref, so dragging a slider never
//    restarts it; only switching design does.
//  - Canvas is DPR-scaled (capped at 2); gradients are rebuilt on resize and
//    on light/dark switch, not per frame.

const hexToRgbTriplet = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return '0,0,0';
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
};

export default function Visualizer() {
  const { analyser, playing, nowPlayingOpen, currentTrack } = usePlayer();
  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const prefsRef = useRef(loadPrefs());
  const [prefs, setPrefs] = useState(() => loadPrefs());
  const cover = useCoverFallback(currentTrack);

  prefsRef.current = prefs;

  const preset = useMemo(
    () => PRESETS.find((p) => p.id === prefs.type) || PRESETS[0],
    [prefs.type]
  );
  const cfg = { ...preset.defaults, ...(prefs.configs[preset.id] || {}) };

  const selectType = (id) => {
    setPrefs((prev) => {
      const next = { ...prev, type: id };
      savePrefs(next);
      return next;
    });
  };

  const setSetting = (key, value) => {
    setPrefs((prev) => {
      const next = {
        ...prev,
        configs: {
          ...prev.configs,
          [prev.type]: { ...(prev.configs[prev.type] || {}), [key]: value },
        },
      };
      savePrefs(next);
      return next;
    });
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !analyser) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    // Allocated once — frequencyBinCount and fftSize never change.
    const freq = new Uint8Array(analyser.frequencyBinCount);
    const time = new Uint8Array(analyser.fftSize);

    let w = 0;
    let h = 0;
    let gradient = null;
    let accent1 = '#099396';
    let bgTriplet = '0,0,0';
    const rot = { angle: 0, last: performance.now() };

    // Tunnel: ring depths (0 = near, 1 = far) and a shared phase.
    const tunnel = { z: null, count: 0, phase: 0 };

    // Warp: star positions in typed arrays, regenerated when the count changes.
    const warp = { x: null, y: null, z: null, count: 0, hueShift: 0 };

    const spawnStar = (i) => {
      warp.x[i] = (Math.random() * 2 - 1) * 0.85;
      warp.y[i] = (Math.random() * 2 - 1) * 0.85;
      warp.z[i] = 0.35 + Math.random() * 0.65;
    };

    const buildGradient = () => {
      const cs = getComputedStyle(canvas);
      const c1 = cs.getPropertyValue('--color-accent1').trim() || '#099396';
      const c2 = cs.getPropertyValue('--color-accent2').trim() || '#93d2bd';
      const bg = cs.getPropertyValue('--color-light').trim() || '#020617';
      accent1 = c1;
      bgTriplet = hexToRgbTriplet(bg);
      gradient = ctx2d.createLinearGradient(0, h, 0, 0);
      gradient.addColorStop(0, c1);
      gradient.addColorStop(1, c2);
    };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, Math.floor(rect.width));
      h = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildGradient();
    };

    const energy = () => {
      let sum = 0;
      const n = 10;
      for (let i = 0; i < n; i++) sum += freq[i];
      return sum / (n * 255);
    };

    const drawBars = (c, active) => {
      const count = Math.round(c.bars);
      const gap = 2;
      const bw = Math.max(1, (w - gap * (count - 1)) / count);
      const limit = Math.max(1, Math.floor(freq.length * 0.55));
      ctx2d.fillStyle = gradient || '#099396';
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1 || 1);
        const bin = Math.min(limit - 1, Math.floor(Math.pow(t, 1.6) * limit));
        const v = active ? (freq[bin] / 255) * c.gain : 0.015;
        const bh = Math.max(2, Math.min(h, v * h * 0.94));
        const x = i * (bw + gap);
        ctx2d.beginPath();
        if (ctx2d.roundRect) ctx2d.roundRect(x, h - bh, bw, bh, Math.min(bw / 2, 3));
        else ctx2d.rect(x, h - bh, bw, bh);
        ctx2d.fill();
      }
    };

    const drawWave = (c, active) => {
      const mid = h / 2;
      const amp = mid * c.gain;
      ctx2d.lineWidth = c.thickness;
      ctx2d.lineJoin = 'round';
      ctx2d.strokeStyle = gradient || '#099396';
      ctx2d.shadowBlur = c.glow;
      ctx2d.shadowColor = accent1;
      ctx2d.beginPath();
      const n = time.length;
      const step = 2;
      for (let i = 0; i < n; i += step) {
        const x = (i / (n - 1)) * w;
        const v = active ? (time[i] - 128) / 128 : 0;
        const y = mid + v * amp * 0.9;
        if (i === 0) ctx2d.moveTo(x, y);
        else ctx2d.lineTo(x, y);
      }
      ctx2d.stroke();
      ctx2d.shadowBlur = 0;
    };

    const drawRadial = (c, active, now) => {
      const cx = w / 2;
      const cy = h / 2;
      const maxR = Math.min(w, h) / 2 * 0.94;
      const innerR = maxR * c.inner;
      const count = Math.round(c.spokes);
      const limit = Math.max(1, Math.floor(freq.length * 0.55));

      const dt = Math.max(0, now - rot.last);
      rot.last = now;
      if (active) rot.angle += (c.spin * dt) / 1000 * Math.PI;

      ctx2d.lineWidth = 2;
      ctx2d.strokeStyle = gradient || '#099396';
      ctx2d.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        const t = i / count;
        const bin = Math.min(limit - 1, Math.floor(Math.pow(t, 1.4) * limit));
        const v = active ? (freq[bin] / 255) * c.gain : 0.02;
        const len = Math.max(2, v * (maxR - innerR));
        const a = rot.angle + t * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        ctx2d.beginPath();
        ctx2d.moveTo(cx + cos * innerR, cy + sin * innerR);
        ctx2d.lineTo(cx + cos * (innerR + len), cy + sin * (innerR + len));
        ctx2d.stroke();
      }
    };

    // Rings fly from the far plane toward the viewer; each ring is a wobbly
    // circle whose radius follows z, so the whole thing reads as a tunnel.
    const drawTunnel = (c, active, dt) => {
      const count = Math.round(c.rings);
      if (tunnel.count !== count) {
        tunnel.count = count;
        tunnel.z = new Float32Array(count);
        for (let i = 0; i < count; i++) tunnel.z[i] = (i + 1) / count;
      }

      const e = active ? energy() : 0;
      tunnel.phase += (dt / 1000) * (0.35 + e * 1.5) * c.spin;
      const hueShift = (performance.now() / 1000) * c.hue * 45;
      const cx = w / 2;
      const cy = h / 2;
      const maxR = Math.hypot(w, h) / 2;
      const speed = (dt / 1000) * (0.22 + e * 1.1) * 0.5;
      const pts = 64;

      ctx2d.lineJoin = 'round';
      for (let i = 0; i < count; i++) {
        let z = tunnel.z[i] - speed;
        if (z <= 0.05) z += 1;
        tunnel.z[i] = z;

        const r = maxR * 0.14 / z;
        if (r > maxR * 2.4) continue;

        const wob = active
          ? (freq[Math.min(freq.length - 1, Math.floor(z * freq.length * 0.4))] / 255) * c.wobble
          : 0;
        const hue = (hueShift + z * 220) % 360;
        ctx2d.strokeStyle = `hsla(${hue | 0}, 90%, 62%, ${Math.min(1, 0.12 + z)})`;
        ctx2d.lineWidth = Math.max(0.6, 3.4 * z);
        ctx2d.beginPath();
        for (let p = 0; p <= pts; p++) {
          const a = (p / pts) * Math.PI * 2 + tunnel.phase + (1 - z) * 1.2;
          const rr = r * (1 + Math.sin(a * 3 + tunnel.phase * 2 + i) * 0.09 * wob * 3);
          const x = cx + Math.cos(a) * rr;
          const y = cy + Math.sin(a) * rr * 0.88;
          if (p === 0) ctx2d.moveTo(x, y);
          else ctx2d.lineTo(x, y);
        }
        ctx2d.closePath();
        ctx2d.stroke();
      }
    };

    const drawWarp = (c, active, dt) => {
      const count = Math.round(c.stars);
      if (warp.count !== count) {
        warp.count = count;
        warp.x = new Float32Array(count);
        warp.y = new Float32Array(count);
        warp.z = new Float32Array(count);
        for (let i = 0; i < count; i++) spawnStar(i);
      }

      // Fade the previous frame toward the panel background — that leaves the
      // comet trails instead of a hard clear.
      ctx2d.fillStyle = `rgba(${bgTriplet},${c.trails})`;
      ctx2d.fillRect(0, 0, w, h);

      const e = active ? energy() : 0;
      const speed = c.speed * (0.25 + e * 2.5) * (dt / 1000) * 0.6;
      warp.hueShift = (warp.hueShift + (dt / 1000) * c.hue * 90) % 360;
      const cx = w / 2;
      const cy = h / 2;
      const focal = Math.min(w, h) * 0.55;

      for (let i = 0; i < count; i++) {
        const zPrev = warp.z[i];
        const z = zPrev - speed * (0.35 + (1 - zPrev));
        warp.z[i] = z;
        if (z <= 0.03) { spawnStar(i); continue; }

        const k = focal / z;
        const kp = focal / zPrev;
        const x = cx + warp.x[i] * k;
        const y = cy + warp.y[i] * k;
        const xp = cx + warp.x[i] * kp;
        const yp = cy + warp.y[i] * kp;
        const hue = (warp.hueShift + z * 180) % 360;
        ctx2d.strokeStyle = `hsl(${hue | 0} 95% ${45 + Math.min(35, (1 - z) * 40)}%)`;
        ctx2d.lineWidth = Math.max(0.5, (1 - z) * 2.2);
        ctx2d.beginPath();
        ctx2d.moveTo(xp, yp);
        ctx2d.lineTo(x, y);
        ctx2d.stroke();
      }
    };

    let lastFrame = performance.now();

    const frame = () => {
      rafRef.current = requestAnimationFrame(frame);
      if (document.hidden) return;

      const now = performance.now();
      const dt = Math.min(100, Math.max(0, now - lastFrame));
      lastFrame = now;

      const p = prefsRef.current;
      const pr = PRESETS.find((x) => x.id === p.type) || PRESETS[0];
      const c = { ...pr.defaults, ...(p.configs[pr.id] || {}) };

      analyser.smoothingTimeConstant = pr.id === 'bars'
        ? Math.min(0.95, Math.max(0, c.smoothing))
        : 0.75;
      analyser.getByteFrequencyData(freq);
      if (pr.id === 'wave') analyser.getByteTimeDomainData(time);

      if (pr.id === 'warp') {
        drawWarp(c, true, dt); // fades instead of clearing
      } else {
        ctx2d.clearRect(0, 0, w, h);
        if (pr.id === 'wave') drawWave(c, true);
        else if (pr.id === 'radial') drawRadial(c, true, now);
        else if (pr.id === 'tunnel') drawTunnel(c, true, dt);
        else drawBars(c, true);
      }
    };

    // Single static frame for the paused/hidden states.
    const idle = () => {
      const p = prefsRef.current;
      const pr = PRESETS.find((x) => x.id === p.type) || PRESETS[0];
      const c = { ...pr.defaults, ...(p.configs[pr.id] || {}) };
      ctx2d.clearRect(0, 0, w, h);
      if (pr.id === 'wave') drawWave(c, false);
      else if (pr.id === 'radial') drawRadial(c, false, performance.now());
      else if (pr.id === 'tunnel') drawTunnel(c, false, 0);
      else if (pr.id === 'warp') {
        ctx2d.fillStyle = `rgba(${bgTriplet},1)`;
        ctx2d.fillRect(0, 0, w, h);
      } else drawBars(c, false);
    };

    const start = () => { if (!rafRef.current) frame(); };
    const stop = () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };

    const ro = new ResizeObserver(() => {
      resize();
      if (!(playing && nowPlayingOpen)) idle();
    });
    ro.observe(canvas);

    // Theme switch changes the CSS variables the gradient uses.
    const mo = new MutationObserver(() => {
      buildGradient();
      if (!(playing && nowPlayingOpen)) idle();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

    resize();
    if (playing && nowPlayingOpen) start();
    else idle();

    return () => {
      stop();
      ro.disconnect();
      mo.disconnect();
    };
  }, [analyser, playing, nowPlayingOpen, preset.id]);

  if (!analyser && preset.id !== 'off') {
    return (
      <div className="h-full flex items-center justify-center text-xs text-accent1/60">
        Visualizer unavailable in this browser.
      </div>
    );
  }

  const fmt = (v, s) => (s.step < 1 ? Number(v).toFixed(2) : String(Math.round(v)));

  return (
    <div className="flex flex-col h-full min-h-0 w-full">
      {/* ── Design selector ── */}
      <div className="shrink-0 flex flex-wrap items-center gap-1.5 pb-2">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            onClick={() => selectType(p.id)}
            className={`px-3 py-1 rounded-lg text-xs font-semibold border transition-colors
              ${p.id === preset.id
                ? 'bg-accent1 text-light border-accent1'
                : 'text-accent1/80 border-accent1/30 hover:bg-accent1/10'}`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* ── Per-design dials (none for Off) ── */}
      {preset.settings.length > 0 && (
        <div className="shrink-0 flex flex-wrap items-end gap-x-4 gap-y-2 pb-3">
          {preset.settings.map((s) => (
            <label key={s.key} className="flex flex-col gap-1 w-24 md:w-28">
              <span className="flex items-baseline justify-between text-[11px] text-accent1/70">
                <span>{s.label}</span>
                <span className="tabular-nums text-accent1/50">{fmt(cfg[s.key], s)}</span>
              </span>
              <input
                type="range"
                className="sm-range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={cfg[s.key]}
                onChange={(e) => setSetting(s.key, parseFloat(e.target.value))}
              />
            </label>
          ))}
        </div>
      )}

      {/* ── Canvas, or the cover when the visualizer is Off ── */}
      {preset.id === 'off' ? (
        <div className="flex-1 min-h-0 flex items-center justify-center">
          {cover.src ? (
            <img
              src={cover.src}
              alt=""
              onError={cover.onError}
              className="max-h-full max-w-full rounded-2xl object-contain shadow-xl"
            />
          ) : (
            <Music size={56} className="text-accent1/40" />
          )}
        </div>
      ) : (
        <div className="relative flex-1 min-h-0">
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
