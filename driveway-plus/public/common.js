// Funções comuns às telas.
function esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
async function api(path, data) {
  const r = await fetch(path, data === undefined ? { cache: "no-store" } :
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  return r.json();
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
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "agora"; if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `há ${h} h`;
  return `há ${Math.round(h / 24)} dia(s)`;
};
