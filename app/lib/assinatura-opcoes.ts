export type OpcoesAssinatura = {
  exigir_otp: boolean;
  facial: "nenhuma" | "foto" | "guiada";
  exigir_documento_identidade: boolean;
  /** Assinatura rápida pelo WhatsApp (tela dentro do WhatsApp; só canal da API oficial). */
  whatsapp_flow?: boolean;
};

export function opcoesAssinatura(valor?: Partial<OpcoesAssinatura>, documentoPadrao = false): OpcoesAssinatura {
  if (valor?.whatsapp_flow === true) return { exigir_otp: false, facial: "nenhuma", exigir_documento_identidade: false, whatsapp_flow: true };
  return {
    exigir_otp: valor?.exigir_otp ?? true,
    facial: valor?.facial ?? "foto",
    exigir_documento_identidade: valor?.exigir_documento_identidade ?? documentoPadrao,
  };
}
