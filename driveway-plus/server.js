// Driveway Plus — demonstração: lead → resposta automática → satélite → orçamento → "fechou" → time avisado.
// Sem dependências: só Node 18+. Estado em memória (some quando o servidor reinicia; "Recomeçar demo" recria).
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");

// ---------- Tabela de preços (planilha Driveway_plus_estimate Beta — VALORES DE EXEMPLO) ----------
const SERVICES = {
  "Driveway 4in":     { label: "Concrete driveway (4\")",  cost: 9.60,  margin: 0.25, thickness: 4 },
  "Driveway 6in":     { label: "Concrete driveway (6\")",  cost: 13.60, margin: 0.25, thickness: 6 },
  "Walkway":          { label: "Walkway",                  cost: 9.40,  margin: 0.25, thickness: 4 },
  "Patio 4in":        { label: "Patio (4\")",              cost: 8.40,  margin: 0.25, thickness: 4 },
  "Stamped Concrete": { label: "Stamped concrete",         cost: 14.85, margin: 0.25, thickness: 4 },
  "Retaining Wall":   { label: "Retaining wall",           cost: 13.65, margin: 0.50, thickness: 8 },
  "Fire Pit":         { label: "Fire pit",                 cost: 16.60, margin: 0.55, thickness: 4 },
};
const DEFAULT_SQFT = { "Driveway 4in": 600, "Driveway 6in": 600, "Walkway": 120, "Patio 4in": 300,
  "Stamped Concrete": 300, "Retaining Wall": 100, "Fire Pit": 35 };

const r2 = (n) => Math.round(n * 100) / 100;

function estimate(service, sqft) {
  const s = SERVICES[service] || SERVICES["Driveway 4in"];
  const area = Math.max(0, Math.round(sqft));
  const yd3 = (area * s.thickness / 12) / 27;
  const dry = yd3 * 1.05;                       // volume seco (planilha)
  const cimento = dry / 7, areia = dry * 2 / 7, brita = dry * 4 / 7;
  const cost = area * s.cost;
  const price = cost * (1 + s.margin);
  return {
    service, label: s.label, area, thickness: s.thickness, unitCost: s.cost, margin: s.margin,
    unitPrice: r2(s.cost * (1 + s.margin)), cost: r2(cost), price: r2(price), profit: r2(price - cost),
    concreteYd3: r2(yd3),
    materials: [
      { item: "Concreto (pronto)", qty: r2(yd3 * 1.05), unit: "yd³" },
      { item: "Cimento", qty: Math.ceil(cimento * 27), unit: "sacos", mix: true },
      { item: "Areia", qty: r2(areia * 1.35), unit: "ton", mix: true },
      { item: "Brita", qty: r2(brita * 1.5), unit: "ton", mix: true },
      { item: "Rebar", qty: area, unit: "ft" },
      { item: "Form lumber", qty: Math.ceil(area * 0.25), unit: "ft" },
      { item: "Fibermesh", qty: Math.ceil(yd3), unit: "sacos" },
      { item: "Expansion joint", qty: Math.ceil(area * 0.25), unit: "ft" },
    ],
  };
}

// ---------- Geometria: área de um polígono lat/lng em sq ft ----------
function polygonSqft(poly) {
  if (!poly || poly.length < 3) return 0;
  const lat0 = poly.reduce((a, p) => a + p[0], 0) / poly.length * Math.PI / 180;
  const R = 6371008.8;
  const pts = poly.map(([la, ln]) => [ln * Math.PI / 180 * R * Math.cos(lat0), la * Math.PI / 180 * R]);
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2 * 10.7639;
}
function rectAround(lat, lng, sqft) {
  // retângulo ~1:2 (largura x comprimento) com a área pedida, um pouco à frente do ponto da casa
  const m2 = sqft / 10.7639, w = Math.sqrt(m2 / 2), l = w * 2;
  const dLat = (m) => m / 111320, dLng = (m) => m / (111320 * Math.cos(lat * Math.PI / 180));
  const cLat = lat - dLat(8);
  return [
    [cLat + dLat(l / 2), lng - dLng(w / 2)], [cLat + dLat(l / 2), lng + dLng(w / 2)],
    [cLat - dLat(l / 2), lng + dLng(w / 2)], [cLat - dLat(l / 2), lng - dLng(w / 2)],
  ];
}

// ---------- Endereço → coordenadas ----------
async function geocode(address) {
  if (process.env.FAKE_GEO) { const [lat, lng] = process.env.FAKE_GEO.split(",").map(Number); return { lat, lng, display: address }; } // só para teste local
  const tries = [
    async () => {
      const u = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=" + encodeURIComponent(address);
      const j = await (await fetch(u, { signal: AbortSignal.timeout(8000) })).json();
      const m = j?.result?.addressMatches?.[0];
      return m && { lat: m.coordinates.y, lng: m.coordinates.x, display: m.matchedAddress };
    },
    async () => {
      const u = "https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&countrycodes=us&q=" + encodeURIComponent(address);
      const j = await (await fetch(u, { headers: { "User-Agent": "driveway-plus-demo/1.0" }, signal: AbortSignal.timeout(8000) })).json();
      // só aceita se achou o número da casa; cidade ou rua sozinha deixaria o mapa longe da casa
      return j[0] && j[0].address && j[0].address.house_number && { lat: +j[0].lat, lng: +j[0].lon, display: j[0].display_name };
    },
  ];
  for (const t of tries) { try { const g = await t(); if (g) return g; } catch (e) { /* tenta o próximo */ } }
  return null;
}

// ---------- Imagem de satélite do Google (opcional): Map Tiles API, se GOOGLE_MAPS_KEY existir ----------
let gSession = null;
async function googleTiles() {
  const key = process.env.GOOGLE_MAPS_KEY;
  if (!key) return {};
  if (gSession && gSession.until > Date.now()) return { session: gSession.session, key };
  try {
    const r = await fetch("https://tile.googleapis.com/v1/createSession?key=" + encodeURIComponent(key), {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mapType: "satellite", language: "en-US", region: "US" }), signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (!j.session) { console.error("google tiles", JSON.stringify(j).slice(0, 300)); return {}; }
    gSession = { session: j.session, until: Math.min(Number(j.expiry) * 1000 || 0, Date.now() + 7 * DAY) - 3600000 };
    return { session: j.session, key };
  } catch (e) { console.error("google tiles", e.message); return {}; }
}

// ---------- WhatsApp de verdade (opcional): Twilio, se as variáveis existirem ----------
const TW = { sid: process.env.TWILIO_SID, token: process.env.TWILIO_TOKEN, from: process.env.TWILIO_WHATSAPP_FROM };
async function sendWhatsApp(phone, text) {
  if (!TW.sid || !TW.token || !TW.from || !phone) return;
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length < 10) return;
  const to = "whatsapp:+" + (digits.length === 10 ? "1" + digits : digits);
  try {
    await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW.sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(TW.sid + ":" + TW.token).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: TW.from, To: to, Body: text }),
    });
  } catch (e) { console.error("twilio", e.message); }
}

// ---------- Estado ----------
const ROLES = { dono: "Dono", compras: "Compras", motorista: "Motorista", equipe: "Equipe" };
let S;
const id = () => crypto.randomBytes(4).toString("hex");
const now = () => Date.now();
const DAY = 86400000;

function msg(to, text, extra = {}) {
  const m = { id: id(), to, text, at: now(), ...extra };
  S.messages.push(m);
  if (to.startsWith("membro:")) { const mem = S.team.find((x) => "membro:" + x.id === to); if (mem) sendWhatsApp(mem.phone, text); }
  if (to.startsWith("cliente:")) { const l = S.leads.find((x) => "cliente:" + x.id === to); if (l) sendWhatsApp(l.phone, text); }
  return m;
}
function toOwner(text, extra) { S.team.filter((m) => m.role === "dono").forEach((m) => msg("membro:" + m.id, text, extra)); }

function seed() {
  S = { leads: [], team: [], messages: [], jobs: [], base: process.env.BASE_URL || "" };
  const t = now();
  [["Raimundo (demo)", "dono"], ["Maria", "compras"], ["Carlos", "motorista"], ["Equipe — Zé", "equipe"], ["Equipe — Léo", "equipe"]]
    .forEach(([name, role]) => S.team.push({ id: id(), name, role, phone: "", joinedAt: t, demo: true }));
  const mk = (name, address, service, sqft, status, ageDays) => {
    const l = { id: id(), name, phone: "", email: "", address, service, notes: "", source: "Site",
      createdAt: t - ageDays * DAY, status, geo: null, polygon: null, demo: true };
    l.areaSqft = sqft; l.estimate = estimate(service, sqft);
    if (status === "enviado") l.sentAt = t - ageDays * DAY;
    if (status === "fechado") l.closedAt = t - (ageDays - 2) * DAY;
    S.leads.push(l); return l;
  };
  // clientes fictícios em endereços públicos (prefeituras), só para o satélite ter onde abrir
  mk("Lisa Turner", "110 Academy St, Canton, GA 30114", "Patio 4in", 320, "orcado", 1);
  mk("Mike Johnson", "205 Lawrence St NE, Marietta, GA 30060", "Driveway 6in", 500, "enviado", 5);
  mk("Ana Souza", "12453 Highway 92, Woodstock, GA 30188", "Walkway", 140, "enviado", 1);
  const done = mk("Dave Miller", "2529 J O Stephenson Ave NW, Kennesaw, GA 30144", "Driveway 4in", 650, "fechado", 6);
  S.jobs.push({ id: id(), leadId: done.id, date: new Date(t - 1 * DAY).toISOString().slice(0, 10), status: "concluída",
    confirmations: {}, createdAt: t - 4 * DAY });
  locateSeeds(S);
}
async function locateSeeds(state) {
  for (const l of state.leads) {
    const g = await geocode(l.address);
    if (state !== S) return;                 // a demo foi recomeçada no meio
    if (g) { l.geo = g; l.polygon = rectAround(g.lat, g.lng, l.areaSqft); }
  }
  push();
}
seed();

// ---------- Fluxos ----------
const money = (n) => "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 });

async function newLead(b) {
  const l = { id: id(), name: String(b.name || "").trim().slice(0, 80) || "Cliente", phone: String(b.phone || "").trim().slice(0, 30),
    email: String(b.email || "").trim().slice(0, 120), address: String(b.address || "").trim().slice(0, 200),
    service: SERVICES[b.service] ? b.service : "Driveway 4in", notes: String(b.notes || "").trim().slice(0, 500),
    source: b.source === "Telefone" ? "Telefone" : "Site", createdAt: now(), status: "novo", geo: null, polygon: null };
  const hint = +b.sqft > 0 ? Math.min(Math.round(+b.sqft), 20000) : DEFAULT_SQFT[l.service];
  l.areaSqft = hint; l.estimate = estimate(l.service, hint);
  S.leads.push(l);
  const first = l.name.split(" ")[0];
  msg("cliente:" + l.id, `Hi ${first}! ${l.source === "Telefone" ? "Thanks for calling Driveway Plus. 👋\nHere's a summary of your request" : "Thanks for contacting Driveway Plus. 👋\nWe got your request"} for a ${SERVICES[l.service].label.toLowerCase()} at ${l.address}.\nWe're already looking at your property on the satellite map and preparing your estimate. You'll get it here shortly.`);
  toOwner(`🆕 Lead novo (${l.source === "Telefone" ? "por telefone" : "pelo site"}): ${l.name} — ${SERVICES[l.service].label} em ${l.address}. Já mandei a confirmação ao cliente e estou medindo pelo satélite.`);
  push();
  const g = await geocode(l.address);
  if (g) { l.geo = g; l.polygon = rectAround(g.lat, g.lng, hint); }
  l.status = "orcado";
  toOwner(`📐 Orçamento pré-pronto para ${l.name}: ~${hint} sq ft, ${money(l.estimate.price)}. ${g ? "Confira o contorno no satélite e aprove." : "Não achei o endereço no mapa — confira a medida."}`, { leadId: l.id, buttons: ["Aprovar e enviar"] });
  push();
  return l;
}

function recalc(l) { l.estimate = estimate(l.service, l.areaSqft); }

function sendEstimate(l) {
  if (l.status === "fechado") return;
  l.status = "enviado"; l.sentAt = now(); l.followups = [];
  const link = `${S.base}/orcamento.html?id=${l.id}`;
  msg("cliente:" + l.id, `Hi ${l.name.split(" ")[0]}, your estimate is ready: ${l.estimate.label}, about ${l.estimate.area} sq ft — ${money(l.estimate.price)}.\nSee the details here: ${link}\nReply YES to schedule.`, { leadId: l.id, buttons: ["YES, schedule it"], link });
  toOwner(`📤 Orçamento enviado para ${l.name} (${money(l.estimate.price)}). Se ele não responder, eu faço o follow-up.`);
}

function followUp(l) {
  if (l.status !== "enviado") return;
  l.sentAt = (l.sentAt || now()) - 3 * DAY;                 // demo: "passam 3 dias"
  const days = Math.round((now() - l.sentAt) / DAY);
  l.followups = l.followups || []; l.followups.push(now());
  msg("cliente:" + l.id, `Hi ${l.name.split(" ")[0]}, just checking in on your ${l.estimate.label.toLowerCase()} estimate (${money(l.estimate.price)}). Any questions? We have openings next week.`, { leadId: l.id, buttons: ["YES, schedule it"] });
  toOwner(`🔁 Follow-up automático enviado para ${l.name} (${days} dias sem resposta).`);
}

function closeDeal(l, date) {
  if (l.status === "fechado") return;
  l.status = "fechado"; l.closedAt = now();
  const d = date || new Date(now() + 3 * DAY).toISOString().slice(0, 10);
  const job = { id: id(), leadId: l.id, date: d, status: "agendada", confirmations: {}, createdAt: now() };
  S.jobs.push(job);
  const dia = new Date(d + "T12:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
  const e = l.estimate;
  msg("cliente:" + l.id, `Great news, ${l.name.split(" ")[0]}! You're scheduled for ${new Date(d + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}. Our crew will arrive around 7 AM. 🚧`);
  toOwner(`✅ FECHOU: ${l.name} — ${money(e.price)} (lucro previsto ${money(e.profit)}). Avisei compras, motorista e equipe.`);
  for (const m of S.team) {
    let text = null;
    if (m.role === "compras") text = `📦 Obra fechada: ${l.name} (${l.address}), ${dia}.\nSeparar material:\n` +
      e.materials.filter((x) => x.qty > 0 && !x.mix).map((x) => `• ${x.item}: ${x.qty} ${x.unit}`).join("\n") +
      `\n(Se for misturar na obra: ` + e.materials.filter((x) => x.mix).map((x) => `${x.item.toLowerCase()} ${x.qty} ${x.unit}`).join(", ") + ")";
    if (m.role === "motorista") text = `🚚 Entrega ${dia}, 6h30\nEndereço: ${l.address}\nCarga: ${e.concreteYd3} yd³ de concreto + forma e rebar.`;
    if (m.role === "equipe") text = `👷 Obra ${dia}, 7h\n${e.label} — ${e.area} sq ft\nEndereço: ${l.address}`;
    if (text) { job.confirmations[m.id] = "pendente"; msg("membro:" + m.id, text, { jobId: job.id, buttons: m.role === "compras" ? ["Comprado ✅", "Falta material"] : ["Confirmo ✅", "Não posso"] }); }
  }
}

function answer(m, ans) {
  if (m.answered || !m.buttons || !m.buttons.includes(ans)) return;
  m.answered = ans;
  if (m.leadId && m.to.startsWith("cliente:")) {
    const l = S.leads.find((x) => x.id === m.leadId);
    msg(m.to, ans, { mine: true });
    if (l && /yes/i.test(ans)) closeDeal(l);
  } else if (m.leadId && /aprovar/i.test(ans)) {
    const l = S.leads.find((x) => x.id === m.leadId); if (l) sendEstimate(l);
  } else if (m.jobId) {
    const job = S.jobs.find((j) => j.id === m.jobId); const who = m.to.slice(7);
    const mem = S.team.find((x) => x.id === who);
    msg(m.to, ans, { mine: true });
    if (job) {
      const ok = /✅/.test(ans);
      job.confirmations[who] = ok ? "ok" : "problema";
      const nm = S.leads.find((x) => x.id === job.leadId)?.name;
      if (!ok && mem) toOwner(`⚠️ ${mem.name} (${ROLES[mem.role]}) respondeu "${ans}" na obra de ${nm}.`);
      if (Object.values(job.confirmations).every((v) => v === "ok")) toOwner(`👍 Todo mundo confirmou a obra de ${nm}.`);
    }
  }
}

// ---------- Visão pública do estado ----------
function view() {
  const leads = S.leads.map((l) => ({ ...l, label: SERVICES[l.service].label,
    daysSinceSent: l.sentAt ? Math.floor((now() - l.sentAt) / DAY) : null }));
  const jobs = S.jobs.map((j) => {
    const l = S.leads.find((x) => x.id === j.leadId) || {};
    return { ...j, name: l.name, address: l.address, estimate: l.estimate,
      people: Object.entries(j.confirmations).map(([mid, st]) => { const m = S.team.find((x) => x.id === mid) || {}; return { name: m.name, role: m.role, st }; }) };
  });
  const weekAgo = now() - 7 * DAY;
  const closed = S.leads.filter((l) => l.status === "fechado" && (l.closedAt || l.createdAt) >= weekAgo);
  const sold = closed.reduce((a, l) => a + l.estimate.price, 0), profit = closed.reduce((a, l) => a + l.estimate.profit, 0);
  return { leads, jobs, team: S.team, roles: ROLES, services: Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, v.label])),
    week: { sold: r2(sold), profit: r2(profit), margin: sold ? r2(profit / sold) : 0, jobs: closed.length,
      leads: S.leads.filter((l) => l.createdAt >= weekAgo).length }, twilio: !!(TW.sid && TW.token && TW.from) };
}

// ---------- Tempo real (SSE) ----------
const clients = new Set();
let pending = false;
function push() { if (pending) return; pending = true; setTimeout(() => { pending = false; for (const c of clients) c.write("data: update\n\n"); }, 80); }
setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 25000);

// ---------- HTTP ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
function json(res, code, obj) { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); }
function body(req) {
  return new Promise((ok) => { let d = ""; req.on("data", (c) => { d += c; if (d.length > 1e5) req.destroy(); }); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch { ok({}); } }); });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const p = u.pathname;
  if (!S.base && req.headers.host) S.base = (req.headers["x-forwarded-proto"] || "http") + "://" + req.headers.host;
  try {
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("data: hello\n\n"); clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (p === "/api/state") return json(res, 200, view());
    if (p === "/api/gtiles") return json(res, 200, await googleTiles());
    if (p === "/api/geotest") return json(res, 200, await geocode(String(u.searchParams.get("address") || "").slice(0, 200)));
    if (p === "/api/messages") {
      const to = u.searchParams.get("to") || "";
      return json(res, 200, S.messages.filter((m) => m.to === to));
    }
    if (req.method === "POST") {
      const b = await body(req);
      let m;
      if (p === "/api/leads") { const l = await newLead(b); return json(res, 200, { id: l.id }); }
      if (p === "/api/team") {
        const role = ROLES[b.role] ? b.role : "equipe";
        const mem = { id: id(), name: String(b.name || "").trim().slice(0, 60) || "Sem nome", phone: String(b.phone || "").trim().slice(0, 30), role, joinedAt: now() };
        S.team.push(mem);
        msg("membro:" + mem.id, `Bem-vindo ao time Driveway Plus, ${mem.name.split(" ")[0]}! 🎉\nVocê entrou como ${ROLES[role]}. A partir de agora você recebe aqui tudo o que é do seu setor.`);
        toOwner(`👤 ${mem.name} entrou no time como ${ROLES[role]}.`);
        push(); return json(res, 200, { id: mem.id });
      }
      if ((m = p.match(/^\/api\/leads\/(\w+)\/(\w+)$/))) {
        const l = S.leads.find((x) => x.id === m[1]); if (!l) return json(res, 404, { error: "não achei" });
        const act = m[2];
        if (act === "polygon" && Array.isArray(b.polygon) && b.polygon.length >= 3 && b.polygon.length < 50) {
          const poly = b.polygon.map((q) => [+q[0], +q[1]]).filter((q) => isFinite(q[0]) && isFinite(q[1]));
          if (poly.length >= 3) { l.polygon = poly; l.areaSqft = Math.round(polygonSqft(poly)); recalc(l); }
        } else if (act === "area" && +b.sqft > 0) { l.areaSqft = Math.min(Math.round(+b.sqft), 50000); recalc(l); }
        else if (act === "service" && SERVICES[b.service]) { l.service = b.service; recalc(l); }
        else if (act === "send") sendEstimate(l);
        else if (act === "followup") followUp(l);
        else if (act === "close") closeDeal(l, /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : null);
        else if (act === "lost") l.status = "perdido";
        push(); return json(res, 200, view().leads.find((x) => x.id === l.id));
      }
      if ((m = p.match(/^\/api\/messages\/(\w+)\/answer$/))) {
        const mm = S.messages.find((x) => x.id === m[1]); if (!mm) return json(res, 404, {});
        answer(mm, String(b.answer || "")); push(); return json(res, 200, { ok: true });
      }
      if (p === "/api/reset") { seed(); push(); return json(res, 200, { ok: true }); }
      return json(res, 404, { error: "rota" });
    }
    // estáticos
    const f = path.normalize(path.join(PUBLIC, p === "/" ? "index.html" : decodeURIComponent(p)));
    if (!f.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (err, data) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("404"); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(data);
    });
  } catch (e) { console.error(e); json(res, 500, { error: "erro" }); }
});
if (require.main === module) server.listen(PORT, () => console.log("Driveway Plus demo na porta " + PORT));
module.exports = { estimate, polygonSqft, rectAround, server };
