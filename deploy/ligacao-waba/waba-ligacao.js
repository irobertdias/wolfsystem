"use strict";
// Ligação pelo WhatsApp (Cloud API Calling), só em canais da API oficial.
// 1) Atendente clica em Ligar -> pedimos ao cliente a permissão (call_permission_request).
// 2) Cliente aceita -> o navegador do atendente cria a oferta WebRTC e chamamos POST /{phone}/calls.
// 3) A Meta devolve a resposta SDP pelo webhook (campo "calls"); o navegador busca e conecta o áudio.

const crypto = require("crypto");
const GRAPH = "https://graph.facebook.com/v21.0";
const chamadas = new Map(); // callId -> { canalId, workspaceId, numero, status, sdpAnswer, eventos, criado }
const LIMPEZA_MS = 2 * 60 * 60 * 1000;

function segredoOk(req) {
  const esperado = String(process.env.WOLF_INTERNAL_API_SECRET || process.env.WOLF_SIGNATURE_PROXY_SECRET || "");
  const recebido = String(req.get("x-wolf-internal-secret") || "");
  if (!esperado || !recebido || esperado.length !== recebido.length) return false;
  return crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(recebido));
}

function limparNumero(n) {
  const d = String(n || "").split("@")[0].replace(/\D/g, "");
  return d.length >= 10 && d.length <= 11 ? `55${d}` : d;
}

async function graph(token, caminho, opcoes = {}) {
  const resp = await fetch(`${GRAPH}/${caminho}`, {
    method: opcoes.method || "GET",
    headers: { Authorization: `Bearer ${token}`, ...(opcoes.json ? { "Content-Type": "application/json" } : {}) },
    body: opcoes.json ? JSON.stringify(opcoes.json) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) {
    const e = new Error(data.error?.error_user_msg || data.error?.message || `Meta HTTP ${resp.status}`);
    e.code = data.error?.code; e.detalhe = data.error;
    throw e;
  }
  return data;
}

function traduzir(e) {
  const c = Number(e.code);
  if (c === 131047 || /24 hours|re-engagement/i.test(e.message)) return "O cliente não fala com este número há mais de 24h. Mande uma mensagem (ou um modelo) e peça para ele responder antes de ligar.";
  if (c === 138006) return "O cliente ainda não autorizou ligações deste número.";
  if (c === 138001 || /not enabled|calling is not/i.test(e.message)) return "As ligações ainda não estão ativadas neste número na Meta.";
  if (c === 138012 || /limit/i.test(e.message)) return "Limite da Meta atingido para pedidos de ligação a este cliente (no máximo 1 por dia e 2 por semana).";
  return e.message;
}

module.exports = function wabaLigacao(ctx) {
  const { app, supabase } = ctx;

  async function canalDoWorkspace(canalId, workspaceId) {
    const { data } = await supabase.from("conexoes").select("id,workspace_id,tipo,waba_id,phone_number_id,token_waba,fila").eq("id", Number(canalId)).maybeSingle();
    if (!data || data.tipo !== "waba" || !data.phone_number_id || !data.token_waba) throw Object.assign(new Error("Ligação pelo WhatsApp só funciona em canal da API oficial"), { statusCode: 400 });
    if (workspaceId && String(data.workspace_id) !== String(workspaceId)) throw Object.assign(new Error("Canal não pertence a este workspace"), { statusCode: 403 });
    return data;
  }

  async function estadoPermissao(canal, numero) {
    try {
      const r = await graph(canal.token_waba, `${canal.phone_number_id}/call_permissions?user_wa_id=${numero}`);
      const bruto = String(r.permission?.status || "no_permission").toLowerCase(); const status = bruto === "temporary" ? "granted" : bruto;
      const acoes = Object.fromEntries((r.actions || []).map(a => [a.action_name, a.can_perform_action]));
      return { status, expira_em: r.permission?.expiration_time ? new Date(Number(r.permission.expiration_time) * 1000).toISOString() : null, pode_pedir: acoes.send_call_permission_request !== false, pode_ligar: acoes.start_call !== false && status === "granted" };
    } catch (e) {
      return { status: "desconhecido", erro: traduzir(e), pode_pedir: true, pode_ligar: false };
    }
  }

  function rota(metodo, caminho, fn) {
    app[metodo](caminho, async (req, res) => {
      if (!segredoOk(req)) return res.status(401).json({ success: false, error: "Não autorizado" });
      try {
        const entrada = metodo === "get" ? req.query : (req.body || {});
        const workspaceId = String(entrada.workspaceId || entrada.workspace_id || req.query.workspaceId || "");
        const canal = await canalDoWorkspace(entrada.canalId || entrada.canal_id, workspaceId);
        res.json({ success: true, ...(await fn(canal, entrada, workspaceId)) });
      } catch (e) {
        res.status(e.statusCode || 400).json({ success: false, error: traduzir(e) });
      }
    });
  }

  // Estado da permissão do cliente.
  rota("get", "/ligacao-waba/estado", async (canal, q) => ({ permissao: await estadoPermissao(canal, limparNumero(q.numero)) }));

  // Clique em Ligar: se já tem permissão, libera; senão manda o pedido de autorização.
  rota("post", "/ligacao-waba/permissao", async (canal, b, workspaceId) => {
    const numero = limparNumero(b.numero);
    const atual = await estadoPermissao(canal, numero);
    if (atual.status === "granted") return { status: "aceita", permissao: atual };
    const texto = String(b.texto || "").trim() || "Olá! Podemos te ligar aqui pelo WhatsApp para explicar melhor? É só tocar em permitir. 📞";
    const r = await graph(canal.token_waba, `${canal.phone_number_id}/messages`, {
      method: "POST",
      json: { messaging_product: "whatsapp", recipient_type: "individual", to: numero, type: "interactive",
        interactive: { type: "call_permission_request", action: { name: "call_permission_request" }, body: { text: texto.slice(0, 1024) } } },
    });
    const wamid = r?.messages?.[0]?.id || null;
    try { await ctx.salvarMensagem(workspaceId || canal.workspace_id, Number(canal.id), canal.fila || null, numero, `${texto}\n\n📞 [Pedido de autorização para ligar pelo WhatsApp]`, "bot", "BOT", wamid); } catch (e) { console.error("[Ligacao WABA] salvar msg:", e.message); }
    console.log(`[Ligacao WABA] pedido de permissão enviado; canal=${canal.id}`);
    return { status: "pendente", permissao: atual };
  });

  // Inicia a ligação com a oferta SDP do navegador.
  rota("post", "/ligacao-waba/iniciar", async (canal, b, workspaceId) => {
    const numero = limparNumero(b.numero);
    const sdp = String(b.sdp || "");
    if (!sdp.startsWith("v=0")) throw new Error("Oferta de áudio inválida");
    const r = await graph(canal.token_waba, `${canal.phone_number_id}/calls`, {
      method: "POST",
      json: { messaging_product: "whatsapp", to: numero, action: "connect", session: { sdp_type: "offer", sdp }, biz_opaque_callback_data: `wolf:${workspaceId}:${canal.id}` },
    });
    const callId = r?.calls?.[0]?.id;
    if (!callId) throw new Error("A Meta não devolveu o identificador da ligação");
    chamadas.set(callId, { canalId: Number(canal.id), workspaceId: workspaceId || canal.workspace_id, numero, status: "chamando", sdpAnswer: null, eventos: [], criado: Date.now(), atendente: String(b.atendente || "") });
    console.log(`[Ligacao WABA] ligação iniciada; canal=${canal.id} call=${callId}`);
    return { callId };
  });

  rota("get", "/ligacao-waba/chamada", async (canal, q) => {
    const c = chamadas.get(String(q.callId || ""));
    if (!c || c.canalId !== Number(canal.id)) throw Object.assign(new Error("Ligação não encontrada"), { statusCode: 404 });
    return { status: c.status, sdp: c.sdpAnswer, duracao: c.duracao || null };
  });

  rota("post", "/ligacao-waba/encerrar", async (canal, b) => {
    const callId = String(b.callId || "");
    const c = chamadas.get(callId);
    if (c && c.canalId !== Number(canal.id)) throw Object.assign(new Error("Ligação não encontrada"), { statusCode: 404 });
    try { await graph(canal.token_waba, `${canal.phone_number_id}/calls`, { method: "POST", json: { messaging_product: "whatsapp", call_id: callId, action: "terminate" } }); }
    catch (e) { console.error("[Ligacao WABA] encerrar:", e.message); }
    if (c) c.status = "encerrada";
    return { status: "encerrada" };
  });

  // Webhook: campo "calls" (connect com SDP de resposta, terminate) e status de ligação.
  ctx.ligacaoWabaWebhook = async (canal, value) => {
    for (const ev of value?.calls || []) {
      const c = chamadas.get(String(ev.id || ""));
      if (!c) { if (ev.event === "connect" && String(ev.from || "") !== String(canal.phone_number_id)) console.log(`[Ligacao WABA] ligação recebida do cliente ignorada (canal ${canal.id})`); continue; }
      c.eventos.push({ event: ev.event, em: Date.now() });
      if (ev.event === "connect" && ev.session?.sdp) { c.sdpAnswer = ev.session.sdp; c.status = "conectando"; }
      if (ev.event === "terminate") {
        c.status = "encerrada"; c.duracao = ev.duration || null;
        const min = ev.duration ? ` (${Math.floor(ev.duration / 60)}min ${ev.duration % 60}s)` : "";
        try { await ctx.salvarMensagem(c.workspaceId, c.canalId, canal.fila || null, c.numero, `📞 Ligação pelo WhatsApp encerrada${min}${ev.status ? ` — ${String(ev.status).toLowerCase()}` : ""}`, "bot", "BOT", null); } catch {}
      }
    }
    for (const st of value?.statuses || []) {
      if (st.type !== "call") continue;
      const c = chamadas.get(String(st.id || ""));
      if (!c) continue;
      const s = String(st.status || "").toUpperCase();
      if (s === "RINGING") c.status = c.sdpAnswer ? c.status : "tocando";
      if (s === "ACCEPTED") c.status = "em_andamento";
      if (s === "REJECTED") c.status = "recusada";
    }
    const limite = Date.now() - LIMPEZA_MS;
    for (const [id, c] of chamadas) if (c.criado < limite) chamadas.delete(id);
  };

  // Resposta do cliente ao pedido de autorização.
  ctx.ligacaoWabaPermissaoResposta = async (canal, msg, nomeContato) => {
    const r = msg.interactive?.call_permission_reply || {};
    const aceitou = String(r.response || "").toLowerCase() === "accept";
    const texto = aceitou
      ? `✅ Cliente autorizou ligações pelo WhatsApp${r.is_permanent ? " (permanente)" : r.expiration_timestamp ? ` até ${new Date(Number(r.expiration_timestamp) * 1000).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""}. Já pode ligar.`
      : "❌ Cliente recusou a ligação pelo WhatsApp.";
    try { await ctx.salvarMensagem(canal.workspace_id, Number(canal.id), canal.fila || "Fila Principal", msg.from, texto, "cliente", nomeContato, msg.id); } catch (e) { console.error("[Ligacao WABA] salvar resposta:", e.message); }
    console.log(`[Ligacao WABA] permissão ${aceitou ? "aceita" : "recusada"}; canal=${canal.id}`);
  };

  console.log("[Ligacao WABA] ligação pela API oficial carregada");
  return ctx;
};
