'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Leitura da conta de luz (foto ou PDF) para a Vendedora IA solar.
// Uma chamada separada, só para ler a fatura, com resposta em formato fixo
// (JSON Schema estrito). Depois os números são conferidos aqui (média do
// histórico, tarifa plausível, tipo de ligação) antes de irem para o cálculo.
// A IA de conversa recebe o resultado pronto e só confirma com o cliente.
// ═══════════════════════════════════════════════════════════════════════
const fs = require('node:fs'), path = require('node:path');

const TIPOS = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };
const MARCAS = /\[(img|image|file|document|doc):([^\]\r\n]+)\]/gi;
const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

const num = { type: ['number', 'null'] }, str = { type: ['string', 'null'] };
const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    eh_conta_de_luz: { type: 'boolean', description: 'true só se for fatura/conta de energia elétrica' },
    legivel: { type: 'boolean', description: 'false se borrada, cortada ou sem os números principais' },
    distribuidora: str, titular: str, cpf_cnpj: str, unidade_consumidora: str,
    endereco: str, bairro: str, cep: str, cidade: str, uf: str,
    classe: str, tipo_ligacao: { type: ['string', 'null'], enum: ['mono', 'bi', 'tri', null] },
    mes_referencia: str, consumo_mes_kwh: num, valor_total: num,
    tarifa_te_com_tributos: num, tarifa_tusd_com_tributos: num,
    iluminacao_publica: num, ja_tem_solar: { type: 'boolean', description: 'true se aparecer energia injetada/compensada/geração distribuída' },
    historico: {
      type: 'array', description: 'histórico de consumo impresso na conta (gráfico ou tabela), um item por mês, do mais recente para o mais antigo',
      items: { type: 'object', additionalProperties: false, properties: { mes: { type: 'string' }, kwh: { type: 'number' } }, required: ['mes', 'kwh'] },
    },
    observacoes: str,
  },
};
SCHEMA.required = Object.keys(SCHEMA.properties);

const INSTRUCOES = [
  'Você lê contas de luz brasileiras (Equatorial, Enel, Cemig, Neoenergia, CPFL, Copel, Light, Energisa, Celesc etc.).',
  'As fotos podem estar giradas, tortas ou em mais de uma parte (frente e verso). Junte as informações de todas.',
  'Transcreva SÓ o que está impresso. Não invente nem estime: o que não estiver legível vai como null.',
  'consumo_mes_kwh: o consumo faturado do mês de referência em kWh (não confunda com leitura do medidor, que é um número grande acumulado).',
  'historico: o histórico de consumo dos últimos meses (normalmente 12, às vezes 13) que aparece em gráfico de barras ou tabela. Leia cada mês com o seu kWh. Se o gráfico não mostrar os números, deixe a lista vazia.',
  'valor_total: o total a pagar da fatura em reais.',
  'tarifa_te_com_tributos e tarifa_tusd_com_tributos: o preço unitário (R$/kWh) COM tributos das linhas de consumo TE e TUSD, se a conta mostrar. Se só houver uma linha "Consumo" com preço unitário com tributos, coloque em tarifa_te_com_tributos e deixe a TUSD null.',
  'tipo_ligacao: mono (monofásico), bi (bifásico) ou tri (trifásico), conforme "Tipo de fornecimento"/"Ligação"/"Fases" (B1 RESIDENCIAL não diz a fase).',
  'uf: sigla do estado da instalação. cidade: cidade da instalação.',
  'endereco: rua/avenida, número, quadra/lote e complemento da INSTALAÇÃO (não o da distribuidora). bairro: bairro da instalação. cep: CEP da instalação com 8 dígitos (procure "CEP" perto do endereço do cliente).',
  'ja_tem_solar: true se a conta mostrar energia injetada, compensada, créditos ou "geração distribuída".',
  'Se não for conta de luz (RG, CNH, comprovante, foto qualquer), eh_conta_de_luz=false.',
].join('\n');

/** Arquivos citados na mensagem ([img:x], [file:x.pdf]) que existem na pasta de mídia. */
function arquivosDaMensagem(texto, dir) {
  const out = [];
  for (const m of String(texto || '').matchAll(MARCAS)) {
    const nome = path.basename(m[2].trim());
    if (!nome || nome !== m[2].trim() || nome.includes('..')) continue;
    const tipo = TIPOS[path.extname(nome).toLowerCase()];
    const p = dir && path.join(dir, nome);
    if (!tipo || !p || !fs.existsSync(p)) continue;
    const buffer = fs.readFileSync(p);
    if (!buffer.length || buffer.length > 20 * 1024 * 1024) continue;
    out.push({ nome, tipo, buffer });
    if (out.length >= 4) break;
  }
  return out;
}

async function chamar({ arquivos, apiKey, modelo, fetcher = fetch }) {
  const content = [{ type: 'input_text', text: 'Leia esta conta de luz.' }, ...arquivos.map((a) => a.tipo === 'application/pdf'
    ? { type: 'input_file', filename: a.nome || 'conta.pdf', file_data: 'data:application/pdf;base64,' + a.buffer.toString('base64') }
    : { type: 'input_image', image_url: 'data:' + a.tipo + ';base64,' + a.buffer.toString('base64'), detail: 'high' })];
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 90000);
  try {
    const r = await fetcher('https://api.openai.com/v1/responses', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, store: false, ...(/^gpt-4/.test(modelo) ? { temperature: 0 } : {}), instructions: INSTRUCOES, input: [{ role: 'user', content }], text: { format: { type: 'json_schema', name: 'conta_de_luz', strict: true, schema: SCHEMA } } }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'OpenAI ' + r.status), { status: r.status, codigo: j?.error?.code });
    const raw = (j.output || []).flatMap((x) => x.content || []).filter((x) => x.type === 'output_text').map((x) => x.text).join('');
    return raw ? JSON.parse(raw) : null;
  } finally { clearTimeout(t); }
}

const r2 = (v) => Math.round(v * 100) / 100;

/** Confere os números lidos e monta o que vai para o cálculo. */
function conferir(l) {
  if (!l || !l.eh_conta_de_luz) return { ok: false, motivo: 'nao_e_conta', leitura: l };
  const ok = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
  const hist = (Array.isArray(l.historico) ? l.historico : []).filter((h) => ok(h.kwh, 1, 200000)).slice(0, 13);
  // média: até 12 meses do histórico; sem histórico, o consumo do mês
  const meses = hist.slice(0, 12).map((h) => h.kwh);
  const consumoMes = ok(l.consumo_mes_kwh, 1, 200000) ? l.consumo_mes_kwh : null;
  let media = meses.length >= 3 ? meses.reduce((s, v) => s + v, 0) / meses.length : consumoMes;
  // histórico muito diferente do mês (leitura errada do gráfico) → confia no mês
  if (media && consumoMes && meses.length >= 3 && (media > consumoMes * 4 || media < consumoMes / 4)) media = consumoMes;
  media = media ? Math.round(media) : null;

  let tarifa = null, origemTarifa = '';
  const te = ok(l.tarifa_te_com_tributos, 0.05, 3) ? l.tarifa_te_com_tributos : 0, tusd = ok(l.tarifa_tusd_com_tributos, 0.05, 3) ? l.tarifa_tusd_com_tributos : 0;
  if (te + tusd >= 0.4 && te + tusd <= 2.5) { tarifa = r2(te + tusd); origemTarifa = 'preço unitário com tributos da conta'; }
  else if (ok(l.valor_total, 10, 1e7) && consumoMes) {
    const t = (l.valor_total - (ok(l.iluminacao_publica, 0, 1e5) ? l.iluminacao_publica : 0)) / consumoMes;
    if (t >= 0.4 && t <= 2.5) { tarifa = r2(t); origemTarifa = 'valor da conta ÷ consumo do mês (aproximado)'; }
  }
  const uf = l.uf && UFS.includes(String(l.uf).toUpperCase().trim()) ? String(l.uf).toUpperCase().trim() : null;
  const conta = {
    ...(media ? { consumo_kwh: media } : {}),
    ...(ok(l.valor_total, 10, 1e7) ? { conta_valor: r2(l.valor_total) } : {}),
    ...(tarifa ? { tarifa } : {}),
    ...(uf ? { uf } : {}),
    ...(l.cidade ? { cidade: String(l.cidade).slice(0, 80) } : {}),
    ...(['mono', 'bi', 'tri'].includes(l.tipo_ligacao) ? { ligacao: l.tipo_ligacao } : {}),
  };
  const faltam = [!media && 'consumo em kWh', !uf && 'estado (UF)'].filter(Boolean);
  return {
    ok: !!media && l.legivel !== false, faltam, conta, leitura: l,
    resumo: {
      distribuidora: l.distribuidora, titular: l.titular, uc: l.unidade_consumidora, cidade: l.cidade, uf, classe: l.classe, ligacao: conta.ligacao || null,
      mes_referencia: l.mes_referencia, consumo_mes_kwh: consumoMes, media_kwh: media, meses_no_historico: meses.length,
      maior_mes_kwh: meses.length ? Math.max(...meses) : null, menor_mes_kwh: meses.length ? Math.min(...meses) : null,
      valor_total: conta.conta_valor || null, tarifa_kwh: tarifa, origem_tarifa: origemTarifa || null, ja_tem_solar: !!l.ja_tem_solar,
    },
  };
}

/** Lê a conta citada na mensagem. Devolve null se não houver arquivo. */
async function lerFatura({ texto, dir, apiKey, modelo, fetcher }) {
  const arquivos = arquivosDaMensagem(texto, dir);
  if (!arquivos.length || !apiKey) return null;
  const m = /^gpt-4\.1|^gpt-4o|^gpt-5|^o[34]/.test(String(modelo || '')) && !/mini|nano/.test(String(modelo)) ? modelo : 'gpt-4.1';
  const leitura = await chamar({ arquivos, apiKey, modelo: m, fetcher });
  return { ...conferir(leitura), arquivos: arquivos.map((a) => a.nome) };
}

module.exports = { lerFatura, conferir, arquivosDaMensagem, SCHEMA, INSTRUCOES };
