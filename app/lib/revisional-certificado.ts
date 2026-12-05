// Certificado de assinatura (evidências) de um contrato da pasta da venda.
// Uma página HTML simples para imprimir/salvar em PDF ou guardar no ZIP.
const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const quando = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " (Brasília)" : "—");
const aparelho = (ua?: string | null) => {
  const u = String(ua || "");
  if (!u) return "—";
  const so = /android/i.test(u) ? "Android" : /iphone|ipad/i.test(u) ? "iPhone/iPad" : /windows/i.test(u) ? "Windows" : /mac os/i.test(u) ? "Mac" : /linux/i.test(u) ? "Linux" : "";
  const nav = /edg\//i.test(u) ? "Edge" : /chrome\//i.test(u) ? "Chrome" : /safari\//i.test(u) ? "Safari" : /firefox\//i.test(u) ? "Firefox" : "";
  return [nav, so].filter(Boolean).join(" no ") || u.slice(0, 80);
};

/** imagem(sigId, tipo) devolve a URL/caminho da imagem (ou "" se não houver). */
export function certificadoHtml(p: any, contrato: any, imagem: (signatarioId: string, tipo: string) => string) {
  const linhas = (contrato.signatarios || []).map((s: any) => {
    const img = (tipo: string, rotulo: string) => { const u = imagem(s.id, tipo); return u ? `<figure><img src="${esc(u)}" alt="${esc(rotulo)}"><figcaption>${esc(rotulo)}</figcaption></figure>` : ""; };
    const mapa = s.latitude && s.longitude ? `<a href="https://www.google.com/maps?q=${s.latitude},${s.longitude}">${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)}</a>${s.precisao ? ` (±${Math.round(s.precisao)} m)` : ""}` : "não informada";
    return `<section class="sig">
      <h2>${esc(s.papel_label || s.papel)} — ${esc(s.nome)}</h2>
      <table>
        <tr><th>Situação</th><td>${s.status === "concluida" ? "✅ Assinou" : esc(s.status)}</td></tr>
        <tr><th>Assinado em</th><td>${quando(s.assinatura_em)}</td></tr>
        <tr><th>Aceite dos termos</th><td>${quando(s.consentimento_em)}</td></tr>
        <tr><th>CPF (final)</th><td>${s.cpf_final ? "***." + esc(s.cpf_final) : "—"}</td></tr>
        <tr><th>E-mail / telefone</th><td>${esc(s.email || "—")} · ${esc(s.telefone || "—")}</td></tr>
        <tr><th>Código de verificação</th><td>${s.otp_confirmado_em ? `confirmado em ${quando(s.otp_confirmado_em)} (${esc(s.otp_meio || "")})` : "não exigido"}</td></tr>
        <tr><th>IP</th><td>${esc(s.ip || "—")}</td></tr>
        <tr><th>Aparelho</th><td>${esc(aparelho(s.aparelho))}</td></tr>
        <tr><th>Localização</th><td>${mapa}</td></tr>
        <tr><th>Biometria</th><td>${s.biometria === "selfie_evidencia" ? "Selfie capturada no ato da assinatura" : esc(s.biometria || "—")}</td></tr>
        ${s.hashes?.selfie ? `<tr><th>Hash da selfie</th><td class="mono">${esc(s.hashes.selfie)}</td></tr>` : ""}
        ${s.hashes?.hmac ? `<tr><th>Selo da auditoria</th><td class="mono">${esc(s.hashes.hmac)}</td></tr>` : ""}
      </table>
      <div class="imgs">${img("selfie", "Selfie no momento da assinatura")}${img("documento_frente", "Documento — frente")}${img("documento_verso", "Documento — verso")}${img("assinatura", "Assinatura desenhada")}</div>
    </section>`;
  }).join("");
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Certificado de assinatura — ${esc(p.cliente?.nome)}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a;margin:0;background:#f4f6f5}
main{max-width:860px;margin:24px auto;background:#fff;border-radius:16px;padding:32px;box-shadow:0 10px 30px -15px rgba(0,0,0,.2)}
h1{margin:0 0 4px;font-size:22px}h2{font-size:16px;margin:0 0 10px;color:#065f46}
.sub{color:#64748b;font-size:13px;margin-bottom:20px}
.sig{border:1px solid #e2e8f0;border-radius:12px;padding:18px;margin-top:16px;page-break-inside:avoid}
table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;color:#64748b;font-weight:600;width:190px;padding:5px 8px 5px 0;vertical-align:top}td{padding:5px 0}
.mono{font-family:ui-monospace,monospace;font-size:11px;word-break:break-all}
.imgs{display:flex;gap:12px;flex-wrap:wrap;margin-top:12px}figure{margin:0;width:180px}img{width:180px;height:180px;object-fit:cover;border-radius:10px;border:1px solid #e2e8f0;background:#f8fafc}figcaption{font-size:11px;color:#64748b;margin-top:4px}
.rod{margin-top:22px;font-size:11.5px;color:#64748b;line-height:1.5}
@media print{body{background:#fff}main{box-shadow:none;margin:0;max-width:none}}
</style></head><body><main>
<h1>Certificado de assinatura eletrônica</h1>
<div class="sub">Contrato: <b>${esc(contrato.contrato_nome || contrato.id)}</b> · Cliente: <b>${esc(p.cliente?.nome)}</b> · CPF ${esc(p.cliente?.cpf || "—")}<br>
Situação do contrato: <b>${contrato.status === "concluida" ? "assinado por todas as partes" : esc(contrato.status)}</b> · Concluído em ${quando(contrato.concluida_em)} · Código interno ${esc(contrato.id)}</div>
${linhas || "<p>Nenhum assinante registrado.</p>"}
<div class="rod">Documento gerado pelo sistema Wolf a partir dos registros da assinatura eletrônica (data e hora, IP, aparelho, localização quando autorizada, selfie e código de verificação), guardados no momento em que cada parte assinou. Gerado em ${quando(new Date().toISOString())}.</div>
</main></body></html>`;
}
