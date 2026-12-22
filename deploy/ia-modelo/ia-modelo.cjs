'use strict';
// Camada única das chamadas à OpenAI (21/12/2026): deixa os robôs usarem os modelos novos e baratos
// (gpt-6-luna) sem mudar cada um deles. Só mexe em chamadas para api.openai.com com modelo gpt-5.x/6.x:
//  - ajusta parâmetros (reasoning_effort none, max_completion_tokens);
//  - no chat com ferramentas, reforça no fim do sistema os hábitos que o modelo pequeno esquece;
//  - tira parágrafo repetido da resposta;
// e anota o consumo de TODAS as chamadas: "[IA uso] modelo=… entrada=… cache=… saida=…".
// Os outros modelos (gpt-4.1, whisper, voz) passam intactos.
const NOVO = /^gpt-(5\.[1-9]|[6-9])/;
const MODELO_FOTO = 'gpt-4.1', MODELO_DECISAO = 'gpt-4.1';
const DECISAO = /humano|atendente|encerr|equipe/i;
const REFORCO = [
  '',
  '# Lembretes finais (valem junto com tudo acima)',
  '- Escreva a resposta UMA vez só, sem repetir a mesma ideia em outro parágrafo.',
  '- Dúvida do cliente se responde aqui, com o que as instruções dizem. Se as instruções mandam dizer que a equipe confirma depois, diga isso com simpatia e SIGA o atendimento com a próxima pergunta. Dúvida, mesmo sem resposta completa, NÃO é motivo para passar para humano nem para encerrar.',
  '- Preço e promoção: só valem os que estão no catálogo atual ou que uma ferramenta devolveu para a cidade do cliente. Promoção citada como regra geral nas instruções só existe se o catálogo atual mostrar aquele preço; nunca prometa nem insinue promoção fora disso. Cliente achou caro: mostre o valor do que está incluso e a opção mais barata do catálogo.',
  '- Objeção (caro, vou pensar, falar com a família, comparar) e pedido de garantia ou prazo se tratam aqui na conversa: argumente ou se despeça com simpatia. NÃO passe para humano por isso.',
  '- Só use a ferramenta de passar para humano/consultor quando o cliente pedir claramente para falar com uma pessoa ou quando uma regra acima mandar.',
  '- Chame as ferramentas no mesmo turno em que o cliente der o dado; nunca diga que fez algo sem ter chamado a ferramenta.',
  '- Tom de gente: acolhedor e natural, reconheça em poucas palavras o que o cliente disse antes de perguntar o próximo dado. Varie as frases.',
].join('\n');

const palavras = (s) => new Set(String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z0-9]{3,}/g) || []);
function parecidos(a, b, min = 0.7) {
  const x = palavras(a), y = palavras(b); if (Math.min(x.size, y.size) < 6) return a.trim() === b.trim();
  let i = 0; for (const p of x) if (y.has(p)) i++;
  return i / (x.size + y.size - i) >= min;
}
const numeros = (s) => (String(s).match(/\d+/g) || []).sort().join(',');
/** Remove trecho que só repete outro (o modelo às vezes manda a resposta duas vezes). Lista e valores diferentes ficam. */
function semRepeticao(t) {
  if (typeof t !== 'string' || !/\n/.test(t)) return t;
  const fica = [], vistos = [];
  for (const l of t.split('\n')) {
    const longo = l.trim().length > 60 && !/^\s*([-•*]\s|\d+[.)])/.test(l);
    if (longo && vistos.some((v) => numeros(v) === numeros(l) && parecidos(v, l, numeros(l) ? 0.55 : 0.7))) continue;
    if (longo) vistos.push(l);
    fica.push(l);
  }
  return fica.length === t.split('\n').length ? t : fica.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
function preparar(url, corpo) {
  if (!NOVO.test(String(corpo.model || ''))) return corpo;
  const b = { ...corpo };
  if (/\/chat\/completions/.test(url)) {
    b.reasoning_effort = 'none';
    if (b.max_tokens) { b.max_completion_tokens = b.max_tokens; delete b.max_tokens; }
    if (b.tools?.length && Array.isArray(b.messages)) {
      const i = b.messages.findIndex((m) => m.role === 'system');
      if (i >= 0 && typeof b.messages[i].content === 'string' && !b.messages[i].content.endsWith(REFORCO)) { b.messages = [...b.messages]; b.messages[i] = { ...b.messages[i], content: b.messages[i].content + '\n' + REFORCO }; }
    }
  } else if (/\/responses/.test(url)) b.reasoning = { ...(b.reasoning || {}), effort: 'none' };
  return b;
}
function criarFetch(original, log = console.log) {
  return async function fetchIA(url, opcoes) {
    const u = String(url?.url || url);
    if (!u.startsWith('https://api.openai.com/v1/') || !/\/(chat\/completions|responses)(\?|$)/.test(u) || typeof opcoes?.body !== 'string') return original(url, opcoes);
    let corpo; try { corpo = JSON.parse(opcoes.body); } catch { return original(url, opcoes); }
    if (corpo.stream) return original(url, opcoes);
    // Foto (documento, conta de luz, contrato) continua no modelo já provado: são poucas por dia e erro sai caro.
    if (/^gpt-6-luna/.test(String(corpo.model || '')) && /"type":"(image_url|input_image|input_file)"/.test(opcoes.body)) { corpo.model = MODELO_FOTO; opcoes = { ...opcoes, body: JSON.stringify(corpo) }; }
    const novo = NOVO.test(String(corpo.model || ''));
    let r = await original(url, novo ? { ...opcoes, body: JSON.stringify(preparar(u, corpo)) } : opcoes);
    let texto, j; try { texto = await r.clone().text(); j = JSON.parse(texto); } catch { return r; }
    const anotar = (modelo, g) => { if (g) log(`[IA uso] modelo=${modelo} entrada=${g.prompt_tokens ?? g.input_tokens ?? 0} cache=${(g.prompt_tokens_details || g.input_tokens_details)?.cached_tokens || 0} saida=${g.completion_tokens ?? g.output_tokens ?? 0}`); };
    // Passar para humano ou encerrar é decisão que perde venda: o modelo barato propõe, o principal decide.
    if (r.ok && /^gpt-6-luna/.test(String(corpo.model)) && j.choices?.[0]?.message?.tool_calls?.some((c) => DECISAO.test(c.function?.name || ''))) {
      try {
        const r2 = await original(url, { ...opcoes, body: JSON.stringify({ ...corpo, model: MODELO_DECISAO }) });
        const j2 = JSON.parse(await r2.clone().text());
        if (r2.ok && j2.choices?.[0]?.message) {
          const nomes = (x) => x.choices[0].message.tool_calls?.map((c) => c.function?.name).join('+') || 'resposta';
          log(`[IA decisão] barato=${nomes(j)} principal=${nomes(j2)}`);
          anotar(corpo.model, j.usage); r = r2; j = j2; corpo.model = MODELO_DECISAO;
        }
      } catch { /* sem segunda opinião: vale a primeira */ }
    }
    try {
      anotar(corpo.model, j.usage);
      const m = j.choices?.[0]?.message;
      if (!novo || !m || typeof m.content !== 'string' || corpo.response_format) return r;
      const limpo = semRepeticao(m.content); if (limpo === m.content) return r;
      m.content = limpo; const h = new Headers(r.headers); for (const k of ['content-length', 'content-encoding', 'transfer-encoding']) h.delete(k);
      return new Response(JSON.stringify(j), { status: r.status, statusText: r.statusText, headers: h });
    } catch { return r; }
  };
}
/** Liga no processo inteiro. Chamar de novo troca pela versão atual, sem empilhar. */
function instalar() {
  if (globalThis.__wolfFetchIA && globalThis.fetch !== globalThis.__wolfFetchIA) return false; // outro código embrulhou por cima
  globalThis.__wolfFetchOriginal ||= globalThis.fetch;
  globalThis.__wolfFetchIA = globalThis.fetch = criarFetch(globalThis.__wolfFetchOriginal);
  console.log('[IA modelo] camada ligada');
  return true;
}
module.exports = { instalar, criarFetch, preparar, semRepeticao, NOVO, REFORCO };
