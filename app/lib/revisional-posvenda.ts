// Pós-venda do revisional: mensagens prontas que o vendedor revisa e envia ao cliente
// depois da assinatura (boas-vindas, pedido de indicação e pedido de avaliação).
// Nada é enviado sozinho: o texto vai para o campo de mensagem do chat ou para o WhatsApp.

export type ConfigPosVenda = {
  msg_boas_vindas?: string;   // texto com {nome}, {vendedor}, {empresa}
  premio_indicacao?: string;  // ex.: "R$ 100 no PIX para cada indicação que fechar"
  link_avaliacao?: string;    // link de avaliação no Google
};

export const BOAS_VINDAS_PADRAO =
  "{nome}, seja muito bem-vindo(a) à {empresa}! 🎉\n\nSeu contrato foi assinado e a revisão já começou. Os próximos passos:\n\n1️⃣ Nossa equipe confere os documentos e o contrato do banco (até 2 dias úteis).\n2️⃣ Montamos o pedido de revisão com os cálculos.\n3️⃣ Te aviso aqui em cada etapa — você não precisa fazer nada agora.\n\nQualquer dúvida é só me chamar. Eu sou {vendedor} e vou te acompanhar. 🤝";

const primeiro = (s: unknown) => String(s || "").trim().split(/\s+/)[0] || "";
const trocar = (t: string, v: Record<string, string>) => t.replace(/\{(\w+)\}/g, (m, k) => (k in v ? v[k] : m));

export function msgBoasVindas(cfg: ConfigPosVenda, cliente: string, vendedor: string, empresa: string) {
  return trocar(String(cfg.msg_boas_vindas || "").trim() || BOAS_VINDAS_PADRAO, { nome: primeiro(cliente), vendedor: primeiro(vendedor) || "seu consultor", empresa: empresa || "nossa equipe" }).replace(/\s+\n/g, "\n");
}

// O amigo indicado manda a frase "fui indicado(a) por <nome>": o servidor reconhece,
// marca a conversa com a etiqueta "Indicação" e avisa quem atende o cliente que indicou.
export function frasePadraoIndicacao(cliente: string) {
  return `Olá! Fui indicado(a) por ${String(cliente || "").trim()} e quero ver se meu financiamento tem juros abusivos.`;
}

export function msgIndicacao(cfg: ConfigPosVenda, cliente: string, whatsappEmpresa?: string) {
  const fone = String(whatsappEmpresa || "").replace(/\D/g, "");
  const link = fone.length >= 10 ? `https://wa.me/${fone.startsWith("55") ? fone : "55" + fone}?text=${encodeURIComponent(frasePadraoIndicacao(cliente))}` : "";
  const premio = String(cfg.premio_indicacao || "").trim();
  return `${primeiro(cliente)}, uma ajuda rápida? 🙏\n\nSe você conhece alguém com carro, moto ou empréstimo pagando juros altos, indica a gente!${premio ? `\n\n🎁 ${premio}.` : ""}\n\n${link ? `É só mandar este link para a pessoa:\n${link}` : `É só a pessoa me chamar aqui neste número e falar que foi indicada por você.`}`;
}

export function msgAvaliacao(cfg: ConfigPosVenda, cliente: string) {
  const link = String(cfg.link_avaliacao || "").trim();
  return `${primeiro(cliente)}, obrigado pela confiança! 💚\n\nDe 0 a 10, quanto você recomendaria a gente para um amigo?${link ? `\n\nSe puder deixar uma avaliação no Google, ajuda muito outras pessoas a nos encontrarem (leva 1 minuto):\n${link}` : ""}`;
}
