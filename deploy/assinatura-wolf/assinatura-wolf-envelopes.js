"use strict";

const base = require("./assinatura-wolf.js")._envelopes;
const { normalizarOpcoes, opcoesSignatario, requisitosPublicos, consentimento, validarColeta } = require("./assinatura-wolf-opcoes");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const flow = require("./assinatura-wolf-flow.js");

const TOKEN_BYTES = 32;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_INTERVALO_MS = 60 * 1000;
const OTP_MAX_ENVIOS = 5;
const OTP_MAX_TENTATIVAS = 6;

function erroStatus(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function segredo() {
  const value = String(process.env.WOLF_SIGNATURE_SECRET || "").trim();
  if (value.length < 32) throw new Error("WOLF_SIGNATURE_SECRET precisa ter pelo menos 32 caracteres");
  return value;
}

function proxyValido(req) {
  const esperado = String(process.env.WOLF_SIGNATURE_PROXY_SECRET || "");
  const recebido = String(req.headers["x-wolf-signature-proxy"] || "");
  return esperado.length >= 32 && recebido === esperado;
}

function emailValido(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

function tokenValido(value) {
  return /^[a-zA-Z0-9_-]{40,100}$/.test(String(value || ""));
}

function cpfFinal(value) {
  return base.numeroLimpo(value).slice(-4) || null;
}

function normalizarOtpMeio(value, canalDisponivel) {
  const meio = String(value || "").trim().toLowerCase();
  if (meio === "email") return "email";
  if (meio === "whatsapp" && canalDisponivel) return "whatsapp";
  return canalDisponivel ? "whatsapp" : "email";
}

function rotuloPapel(signatario) {
  if (String(signatario?.papel_label || "").trim()) return String(signatario.papel_label).trim();
  return ({
    empresa: "Representante da empresa",
    cliente: "Cliente/contratante",
    testemunha: "Testemunha",
    interveniente: "Interveniente",
    outro: "Outro signat\u00e1rio",
  })[signatario?.papel] || "Signat\u00e1rio";
}

function validarContatoSignatario(signatario, canalDisponivel) {
  if (String(signatario.nome || "").trim().length < 3) throw new Error("Nome de signat\u00e1rio inv\u00e1lido");
  if (!emailValido(signatario.email)) throw new Error(`E-mail inv\u00e1lido para ${signatario.nome || "signat\u00e1rio"}`);
  const opcoes = signatario.assinatura_opcoes || normalizarOpcoes();
  const meio = normalizarOtpMeio(signatario.otp_meio, canalDisponivel);
  const numero = base.numeroLimpo(signatario.numero);
  if (opcoes.exigir_otp && meio === "whatsapp" && (numero.length < 10 || numero.length > 15)) throw new Error(`Telefone WhatsApp inv\u00e1lido para ${signatario.nome}`);
  return { ...signatario, numero: numero || null, otp_meio: meio };
}

// Link de assinatura no subdomínio do escritório (o domínio precisa estar no projeto da Vercel).
const SUBDOMINIO_ASSINATURA = { aproveconsultoria: "https://aproveconsultoria.wolfgyn.com.br", clickconsultoria: "https://clickconsultoria.wolfgyn.com.br" };
function baseUrl(workspaceId) {
  if (workspaceId && SUBDOMINIO_ASSINATURA[workspaceId]) return SUBDOMINIO_ASSINATURA[workspaceId];
  const value = String(process.env.WOLF_SIGNATURE_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//i.test(value)) throw new Error("WOLF_SIGNATURE_PUBLIC_URL não configurada");
  return value;
}

function chaveCriptografia(ctx) {
  return ctx.crypto.createHash("sha256").update(segredo()).digest();
}

function cifrarToken(ctx, token) {
  const iv = ctx.crypto.randomBytes(12);
  const cipher = ctx.crypto.createCipheriv("aes-256-gcm", chaveCriptografia(ctx), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map(item => item.toString("base64url")).join(".");
}

function decifrarToken(ctx, encrypted) {
  const parts = String(encrypted || "").split(".");
  if (parts.length !== 3) throw new Error("Token protegido inválido");
  const [iv, tag, payload] = parts.map(item => Buffer.from(item, "base64url"));
  const decipher = ctx.crypto.createDecipheriv("aes-256-gcm", chaveCriptografia(ctx), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload), decipher.final()]).toString("utf8");
}

function extrairIp(req) {
  const segredoProxy = String(process.env.WOLF_SIGNATURE_PROXY_SECRET || "");
  const recebido = String(req.headers["x-wolf-signature-proxy"] || "");
  const origem = segredoProxy.length >= 32 && recebido === segredoProxy
    ? req.headers["x-wolf-client-ip"]
    : (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "");
  const ip = String(origem || "").split(",")[0].trim();
  return /^[0-9a-fA-F:.]{3,80}$/.test(ip) ? ip : "não disponível";
}

function rowEnvio(sessao, signatario) {
  return {
    ...sessao,
    numero: signatario.numero,
    nome_signatario: signatario.nome,
    cpf_ultimos4: signatario.cpf_ultimos4,
    email_signatario: signatario.email,
  };
}

function dadosPublicos(signatarios) {
  return (signatarios || []).map(item => ({
    id: item.id,
    papel: item.papel,
    papel_label: rotuloPapel(item),
    ordem: item.ordem,
    nome: item.nome,
    status: item.status,
    assinatura_em: item.assinatura_em,
    otp_meio: item.otp_meio || "whatsapp",
    assinatura_opcoes: opcoesSignatario(item),
  }));
}

async function buscarSessao(ctx, id, workspaceId) {
  const { data, error } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .select("*").eq("id", id).eq("workspace_id", workspaceId).eq("modo_assinatura", "envelope_v1").maybeSingle();
  if (error) throw error;
  if (!data) throw erroStatus("Contrato com assinatura sequencial não encontrado", 404);
  return data;
}

async function buscarSignatarios(ctx, sessaoId) {
  const { data, error } = await ctx.supabase.from("assinatura_wolf_signatarios")
    .select("*").eq("sessao_id", sessaoId).order("ordem", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function buscarPorToken(ctx, token) {
  if (!tokenValido(token)) return null;
  const tokenHash = base.hash(ctx.crypto, token);
  const { data: signatario, error } = await ctx.supabase.from("assinatura_wolf_signatarios")
    .select("*").eq("token_hash", tokenHash).maybeSingle();
  if (error) throw error;
  if (!signatario) return null;
  const { data: sessao, error: sessaoError } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .select("*").eq("id", signatario.sessao_id).eq("modo_assinatura", "envelope_v1").maybeSingle();
  if (sessaoError) throw sessaoError;
  if (!sessao) return null;
  return { sessao, signatario, signatarios: await buscarSignatarios(ctx, sessao.id) };
}

function validarDisponibilidade(envelope) {
  if (!envelope) throw erroStatus("Link de assinatura inválido", 404);
  const { sessao, signatario } = envelope;
  if (sessao.status === "excluida" || sessao.status === "revogada") {
    throw erroStatus("Este contrato não está mais disponível", 410);
  }
  if (signatario.status === "concluida") return;
  if (signatario.status === "aguardando") {
    throw erroStatus("Aguardando a assinatura do participante anterior", 409);
  }
  if (signatario.status !== "pendente") throw erroStatus(`Assinatura ${signatario.status}`, 410);
  if (Date.parse(sessao.expira_em) <= Date.now()) throw erroStatus("Link de assinatura expirado", 410);
}

async function obterEmpresaRepresentante(ctx, workspaceId, representanteId) {
  const { data: representante, error } = await ctx.supabase.from("assinatura_wolf_representantes")
    .select("*").eq("id", representanteId).eq("workspace_id", workspaceId).eq("ativo", true).maybeSingle();
  if (error) throw error;
  if (!representante) throw erroStatus("Representante da empresa não encontrado", 404);
  const { data: empresa, error: empresaError } = await ctx.supabase.from("assinatura_wolf_empresas")
    .select("*").eq("id", representante.empresa_id).eq("workspace_id", workspaceId).eq("ativa", true).maybeSingle();
  if (empresaError) throw empresaError;
  if (!empresa) throw erroStatus("Cadastro jurídico do workspace não encontrado", 404);
  return { empresa, representante };
}

async function carregarOriginal(ctx, sessao, intermediario = false) {
  const arquivo = intermediario
    ? sessao.contrato_arquivo_intermediario
    : sessao.contrato_arquivo_original;
  if (!arquivo) throw new Error("Arquivo do contrato não encontrado");
  const caminho = base.caminhoSeguro(ctx, sessao.id, arquivo);
  if (!ctx.fs.existsSync(caminho)) throw new Error("Arquivo do contrato não encontrado");
  return { caminho, buffer: ctx.fs.readFileSync(caminho) };
}

async function prepararPdf(body) {
  const pdfBase64 = String(body.pdf_base64 || "").replace(/^data:application\/pdf;base64,/i, "");
  if (pdfBase64) {
    const original = Buffer.from(pdfBase64, "base64");
    if (!original.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("PDF enviado é inválido");
    return original;
  }
  const conteudo = String(body.conteudo || "").trim();
  if (conteudo.length < 30 || conteudo.length > 100000) {
    throw new Error("O contrato deve ter entre 30 e 100.000 caracteres");
  }
  return base.gerarContratoManualPdf({
    titulo: String(body.titulo || "Contrato").trim().slice(0, 160),
    conteudo,
    workspace_id: String(body.workspace_id || "").trim(),
    nome_signatario: String(body.nome_signatario || "").trim(),
    cpf: base.numeroLimpo(body.cpf),
  });
}

async function enviarConvite(ctx, sessao, signatario, token, caminho, primeiroEnvio = true) {
  const link = `${baseUrl(sessao && sessao.workspace_id)}/assinar/${token}`;
  const row = rowEnvio(sessao, signatario);
  const papel = rotuloPapel(signatario);
  const mensagemPadrao = "Olá, {{nome}}. Chegou a sua vez de assinar este contrato como {{papel}}. Revise e assine pelo link seguro: {{link}}";
  const mensagem = mensagemPadrao.replace("{{nome}}", signatario.nome).replace("{{papel}}", papel).replace("{{link}}", link);
  let whatsappEnviado = null;
  let erroWhatsapp = null;
  let viaFlow = false;
  if (sessao.canal_id && row.numero && opcoesSignatario(signatario, sessao).whatsapp_flow) {
    try {
      const numero = base.numeroLimpo(row.numero);
      const enviado = await flow.enviarConviteFlow(ctx, {
        sessao, signatario, token, papel,
        linkArquivo: `${baseUrl(sessao && sessao.workspace_id)}/api/assinatura-wolf/${token}/arquivo`,
        numero: numero.length <= 11 ? `55${numero}` : numero,
      });
      if (enviado) { viaFlow = true; whatsappEnviado = true; }
    } catch (error) {
      console.error("[Wolf Sign Flow] convite pelo WhatsApp falhou, seguindo com o link:", error.message);
      erroWhatsapp = `Assinatura pelo WhatsApp: ${error.message}`;
    }
  }
  if (sessao.canal_id && row.numero && !viaFlow) try {
    whatsappEnviado = true;
    await base.enviarPdf(
      ctx, row, caminho, sessao.contrato_nome,
      primeiroEnvio ? `📄 Contrato aguardando sua assinatura como ${papel}.` : `📄 Reenvio do contrato aguardando sua assinatura como ${papel}.`
    );
    await base.enviarTexto(ctx, row, mensagem);
  } catch (error) {
    whatsappEnviado = false;
    erroWhatsapp = error.message;
  }
  const email = await base.tentarEnviarEmailAssinatura(
    ctx, row, { link, caminho, filename: sessao.contrato_nome, concluida: false }
  );
  return {
    link,
    whatsapp_enviado: whatsappEnviado,
    erro_whatsapp: erroWhatsapp,
    email_enviado: email.enviado,
    erro_email: email.erro,
  };
}

async function criarEnvelope(ctx, body, contextoFluxo = null) {
  const workspaceId = String(body.workspace_id || "").trim();
  const canalInformado = Number(body.canal_id);
  const canalId = Number.isInteger(canalInformado) && canalInformado > 0 ? canalInformado : null;
  const numeroCliente = base.numeroLimpo(body.numero);
  const nomeCliente = String(body.nome_signatario || "").trim().slice(0, 180);
  const emailCliente = String(body.email_signatario || "").trim().slice(0, 200);
  const representanteId = String(body.representante_id || "").trim();
  if (!workspaceId) throw new Error("Workspace é obrigatório");
  if (nomeCliente.length < 3) throw new Error("Nome do cliente inválido");
  if (!emailValido(emailCliente)) throw new Error("E-mail do cliente inválido");
  if (!representanteId) throw new Error("Escolha quem assinará pela empresa");
  if (!(await base.moduloContratosLiberado(ctx, workspaceId))) throw erroStatus("Módulo não liberado", 403);
  if (canalId) {
    const canal = await ctx.validarCanalDoWorkspace(canalId, workspaceId);
    if (!canal?.ok) throw new Error(canal?.motivo || "Canal não pertence ao workspace");
  }
  const { empresa, representante } = await obterEmpresaRepresentante(ctx, workspaceId, representanteId);
  const original = await prepararPdf(body);
  if (!original.length || original.length > 10 * 1024 * 1024) throw new Error("Contrato vazio ou maior que 10 MB");

  const snapshot = {
    empresa_id: empresa.id,
    razao_social: empresa.razao_social,
    nome_fantasia: empresa.nome_fantasia,
    cnpj: empresa.cnpj,
    endereco_completo: empresa.endereco_completo,
    email: empresa.email,
    telefone: empresa.telefone,
    representante_id: representante.id,
    representante_nome: representante.nome,
    representante_cpf_final: cpfFinal(representante.cpf),
    representante_cargo: representante.cargo,
  };
  const adicionais = Array.isArray(body.participantes_adicionais) ? body.participantes_adicionais : [];
  if (adicionais.length > 18) throw new Error("O contrato aceita no máximo 20 signatários");
  const papeisPermitidos = new Set(["empresa", "cliente", "testemunha", "interveniente", "outro"]);
  const participantesBrutos = [
    {
      papel: "empresa", papel_label: "Representante da empresa",
      nome: representante.nome, cpf: representante.cpf, email: representante.email,
      numero: representante.numero, otp_meio: body.otp_meio_representante,
      assinatura_opcoes: normalizarOpcoes(body.assinatura_opcoes_representante, body.exigir_documento_identidade === true),
    },
    {
      papel: "cliente", papel_label: "Cliente/contratante",
      nome: nomeCliente, cpf: body.cpf, email: emailCliente,
      numero: numeroCliente, otp_meio: body.otp_meio_cliente,
      assinatura_opcoes: normalizarOpcoes(body.assinatura_opcoes_cliente, body.exigir_documento_identidade === true),
    },
    ...adicionais.map((item) => {
      const papel = papeisPermitidos.has(String(item?.papel || "").trim()) ? String(item.papel).trim() : "outro";
      return {
        papel,
        papel_label: String(item?.papel_label || rotuloPapel({ papel })).trim().slice(0, 80),
        nome: String(item?.nome || "").trim().slice(0, 180),
        cpf: item?.cpf,
        email: String(item?.email || "").trim().slice(0, 200),
        numero: item?.numero,
        otp_meio: item?.otp_meio,
        assinatura_opcoes: normalizarOpcoes(item?.assinatura_opcoes, body.exigir_documento_identidade === true),
      };
    }),
  ];
  const participantes = participantesBrutos.map(item => validarContatoSignatario(item, Boolean(canalId)));
  const tokens = participantes.map(() => ctx.crypto.randomBytes(TOKEN_BYTES).toString("base64url"));
  const expiraHoras = Math.max(1, Math.min(168, Number(body.expira_horas || 48)));
  const titulo = String(body.titulo || "Contrato").trim().slice(0, 160);
  const sessaoInsert = {
    workspace_id: workspaceId,
    canal_id: canalId,
    numero: numeroCliente || null,
    fluxo_id: contextoFluxo?.fluxoId || null,
    fluxo_sessao_id: contextoFluxo?.fluxoSessaoId || null,
    no_id: contextoFluxo?.noId || "manual-envelope",
    token_hash: base.hash(ctx.crypto, ctx.crypto.randomBytes(TOKEN_BYTES)),
    status: "pendente",
    modo_assinatura: "envelope_v1",
    nome_signatario: nomeCliente,
    cpf_ultimos4: cpfFinal(body.cpf),
    email_signatario: emailCliente,
    contrato_nome: base.nomeSeguro(`${titulo}.pdf`, "contrato.pdf"),
    contrato_arquivo_original: "original.pdf",
    contrato_hash_original: base.hash(ctx.crypto, original),
    selfie_capturada: false,
    exigir_localizacao: body.exigir_localizacao === true,
    exigir_documento_identidade: body.exigir_documento_identidade === true,
    biometria_status: "nao_verificada",
    expira_em: new Date(Date.now() + expiraHoras * 3600000).toISOString(),
    origem: body.proposta_id ? "crm" : (contextoFluxo ? "fluxo_ia" : "avulso"),
    proposta_id: body.proposta_id ? Number(body.proposta_id) : null,
    criado_por: String(body.criado_por || "").trim().slice(0, 200) || null,
  };
  const { data: sessao, error } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .insert(sessaoInsert).select("*").single();
  if (error) throw error;

  const signatariosInsert = participantes.map((participante, indice) => ({
    sessao_id: sessao.id,
    workspace_id: workspaceId,
    papel: participante.papel,
    papel_label: participante.papel_label,
    ordem: indice + 1,
    nome: participante.nome,
    cpf_ultimos4: cpfFinal(participante.cpf),
    email: participante.email,
    numero: participante.numero,
    otp_meio: participante.otp_meio,
    empresa_snapshot: { ...snapshot, assinatura_opcoes: participante.assinatura_opcoes },
    token_hash: base.hash(ctx.crypto, tokens[indice]),
    token_cifrado: cifrarToken(ctx, tokens[indice]),
    status: indice === 0 ? "pendente" : "aguardando",
  }));
  const { data: signatarios, error: signatariosError } = await ctx.supabase
    .from("assinatura_wolf_signatarios").insert(signatariosInsert).select("*");
  if (signatariosError) {
    await ctx.supabase.from("assinatura_wolf_sessoes").delete().eq("id", sessao.id);
    throw signatariosError;
  }
  const caminho = base.caminhoSeguro(ctx, sessao.id, "original.pdf");
  ctx.fs.writeFileSync(caminho, original, { mode: 0o600 });
  const primeiroSignatario = signatarios.find(item => item.ordem === 1);
  const entrega = await enviarConvite(ctx, sessao, primeiroSignatario, tokens[0], caminho, true);
  return { sessao, signatarios, entrega };
}


async function solicitarOtp(ctx, envelope) {
  validarDisponibilidade(envelope);
  const row = envelope.signatario;
  if (!opcoesSignatario(row, envelope.sessao).exigir_otp) throw erroStatus("Este participante nao precisa de codigo de confirmacao", 409);
  if (row.status === "concluida") throw erroStatus("Esta assinatura já foi concluída", 409);
  const agora = Date.now();
  if (row.otp_enviado_em && agora - Date.parse(row.otp_enviado_em) < OTP_INTERVALO_MS) {
    throw erroStatus("Aguarde um minuto antes de solicitar outro código", 429);
  }
  if (Number(row.otp_envios || 0) >= OTP_MAX_ENVIOS) throw erroStatus("Limite de códigos atingido", 429);
  const codigo = String(ctx.crypto.randomInt(100000, 1000000));
  const patch = {
    otp_hash: base.hmac(ctx.crypto, segredo(), `${row.id}:${codigo}`),
    otp_expira_em: new Date(agora + OTP_TTL_MS).toISOString(),
    otp_enviado_em: new Date(agora).toISOString(),
    otp_envios: Number(row.otp_envios || 0) + 1,
    otp_tentativas: 0,
    updated_at: new Date().toISOString(),
  };
  const { error } = await ctx.supabase.from("assinatura_wolf_signatarios").update(patch).eq("id", row.id);
  if (error) throw error;
  try {
    const destinatario = rowEnvio(envelope.sessao, row);
    if ((row.otp_meio || "whatsapp") === "email" || !envelope.sessao.canal_id) {
      await base.enviarEmailOtp(ctx, destinatario, codigo);
    } else {
      await base.enviarTexto(
        ctx, destinatario,
        `🔐 Seu código de confirmação Wolf Sign é ${codigo}. Ele expira em 10 minutos. Não compartilhe este código.`
      );
    }
      console.log(`[Wolf Sign OTP] envio aceito; registro=${row.id}`);
  } catch (error) {
    if (error.envioIncerto) throw error;
    const { error: rollbackError } = await ctx.supabase.from("assinatura_wolf_signatarios")
      .update({ otp_hash: row.otp_hash ?? null,
      otp_expira_em: row.otp_expira_em ?? null,
      otp_enviado_em: row.otp_enviado_em ?? null,
      otp_envios: row.otp_envios ?? 0,
      otp_tentativas: row.otp_tentativas ?? 0 }).eq("id", row.id).eq("otp_hash", patch.otp_hash);
    if (rollbackError) console.error("[Wolf Sign OTP] falha ao liberar nova tentativa:", rollbackError.code);
    throw error;
  }
}

async function validarOtp(ctx, signatario, codigo) {
  if (!/^\d{6}$/.test(String(codigo || ""))) throw new Error("Código inválido");
  if (!signatario.otp_hash || Date.parse(signatario.otp_expira_em) <= Date.now()) {
    throw erroStatus("Código expirado. Solicite um novo.", 410);
  }
  if (Number(signatario.otp_tentativas || 0) >= OTP_MAX_TENTATIVAS) {
    throw erroStatus("Limite de tentativas atingido", 429);
  }
  const recebido = base.hmac(ctx.crypto, segredo(), `${signatario.id}:${codigo}`);
  if (!base.compararSeguro(ctx.crypto, recebido, signatario.otp_hash)) {
    await ctx.supabase.from("assinatura_wolf_signatarios")
      .update({ otp_tentativas: Number(signatario.otp_tentativas || 0) + 1 })
      .eq("id", signatario.id);
    throw new Error("Código incorreto");
  }
}

function dadosEvidencia(req) {
  const body = req.body || {};
  return {
    ip: extrairIp(req),
    userAgent: String(req.headers["user-agent"] || "").slice(0, 500),
    latitude: Number.isFinite(Number(body.latitude)) ? Number(body.latitude) : null,
    longitude: Number.isFinite(Number(body.longitude)) ? Number(body.longitude) : null,
    precisao: Number.isFinite(Number(body.precisao)) ? Number(body.precisao) : null,
  };
}

async function anexarCertificadoEnvelope(ctx, bytes, sessao, signatarios) {
  const pdf = await PDFDocument.load(bytes);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const largura = 595.28;
  const altura = 841.89;
  let page;
  let y;

  function novaPagina(titulo = true) {
    page = pdf.addPage([largura, altura]);
    y = altura - 62;
    if (titulo) {
      page.drawText("CERTIFICADO CONSOLIDADO DE ASSINATURAS", {
        x: 48, y, size: 15, font: bold, color: rgb(0.08, 0.18, 0.35),
      });
      y -= 22;
      page.drawText("Envelope Wolf Sign com assinatura sequencial de todos os participantes", {
        x: 48, y, size: 9.5, font: regular,
      });
      y -= 32;
    }
  }

  function escrever(linha, destaque = false) {
    const partes = String(linha).match(/.{1,88}(?:\s|$)|.{1,88}/g) || [linha];
    if (y - (partes.length * 13) < 58) novaPagina(false);
    for (const parte of partes) {
      page.drawText(parte.trim(), { x: 48, y, size: destaque ? 9 : 8.5, font: destaque ? bold : regular });
      y -= 13;
    }
  }

  novaPagina(true);
  const empresaSigner = signatarios.find(item => item.papel === "empresa");
  const empresa = empresaSigner?.empresa_snapshot || signatarios[0]?.empresa_snapshot || {};
  escrever(`Envelope: ${sessao.id}`);
  escrever(`Documento original SHA-256: ${sessao.contrato_hash_original}`);
  escrever(`Empresa: ${empresa.razao_social || "não informada"}`);
  escrever(`CNPJ: ${empresa.cnpj || "não informado"}`);
  y -= 10;

  for (const participante of signatarios) {
    escrever(`${participante.ordem}. ${rotuloPapel(participante)} — ${participante.nome}`, true);
    const opcoes = opcoesSignatario(participante, sessao);
    escrever(`CPF final: ${participante.cpf_ultimos4 || "****"} | OTP: ${opcoes.exigir_otp ? participante.otp_meio || "whatsapp" : "nao solicitado"} | Status: ${participante.status}`);
    if (participante.auditoria?.whatsapp) {
      const w = participante.auditoria.whatsapp;
      escrever(`Assinado pelo WhatsApp: numero +${w.numero}; mensagem ${w.wamid}; confirmado em ${w.timestamp}`);
    } else {
      escrever(`Captura facial: ${opcoes.facial}; selfie recebida: ${participante.selfie_hash ? "sim" : "nao"}`);
    }
    escrever(`Assinatura em UTC: ${participante.assinatura_em || "não concluída"}`);
    escrever(`Hash da assinatura: ${participante.assinatura_hash || "não disponível"}`);
    escrever(`HMAC da auditoria: ${participante.auditoria_hmac || "não disponível"}`);
    escrever(`Documento de identidade: ${participante.documento_identidade_recebido_em ? "frente e verso recebidos" : opcoes.exigir_documento_identidade ? "obrigatório e não recebido" : "não exigido"}`);
    if (participante.documento_frente_hash) escrever(`SHA-256 da frente: ${participante.documento_frente_hash}`);
    if (participante.documento_verso_hash) escrever(`SHA-256 do verso: ${participante.documento_verso_hash}`);
    y -= 10;
  }

  escrever("Cada participante assinou conforme as exigencias registradas individualmente neste certificado.", true);
  escrever("Este certificado integra o documento e registra a manifestação de vontade dos participantes.");
  return Buffer.from(await pdf.save());
}

async function concluir(ctx, envelope, req, viaWhatsapp = null) {
  validarDisponibilidade(envelope);
  const body = req.body || {};
  const sessao = envelope.sessao;
  const opcoes = opcoesSignatario(envelope.signatario, sessao);
  let assinatura, selfie = null, documentoFrente = null, documentoVerso = null;
  if (viaWhatsapp) {
    // A "assinatura" é o registro da confirmação feita no WhatsApp.
    assinatura = Buffer.from(JSON.stringify(viaWhatsapp));
  } else {
    ({ assinatura, selfie, documentoFrente, documentoVerso } = validarColeta(base, opcoes, body));
    if (opcoes.exigir_otp) await validarOtp(ctx, envelope.signatario, body.otp);
  }
  const desafiosPermitidos = new Set(["rosto_enquadrado", "sorriso_solicitado", "movimento_esquerda_solicitado", "selfie_capturada"]);
  const selfieDesafios = (Array.isArray(body.selfie_desafios) ? body.selfie_desafios : []).filter(item => desafiosPermitidos.has(String(item?.etapa || ""))).slice(0, 8).map(item => ({ etapa: String(item.etapa), em: String(item.em || "").slice(0, 40) }));
  const dados = viaWhatsapp
    ? { ip: "nao aplicavel (confirmado pelo WhatsApp)", userAgent: `WhatsApp Flow - numero +${viaWhatsapp.numero} - mensagem ${viaWhatsapp.wamid}`, latitude: null, longitude: null, precisao: null }
    : dadosEvidencia(req);
  const signer = envelope.signatario;
  const entrada = await carregarOriginal(ctx, sessao, Number(signer.ordem) > 1);
  const virtual = {
    ...rowEnvio(sessao, signer),
    id: signer.id,
    assinatura_whatsapp: viaWhatsapp,
    assinatura_opcoes: opcoes,
    consentimento_texto: consentimento(opcoes),
    contrato_hash_original: base.hash(ctx.crypto, entrada.buffer),
  };
  const pdf = await base.gerarPdfAssinado(ctx, virtual, entrada.buffer, assinatura, selfie, dados);
  const prefixo = `${String(signer.ordem).padStart(2, "0")}-${signer.papel}`;
  const assinaturaArquivo = viaWhatsapp ? `assinatura-${prefixo}-whatsapp.json` : `assinatura-${prefixo}.png`;
  const selfieArquivo = selfie ? `selfie-${prefixo}.jpg` : null;
  const documentoFrenteArquivo = documentoFrente ? `documento-frente-${prefixo}.jpg` : null;
  const documentoVersoArquivo = documentoVerso ? `documento-verso-${prefixo}.jpg` : null;
  ctx.fs.writeFileSync(base.caminhoSeguro(ctx, sessao.id, assinaturaArquivo), assinatura, { mode: 0o600 });
  if (selfie && selfieArquivo) ctx.fs.writeFileSync(base.caminhoSeguro(ctx, sessao.id, selfieArquivo), selfie, { mode: 0o600 });
  if (documentoFrente && documentoFrenteArquivo) ctx.fs.writeFileSync(base.caminhoSeguro(ctx, sessao.id, documentoFrenteArquivo), documentoFrente, { mode: 0o600 });
  if (documentoVerso && documentoVersoArquivo) ctx.fs.writeFileSync(base.caminhoSeguro(ctx, sessao.id, documentoVersoArquivo), documentoVerso, { mode: 0o600 });
  const agora = new Date().toISOString();
  const signerPatch = {
    status: "concluida",
    assinatura_arquivo: assinaturaArquivo,
    assinatura_hash: pdf.assinaturaHash,
    selfie_arquivo: selfieArquivo,
    selfie_hash: pdf.selfieHash,
    biometria_status: selfie ? "selfie_evidencia" : "nao_solicitada",
    selfie_desafios: opcoes.facial === "guiada" ? selfieDesafios : [],
    documento_frente_arquivo: documentoFrenteArquivo,
    documento_frente_hash: documentoFrente ? base.hash(ctx.crypto, documentoFrente) : null,
    documento_verso_arquivo: documentoVersoArquivo,
    documento_verso_hash: documentoVerso ? base.hash(ctx.crypto, documentoVerso) : null,
    documento_identidade_recebido_em: documentoFrente && documentoVerso ? agora : null,
    consentimento_em: agora,
    assinatura_em: agora,
    ip_assinatura: dados.ip,
    user_agent: dados.userAgent,
    latitude: dados.latitude,
    longitude: dados.longitude,
    precisao_localizacao: dados.precisao,
    auditoria: pdf.auditoriaBase,
    auditoria_hmac: pdf.auditoriaHmac,
    otp_hash: null,
    updated_at: agora,
  };
  const { data: atualizada, error } = await ctx.supabase.from("assinatura_wolf_signatarios")
    .update(signerPatch).eq("id", signer.id).eq("status", "pendente").select("id").maybeSingle();
  if (error) throw error;
  if (!atualizada) throw new Error("A assinatura já foi processada");

  const proximo = envelope.signatarios
    .filter(item => Number(item.ordem) > Number(signer.ordem) && item.status === "aguardando")
    .sort((a, b) => Number(a.ordem) - Number(b.ordem))[0];
  if (proximo) {
    const intermediario = `contrato-assinado-etapa-${String(signer.ordem).padStart(2, "0")}.pdf`;
    const caminhoIntermediario = base.caminhoSeguro(ctx, sessao.id, intermediario);
    ctx.fs.writeFileSync(caminhoIntermediario, pdf.bytes, { mode: 0o600 });
    const { error: sessaoError } = await ctx.supabase.from("assinatura_wolf_sessoes")
      .update({ contrato_arquivo_intermediario: intermediario, updated_at: agora }).eq("id", sessao.id);
    if (sessaoError) throw sessaoError;
    const { data: proximoAtivo, error: proximoError } = await ctx.supabase.from("assinatura_wolf_signatarios")
      .update({ status: "pendente", updated_at: agora }).eq("id", proximo.id).eq("status", "aguardando").select("*").single();
    if (proximoError) throw proximoError;
    const tokenProximo = decifrarToken(ctx, proximoAtivo.token_cifrado);
    const entrega = await enviarConvite(
      ctx,
      { ...sessao, contrato_arquivo_intermediario: intermediario },
      proximoAtivo,
      tokenProximo,
      caminhoIntermediario,
      true
    );
    return {
      status: "aguardando_proximo",
      etapa_concluida: rotuloPapel(signer),
      proximo: rotuloPapel(proximoAtivo),
      entrega,
    };
  }

  const finalArquivo = "contrato-assinado.pdf";
  const signatariosConcluidos = await buscarSignatarios(ctx, sessao.id);
  const finalBytes = await anexarCertificadoEnvelope(ctx, pdf.bytes, sessao, signatariosConcluidos);
  const finalPath = base.caminhoSeguro(ctx, sessao.id, finalArquivo);
  ctx.fs.writeFileSync(finalPath, finalBytes, { mode: 0o600 });
  const patchSessao = {
    status: "concluida",
    contrato_arquivo_assinado: finalArquivo,
    contrato_hash_assinado: base.hash(ctx.crypto, finalBytes),
    assinatura_hash: pdf.assinaturaHash,
    selfie_hash: pdf.selfieHash,
    selfie_capturada: Boolean(selfie),
    biometria_status: selfie ? "selfie_evidencia" : "nao_solicitada",
    otp_confirmado_em: opcoes.exigir_otp ? agora : null,
    consentimento_versao: base.CONSENTIMENTO_VERSAO,
    consentimento_texto: consentimento(opcoes),
    consentimento_em: agora,
    assinatura_em: agora,
    concluida_em: agora,
    updated_at: agora,
  };
  const { error: sessaoError } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .update(patchSessao).eq("id", sessao.id).eq("status", "pendente");
  if (sessaoError) throw sessaoError;
  const nomeFinal = base.nomeSeguro(`contrato_assinado_${sessao.nome_signatario}.pdf`, "contrato_assinado.pdf");
  const signatarios = await buscarSignatarios(ctx, sessao.id);
  setImmediate(async () => {
    for (const participante of signatarios) {
      const row = rowEnvio({ ...sessao, ...patchSessao }, participante);
      if (sessao.canal_id && row.numero) {
        try {
          await base.enviarPdf(ctx, row, finalPath, nomeFinal, "✅ Todas as assinaturas foram concluídas. Segue o contrato final.");
        } catch (error) {
          console.error(`[Assinatura Wolf Envelope] falha ao enviar PDF final para ${rotuloPapel(participante)}:`, error.message);
        }
      }
      await base.tentarEnviarEmailAssinatura(ctx, row, { caminho: finalPath, filename: nomeFinal, concluida: true });
    }
    if (sessao.fluxo_id) {
      try { await base.retomarFluxo(ctx, { ...sessao, ...patchSessao }); }
      catch (error) { console.error("[Assinatura Wolf Envelope] erro ao retomar fluxo:", error.message); }
    }
  });
  return { status: "concluida", etapa_concluida: rotuloPapel(signer), hash: patchSessao.contrato_hash_assinado };
}


// Resposta do WhatsApp Flow: só conclui se veio do mesmo canal e do mesmo número do convite.
async function concluirViaWhatsapp(ctx, token, info) {
  const envelope = await buscarPorToken(ctx, token);
  validarDisponibilidade(envelope);
  const { sessao, signatario } = envelope;
  if (signatario.status === "concluida") throw new Error("A assinatura já foi processada");
  if (!opcoesSignatario(signatario, sessao).whatsapp_flow) throw new Error("Este participante não assina pelo WhatsApp");
  if (Number(sessao.canal_id) !== Number(info.canalId)) throw new Error("Resposta chegou por outro canal");
  if (!info.mesmoNumero(signatario.numero, info.numero)) throw new Error("Resposta veio de outro número");
  if (!info.aceite) throw new Error("Aceite dos termos não marcado");
  const reqFalso = { body: {}, headers: {}, socket: {} };
  return concluir(ctx, envelope, reqFalso, { numero: String(info.numero), wamid: String(info.wamid || ""), timestamp: info.timestamp, canal_id: Number(info.canalId) });
}

async function reenviar(ctx, id, body) {
  const workspaceId = String(body.workspace_id || "").trim();
  const sessao = await buscarSessao(ctx, id, workspaceId);
  const signatarios = await buscarSignatarios(ctx, sessao.id);
  if (sessao.status === "concluida") {
    const final = await carregarOriginal(ctx, { ...sessao, contrato_arquivo_original: sessao.contrato_arquivo_assinado });
    const filename = base.nomeSeguro(`contrato_assinado_${sessao.nome_signatario}.pdf`, "contrato_assinado.pdf");
    const entregas = [];
    for (const signer of signatarios) {
      const row = rowEnvio(sessao, signer);
      let enviado = null; let erro = null;
      if (sessao.canal_id && row.numero) {
        enviado = true;
        try { await base.enviarPdf(ctx, row, final.caminho, filename, "✅ Reenvio do contrato final assinado."); }
        catch (sendError) { enviado = false; erro = sendError.message; }
      }
      const email = await base.tentarEnviarEmailAssinatura(ctx, row, { caminho: final.caminho, filename, concluida: true });
      entregas.push({ papel: signer.papel, whatsapp_enviado: enviado, erro_whatsapp: erro, email_enviado: email.enviado, erro_email: email.erro });
    }
    return { sessao, signatarios, entregas };
  }
  const novaExpiracao = new Date(Date.now() + Math.max(1, Math.min(168, Number(body.expira_horas || 48))) * 3600000).toISOString();
  const { data: sessaoAtualizada, error: expiraError } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .update({ expira_em: novaExpiracao, updated_at: new Date().toISOString() })
    .eq("id", sessao.id).eq("workspace_id", workspaceId).select("*").single();
  if (expiraError) throw expiraError;
  Object.assign(sessao, sessaoAtualizada);
  const pendente = signatarios.find(item => item.status === "pendente");
  if (!pendente) throw new Error("Nenhum participante está aguardando assinatura");
  const token = decifrarToken(ctx, pendente.token_cifrado);
  const arquivo = await carregarOriginal(ctx, sessao, Number(pendente.ordem) > 1);
  const entrega = await enviarConvite(ctx, sessao, pendente, token, arquivo.caminho, false);
  return { sessao, signatarios, entregas: [{ papel: pendente.papel, ...entrega }] };
}

async function obterLinkPendente(ctx, id, signatarioId, body) {
  const workspaceId = String(body.workspace_id || "").trim();
  const sessao = await buscarSessao(ctx, id, workspaceId);
  if (["concluida", "excluida", "revogada"].includes(String(sessao.status || ""))) {
    throw erroStatus("Este contrato n?o possui assinatura pendente", 409);
  }

  const signatarios = await buscarSignatarios(ctx, sessao.id);
  const signatario = signatarios.find(item => String(item.id) === String(signatarioId));
  if (!signatario) throw erroStatus("Signat?rio n?o encontrado neste contrato", 404);
  if (signatario.status === "aguardando") {
    throw erroStatus("Este participante ainda aguarda a assinatura anterior", 409);
  }
  if (signatario.status !== "pendente") {
    throw erroStatus("Este participante n?o possui assinatura pendente", 409);
  }

  const expiraHoras = Math.max(1, Math.min(168, Number(body.expira_horas || 48)));
  if (!sessao.expira_em || Date.parse(sessao.expira_em) <= Date.now()) {
    const novaExpiracao = new Date(Date.now() + expiraHoras * 3600000).toISOString();
    const { error } = await ctx.supabase.from("assinatura_wolf_sessoes")
      .update({ expira_em: novaExpiracao, updated_at: new Date().toISOString() })
      .eq("id", sessao.id).eq("workspace_id", workspaceId);
    if (error) throw error;
  }

  const token = decifrarToken(ctx, signatario.token_cifrado);
  return {
    link: `${baseUrl(workspaceId)}/assinar/${token}`,
    signatario: dadosPublicos([signatario])[0],
  };
}

async function editarEnvelope(ctx, id, body) {
  const workspaceId = String(body.workspace_id || "").trim();
  const { data: anterior, error: anteriorError } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .select("*").eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
  if (anteriorError) throw anteriorError;
  if (!anterior) throw erroStatus("Contrato nao encontrado neste workspace", 404);
  const dados = { ...body, workspace_id: workspaceId };
  if (!String(dados.pdf_base64 || "") && !String(dados.conteudo || "").trim()) {
    const original = await carregarOriginal(ctx, anterior, false);
    dados.pdf_base64 = original.buffer.toString("base64");
  }
  if (!dados.proposta_id && anterior.proposta_id) dados.proposta_id = anterior.proposta_id;
  const criada = await criarEnvelope(ctx, dados);
  const agora = new Date().toISOString();
  const { error } = await ctx.supabase.from("assinatura_wolf_sessoes")
    .update({ status: "revogada", updated_at: agora })
    .eq("id", anterior.id).eq("workspace_id", workspaceId).neq("status", "concluida");
  if (error) throw error;
  const { error: signerError } = await ctx.supabase.from("assinatura_wolf_signatarios")
    .update({ status: "revogada", updated_at: agora })
    .eq("sessao_id", anterior.id).in("status", ["aguardando", "pendente"]);
  if (signerError) throw signerError;
  return criada;
}
function registrarRotas(ctx) {
  function responderErro(res, error) {
    const status = Number(error.statusCode || 400);
    res.status(status >= 400 && status <= 599 ? status : 500).json({ success: false, error: error.message });
  }

  ctx.app.get("/assinaturas-wolf/admin/capacidades", (req, res) => {
    if (!proxyValido(req)) return res.status(401).json({ success: false, error: "Acesso interno nao autorizado" });
    res.json({ success: true, opcoes_assinatura: true, whatsapp_flow: true });
  });

  ctx.app.post("/assinaturas-wolf/envelopes/admin/criar", async (req, res) => {
    try {
      if (!proxyValido(req)) return res.status(401).json({ success: false, error: "Acesso interno não autorizado" });
      const criada = await criarEnvelope(ctx, req.body || {});
      res.status(201).json({
        success: true,
        id: criada.sessao.id,
        status: criada.sessao.status,
        signatarios: dadosPublicos(criada.signatarios),
        entrega: criada.entrega,
      });
    } catch (error) { responderErro(res, error); }
  });

  ctx.app.post("/assinaturas-wolf/envelopes/admin/:id/reenviar", async (req, res) => {
    try {
      if (!proxyValido(req)) return res.status(401).json({ success: false, error: "Acesso interno não autorizado" });
      const resultado = await reenviar(ctx, String(req.params.id || ""), req.body || {});
      res.json({ success: true, id: resultado.sessao.id, status: resultado.sessao.status, signatarios: dadosPublicos(resultado.signatarios), entregas: resultado.entregas });
    } catch (error) { responderErro(res, error); }
  });

  ctx.app.post("/assinaturas-wolf/envelopes/admin/:id/signatarios/:signatarioId/link", async (req, res) => {
    try {
      if (!proxyValido(req)) return res.status(401).json({ success: false, error: "Acesso interno n?o autorizado" });
      const resultado = await obterLinkPendente(
        ctx,
        String(req.params.id || ""),
        String(req.params.signatarioId || ""),
        req.body || {}
      );
      res.json({ success: true, ...resultado });
    } catch (error) { responderErro(res, error); }
  });

  ctx.app.post("/assinaturas-wolf/envelopes/admin/:id/editar", async (req, res) => {
    try {
      if (!proxyValido(req)) return res.status(401).json({ success: false, error: "Acesso interno não autorizado" });
      const criada = await editarEnvelope(ctx, String(req.params.id || ""), req.body || {});
      res.status(201).json({
        success: true, id: criada.sessao.id, substitui_id: String(req.params.id || ""),
        status: criada.sessao.status, signatarios: dadosPublicos(criada.signatarios), entrega: criada.entrega,
      });
    } catch (error) { responderErro(res, error); }
  });
  ctx.app.get("/assinaturas-wolf/envelopes/:token", async (req, res) => {
    try {
      const envelope = await buscarPorToken(ctx, req.params.token);
      validarDisponibilidade(envelope);
      res.json({
        success: true,
        assinatura: {
          status: envelope.signatario.status,
          papel: envelope.signatario.papel,
          papel_label: rotuloPapel(envelope.signatario),
          otp_meio: envelope.signatario.otp_meio || "whatsapp",
          nome: envelope.signatario.nome,
          cpf_ultimos4: envelope.signatario.cpf_ultimos4,
          documento: envelope.sessao.contrato_nome,
          expira_em: envelope.sessao.expira_em,
          ...requisitosPublicos(envelope.signatario, envelope.sessao),
          exigir_localizacao: envelope.sessao.exigir_localizacao === true,
          biometria_status: envelope.signatario.biometria_status,
          consentimento_versao: base.CONSENTIMENTO_VERSAO,
          consentimento_texto: consentimento(opcoesSignatario(envelope.signatario, envelope.sessao)),
          signatarios: dadosPublicos(envelope.signatarios),
        },
      });
    } catch (error) { responderErro(res, error); }
  });

  ctx.app.get("/assinaturas-wolf/envelopes/:token/arquivo", async (req, res) => {
    try {
      const envelope = await buscarPorToken(ctx, req.params.token);
      validarDisponibilidade(envelope);
      const arquivo = await carregarOriginal(ctx, envelope.sessao, Number(envelope.signatario.ordem) > 1);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `inline; filename="${base.nomeSeguro(envelope.sessao.contrato_nome, "contrato.pdf")}"`);
      res.sendFile(arquivo.caminho);
    } catch (error) { responderErro(res, error); }
  });

  ctx.app.post("/assinaturas-wolf/envelopes/:token/otp", async (req, res) => {
    console.log("[Wolf Sign OTP] solicitacao recebida: envelope");
    try {
      const envelope = await buscarPorToken(ctx, req.params.token);
      await solicitarOtp(ctx, envelope);
      res.json({ success: true, message: "Código enviado" });
    } catch (error) {
      console.error("[Wolf Sign OTP] envio recusado:", error.message);
      responderErro(res, error);
    }
  });

  ctx.app.post("/assinaturas-wolf/envelopes/:token/concluir", async (req, res) => {
    try {
      const envelope = await buscarPorToken(ctx, req.params.token);
      const resultado = await concluir(ctx, envelope, req);
      res.json({ success: true, ...resultado });
    } catch (error) { responderErro(res, error); }
  });
}

module.exports = function assinaturaWolfEnvelopes(ctx) {
  registrarRotas(ctx);
  ctx.criarEnvelopeAssinaturaWolf = (body, contextoFluxo) => criarEnvelope(ctx, body, contextoFluxo);
  ctx.tratarFlowAssinatura = ({ canal, msg, verificado }) => flow.tratarRespostaFlow(ctx, {
    canal, msg, verificado,
    concluirViaWhatsapp: (token, info) => concluirViaWhatsapp(ctx, token, info),
  });
  ctx.buscarEnvelopeAssinaturaWolf = async (id, workspaceId) => {
    const sessao = await buscarSessao(ctx, id, workspaceId);
    return { sessao, signatarios: await buscarSignatarios(ctx, sessao.id) };
  };
  console.log("[Assinatura Wolf Envelope] assinatura sequencial multi-signatários e OTP por e-mail carregada");
  return ctx;
};

module.exports._test = {
  cifrarToken,
  decifrarToken,
  dadosPublicos,
  validarDisponibilidade,
  normalizarOtpMeio,
  rotuloPapel,
  validarContatoSignatario,
  criarEnvelope,
  solicitarOtp,
  concluir,
};
