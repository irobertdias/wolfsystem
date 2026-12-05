// Revisional: texto pronto para lembrar o cliente e resposta sugerida para cada motivo de recusa.
// Tudo aqui só monta texto — o vendedor revisa e envia pelo WhatsApp.

/** Motivos que o cliente pode tocar na página da proposta (o texto livre continua valendo). */
export const MOTIVOS_RECUSA = [
  "Vou pensar melhor",
  "Medo de ser golpe",
  "Estou com o nome negativado",
  "Não tenho como pagar os honorários",
  "Medo de perder o bem",
  "Já tenho advogado",
];

export type CategoriaRecusa = "pensar" | "golpe" | "nome" | "dinheiro" | "perder" | "advogado" | "outro";

export const ROTULO_RECUSA: Record<CategoriaRecusa, string> = {
  pensar: "Vai pensar",
  golpe: "Medo de golpe",
  nome: "Nome negativado",
  dinheiro: "Sem dinheiro",
  perder: "Medo de perder o bem",
  advogado: "Já tem advogado",
  outro: "Outro motivo",
};

const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function categoriaRecusa(motivo?: string | null): CategoriaRecusa {
  const t = sem(String(motivo || ""));
  if (!t.trim()) return "outro";
  if (/golpe|fraude|confi|seguranc|desconfi|verdade|real\b|piramide/.test(t)) return "golpe";
  if (/nome sujo|negativ|serasa|spc|restri|score/.test(t)) return "nome";
  if (/honorari|dinheiro|pagar|caro|valor|condic|grana|desempreg|apertad/.test(t)) return "dinheiro";
  if (/perder|tomar|busca e apreens|apreens|leil|retom/.test(t)) return "perder";
  if (/advogad|escritorio|outra empresa|ja tenho|ja estou|ja entrei/.test(t)) return "advogado";
  if (/pensar|depois|esposa|marido|famil|conversar|ver com|agora nao|mais tarde|tempo/.test(t)) return "pensar";
  return "outro";
}

const primeiro = (nome: string) => String(nome || "").trim().split(/\s+/)[0] || "";

/** Resposta sugerida para tentar reverter a recusa. */
export function respostaRecusa(motivo: string | null | undefined, cliente: string, vendedor?: string): string {
  const n = primeiro(cliente);
  const oi = n ? `Oi, ${n}!` : "Oi!";
  const assina = vendedor ? `\n\n${primeiro(vendedor)}` : "";
  switch (categoriaRecusa(motivo)) {
    case "pensar":
      return `${oi} Claro, é uma decisão importante. Posso te ajudar a pensar: quer que eu te mande um resumo curto com quanto você pode economizar e como funciona, para você mostrar em casa? Se preferir, a gente faz uma ligação rápida de 5 minutos com quem for decidir junto com você.${assina}`;
    case "golpe":
      return `${oi} Entendo totalmente a sua preocupação, hoje tem muito golpe mesmo. Por isso: você não paga nada antecipado para começar, tudo é feito por contrato assinado e com o nosso CNPJ, e você pode conferir a empresa antes. Se quiser, te passo o CNPJ e o endereço, ou podemos fazer uma chamada de vídeo para você ver com quem está falando.${assina}`;
    case "nome":
      return `${oi} Estar com o nome negativado não impede a revisão do contrato. Muitas vezes é justamente quem está apertado que mais se beneficia, porque a parcela pode baixar. Posso te explicar como fica no seu caso?${assina}`;
    case "dinheiro":
      return `${oi} Entendo. A ideia da revisão é justamente aliviar o seu bolso. Podemos ver juntos uma forma de pagamento que caiba no seu orçamento — me diz quanto ficaria confortável para você e eu vejo o que consigo fazer.${assina}`;
    case "perder":
      return `${oi} Essa é uma dúvida muito comum. Entrar com a revisão não faz você perder o bem: o pedido é para corrigir os juros cobrados a mais. Posso te explicar em 5 minutos como funciona e o que acontece em cada etapa?${assina}`;
    case "advogado":
      return `${oi} Que bom que você já está buscando seus direitos. Se quiser uma segunda opinião sem compromisso, posso comparar o que já foi feito com a nossa análise — às vezes aparece cobrança que ficou de fora.${assina}`;
    default:
      return `${oi} Obrigado por responder. Posso entender melhor o que fez você desistir? Às vezes tem um detalhe que dá para ajustar e a revisão ainda vale muito a pena para você.${assina}`;
  }
}

/** Lembrete para o cliente que não abriu ou deixou a proposta vencer. */
export function msgLembrete(cliente: string, link: string, horasValidade: number, abriu: boolean): string {
  const n = primeiro(cliente);
  const oi = n ? `Oi, ${n}, tudo bem?` : "Oi, tudo bem?";
  const prazo = horasValidade >= 48 ? `${Math.round(horasValidade / 24)} dias` : `${Math.max(1, Math.round(horasValidade))}h`;
  const corpo = abriu
    ? "Vi que você abriu a análise do seu financiamento. Ficou alguma dúvida? Posso te explicar rapidinho."
    : "Passando para lembrar da análise do seu financiamento — encontramos cobranças que podem ser revistas.";
  return `${oi} ${corpo}\n\nO link continua aqui:\n${link}\n\n⏳ Ele vale por mais ${prazo}.`;
}
