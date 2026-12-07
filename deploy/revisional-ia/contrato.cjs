'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Leitura do contrato do banco (foto ou PDF) para a Vendedora IA do revisional.
// Uma chamada separada, só para ler o documento, com resposta em formato fixo
// (JSON Schema estrito). Os números são conferidos aqui antes de irem para a
// análise (/api/revisional/agente). Também lê carnê, boleto e extrato do
// financiamento (parcela atual, nº da parcela).
// ═══════════════════════════════════════════════════════════════════════
const fs = require('node:fs'), path = require('node:path');

const TIPOS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const MARCAS = /\[(img|image|file|document|doc):([^\]\r\n]+)\]/gi;

const num = { type: ['number', 'null'] }, str = { type: ['string', 'null'] };
const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    documento: { type: 'string', enum: ['contrato', 'boleto_carne', 'extrato', 'outro'], description: 'contrato = CCB/cédula/contrato de financiamento ou empréstimo; boleto_carne = boleto/carnê de uma parcela; extrato = extrato/demonstrativo do financiamento; outro = RG, CNH, foto qualquer' },
    legivel: { type: 'boolean', description: 'false se borrado, cortado ou sem os números principais' },
    tipo: { type: ['string', 'null'], enum: ['veiculo', 'imovel', 'emprestimo', null], description: 'veiculo se há veículo em garantia (alienação fiduciária de carro/moto/caminhão); imovel se é financiamento habitacional; emprestimo para pessoal/consignado/CDC sem veículo' },
    modalidade_emprestimo: { type: ['string', 'null'], enum: ['pessoal', 'consignado', null] },
    banco: str, nome_cliente: str, cpf_cliente: str, numero_contrato: str,
    data_contrato: { type: ['string', 'null'], description: 'data de emissão/assinatura no formato AAAA-MM' },
    valor_financiado: { type: ['number', 'null'], description: 'valor total financiado/emprestado (com IOF e tarifas financiadas, se o contrato somar)' },
    parcela: { type: ['number', 'null'], description: 'valor de cada parcela mensal' },
    prazo: { type: ['number', 'null'], description: 'quantidade total de parcelas' },
    parcela_numero: { type: ['number', 'null'], description: 'só em boleto/carnê/extrato: número da parcela deste boleto (ex.: 13 em "parcela 13/48")' },
    parcelas_pagas: { type: ['number', 'null'], description: 'só se o extrato disser quantas já foram pagas' },
    taxa_mensal: { type: ['number', 'null'], description: 'taxa de juros ao mês em %, a nominal/efetiva do contrato (NÃO o CET)' },
    taxa_anual: { type: ['number', 'null'], description: 'taxa de juros ao ano em % (NÃO o CET)' },
    sistema: { type: ['string', 'null'], enum: ['SAC', 'PRICE', null] },
    valor_balao: { type: ['number', 'null'], description: 'parcela balão/residual no fim, se houver' },
    saldo_devedor: { type: ['number', 'null'], description: 'imóvel/extrato: saldo devedor atual (depois da última parcela paga)' },
    juros_parcela: { type: ['number', 'null'], description: 'imóvel/extrato: valor dos JUROS na última parcela paga' },
    amortizacao_parcela: { type: ['number', 'null'], description: 'imóvel/extrato: valor da AMORTIZAÇÃO na última parcela paga' },
    seguros_parcela: { type: ['number', 'null'], description: 'imóvel/extrato: seguros (MIP + DFI) na última parcela' },
    tarifa_adm: { type: ['number', 'null'], description: 'imóvel/extrato: taxa/tarifa de administração na última parcela' },
    parcelas_em_atraso: { type: ['number', 'null'], description: 'extrato/boleto: quantas parcelas aparecem vencidas e não pagas (em atraso); 0 se todas em dia; null se não dá para saber' },
    veiculo_modelo: str, veiculo_ano: str,
    observacoes: str,
    descricao: { type: 'string', description: 'o que é este documento, em poucas palavras (ex.: "contrato de financiamento de veículo do Santander", "atestado médico", "contrato de prestação de serviço", "CNH")' },
  },
};
SCHEMA.required = Object.keys(SCHEMA.properties);

const INSTRUCOES = [
  'Você lê contratos de financiamento e empréstimo de bancos brasileiros (CCB, cédula de crédito bancário, alienação fiduciária, financiamento imobiliário, consignado, CDC) e também carnês, boletos e extratos desses contratos.',
  'As fotos podem estar giradas, tortas ou em várias partes (páginas diferentes). Junte as informações de todas.',
  'Transcreva SÓ o que está impresso. Não invente nem estime: o que não estiver legível vai como null.',
  'valor_financiado: o valor total financiado/emprestado (valor líquido + IOF + tarifas financiadas, quando o contrato mostrar o total). Em reais, ponto como decimal.',
  'taxa_mensal e taxa_anual: a taxa de JUROS do contrato. Nunca use o CET (custo efetivo total).',
  'Num boleto/carnê, preencha parcela (valor do boleto, sem multa), parcela_numero e prazo (ex.: "13/48" → parcela_numero 13, prazo 48).',
  'data_contrato: AAAA-MM da emissão/assinatura do contrato.',
  'DEMONSTRATIVO / EXTRATO DE EVOLUÇÃO do financiamento imobiliário (Caixa, Itaú, Bradesco, Santander, BB…): documento="extrato", tipo="imovel". Use a ÚLTIMA parcela paga da tabela: parcela (valor total pago), juros_parcela, amortizacao_parcela, seguros_parcela (MIP+DFI), tarifa_adm, saldo_devedor depois dela, e parcelas_pagas = número dessa parcela. Pegue também valor financiado, prazo, taxa de juros (nominal/efetiva ao ano), sistema (SAC/PRICE) e data do contrato do cabeçalho.',
  'Se não for contrato, carnê, boleto ou extrato de financiamento/empréstimo com um banco/financeira, documento="outro" (ex.: atestado, RG/CNH, contrato de prestação de serviço ou de consultoria, comprovante de residência).',
  'descricao: diga sempre, em poucas palavras, o que é o documento.',
].join('\n');

function arquivosDaMensagem(texto, dir) {
  const out = [];
  for (const m of String(texto || '').matchAll(MARCAS)) {
    const nome = path.basename(m[2].trim());
    // basename já impede caminho para fora da pasta; "DOC-20250128-WA0004..pdf" é nome válido (WhatsApp)
    if (!nome || nome === '.' || nome === '..' || nome !== m[2].trim()) continue;
    const tipo = TIPOS[path.extname(nome).toLowerCase()];
    const p = dir && path.join(dir, nome);
    if (!tipo || !p || !fs.existsSync(p)) continue;
    const buffer = fs.readFileSync(p);
    if (!buffer.length || buffer.length > 20 * 1024 * 1024) continue;
    out.push({ nome, tipo, buffer });
    if (out.length >= 6) break;
  }
  return out;
}

async function chamar({ arquivos, apiKey, modelo, fetcher = fetch }) {
  const content = [{ type: 'input_text', text: 'Leia este documento do financiamento/empréstimo.' }, ...arquivos.map((a) => a.tipo === 'application/pdf'
    ? { type: 'input_file', filename: a.nome || 'contrato.pdf', file_data: 'data:application/pdf;base64,' + a.buffer.toString('base64') }
    : { type: 'input_image', image_url: 'data:' + a.tipo + ';base64,' + a.buffer.toString('base64'), detail: 'high' })];
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 120000);
  try {
    const r = await fetcher('https://api.openai.com/v1/responses', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, store: false, ...(/^gpt-4/.test(modelo) ? { temperature: 0 } : {}), instructions: INSTRUCOES, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'contrato_financiamento', strict: true, schema: SCHEMA } } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'OpenAI ' + r.status), { status: r.status, codigo: j?.error?.code });
    const raw = (j.output || []).flatMap((x) => x.content || []).filter((x) => x.type === 'output_text').map((x) => x.text).join('');
    return raw ? JSON.parse(raw) : null;
  } finally { clearTimeout(t); }
}

const r2 = (v) => Math.round(v * 100) / 100;

/** Confere o que foi lido e devolve só os campos plausíveis, no formato da análise. */
function conferir(l) {
  if (!l || l.documento === 'outro') return { ok: false, motivo: 'nao_e_contrato', leitura: l };
  const ok = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  const d = {};
  if (l.tipo) d.tipo = l.tipo;
  if (l.tipo === 'emprestimo' && l.modalidade_emprestimo) d.modalidade_emprestimo = l.modalidade_emprestimo;
  if (l.banco) d.banco = String(l.banco).slice(0, 60);
  if (ok(l.valor_financiado, 300, 5e7)) d.valor_financiado = r2(l.valor_financiado);
  if (ok(l.parcela, 20, 1e6)) d.parcela_atual = r2(l.parcela);
  if (ok(l.prazo, 2, 480)) d.prazo = Math.round(l.prazo);
  if (ok(l.taxa_mensal, 0.1, 25)) d.taxa_mensal = l.taxa_mensal;
  if (ok(l.taxa_anual, 1, 1000)) d.taxa_anual = l.taxa_anual;
  if (l.sistema) d.sistema = l.sistema;
  if (ok(l.valor_balao, 1, 5e7)) d.valor_balao = r2(l.valor_balao);
  if (/^\d{4}-\d{2}$/.test(String(l.data_contrato || ''))) d.data_contrato = l.data_contrato;
  if (ok(l.saldo_devedor, 100, 5e7)) d.saldo_devedor = r2(l.saldo_devedor);
  if (ok(l.juros_parcela, 0.01, 1e6)) d.juros = r2(l.juros_parcela);
  if (ok(l.amortizacao_parcela, 0.01, 1e6)) d.amortizacao = r2(l.amortizacao_parcela);
  if (ok(l.seguros_parcela, 0.01, 1e5)) d.seguros = r2(l.seguros_parcela);
  if (ok(l.tarifa_adm, 0.01, 1e4)) d.tarifa_adm = r2(l.tarifa_adm);
  if (ok(l.parcelas_em_atraso, 0, 480)) d.atrasadas = Math.round(l.parcelas_em_atraso);
  if (l.veiculo_modelo) d.modelo = String(l.veiculo_modelo).slice(0, 60);
  if (l.veiculo_ano) d.ano = String(l.veiculo_ano).replace(/\D/g, '').slice(0, 4);
  // boleto "13/48": já pagou 12 (a 13 é a que está pagando)
  if (ok(l.parcelas_pagas, 0, 480)) d.pagas = Math.round(l.parcelas_pagas);
  else if (ok(l.parcela_numero, 1, 480)) d.pagas = Math.round(l.parcela_numero) - 1;
  const cliente = { nome: l.nome_cliente || null, cpf: String(l.cpf_cliente || '').replace(/\D/g, '') || null, numero_contrato: l.numero_contrato || null };
  return { ok: l.legivel !== false && Object.keys(d).length >= 2, documento: l.documento, dados: d, cliente, observacoes: l.observacoes || null };
}

/**
 * Lê os documentos citados na mensagem. Devolve null se não houver arquivo.
 * Cada PDF é lido sozinho (o cliente manda contrato + atestado + outro PDF juntos);
 * as fotos vão juntas (costumam ser páginas do mesmo contrato). O que não for
 * contrato/carnê/extrato é deixado de lado em `outros`, sem derrubar os válidos.
 */
async function lerContrato({ texto, dir, apiKey, modelo, fetcher }) {
  const arquivos = arquivosDaMensagem(texto, dir);
  if (!arquivos.length || !apiKey) return null;
  const m = /^gpt-4\.1|^gpt-4o|^gpt-5|^o[34]/.test(String(modelo || '')) && !/mini|nano/.test(String(modelo)) ? modelo : 'gpt-4.1';
  const fotos = arquivos.filter((a) => a.tipo !== 'application/pdf');
  const grupos = [...arquivos.filter((a) => a.tipo === 'application/pdf').map((a) => [a]), ...(fotos.length ? [fotos] : [])];
  const lidos = await Promise.all(grupos.map(async (g) => {
    try { const l = await chamar({ arquivos: g, apiKey, modelo: m, fetcher }); return { nomes: g.map((a) => a.nome), leitura: l, ...conferir(l) }; }
    catch (e) { return { nomes: g.map((a) => a.nome), ok: false, motivo: 'erro', erro: e.message }; }
  }));
  const nomeCurto = (n) => n.replace(/^midia_\d+_[a-z0-9]+_/i, '');
  const outros = lidos.filter((x) => !x.ok).map((x) => ({ arquivo: x.nomes.map(nomeCurto).join(', '), o_que_e: x.leitura?.descricao || null, motivo: x.motivo || 'ilegivel' }));
  const validos = lidos.filter((x) => x.ok);
  if (!validos.length) {
    const todosOutros = lidos.every((x) => x.motivo === 'nao_e_contrato');
    return { ok: false, motivo: todosOutros ? 'nao_e_contrato' : 'ilegivel', outros, arquivos: arquivos.map((a) => a.nome) };
  }
  // contrato manda nos dados do contrato; boleto/extrato manda em parcelas pagas e atraso
  const ordem = { contrato: 0, extrato: 1, boleto_carne: 2 };
  validos.sort((a, b) => (ordem[a.documento] ?? 9) - (ordem[b.documento] ?? 9));
  const dados = {}, cliente = {};
  for (const v of validos) {
    for (const [k, val] of Object.entries(v.dados)) if (dados[k] === undefined) dados[k] = val;
    for (const [k, val] of Object.entries(v.cliente || {})) if (val && !cliente[k]) cliente[k] = val;
  }
  for (const v of validos.filter((x) => x.documento !== 'contrato')) {
    if (v.dados.pagas !== undefined) dados.pagas = v.dados.pagas;
    if (v.dados.atrasadas !== undefined) dados.atrasadas = v.dados.atrasadas;
  }
  return {
    ok: true, documento: [...new Set(validos.map((v) => v.documento))].join(' + '), dados, cliente,
    descricao: validos.map((v) => v.leitura?.descricao).filter(Boolean).join(' + ') || null,
    observacoes: validos.map((v) => v.observacoes).filter(Boolean).join(' · ') || null,
    outros, arquivos: arquivos.map((a) => a.nome),
  };
}

module.exports = { lerContrato, conferir, arquivosDaMensagem, SCHEMA, INSTRUCOES };
