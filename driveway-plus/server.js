// Driveway Plus — demonstração: lead → resposta automática → satélite → orçamento → "fechou" → time avisado.
// Sem dependências: só Node 18+. Estado em memória (some quando o servidor reinicia; "Recomeçar demo" recria).
// Variáveis opcionais: ADMIN_KEY (senha do painel), BASE_URL, GOOGLE_MAPS_KEY, TWILIO_SID/TWILIO_TOKEN/TWILIO_WHATSAPP_FROM.
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, "public");
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const has = (obj, k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(obj, k);

// ---------- Preços de mercado: só médias da Geórgia / Atlanta (pesquisa de 12/2026) ----------
// "fonte" = número de guia de preços; "estimativa" = conta nossa, para trocar pelo número real da empresa.
const P = {
  concreteYd3: 143.5,   // fonte: concreto pronto entregue na Geórgia, $135–$152/yd³ (Drivewayz USA 2026)
  shortLoadYd3: 70,     // fonte: carga pequena (< 5 yd³), +$60–$80/yd³ (Drivewayz USA 2026)
  meshSqft: 0.35,       // fonte: tela soldada (wire mesh), $0,35/sq ft (HomeAdvisor / LawnStarter)
  pourLaborYd3: 72,     // fonte: lançar e acabar o concreto na Geórgia, ~$72/yd³ (concrete-calc, Georgia)
  gravelTon: 35,        // estimativa: brita #57 da base, por tonelada
  formsMiscSqft: 0.40,  // estimativa: forma, junta, cura e consumíveis
  prepLaborSqft: 1.50,  // estimativa: escavar, nivelar, compactar e montar forma
  stampMatSqft: 1.25,   // estimativa: endurecedor colorido, desmoldante e selante
  stampLaborSqft: 3.00, // fonte: mão de obra extra do carimbo, $2–$3/sq ft (HomeAdvisor)
  wallMatSqft: 14,      // estimativa: bloco, cap, brita, dreno e manta por sq ft de face
  wallLaborSqft: 15,    // estimativa para Atlanta
  pitMat: 785,          // estimativa: kit de bloco + aro de aço + brita + cola refratária
  pitLabor: 380,        // estimativa: ~1 dia de uma dupla em Atlanta
};
// price = preço de venda de mercado, por unidade
const SERVICES = {
  "Driveway 4in":     { label: "Concrete driveway (4\")", kind: "slab", thickness: 4, unit: "sq ft", price: 8.63,
    src: "média da Geórgia: $6,85–$10,40/sq ft (Drivewayz USA 2026)" },
  "Driveway 6in":     { label: "Concrete driveway (6\")", kind: "slab", thickness: 6, unit: "sq ft", price: 10.40,
    src: "topo da faixa da Geórgia ($10,40/sq ft, Drivewayz USA): leva 50% mais concreto" },
  "Walkway":          { label: "Walkway", kind: "slab", thickness: 4, unit: "sq ft", price: 11.00,
    src: "média do norte de Atlanta: walkway de concreto $8–$14/sq ft" },
  "Patio 4in":        { label: "Patio (4\")", kind: "slab", thickness: 4, unit: "sq ft", price: 10.25,
    src: "média de Atlanta: $8–$14/sq ft (Angi) e $7–$12/sq ft (HomeBlue)" },
  "Stamped Concrete": { label: "Stamped concrete", kind: "slab", thickness: 4, unit: "sq ft", price: 13.50, stamped: true,
    src: "média de Atlanta: $10–$17/sq ft (HomeBlue)" },
  "Retaining Wall":   { label: "Retaining wall (block)", kind: "wall", unit: "sq ft de face", price: 35.00,
    src: "Atlanta, muro de bloco: $15–$30 (homeyou) a $35–$49 (Metro Atlanta) por sq ft de face" },
  "Fire Pit":         { label: "Fire pit (built, 36\")", kind: "pit", unit: "un", price: 1818,
    src: "média de Atlanta: $1.212–$2.424 por fire pit construído (ContractorPlus)" },
};
const DEFAULT_QTY = { "Driveway 4in": 600, "Driveway 6in": 600, "Walkway": 120, "Patio 4in": 300,
  "Stamped Concrete": 300, "Retaining Wall": 100, "Fire Pit": 1 };
const DEFAULT_SQFT = DEFAULT_QTY;
const MAX_SQFT = 50000;

const r2 = (n) => Math.round(n * 100) / 100;
const ceilClean = (n) => Math.ceil(Math.round(n * 1e6) / 1e6);   // tira o erro de ponto flutuante antes de arredondar para cima

function estimate(service, qty) {
  const s = has(SERVICES, service) ? SERVICES[service] : SERVICES["Driveway 4in"];
  const area = Math.min(s.kind === "pit" ? 20 : MAX_SQFT, Math.max(0, Math.round(+qty || 0)));
  let materials = [], mat = 0, labor = 0, truck = 0;
  if (s.kind === "slab") {
    const yd3 = (area * s.thickness / 12) / 27;
    const order = yd3 * 1.05;                                  // 5% de perda
    const baseT = area * (4 / 12) / 27 * 1.4;                   // base de brita de 4", ~1,4 t por yd³
    const perim = 6 * Math.sqrt(area / 2);                      // perímetro de um retângulo 1:2
    const cim = order / 7, are = order * 2 / 7, bri = order * 4 / 7;
    truck = r2(order);
    mat = order * P.concreteYd3 + (order > 0 && order < 5 ? order * P.shortLoadYd3 : 0)
      + baseT * P.gravelTon + area * P.meshSqft + area * P.formsMiscSqft + (s.stamped ? area * P.stampMatSqft : 0);
    labor = yd3 * P.pourLaborYd3 + area * P.prepLaborSqft + (s.stamped ? area * P.stampLaborSqft : 0);
    materials = [
      { item: "Concreto pronto (com 5% de perda)", qty: r2(order), unit: "yd³" },
      { item: "Brita #57 para a base (4\")", qty: r2(baseT), unit: "ton" },
      { item: "Tela soldada (wire mesh)", qty: ceilClean(area * 1.1), unit: "sq ft" },
      { item: "Fibermesh", qty: ceilClean(yd3), unit: "sacos" },
      { item: "Forma (2x4 / 2x6)", qty: ceilClean(perim), unit: "ft" },
      { item: "Junta de expansão", qty: ceilClean(area * 0.1), unit: "ft" },
      { item: "Produto de cura", qty: ceilClean(area / 200), unit: "gal" },
      ...(s.stamped ? [
        { item: "Endurecedor colorido (60 lb)", qty: ceilClean(area / 100), unit: "sacos" },
        { item: "Desmoldante (release)", qty: ceilClean(area / 1000), unit: "baldes" },
        { item: "Selante", qty: ceilClean(area / 250), unit: "gal" },
      ] : []),
      { item: "Cimento", qty: ceilClean(cim * 27), unit: "sacos", mix: true },
      { item: "Areia", qty: r2(are * 1.35), unit: "ton", mix: true },
      { item: "Brita", qty: r2(bri * 1.5), unit: "ton", mix: true },
    ];
  } else if (s.kind === "wall") {                              // área = face da parede (comprimento × ~3 ft de altura)
    const len = area / 3;
    mat = area * P.wallMatSqft; labor = area * P.wallLaborSqft;
    materials = [
      { item: "Bloco de contenção (~0,67 sq ft de face)", qty: ceilClean(area * 1.5), unit: "blocos" },
      { item: "Bloco de acabamento (cap)", qty: ceilClean(len / 1.33), unit: "blocos" },
      { item: "Brita de drenagem atrás da parede", qty: r2(area * 0.052), unit: "ton" },
      { item: "Tubo de dreno perfurado 4\"", qty: ceilClean(len), unit: "ft" },
      { item: "Manta geotêxtil", qty: ceilClean(area * 1.2), unit: "sq ft" },
      { item: "Brita compactada para a base (vala 2 ft × 6\")", qty: r2(len * 1 / 27 * 1.4), unit: "ton" },
    ];
  } else {                                                     // fire pit: por unidade
    mat = area * P.pitMat; labor = area * P.pitLabor;
    materials = [
      { item: "Bloco de concreto para fire pit", qty: area * 40, unit: "blocos" },
      { item: "Aro de aço (insert) 36\"", qty: area, unit: "un" },
      { item: "Cola refratária", qty: area * 2, unit: "tubos" },
      { item: "Brita para o fundo", qty: r2(area * 0.25), unit: "ton" },
    ];
  }
  const cost = mat + labor, price = area * s.price;
  return {
    service, label: s.label, kind: s.kind, unitLabel: s.unit, area, thickness: s.thickness || null,
    unitPrice: s.price, price: r2(price),
    matCost: r2(mat), laborCost: r2(labor), cost: r2(cost), unitCost: area ? r2(cost / area) : 0,
    profit: r2(price - cost), margin: cost ? r2((price - cost) / cost) : 0,
    concreteYd3: truck, materials, src: s.src,
  };
}

// ---------- Geometria ----------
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
function meters(a, b) {
  const la = (a[0] + b[0]) / 2 * Math.PI / 180, R = 6371008.8;
  return Math.hypot((b[1] - a[1]) * Math.PI / 180 * R * Math.cos(la), (b[0] - a[0]) * Math.PI / 180 * R);
}
function rectAround(lat, lng, sqft) {
  // retângulo ~1:2 centrado no ponto do endereço; o dono ajusta em cima da foto
  const m2 = sqft / 10.7639, w = Math.sqrt(m2 / 2), l = w * 2;
  const dLat = (m) => m / 111320, dLng = (m) => m / (111320 * Math.cos(lat * Math.PI / 180));
  return [
    [lat + dLat(l / 2), lng - dLng(w / 2)], [lat + dLat(l / 2), lng + dLng(w / 2)],
    [lat - dLat(l / 2), lng + dLng(w / 2)], [lat - dLat(l / 2), lng - dLng(w / 2)],
  ];
}
// valida um contorno vindo do navegador: números de verdade, perto da casa, área com limite
function cleanPolygon(raw, geo) {
  if (!Array.isArray(raw) || raw.length < 3 || raw.length > 60) return null;
  const poly = raw.map((q) => Array.isArray(q) ? [+q[0], +q[1]] : [NaN, NaN]);
  if (poly.some(([a, b]) => !isFinite(a) || !isFinite(b) || Math.abs(a) > 90 || Math.abs(b) > 180)) return null;
  if (geo && poly.some((p) => meters(p, [geo.lat, geo.lng]) > 1000)) return null;
  const a = polygonSqft(poly);
  if (!isFinite(a) || a < 1 || a > MAX_SQFT) return null;
  return poly;
}

// ---------- Endereço → coordenadas ----------
async function geocode(address) {
  if (process.env.FAKE_GEO) { // só para teste local (FAKE_GEO_DELAY simula a busca demorando)
    if (process.env.FAKE_GEO_DELAY) await new Promise((r) => setTimeout(r, +process.env.FAKE_GEO_DELAY));
    const [lat, lng] = process.env.FAKE_GEO.split(",").map(Number); return { lat, lng, display: address }; }
  if (!address) return null;
  // a empresa atende a Geórgia: sem cidade/estado, "221 Amicalola Way" caía em outra cidade com a mesma rua
  if (!/\b(GA|Georgia)\b/i.test(address)) address = address.replace(/[\s,]+$/, "") + ", GA";
  const box = "&viewbox=-85.4,34.7,-83.4,33.0&bounded=1";   // região de Atlanta (uns 120 km em volta)
  const tries = [
    async () => { // Google: acha o telhado da casa (ROOFTOP). Precisa da Geocoding API ligada na mesma chave do Google
      const key = process.env.GOOGLE_MAPS_KEY; if (!key) return null;
      const headers = process.env.BASE_URL ? { Referer: process.env.BASE_URL.replace(/\/?$/, "/") } : {};
      const u = "https://maps.googleapis.com/maps/api/geocode/json?region=us&bounds=33.0,-85.4|34.7,-83.4&key=" + encodeURIComponent(key) + "&address=" + encodeURIComponent(address);
      const j = await (await fetch(u, { headers, signal: AbortSignal.timeout(7000) })).json();
      if (j.status !== "OK") { if (j.status !== "ZERO_RESULTS") console.error("google geocode:", j.status, j.error_message || ""); return null; }
      const r = j.results[0], exact = r.geometry.location_type === "ROOFTOP";
      if (!exact && !r.types.includes("premise") && !r.types.includes("street_address")) return null;
      return { lat: r.geometry.location.lat, lng: r.geometry.location.lng, display: r.formatted_address, exact };
    },
    async () => { // OpenStreetMap: quando acha o número, costuma cair em cima da casa
      const u = "https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=1&countrycodes=us" + box + "&q=" + encodeURIComponent(address);
      const j = await (await fetch(u, { headers: { "User-Agent": "driveway-plus-demo/1.0" }, signal: AbortSignal.timeout(7000) })).json();
      return j[0] && j[0].address && j[0].address.house_number && { lat: +j[0].lat, lng: +j[0].lon, display: j[0].display_name };
    },
    async () => { // Censo dos EUA: acha quase todo endereço, mas o ponto cai na rua em frente
      const u = "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=" + encodeURIComponent(address);
      const j = await (await fetch(u, { signal: AbortSignal.timeout(7000) })).json();
      const m = j?.result?.addressMatches?.[0];
      return m && { lat: m.coordinates.y, lng: m.coordinates.x, display: m.matchedAddress };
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
    const headers = { "Content-Type": "application/json" };
    if (process.env.BASE_URL) headers.Referer = process.env.BASE_URL.replace(/\/?$/, "/"); // para chave restrita por site
    const r = await fetch("https://tile.googleapis.com/v1/createSession?key=" + encodeURIComponent(key), {
      method: "POST", headers, body: JSON.stringify({ mapType: "satellite", language: "en-US", region: "US", scale: "scaleFactor2x", highDpi: true }), signal: AbortSignal.timeout(8000) });
    let j = await r.json();
    if (!j.session) {   // se a imagem nítida (2x) não for aceita, cai para a normal
      console.error("google tiles 2x", JSON.stringify(j).slice(0, 200));
      j = await (await fetch("https://tile.googleapis.com/v1/createSession?key=" + encodeURIComponent(key), { method: "POST", headers,
        body: JSON.stringify({ mapType: "satellite", language: "en-US", region: "US" }), signal: AbortSignal.timeout(8000) })).json();
    }
    if (!j.session) { console.error("google tiles", JSON.stringify(j).slice(0, 300)); return { key }; }
    gSession = { session: j.session, until: Math.min(Number(j.expiry) * 1000 || 0, Date.now() + 7 * DAY) - 3600000 };
    return { session: j.session, key };
  } catch (e) { console.error("google tiles", e.message); return { key }; }
}

// ---------- WhatsApp de verdade (opcional): Twilio, se as variáveis existirem ----------
const TW = { sid: process.env.TWILIO_SID, token: process.env.TWILIO_TOKEN, from: process.env.TWILIO_WHATSAPP_FROM };
async function sendWhatsApp(phone, text) {
  if (!TW.sid || !TW.token || !TW.from || !phone) return;
  const digits = String(phone).replace(/\D/g, "");
  if (digits.length < 10) return;
  const to = "whatsapp:+" + (digits.length === 10 ? "1" + digits : digits);
  try {
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW.sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(TW.sid + ":" + TW.token).toString("base64"),
        "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: TW.from, To: to, Body: text }),
    });
    if (!r.ok) console.error("twilio", r.status, (await r.text()).slice(0, 300));
  } catch (e) { console.error("twilio", e.message); }
}

// ---------- Estado ----------
const ROLES = { dono: "Dono", compras: "Compras", motorista: "Motorista", equipe: "Equipe" };
const LIMITS = { leads: 300, team: 150, messages: 4000 };
let S;
const id = () => crypto.randomBytes(5).toString("hex");
const tok = () => crypto.randomBytes(12).toString("hex");   // ficha secreta de cada celular
const now = () => Date.now();
const DAY = 86400000;

function msg(to, text, extra = {}) {
  const m = { id: id(), to, text, at: now(), ...extra };
  S.messages.push(m);
  if (S.messages.length > LIMITS.messages) S.messages.splice(0, S.messages.length - LIMITS.messages);
  if (extra.mine) return m;
  if (to.startsWith("membro:")) {
    const mem = S.team.find((x) => "membro:" + x.id === to);
    const base = (S.base || process.env.BASE_URL || "").replace(/\/$/, "");
    const link = mem && mem.role !== "dono" && base ? `\n\n👉 Abrir no app: ${base}/setor.html?quem=membro:${mem.id}&t=${mem.tok}` : "";
    const urgent = /^(📞|✅|⚠️)/.test(text) || extra.urgent;   // dono: no WhatsApp só o importante; o resto fica no painel e no resumo
    if (mem && (mem.role !== "dono" || urgent)) sendWhatsApp(mem.phone, text + (extra.jobId || extra.welcome ? link : "") + (mem.role === "dono" ? "\n\n📊 Mande *resumo* para ver o dia." : ""));
  }
  if (to.startsWith("cliente:")) { const l = S.leads.find((x) => "cliente:" + x.id === to); if (l) sendWhatsApp(l.phone, text); }
  return m;
}
function toOwner(text, extra) { S.team.filter((m) => m.role === "dono").forEach((m) => msg("membro:" + m.id, text, extra)); }

function seed(empty) {
  const gen = S && S.gen;
  S = { leads: [], team: [], messages: [], jobs: [], base: process.env.BASE_URL || "", gen, cleanStart: !!empty, resetAt: empty ? Date.now() : 0 };
  const t = now();
  if (empty) return;   // começar do zero: sem clientes nem time fictícios
  [["Raimundo (demo)", "dono"], ["Maria", "compras"], ["Carlos", "motorista"], ["Equipe — Zé", "equipe"], ["Equipe — Léo", "equipe"]]
    .forEach(([name, role]) => S.team.push({ id: id(), tok: tok(), name, role, phone: "", joinedAt: t, demo: true }));
  const mk = (name, address, service, sqft, status, ageDays) => {
    const l = { id: id(), tok: tok(), name, phone: "", email: "", address, service, notes: "", source: "Site",
      createdAt: t - ageDays * DAY, status, geo: null, polygon: null, demo: true };
    l.areaSqft = sqft; l.estimate = estimate(service, sqft); l.measured = true;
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
  await Promise.all(state.leads.map(async (l) => {
    const g = await geocode(l.address);
    if (state !== S || !g) return;           // a demo foi recomeçada no meio, ou não achou
    l.geo = g; l.polygon = rectAround(g.lat, g.lng, l.areaSqft);
  }));
  if (state === S) push();
}
seed();

// ---------- Fluxos ----------
const money = (n) => "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 });

function newLead(b) {
  if (S.leads.length >= LIMITS.leads) {      // cheio: tira o lead mais antigo que não é exemplo nem obra fechada
    const old = S.leads.findIndex((x) => !x.demo && x.status !== "fechado");
    if (old >= 0) { const gone = S.leads.splice(old, 1)[0]; S.messages = S.messages.filter((mm) => mm.to !== "cliente:" + gone.id); }
  }
  const service = has(SERVICES, b.service) ? b.service : "Driveway 4in";
  const l = { id: id(), tok: tok(), name: String(b.name || "").trim().slice(0, 80) || "Cliente", phone: String(b.phone || "").trim().slice(0, 30),
    email: String(b.email || "").trim().slice(0, 120), address: String(b.address || "").trim().slice(0, 200),
    service, notes: String(b.notes || "").trim().slice(0, 500),
    source: b.source === "Telefone" ? "Telefone" : b.source === "Ligação IA" ? "Ligação IA" : "Site", createdAt: now(), status: "novo", geo: null, polygon: null,
    callback: !!b.callback, callReason: String(b.callReason || "").slice(0, 60), smsOk: b.smsOk === true ? now() : null };
  const hint = +b.sqft > 0 ? Math.min(Math.round(+b.sqft), 20000) : SERVICES[service].kind === "pit" ? 1 : 0;   // sem medida: zero até desenhar ou digitar
  l.measured = hint > 0;
  l.areaSqft = hint; l.estimate = estimate(service, hint);
  S.leads.push(l);
  const first = l.name.split(" ")[0];
  const byPhone = l.source !== "Site";
  if (!l.callback && (l.source !== "Ligação IA" || l.smsOk))   // pela IA, só manda texto se o cliente autorizou
    msg("cliente:" + l.id, `Hi ${first}! ${byPhone ? "Thanks for calling Driveway Plus. 👋\nHere's a summary of your request" : "Thanks for contacting Driveway Plus. 👋\nWe got your request"} for a ${SERVICES[service].label.toLowerCase()} at ${l.address}.\nWe're already looking at your property on the satellite map and preparing your estimate. You'll get it here shortly.`);
  if (l.callback) toOwner(`📞 LIGAR DE VOLTA${l.callReason ? " (" + l.callReason + ")" : ""}: ${l.name}${l.phone ? " — " + l.phone : ""}. A atendente de IA atendeu e prometeu retorno hoje ou no próximo dia útil.${l.notes ? "\n📝 " + l.notes : ""}`);
  else toOwner(`🆕 Lead novo (${l.source === "Telefone" ? "por telefone" : l.source === "Ligação IA" ? "ligação atendida pela IA" : "pelo site"}): ${l.name} — ${SERVICES[service].label} em ${l.address}.${l.notes ? "\n📝 " + l.notes : ""}\n${l.source === "Ligação IA" && !l.smsOk ? "Cliente NÃO autorizou SMS: ligar com o orçamento." : "Já mandei a confirmação ao cliente e estou medindo pelo satélite."}`);
  push();
  locateLead(S, l, hint);                    // em segundo plano: a resposta ao cliente não espera o mapa
  return l;
}
async function locateLead(state, l, hint) {
  const g = await geocode(l.address);
  if (state !== S || !S.leads.includes(l)) return;   // demo recomeçada no meio
  if (g && !l.geo) l.geo = g;
  if (l.status === "novo") {                         // só muda se ninguém mexeu nele enquanto procurava
    l.status = "orcado";
    if (l.estimate.area > 0) toOwner(`📐 Orçamento pronto para ${l.name}: ${l.estimate.area} ${l.estimate.unitLabel}, ${money(l.estimate.price)}. Confira e aprove.`, { leadId: l.id, buttons: ["Aprovar e enviar"] });
    else toOwner(`📍 ${g ? "Achei a casa de " + l.name + " no satélite." : "Não achei o endereço de " + l.name + " no mapa até o número."} Abra o lead no painel e ${g ? "toque em ✏️ Iniciar desenho para marcar a área" : "digite a área"}: o preço sai na hora.`);
  }
  push();
}

function recalc(l) {
  const e = estimate(l.service, l.areaSqft);
  const d = Math.max(0, Math.min(Math.round(+l.discount || 0), e.price));
  if (d) { e.listPrice = e.price; e.discount = d; e.price = e.price - d; e.profit = e.price - e.cost; e.margin = e.cost ? e.profit / e.cost : 0; }
  l.estimate = e;
}

function sendEstimate(l, resend) {
  if (resend ? l.status !== "enviado" : (l.status !== "novo" && l.status !== "orcado")) return false;   // já enviado, fechado ou perdido
  if (!(l.estimate.area > 0) || !(l.estimate.price > 0)) return false;                                   // sem medida não sai orçamento
  if (String(l.phone || "").replace(/\D/g, "").length < 10) return false;                              // sem telefone o orçamento não chega em ninguém
  l.status = "enviado"; l.sentAt = now(); l.followups = [];
  const link = `${S.base}/orcamento.html?id=${l.id}&t=${l.tok}`;
  msg("cliente:" + l.id, `Hi ${l.name.split(" ")[0]}, ${resend ? "here is your updated estimate" : "your estimate is ready"}: ${l.estimate.label}, ${l.estimate.area} ${l.estimate.unitLabel === "un" ? "unit(s)" : l.estimate.unitLabel.replace("de face", "of wall face")} — ${money(l.estimate.price)}${l.estimate.discount ? ` (includes a ${money(l.estimate.discount)} discount)` : ""}.\nSee the details here: ${link}\nReply YES to schedule.`, { leadId: l.id, buttons: ["YES, schedule it"], link });
  toOwner(`📤 Orçamento enviado para ${l.name} (${money(l.estimate.price)}). Se ele não responder, eu faço o follow-up.`);
  return true;
}

function followUp(l, simulate = true) {
  if (l.status !== "enviado") return;
  if (simulate) l.sentAt = (l.sentAt || now()) - 3 * DAY;   // botão "+3 dias": simula que passaram 3 dias
  const days = Math.round((now() - l.sentAt) / DAY);
  l.followups = l.followups || []; l.followups.push(now()); l.lastFollowAt = now();
  msg("cliente:" + l.id, `Hi ${l.name.split(" ")[0]}, just checking in on your ${l.estimate.label.toLowerCase()} estimate (${money(l.estimate.price)}). Any questions? We have openings next week.`, { leadId: l.id, buttons: ["YES, schedule it"] });
  toOwner(`🔁 Follow-up automático enviado para ${l.name} (${days} dias sem resposta).`);
}

// Follow-up automático: a cada 3 dias sem resposta (até 3 vezes). Roda a cada 10 min e ao acordar.
function autoFollowUps() {
  let n = 0;
  for (const l of S.leads) {
    if (l.status !== "enviado" || (l.followups || []).length >= 3) continue;
    if (now() - (l.lastFollowAt || l.sentAt || now()) >= 3 * DAY) { followUp(l, false); n++; }
  }
  if (n) push();
}

function closeDeal(l, date) {
  if (l.status !== "enviado" && l.status !== "orcado") return;
  if (!(l.estimate.area > 0)) return;                        // sem medida não vira obra
  if (S.jobs.some((j) => j.leadId === l.id)) return;       // nunca duas obras para o mesmo cliente
  l.status = "fechado"; l.closedAt = now();
  const job = { id: id(), leadId: l.id, date: null, status: "a agendar", confirmations: {}, createdAt: now() };
  S.jobs.push(job);
  const e = l.estimate;
  msg("cliente:" + l.id, `Great news, ${l.name.split(" ")[0]}! Your project is confirmed. ✅\nWe'll send you the installation date here shortly.`);
  toOwner(`✅ FECHOU: ${l.name} — ${money(e.price)} (lucro previsto ${money(e.profit)}).\n📅 Escolha a data da obra no painel: assim que marcar, eu aviso o cliente, compras, motorista e equipe.`);
  if (date) scheduleJob(job, date);
}

function scheduleJob(job, d) {
  const l = S.leads.find((x) => x.id === job.leadId); if (!l) return false;
  const first = !job.date;
  job.date = d; job.status = "agendada"; job.confirmations = {}; job.proposal = null;
  const dia = new Date(d + "T12:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
  const e = l.estimate;
  msg("cliente:" + l.id, `${first ? "📅" : "📅 Date changed:"} ${l.name.split(" ")[0]}, your installation is scheduled for ${new Date(d + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}. Our crew will arrive around 7 AM. 🚧`);
  toOwner(`📅 Obra de ${l.name} marcada para ${dia}. Avisei compras, motorista e equipe.`);
  for (const m of S.team) notifyMember(m, job, l);
  return true;
}
// Aviso de uma obra para uma pessoa do time (usado ao marcar a data e quando alguém entra depois)
function notifyMember(m, job, l) {
  l = l || S.leads.find((x) => x.id === job.leadId); if (!l || !job.date) return;
  const dia = new Date(job.date + "T12:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
  const e = l.estimate;
  let text = null;
  if (m.role === "compras") text = `📦 Obra fechada: ${l.name} (${l.address}), ${dia}.\nSeparar material:\n` +
    e.materials.filter((x) => x.qty > 0 && !x.mix).map((x) => `• ${x.item}: ${x.qty} ${x.unit}`).join("\n") +
    (e.materials.some((x) => x.mix) ? `\n(Se for misturar na obra: ` + e.materials.filter((x) => x.mix).map((x) => `${x.item.toLowerCase()} ${x.qty} ${x.unit}`).join(", ") + ")" : "");
  if (m.role === "motorista") text = `🚚 Entrega ${dia}, 6h30\nEndereço: ${l.address}\nCarga: ` + (e.concreteYd3 ? `${e.concreteYd3} yd³ de concreto + brita, tela e forma.` : e.materials.slice(0, 3).map((x) => `${x.qty} ${x.unit} de ${x.item.toLowerCase()}`).join(", ") + ".");
  if (m.role === "equipe") text = `👷 Obra ${dia}, 7h\n${e.label} — ${e.area} ${e.unitLabel}\nEndereço: ${l.address}`;
  if (!text) return;
  job.confirmations = job.confirmations || {};
  job.confirmations[m.id] = "pendente";
  msg("membro:" + m.id, text, { jobId: job.id, buttons: m.role === "compras" ? ["Comprado ✅", "Falta material"] : ["Confirmo ✅", "Não posso"] });
}


function answer(m, ans) {
  if (m.answered || !m.buttons || !m.buttons.includes(ans)) return;
  m.answered = ans;
  if (m.leadId && m.to.startsWith("cliente:")) {
    const l = S.leads.find((x) => x.id === m.leadId);
    msg(m.to, ans, { mine: true });
    if (l && /yes/i.test(ans)) closeDeal(l);
  } else if (m.leadId && /aprovar/i.test(ans)) {
    const l = S.leads.find((x) => x.id === m.leadId);
    if (l && !sendEstimate(l)) msg(m.to, !(l.estimate.area > 0) ? `Falta medir a área de ${l.name}: desenhe no satélite ou digite a área no painel.` : `Esse orçamento já foi ${l.status === "enviado" ? "enviado" : l.status} pelo painel.`);
  } else if (m.jobId) {
    const job = S.jobs.find((j) => j.id === m.jobId); const who = m.to.slice(7);
    const mem = S.team.find((x) => x.id === who);
    msg(m.to, ans, { mine: true });
    if (job && has(job.confirmations, who)) {
      const ok = /✅/.test(ans);
      job.confirmations[who] = ok ? "ok" : "problema";
      const nm = S.leads.find((x) => x.id === job.leadId)?.name;
      if (!ok && mem) toOwner(`⚠️ ${mem.name} (${ROLES[mem.role]}) respondeu "${ans}" na obra de ${nm}.`);
      if (Object.values(job.confirmations).every((v) => v === "ok")) toOwner(`👍 Todo mundo confirmou a obra de ${nm}.`);
    }
  }
}

// ---------- Visão do estado (telefone e e-mail só para quem tem a senha) ----------
function view(admin) {
  const leads = S.leads.map((l) => {
    const o = { ...l, label: SERVICES[l.service].label, daysSinceSent: l.sentAt ? Math.floor((now() - l.sentAt) / DAY) : null };
    delete o.tok;
    if (!admin) { delete o.phone; delete o.email; const e = o.estimate; o.estimate = { ...e, cost: undefined, unitCost: undefined, margin: undefined, profit: undefined, matCost: undefined, laborCost: undefined, src: undefined }; }
    return o;
  });
  const jobs = S.jobs.map((j) => {
    const l = S.leads.find((x) => x.id === j.leadId) || {};
    const e = l.estimate && (admin ? l.estimate : { ...l.estimate, cost: undefined, unitCost: undefined, margin: undefined, profit: undefined, matCost: undefined, laborCost: undefined, src: undefined });
    return { ...j, name: l.name, address: l.address, estimate: e,
      people: Object.entries(j.confirmations).map(([mid, st]) => { const m = S.team.find((x) => x.id === mid) || {}; return { name: m.name, role: m.role, st, note: (j.notes || {})[mid] || "" }; }) };
  });
  const weekAgo = now() - 7 * DAY;
  const closed = S.leads.filter((l) => l.status === "fechado" && (l.closedAt || l.createdAt) >= weekAgo);
  const sold = closed.reduce((a, l) => a + l.estimate.price, 0), profit = closed.reduce((a, l) => a + l.estimate.profit, 0);
  return { admin: !!admin, locked: !!ADMIN_KEY, leads, jobs, team: S.team.map(({ tok: _t, ...m }) => admin ? m : { ...m, phone: undefined }), roles: ROLES,
    services: Object.fromEntries(Object.entries(SERVICES).map(([k, v]) => [k, v.label])),
    week: { sold: r2(sold), profit: r2(profit), margin: sold ? r2(profit / sold) : 0, jobs: closed.length,
      leads: S.leads.filter((l) => l.createdAt >= weekAgo).length }, twilio: !!(TW.sid && TW.token && TW.from) };
}

// ---------- Tempo real (SSE) ----------
const clients = new Set();
let pending = false;
function push() { saveSoon(); if (pending) return; pending = true; setTimeout(() => { pending = false; for (const c of clients) c.write("data: update\n\n"); }, 80); }

// ---------- Atendente de voz de verdade (Retell AI): fim da ligação vira lead ----------
// No Retell: Webhook URL = https://.../api/retell?s=RETELL_SECRET ; Post-Call Analysis com os campos abaixo.
const RETELL_SECRET = process.env.RETELL_SECRET || "";
const retellSeen = new Set();
function retellService(t) {
  const x = String(t || "").toLowerCase();
  if (/stamp/.test(x)) return "Stamped Concrete";
  if (/retain|wall/.test(x)) return "Retaining Wall";
  if (/fire ?pit/.test(x)) return "Fire Pit";
  if (/patio|slab/.test(x)) return "Patio 4in";
  if (/walk ?way|sidewalk|path/.test(x)) return "Walkway";
  return "Driveway 4in";
}
function retellWebhook(u, b, res) {
  const s = String(u.searchParams.get("s") || "");
  if (!RETELL_SECRET || s.length !== RETELL_SECRET.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(RETELL_SECRET)))
    return json(res, 401, { error: "senha" });
  if (b.event !== "call_analyzed") return json(res, 200, { ok: true, ignored: b.event || "?" });
  const l = importRetellCall(b.call || {});
  return json(res, 200, l ? { ok: true, id: l.id } : { ok: true, dup: true });
}
// Quando o servidor grátis está dormindo, o aviso do Retell pode se perder: ao acordar, busca as últimas ligações direto no Retell.
async function retellBackfill() {
  const key = process.env.RETELL_API_KEY;
  if (!key) return;
  try {
    const r = await fetch("https://api.retellai.com/v3/list-calls", { method: "POST", signal: AbortSignal.timeout(15000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify({ sort_order: "descending", limit: 20 }) });
    if (!r.ok) return console.error("retell list-calls", r.status, (await r.text()).slice(0, 200));
    const calls = await r.json();
    const list = Array.isArray(calls) ? calls : (calls.items || calls.calls || []);
    let n = 0;
    for (const c of list.reverse()) {
      if (c.call_type && c.call_type !== "phone_call") continue;   // ignora os testes pelo navegador do Retell
      if (!c.call_analysis || (c.start_timestamp && now() - c.start_timestamp > 3 * DAY)) continue;
      if (c.start_timestamp && S.resetAt && c.start_timestamp < S.resetAt) continue;   // ligação de antes do "Recomeçar": não volta
      if (importRetellCall(c)) n++;
    }
    if (n) console.log("ligações recuperadas do Retell:", n);
  } catch (e) { console.error("retell backfill", e.message); }
}
function importRetellCall(c) {
  const callId = String(c.call_id || "");
  if (callId && (retellSeen.has(callId) || (S.retellIds || []).includes(callId) || S.leads.some((l) => l.callId === callId))) return null;
  if (callId) { retellSeen.add(callId); S.retellIds = [...(S.retellIds || []), callId].slice(-300); }
  const a = { ...((c.call_analysis && c.call_analysis.custom_analysis_data) || {}) };
  for (const k of Object.keys(a)) if (typeof a[k] === "string" && /^(n\/?a|none|null|unknown|not (provided|given|asked)|-)?$/i.test(a[k].trim())) a[k] = "";
  const yes = (v) => v === true || /^(true|yes|sim)$/i.test(String(v));
  const tr = Array.isArray(c.transcript_object) ? c.transcript_object.map((t) => ({ who: t.role === "agent" ? "ia" : "cliente", text: String(t.content || "").slice(0, 300) })) : [];
  const parts = [a.condition && "Condição: " + a.condition, a.timeline && "Prazo: " + a.timeline,
    yes(a.sms_ok) ? "SMS autorizado na ligação em " + new Date().toLocaleString("en-US", { timeZone: "America/New_York" }) : "Não autorizou SMS",
    a.question && "Perguntou: " + a.question, c.call_analysis && c.call_analysis.call_summary && "Resumo: " + c.call_analysis.call_summary].filter(Boolean);
  const fromD = String(c.from_number || "").replace(/\D/g, "").slice(-10), ownD = String(process.env.OWNER_PHONE || "").replace(/\D/g, "").slice(-10);
  if (fromD && fromD === ownD && process.env.OWNER_NAME) a.name = process.env.OWNER_NAME;   // é o dono testando: a IA às vezes entende o nome errado
  const l = newLead({ name: a.name || "Cliente (ligação)", address: a.address || "", service: retellService(a.service), source: "Ligação IA",
    phone: String(c.from_number || a.phone || ""), notes: parts.join(" · ").slice(0, 900),
    callback: yes(a.wants_callback) || !a.address, callReason: String(a.callback_reason || (!a.address ? "ligação sem endereço" : "")).slice(0, 60), smsOk: yes(a.sms_ok) });
  l.callId = callId; l.transcript = tr.slice(0, 80);
  return l;
}

// ---------- Resumo do dia para o dono (pedido pelo WhatsApp: "resumo") ----------
const dayKey = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
function dailySummary() {
  const hoje = dayKey(now()), isToday = (t) => t && dayKey(t) === hoje;
  const novos = S.leads.filter((l) => isToday(l.createdAt));
  const enviados = S.leads.filter((l) => isToday(l.sentAt));
  const fechados = S.leads.filter((l) => l.status === "fechado" && isToday(l.closedAt));
  const medir = S.leads.filter((l) => (l.status === "novo" || l.status === "orcado") && !(l.estimate.area > 0) && !l.callback);
  const retorno = S.leads.filter((l) => l.callback);
  const amanha = dayKey(now() + DAY);
  const obras = S.jobs.filter((j) => j.date === hoje || j.date === amanha).map((j) => { const l = S.leads.find((x) => x.id === j.leadId); return `${j.date === hoje ? "hoje" : "amanhã"}: ${l ? l.name : "?"}`; });
  const hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
  const base = (S.base || process.env.BASE_URL || "").replace(/\/$/, "");
  return [`📊 *Resumo de hoje* (até ${hora})`, "",
    `🆕 Leads novos: *${novos.length}*` + (novos.length ? ` (${novos.filter((l) => l.source === "Ligação IA").length} por ligação, ${novos.filter((l) => l.source === "Site").length} pelo site)` : ""),
    `📏 Falta medir: *${medir.length}*`,
    `📤 Orçamentos enviados: *${enviados.length}*`,
    `✅ Fechados: *${fechados.length}*` + (fechados.length ? ` — ${money(fechados.reduce((a, l) => a + l.estimate.price, 0))}` : ""),
    `📞 Ligar de volta: *${retorno.length}*` + (retorno.length ? ` (${retorno.slice(0, 5).map((l) => l.name).join(", ")})` : ""),
    `📅 Obras: ${obras.length ? obras.join(" · ") : "nenhuma hoje ou amanhã"}`, "",
    `Semana e mês no painel: ${base}/painel.html`].join("\n");
}
function twilioSignatureOk(req, params) {
  if (!TW.token) return false;
  const got = String(req.headers["x-twilio-signature"] || "");
  const tail = Object.keys(params).sort().map((k) => k + params[k]).join("");
  const bases = [process.env.BASE_URL, S.base, req.headers.host && "https://" + req.headers.host].filter(Boolean).map((b) => b.replace(/\/$/, ""));
  return bases.some((base) => {
    const expected = crypto.createHmac("sha1", TW.token).update(base + (req.url || "") + tail).digest("base64");
    return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  });
}
function twilioIncoming(req, res) {
  let d = "";
  req.on("data", (c) => { if (d.length < 2e4) d += c; });
  req.on("end", () => {
    const params = Object.fromEntries(new URLSearchParams(d));
    const xml = (t) => { res.writeHead(200, { "Content-Type": "text/xml" }); res.end(`<?xml version="1.0" encoding="UTF-8"?><Response>${t ? `<Message>${String(t).replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c]))}</Message>` : ""}</Response>`); };
    if (!twilioSignatureOk(req, params)) { res.writeHead(403); return res.end(); }
    const from = String(params.From || "").replace(/\D/g, "").slice(-10);
    const owner = S.team.find((m) => m.role === "dono" && m.phone && m.phone.replace(/\D/g, "").slice(-10) === from);
    const ownerCmd = /^(resumo|atualizar|update|1|📊)/i.test(String(params.Body || "").trim());
    const hasLead = S.leads.some((l) => l.phone && l.phone.replace(/\D/g, "").slice(-10) === from && l.status === "enviado");
    if (!owner || (!ownerCmd && hasLead)) {          // cliente respondendo o orçamento (no teste o dono também faz de cliente)
      const lead = S.leads.filter((l) => l.phone && l.phone.replace(/\D/g, "").slice(-10) === from && (l.status === "enviado" || l.status === "fechado"))
        .sort((a, b) => (b.sentAt || 0) - (a.sentAt || 0))[0];
      if (!lead) return xml("");
      const txt = String(params.Body || "").trim();
      if (/^(stop|unsubscribe|cancel|parar|pare)\b/i.test(txt)) { lead.smsOk = null; lead.optOut = now(); push(); return xml(""); }
      const first = lead.name.split(" ")[0];
      if (lead.status === "enviado" && /^(yes|yeah|yep|y|ok|okay|sure|sim|si|sí|schedule|agendar|confirm)/i.test(txt)) {
        msg("cliente:" + lead.id, txt, { mine: true });
        closeDeal(lead); push();
        return xml(`Great, ${first}! Your project is confirmed ✅ We'll text you the installation date soon.`);
      }
      msg("cliente:" + lead.id, txt, { mine: true });
      toOwner(`💬 ${lead.name} respondeu no WhatsApp: "${txt.slice(0, 200)}"`, { urgent: true }); push();
      return xml(`Thanks, ${first}! Someone from our team will get back to you shortly.`);
    }
    const body = String(params.Body || "").trim().toLowerCase();
    if (/^(resumo|atualizar|update|1|📊)/.test(body)) return xml(dailySummary());
    return xml("Oi! Mande *resumo* para ver o resumo do dia (leads, orçamentos, fechados e obras).");
  });
}

// ---------- Guardar os dados (Supabase), para não sumir quando o servidor reinicia ----------
const DB = process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.DP_DB_SECRET
  ? { url: process.env.SUPABASE_URL.replace(/\/$/, ""), key: process.env.SUPABASE_ANON_KEY, secret: process.env.DP_DB_SECRET } : null;
async function dbCall(fn, args) {
  const r = await fetch(`${DB.url}/rest/v1/rpc/${fn}`, { method: "POST", signal: AbortSignal.timeout(10000),
    headers: { apikey: DB.key, Authorization: "Bearer " + DB.key, "Content-Type": "application/json" }, body: JSON.stringify({ p_secret: DB.secret, ...args }) });
  if (!r.ok) throw new Error(fn + " " + r.status + " " + (await r.text()).slice(0, 200));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
let saveTimer = null, saving = false, again = false;
function saveSoon() {
  if (!DB || saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    if (saving) { again = true; return; }
    saving = true;
    try { await dbCall("driveway_save", { p_data: S }); } catch (e) { console.error("não salvou:", e.message); }
    saving = false; if (again) { again = false; saveSoon(); }
  }, 1500);
}
// Número do dono vindo do Render (OWNER_PHONE): o dono recebe os avisos no WhatsApp de verdade.
function ensureOwnerPhone() {
  const ph = String(process.env.OWNER_PHONE || "").trim();
  if (!ph) return;
  let o = S.team.find((m) => m.role === "dono" && m.phone === ph);
  if (!o) {
    o = S.team.find((m) => m.role === "dono" && m.demo && !m.phone);
    if (o) { o.phone = ph; o.name = process.env.OWNER_NAME || "Davi"; delete o.demo; }
    else { o = { id: id(), tok: tok(), name: process.env.OWNER_NAME || "Davi", role: "dono", phone: ph, joinedAt: now() }; S.team.push(o); }
  }
  if (S.ownerTested !== ph && TW.sid && TW.from) {
    S.ownerTested = ph;
    msg("membro:" + o.id, "✅ Teste do Driveway Plus: o WhatsApp de verdade está funcionando! A partir de agora, os avisos do dono chegam aqui.");
    push();
  }
}

async function relocateApprox() {   // quando o Google passa a achar o telhado, refaz os leads que só tinham posição aproximada
  for (const l of S.leads) {
    if (!l.geo || l.geo.exact || l.polygon || /marcado à mão/.test(l.geo.display || "") || ["fechado", "perdido"].includes(l.status)) continue;
    const g = await geocode(l.address);
    if (g && g.exact && S.leads.includes(l) && !l.polygon) { l.geo = g; push(); }
  }
}
async function loadSaved() {
  if (!DB) return;
  try {
    const d = await dbCall("driveway_load", {});
    if (d && Array.isArray(d.leads) && Array.isArray(d.team)) { S = { messages: [], jobs: [], ...d }; console.log("dados recuperados:", S.leads.length, "leads"); }
    S.gen = ((d && d.gen) || 0) + 1;
    for (const l of S.leads) if (l.measured === undefined) l.measured = l.source !== "Ligação IA" || !!l.manualArea;   // cada servidor novo é uma geração acima: o banco recusa o que vier de uma cópia antiga
    saveSoon();
    if (!S.resetAt) S.resetAt = Date.now();   // uma vez: ligações antigas do Retell não voltam a virar lead
    if (process.env.GOOGLE_MAPS_KEY) setTimeout(relocateApprox, 5000);
  } catch (e) { console.error("não carregou os dados salvos:", e.message); }
}
setInterval(() => { for (const c of clients) c.write(": ping\n\n"); }, 25000).unref();

// ---------- Limite simples por IP para quem cria coisas ----------
const hits = new Map();
function tooMany(req, bucket, max = 40) {
  // o último endereço da lista é o que o próprio Render acrescenta (o cliente não consegue falsificar)
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ip = bucket + ":" + (xff.length ? xff[xff.length - 1] : req.socket.remoteAddress || "");
  const t = now(), h = (hits.get(ip) || []).filter((x) => t - x < 60000);
  h.push(t); hits.set(ip, h);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => t - x < 60000)) hits.delete(k);
  return h.length > max;
}

// ---------- HTTP ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json" };
const BOOT = String(Date.now());   // muda a cada versão nova no ar: as telas abertas se atualizam sozinhas
function json(res, code, obj) { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(obj)); }
function body(req, max = 1e5) {
  return new Promise((ok) => {
    let d = "", done = false; const fin = (v) => { if (!done) { done = true; ok(v); } };
    let big = false;
    req.on("data", (c) => { if (big) return; d += c; if (d.length > max) { big = true; d = ""; } });  // ignora o resto e responde 413
    req.on("end", () => { if (big) return fin(null); try { const v = JSON.parse(d || "{}"); fin(v === null ? {} : v); } catch { fin({}); } });
    req.on("error", () => fin(null)); req.on("close", () => fin(null));
  });
}
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
const ADMIN_HASH = ADMIN_KEY ? sha(ADMIN_KEY) : null;
function isAdmin(req, u) {
  if (!ADMIN_KEY) return true;                               // sem senha configurada: demo aberta
  const k = String(req.headers["x-admin-key"] || u.searchParams.get("k") || "");
  return crypto.timingSafeEqual(sha(k), ADMIN_HASH);         // compara os resumos: mesmo tamanho sempre
}
// quem pode ver/responder as mensagens de uma pessoa: o painel (senha) ou o próprio celular dela (ficha)
function canSee(to, tok, admin) {
  if (admin) return true;
  const who = to.startsWith("membro:") ? S.team.find((x) => "membro:" + x.id === to)
    : to.startsWith("cliente:") ? S.leads.find((x) => "cliente:" + x.id === to) : null;
  return !!(who && who.tok && typeof tok === "string" && crypto.timingSafeEqual(sha(tok), sha(who.tok)));
}
process.on("unhandledRejection", (e) => console.error("erro não tratado", e));
process.on("uncaughtException", (e) => console.error("exceção", e));

const server = http.createServer(async (req, res) => {
  try {
    let u; try { u = new URL(req.url || "/", "http://x"); } catch { res.writeHead(400); return res.end(); }
    const p = u.pathname;
    if (!S.base && req.headers.host) S.base = (req.headers["x-forwarded-proto"] || "http") + "://" + req.headers.host;
    const admin = isAdmin(req, u);
    if (p === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("data: hello " + BOOT + "\n\n"); clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (p === "/api/state") return json(res, 200, view(admin));
    if (p === "/api/whoami") return json(res, 200, { admin, locked: !!ADMIN_KEY });
    if (p === "/api/addr" || p === "/api/addr/place") {   // endereço sugerido enquanto digita (Google Places), só para quem tem a senha
      if (!admin) return json(res, 401, {});
      const key = process.env.GOOGLE_MAPS_KEY; if (!key) return json(res, 200, { items: [] });
      const headers = { "X-Goog-Api-Key": key, "Content-Type": "application/json", ...(process.env.BASE_URL ? { Referer: process.env.BASE_URL.replace(/\/?$/, "/") } : {}) };
      const sess = String(u.searchParams.get("s") || "").replace(/[^\w-]/g, "").slice(0, 60);
      try {
        if (p === "/api/addr") {
          const q = String(u.searchParams.get("q") || "").slice(0, 120); if (q.length < 3) return json(res, 200, { items: [] });
          const r = await fetch("https://places.googleapis.com/v1/places:autocomplete", { method: "POST", headers, signal: AbortSignal.timeout(6000),
            body: JSON.stringify({ input: q, sessionToken: sess || undefined, includedRegionCodes: ["us"], includedPrimaryTypes: ["street_address", "premise", "subpremise"],
              locationRestriction: { rectangle: { low: { latitude: 33.0, longitude: -85.4 }, high: { latitude: 34.7, longitude: -83.4 } } } }) });
          const j = await r.json();
          if (!r.ok) { console.error("places autocomplete", r.status, JSON.stringify(j).slice(0, 200)); return json(res, 200, { items: [], off: true }); }
          return json(res, 200, { items: (j.suggestions || []).filter((x) => x.placePrediction).slice(0, 5).map((x) => ({ id: x.placePrediction.placeId,
            main: x.placePrediction.structuredFormat?.mainText?.text || x.placePrediction.text.text, rest: x.placePrediction.structuredFormat?.secondaryText?.text || "" })) });
        }
        const pid = String(u.searchParams.get("id") || "").replace(/[^\w-]/g, "").slice(0, 300);
        const r = await fetch(`https://places.googleapis.com/v1/places/${pid}${sess ? "?sessionToken=" + sess : ""}`, { headers: { ...headers, "X-Goog-FieldMask": "addressComponents,location,formattedAddress" }, signal: AbortSignal.timeout(6000) });
        const j = await r.json(); if (!r.ok) return json(res, 200, {});
        const c = (t) => (j.addressComponents || []).find((a) => (a.types || []).includes(t));
        const num = c("street_number"), route = c("route"), city = c("locality") || c("sublocality") || c("neighborhood") || c("administrative_area_level_3"), zip = c("postal_code");
        return json(res, 200, { street: [num && num.longText, route && route.shortText].filter(Boolean).join(" "), city: city ? city.longText : "", zip: zip ? zip.longText : "" });
      } catch (e) { console.error("places", e.message); return json(res, 200, { items: [] }); }
    }
    if (p === "/api/gtiles") return json(res, 200, admin ? await googleTiles() : {});
    if (p === "/api/geotest") return admin ? json(res, 200, await geocode(String(u.searchParams.get("address") || "").slice(0, 200))) : json(res, 401, {});
    let m;
    if ((m = p.match(/^\/api\/estimate\/(\w+)$/))) {           // só o que o cliente precisa ver (nada de custo ou lucro)
      const l = S.leads.find((x) => x.id === m[1]); if (!l) return json(res, 404, {});
      const e = l.estimate;
      return json(res, 200, { id: l.id, name: l.name, address: l.address, sentAt: l.sentAt, createdAt: l.createdAt, status: l.status,
        estimate: { label: e.label, kind: e.kind, unitLabel: e.unitLabel, thickness: e.thickness, area: e.area, unitPrice: e.unitPrice, price: e.price, listPrice: e.listPrice, discount: e.discount } });
    }
    if (p === "/api/messages") {
      const to = u.searchParams.get("to") || "";
      const known = to.startsWith("membro:") ? S.team.some((x) => "membro:" + x.id === to) : S.leads.some((x) => "cliente:" + x.id === to);
      if (known && !canSee(to, u.searchParams.get("t"), admin)) return json(res, 401, { error: "senha" });
      return json(res, 200, { known, messages: known ? S.messages.filter((mm) => mm.to === to) : [] });
    }
    if (req.method === "POST" && p === "/api/twilio/in") return twilioIncoming(req, res);
    if (req.method === "POST") {
      const isRetell = p === "/api/retell";
      const b = await body(req, isRetell ? 3e6 : 1e5);   // o Retell manda a transcrição inteira
      if (b === null) return json(res, 413, { error: "grande demais" });
      if (isRetell) return retellWebhook(u, b, res);
      if (typeof b !== "object" || Array.isArray(b)) return json(res, 400, { error: "formato" });
      if ((m = p.match(/^\/api\/estimate\/(\w+)\/accept$/))) {   // cliente aceita pelo link do orçamento
        const l = S.leads.find((x) => x.id === m[1]);
        if (!l || !canSee("cliente:" + l.id, b.t, false)) return json(res, 401, { error: "link" });
        if (l.status === "enviado") { closeDeal(l); push(); }
        return json(res, 200, { status: l.status });
      }
      if (p === "/api/call/geo") {           // atendente de IA: confere se o endereço existe no mapa
        if (!admin && tooMany(req, "callgeo", 20)) return json(res, 429, { error: "devagar" });
        const g = await geocode(String(b.address || "").slice(0, 200));
        return json(res, 200, g ? { found: true, ga: /georgia|\bGA\b/i.test(g.display || ""), lat: g.lat, lng: g.lng } : { found: false });
      }
      if (p === "/api/call/finish") {        // atendente de IA: fim da ligação vira lead (ou pedido de retorno)
        if (!admin && tooMany(req, "lead")) return json(res, 429, { error: "devagar" });
        const parts = [b.condition && "Condição: " + b.condition, b.timeline && "Prazo: " + b.timeline,
          b.smsOk === true ? "SMS autorizado na ligação em " + new Date().toLocaleString("en-US", { timeZone: "America/New_York" }) : b.smsOk === false ? "Não autorizou SMS" : "",
          b.question && "Perguntou: " + b.question].filter(Boolean);
        const l = newLead({ ...b, source: "Ligação IA", notes: parts.join(" · ").slice(0, 500), phone: String(b.phone || "(número da ligação)") });
        if (Array.isArray(b.transcript)) l.transcript = b.transcript.slice(0, 60).map((t) => ({ who: t.who === "ia" ? "ia" : "cliente", text: String(t.text || "").slice(0, 300) }));
        return json(res, 200, { id: l.id, t: l.tok });
      }
      if (p === "/api/leads") {
        if (!admin && tooMany(req, "lead")) return json(res, 429, { error: "devagar" });
        if (b.source === "Telefone" && !admin) return json(res, 401, { error: "senha" });
        const l = newLead(b);
        return json(res, 200, { id: l.id, t: l.tok });
      }
      if (p === "/api/team") {
        if (!admin && tooMany(req, "team")) return json(res, 429, { error: "devagar" });
        if (S.team.length >= LIMITS.team) {   // cheio: sai o membro mais antigo que não é de exemplo
          const old = S.team.findIndex((x) => !x.demo && x.role !== "dono");
          if (old < 0) return json(res, 507, { error: "cheio" });
          const gone = S.team.splice(old, 1)[0]; S.messages = S.messages.filter((mm) => mm.to !== "membro:" + gone.id);
        }
        const role = has(ROLES, b.role) ? b.role : "equipe";
        if (role === "dono" && !admin) return json(res, 401, { error: "senha" });
        const mem = { id: id(), tok: tok(), name: String(b.name || "").trim().slice(0, 60) || "Sem nome", phone: String(b.phone || "").trim().slice(0, 30), role, joinedAt: now() };
        S.team.push(mem);
        msg("membro:" + mem.id, `Bem-vindo ao time Driveway Plus, ${mem.name.split(" ")[0]}! 🎉\nVocê entrou como ${ROLES[role]}. A partir de agora você recebe aqui tudo o que é do seu setor.`, { welcome: true });
        toOwner(`👤 ${mem.name} entrou no time como ${ROLES[role]}.`);
        const today = new Date().toISOString().slice(0, 10);
        S.jobs.filter((j) => j.date && j.date >= today && j.status !== "concluída").forEach((j) => notifyMember(mem, j));
        push(); return json(res, 200, { id: mem.id, t: mem.tok });
      }
      if ((m = p.match(/^\/api\/leads\/(\w+)\/(\w+)$/))) {
        if (!admin) return json(res, 401, { error: "senha" });
        const l = S.leads.find((x) => x.id === m[1]); if (!l) return json(res, 404, { error: "não achei" });
        const act = m[2];
        if (act === "polygon") {
          const poly = cleanPolygon(b.polygon, l.geo);
          if (!poly) return json(res, 400, { error: "contorno inválido" });
          l.polygon = poly; l.measured = true; if (SERVICES[l.service].kind === "slab") { l.areaSqft = Math.round(polygonSqft(poly)); l.manualArea = false; recalc(l); }
        } else if (act === "area" && +b.sqft > 0) { l.areaSqft = Math.min(Math.round(+b.sqft), MAX_SQFT); l.manualArea = true; l.measured = true; recalc(l); }
        else if (act === "discount") { l.discount = Math.max(0, Math.round(+b.amount || 0)); recalc(l); }
        else if (act === "resend") sendEstimate(l, true);
        else if (act === "service" && has(SERVICES, b.service)) {
          const before = SERVICES[l.service].kind, after = SERVICES[b.service].kind;
          l.service = b.service;
          if (before !== after) {          // mudou o tipo de medida (piso / face da parede / unidade): começa do valor padrão
            if (after === "slab" && l.polygon) { l.areaSqft = Math.round(polygonSqft(l.polygon)); l.manualArea = false; }
            else { l.areaSqft = after === "pit" ? 1 : 0; l.manualArea = false; l.measured = after === "pit"; }
          }
          recalc(l);
        }
        else if (act === "send") sendEstimate(l);
        else if (act === "followup") followUp(l);
        else if (act === "close") closeDeal(l, /^\d{4}-\d{2}-\d{2}$/.test(b.date || "") ? b.date : null);
        else if (act === "lost") { if (l.status !== "fechado") l.status = "perdido"; }
        else if (act === "edit") {   // corrigir nome, telefone e endereço digitados errado
          const nm = String(b.name ?? l.name).trim().slice(0, 80), ph = String(b.phone ?? l.phone).trim().slice(0, 30), ad = String(b.address ?? l.address).trim().slice(0, 200);
          if (!nm || ad.length < 5) return json(res, 400, { error: "nome e endereço não podem ficar vazios" });
          l.name = nm; l.phone = ph;
          if (ad !== l.address) {   // casa nova: apaga a medida antiga e procura de novo no mapa
            l.address = ad; l.geo = null; l.polygon = null; l.measured = SERVICES[l.service].kind === "pit"; l.manualArea = false;
            if (SERVICES[l.service].kind !== "pit") l.areaSqft = 0;
            recalc(l); locateLead(S, l);
          }
        }
        else if (act === "geo") {   // o dono arrastou a casinha até a casa certa
          const lat = +b.lat, lng = +b.lng;
          if (!(lat > 30 && lat < 35.1 && lng > -86 && lng < -80.8)) return json(res, 400, { error: "fora da Geórgia" });
          l.geo = { lat: +lat.toFixed(6), lng: +lng.toFixed(6), display: l.address + " (marcado à mão)" };
        }
        else if (act === "relocate") { l.geo = null; locateLead(S, l); }   // desfaz a casinha arrastada: procura pelo endereço de novo
        else if (act === "called") { l.callback = false; l.calledAt = now(); }
        push(); return json(res, 200, view(true).leads.find((x) => x.id === l.id));
      }
      if ((m = p.match(/^\/api\/messages\/(\w+)\/answer$/))) {
        const mm = S.messages.find((x) => x.id === m[1]); if (!mm) return json(res, 404, {});
        if (!canSee(mm.to, b.t, admin)) return json(res, 401, { error: "senha" });   // só o dono daquele celular (ou o painel)
        answer(mm, String(b.answer || "")); push(); return json(res, 200, { ok: true });
      }
      if ((m = p.match(/^\/api\/jobs\/(\w+)\/schedule$/))) {
        if (!admin) return json(res, 401, { error: "senha" });
        const job = S.jobs.find((x) => x.id === m[1]); if (!job) return json(res, 404, {});
        if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || "") || isNaN(new Date(b.date + "T12:00"))) return json(res, 400, { error: "data" });
        scheduleJob(job, b.date); push(); return json(res, 200, { ok: true });
      }
      if (p === "/api/reset") { if (!admin) return json(res, 401, { error: "senha" }); const tested = S.ownerTested, keep = S.team.filter((m) => !m.demo || (m.role === "dono" && m.phone)), done = S.retellIds || [];
        seed(true); S.ownerTested = tested; S.retellIds = done;
        for (const m of keep) if (!S.team.some((x) => x.id === m.id || (m.role === "dono" && x.role === "dono"))) S.team.push(m); ensureOwnerPhone(); push(); return json(res, 200, { ok: true }); }
      if (p === "/api/minhas/mat") {   // compras: tique em cada material (tenho / comprar / chegou) e proposta de mudar o dia
        const to = String(b.quem || "");
        if (!to.startsWith("membro:") || !canSee(to, b.t, admin)) return json(res, 401, { error: "senha" });
        const mem = S.team.find((x) => "membro:" + x.id === to), job = S.jobs.find((j) => j.id === b.jobId);
        if (!mem || mem.role !== "compras" || !job || !job.date || !has(job.confirmations, mem.id)) return json(res, 400, { error: "obra não encontrada" });
        const l = S.leads.find((x) => x.id === job.leadId); if (!l) return json(res, 400, { error: "obra não encontrada" });
        const items = l.estimate.materials.filter((x) => x.qty > 0 && !x.mix).map((x) => x.item);
        job.mat = job.mat || {};
        const dia = new Date(job.date + "T12:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
        if (b.propose) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(b.propose) || b.propose <= job.date) return json(res, 400, { error: "escolha um dia depois de " + dia });
          job.proposal = { date: b.propose, by: mem.name, at: now() };
          const nd = new Date(b.propose + "T12:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
          toOwner(`⚠️ ${mem.name} (Compras): o material da obra de ${l.name} não chega para ${dia}. Ela propõe mudar para ${nd}.\n📞 Alguém precisa ligar para o cliente: ${l.name}${l.phone ? " " + l.phone : ""}. Depois, no painel, abra a obra e toque em "Mudar para ${nd}".`, { urgent: true });
          push(); return json(res, 200, { ok: true });
        }
        if (!items.includes(b.item) || !["tenho", "comprar", "chegou", ""].includes(b.st)) return json(res, 400, { error: "item" });
        const before = job.confirmations[mem.id];
        if (b.st) job.mat[b.item] = b.st; else delete job.mat[b.item];
        const all = items.every((i) => job.mat[i]), buy = items.filter((i) => job.mat[i] === "comprar");
        const mm = S.messages.slice().reverse().find((x) => x.to === to && x.jobId === job.id && x.buttons);
        job.notes = job.notes || {};
        if (all && !buy.length) {
          job.confirmations[mem.id] = "ok"; delete job.notes[mem.id]; job.proposal = null;
          if (mm) mm.answered = "Material completo ✅";
          if (before !== "ok") {
            toOwner(`✅ ${mem.name} (Compras): todo o material da obra de ${l.name} (${dia}) está pronto. Liberado.`);
            if (Object.values(job.confirmations).every((v) => v === "ok")) toOwner(`👍 Todo mundo confirmou a obra de ${l.name}.`);
          }
        } else if (all) {
          job.confirmations[mem.id] = "problema"; job.notes[mem.id] = "Comprar: " + buy.join(", ");
          if (mm) mm.answered = "Comprando material";
          if (before !== "problema" || job.lastBuyMsg !== buy.join("|")) {
            job.lastBuyMsg = buy.join("|");
            toOwner(`⚠️ ${mem.name} (Compras) na obra de ${l.name} (${dia}): falta comprar ${buy.join(", ")}. Aguardando chegar.`);
          }
        } else if (before === "ok") job.confirmations[mem.id] = "pendente";
        push(); return json(res, 200, { ok: true });
      }
      if (p === "/api/minhas/fix") {   // depois do "Falta material" / "Não posso": dizer o que falta, ou avisar que resolveu
        const to = String(b.quem || "");
        if (!to.startsWith("membro:") || !canSee(to, b.t, admin)) return json(res, 401, { error: "senha" });
        const mem = S.team.find((x) => "membro:" + x.id === to), job = S.jobs.find((j) => j.id === b.jobId);
        if (!mem || !job || job.confirmations[mem.id] !== "problema") return json(res, 400, { error: "nada para resolver" });
        const nm = S.leads.find((x) => x.id === job.leadId)?.name || "";
        job.notes = job.notes || {};
        if (b.resolved) {
          job.confirmations[mem.id] = "ok"; delete job.notes[mem.id];
          const mm = S.messages.slice().reverse().find((x) => x.to === to && x.jobId === job.id && x.buttons);
          if (mm) mm.answered = mem.role === "compras" ? "Comprado ✅ (resolvido)" : "Confirmo ✅ (resolvido)";
          toOwner(`✅ ${mem.name} (${ROLES[mem.role]}) resolveu: ${mem.role === "compras" ? "material comprado" : "agora pode"} na obra de ${nm}.`);
          if (Object.values(job.confirmations).every((v) => v === "ok")) toOwner(`👍 Todo mundo confirmou a obra de ${nm}.`);
        } else {
          const note = String(b.note || "").trim().slice(0, 300); if (!note) return json(res, 400, { error: "escreva o que falta" });
          job.notes[mem.id] = note;
          toOwner(`⚠️ ${mem.name} (${ROLES[mem.role]}) na obra de ${nm}: ${note}`);
        }
        push(); return json(res, 200, { ok: true });
      }
      if (p === "/api/minhas") {   // app do setor: as tarefas de uma pessoa do time
        const to = String(b.quem || "");
        if (!to.startsWith("membro:") || !canSee(to, b.t, admin)) return json(res, 401, { error: "senha" });
        const mem = S.team.find((x) => "membro:" + x.id === to);
        if (!mem) return json(res, 401, { error: "senha" });
        const tasks = [];
        const seen = new Set();
        for (const mm of S.messages.slice().reverse()) {
          if (mm.to !== to || !mm.jobId || !mm.buttons || seen.has(mm.jobId)) continue;
          seen.add(mm.jobId);
          const job = S.jobs.find((j) => j.id === mm.jobId); if (!job) continue;
          const l = S.leads.find((x) => x.id === job.leadId);
          tasks.push({ mat: mem.role === "compras" ? (job.mat || {}) : undefined, proposal: job.proposal || null, msgId: mm.id, jobId: job.id, problem: job.confirmations[mem.id] === "problema", note: (job.notes || {})[mem.id] || "", date: job.date, client: l ? l.name : "", address: l ? l.address : "", text: mm.text, buttons: mm.buttons, answered: mm.answered || null,
            materials: mem.role === "compras" && l ? l.estimate.materials.filter((x) => x.qty > 0 && !x.mix).map((x) => ({ item: x.item, qty: x.qty, unit: x.unit })) : undefined });
        }
        tasks.sort((x, y) => String(x.date).localeCompare(String(y.date)));
        return json(res, 200, { name: mem.name, role: mem.role, roleName: ROLES[mem.role], tasks });
      }
      return json(res, 404, { error: "rota" });
    }
    // estáticos
    let rel; try { rel = decodeURIComponent(p); } catch { res.writeHead(400); return res.end(); }
    const f = path.normalize(path.join(PUBLIC, p === "/" ? "index.html" : rel));
    if (!f.startsWith(PUBLIC + path.sep) || f.includes("\0")) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (err, data) => {
      if (err) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("404"); }
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream", "Cache-Control": "no-cache" });
      res.end(data);
    });
  } catch (e) { console.error(e); if (!res.headersSent) json(res, 500, { error: "erro" }); else res.end(); }
});
if (require.main === module) loadSaved().finally(() => { ensureOwnerPhone(); retellBackfill(); setInterval(retellBackfill, 3 * 60 * 1000); autoFollowUps(); setInterval(autoFollowUps, 10 * 60 * 1000); }).finally(() => server.listen(PORT, () => console.log("Driveway Plus demo na porta " + PORT + (DB ? " (dados guardados no Supabase)" : ""))));
module.exports = { estimate, polygonSqft, rectAround, cleanPolygon, server };
