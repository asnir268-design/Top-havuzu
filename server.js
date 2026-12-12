// Top Havuzu sunucusu: fizik, hasar, puan ve mağaza burada hesaplanır.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const W = 800, H = 500;
const ACCEL = 0.5, FRICTION = 0.95, BOUNCE = 0.8;
const DAMAGE = 2, RESPAWN = 120, HIT_MIN = 4, KILL_COINS = 5;
const DMG_STEP = 5, COINS_PER_STEP = 3, REGEN_PER_SEC = 6;
const BALL_COLORS = ["#ed4245", "#fee75c", "#57f287", "#eb459e", "#faa61a"];
const COSTS = { 1: 10, 2: 20, 3: 30, 4: 50, 5: 100 };

// ---- Sayfayı sunan basit HTTP kısmı (dist klasörü) ----
const DIST = path.join(__dirname, "dist");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]);
  if (p === "/") p = "/index.html";
  const f = path.join(DIST, path.normalize(p));
  if (!f.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
    res.end(data);
  });
});

// ---- Odalar: her Discord etkinliği (instanceId) ayrı bir oda ----
const rooms = new Map();
function mk(x, y, r, color, isBall) {
  return { x, y, vx: 0, vy: 0, r, m: r * r, baseM: r * r, color, isBall, dead: 0,
           fx: { regen: 0, shield: 0, power: 0 } };
}
function getRoom(id) {
  let room = rooms.get(id);
  if (!room) {
    room = { things: [], sockets: new Set() };
    for (let i = 0; i < 12; i++)
      room.things.push(mk(80 + Math.random() * (W - 160), 80 + Math.random() * (H - 160),
                          14 + Math.random() * 8, BALL_COLORS[i % 5], true));
    rooms.set(id, room);
  }
  return room;
}
let nextId = 1;
function newPlayer(name, color) {
  const p = mk(100 + Math.random() * (W - 200), 100 + Math.random() * (H - 200), 24, color, false);
  return Object.assign(p, { id: nextId++, name, hp: 100, dashCd: 0, hits: 0, kills: 0,
    coins: 0, dmgPool: 0, lastHit: null, input: { ix: 0, iy: 0, dash: false } });
}

function giveDamageCoins(t, dmg) {
  t.dmgPool += dmg;
  const steps = Math.floor(t.dmgPool / DMG_STEP);
  if (steps > 0) { t.coins += steps * COINS_PER_STEP; t.dmgPool -= steps * DMG_STEP; }
}
function dmgMul(att, def) {
  if (def.fx.shield > 0) return 0;
  let m = att.fx.power > 0 ? 1.5 : 1;
  if (def.fx.power > 0) m *= 0.5;
  return m;
}
function buy(p, id) {
  if (p.dead > 0 || !COSTS[id] || p.coins < COSTS[id]) return;
  if ((id === 1 || id === 3) && p.hp >= 100) return;
  p.coins -= COSTS[id];
  if (id === 1) p.fx.regen = 7 * 60;
  if (id === 2) p.fx.shield = Math.max(p.fx.shield, 5 * 60);
  if (id === 3) p.hp = 100;
  if (id === 4) p.fx.shield = Math.max(p.fx.shield, 15 * 60);
  if (id === 5) p.fx.power = 10 * 60;
}

function update(room) {
  const T = room.things, P = T.filter(t => !t.isBall);
  for (const t of P) {                       // ölüm ve yeniden doğma
    if (t.hp <= 0 && t.dead === 0) {
      t.dead = RESPAWN;
      if (t.lastHit && t.lastHit !== t) { t.lastHit.kills++; t.lastHit.coins += KILL_COINS; }
      t.lastHit = null; t.fx.regen = t.fx.shield = t.fx.power = 0;
    }
    if (t.dead > 0 && --t.dead === 0) {
      t.hp = 100; t.x = 100 + Math.random() * (W - 200); t.y = 100 + Math.random() * (H - 200);
      t.vx = t.vy = 0;
    }
  }
  for (const t of P) {                       // efektler ve oyuncu girdisi
    if (t.dead > 0) continue;
    if (t.fx.regen > 0) { t.fx.regen--; t.hp = Math.min(100, t.hp + REGEN_PER_SEC / 60); }
    if (t.fx.shield > 0) t.fx.shield--;
    if (t.fx.power > 0) t.fx.power--;
    t.m = t.baseM * (t.fx.power > 0 ? 3 : 1);
    const { ix, iy, dash } = t.input, sp = t.fx.power > 0 ? 1.6 : 1;
    t.vx += ix * ACCEL * sp; t.vy += iy * ACCEL * sp;
    t.dashCd--;
    if (dash && t.dashCd <= 0 && (ix || iy)) {
      const len = Math.hypot(ix, iy);
      t.vx += ix / len * 10 * sp; t.vy += iy / len * 10 * sp; t.dashCd = 60;
    }
  }
  for (const t of T) {                       // hareket ve duvarlar
    if (t.dead > 0) continue;
    t.x += t.vx; t.y += t.vy; t.vx *= FRICTION; t.vy *= FRICTION;
    if (t.x < t.r) { t.x = t.r; t.vx = -t.vx * BOUNCE; }
    if (t.x > W - t.r) { t.x = W - t.r; t.vx = -t.vx * BOUNCE; }
    if (t.y < t.r) { t.y = t.r; t.vy = -t.vy * BOUNCE; }
    if (t.y > H - t.r) { t.y = H - t.r; t.vy = -t.vy * BOUNCE; }
  }
  for (let i = 0; i < T.length; i++) {       // çarpışmalar
    for (let j = i + 1; j < T.length; j++) {
      const a = T[i], b = T[j];
      if (a.dead > 0 || b.dead > 0) continue;
      if ((a.isBall && b.fx.power > 0) || (b.isBall && a.fx.power > 0)) continue;
      const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy), minD = a.r + b.r;
      if (dist === 0 || dist >= minD) continue;
      const nx = dx / dist, ny = dy / dist, ov = minD - dist, tot = 1 / a.m + 1 / b.m;
      a.x -= nx * ov * (1 / a.m) / tot; a.y -= ny * ov * (1 / a.m) / tot;
      b.x += nx * ov * (1 / b.m) / tot; b.y += ny * ov * (1 / b.m) / tot;
      if (!a.isBall && !b.isBall) {
        const sa = a.vx * nx + a.vy * ny, sb = -(b.vx * nx + b.vy * ny);
        const dB = Math.max(0, sa - 2) * DAMAGE * dmgMul(a, b);
        const dA = Math.max(0, sb - 2) * DAMAGE * dmgMul(b, a);
        giveDamageCoins(a, Math.min(dB, Math.max(0, b.hp)));
        giveDamageCoins(b, Math.min(dA, Math.max(0, a.hp)));
        b.hp -= dB; a.hp -= dA;
        if (dB > HIT_MIN) { a.hits++; b.lastHit = a; }
        if (dA > HIT_MIN) { b.hits++; a.lastHit = b; }
      }
      const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (vn < 0) {
        const j2 = -(1 + BOUNCE) * vn / tot;
        a.vx -= j2 * nx / a.m; a.vy -= j2 * ny / a.m;
        b.vx += j2 * nx / b.m; b.vy += j2 * ny / b.m;
      }
    }
  }
}

function snapshot(room) {
  const r1 = n => Math.round(n * 10) / 10;
  return JSON.stringify({
    t: "s",
    balls: room.things.filter(t => t.isBall).map(b => [r1(b.x), r1(b.y), r1(b.r), b.color]),
    players: room.things.filter(t => !t.isBall).map(p => ({
      id: p.id, n: p.name, c: p.color, x: r1(p.x), y: r1(p.y), r: p.r, hp: Math.round(p.hp),
      d: p.dead > 0 ? 1 : 0, h: p.hits, k: p.kills, co: p.coins,
      fx: [p.fx.regen, p.fx.shield, p.fx.power],
    })),
  });
}

// ---- WebSocket: oyuncular buradan bağlanır ----
const wss = new WebSocketServer({ server });
wss.on("connection", (ws, req) => {
  const roomId = (new URL(req.url, "http://x").searchParams.get("room") || "local").slice(0, 64);
  const room = getRoom(roomId);
  let me = null;
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === "join" && !me) {
      const name = String(m.name || "Oyuncu").slice(0, 12);
      const color = /^#[0-9a-fA-F]{6}$/.test(m.color) ? m.color : "#5865f2";
      me = newPlayer(name, color);
      room.things.push(me); room.sockets.add(ws);
      ws.send(JSON.stringify({ t: "hi", id: me.id }));
    } else if (me && m.t === "in") {
      me.input = { ix: Math.sign(+m.ix || 0), iy: Math.sign(+m.iy || 0), dash: !!m.dash };
    } else if (me && m.t === "buy") {
      buy(me, +m.id);
    }
  });
  ws.on("close", () => {
    room.sockets.delete(ws);
    if (me) room.things = room.things.filter(t => t !== me);
    for (const t of room.things) if (t.lastHit === me) t.lastHit = null;
    if (room.sockets.size === 0) rooms.delete(roomId);
  });
});

let tick = 0;
setInterval(() => {
  tick++;
  for (const room of rooms.values()) {
    update(room);
    if (tick % 2 === 0) {                    // saniyede 30 kez herkese gönder
      const msg = snapshot(room);
      for (const s of room.sockets) if (s.readyState === 1) s.send(msg);
    }
  }
}, 1000 / 60);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Sunucu çalışıyor, port " + PORT));
