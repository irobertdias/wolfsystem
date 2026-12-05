// ═══════════════════════════════════════════════════════════════════════
// Lê a conversa do WhatsApp e separa os dados da proposta revisional
// (mesmo sem a IA na conversa): tipo, nome, CPF, banco, valor financiado,
// parcela, prazo, parcelas pagas/atrasadas, modelo e ano do veículo.
// Entende frases do cliente ("pago 1.200 de parcela") e respostas curtas a
// perguntas do vendedor ("Qual o valor da parcela?" → "2100").
// ═══════════════════════════════════════════════════════════════════════

export type MsgConversa = { de: string; mensagem: string };
export type TipoRev = "veiculo" | "imovel" | "emprestimo";
export type DadosExtraidos = {
  tipo?: TipoRev; nome?: string; documento?: string; telefone?: string;
  banco?: string; valor_financiado?: number; parcela_atual?: number; prazo?: number; pagas?: number; atrasadas?: number;
  modelo?: string; ano?: string; data_contrato?: string; modalidade_emprestimo?: string;
};
export type CampoRev = keyof DadosExtraidos;

export const ROTULOS: Record<CampoRev, string> = {
  tipo: "Tipo (veículo, imóvel ou empréstimo)", nome: "Nome", documento: "CPF", telefone: "Telefone", banco: "Banco",
  valor_financiado: "Valor financiado", parcela_atual: "Valor da parcela", prazo: "Prazo (nº de parcelas)", pagas: "Parcelas pagas",
  atrasadas: "Parcelas em atraso", modelo: "Modelo do veículo", ano: "Ano do veículo", data_contrato: "Data do contrato", modalidade_emprestimo: "Tipo de empréstimo",
};

const BANCOS: [RegExp, string][] = [
  [/\bsantander\b/i, "Santander"], [/\bita[uú](card)?\b/i, "Itaú"], [/\bbradesco\b/i, "Bradesco"], [/\bbanco do brasil\b|\bbb\b/i, "Banco do Brasil"],
  [/\bcaixa\b|\bcef\b/i, "Caixa Econômica Federal"], [/\bbv\b|\bvotorantim\b/i, "BV"], [/\bpan\b|\bpanamericano\b/i, "Banco PAN"],
  [/\bvolkswagen\b|\bvw\b/i, "Volkswagen"], [/\btoyota\b/i, "Banco Toyota"], [/\bhonda\b/i, "Banco Honda"], [/\byamaha\b/i, "Banco Yamaha"],
  [/\bsafra\b/i, "Safra"], [/\bdaycoval\b/i, "Daycoval"], [/\baymor[eé]\b/i, "Aymoré"], [/\bomni\b/i, "Omni"], [/\bsicredi\b/i, "Sicredi"],
  [/\bsicoob\b/i, "Sicoob"], [/\bbmg\b/i, "BMG"], [/\bmercantil\b/i, "Mercantil"], [/\bc6\b/i, "C6 Bank"], [/\binter\b/i, "Banco Inter"],
  [/\bnubank\b/i, "Nubank"], [/\bbanrisul\b/i, "Banrisul"], [/\bgm\b|\bchevrolet\b/i, "Banco GM"], [/\bfiat\b/i, "Banco Fiat"],
  [/\bford\b/i, "Ford Credit"], [/\brenault\b|\brci\b/i, "Banco RCI (Renault)"], [/\bhyundai\b/i, "Hyundai Capital"], [/\bporto seguro\b/i, "Porto Seguro"],
  [/\bcreditas\b/i, "Creditas"], [/\bagibank\b|\bagi\b/i, "Agibank"], [/\bol[eé]\b/i, "Olé Consignado"], [/\bcrefisa\b/i, "Crefisa"], [/\bpicpay\b/i, "PicPay"],
];
const MODELOS = /\b(onix|prisma|tracker|s10|cruze|spin|cobalt|celta|corsa|hb20s?|creta|tucson|gol|polo|virtus|t-?cross|nivus|saveiro|amarok|fox|up|voyage|jetta|kwid|sandero|logan|duster|oroch|captur|strada|toro|argo|cronos|mobi|uno|palio|siena|fiorino|pulse|fastback|ka|ecosport|ranger|fiesta|focus|corolla|yaris|etios|hilux|sw4|civic|city|fit|hr-?v|wr-?v|cg ?160|cg|biz|pop|bros|fazer|factor|xre|nmax|pcx|renegade|compass|commander|kicks|versa|frontier|march|sentra|208|2008|3008|c3|c4|tiggo|outlander|l200|pajero|asx|lancer|sportage|cerato|picanto|hr|ix35|azera|elantra)\b/i;

/** "R$ 2.100,79" | "2100" | "2 mil" | "35 mil" → número. */
export function dinheiro(s: string): number | undefined {
  const t = String(s || "").toLowerCase().replace(/r\$\s*/g, "").trim();
  const mil = t.match(/^(\d+(?:[.,]\d+)?)\s*(mil|k)\b/);
  if (mil) return Math.round(Number(mil[1].replace(",", ".")) * 1000);
  const m = t.match(/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|^\d+(?:,\d{1,2})?|^\d+(?:\.\d{1,2})?/);
  if (!m) return undefined;
  let v = m[0];
  if (/,\d{1,2}$/.test(v)) v = v.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(v)) v = v.replace(/\./g, "");
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}
const NUM_DINHEIRO = String.raw`(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?(?:\s*(?:mil|k)\b)?)`;

/** Palavra-chave da pergunta do vendedor → campo que a resposta curta preenche. */
function campoDaPergunta(t: string): CampoRev | undefined {
  if (/parcela.{0,25}(valor|quanto|paga)|valor.{0,15}parcela|quanto.{0,15}parcela/i.test(t)) return "parcela_atual";
  if (/quantas.{0,20}(pag|j[aá])|parcelas?.{0,10}pagas|j[aá].{0,10}pagou/i.test(t)) return "pagas";
  if (/atras/i.test(t)) return "atrasadas";
  if (/prazo|quantas.{0,10}parcelas|em quantas vezes|quantas vezes/i.test(t)) return "prazo";
  if (/financi|valor.{0,15}(carro|ve[ií]culo|im[oó]vel|empr[eé]stimo|contrato|total)|quanto.{0,15}(pegou|financiou)/i.test(t)) return "valor_financiado";
  if (/qual.{0,10}banco|banco.{0,10}(financ|é|e\b)|financeira/i.test(t)) return "banco";
  if (/modelo|qual.{0,10}(carro|moto)/i.test(t)) return "modelo";
  if (/\bano\b/i.test(t)) return "ano";
  if (/\bcpf\b/i.test(t)) return "documento";
  if (/seu nome|nome completo/i.test(t)) return "nome";
  return undefined;
}

export function extrairDadosConversa(msgs: MsgConversa[], contato: { nome?: string; numero?: string } = {}): DadosExtraidos {
  const d: DadosExtraidos = {};
  const nomeContato = String(contato.nome || "").trim();
  if (nomeContato && !/^\+?\d[\d\s()-]*$/.test(nomeContato)) d.nome = nomeContato;
  if (contato.numero) d.telefone = String(contato.numero).replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  let pergunta: CampoRev | undefined;
  for (const m of msgs) {
    const texto = String(m.mensagem || "").replace(/^\*[^*\n]+\*\n/, "").replace(/\[[^\]]+\]/g, " ").trim();
    if (!texto) continue;
    if (m.de !== "cliente") { pergunta = campoDaPergunta(texto); continue; }
    const t = texto.toLowerCase();
    // tipo
    if (/consignad/.test(t)) { d.tipo = "emprestimo"; d.modalidade_emprestimo = "consignado"; }
    else if (/empr[eé]stimo|cr[eé]dito pessoal/.test(t)) { d.tipo ||= "emprestimo"; d.modalidade_emprestimo ||= "pessoal"; }
    if (/\b(carro|moto|ve[ií]culo|caminh[aã]o|caminhonete|automóvel)\b/.test(t)) d.tipo = d.tipo === "emprestimo" ? d.tipo : "veiculo";
    if (/\b(casa|apartamento|ap\b|im[oó]vel|terreno|minha casa minha vida|habitacional)\b/.test(t)) d.tipo = d.tipo || "imovel";
    // CPF
    const cpf = texto.match(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/);
    if (cpf) d.documento = cpf[0].replace(/\D/g, "").replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
    // banco
    for (const [re, nome] of BANCOS) if (re.test(texto)) { d.banco = nome; break; }
    // modelo / ano
    const mod = texto.match(MODELOS);
    if (mod) d.modelo = mod[1].toUpperCase() === mod[1] ? mod[1] : mod[1].charAt(0).toUpperCase() + mod[1].slice(1);
    const ano = texto.match(/\b(19[89]\d|20[0-3]\d)(?:\s*\/\s*(\d{2,4}))?\b/);
    if (ano && (/(ano|modelo|carro|moto|\/)/i.test(t) || pergunta === "ano")) d.ano = ano[2] ? `${ano[1]}/${ano[2]}` : ano[1];
    // frases com valores
    const parc = t.match(new RegExp(`parcela[^\\d]{0,25}${NUM_DINHEIRO}`)) || t.match(new RegExp(`${NUM_DINHEIRO}[^\\d]{0,6}(?:de|por|a)\\s*parcela`));
    if (parc) d.parcela_atual = dinheiro(parc[1]);
    const fin = t.match(new RegExp(`(?:financi\\w*|peguei|emprest\\w*|valor do (?:carro|ve[ií]culo|im[oó]vel|contrato|financiamento))[^\\d]{0,30}${NUM_DINHEIRO}`));
    if (fin) { const v = dinheiro(fin[1]); if (v && v >= 1000) d.valor_financiado = v; }
    const prazo = t.match(/\b(\d{2,3})\s*(?:x\b|vezes|parcelas|meses)/);
    if (prazo && !/pag|atras/.test(t.slice(Math.max(0, (prazo.index || 0) - 15), (prazo.index || 0)))) { const n = Number(prazo[1]); if (n >= 6 && n <= 420) d.prazo = n; }
    const pagas = t.match(/(?:paguei|pagas?|pago|j[aá] foram|faltam)\D{0,12}(\d{1,3})\b/) || t.match(/\b(\d{1,3})\s*(?:parcelas?\s*)?pagas/);
    if (pagas && !/faltam/.test(pagas[0])) { const n = Number(pagas[1]); if (n >= 0 && n <= 420) d.pagas = n; }
    if (/n[aã]o.{0,10}atras|em dia|nenhuma atrasada|tudo em dia/.test(t)) d.atrasadas = 0;
    const atr = t.match(/\b(\d{1,3})\s*(?:parcelas?\s*)?(?:em\s*)?atras/);
    if (atr) d.atrasadas = Number(atr[1]);
    const data = t.match(/(?:contrato|financiei|peguei|assinei|comprei)[^\d]{0,25}(\d{1,2})\/(\d{4})/);
    if (data) d.data_contrato = `${data[2]}-${data[1].padStart(2, "0")}`;
    // resposta curta à pergunta do vendedor ("2100", "48", "santander", "6")
    if (pergunta) {
      const so = t.replace(/[^\d.,a-z\s$]/gi, "").trim();
      if (["parcela_atual", "valor_financiado"].includes(pergunta)) { const v = dinheiro(so.match(new RegExp(NUM_DINHEIRO))?.[1] || ""); if (v) (d as any)[pergunta] = v; }
      else if (["prazo", "pagas", "atrasadas"].includes(pergunta)) { const n = so.match(/\b(\d{1,3})\b/); if (n) (d as any)[pergunta] = Number(n[1]); else if (pergunta === "atrasadas" && /n[aã]o|nenhuma|zero/.test(t)) d.atrasadas = 0; }
      else if (pergunta === "ano") { const a = so.match(/\b(19[89]\d|20[0-3]\d)\b/); if (a) d.ano = a[1]; }
      else if (pergunta === "nome" && /^[a-zà-ú\s']{5,80}$/i.test(texto) && texto.trim().split(/\s+/).length >= 2) d.nome = texto.trim().replace(/\s+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      pergunta = undefined;
    }
  }
  if (d.parcela_atual && d.valor_financiado && d.valor_financiado < d.parcela_atual) delete d.valor_financiado;
  return d;
}

/** Campos que faltam para gerar a proposta, conforme o tipo. */
export function camposFaltando(d: DadosExtraidos): CampoRev[] {
  const base: CampoRev[] = ["tipo", "nome", "documento", "banco", "valor_financiado", "parcela_atual", "prazo", "pagas"];
  const extra: CampoRev[] = d.tipo === "veiculo" ? ["modelo", "ano"] : [];
  return [...base, ...extra].filter((k) => d[k] === undefined || d[k] === "");
}

/** Dados → texto para a URL (?pre=) e de volta. */
export function codificarPre(d: DadosExtraidos): string {
  const bytes = new TextEncoder().encode(JSON.stringify(d));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function lerPre(s: string | null | undefined): DadosExtraidos | null {
  if (!s) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    const d = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return d && typeof d === "object" ? (d as DadosExtraidos) : null;
  } catch { return null; }
}

/** Mensagem pronta pedindo só o que falta. */
export function mensagemPedirFaltantes(d: DadosExtraidos): string {
  const f = camposFaltando(d).filter((k) => k !== "nome" || !d.nome);
  if (!f.length) return "";
  const pergunta: Partial<Record<CampoRev, string>> = {
    tipo: "é financiamento de veículo, de imóvel ou um empréstimo?", nome: "seu nome completo", documento: "seu CPF",
    banco: "qual o banco ou financeira", valor_financiado: "o valor que foi financiado (ou emprestado)", parcela_atual: "o valor da parcela hoje",
    prazo: "em quantas parcelas foi o contrato", pagas: "quantas parcelas você já pagou", modelo: "o modelo do veículo", ano: "o ano do veículo",
  };
  const itens = f.map((k) => pergunta[k]).filter(Boolean) as string[];
  const primeiro = d.nome ? d.nome.split(" ")[0] : "";
  return `${primeiro ? primeiro + ", p" : "P"}ara eu montar sua análise certinha, me passa por favor:\n${itens.map((i) => `• ${i}`).join("\n")}\n\nSe tiver o contrato ou o carnê, pode mandar uma foto que ajuda também 😉`;
}
