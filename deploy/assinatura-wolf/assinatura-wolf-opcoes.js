"use strict";
function normalizarOpcoes(valor, documentoPadrao = false) {
  if (valor != null && (typeof valor !== "object" || Array.isArray(valor))) throw new Error("Opcoes de assinatura invalidas");
  const input = valor || {};
  for (const key of ["exigir_otp", "exigir_documento_identidade", "whatsapp_flow"]) if (input[key] != null && typeof input[key] !== "boolean") throw new Error("Opcao de assinatura invalida: " + key);
  const facial = input.facial ?? "foto";
  if (!["nenhuma", "foto", "guiada"].includes(facial)) throw new Error("Tipo de captura facial invalido");
  // Assinatura rápida pelo WhatsApp: a prova é o próprio número; sem código, selfie ou documento.
  if (input.whatsapp_flow === true) return { exigir_otp: false, facial: "nenhuma", exigir_documento_identidade: false, whatsapp_flow: true };
  return { exigir_otp: input.exigir_otp ?? true, facial, exigir_documento_identidade: input.exigir_documento_identidade ?? documentoPadrao, whatsapp_flow: false };
}
function opcoesSignatario(signatario, sessao = {}) {
  return normalizarOpcoes(signatario.empresa_snapshot?.assinatura_opcoes, sessao.exigir_documento_identidade === true);
}
function requisitosPublicos(signatario, sessao = {}) {
  const opcoes = opcoesSignatario(signatario, sessao);
  return { assinatura_opcoes: opcoes, exigir_otp: opcoes.exigir_otp, exigir_selfie: opcoes.facial !== "nenhuma", selfie_modo: opcoes.facial, exigir_documento_identidade: opcoes.exigir_documento_identidade, whatsapp_flow: opcoes.whatsapp_flow === true };
}
function consentimento(opcoes) {
  if (opcoes.whatsapp_flow) return "Declaro que li o contrato e, ao tocar em Assinar no meu WhatsApp, reconheco este procedimento como minha assinatura eletronica e autorizo o registro do meu numero de WhatsApp, data, hora e identificador da mensagem para comprovar esta assinatura e sua integridade.";
  const itens = ["assinatura", "IP, data, hora e dados tecnicos"];
  if (opcoes.facial !== "nenhuma") itens.push(opcoes.facial === "guiada" ? "captura facial guiada" : "foto facial");
  if (opcoes.exigir_otp) itens.push("codigo de confirmacao");
  if (opcoes.exigir_documento_identidade) itens.push("imagens do documento de identidade");
  return "Declaro que li o contrato, reconheco este procedimento como minha assinatura eletronica e autorizo a coleta de " + itens.join(", ") + " para comprovar esta assinatura e sua integridade.";
}
function validarColeta(base, opcoes, body) {
  if (body.aceite_contrato !== true || body.aceite_assinatura_eletronica !== true || body.aceite_selfie !== true) throw new Error("Aceite os consentimentos da assinatura");
  const assinatura = base.parseDataUrl(body.assinatura, ["image/png"]).buffer;
  const selfie = opcoes.facial !== "nenhuma" ? base.parseDataUrl(body.selfie, ["image/jpeg", "image/png"]).buffer : null;
  const documentoFrente = opcoes.exigir_documento_identidade ? base.parseDataUrl(body.documento_frente, ["image/jpeg", "image/png"]).buffer : null;
  const documentoVerso = opcoes.exigir_documento_identidade ? base.parseDataUrl(body.documento_verso, ["image/jpeg", "image/png"]).buffer : null;
  if (opcoes.facial === "guiada") {
    const etapas = new Set((Array.isArray(body.selfie_desafios) ? body.selfie_desafios : []).map(item => item?.etapa));
    if (!["rosto_enquadrado", "sorriso_solicitado", "movimento_esquerda_solicitado", "selfie_capturada"].every(etapa => etapas.has(etapa))) throw new Error("Conclua a captura facial guiada");
  }
  return { assinatura, selfie, documentoFrente, documentoVerso };
}
module.exports = { normalizarOpcoes, opcoesSignatario, requisitosPublicos, consentimento, validarColeta };
