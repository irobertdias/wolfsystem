"use strict";
// Assinatura rápida pelo WhatsApp (WhatsApp Flows, só canais da API oficial).
// O cliente toca em "Acessar o documento", abre a tela dentro do WhatsApp,
// marca o aceite e toca em "Assinar". A resposta (nfm_reply) chega no webhook
// da Meta e conclui a assinatura do envelope.

const GRAPH = "https://graph.facebook.com/v21.0";
const FLOW_NOME = "wolf_assinatura_v1";
const TEMPLATE_NOME = "wolf_assinatura_contrato";
const PREFIXO_TOKEN = "wsig.";
const CTA = "Acessar o documento";

const FLOW_JSON = {
  version: "7.1",
  screens: [{
    id: "ASSINAR",
    title: "Assinar",
    terminal: true,
    success: true,
    data: {
      titulo: { type: "string", __example__: "Contrato de prestação de serviços" },
      descricao: { type: "string", __example__: "Aprove Consultoria enviou este documento para Maria Silva assinar como Cliente/contratante." },
      link: { type: "string", __example__: "https://exemplo.com/contrato.pdf" },
      aviso: { type: "string", __example__: "Ao tocar em Assinar, sua assinatura eletrônica fica registrada com este número de WhatsApp, data e hora." },
    },
    layout: {
      type: "SingleColumnLayout",
      children: [
        { type: "TextSubheading", text: "${data.titulo}" },
        { type: "TextBody", text: "${data.descricao}" },
        { type: "EmbeddedLink", text: "Ler o documento completo", "on-click-action": { name: "open_url", url: "${data.link}" } },
        { type: "TextCaption", text: "${data.aviso}" },
        { type: "OptIn", name: "aceite", label: "Li e aceito os termos do documento.", required: true },
        { type: "Footer", label: "Assinar", "on-click-action": { name: "complete", payload: { aceite: "${form.aceite}" } } },
      ],
    },
  }],
};

const ARQ_CACHE = () => require("path").join(process.cwd(), "assinaturas", "flows-waba.json");

function lerCache(ctx) {
  try { return JSON.parse(ctx.fs.readFileSync(ARQ_CACHE(), "utf8")); } catch { return {}; }
}
function gravarCache(ctx, cache) {
  ctx.fs.writeFileSync(ARQ_CACHE(), JSON.stringify(cache, null, 2), { mode: 0o600 });
}

async function graph(token, caminho, opcoes = {}) {
  const resp = await fetch(`${GRAPH}/${caminho}`, {
    method: opcoes.method || "GET",
    headers: { Authorization: `Bearer ${token}`, ...(opcoes.json ? { "Content-Type": "application/json" } : {}) },
    body: opcoes.json ? JSON.stringify(opcoes.json) : opcoes.body,
    signal: AbortSignal.timeout(30000),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) {
    const e = new Error(data.error?.error_user_msg || data.error?.message || `Graph HTTP ${resp.status}`);
    e.code = data.error?.code; e.detalhe = data.error; e.status = resp.status;
    throw e;
  }
  return data;
}

async function obterCanalWaba(ctx, canalId) {
  if (!canalId) return null;
  const { data } = await ctx.supabase.from("conexoes").select("id,workspace_id,tipo,waba_id,phone_number_id,token_waba,status").eq("id", Number(canalId)).maybeSingle();
  if (!data || data.tipo !== "waba" || !data.waba_id || !data.phone_number_id || !data.token_waba) return null;
  return data;
}

// Cria (uma vez por WABA) o Flow publicado. Guarda o id em assinaturas/flows-waba.json.
async function garantirFlow(ctx, canal) {
  const cache = lerCache(ctx);
  const item = cache[canal.waba_id] || {};
  if (item.flow_id && item.flow_status === "PUBLISHED") return item.flow_id;
  let flowId = item.flow_id || null;
  if (!flowId) {
    const lista = await graph(canal.token_waba, `${canal.waba_id}/flows?fields=id,name,status&limit=100`);
    const existente = (lista.data || []).find(f => f.name === FLOW_NOME && f.status !== "DEPRECATED");
    if (existente) flowId = existente.id;
  }
  if (!flowId) {
    const criado = await graph(canal.token_waba, `${canal.waba_id}/flows`, {
      method: "POST",
      json: { name: FLOW_NOME, categories: ["OTHER"], flow_json: JSON.stringify(FLOW_JSON), publish: true },
    });
    flowId = criado.id;
    if (Array.isArray(criado.validation_errors) && criado.validation_errors.length) {
      cache[canal.waba_id] = { ...item, flow_id: flowId, flow_status: "DRAFT", erros: criado.validation_errors };
      gravarCache(ctx, cache);
      throw new Error("Flow com erro de validação: " + JSON.stringify(criado.validation_errors).slice(0, 400));
    }
  }
  const info = await graph(canal.token_waba, `${flowId}?fields=id,name,status,validation_errors`);
  if (info.status === "DRAFT") {
    await graph(canal.token_waba, `${flowId}/publish`, { method: "POST" });
    info.status = "PUBLISHED";
  }
  cache[canal.waba_id] = { ...item, flow_id: flowId, flow_status: info.status };
  gravarCache(ctx, cache);
  if (info.status !== "PUBLISHED") throw new Error(`Flow ${flowId} está ${info.status}`);
  console.log(`[Wolf Sign Flow] Flow ${flowId} publicado no WABA ${canal.waba_id}`);
  return flowId;
}

// Modelo aprovado com botão de Flow, para quando a janela de 24h está fechada.
async function statusTemplate(ctx, canal, flowId, criarSeFaltar = true) {
  const cache = lerCache(ctx);
  const item = cache[canal.waba_id] || {};
  if (item.template_status === "APPROVED") return "APPROVED";
  const lista = await graph(canal.token_waba, `${canal.waba_id}/message_templates?name=${TEMPLATE_NOME}&fields=name,status,language`);
  let tpl = (lista.data || []).find(t => t.name === TEMPLATE_NOME && t.language === "pt_BR");
  if (!tpl && criarSeFaltar) {
    await graph(canal.token_waba, `${canal.waba_id}/message_templates`, {
      method: "POST",
      json: {
        name: TEMPLATE_NOME, language: "pt_BR", category: "UTILITY",
        components: [
          { type: "HEADER", format: "TEXT", text: "Você recebeu uma solicitação de assinatura" },
          { type: "BODY", text: "Olá! A empresa {{1}} enviou o documento {{2}} para você assinar como {{3}}.\n\nToque no botão abaixo para ler e assinar pelo próprio WhatsApp.",
            example: { body_text: [["Aprove Consultoria", "Contrato de prestação de serviços", "Cliente/contratante"]] } },
          { type: "FOOTER", text: "Mensagem automática do Wolf Sign" },
          { type: "BUTTONS", buttons: [{ type: "FLOW", text: CTA, flow_id: flowId, navigate_screen: "ASSINAR", flow_action: "navigate" }] },
        ],
      },
    });
    tpl = { status: "PENDING" };
    console.log(`[Wolf Sign Flow] modelo ${TEMPLATE_NOME} enviado para aprovação no WABA ${canal.waba_id}`);
  }
  const status = tpl?.status || "AUSENTE";
  cache[canal.waba_id] = { ...item, flow_id: flowId, template_status: status };
  gravarCache(ctx, cache);
  return status;
}

function limitar(texto, max) {
  const t = String(texto || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function dadosTela(sessao, signatario, papel, link) {
  const empresa = signatario.empresa_snapshot?.nome_fantasia || signatario.empresa_snapshot?.razao_social || "A empresa";
  const titulo = String(sessao.contrato_nome || "Contrato").replace(/\.pdf$/i, "");
  return {
    titulo: limitar(titulo, 80),
    descricao: limitar(`${empresa} enviou este documento para ${signatario.nome} assinar como ${papel}.`, 400),
    link,
    aviso: limitar(`Ao tocar em Assinar, sua assinatura eletrônica fica registrada com este número de WhatsApp, data e hora. O documento assinado chega aqui na conversa.`, 300),
  };
}

// Envia o convite com o botão "Acessar o documento". Retorna true se enviou,
// null se o canal não é API oficial (o chamador segue com o link normal).
async function enviarConviteFlow(ctx, { sessao, signatario, token, papel, linkArquivo, numero }) {
  const canal = await obterCanalWaba(ctx, sessao.canal_id);
  if (!canal || !numero) return null;
  const flowId = await garantirFlow(ctx, canal);
  const flowToken = PREFIXO_TOKEN + token;
  const data = dadosTela(sessao, signatario, papel, linkArquivo);
  const empresa = signatario.empresa_snapshot?.nome_fantasia || signatario.empresa_snapshot?.razao_social || "A empresa";
  let resposta;
  try {
    resposta = await graph(canal.token_waba, `${canal.phone_number_id}/messages`, {
      method: "POST",
      json: {
        messaging_product: "whatsapp", recipient_type: "individual", to: numero, type: "interactive",
        interactive: {
          type: "flow",
          header: { type: "text", text: "Você recebeu uma solicitação de assinatura" },
          body: { text: limitar(`*${empresa}* enviou o documento *${data.titulo}* para você assinar como ${papel}.\n\nToque em "${CTA}" para ler e assinar aqui mesmo no WhatsApp.`, 1000) },
          footer: { text: "Wolf Sign · assinatura eletrônica" },
          action: {
            name: "flow",
            parameters: {
              flow_message_version: "3", flow_token: flowToken, flow_id: flowId, flow_cta: CTA,
              flow_action: "navigate", flow_action_payload: { screen: "ASSINAR", data },
            },
          },
        },
      },
    });
  } catch (error) {
    // 131047 = fora da janela de 24h: só modelo aprovado pode iniciar a conversa.
    if (Number(error.code) !== 131047 && !/24 hours|re-engagement/i.test(error.message)) throw error;
    const status = await statusTemplate(ctx, canal, flowId, true);
    if (status !== "APPROVED") throw new Error(`Cliente fora da janela de 24h e o modelo de assinatura ainda está ${status} na Meta`);
    resposta = await graph(canal.token_waba, `${canal.phone_number_id}/messages`, {
      method: "POST",
      json: {
        messaging_product: "whatsapp", to: numero, type: "template",
        template: {
          name: TEMPLATE_NOME, language: { code: "pt_BR" },
          components: [
            { type: "body", parameters: [{ type: "text", text: limitar(empresa, 60) }, { type: "text", text: limitar(data.titulo, 80) }, { type: "text", text: limitar(papel, 60) }] },
            { type: "button", sub_type: "flow", index: "0", parameters: [{ type: "action", action: { flow_token: flowToken, flow_action_data: data } }] },
          ],
        },
      },
    });
  }
  const wamid = resposta?.messages?.[0]?.id || null;
  try {
    await ctx.salvarMensagem(sessao.workspace_id, Number(sessao.canal_id), null, numero,
      `📝 Solicitação de assinatura enviada pelo WhatsApp: ${data.titulo} (botão "${CTA}")`, "bot", "BOT", wamid);
  } catch (e) { console.error("[Wolf Sign Flow] falha ao salvar mensagem:", e.message); }
  console.log(`[Wolf Sign Flow] convite enviado; envelope=${sessao.id} signatario=${signatario.id}`);
  return true;
}

function mesmoNumero(a, b) {
  const x = String(a || "").replace(/\D/g, ""); const y = String(b || "").replace(/\D/g, "");
  if (!x || !y) return false;
  return x.slice(-8) === y.slice(-8) && x.slice(0, 4) === y.slice(0, 4);
}

// Chamado pelo webhook da Meta. Retorna true quando a mensagem era uma resposta de assinatura.
async function tratarRespostaFlow(ctx, { canal, msg, verificado, concluirViaWhatsapp }) {
  if (msg?.type !== "interactive" || msg.interactive?.type !== "nfm_reply") return false;
  let resposta = {};
  try { resposta = JSON.parse(msg.interactive.nfm_reply?.response_json || "{}"); } catch { resposta = {}; }
  const flowToken = String(resposta.flow_token || "");
  if (!flowToken.startsWith(PREFIXO_TOKEN)) return false;
  const token = flowToken.slice(PREFIXO_TOKEN.length);
  const avisar = async (texto) => {
    try {
      await graph(canal.token_waba, `${canal.phone_number_id}/messages`, { method: "POST", json: { messaging_product: "whatsapp", to: msg.from, type: "text", text: { body: texto } } });
    } catch (e) { console.error("[Wolf Sign Flow] falha ao avisar cliente:", e.message); }
  };
  if (!verificado) {
    console.error(`[Wolf Sign Flow] resposta recusada: assinatura do webhook Meta inválida (canal ${canal.id})`);
    return true;
  }
  try {
    const resultado = await concluirViaWhatsapp(token, {
      canalId: Number(canal.id), numero: msg.from, wamid: msg.id,
      timestamp: msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : new Date().toISOString(),
      aceite: resposta.aceite === true || resposta.aceite === "true",
      mesmoNumero,
    });
    console.log(`[Wolf Sign Flow] assinatura concluída pelo WhatsApp (${resultado.status})`);
    await avisar(resultado.status === "concluida"
      ? "✅ Documento assinado com sucesso! Em instantes você recebe aqui o documento final assinado."
      : "✅ Documento assinado com sucesso! Assim que os outros participantes assinarem, você recebe aqui o documento final.");
  } catch (error) {
    console.error("[Wolf Sign Flow] assinatura recusada:", error.message);
    const motivo = /já foi processada|concluída/i.test(error.message) ? "Este documento já estava assinado. ✅"
      : /expirad/i.test(error.message) ? "Este pedido de assinatura expirou. Peça um novo envio para quem te mandou o documento."
      : /número/i.test(error.message) ? "Esta assinatura precisa ser feita pelo WhatsApp de quem recebeu o pedido."
      : "Não consegui registrar sua assinatura agora. Tente de novo em alguns minutos ou fale com quem te enviou o documento.";
    await avisar(motivo);
  }
  return true;
}

module.exports = { FLOW_JSON, FLOW_NOME, TEMPLATE_NOME, garantirFlow, statusTemplate, obterCanalWaba, enviarConviteFlow, tratarRespostaFlow, mesmoNumero, graph };
