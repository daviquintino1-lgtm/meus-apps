// Funções comuns às telas.
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
// senha do painel: vem uma vez no link (?k=...) e fica guardada neste aparelho
(function () {
  try {
    const k = new URLSearchParams(location.search).get("k");
    if (k) { localStorage.setItem("dpk", k); const u = new URL(location.href); u.searchParams.delete("k"); history.replaceState(null, "", u); }
  } catch (e) {}
})();
function adminKey() { try { return localStorage.getItem("dpk") || ""; } catch (e) { return ""; } }
async function api(path, data) {
  const headers = { "x-admin-key": adminKey() };
  const opts = data === undefined ? { cache: "no-store", headers, signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined } :
    { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(data), signal: AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined };
  const r = await fetch(path, opts);
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) { const err = new Error((j && j.error) || "HTTP " + r.status); err.status = r.status; throw err; }
  return j;
}
function live(onUpdate) {
  let es;
  const open = () => {
    es = new EventSource("/api/events");
    es.onmessage = () => onUpdate();
    es.onerror = () => { es.close(); setTimeout(open, 3000); };
  };
  open();
}
const money = (n) => "$" + Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
const money2 = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const moneyU = (n) => "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 }); // preço por sq ft sem perder a fração (área × preço = total)
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "agora"; if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dia(s)`;
};
