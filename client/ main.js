import { DiscordSDK } from "@discord/embedded-app-sdk";

const $ = id => document.getElementById(id);
const cv = $("c"), ctx = cv.getContext("2d");
const COLORS = ["#5865f2", "#ed4245", "#3ba55d", "#fee75c", "#eb459e", "#faa61a", "#00b0f4", "#9b59b6"];
const ITEMS = [
  { id: 1, name: "Can Yenileme", desc: "7 sn", cost: 10 },
  { id: 2, name: "Kalkan", desc: "5 sn", cost: 20 },
  { id: 3, name: "Canı Fulle", desc: "anında", cost: 30 },
  { id: 4, name: "Büyük Kalkan", desc: "15 sn", cost: 50 },
  { id: 5, name: "Süper Güç", desc: "10 sn", cost: 100 },
];

// ---- Discord: etkinlik içindeysek SDK'yı hazırla (yoksa tarayıcıda test modu) ----
const inDiscord = new URLSearchParams(location.search).has("frame_id");
let room = "local";
const readyP = inDiscord ? (async () => {
  const sdk = new DiscordSDK(import.meta.env.VITE_DISCORD_CLIENT_ID);
  await sdk.ready();
  room = sdk.instanceId;          // aynı etkinlikteki herkeste aynı = oda numarası
})() : Promise.resolve();

// ---- Giriş ekranı ----
let chosen = COLORS[0];
COLORS.forEach(c => {
  const d = document.createElement("div");
  d.className = "sw" + (c === chosen ? " sel" : "");
  d.style.background = c;
  d.onclick = () => {
    chosen = c;
    [...$("swatches").children].forEach(x => x.classList.remove("sel"));
    d.classList.add("sel");
  };
  $("swatches").appendChild(d);
});

let ws = null, myId = null, state = { players: [], balls: [] };
async function start() {
  const name = $("nameInput").value.trim().slice(0, 12) || "Oyuncu";
  $("status").textContent = "Bağlanıyor...";
  try { await readyP; } catch (e) { $("status").textContent = "Discord bağlantı hatası"; return; }
  const proto = location.protocol === "https:" ? "wss" : "ws";
  ws = new WebSocket(`${proto}://${location.host}${inDiscord ? "/.proxy" : ""}/ws?room=${encodeURIComponent(room)}`);
  ws.onopen = () => { ws.send(JSON.stringify({ t: "join", name, color: chosen })); $("intro").style.display = "none"; };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === "hi") myId = m.id; else if (m.t === "s") state = m;
  };
  ws.onclose = () => { $("intro").style.display = "flex"; $("status").textContent = "Bağlantı koptu. Sayfayı yenile."; };
  ws.onerror = () => { $("status").textContent = "Sunucuya bağlanılamadı."; };
}
$("go").onclick = start;
$("nameInput").addEventListener("keydown", e => { if (e.key === "Enter") start(); });

// ---- Klavye: değişince sunucuya gönder ----
const keys = {};
let last = "";
function sendInput() {
  const ix = (keys.d || keys.arrowright ? 1 : 0) - (keys.a || keys.arrowleft ? 1 : 0);
  const iy = (keys.s || keys.arrowdown ? 1 : 0) - (keys.w || keys.arrowup ? 1 : 0);
  const msg = JSON.stringify({ t: "in", ix, iy, dash: !!keys[" "] });
  if (msg !== last && ws && ws.readyState === 1) { ws.send(msg); last = msg; }
}
function buy(id) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: "buy", id })); }
addEventListener("keydown", e => {
  if (!myId || e.target.tagName === "INPUT") return;
  if (e.key === " ") e.preventDefault();
  if (e.key.length === 1 && "12345".includes(e.key)) buy(Number(e.key));
  keys[e.key.toLowerCase()] = true; sendInput();
});
addEventListener("keyup", e => { keys[e.key.toLowerCase()] = false; sendInput(); });

// ---- Mağaza ve skor tablosu ----
const btns = {};
ITEMS.forEach(it => {
  const b = document.createElement("button");
  b.textContent = `${it.id} · ${it.name} (${it.desc}) — ${it.cost} puan`;
  b.onclick = () => buy(it.id);
  btns[it.id] = b; $("items").appendChild(b);
});
function updateUI() {
  const me = state.players.find(p => p.id === myId);
  $("coins").textContent = "Puanın: " + (me ? me.co : 0);
  ITEMS.forEach(it => {
    const heal = (it.id === 1 || it.id === 3) && me && me.hp >= 100;
    btns[it.id].disabled = !me || me.d || me.co < it.cost || heal;
  });
  const fx = [];
  if (me) {
    if (me.fx[0] > 0) fx.push("Yenilenme " + Math.ceil(me.fx[0] / 60) + "sn");
    if (me.fx[1] > 0) fx.push("Kalkan " + Math.ceil(me.fx[1] / 60) + "sn");
    if (me.fx[2] > 0) fx.push("Süper Güç " + Math.ceil(me.fx[2] / 60) + "sn");
  }
  $("fx").textContent = fx.join(" · ");

  const top = [...state.players].sort((a, b) => b.h - a.h || b.k - a.k).slice(0, 10);
  $("rows").innerHTML = "";
  top.forEach((p, i) => {
    const tr = document.createElement("tr");
    if (p.id === myId) tr.className = "me";
    if (i === 0 && p.h > 0) tr.classList.add("first");
    if (p.d) tr.classList.add("dead");
    const cells = [i + 1, null, p.h, p.k].map((v, n) => {
      const td = document.createElement("td");
      if (n >= 2) td.className = "num";
      if (n === 1) {
        const dot = document.createElement("span");
        dot.className = "dot"; dot.style.background = p.c;
        td.append(dot, document.createTextNode(p.n));   // isim güvenli yazılır
      } else td.textContent = v;
      return td;
    });
    tr.append(...cells); $("rows").appendChild(tr);
  });
}

// ---- Çizim ----
function ring(p, extra, w, color, dash) {
  ctx.beginPath(); ctx.arc(p.x, p.y, p.r + extra, 0, Math.PI * 2);
  ctx.lineWidth = w; ctx.strokeStyle = color; ctx.setLineDash(dash || []); ctx.stroke(); ctx.setLineDash([]);
}
function draw() {
  ctx.clearRect(0, 0, 800, 500);
  for (const [x, y, r, c] of state.balls) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill();
  }
  for (const p of state.players) {
    if (p.d) continue;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fillStyle = p.c; ctx.fill();
    ring(p, 0, p.id === myId ? 4 : 3, "#fff");
    if (p.fx[2] > 0) ring(p, 9, 4, "#faa61a");
    if (p.fx[1] > 0) ring(p, 5, 3, "#00e5ff");
    if (p.fx[0] > 0) ring(p, 13, 2, "#57f287", [4, 6]);
    ctx.fillStyle = "#fff"; ctx.font = "bold 14px sans-serif"; ctx.textAlign = "center";
    ctx.fillText(p.n, p.x, p.y - p.r - 18);
    const bw = 50, bx = p.x - bw / 2, by = p.y - p.r - 14, ratio = Math.max(0, p.hp) / 100;
    ctx.fillStyle = "#000"; ctx.fillRect(bx - 1, by - 1, bw + 2, 8);
    ctx.fillStyle = ratio > 0.5 ? "#57f287" : ratio > 0.25 ? "#fee75c" : "#ed4245";
    ctx.fillRect(bx, by, bw * ratio, 6);
  }
}
let frame = 0;
(function loop() {
  draw();
  if (frame++ % 10 === 0) updateUI();
  requestAnimationFrame(loop);
})();
