// ═══════════════════════════════════════════════════════════════════════
// Lê os dados do cliente no TEXTO do contrato gerado pelo sistema
// (modelo revisional: "FULANO, casado(a), inscrito(a) no CPF sob o nº …,
// residente e domiciliado(a) à … – CEP: …", "ao credor …", "importância de
// R$ …", "condições: - …", "através do e-mail … e telefone …").
// Usado ao gerar o contrato (grava no cadastro) e para recuperar os antigos.
// ═══════════════════════════════════════════════════════════════════════

export type DadosContrato = Partial<Record<
  | "cliente_nome" | "cliente_estado_civil" | "cliente_cpf" | "cliente_rg" | "cliente_profissao" | "cliente_nacionalidade"
  | "cliente_endereco" | "cliente_cep" | "cliente_email" | "cliente_telefone" | "banco" | "honorarios_valor" | "forma_pagamento"
  | "veiculo_placa" | "veiculo_modelo" | "veiculo_ano" | "veiculo_cor" | "numero_contrato_banco", string>>;

const ESTADOS_CIVIS = "solteir[oa]\\(a\\)|solteir[oa]|casad[oa]\\(a\\)|casad[oa]|divorciad[oa]\\(a\\)|divorciad[oa]|vi[úu]v[oa]\\(a\\)|vi[úu]v[oa]|em uni[ãa]o est[áa]vel|separad[oa]\\(a\\) judicialmente|separad[oa]";

const limpa = (s?: string | null) => String(s ?? "").replace(/\s+/g, " ").trim().replace(/[,;.\s–|-]+$/, "").trim();

export function lerDadosContrato(bruto: string): DadosContrato {
  const t = String(bruto || "").replace(/[​­]/g, "").replace(/\s+/g, " ");
  const d: DadosContrato = {};
  const pega = (re: RegExp, i = 1) => { const m = t.match(re); return m ? limpa(m[i]) : ""; };

  // Qualificação do contratante (depois da contratada)
  const q = t.match(new RegExp(`(?:CONTRATADA,? e;?|CONTRATADA;)\\s*([^,]{3,120}?),\\s*(?:([^,]{2,40}),\\s*)?(${ESTADOS_CIVIS})\\s*,`, "i"));
  if (q) { d.cliente_nome = limpa(q[1]); d.cliente_estado_civil = limpa(q[3]); if (q[2] && !/inscrit/i.test(q[2])) d.cliente_nacionalidade = limpa(q[2]); }
  else { const ec = pega(new RegExp(`,\\s*(${ESTADOS_CIVIS})\\s*,\\s*(?:[^,]{0,60},\\s*)?inscrit`, "i")); if (ec) d.cliente_estado_civil = ec; }
  d.cliente_cpf = pega(/CPF(?:\/MF)?\s*(?:sob o)?\s*n[º°o.]?\s*([\d.\-/]{11,18})/i);
  d.cliente_rg = pega(/\bRG\s*(?:sob o\s*)?(?:n[º°o.]?\s*)?([\dA-Z.\-/]{4,20})/i);
  d.cliente_profissao = pega(/profiss[ãa]o:?\s*([^,;]{2,60})[,;]/i);
  const end = t.match(/domiciliad[oa]\(?a?\)?\s*(?:à|a|na|no|em)\s*(.{5,260}?)\s*[–-]?\s*CEP:?\s*(\d{5}-?\d{3})/i);
  if (end) { d.cliente_endereco = limpa(end[1].replace(/\bCEP:?\s*\d{5}-?\d{3}/gi, "")); d.cliente_cep = end[2].replace(/^(\d{5})(\d{3})$/, "$1-$2"); }
  d.banco = pega(/ao credor\s+(.{2,80}?)\.\s/i) || pega(/credor(?:a)?:?\s+(.{2,80}?)[.,;]\s/i);
  d.honorarios_valor = pega(/import[âa]ncia de\s*R\$\s*([\d.]+,\d{2})/i);
  d.forma_pagamento = pega(/seguintes condi[çc][õo]es:\s*[-•]?\s*(.{3,200}?)\.\s*(?:PAR[ÁA]GRAFO|CL[ÁA]USULA|$)/i);
  const contato = t.match(/atrav[ée]s do e-?mail\s+(\S+@\S+?)[,;]?\s+e\s+telefone\s+(\(?\d{2}\)?\s*[\d\s-]{8,11}\d)/i);
  if (contato) { d.cliente_email = contato[1].replace(/[.,;]$/, ""); d.cliente_telefone = limpa(contato[2]); }
  d.veiculo_placa = pega(/\bplaca:?\s*([A-Z]{3}-?\d[A-Z0-9]\d{2})\b/i).toUpperCase();
  d.veiculo_modelo = pega(/\bmodelo:?\s*([^,;.]{2,60})[,;.]/i);
  d.veiculo_ano = pega(/\bano(?:\/modelo)?:?\s*(\d{4}(?:\s*\/\s*\d{2,4})?)/i);
  d.veiculo_cor = pega(/\bcor\b:?\s*([A-Za-zÀ-ú ]{3,20})[,;.]/i);
  d.numero_contrato_banco = pega(/contrato\s*(?:banc[áa]rio\s*)?n[º°o.]\s*([\w.\-/]{4,30})/i);
  for (const k of Object.keys(d) as (keyof DadosContrato)[]) if (!d[k]) delete d[k];
  return d;
}

/** Junta: o que o vendedor digitou no popup vence o que foi lido do texto. */
export function juntarDadosContrato(lido: DadosContrato, digitado: Record<string, string> = {}): DadosContrato {
  const out: DadosContrato = { ...lido };
  for (const [k, v] of Object.entries(digitado)) if (String(v ?? "").trim()) (out as any)[k] = String(v).trim();
  return out;
}
