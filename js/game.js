/* ============================================================
   OPERATION BEACHHEAD — 2.5D remake of the C64 classic
   Four stages: Air Raid, Naval Duel, Beach Run, The Fortress.
   Pseudo-3D projection: scale = FOCAL / (FOCAL + z)
   ============================================================ */
'use strict';

const CVS = document.getElementById('game');
const CTX = CVS.getContext('2d');
const W = CVS.width, H = CVS.height;
const FOCAL = 420;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const proj = z => FOCAL / (FOCAL + Math.max(0, z));
const pad6 = n => String(Math.max(0, Math.floor(n))).padStart(6, '0');

/* ------------------------------------------------------------
   Audio — small SID-flavoured WebAudio synth
   ------------------------------------------------------------ */
const Sfx = {
  ctx: null,
  muted: localStorage.getItem('bh_muted') === '1',
  ensure() {
    if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq, dur, type = 'square', vol = 0.12, slide = 0) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.ctx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  },
  noise(dur, vol = 0.2, freq = 800) {
    if (this.muted || !this.ctx) return;
    const t0 = this.ctx.currentTime;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.ctx.destination);
    src.start(t0);
  },
  shoot()   { this.tone(880, 0.12, 'square', 0.08, -700); this.noise(0.08, 0.10, 2400); },
  cannon()  { this.tone(140, 0.25, 'square', 0.14, -90); this.noise(0.22, 0.22, 700); },
  boom()    { this.noise(0.5, 0.3, 500); this.tone(70, 0.4, 'triangle', 0.16, -40); },
  bigBoom() { this.noise(0.9, 0.34, 380); this.tone(55, 0.7, 'triangle', 0.2, -30); },
  clank()   { this.tone(300, 0.08, 'square', 0.1, -120); this.noise(0.05, 0.08, 3000); },
  alarm()   { this.tone(520, 0.14, 'square', 0.09); setTimeout(() => this.tone(390, 0.16, 'square', 0.09), 140); },
  clear()   { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.18, 'square', 0.09), i * 130)); }
};

/* ------------------------------------------------------------
   Input
   ------------------------------------------------------------ */
const Input = {
  keys: new Set(),
  mouse: { x: W / 2, y: H / 2, down: false, active: false },
  fireHeld() { return this.keys.has('Space') || this.mouse.down; },
  left()  { return this.keys.has('ArrowLeft') || this.keys.has('KeyA'); },
  right() { return this.keys.has('ArrowRight') || this.keys.has('KeyD'); },
  up()    { return this.keys.has('ArrowUp') || this.keys.has('KeyW'); },
  down()  { return this.keys.has('ArrowDown') || this.keys.has('KeyS'); }
};

window.addEventListener('keydown', e => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  Input.keys.add(e.code);
  if ((e.code === 'KeyP' || e.code === 'Escape') && (G.state === 'play' || G.state === 'pause')) togglePause();
});
window.addEventListener('keyup', e => Input.keys.delete(e.code));
window.addEventListener('blur', () => Input.keys.clear());

function canvasPos(e) {
  const r = CVS.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
}
CVS.addEventListener('mousemove', e => {
  const p = canvasPos(e);
  Input.mouse.x = p.x; Input.mouse.y = p.y; Input.mouse.active = true;
});
CVS.addEventListener('mousedown', e => { e.preventDefault(); Sfx.ensure(); Input.mouse.down = true; });
window.addEventListener('mouseup', () => { Input.mouse.down = false; });
CVS.addEventListener('contextmenu', e => e.preventDefault());

/* ------------------------------------------------------------
   Particles, tracers, floating score text
   ------------------------------------------------------------ */
let particles = [];
let floaters = [];

function boom(x, y, size, palette) {
  const colors = palette || ['#FFC857', '#E4572E', '#FFF1D0', '#8B4A2B'];
  const n = Math.floor(size * 1.6);
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2), sp = rand(20, size * 9);
    particles.push({
      x, y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - size * 2,
      life: rand(0.35, 0.9), age: 0,
      r: rand(2, size / 3.2),
      c: colors[Math.floor(Math.random() * colors.length)],
      grav: size * 14
    });
  }
}

function floatText(x, y, txt, color = '#FFC857') {
  floaters.push({ x, y, txt, color, age: 0, life: 1 });
}

function updateFx(dt) {
  for (const p of particles) {
    p.age += dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += p.grav * dt;
  }
  particles = particles.filter(p => p.age < p.life);
  for (const f of floaters) { f.age += dt; f.y -= 30 * dt; }
  floaters = floaters.filter(f => f.age < f.life);
}

function drawFx(ctx) {
  for (const p of particles) {
    ctx.globalAlpha = 1 - p.age / p.life;
    ctx.fillStyle = p.c;
    ctx.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
  }
  ctx.globalAlpha = 1;
  ctx.font = '700 16px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  for (const f of floaters) {
    ctx.globalAlpha = 1 - f.age / f.life;
    ctx.fillStyle = f.color;
    ctx.fillText(f.txt, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

/* ------------------------------------------------------------
   Shared drawing helpers (procedural C64-flavoured sprites)
   ------------------------------------------------------------ */
function skyGradient(ctx, horizon, top = '#27455F', bottom = '#C97B4A') {
  const g = ctx.createLinearGradient(0, 0, 0, horizon);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, horizon);
}

function sea(ctx, horizon, t) {
  const g = ctx.createLinearGradient(0, horizon, 0, H);
  g.addColorStop(0, '#173248');
  g.addColorStop(1, '#0C1C2C');
  ctx.fillStyle = g;
  ctx.fillRect(0, horizon, W, H - horizon);
  ctx.strokeStyle = 'rgba(216,199,147,0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 9; i++) {
    const z = 80 + i * i * 26;
    const s = proj(z);
    const y = horizon + 170 * s;
    const drift = Math.sin(t * 0.8 + i * 2.1) * 26 * s;
    ctx.beginPath();
    ctx.moveTo(W * 0.08 + drift, y);
    ctx.lineTo(W * 0.92 + drift, y);
    ctx.stroke();
  }
}

function drawPlane(ctx, x, y, s, bank) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(bank * 0.4);
  ctx.scale(s, s);
  ctx.fillStyle = '#22282E';
  ctx.fillRect(-8, -30, 16, 60);            // fuselage (nose toward viewer)
  ctx.beginPath();                           // wings
  ctx.moveTo(-70, 6); ctx.lineTo(70, 6); ctx.lineTo(52, 20); ctx.lineTo(-52, 20);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(-24, -30, 48, 8);            // tail plane
  ctx.fillStyle = '#3A424A';
  ctx.fillRect(-4, -34, 8, 10);             // fin
  ctx.fillStyle = '#E4572E';
  ctx.fillRect(-66, 8, 10, 8);              // wingtip markings
  ctx.fillRect(56, 8, 10, 8);
  ctx.fillStyle = '#9FB4C4';
  ctx.fillRect(-5, -6, 10, 12);             // canopy
  ctx.restore();
}

function drawEnemyShip(ctx, x, y, s, hp) {
  const w = 190 * s, h = 44 * s;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#1B222A';
  ctx.beginPath();                           // hull
  ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0);
  ctx.lineTo(w / 2 - 14 * s, h * 0.45); ctx.lineTo(-w / 2 + 14 * s, h * 0.45);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#2A343E';
  ctx.fillRect(-w * 0.22, -h * 0.55, w * 0.34, h * 0.55);   // superstructure
  ctx.fillRect(-w * 0.05, -h * 0.95, w * 0.08, h * 0.4);    // mast
  ctx.fillRect(w * 0.18, -h * 0.4, w * 0.14, h * 0.4);      // aft turret block
  ctx.fillStyle = '#3A424A';
  ctx.fillRect(-w * 0.42, -h * 0.28, w * 0.14, h * 0.28);   // fore turret
  ctx.fillRect(-w * 0.46, -h * 0.2, w * 0.1, h * 0.08);     // barrel
  if (hp === 1) {                                            // damaged: smoke
    ctx.fillStyle = 'rgba(40,40,40,0.7)';
    const st = performance.now() / 300;
    for (let i = 0; i < 3; i++) {
      const r = (6 + i * 5) * s;
      ctx.beginPath();
      ctx.arc(-w * 0.1 + Math.sin(st + i) * 6 * s, -h * (0.7 + i * 0.35), r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawTank(ctx, x, y, scale, turret = 0, friendly = true) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = friendly ? '#4E5B31' : '#3A3A34';
  ctx.fillRect(-34, -10, 68, 20);            // tracks
  ctx.fillStyle = friendly ? '#5E6E3B' : '#48483E';
  ctx.fillRect(-26, -24, 52, 16);            // hull
  ctx.fillStyle = friendly ? '#6B7C44' : '#52524A';
  ctx.fillRect(-14, -38, 28, 16);            // turret
  ctx.save();
  ctx.translate(0, -30);
  ctx.rotate(turret);
  ctx.fillRect(-3, -26, 6, 26);              // barrel
  ctx.restore();
  ctx.fillStyle = '#2E3620';
  for (let i = -30; i <= 26; i += 12) ctx.fillRect(i, -8, 6, 16);  // road wheels
  ctx.restore();
}

function reticle(ctx, x, y, hot) {
  ctx.strokeStyle = hot ? '#E4572E' : '#FFC857';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, 16, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 26, y); ctx.lineTo(x - 8, y);
  ctx.moveTo(x + 8, y); ctx.lineTo(x + 26, y);
  ctx.moveTo(x, y - 26); ctx.lineTo(x, y - 8);
  ctx.moveTo(x, y + 8); ctx.lineTo(x, y + 26);
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  ctx.fillRect(x - 1, y - 1, 2, 2);
}

/* Crosshair shared by stages 1-2 */
const cross = { x: W / 2, y: H / 2 - 60 };
function moveCross(dt, minY, maxY) {
  const sp = 430 * dt;
  if (Input.left()) { cross.x -= sp; Input.mouse.active = false; }
  if (Input.right()) { cross.x += sp; Input.mouse.active = false; }
  if (Input.up()) { cross.y -= sp; Input.mouse.active = false; }
  if (Input.down()) { cross.y += sp; Input.mouse.active = false; }
  if (Input.mouse.active) { cross.x = Input.mouse.x; cross.y = Input.mouse.y; }
  cross.x = clamp(cross.x, 30, W - 30);
  cross.y = clamp(cross.y, minY, maxY);
}

/* ------------------------------------------------------------
   STAGE 1 — THE PASSAGE (hidden channel, mines & submarines)
   ------------------------------------------------------------ */
function ThePassage() {
  const HZN = 225;
  const GOAL = 2600;
  const st = {
    t: 0, dist: 0, speed: 160, px: 0, cool: 0,
    obstacles: [], shells: [], torps: [],
    spawnT: 0.6, invuln: 2, done: false
  };

  const obScreen = o => {
    const s = proj(o.z);
    return { s, sx: W / 2 + o.x * s, sy: HZN + 168 * s };
  };

  function hitShip(dmg) {
    st.invuln = 2.2;
    boom(W / 2 + st.px, H - 80, 32, ['#FFC857', '#E4572E', '#9FB4C4', '#FFF1D0']);
    Sfx.bigBoom();
    G.shake = Math.max(G.shake, 14);
    G.flash = 0.6;
    damageFleet(dmg);
  }

  st.update = dt => {
    st.t += dt;
    st.cool -= dt;
    st.invuln = Math.max(0, st.invuln - dt);

    if (Input.left()) st.px -= 300 * dt;
    if (Input.right()) st.px += 300 * dt;
    st.px = clamp(st.px, -260, 260);
    st.speed = clamp(st.speed + (Input.up() ? 80 : Input.down() ? -110 : 0) * dt, 110, 240);
    st.dist += st.speed * dt;

    st.spawnT -= dt;
    if (st.spawnT <= 0 && st.dist < GOAL - 500) {
      st.spawnT = rand(0.55, 1.05);
      const roll = Math.random();
      st.obstacles.push({
        type: roll < 0.58 ? 'mine' : 'scope',
        x: rand(-260, 260), z: 1900,
        drift: rand(-26, 26), fired: false, fireZ: rand(500, 1400)
      });
    }

    for (const o of st.obstacles) {
      o.z -= st.speed * dt;
      if (o.type === 'mine') o.x = clamp(o.x + o.drift * dt, -280, 280);
      if (o.type === 'scope' && !o.fired && o.z < o.fireZ && o.z > 250) {
        o.fired = true;
        Sfx.clank();
        st.torps.push({ x: o.x, z: o.z, dx: (st.px - o.x) / (o.z / (st.speed + 260)) });
      }
      if (o.z <= 10) {
        if (Math.abs(o.x - st.px) < 55 && st.invuln <= 0) hitShip(o.type === 'mine' ? 20 : 10);
        o.gone = true;
      }
    }

    for (const tp of st.torps) {
      tp.z -= (st.speed + 260) * dt;
      tp.x += tp.dx * dt;
      if (tp.z <= 10) {
        if (Math.abs(tp.x - st.px) < 48 && st.invuln <= 0) hitShip(15);
        tp.gone = true;
      }
    }

    if (Input.fireHeld() && st.cool <= 0) {
      st.cool = 0.5;
      Sfx.cannon();
      st.shells.push({ x: st.px, z: 40 });
    }
    for (const s of st.shells) {
      s.z += (st.speed + 700) * dt;
      for (const o of st.obstacles) {
        if (!o.gone && Math.abs(o.z - s.z) < 70 && Math.abs(o.x - s.x) < 50) {
          o.gone = true; s.gone = true;
          const p = obScreen(o);
          boom(p.sx, p.sy, 18 * Math.max(0.5, p.s * 2), o.type === 'mine'
            ? undefined : ['#9FB4C4', '#D8E4EC', '#5E7E96', '#FFC857']);
          Sfx.boom();
          addScore(o.type === 'scope' ? 150 : 50, p.sx, p.sy - 24);
          break;
        }
      }
      if (!s.gone) {
        for (const tp of st.torps) {
          if (!tp.gone && Math.abs(tp.z - s.z) < 70 && Math.abs(tp.x - s.x) < 45) {
            tp.gone = true; s.gone = true;
            const sc = proj(tp.z);
            boom(W / 2 + tp.x * sc, HZN + 168 * sc, 14, ['#9FB4C4', '#D8E4EC', '#FFF1D0']);
            Sfx.boom();
            addScore(75, W / 2 + tp.x * sc, HZN + 168 * sc - 20);
            break;
          }
        }
      }
      if (s.z > 2000) s.gone = true;
    }

    st.obstacles = st.obstacles.filter(o => !o.gone);
    st.torps = st.torps.filter(t => !t.gone);
    st.shells = st.shells.filter(s => !s.gone);

    if (st.dist >= GOAL && !st.done) {
      st.done = true;
      stageClear('The convoy is through the passage');
    }
  };

  st.draw = ctx => {
    skyGradient(ctx, HZN, '#20405C', '#7E9BB0');

    // channel water with perspective wave bands scrolling by distance
    const g = ctx.createLinearGradient(0, HZN, 0, H);
    g.addColorStop(0, '#1B3A52');
    g.addColorStop(1, '#0E2234');
    ctx.fillStyle = g;
    ctx.fillRect(0, HZN, W, H - HZN);
    for (let i = 0; i < 24; i++) {
      const worldZ = ((i * 100) - (st.dist % 100));
      if (worldZ < 0) continue;
      const s = proj(worldZ);
      const y = HZN + 168 * s;
      ctx.fillStyle = Math.floor((st.dist + worldZ) / 100) % 2 === 0
        ? 'rgba(159,180,196,0.10)' : 'rgba(14,34,52,0.22)';
      ctx.fillRect(0, y, W, Math.max(1, 7 * s * 3));
    }

    // headland cliffs converging on the vanishing point
    ctx.fillStyle = '#232A31';
    ctx.beginPath();
    ctx.moveTo(0, H); ctx.lineTo(96, H); ctx.lineTo(W / 2 - 56, HZN); ctx.lineTo(0, HZN - 52);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(W, H); ctx.lineTo(W - 96, H); ctx.lineTo(W / 2 + 56, HZN); ctx.lineTo(W, HZN - 52);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#2E363E';                                     // ridge highlights
    ctx.beginPath();
    ctx.moveTo(0, HZN - 52); ctx.lineTo(W / 2 - 56, HZN); ctx.lineTo(W / 2 - 120, HZN + 26); ctx.lineTo(0, HZN - 20);
    ctx.closePath(); ctx.fill();
    ctx.beginPath();
    ctx.moveTo(W, HZN - 52); ctx.lineTo(W / 2 + 56, HZN); ctx.lineTo(W / 2 + 120, HZN + 26); ctx.lineTo(W, HZN - 20);
    ctx.closePath(); ctx.fill();

    // obstacles far-to-near
    [...st.obstacles].sort((a, b) => b.z - a.z).forEach(o => {
      const p = obScreen(o);
      const bob = Math.sin(st.t * 2.4 + o.x) * 3 * p.s;
      if (o.type === 'mine') {
        const r = 13 * p.s * 2;
        ctx.fillStyle = '#1B222A';
        ctx.beginPath(); ctx.arc(p.sx, p.sy + bob, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#E4572E';
        for (let a = 0; a < 6; a++) {
          const ang = a / 6 * Math.PI * 2 + st.t * 0.8;
          ctx.fillRect(p.sx + Math.cos(ang) * (r + 3) - 2, p.sy + bob + Math.sin(ang) * (r + 3) - 2, 4, 4);
        }
        ctx.strokeStyle = 'rgba(216,228,236,0.35)';                // waterline ring
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(p.sx, p.sy + bob + r * 0.5, r * 1.5, r * 0.4, 0, 0, Math.PI * 2); ctx.stroke();
      } else {
        const hgt = 30 * p.s * 2;
        ctx.strokeStyle = 'rgba(216,228,236,0.5)';                 // periscope wake
        ctx.lineWidth = Math.max(1, 3 * p.s);
        ctx.beginPath();
        ctx.moveTo(p.sx - 22 * p.s * 2, p.sy + 8 * p.s);
        ctx.lineTo(p.sx, p.sy);
        ctx.lineTo(p.sx + 22 * p.s * 2, p.sy + 8 * p.s);
        ctx.stroke();
        ctx.fillStyle = '#22282E';
        ctx.fillRect(p.sx - 3 * p.s * 2, p.sy - hgt, 6 * p.s * 2, hgt);
        ctx.fillRect(p.sx - 3 * p.s * 2, p.sy - hgt, 14 * p.s * 2, 7 * p.s * 2);
        if (o.fired) {                                             // scope glint after firing
          ctx.fillStyle = '#E4572E';
          ctx.fillRect(p.sx + 8 * p.s * 2, p.sy - hgt + 1.5 * p.s * 2, 4 * p.s * 2, 4 * p.s * 2);
        }
      }
    });

    // torpedoes: foam streak running at the ship
    for (const tp of st.torps) {
      const s = proj(tp.z);
      const sx = W / 2 + tp.x * s, sy = HZN + 168 * s;
      ctx.strokeStyle = 'rgba(237,230,210,0.85)';
      ctx.lineWidth = Math.max(1.5, 4 * s);
      ctx.beginPath();
      ctx.moveTo(sx - tp.dx * 0.06 * s, sy - 26 * s);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.fillStyle = '#FFF1D0';
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(2, 4.5 * s), 0, Math.PI * 2); ctx.fill();
    }

    // deck-gun shells
    ctx.fillStyle = '#FFC857';
    for (const s of st.shells) {
      const sc = proj(s.z);
      ctx.beginPath();
      ctx.arc(W / 2 + s.x * sc, HZN + 168 * sc - 14 * sc, Math.max(1.6, 5 * sc), 0, Math.PI * 2);
      ctx.fill();
    }

    // player ship, seen from astern
    if (st.invuln <= 0 || Math.floor(st.t * 10) % 2 === 0) {
      const sx = W / 2 + st.px, sy = H - 58;
      const tilt = clamp((Input.left() ? -1 : 0) + (Input.right() ? 1 : 0), -1, 1) * 0.06;
      ctx.strokeStyle = 'rgba(216,228,236,0.4)';                   // wake
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sx - 64, H); ctx.lineTo(sx - 34, sy + 16);
      ctx.moveTo(sx + 64, H); ctx.lineTo(sx + 34, sy + 16);
      ctx.stroke();
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(tilt);
      ctx.fillStyle = '#3A424A';                                   // hull (stern)
      ctx.beginPath();
      ctx.moveTo(-56, 16); ctx.lineTo(56, 16); ctx.lineTo(44, -14); ctx.lineTo(-44, -14);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#4A525C';
      ctx.fillRect(-30, -40, 60, 28);                              // superstructure
      ctx.fillStyle = '#2A323A';
      ctx.fillRect(-8, -64, 16, 24);                               // funnel
      ctx.fillStyle = '#5E6E76';
      ctx.fillRect(-2, -84, 4, 22);                                // mast
      ctx.fillStyle = '#E4572E';
      ctx.fillRect(-30, -38, 60, 4);                               // bridge stripe
      ctx.restore();
    }

    // progress strip
    const prog = clamp(st.dist / GOAL, 0, 1);
    ctx.fillStyle = 'rgba(11,21,32,0.65)';
    ctx.fillRect(W / 2 - 180, 18, 360, 14);
    ctx.fillStyle = '#FFC857';
    ctx.fillRect(W / 2 - 178, 20, 356 * prog, 10);
    ctx.strokeStyle = '#2C4258';
    ctx.strokeRect(W / 2 - 180.5, 17.5, 361, 15);

    hudLine(ctx, `PASSAGE ${Math.floor(prog * 100)}% · SPEED ${Math.floor(st.speed / 6)} KN`);
  };

  return st;
}

/* ------------------------------------------------------------
   STAGE 2 — AIR RAID (anti-aircraft battery)
   ------------------------------------------------------------ */
function AirRaid() {
  const HZN = 250;
  const st = {
    t: 0, planes: [], spawned: 0, total: 14, spawnT: 0.8,
    cool: 0, kills: 0, muzzle: 0, done: false
  };

  st.update = dt => {
    st.t += dt;
    st.cool -= dt;
    st.muzzle = Math.max(0, st.muzzle - dt * 6);
    moveCross(dt, 30, HZN + 60);

    if (st.spawned < st.total) {
      st.spawnT -= dt;
      if (st.spawnT <= 0) {
        st.spawnT = rand(0.9, 1.7) - st.spawned * 0.03;
        st.spawned++;
        st.planes.push({
          x: rand(-520, 520), alt: rand(70, 230), z: 1900,
          vz: -(200 + rand(0, 130) + st.spawned * 6),
          ph: rand(0, 6), amp: rand(30, 90)
        });
      }
    }

    for (const p of st.planes) {
      p.z += p.vz * dt;
      p.ph += dt * 2;
      p.x += Math.sin(p.ph) * p.amp * dt;
      if (p.z <= 40) {
        p.gone = true;
        damageFleet(9);
        Sfx.alarm();
        G.flash = 0.5;
        boom(rand(200, W - 200), H - rand(30, 90), 22);
      }
    }
    st.planes = st.planes.filter(p => !p.gone);

    if (Input.fireHeld() && st.cool <= 0) {
      st.cool = 0.3;
      st.muzzle = 1;
      Sfx.shoot();
      // nearest plane under the reticle wins
      let best = null, bestZ = Infinity;
      for (const p of st.planes) {
        const s = proj(p.z);
        const sx = W / 2 + p.x * s;
        const sy = HZN - p.alt * s;
        const r = Math.max(15, 66 * s);
        const d = Math.hypot(cross.x - sx, cross.y - sy);
        if (d < r && p.z < bestZ) { best = p; bestZ = p.z; }
      }
      if (best) {
        best.gone = true;
        st.kills++;
        const s = proj(best.z);
        boom(W / 2 + best.x * s, HZN - best.alt * s, 26 * Math.max(0.5, s * 2));
        Sfx.boom();
        addScore(100, cross.x, cross.y - 30);
      }
    }

    if (st.spawned >= st.total && st.planes.length === 0 && !st.done) {
      st.done = true;
      stageClear(`${st.kills} of ${st.total} raiders splashed`);
    }
  };

  st.draw = ctx => {
    skyGradient(ctx, HZN, '#1E3A54', '#C97B4A');
    // drifting cloud banks
    ctx.fillStyle = 'rgba(237,230,210,0.10)';
    for (let i = 0; i < 4; i++) {
      const cx = ((st.t * (8 + i * 5) + i * 300) % (W + 300)) - 150;
      ctx.fillRect(cx, 40 + i * 42, 190 + i * 30, 14);
    }
    sea(ctx, HZN, st.t);

    // friendly fleet silhouettes on the waterline
    ctx.fillStyle = '#0E1B28';
    for (const fx of [140, 430, 760]) {
      ctx.fillRect(fx - 60, HZN + 46, 120, 12);
      ctx.fillRect(fx - 18, HZN + 30, 36, 16);
      ctx.fillRect(fx - 4, HZN + 20, 8, 10);
    }

    // planes, far first
    [...st.planes].sort((a, b) => b.z - a.z).forEach(p => {
      const s = proj(p.z);
      drawPlane(ctx, W / 2 + p.x * s, HZN - p.alt * s, Math.max(0.1, s * 1.5), Math.cos(p.ph));
    });

    // AA gun mounts + tracer fire
    ctx.fillStyle = '#101820';
    ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(180, H); ctx.lineTo(60, H - 70); ctx.lineTo(0, H - 60); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(W, H); ctx.lineTo(W - 180, H); ctx.lineTo(W - 60, H - 70); ctx.lineTo(W, H - 60); ctx.closePath(); ctx.fill();
    if (st.muzzle > 0) {
      ctx.strokeStyle = `rgba(255,200,87,${st.muzzle * 0.9})`;
      ctx.lineWidth = 2.5;
      for (const gx of [70, W - 70]) {
        ctx.beginPath();
        ctx.moveTo(gx, H - 62);
        ctx.lineTo(cross.x + rand(-4, 4), cross.y + rand(-4, 4));
        ctx.stroke();
      }
      ctx.fillStyle = '#FFF1D0';
      ctx.fillRect(cross.x - 3, cross.y - 3, 6, 6);
    }

    reticle(ctx, cross.x, cross.y, st.cool > 0.15);
    hudLine(ctx, `RAIDERS ${st.planes.length} AIRBORNE · ${st.total - st.spawned} INBOUND`);
  };

  return st;
}

/* ------------------------------------------------------------
   STAGE 3 — NAVAL DUEL (main battery vs the blockade line)
   ------------------------------------------------------------ */
function NavalDuel() {
  const HZN = 240;
  const st = {
    t: 0, ships: [], shells: [], incoming: [], cool: 0,
    fireT: 2.6, sunk: 0, done: false
  };
  for (let i = 0; i < 6; i++) {
    st.ships.push({
      x: rand(-620, 620), z: 420 + i * 190,
      vx: (Math.random() < 0.5 ? -1 : 1) * rand(34, 78),
      hp: 2
    });
  }

  const shipScreen = sh => {
    const s = proj(sh.z);
    return { s, sx: W / 2 + sh.x * s, sy: HZN + 158 * s };
  };

  st.update = dt => {
    st.t += dt;
    st.cool -= dt;
    moveCross(dt, HZN - 30, H - 130);

    for (const sh of st.ships) {
      sh.x += sh.vx * dt;
      if (Math.abs(sh.x) > 680) sh.vx *= -1;
    }

    // player shells: land where the reticle pointed at fire time
    if (Input.fireHeld() && st.cool <= 0) {
      st.cool = 0.85;
      Sfx.cannon();
      G.shake = Math.max(G.shake, 5);
      st.shells.push({ tx: cross.x, ty: cross.y, t: 0, dur: 0.9 });
    }
    for (const s of st.shells) {
      s.t += dt;
      if (s.t >= s.dur && !s.hitDone) {
        s.hitDone = true;
        let struck = null;
        for (const sh of st.ships) {
          const p = shipScreen(sh);
          if (Math.abs(s.tx - p.sx) < 100 * p.s && Math.abs(s.ty - p.sy) < 40 * p.s + 12) { struck = sh; break; }
        }
        if (struck) {
          struck.hp--;
          const p = shipScreen(struck);
          boom(s.tx, s.ty, 20 * Math.max(0.6, p.s * 2));
          Sfx.boom();
          if (struck.hp <= 0) {
            struck.gone = true;
            st.sunk++;
            boom(p.sx, p.sy, 34 * Math.max(0.7, p.s * 2), ['#FFC857', '#E4572E', '#FFF1D0', '#233']);
            Sfx.bigBoom();
            addScore(250, p.sx, p.sy - 30);
          } else {
            addScore(50, s.tx, s.ty - 20);
          }
        } else {
          // splash
          boom(s.tx, s.ty, 12, ['#9FB4C4', '#D8E4EC', '#5E7E96']);
          Sfx.clank();
        }
      }
    }
    st.shells = st.shells.filter(s => s.t < s.dur + 0.1);
    st.ships = st.ships.filter(s => !s.gone);

    // enemy counter-battery fire
    st.fireT -= dt;
    if (st.fireT <= 0 && st.ships.length) {
      st.fireT = rand(1.9, 3.2) - st.sunk * 0.15;
      const sh = st.ships[Math.floor(Math.random() * st.ships.length)];
      const p = shipScreen(sh);
      st.incoming.push({ sx: p.sx, sy: p.sy, t: 0, dur: 1.5 });
      boom(p.sx - 60 * p.s, p.sy - 10 * p.s, 6, ['#FFC857', '#FFF1D0']);
    }
    for (const inc of st.incoming) {
      inc.t += dt;
      if (inc.t >= inc.dur && !inc.hitDone) {
        inc.hitDone = true;
        damageFleet(8);
        G.flash = 0.6;
        G.shake = Math.max(G.shake, 10);
        boom(rand(180, W - 180), H - rand(20, 80), 26);
        Sfx.bigBoom();
      }
    }
    st.incoming = st.incoming.filter(i => i.t < i.dur + 0.1);

    if (!st.ships.length && !st.done) {
      st.done = true;
      stageClear('Blockade line destroyed — the strait is open');
    }
  };

  st.draw = ctx => {
    skyGradient(ctx, HZN, '#152C42', '#5E7E96');
    sea(ctx, HZN, st.t);

    [...st.ships].sort((a, b) => b.z - a.z).forEach(sh => {
      const p = shipScreen(sh);
      drawEnemyShip(ctx, p.sx, p.sy, p.s, sh.hp);
    });

    // incoming shells grow towards the camera
    for (const inc of st.incoming) {
      const k = inc.t / inc.dur;
      const x = lerp(inc.sx, W / 2 + Math.sin(inc.sx) * 140, k);
      const y = lerp(inc.sy, H - 50, k * k);
      const r = lerp(1.5, 9, k);
      ctx.fillStyle = '#1B222A';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(228,87,46,0.6)';
      ctx.beginPath(); ctx.arc(x, y - r * 1.6, r * 0.6, 0, Math.PI * 2); ctx.fill();
    }

    // your outbound shells arc away and shrink
    for (const s of st.shells) {
      const k = s.t / s.dur;
      const x = lerp(W / 2, s.tx, k);
      const y = lerp(H - 60, s.ty, k) - Math.sin(Math.PI * k) * 130;
      const r = lerp(6, 1.6, k);
      ctx.fillStyle = '#FFF1D0';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }

    // fore deck + main battery
    ctx.fillStyle = '#101820';
    ctx.beginPath();
    ctx.moveTo(0, H); ctx.lineTo(W, H);
    ctx.lineTo(W - 250, H - 46); ctx.lineTo(250, H - 46);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#1A2632';
    const bx = clamp(cross.x, W / 2 - 140, W / 2 + 140);
    ctx.save();
    ctx.translate(W / 2, H - 20);
    ctx.rotate(Math.atan2(cross.y - (H - 20), bx - W / 2) + Math.PI / 2);
    ctx.fillRect(-9, -86, 18, 86);
    ctx.restore();
    ctx.fillRect(W / 2 - 46, H - 46, 92, 46);

    if (st.incoming.some(i => i.t > i.dur * 0.55 && !i.hitDone) && Math.floor(st.t * 6) % 2 === 0) {
      ctx.fillStyle = '#E4572E';
      ctx.font = '700 20px "IBM Plex Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('!! INCOMING !!', W / 2, H - 84);
    }

    reticle(ctx, cross.x, cross.y, st.cool > 0.3);
    hudLine(ctx, `ENEMY SHIPS ${st.ships.length} · SUNK ${st.sunk}`);
  };

  return st;
}

/* ------------------------------------------------------------
   STAGE 4 — BEACH RUN (pseudo-3D tank drive)
   ------------------------------------------------------------ */
function BeachRun() {
  const HZN = 215;
  const GOAL = 2400;
  const st = {
    t: 0, dist: 0, speed: 170, px: 0, cool: 0,
    obstacles: [], shells: [], bullets: [],
    spawnT: 0.4, invuln: 2, done: false
  };

  const obScreen = o => {
    const s = proj(o.z);
    return { s, sx: W / 2 + o.x * s, sy: HZN + 172 * s };
  };

  st.update = dt => {
    st.t += dt;
    st.cool -= dt;
    st.invuln = Math.max(0, st.invuln - dt);

    if (Input.left()) st.px -= 330 * dt;
    if (Input.right()) st.px += 330 * dt;
    st.px = clamp(st.px, -310, 310);
    st.speed = clamp(st.speed + (Input.up() ? 90 : Input.down() ? -120 : 0) * dt, 110, 260);
    st.dist += st.speed * dt;

    // spawn field obstacles ahead
    st.spawnT -= dt;
    if (st.spawnT <= 0 && st.dist < GOAL - 500) {
      st.spawnT = rand(0.5, 1.0);
      const roll = Math.random();
      st.obstacles.push({
        type: roll < 0.42 ? 'mine' : roll < 0.72 ? 'hedgehog' : 'nest',
        x: rand(-320, 320), z: 1900, fireT: rand(0.6, 1.4)
      });
    }

    for (const o of st.obstacles) {
      o.z -= st.speed * dt;
      if (o.type === 'nest' && o.z < 1500 && o.z > 150) {
        o.fireT -= dt;
        if (o.fireT <= 0) {
          o.fireT = rand(1.3, 2.1);
          st.bullets.push({ x: o.x, z: o.z, dx: (st.px - o.x) / (o.z / (st.speed + 320)) });
        }
      }
      if (o.z <= 10) {
        if (Math.abs(o.x - st.px) < 58 && st.invuln <= 0) hitPlayer();
        o.gone = true;
      }
    }

    for (const b of st.bullets) {
      b.z -= (st.speed + 320) * dt;
      b.x += b.dx * dt;
      if (b.z <= 10) {
        if (Math.abs(b.x - st.px) < 42 && st.invuln <= 0) hitPlayer();
        b.gone = true;
      }
    }

    if (Input.fireHeld() && st.cool <= 0) {
      st.cool = 0.55;
      Sfx.cannon();
      st.shells.push({ x: st.px, z: 30 });
    }
    for (const s of st.shells) {
      s.z += (st.speed + 760) * dt;
      for (const o of st.obstacles) {
        if (!o.gone && Math.abs(o.z - s.z) < 70 && Math.abs(o.x - s.x) < 52) {
          o.gone = true; s.gone = true;
          const p = obScreen(o);
          boom(p.sx, p.sy, 20 * Math.max(0.5, p.s * 2));
          Sfx.boom();
          addScore(o.type === 'nest' ? 150 : o.type === 'mine' ? 50 : 75, p.sx, p.sy - 24);
          break;
        }
      }
      if (s.z > 2000) s.gone = true;
    }

    st.obstacles = st.obstacles.filter(o => !o.gone);
    st.bullets = st.bullets.filter(b => !b.gone);
    st.shells = st.shells.filter(s => !s.gone);

    if (st.dist >= GOAL && !st.done) {
      st.done = true;
      stageClear('Armour has reached the fortress wall');
    }
  };

  function hitPlayer() {
    st.invuln = 2.2;
    boom(W / 2 + st.px, H - 88, 34);
    Sfx.bigBoom();
    G.shake = Math.max(G.shake, 14);
    G.flash = 0.6;
    loseTank();
  }

  st.draw = ctx => {
    skyGradient(ctx, HZN, '#2C4A66', '#A8B9C4');

    // distant fortress rises as you close in
    const prog = st.dist / GOAL;
    const fs = 0.25 + prog * 0.9;
    ctx.fillStyle = '#26303A';
    const fw = 340 * fs, fh = 66 * fs;
    ctx.fillRect(W / 2 - fw / 2, HZN - fh, fw, fh);
    ctx.fillRect(W / 2 - fw / 2 - 26 * fs, HZN - fh * 1.4, 40 * fs, fh * 1.4);
    ctx.fillRect(W / 2 + fw / 2 - 14 * fs, HZN - fh * 1.4, 40 * fs, fh * 1.4);

    // sand plane with perspective bands scrolling by distance
    ctx.fillStyle = '#C9B87E';
    ctx.fillRect(0, HZN, W, H - HZN);
    for (let i = 0; i < 26; i++) {
      const worldZ = ((i * 90) - (st.dist % 90));
      if (worldZ < 0) continue;
      const s = proj(worldZ);
      const y = HZN + 172 * s;
      const band = Math.floor((st.dist + worldZ) / 90) % 2 === 0;
      ctx.fillStyle = band ? 'rgba(139,132,94,0.24)' : 'rgba(216,199,147,0.14)';
      ctx.fillRect(0, y, W, Math.max(1, 8 * s * 3));
    }
    // surf on the left edge
    ctx.fillStyle = 'rgba(94,126,150,0.5)';
    ctx.beginPath();
    ctx.moveTo(0, HZN);
    ctx.lineTo(60, HZN);
    ctx.lineTo(0, H);
    ctx.closePath(); ctx.fill();

    // obstacles far-to-near
    [...st.obstacles].sort((a, b) => b.z - a.z).forEach(o => {
      const p = obScreen(o);
      if (o.type === 'mine') {
        ctx.fillStyle = '#22282E';
        ctx.beginPath(); ctx.arc(p.sx, p.sy, 14 * p.s * 2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#E4572E';
        for (let a = 0; a < 6; a++) {
          const ang = a / 6 * Math.PI * 2 + st.t;
          ctx.fillRect(p.sx + Math.cos(ang) * 15 * p.s * 2 - 2, p.sy + Math.sin(ang) * 15 * p.s * 2 - 2, 4, 4);
        }
      } else if (o.type === 'hedgehog') {
        ctx.strokeStyle = '#3A424A';
        ctx.lineWidth = Math.max(2, 7 * p.s);
        const r = 26 * p.s * 2;
        ctx.beginPath();
        ctx.moveTo(p.sx - r, p.sy + r * 0.5); ctx.lineTo(p.sx + r, p.sy - r * 0.5);
        ctx.moveTo(p.sx + r, p.sy + r * 0.5); ctx.lineTo(p.sx - r, p.sy - r * 0.5);
        ctx.moveTo(p.sx, p.sy + r * 0.6); ctx.lineTo(p.sx, p.sy - r * 0.7);
        ctx.stroke();
      } else {
        const r = 30 * p.s * 2;
        ctx.fillStyle = '#6B6448';
        ctx.beginPath(); ctx.arc(p.sx, p.sy, r, Math.PI, 0); ctx.fill();
        ctx.fillStyle = '#1B222A';
        ctx.fillRect(p.sx - r * 0.3, p.sy - r * 0.55, r * 0.6, r * 0.3);
      }
    });

    // enemy bullets
    ctx.fillStyle = '#FFF1D0';
    for (const b of st.bullets) {
      const s = proj(b.z);
      ctx.fillRect(W / 2 + b.x * s - 2.5, HZN + 172 * s - 8 * s - 2.5, 5, 5);
    }

    // your shells
    ctx.fillStyle = '#FFC857';
    for (const s of st.shells) {
      const sc = proj(s.z);
      ctx.beginPath();
      ctx.arc(W / 2 + s.x * sc, HZN + 172 * sc - 16 * sc, Math.max(1.6, 5 * sc), 0, Math.PI * 2);
      ctx.fill();
    }

    // player tank
    if (st.invuln <= 0 || Math.floor(st.t * 10) % 2 === 0) {
      drawTank(ctx, W / 2 + st.px, H - 62, 1.35);
    }

    // progress strip
    ctx.fillStyle = 'rgba(11,21,32,0.65)';
    ctx.fillRect(W / 2 - 180, 18, 360, 14);
    ctx.fillStyle = '#FFC857';
    ctx.fillRect(W / 2 - 178, 20, 356 * clamp(prog, 0, 1), 10);
    ctx.strokeStyle = '#2C4258';
    ctx.strokeRect(W / 2 - 180.5, 17.5, 361, 15);

    hudLine(ctx, `ADVANCE ${Math.floor(clamp(prog, 0, 1) * 100)}% · SPEED ${Math.floor(st.speed)} KPH`);
  };

  return st;
}

/* ------------------------------------------------------------
   STAGE 5 — THE FORTRESS (timed gun-port duel)
   ------------------------------------------------------------ */
function Fortress() {
  const WALL_Y = 300;
  const st = {
    t: 0, px: 0, cool: 0, shell: null,
    ports: [-300, -150, 0, 150, 300].map(x => ({ x, alive: true, open: false, aimT: 0, closeT: 0 })),
    cycleT: 1.6, incoming: [], invuln: 2, winT: -1, done: false
  };

  const portSX = p => W / 2 + p.x;

  st.update = dt => {
    st.t += dt;
    st.cool -= dt;
    st.invuln = Math.max(0, st.invuln - dt);

    if (st.winT >= 0) {                       // victory pyrotechnics
      st.winT += dt;
      if (Math.random() < 0.25) {
        boom(rand(W / 2 - 320, W / 2 + 320), rand(180, WALL_Y), rand(14, 30));
        if (Math.random() < 0.3) Sfx.boom();
      }
      if (st.winT > 2.4 && !st.done) { st.done = true; victory(); }
      updateShell(dt);
      return;
    }

    if (Input.left()) st.px -= 340 * dt;
    if (Input.right()) st.px += 340 * dt;
    st.px = clamp(st.px, -370, 370);

    // gun-port firing cycle
    st.cycleT -= dt;
    const alive = st.ports.filter(p => p.alive);
    if (st.cycleT <= 0 && alive.length) {
      st.cycleT = rand(2.0, 2.9) - (5 - alive.length) * 0.18;
      const p = alive[Math.floor(Math.random() * alive.length)];
      if (!p.open) { p.open = true; p.aimT = 1.3; }
    }
    for (const p of st.ports) {
      if (!p.open) continue;
      if (p.aimT > 0) {
        p.aimT -= dt;
        if (p.aimT <= 0) {
          st.incoming.push({ sx: portSX(p), tx: W / 2 + st.px, t: 0, dur: 1.0 });
          Sfx.cannon();
          p.closeT = 0.55;
        }
      } else {
        p.closeT -= dt;
        if (p.closeT <= 0) p.open = false;
      }
    }

    for (const inc of st.incoming) {
      inc.t += dt;
      if (inc.t >= inc.dur && !inc.hitDone) {
        inc.hitDone = true;
        boom(inc.tx, H - 70, 24);
        Sfx.boom();
        G.shake = Math.max(G.shake, 8);
        if (Math.abs(inc.tx - (W / 2 + st.px)) < 60 && st.invuln <= 0) {
          st.invuln = 2.2;
          G.flash = 0.6;
          Sfx.bigBoom();
          loseTank();
        }
      }
    }
    st.incoming = st.incoming.filter(i => i.t < i.dur + 0.1);

    // player fire — one shell in the air at a time, like the original
    if (Input.fireHeld() && st.cool <= 0 && !st.shell) {
      st.cool = 0.25;
      Sfx.cannon();
      st.shell = { x: W / 2 + st.px, y: H - 96 };
    }
    updateShell(dt);

    if (!st.ports.some(p => p.alive) && st.winT < 0) {
      st.winT = 0;
      Sfx.bigBoom();
      boom(W / 2, 230, 60);
      G.shake = 18;
    }
  };

  function updateShell(dt) {
    if (!st.shell) return;
    st.shell.y -= 640 * dt;
    if (st.shell.y <= WALL_Y - 24) {
      let struck = null;
      for (const p of st.ports) {
        if (p.alive && Math.abs(st.shell.x - portSX(p)) < 36) { struck = p; break; }
      }
      if (struck && struck.open) {
        struck.alive = false; struck.open = false;
        boom(portSX(struck), WALL_Y - 30, 30);
        Sfx.bigBoom();
        addScore(400, portSX(struck), WALL_Y - 60);
      } else if (struck) {
        boom(st.shell.x, WALL_Y - 20, 8, ['#8B845E', '#C9B87E', '#6B6448']);
        Sfx.clank();
        floatText(st.shell.x, WALL_Y - 44, 'ARMOURED', '#EDE6D2');
      } else {
        boom(st.shell.x, WALL_Y - 40, 8, ['#8B845E', '#C9B87E']);
        Sfx.clank();
      }
      st.shell = null;
    }
  }

  st.draw = ctx => {
    skyGradient(ctx, 190, '#152435', '#8F5A38');

    // fortress wall
    ctx.fillStyle = '#3E4650';
    ctx.fillRect(60, 170, W - 120, WALL_Y - 170 + 20);
    ctx.fillStyle = '#333B44';
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 16; c++) {
        const off = r % 2 ? 26 : 0;
        ctx.fillRect(64 + c * 54 + off, 174 + r * 30, 50, 26);
      }
    }
    // crenellations, towers, gate
    ctx.fillStyle = '#2A323A';
    for (let x = 60; x < W - 60; x += 40) ctx.fillRect(x, 156, 24, 16);
    ctx.fillRect(28, 130, 70, WALL_Y - 110);
    ctx.fillRect(W - 98, 130, 70, WALL_Y - 110);
    ctx.fillStyle = '#1B222A';
    ctx.fillRect(W / 2 - 44, WALL_Y - 62, 88, 82);
    // flag (falls on victory)
    const flagDrop = st.winT >= 0 ? Math.min(1, st.winT / 1.4) * 60 : 0;
    ctx.fillStyle = '#4E4934';
    ctx.fillRect(W / 2 - 2, 66 + flagDrop, 4, 70);
    ctx.fillStyle = st.winT >= 0 ? '#6B6448' : '#E4572E';
    ctx.fillRect(W / 2 + 2, 70 + flagDrop, 46, 26);

    // gun ports
    for (const p of st.ports) {
      const sx = portSX(p);
      if (!p.alive) {
        ctx.fillStyle = '#14181D';
        ctx.fillRect(sx - 30, WALL_Y - 52, 60, 44);
        ctx.fillStyle = 'rgba(228,87,46,0.35)';
        ctx.fillRect(sx - 20, WALL_Y - 44, 40, 28);
        continue;
      }
      ctx.fillStyle = '#22282E';
      ctx.fillRect(sx - 30, WALL_Y - 52, 60, 44);
      if (p.open) {
        ctx.fillStyle = '#0A0E12';
        ctx.fillRect(sx - 24, WALL_Y - 46, 48, 32);
        // barrel tracks the player while aiming
        ctx.save();
        ctx.translate(sx, WALL_Y - 30);
        ctx.rotate(Math.atan2((H - 80) - (WALL_Y - 30), (W / 2 + st.px) - sx) - Math.PI / 2);
        ctx.fillStyle = '#3A424A';
        ctx.fillRect(-4, 0, 8, 30);
        ctx.restore();
        const warm = p.aimT > 0 ? 1 - p.aimT / 1.3 : 1;
        ctx.fillStyle = `rgba(228,87,46,${0.25 + warm * 0.55})`;
        ctx.fillRect(sx - 24, WALL_Y - 46, 48, 4);
      } else {
        ctx.fillStyle = '#4A525C';                       // armoured hatch
        ctx.fillRect(sx - 24, WALL_Y - 46, 48, 32);
        ctx.strokeStyle = '#2A323A';
        ctx.strokeRect(sx - 24.5, WALL_Y - 46.5, 49, 33);
      }
    }

    // fortress apron / ground
    ctx.fillStyle = '#B8A878';
    ctx.fillRect(0, WALL_Y + 20, W, H - WALL_Y - 20);
    ctx.fillStyle = 'rgba(107,100,72,0.3)';
    for (let i = 0; i < 8; i++) {
      const y = WALL_Y + 34 + i * i * 4.2;
      ctx.fillRect(0, y, W, 3 + i);
    }

    // incoming fortress shells
    for (const inc of st.incoming) {
      const k = inc.t / inc.dur;
      const x = lerp(inc.sx, inc.tx, k);
      const y = lerp(WALL_Y - 30, H - 74, k * k);
      ctx.fillStyle = '#1B222A';
      ctx.beginPath(); ctx.arc(x, y, lerp(3, 8, k), 0, Math.PI * 2); ctx.fill();
      // landing marker
      ctx.fillStyle = `rgba(228,87,46,${0.25 + k * 0.5})`;
      ctx.fillRect(inc.tx - 26, H - 58, 52, 3);
    }

    // player shell
    if (st.shell) {
      ctx.fillStyle = '#FFC857';
      ctx.fillRect(st.shell.x - 3, st.shell.y - 10, 6, 14);
    }

    // player tank
    if (st.invuln <= 0 || Math.floor(st.t * 10) % 2 === 0) {
      drawTank(ctx, W / 2 + st.px, H - 58, 1.5);
    }

    const left = st.ports.filter(p => p.alive).length;
    hudLine(ctx, st.winT >= 0 ? 'FORTRESS FALLING' : `GUN PORTS REMAINING ${left} · HIT THEM WHILE OPEN`);
  };

  return st;
}

/* ------------------------------------------------------------
   Stage registry & briefings
   ------------------------------------------------------------ */
const STAGES = [
  {
    name: 'THE PASSAGE', make: ThePassage, lives: 'fleet',
    brief: 'The chart shows a hidden passage through the headlands — mined, and patrolled by enemy submarines. Thread the convoy through: steer around the drifting mines, shell what you cannot avoid, and watch for periscopes. A white wake means a torpedo is running.',
    controls: '<b>← →</b> steer · <b>↑ ↓</b> speed · <b>Space / click</b> deck gun'
  },
  {
    name: 'AIR RAID', make: AirRaid, lives: 'fleet',
    brief: 'Enemy dive-bombers are inbound over the task force. Man the anti-aircraft battery and splash every raider before it completes its run — each plane that gets through hurts the fleet.',
    controls: '<b>Mouse / arrows</b> aim the reticle · <b>Click / Space</b> fire'
  },
  {
    name: 'NAVAL DUEL', make: NavalDuel, lives: 'fleet',
    brief: 'The blockade line holds the strait: six enemy ships, guns trained on our transports. Walk your main-battery fire onto each silhouette — shells take a second to arrive, so lead moving targets. They shoot back.',
    controls: '<b>Mouse / arrows</b> aim · <b>Click / Space</b> fire the main battery'
  },
  {
    name: 'BEACH RUN', make: BeachRun, lives: 'tanks',
    brief: 'Armour is ashore. Push your tank up the beach to the fortress wall through mines, anti-tank hedgehogs and machine-gun nests. Steer around what you cannot destroy, and shell what you can.',
    controls: '<b>← →</b> steer · <b>↑ ↓</b> throttle · <b>Space / click</b> fire the cannon'
  },
  {
    name: 'THE FORTRESS', make: Fortress, lives: 'tanks',
    brief: 'The stronghold of Kuhn‑Lin. Its five gun ports open one at a time, track your tank, and fire. A port is only vulnerable while its hatch is open — time your shot, then move before the return shell lands.',
    controls: '<b>← →</b> move the tank · <b>Space / click</b> fire (one shell airborne at a time)'
  }
];

/* ------------------------------------------------------------
   Game state, HUD, modals
   ------------------------------------------------------------ */
const G = {
  state: 'menu',            // menu | brief | play | pause | over
  stageIdx: 0,
  stage: null,
  score: 0,
  hi: +(localStorage.getItem('bh_hi') || 0),
  fleetHP: 100,
  tanks: 3,
  shake: 0,
  flash: 0,
  time: 0
};

const $ = id => document.getElementById(id);
const hudScore = $('hudScore'), hudHi = $('hudHi'), hudStage = $('hudStage');
const hudFleet = $('hudFleet'), hudFleetWrap = $('hudFleetWrap');
const hudTanks = $('hudTanks'), hudTanksWrap = $('hudTanksWrap');
const menuOverlay = $('menuOverlay'), modalOverlay = $('modalOverlay');
const modalStamp = $('modalStamp'), modalEyebrow = $('modalEyebrow');
const modalTitle = $('modalTitle'), modalBody = $('modalBody'), modalActions = $('modalActions');
const soundBtn = $('soundBtn');

function updateHUD() {
  hudScore.textContent = pad6(G.score);
  hudHi.textContent = pad6(G.hi);
  hudStage.textContent = G.stage ? `${G.stageIdx + 1}/${STAGES.length} ${STAGES[G.stageIdx].name}` : '—';
  const mode = G.stage ? STAGES[G.stageIdx].lives : 'fleet';
  hudFleetWrap.hidden = mode !== 'fleet';
  hudTanksWrap.hidden = mode !== 'tanks';
  hudFleet.style.width = `${clamp(G.fleetHP, 0, 100)}%`;
  hudTanks.textContent = '▮'.repeat(Math.max(0, G.tanks)) + '▯'.repeat(Math.max(0, 3 - G.tanks));
}

function addScore(pts, fx, fy) {
  G.score += pts;
  if (G.score > G.hi) { G.hi = G.score; localStorage.setItem('bh_hi', String(G.hi)); }
  if (fx !== undefined) floatText(fx, fy, `+${pts}`);
  updateHUD();
}

function damageFleet(n) {
  G.fleetHP -= n;
  updateHUD();
  if (G.fleetHP <= 0 && G.state === 'play') gameOver('The task force has been lost at sea.');
}

function loseTank() {
  G.tanks--;
  updateHUD();
  if (G.tanks < 0 && G.state === 'play') gameOver('Every tank in the troop is burning on the sand.');
}

function hudLine(ctx, txt) {
  ctx.font = '700 13px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(237,230,210,0.75)';
  ctx.fillText(txt, W / 2, H - 12);
}

/* ---------- modal plumbing ---------- */
function showModal({ stamp, eyebrow, title, bodyHTML, actions }) {
  modalStamp.textContent = stamp;
  modalEyebrow.textContent = eyebrow;
  modalTitle.textContent = title;
  modalBody.innerHTML = bodyHTML;
  modalActions.innerHTML = '';
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn' + (a.primary ? ' btn-primary' : '');
    b.textContent = a.label;
    b.addEventListener('click', () => { Sfx.ensure(); a.onClick(); });
    modalActions.appendChild(b);
  }
  modalOverlay.hidden = false;
  const first = modalActions.querySelector('button');
  if (first) first.focus();
}
function hideModal() { modalOverlay.hidden = true; }

function showBriefing(idx) {
  G.state = 'brief';
  const s = STAGES[idx];
  showModal({
    stamp: 'BRIEFING',
    eyebrow: `MISSION BRIEFING · STAGE ${idx + 1} OF ${STAGES.length}`,
    title: s.name,
    bodyHTML: `<p>${s.brief}</p>
      <p class="brief-controls">${s.controls}</p>
      <p class="brief-stats">${s.lives === 'fleet'
        ? `Fleet integrity: ${Math.max(0, G.fleetHP)}%`
        : `Tanks in the troop: ${Math.max(0, G.tanks)}`} · Score: ${pad6(G.score)}</p>`,
    actions: [{ label: 'Commence', primary: true, onClick: () => startStage(idx) }]
  });
}

function startStage(idx) {
  hideModal();
  menuOverlay.hidden = true;
  G.stageIdx = idx;
  G.stage = STAGES[idx].make();
  G.state = 'play';
  particles = []; floaters = [];
  cross.x = W / 2; cross.y = H / 2 - 60;
  updateHUD();
}

function stageClear(note) {
  Sfx.clear();
  const bonus = STAGES[G.stageIdx].lives === 'fleet'
    ? Math.max(0, G.fleetHP) * 5
    : Math.max(0, G.tanks) * 300;
  addScore(bonus);
  const next = G.stageIdx + 1;
  setTimeout(() => {
    if (G.state !== 'play') return;
    G.state = 'brief';
    showModal({
      stamp: 'SECURED',
      eyebrow: `STAGE ${G.stageIdx + 1} COMPLETE`,
      title: `${STAGES[G.stageIdx].name} — CLEAR`,
      bodyHTML: `<p>${note}.</p>
        <p class="brief-stats">Survival bonus: +${bonus} · Score: ${pad6(G.score)}</p>`,
      actions: [{
        label: next < STAGES.length ? 'Next briefing' : 'Continue',
        primary: true,
        onClick: () => next < STAGES.length ? showBriefing(next) : victory()
      }]
    });
  }, 900);
}

function gameOver(note) {
  G.state = 'over';
  Sfx.bigBoom();
  showModal({
    stamp: 'K.I.A.',
    eyebrow: 'OPERATION FAILED',
    title: 'MISSION LOST',
    bodyHTML: `<p>${note}</p>
      <p class="brief-stats">Final score: ${pad6(G.score)} · Campaign record: ${pad6(G.hi)}</p>`,
    actions: [
      { label: 'Restart operation', primary: true, onClick: () => { resetCampaign(); showBriefing(0); } },
      { label: 'Main menu', onClick: () => { hideModal(); toMenu(); } }
    ]
  });
}

function victory() {
  G.state = 'over';
  const bonus = 1000 + Math.max(0, G.tanks) * 500;
  addScore(bonus);
  showModal({
    stamp: 'VICTORY',
    eyebrow: 'OPERATION BEACHHEAD · COMPLETE',
    title: 'FORTRESS SILENCED',
    bodyHTML: `<p>The guns of Kuhn‑Lin are quiet and the dictator's flag is down. The strait belongs to the allied fleet.</p>
      <p class="brief-stats">Victory bonus: +${bonus} · Final score: ${pad6(G.score)} · Campaign record: ${pad6(G.hi)}</p>`,
    actions: [
      { label: 'Run it again', primary: true, onClick: () => { resetCampaign(); showBriefing(0); } },
      { label: 'Main menu', onClick: () => { hideModal(); toMenu(); } }
    ]
  });
}

function togglePause() {
  if (G.state === 'play') {
    G.state = 'pause';
    showModal({
      stamp: 'HOLD',
      eyebrow: 'OPERATION SUSPENDED',
      title: 'PAUSED',
      bodyHTML: '<p>The line is holding. Resume when ready.</p>',
      actions: [
        { label: 'Resume', primary: true, onClick: () => { hideModal(); G.state = 'play'; } },
        { label: 'Abandon to menu', onClick: () => { hideModal(); toMenu(); } }
      ]
    });
  } else if (G.state === 'pause') {
    hideModal();
    G.state = 'play';
  }
}

function showManual() {
  showModal({
    stamp: 'MANUAL',
    eyebrow: 'FIELD MANUAL · ALL STAGES',
    title: 'CONTROLS',
    bodyHTML: STAGES.map((s, i) =>
      `<p><b>${i + 1} · ${s.name}</b><br>${s.controls}</p>`).join('') +
      '<p class="brief-controls"><b>P / Esc</b> pause · Sound toggle is in the top bar.</p>',
    actions: [{ label: 'Close', primary: true, onClick: () => { hideModal(); if (!menuOverlay.hidden) $('startBtn').focus(); } }]
  });
}

function resetCampaign() {
  G.score = 0; G.fleetHP = 100; G.tanks = 3; G.stage = null;
  updateHUD();
}

function toMenu() {
  G.state = 'menu';
  G.stage = null;
  resetCampaign();
  menuOverlay.hidden = false;
  $('menuHi').textContent = `Campaign record: ${pad6(G.hi)}`;
  updateHUD();
}

/* ---------- attract mode backdrop ---------- */
const attractPlanes = Array.from({ length: 5 }, (_, i) => ({
  x: rand(-500, 500), alt: rand(90, 220), z: rand(400, 1800), ph: rand(0, 6)
}));
function drawAttract(t) {
  const HZN = 250;
  skyGradient(CTX, HZN, '#1E3A54', '#C97B4A');
  sea(CTX, HZN, t);
  CTX.fillStyle = '#0E1B28';
  for (const fx of [180, 500, 800]) {
    CTX.fillRect(fx - 60, HZN + 50, 120, 12);
    CTX.fillRect(fx - 18, HZN + 34, 36, 16);
  }
  for (const p of attractPlanes) {
    p.z -= 60 * (1 / 60);
    p.ph += 0.008;
    if (p.z < 200) { p.z = 1900; p.x = rand(-500, 500); }
    const s = proj(p.z);
    drawPlane(CTX, W / 2 + p.x * s + Math.sin(p.ph) * 40, HZN - p.alt * s, s * 1.4, Math.cos(p.ph));
  }
}

/* ------------------------------------------------------------
   Main loop
   ------------------------------------------------------------ */
let lastT = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  G.time += dt;

  CTX.save();
  if (G.shake > 0) {
    G.shake = Math.max(0, G.shake - dt * 30);
    CTX.translate(rand(-G.shake, G.shake), rand(-G.shake, G.shake));
  }

  if (G.state === 'play' && G.stage) {
    G.stage.update(dt);
    updateFx(dt);
    if (G.stage) G.stage.draw(CTX);
    drawFx(CTX);
  } else if (G.state === 'pause' || G.state === 'brief' || G.state === 'over') {
    if (G.stage) { G.stage.draw(CTX); drawFx(CTX); }
    else drawAttract(G.time);
  } else {
    drawAttract(G.time);
  }

  CTX.restore();

  if (G.flash > 0) {
    CTX.fillStyle = `rgba(228,87,46,${G.flash * 0.35})`;
    CTX.fillRect(0, 0, W, H);
    G.flash = Math.max(0, G.flash - dt * 2.2);
  }

  requestAnimationFrame(frame);
}

/* ---------- boot ---------- */
function refreshSoundBtn() {
  soundBtn.textContent = Sfx.muted ? 'SND OFF' : 'SND ON';
  soundBtn.setAttribute('aria-pressed', String(Sfx.muted));
}
soundBtn.addEventListener('click', () => {
  Sfx.muted = !Sfx.muted;
  localStorage.setItem('bh_muted', Sfx.muted ? '1' : '0');
  if (!Sfx.muted) { Sfx.ensure(); Sfx.clank(); }
  refreshSoundBtn();
});
$('startBtn').addEventListener('click', () => { Sfx.ensure(); resetCampaign(); showBriefing(0); });
$('controlsBtn').addEventListener('click', () => { Sfx.ensure(); showManual(); });

refreshSoundBtn();
toMenu();
requestAnimationFrame(frame);
