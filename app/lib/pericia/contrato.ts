import { dataExcel, numero, texto, type ClientePericia, type ContratoPericia, type RevisionalPericia, type ValorCelula } from './model';

const normalizar = (s: string) => s.normalize('NFKC').replace(/[\u200b\u00ad]/g, '').replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
const nomeChave = (s: unknown) => texto(s).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ');
const escapar = (s: string) => s.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
const campos = new Set([
  'cliente_rg', 'cliente_profissao', 'cliente_estado_civil', 'cliente_endereco', 'cliente_cep',
  'cliente_nascimento', 'cliente_data_nascimento', 'cliente_email', 'cliente_telefone',
  'honorarios_valor', 'forma_pagamento', 'veiculo_placa', 'veiculo_modelo', 'veiculo_ano',
]);

/** A literal from the workspace's template must delimit each extracted line segment. */
export function lerCamposContrato(documento: string, modelos: string[], signatario: string) {
  const pdf = normalizar(documento).slice(0, 80_000);
  const achados = new Map<string, Set<string>>();
  for (const modelo of modelos) {
    for (const linha of modelo.split(/\r?\n/)) {
      const partes = normalizar(linha.replaceAll('{cliente_nome}', () => signatario)).split(/\{([a-z_]+)\}/g);
      const chaves = partes.filter((_, i) => i % 2);
      if (!chaves.some(k => campos.has(k)) || chaves.length > 9) continue;
      if (partes.filter((_, i) => i % 2 === 0).join('').replace(/[^\p{L}]/gu, '').length < 12) continue;
      const expressao = partes.map((p, i) => i % 2 ? '(.{1,220}?)' : escapar(p)).join('');
      if (partes.at(-1) === '') continue;
      const resultado = new RegExp(expressao, 'iu').exec(pdf);
      if (!resultado) continue;
      chaves.forEach((k, i) => {
        const valor = resultado[i + 1].trim();
        if (!campos.has(k) || !valor || /[{}]/.test(valor)) return;
        const valores = achados.get(k) || new Set<string>();
        valores.add(valor);
        achados.set(k, valores);
      });
    }
  }
  const condicao = pdf.match(/pagos nas seguintes condiç[õo]es:\s*[-•]\s*(.{1,200}?)(?=\.\s+(?:CL[ÁA]USULA|PAR[ÁA]GRAFO|\d+\.)|\.\s*$)/iu)?.[1];
  if (condicao && !achados.has('forma_pagamento')) achados.set('forma_pagamento', new Set([condicao]));
  const placas = [...pdf.matchAll(/\bPLACA\s*:\s*([A-Z]{3}-?\d[A-Z0-9]\d{2})\b/giu)].map(m => m[1].toUpperCase());
  if (placas.length && !achados.has('veiculo_placa')) achados.set('veiculo_placa', new Set(placas));
  return Object.fromEntries([...achados].flatMap(([k, valores]) => valores.size === 1 ? [[k, [...valores][0]]] : []));
}

export function celulasContrato(c: ClientePericia, r: RevisionalPericia, contrato: ContratoPericia, dados: Record<string, string>): Record<string, ValorCelula> {
  const nome = texto(contrato.nome_signatario);
  const titular = !!nome && [c.nome, r.cliente_nome].some(n => nomeChave(n) === nomeChave(nome));
  const email = texto(contrato.email_signatario);
  const telefone = texto(contrato.numero);
  const out: Record<string, ValorCelula> = {};
  if (contrato.status === 'concluida' && nome) {
    out.B12 = nome;
    out.B14 = email;
    out.F15 = telefone;
  }
  if (titular) {
    const cep = texto(dados.cliente_cep);
    const nascimento = dataExcel(dados.cliente_data_nascimento || dados.cliente_nascimento);
    Object.assign(out, {
      B7: email || texto(dados.cliente_email), F8: telefone || texto(dados.cliente_telefone),
      F6: texto(dados.cliente_rg), F7: texto(dados.cliente_profissao), B9: texto(dados.cliente_estado_civil),
      B8: nascimento, B19: texto(dados.cliente_endereco), F21: cep.replace(/\D/g, '').length === 8 ? cep : '',
    });
    const endereco = texto(dados.cliente_endereco);
    const numeroRua = endereco.match(/(?:,\s*|n[º°o.]\s*)(\d{1,8}[a-z]?)(?=\s*(?:[,;-]|$))/i)?.[1];
    const cidadeEstado = endereco.match(/(?:[,;–—]|\s-\s)\s*([\p{L}][\p{L} .'-]{1,60})\s*[-/]\s*(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/iu);
    if (numeroRua) out.B20 = numeroRua;
    if (cidadeEstado) { out.B22 = cidadeEstado[1].trim(); out.F22 = cidadeEstado[2].toUpperCase(); }
    if (contrato.status === 'concluida') Object.assign(out, {
      B13: texto(c.cpf) || texto(r.cliente_documento), F13: texto(c.rg) || out.F6,
      B14: email || texto(c.email), F14: out.F7, B15: dataExcel(c.data_nascimento) ?? nascimento,
      B16: out.B9, F16: texto(c.telefone2),
    });
  }
  if (contrato.status === 'concluida') {
    const pagamento = texto(dados.forma_pagamento);
    out.B46 = numero(dados.honorarios_valor);
    out.A43 = pagamento.match(/\bpix\b|boleto|cartão(?: de (?:crédito|débito))?|transferência|dinheiro/i)?.[0] || pagamento;
    const parcelas = pagamento.match(/\b(\d{1,3})\s*(?:x\b|parcelas?\b)/i)?.[1];
    const vencimento = pagamento.match(/\b(?:vencimento|vence)(?:\s+(?:em|no dia))?\s+(\d{2}\/\d{2}\/\d{4})/i)?.[1];
    if (parcelas) out.E43 = numero(parcelas);
    if (vencimento) out.G43 = dataExcel(vencimento);
    if (/à vista/i.test(pagamento) && /^(?:pix|boleto|cartão|transferência|dinheiro)\b/i.test(String(out.A43))) {
      out.C43 = out.B46;
      out.E43 = 1;
    }
    if (r.tipo === 'veiculo') {
      const placa = texto(dados.veiculo_placa).toUpperCase().replace(/[-\s]/g, '');
      if (/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placa)) out.B37 = placa;
      out.B39 = texto(dados.veiculo_modelo);
      out.B40 = /^\d{4}$/.test(texto(dados.veiculo_ano)) ? dados.veiculo_ano : '';
    }
  }
  return out;
}
