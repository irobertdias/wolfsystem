// Cálculos do módulo Revisional (imobiliário, veículo e empréstimo).
// Usado no painel (prévia ao vivo) e no servidor (valor gravado na proposta).
// O servidor sempre recalcula: o cliente nunca recebe um número enviado pelo navegador.
//
// Cálculo automático: com valor financiado, prazo, parcelas pagas e a taxa do
// contrato, o sistema estima sozinho juros, amortização, saldo devedor e parcela
// (SAC ou PRICE). O que o consultor digitar do boleto/extrato tem prioridade.
// A taxa média de mercado vem do Banco Central (séries SGS, ver /api/revisional/taxa-media).

// "emprestimo": empréstimo pessoal/consignado. Usa o mesmo cálculo do veículo
// (parcelas fixas, taxa descoberta pela parcela), sem modelo/ano/balão.
export type TipoRevisional = "imovel" | "veiculo" | "emprestimo";
export type MetodoCorrecao = "percentual" | "taxa" | "bacen";

export const TIPOS_REVISIONAL: TipoRevisional[] = ["imovel", "veiculo", "emprestimo"];
export function tipoRevisional(v: unknown): TipoRevisional {
  return v === "veiculo" || v === "emprestimo" ? v : "imovel";
}
export const NOME_TIPO: Record<TipoRevisional, string> = { imovel: "Imóvel", veiculo: "Veículo", emprestimo: "Empréstimo" };

/** Modalidades de empréstimo, cada uma com a sua série de taxa média do Banco Central (SGS, % a.m., PF, recursos livres). */
export const MODALIDADES_EMPRESTIMO = [
  { key: "pessoal", label: "Empréstimo pessoal (não consignado)", serie: 25464 },
  { key: "consignado", label: "Consignado", serie: 25465 }, // consignado total (INSS, servidor e CLT juntos)
] as const;
export type ModalidadeEmprestimo = (typeof MODALIDADES_EMPRESTIMO)[number]["key"];
/** Propostas antigas guardaram consignado_inss / _publico / _privado: hoje é tudo "consignado". */
export function modalidadeEmprestimo(v: unknown): ModalidadeEmprestimo {
  if (typeof v === "string" && v.startsWith("consignado")) return "consignado";
  return (MODALIDADES_EMPRESTIMO.find((m) => m.key === v)?.key || "pessoal") as ModalidadeEmprestimo;
}
export const nomeModalidadeEmprestimo = (v: unknown) => MODALIDADES_EMPRESTIMO.find((m) => m.key === modalidadeEmprestimo(v))?.label || "Empréstimo pessoal";

export type DadosImovel = {
  banco: string;
  valor_financiado: number;
  prazo: number;
  pagas: number;
  atrasadas: number;
  pausa: boolean;
  modalidade: "SAC" | "PRICE";
  taxa_anual: number;          // % a.a. do contrato (opcional; habilita o cálculo automático)
  data_contrato: string;       // AAAA-MM
  saldo_devedor: number;
  parcela_atual: number;
  juros: number;
  amortizacao: number;
  tarifa_adm: number;
  seguros: number;
  percentual_correcao: number;
  taxa_media_mensal: number;   // BACEN, % a.m. (informativo)
  taxa_media_ref: string;      // ex.: "09/2026"
  estimados: string[];         // campos calculados automaticamente
};

export type DadosVeiculo = {
  banco: string;
  modelo: string;
  ano: string;
  data_contrato: string;
  valor_financiado: number;
  parcela_atual: number;
  prazo: number;
  pagas: number;
  atrasadas: number;
  metodo: MetodoCorrecao;
  percentual_correcao: number;
  taxa_corrigida: number;      // % ao mês (método "taxa")
  taxa_media_mensal: number;   // BACEN, % a.m. (método "bacen" usa esta)
  taxa_media_ref: string;
  tem_balao: boolean;          // contrato com parcela balão (parcela maior no fim)
  valor_balao: number;         // valor da parcela balão
  quitacao: boolean;           // cliente tem intenção de quitar o contrato
  modalidade_emprestimo?: ModalidadeEmprestimo; // só no tipo "emprestimo"
};

export type ResultadoImovel = {
  parcela_corrigida: number;
  amortizado: number;
  amortizacao_corrigida: number;
  juros_pagos: number;
  media_total: number;
  diferenca_amortizacao: number;
  tarifas_questionaveis: number;
  diferenca_total: number;
  saldo_correto: number;
  diferenca_parcela: number;
  economia_total: number;
  restantes: number;
  taxa_contratada_mensal: number | null;
  taxa_media_mensal: number | null;
  vezes_media: number | null;
  /** Juros pagos acima da taxa média do Banco Central nas parcelas já pagas (base quando não há extrato). */
  juros_acima_media?: number;
};

export type ResultadoVeiculo = {
  parcela_corrigida: number;
  reducao_parcela: number;
  reducao_total: number;
  estorno: number;
  economia_total: number;
  restantes: number;
  taxa_contratada: number | null; // % ao mês, estimada pela parcela
  taxa_aplicada: number | null;
  taxa_media_mensal: number | null;
  vezes_media: number | null;
  balao?: number;              // parcela balão do contrato (0 = sem balão)
  balao_corrigido?: number;
  reducao_balao?: number;
  saldo_quitacao?: number | null;          // quanto custa quitar hoje pelo contrato
  saldo_quitacao_revisado?: number | null; // quanto custaria com a taxa corrigida
  desconto_quitacao?: number | null;
  // Cálculo da planilha da Click (17/12), por taxa sem balão:
  parcela_taxa?: number;       // parcela recalculada na taxa (PMT) — "valor da parcela corrigido"
  total_atual?: number;        // parcela atual × total de parcelas
  total_correto?: number;      // parcela_taxa × total de parcelas
  pago_ate_agora?: number;     // parcela atual × pagas
  divida_real?: number;        // total_correto − pago_ate_agora → parcela nova = divida_real ÷ restantes
};

const r2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;
const num = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const s = String(v ?? "").trim();
  if (!s) return 0;
  // aceita "1.234,56" e "1234.56"
  const normal = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(normal.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const inteiro = (v: unknown) => Math.max(0, Math.round(num(v)));
const mesValido = (v: unknown) => (/^\d{4}-\d{2}$/.test(String(v ?? "")) ? String(v) : "");

export function parcelaPrice(valor: number, taxaMensalPct: number, prazo: number) {
  if (prazo <= 0) return 0;
  const i = taxaMensalPct / 100;
  if (i <= 0) return valor / prazo;
  return (valor * i) / (1 - Math.pow(1 + i, -prazo));
}

/** Taxa mensal (%) implícita numa parcela PRICE, por bisseção. */
export function taxaImplicita(valor: number, parcela: number, prazo: number): number | null {
  if (valor <= 0 || parcela <= 0 || prazo <= 0 || parcela * prazo <= valor) return null;
  let lo = 0, hi = 100;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (parcelaPrice(valor, mid, prazo) > parcela) hi = mid; else lo = mid;
  }
  return r4((lo + hi) / 2);
}

/** Valor presente de `n` parcelas iguais + uma parcela balão junto com a última. */
export function valorPresente(parcela: number, balao: number, taxaMensalPct: number, n: number) {
  if (n <= 0) return 0;
  const i = taxaMensalPct / 100;
  if (i <= 0) return parcela * n + balao;
  const v = Math.pow(1 + i, -n);
  return parcela * ((1 - v) / i) + balao * v;
}

/** Taxa mensal (%) implícita num financiamento com parcela balão, por bisseção. */
export function taxaImplicitaBalao(valor: number, parcela: number, prazo: number, balao: number): number | null {
  if (balao <= 0) return taxaImplicita(valor, parcela, prazo);
  if (valor <= 0 || parcela <= 0 || prazo <= 0 || parcela * prazo + balao <= valor) return null;
  let lo = 0, hi = 100;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    if (valorPresente(parcela, balao, mid, prazo) > valor) lo = mid; else hi = mid;
  }
  return r4((lo + hi) / 2);
}

export const anualParaMensal =(aa: number) => (aa > 0 ? (Math.pow(1 + aa / 100, 1 / 12) - 1) * 100 : 0);
export const mensalParaAnual = (am: number) => (am > 0 ? (Math.pow(1 + am / 100, 12) - 1) * 100 : 0);

/**
 * Estimativa da próxima parcela pelo sistema de amortização, sem extrato:
 * saldo após `pagas` parcelas, juros e amortização da parcela atual.
 */
export function estimarParcelaImovel(valor: number, prazo: number, pagas: number, taxaAnual: number, modalidade: "SAC" | "PRICE") {
  const i = anualParaMensal(taxaAnual) / 100;
  const k = Math.min(pagas, prazo);
  if (valor <= 0 || prazo <= 0 || i <= 0) return null;
  if (modalidade === "SAC") {
    const amortizacao = valor / prazo;
    const saldo = Math.max(0, valor - amortizacao * k);
    return { saldo: r2(saldo), amortizacao: r2(amortizacao), juros: r2(saldo * i) };
  }
  const pmt = parcelaPrice(valor, i * 100, prazo);
  const fator = Math.pow(1 + i, k);
  const saldo = Math.max(0, valor * fator - (pmt * (fator - 1)) / i);
  const juros = saldo * i;
  return { saldo: r2(saldo), amortizacao: r2(pmt - juros), juros: r2(juros) };
}

export function normalizarImovel(d: Partial<Record<keyof DadosImovel, unknown>>): DadosImovel {
  const base = {
    banco: String(d.banco ?? "").trim().slice(0, 120),
    valor_financiado: num(d.valor_financiado),
    prazo: inteiro(d.prazo),
    pagas: inteiro(d.pagas),
    atrasadas: inteiro(d.atrasadas),
    pausa: d.pausa === true || d.pausa === "true",
    modalidade: (d.modalidade === "PRICE" ? "PRICE" : "SAC") as "SAC" | "PRICE",
    taxa_anual: Math.min(100, Math.max(0, num(d.taxa_anual))),
    data_contrato: mesValido(d.data_contrato),
    saldo_devedor: num(d.saldo_devedor),
    parcela_atual: num(d.parcela_atual),
    juros: num(d.juros),
    amortizacao: num(d.amortizacao),
    tarifa_adm: num(d.tarifa_adm),
    seguros: num(d.seguros),
    percentual_correcao: Math.min(90, Math.max(0, num(d.percentual_correcao))),
    taxa_media_mensal: Math.min(20, Math.max(0, num(d.taxa_media_mensal))),
    taxa_media_ref: String(d.taxa_media_ref ?? "").slice(0, 20),
    estimados: [] as string[],
  };
  // Preenche sozinho o que não veio do boleto/extrato.
  const est = estimarParcelaImovel(base.valor_financiado, base.prazo, base.pagas, base.taxa_anual, base.modalidade);
  if (est) {
    if (base.saldo_devedor <= 0) { base.saldo_devedor = est.saldo; base.estimados.push("saldo_devedor"); }
    if (base.juros <= 0) { base.juros = est.juros; base.estimados.push("juros"); }
    if (base.amortizacao <= 0) { base.amortizacao = est.amortizacao; base.estimados.push("amortizacao"); }
    if (base.parcela_atual <= 0) {
      base.parcela_atual = r2(base.juros + base.amortizacao + base.tarifa_adm + base.seguros);
      base.estimados.push("parcela_atual");
    }
  }
  return base;
}

export function normalizarVeiculo(d: Partial<Record<keyof DadosVeiculo, unknown>>): DadosVeiculo {
  const metodo = d.metodo === "taxa" ? "taxa" : d.metodo === "bacen" ? "bacen" : "percentual";
  return {
    banco: String(d.banco ?? "").trim().slice(0, 120),
    modelo: String(d.modelo ?? "").trim().slice(0, 120),
    ano: String(d.ano ?? "").trim().slice(0, 10),
    data_contrato: mesValido(d.data_contrato),
    valor_financiado: num(d.valor_financiado),
    parcela_atual: num(d.parcela_atual),
    prazo: inteiro(d.prazo),
    pagas: inteiro(d.pagas),
    atrasadas: inteiro(d.atrasadas),
    metodo,
    percentual_correcao: Math.min(90, Math.max(0, num(d.percentual_correcao))),
    taxa_corrigida: Math.min(20, Math.max(0, num(d.taxa_corrigida))),
    taxa_media_mensal: Math.min(20, Math.max(0, num(d.taxa_media_mensal))),
    taxa_media_ref: String(d.taxa_media_ref ?? "").slice(0, 20),
    tem_balao: d.tem_balao === true || d.tem_balao === "true",
    valor_balao: d.tem_balao === true || d.tem_balao === "true" ? Math.max(0, num(d.valor_balao)) : 0,
    quitacao: d.quitacao === true || d.quitacao === "true",
    ...(d.modalidade_emprestimo !== undefined ? { modalidade_emprestimo: modalidadeEmprestimo(d.modalidade_emprestimo) } : {}),
  };
}

/** Empréstimo: mesmos dados do veículo, sem modelo/ano/balão. */
export function normalizarEmprestimo(d: Partial<Record<keyof DadosVeiculo, unknown>>): DadosVeiculo {
  return { ...normalizarVeiculo({ ...d, tem_balao: false, valor_balao: 0 }), modelo: "", ano: "", modalidade_emprestimo: modalidadeEmprestimo(d.modalidade_emprestimo) };
}

/** Dados normalizados do tipo. */
export function normalizarDados(tipo: TipoRevisional, d: Record<string, unknown>): DadosImovel | DadosVeiculo {
  return tipo === "imovel" ? normalizarImovel(d) : tipo === "emprestimo" ? normalizarEmprestimo(d) : normalizarVeiculo(d);
}

export function calcularImovel(d: DadosImovel): ResultadoImovel {
  const pagas = Math.min(d.pagas, d.prazo || d.pagas);
  const parcela_corrigida = r2(d.parcela_atual * (1 - d.percentual_correcao / 100));
  const amortizado = r2(d.valor_financiado - d.saldo_devedor);
  const amortizacao_corrigida = r2(d.amortizacao * pagas);
  const juros_pagos = r2(d.juros * pagas);
  const media_total = r2(amortizacao_corrigida + juros_pagos);
  const diferenca_amortizacao = r2(amortizacao_corrigida - amortizado);
  const tarifas_questionaveis = r2((d.tarifa_adm + d.seguros) * pagas);
  const taxa_contratada_mensal = d.taxa_anual > 0 ? r4(anualParaMensal(d.taxa_anual)) : null;
  const taxa_media_mensal = d.taxa_media_mensal > 0 ? d.taxa_media_mensal : null;
  // Juros pagos acima da média do Banco Central nas parcelas já pagas (saldo de cada mês × diferença de taxa).
  let juros_acima_media = 0;
  if (taxa_contratada_mensal && taxa_media_mensal && taxa_contratada_mensal > taxa_media_mensal && d.valor_financiado > 0 && d.prazo > 0) {
    const ic = taxa_contratada_mensal / 100, im = taxa_media_mensal / 100;
    const pmt = d.modalidade === "PRICE" ? parcelaPrice(d.valor_financiado, taxa_contratada_mensal, d.prazo) : 0;
    let saldo = d.valor_financiado;
    for (let k = 0; k < pagas && saldo > 0; k++) {
      juros_acima_media += saldo * (ic - im);
      saldo -= d.modalidade === "PRICE" ? pmt - saldo * ic : d.valor_financiado / d.prazo;
    }
    juros_acima_media = r2(Math.max(0, juros_acima_media));
  }
  // Sem extrato, saldo e amortização são estimados pela mesma conta e a diferença de amortização
  // dá ~zero: aí a cobrança indevida é o juro pago acima da média (+ tarifas, se informadas).
  const semExtrato = (d.estimados || []).some((x) => x === "saldo_devedor" || x === "amortizacao");
  const diferenca_total = semExtrato ? r2(juros_acima_media + tarifas_questionaveis) : r2(diferenca_amortizacao + tarifas_questionaveis);
  const saldo_correto = r2(d.saldo_devedor - diferenca_total);
  const diferenca_parcela = r2(d.parcela_atual - parcela_corrigida);
  const restantes = Math.max(0, d.prazo - pagas);
  const economia_total = r2(diferenca_parcela * restantes);
  const vezes_media = taxa_contratada_mensal && taxa_media_mensal ? Math.round((taxa_contratada_mensal / taxa_media_mensal) * 100) / 100 : null;
  return {
    parcela_corrigida, amortizado, amortizacao_corrigida, juros_pagos, media_total,
    diferenca_amortizacao, tarifas_questionaveis, diferenca_total, saldo_correto,
    diferenca_parcela, economia_total, restantes,
    taxa_contratada_mensal, taxa_media_mensal, vezes_media, juros_acima_media,
  };
}

export function calcularVeiculo(d: DadosVeiculo): ResultadoVeiculo {
  const pagas = Math.min(d.pagas, d.prazo || d.pagas);
  const restantes = Math.max(0, d.prazo - pagas);
  const balao = d.tem_balao ? Math.max(0, d.valor_balao || 0) : 0;
  const taxaRecalculo = d.metodo === "bacen" ? d.taxa_media_mensal : d.taxa_corrigida;
  // Fator de correção aplicado à parcela e ao balão.
  // % sobre a parcela: os dois caem no mesmo percentual. Por taxa: os dois
  // caem na mesma proporção até o valor financiado bater com a taxa corrigida.
  let fator = 1;
  if (d.metodo === "percentual") fator = 1 - d.percentual_correcao / 100;
  else {
    const vp = valorPresente(d.parcela_atual, balao, taxaRecalculo, d.prazo);
    fator = vp > 0 ? d.valor_financiado / vp : 1;
  }
  const porTaxaSemBalao = d.metodo !== "percentual" && balao <= 0;
  const parcela_taxa = r2(porTaxaSemBalao ? parcelaPrice(d.valor_financiado, taxaRecalculo, d.prazo) : d.parcela_atual * fator);
  // Planilha da Click (Click e Aprove, 17/12): o que o cliente já pagou a mais é descontado nas
  // parcelas que faltam. Dívida real = parcela correta × total − o que já pagou; parcela nova = dívida real ÷ restantes.
  const planilha = porTaxaSemBalao && restantes > 0 && pagas > 0 && parcela_taxa < d.parcela_atual;
  const total_atual = r2(d.parcela_atual * d.prazo);
  const total_correto = r2(parcela_taxa * d.prazo);
  const pago_ate_agora = r2(d.parcela_atual * pagas);
  const divida_real = r2(Math.max(0, total_correto - pago_ate_agora));
  const parcela_corrigida = planilha ? r2(divida_real / restantes) : parcela_taxa;
  const balao_corrigido = r2(balao * fator);
  const reducao_parcela = r2(Math.max(0, d.parcela_atual - parcela_corrigida));
  const reducao_balao = r2(Math.max(0, balao - balao_corrigido));
  const taxa_contratada = taxaImplicitaBalao(d.valor_financiado, d.parcela_atual, d.prazo, balao);
  const taxa_aplicada = d.metodo === "percentual"
    ? taxaImplicitaBalao(d.valor_financiado, parcela_corrigida, d.prazo, balao_corrigido)
    : taxaRecalculo;
  const taxa_media_mensal = d.taxa_media_mensal > 0 ? d.taxa_media_mensal : null;
  const vezes_media = taxa_contratada && taxa_media_mensal ? Math.round((taxa_contratada / taxa_media_mensal) * 100) / 100 : null;
  // O balão vence junto com a última parcela: entra na economia se ainda não foi pago.
  const balaoEmAberto = restantes > 0 ? reducao_balao : 0;
  // Quitação: saldo das parcelas que faltam (+ balão), trazido a valor de hoje.
  let saldo_quitacao: number | null = null, saldo_quitacao_revisado: number | null = null, desconto_quitacao: number | null = null;
  if (d.quitacao && restantes > 0 && taxa_contratada != null && (d.metodo === "percentual" || taxa_aplicada != null)) {
    saldo_quitacao = r2(valorPresente(d.parcela_atual, balao, taxa_contratada, restantes));
    // % sobre a parcela: o saldo cai no mesmo percentual. Por taxa: saldo na taxa corrigida.
    saldo_quitacao_revisado = r2(d.metodo === "percentual"
      ? saldo_quitacao * fator
      : valorPresente(parcela_corrigida, balao_corrigido, taxa_aplicada as number, restantes));
    desconto_quitacao = r2(Math.max(0, saldo_quitacao - saldo_quitacao_revisado));
  }
  // Juros pagos a mais por parcela, na taxa (planilha: "parcela do carnê − parcela reajustada").
  const juros_por_parcela = r2(Math.max(0, d.parcela_atual - parcela_taxa));
  return {
    parcela_corrigida,
    reducao_parcela,
    reducao_total: r2(reducao_parcela * restantes + balaoEmAberto),
    // planilha: restituição = juros por parcela × pagas (já embutida na parcela nova); economia = total atual − total correto
    estorno: planilha ? r2(juros_por_parcela * pagas) : r2(reducao_parcela * pagas),
    economia_total: planilha ? r2(total_atual - total_correto) : r2(reducao_parcela * d.prazo + balaoEmAberto),
    ...(planilha ? { parcela_taxa, total_atual, total_correto, pago_ate_agora, divida_real } : {}),
    restantes,
    taxa_contratada,
    taxa_aplicada,
    taxa_media_mensal,
    vezes_media,
    balao,
    balao_corrigido,
    reducao_balao,
    saldo_quitacao,
    saldo_quitacao_revisado,
    desconto_quitacao,
  };
}

/** Problemas que impedem gerar a proposta (mensagens para o consultor). */
export function validarDados(tipo: TipoRevisional, d: DadosImovel | DadosVeiculo): string[] {
  const erros: string[] = [];
  if (!d.banco) erros.push("Informe o banco/financeira");
  if (d.valor_financiado <= 0) erros.push(tipo === "emprestimo" ? "Informe o valor do empréstimo" : "Informe o valor financiado");
  if (d.prazo <= 0) erros.push("Informe o total de parcelas");
  if (d.pagas > d.prazo) erros.push("Parcelas pagas maior que o total");
  if (tipo === "imovel") {
    const i = d as DadosImovel;
    const auto = i.taxa_anual > 0;
    if (i.parcela_atual <= 0) erros.push(auto ? "Informe a parcela atual" : "Informe a parcela atual ou a taxa de juros do contrato");
    if (i.saldo_devedor <= 0 && !auto) erros.push("Informe o saldo devedor ou a taxa de juros do contrato");
    if (i.juros <= 0 && i.amortizacao <= 0 && !auto) erros.push("Informe juros e amortização ou a taxa de juros do contrato");
  } else {
    const v = d as DadosVeiculo;
    if (v.parcela_atual <= 0) erros.push("Informe o valor da parcela atual");
    if (v.metodo === "taxa" && v.taxa_corrigida <= 0) erros.push("Informe a taxa corrigida");
    if (v.metodo === "bacen" && v.taxa_media_mensal <= 0) erros.push("Aguardando a taxa média do Banco Central");
    if (v.tem_balao && v.valor_balao <= 0) erros.push("Informe o valor da parcela balão");
  }
  return erros;
}

export const brl = (v: number) =>
  (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const pctBR = (v: number | null | undefined, casas = 2) =>
  v == null ? "—" : `${Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas })}%`;

export function formatarDocumento(doc: string) {
  const d = String(doc || "").replace(/\D/g, "");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return doc;
}

/** Mascara o documento para a página pública (link pode ser repassado). */
export function mascararDocumento(doc: string) {
  const d = String(doc || "").replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0, 3)}.***.***-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.***.***/****-${d.slice(12)}`;
  return d ? "***" : "";
}
