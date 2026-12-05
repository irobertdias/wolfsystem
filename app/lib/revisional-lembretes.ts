// Revisional: textos prontos do bloco 6 (assinar, documentos, cliente parado, prazos)
// e o Pix "copia e cola" com valor. Tudo aqui só monta texto — o vendedor revisa e envia.

const primeiro = (nome: unknown) => {
  const p = String(nome || "").trim().split(/\s+/)[0] || "";
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : "";
};
const oi = (nome: unknown) => `Oi${primeiro(nome) ? " " + primeiro(nome) : ""}!`;

/** 6.1 — aceitou a proposta e ainda não assinou o contrato. */
export function msgAssinar(cliente: unknown, link: string, vendedor?: string) {
  return [
    `${oi(cliente)} Tudo bem? 😊`,
    "Falta só um passo para começarmos a revisão do seu contrato: a assinatura.",
    link ? `É rapidinho, pelo celular mesmo:\n${link}` : "Te mandei o link da assinatura por aqui — é rapidinho, pelo celular mesmo.",
    "Se aparecer qualquer dúvida no caminho, me chama que eu te ajudo.",
    vendedor ? `— ${primeiro(vendedor)}` : "",
  ].filter(Boolean).join("\n\n");
}

/** 6.3 — pede só os documentos que ainda faltam (com o link da área do cliente, se houver). */
export function msgFaltaDocs(cliente: unknown, faltam: string[], link?: string) {
  const lista = faltam.map((f) => `• ${f}`).join("\n");
  return [
    `${oi(cliente)} Tudo certo? 😊`,
    `Para seguir com o seu processo, ainda preciso de:\n${lista}`,
    link ? `Pode mandar por este link (é só tirar a foto pelo celular):\n${link}` : "Pode tirar a foto e me mandar por aqui mesmo.",
    "Obrigado!",
  ].join("\n\n");
}

/** 6.5 — cliente sem contato há muitos dias: texto conforme a situação. */
export function msgSemContato(cliente: unknown, situacao: string, dias: number) {
  const corpo: Record<string, string> = {
    aceita: "Passando para saber se ficou alguma dúvida para seguirmos com a revisão do seu contrato. Posso te ajudar com o próximo passo?",
    assinando: "Vi que a assinatura do contrato ainda está pendente. Quer que eu te mande o link de novo?",
    assinada: "Passando para dar notícia: seu processo segue em andamento por aqui. Qualquer novidade eu te aviso. Precisa de algo?",
  };
  return `${oi(cliente)} Tudo bem? 😊\n\n${corpo[situacao] || corpo.assinada}${dias >= 30 ? "\n\nDesculpe a demora em falar com você!" : ""}`;
}

/** 6.6 — lembrete do prazo/audiência para o cliente (quando ele precisa comparecer ou saber). */
export function msgPrazoCliente(cliente: unknown, titulo: string, quando: string) {
  return `${oi(cliente)} Tudo bem?\n\nLembrete: ${titulo.toLowerCase()} no dia ${quando}. Qualquer dúvida, me chama por aqui.`;
}

// ── Pix "copia e cola" (BR Code estático com valor) ────────────────────────
const campo = (id: string, v: string) => `${id}${String(v.length).padStart(2, "0")}${v}`;
function crc16(s: string) {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
const limpar = (s: string, max: number) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").trim().slice(0, max);

/** Normaliza a chave: CPF/CNPJ e telefone só com dígitos (telefone com +55), e-mail e aleatória como vieram. */
export function chavePix(chave: string) {
  const c = String(chave || "").trim();
  if (!c) return "";
  if (c.includes("@") || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(c)) return c.toLowerCase();
  const d = c.replace(/\D/g, "");
  if (c.startsWith("+") || (d.length === 13 && d.startsWith("55"))) return "+" + d;
  if (c.includes("(") && (d.length === 10 || d.length === 11)) return "+55" + d; // (62) 99999-9999
  return d.length === 11 || d.length === 14 ? d : c;
}

export function pixCopiaECola({ chave, nome, cidade, valor, txid }: { chave: string; nome: string; cidade: string; valor?: number; txid?: string }) {
  const k = chavePix(chave);
  if (!k) return "";
  const conta = campo("00", "br.gov.bcb.pix") + campo("01", k);
  const ref = limpar(txid || "***", 25).replace(/\s/g, "") || "***";
  const corpo = campo("00", "01") + campo("26", conta) + campo("52", "0000") + campo("53", "986")
    + (valor && valor > 0 ? campo("54", valor.toFixed(2)) : "")
    + campo("58", "BR") + campo("59", limpar(nome || "Recebedor", 25) || "Recebedor") + campo("60", limpar(cidade || "Brasil", 15) || "Brasil")
    + campo("62", campo("05", ref)) + "6304";
  return corpo + crc16(corpo);
}
