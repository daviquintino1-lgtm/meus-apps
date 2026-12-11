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
function newVersion() {
  const typing = () => { const a = document.activeElement; return a && /INPUT|TEXTAREA|SELECT/.test(a.tagName) && a.value; };
  if (!typing()) return location.reload();
  if (document.getElementById("newver")) return;
  const b = document.createElement("button");
  b.id = "newver"; b.textContent = "Versão nova do app. Toque aqui para atualizar.";
  b.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99999;background:#f5b800;color:#111;border:0;border-radius:8px;padding:12px 18px;font:600 16px system-ui;box-shadow:0 4px 16px rgba(0,0,0,.3)";
  b.onclick = () => location.reload();
  document.body.appendChild(b);
}
function live(onUpdate) {
  let es;
  const open = () => {
    es = new EventSource("/api/events");
    es.onmessage = (e) => {
      const m = /^hello (\d+)/.exec(e.data || "");
      if (m) {   // versão nova do app no ar: atualiza a tela aberta (sem perder o que está sendo digitado)
        if (live.ver && live.ver !== m[1]) return newVersion();
        live.ver = m[1];
      }
      onUpdate();
    };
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
