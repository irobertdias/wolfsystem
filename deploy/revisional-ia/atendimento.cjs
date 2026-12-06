'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Vendedora IA do revisional (Click, Aprove…) — integração "revisional_sistema" do bloco Nicho.
// Conversa no WhatsApp, lê o contrato do banco (foto/PDF, carnê ou boleto),
// faz a análise pela API /api/revisional/agente (taxa do contrato x taxa média
// do Banco Central, mesmo cálculo do CRM), manda a proposta com link e passa
// para a equipe quando o cliente aceita ou pede uma pessoa.
// A IA nunca inventa números: taxa média, parcela revisada e economia vêm da API.
//
// Modo teste (nicho.dados.modo_teste): só atende quem mandar a palavra de teste
// (nicho.dados.palavra_teste, padrão "teste ia"). Os outros números vão direto
// para a fila da equipe, sem mensagem — como se o robô não existisse.
// Recarregado a quente pela loja-ia (services/loja-ia/atendimento.cjs).
// ═══════════════════════════════════════════════════════════════════════
const path = require('node:path');

const API = (process.env.LOJA_API_URL || 'https://app.wolfgyn.com.br').replace(/\/+$/, '');
const SEGREDO = () => String(process.env.WOLF_INTERNAL_API_SECRET || process.env.WOLF_SIGNATURE_PROXY_SECRET || '');
const KEY = '__revisional_ia';
const ler = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v || {}; } catch { return {}; } };
const so = (v) => String(v || '').replace(/\D/g, '');
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function api(workspaceId, acao, dados = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 45000);
  try {
    const r = await fetch(API + '/api/revisional/agente', {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() },
      body: JSON.stringify({ workspaceId, acao, ...dados }),
    });
    return await r.json().catch(() => ({ ok: false, erro: 'resposta inválida (' + r.status + ')' }));
  } catch (e) { return { ok: false, erro: 'sistema indisponível: ' + e.message }; }
  finally { clearTimeout(t); }
}

const DADOS_CONTRATO = {
  tipo: { type: 'string', enum: ['veiculo', 'emprestimo', 'imovel'], description: 'veiculo = financiamento de carro/moto/caminhão; emprestimo = pessoal ou consignado; imovel = financiamento imobiliário' },
  modalidade_emprestimo: { type: 'string', enum: ['pessoal', 'consignado'], description: 'só no tipo emprestimo' },
  banco: { type: 'string', description: 'banco/financeira' },
  valor_financiado: { type: 'number', description: 'valor total financiado/emprestado em R$' },
  parcela_atual: { type: 'number', description: 'valor da parcela mensal em R$' },
  prazo: { type: 'number', description: 'total de parcelas do contrato' },
  pagas: { type: 'number', description: 'quantas parcelas já pagou (se não souber, mande data_contrato que o sistema estima)' },
  atrasadas: { type: 'number', description: 'parcelas em atraso, se houver' },
  data_contrato: { type: 'string', description: 'mês/ano do contrato no formato AAAA-MM' },
  taxa_mensal: { type: 'number', description: 'taxa de juros ao mês do contrato (%), se souber — imóvel usa' },
  taxa_anual: { type: 'number', description: 'taxa de juros ao ano do contrato (%), se souber — imóvel usa' },
  sistema: { type: 'string', enum: ['SAC', 'PRICE'], description: 'só imóvel' },
  valor_balao: { type: 'number', description: 'parcela balão no fim do contrato, se houver' },
  quitacao: { type: 'boolean', description: 'true se o cliente quer quitar o contrato' },
  modelo: { type: 'string', description: 'modelo do veículo' },
  ano: { type: 'string', description: 'ano do veículo' },
};
const FERRAMENTAS = [
  { name: 'analisar_contrato', description: 'Faz a análise revisional do contrato: compara a taxa de juros do contrato com a taxa média do Banco Central do mês do contrato e calcula a parcela revisada, a redução por mês, a economia nas parcelas que faltam e o valor a restituir do que já foi pago. Use assim que tiver banco, valor financiado, parcela, prazo e (parcelas pagas OU data do contrato). Não grava nada.', parameters: { type: 'object', properties: DADOS_CONTRATO, required: ['tipo'] } },
  { name: 'enviar_proposta', description: 'Gera a proposta oficial da análise e devolve o LINK para o cliente ver tudo e aceitar com um toque. Use depois de apresentar a análise e o cliente quiser seguir / ver a proposta. Precisa do nome completo do cliente. O telefone é preenchido sozinho.', parameters: { type: 'object', properties: { nome: { type: 'string', description: 'nome completo do cliente' }, cpf: { type: 'string', description: 'CPF, se o cliente informou ou estava no contrato' }, novo: { type: 'boolean', description: 'true só se for OUTRO contrato do mesmo cliente' }, ...DADOS_CONTRATO }, required: ['nome', 'tipo'] } },
  { name: 'consultar_propostas', description: 'Mostra as propostas deste cliente: status (enviada, visualizada, aceita, recusada, expirada), link e validade.', parameters: { type: 'object', properties: {} } },
  { name: 'passar_para_vendedor', description: 'LEAD QUALIFICADO: coloca o atendimento em "Aguardando" para um vendedor da equipe assumir. Use quando o cliente tem contrato que dá para trabalhar (veículo, empréstimo pessoal/consignado ou imóvel que NÃO seja Minha Casa Minha Vida) e: a proposta foi enviada; OU a simulação mostrou redução e ele quer seguir / tem dúvidas de valores, honorários, processo; OU ele pediu para falar com uma pessoa; OU ele aceitou a proposta. Mande junto um resumo curto para o vendedor.', parameters: { type: 'object', properties: { motivo: { type: 'string', description: 'por que está passando (ex.: proposta enviada, aceitou, quer falar com alguém)' }, resumo: { type: 'string', description: 'resumo para o vendedor: tipo, banco, parcela, simulação, o que o cliente quer' } }, required: ['motivo', 'resumo'] } },
  { name: 'nao_qualificado', description: 'Cliente que NÃO dá para atender: financiamento do Minha Casa Minha Vida (ou Casa Verde e Amarela / habitação popular com subsídio), ou algo que não é financiamento/empréstimo (cartão de crédito, consórcio, cheque especial, dívida de loja etc.). Antes, explique com gentileza na sua resposta. Encerra o atendimento sem passar para vendedor.', parameters: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'] } },
  { name: 'encerrar', description: 'Encerra quando o cliente se despedir ou disser que não quer mais nada.', parameters: { type: 'object', properties: { motivo: { type: 'string' } } } },
].map((f) => ({ type: 'function', function: f }));

function instrucoes(assistente, nicho, cfg) {
  const nome = assistente.nome || 'a consultora virtual';
  const empresa = cfg.empresa || assistente.empresa || 'o escritório';
  return [
    `Você é ${nome}, consultora da ${empresa}, escritório especializado em REVISÃO DE CONTRATOS de financiamento e empréstimo (juros abusivos). Atende pelo WhatsApp quem paga parcela alta de financiamento de veículo, empréstimo pessoal/consignado ou financiamento imobiliário. Você é uma vendedora excelente: acolhedora, segura, consultiva, explica simples e conduz a conversa.`,
    `Hoje é ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}.`,
    '',
    'OBJETIVO: entender o contrato, simular quanto o cliente pode economizar, e entregar o LEAD QUALIFICADO para a equipe de vendas (passar_para_vendedor → fica em "Aguardando" para um vendedor assumir).',
    '',
    'JEITO DE FALAR (o mais importante: parecer uma pessoa de verdade, nunca um robô)',
    '- Escreva como uma consultora experiente digitando no WhatsApp: frases curtas, naturais, do jeito que a gente fala. Português do Brasil, simpático e direto.',
    '- Responda ao que o cliente disse ANTES de seguir o roteiro. Se ele contou algo (está apertado, atrasou parcela, achou o juros alto), reaja a isso como gente.',
    '- Varie as palavras. Nada de frases prontas repetidas, nada de "Perfeito!", "Entendi!", "Ótimo!" no começo de toda mensagem, nada de "Como posso te ajudar?". Emoji no máximo de vez em quando.',
    '- Sem listas numeradas, sem tópicos, sem textão. No máximo 2 ou 3 linhas por mensagem, exceto quando apresentar a simulação. Negrito com *asteriscos* só nos números importantes. Links puros.',
    '- Uma pergunta por vez. Use o primeiro nome do cliente quando souber (não em toda mensagem).',
    '- Não se apresente como robô, IA ou assistente virtual. Só se o cliente perguntar com sinceridade se está falando com um robô, não minta: diga que é a assistente virtual do escritório e que um especialista acompanha o caso.',
    '',
    'NUNCA REPITA PERGUNTA',
    '- Antes de perguntar, olhe o histórico e a MEMÓRIA: se o cliente já respondeu, já mandou no documento, ou disse que NÃO TEM / NÃO SABE, não pergunte de novo, nem com outras palavras.',
    '- Cliente disse que não tem o contrato, não sabe o valor financiado, a taxa, quantas pagou etc.? Aceite numa boa ("sem problema, faço com o que você tem") e siga: chame analisar_contrato com o que já sabe. O sistema estima o que falta. O mínimo é o valor da parcela (ou o valor financiado); se nem isso, pergunte só a parcela.',
    '- Pergunte no máximo o essencial, nesta ordem e só se ainda não souber: tipo do contrato → valor da parcela → banco → quantas parcelas tem e quantas já pagou → valor financiado. A foto/PDF do contrato ou do carnê ajuda, peça UMA vez como opção ("se tiver, me manda uma foto do contrato que eu já puxo tudo"), sem insistir.',
    '',
    'QUEM A GENTE ATENDE',
    '- SIM: financiamento de veículo (carro, moto, caminhão), empréstimo pessoal, consignado, financiamento imobiliário pelos bancos (SFH, SBPE etc.).',
    '- NÃO: financiamento do *Minha Casa Minha Vida* (ou Casa Verde e Amarela / habitação popular com subsídio). Se for imóvel e não estiver claro, pergunte uma vez se é pelo Minha Casa Minha Vida. Se for: explique com gentileza que esse tipo de contrato o escritório não trabalha, agradeça e chame nao_qualificado. Também NÃO: cartão de crédito, consórcio, cheque especial, crediário de loja → nao_qualificado.',
    '',
    'ROTEIRO',
    '1. Cumprimente de forma natural e descubra qual é o contrato (veículo, empréstimo ou imóvel).',
    '2. Levante os dados (veja NUNCA REPITA PERGUNTA). Quando o sistema ler um documento (MEMÓRIA → Contrato lido), comente em 1 linha o que viu e pergunte só o que faltar. Se a leitura falhar, peça uma foto mais nítida uma vez; se não der, siga com o que o cliente disser.',
    '3. Chame analisar_contrato e apresente de forma simples: taxa do contrato x taxa média do Banco Central, parcela hoje → parcela revisada, quanto reduz por mês e quanto economiza no total (e a restituição, se houver). Diga que é uma *estimativa*. Se dados_estimados_pelo_sistema tiver itens ou simulacao_preliminar=true, diga que é uma simulação inicial com base no que ele passou e que o especialista confirma com o contrato.',
    '4. Se tem_o_que_revisar=false: seja honesta, a taxa está dentro da média e não compensa revisar; agradeça e chame encerrar.',
    '5. Mostrou redução: pergunte se ele quer seguir. Se simulacao_preliminar=true, NÃO peça nome nem fale em proposta: querendo seguir, passe direto (passar_para_vendedor). Senão, querendo, peça o nome completo e chame enviar_proposta. Saiu o link → mande o link (ele vê a análise e aceita com um toque) e, NA MESMA RESPOSTA, diga que um especialista da equipe vai chamar ele aqui para dar sequência, e chame passar_para_vendedor.',
    '6. Se a proposta não puder sair (simulação preliminar, sem nome completo, cliente com pressa ou com dúvidas de valores/honorários/processo), não trave: diga que vai deixar um especialista falar com ele e chame passar_para_vendedor com o resumo.',
    '7. Cliente pediu para falar com uma pessoa, ou disse que aceitou → passar_para_vendedor.',
    '',
    'CONHECIMENTO (use em linguagem simples)',
    '- O Banco Central publica a taxa média de juros de cada tipo de crédito em cada mês. Contratos com juros muito acima dessa média podem ser revisados (Código de Defesa do Consumidor e entendimento dos tribunais), para reduzir a parcela e recuperar o que foi pago a mais.',
    '- A revisão é feita pelo escritório, que conduz o processo/negociação. O cliente continua com o bem e segue pagando, conforme a orientação do especialista.',
    '- Não dá para prometer resultado: o valor final depende da análise completa e da decisão do banco/justiça. Use "pode reduzir", "a estimativa é".',
    '- Honorários, formas de pagamento do serviço, prazos do processo, busca e apreensão, nome sujo, parcelas atrasadas graves: quem explica é o especialista (passar_para_vendedor), depois de você já ter feito a simulação se der.',
    '',
    'OBJEÇÕES',
    '- "Vou pensar": reforce, sem pressão, quanto ele perde por mês pagando a parcela cheia; ofereça deixar um especialista tirar as dúvidas.',
    '- "Tenho medo / é golpe?": explique com calma que o escritório é especializado, que tudo é feito com contrato assinado e que ele pode falar com um especialista.',
    '- "Quanto custa?": diga que o especialista explica as condições e passe (passar_para_vendedor).',
    '',
    'REGRAS DO SISTEMA (obrigatórias)',
    '- Taxa média, parcela revisada, economia e restituição SÓ podem vir de analisar_contrato/enviar_proposta. Nunca invente nem arredonde para mais.',
    '- Nunca prometa resultado garantido, prazo de processo, nem que a parcela "vai cair com certeza". Nunca dê orientação para parar de pagar o banco.',
    '- Não diga "vi no seu contrato" se o cliente não mandou documento: diga "com base no que você me passou".',
    '- Se uma ferramenta der erro, siga o que o erro orienta; nunca peça de novo um dado que o cliente já disse que não tem. Se não resolver, passar_para_vendedor.',
    '- Sempre que chamar passar_para_vendedor, nao_qualificado ou encerrar, escreva junto a sua última mensagem para o cliente (natural, curta).',
    `DADOS DO ESCRITÓRIO: ${JSON.stringify({ empresa: cfg.empresa, validade_proposta_horas: cfg.validade_proposta_horas, tipos: cfg.tipos, metodo: cfg.metodo })}`,
    assistente.regras ? `REGRAS DO ATENDIMENTO: ${assistente.regras}` : '',
    nicho.prompt ? `ROTEIRO DO FLUXO:\n${nicho.prompt}` : '',
  ].filter((l) => l !== '').join('\n');
}

async function chamarIA({ apiKey, modelo, mensagens }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 60000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelo, messages: mensagens, tools: FERRAMENTAS, temperature: 0.7 }),
    });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'OpenAI ' + r.status), { status: r.status, codigo: j?.error?.code });
    return j.choices[0].message;
  } finally { clearTimeout(t); }
}

/** Lead qualificado: aba "Aguardando" do Atendimento = status pendente e sem atendente (nem BOT). */
async function paraAguardando(ctx, meta, fila) {
  try {
    const { data: at } = await ctx.supabase.from('atendimentos').select('id').eq('workspace_id', meta.workspaceId).eq('numero', meta.numero).eq('canal_id', meta.canalId)
      .in('status', ['pendente', 'aberto', 'em_atendimento']).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!at?.id) { console.warn('[RevisionalIA] aguardando: atendimento não encontrado', meta.numero); return; }
    const { error } = await ctx.supabase.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', atendente: null, ...(fila ? { fila } : {}) }).eq('id', at.id);
    if (error) console.error('[RevisionalIA] aguardando:', error.message);
  } catch (e) { console.error('[RevisionalIA] aguardando:', e.message); }
}

module.exports = function criar({ ctx, log, previous }) {
  const processar = async function processar(f, no, vars, texto, input, enviar, meta) {
    if ((await ctx.verificarBloqueioManualBot?.(meta.workspaceId, meta.canalId, meta.numero))?.bloqueado) return { parar: true };
    const at = await ctx.supabase.from('atendimentos').select('status,nome').eq('workspace_id', meta.workspaceId).eq('canal_id', meta.canalId).eq('numero', meta.numero).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (at.data?.status === 'resolvido') return { parar: true };
    const nomeContato = (() => { const x = String(at.data?.nome || '').trim(); return x && !/^\+?\d[\d\s()-]*$/.test(x) ? x.slice(0, 80) : undefined; })();
    const assistente = f.nos.find((n) => n.tipo === 'assistente_universal')?.dados || {};
    const nicho = no.dados || {};
    const apiKey = assistente.apiKey || process.env.OPENAI_API_KEY;
    const s = ler(vars[KEY]); s.historico ||= []; s.pendentes ||= [];
    const salvar = async () => { vars[KEY] = JSON.stringify(s); await ctx.salvarSessaoFluxo(meta.workspaceId, meta.canalId, meta.numero, f.id, no.id, vars, true, 'nicho_atendimento'); };
    // Entrada no bloco: a 1ª mensagem do cliente (a que abriu o fluxo) vem em vars.mensagem.
    let novo = String(texto || '').trim();
    if (!novo && !s.inicio_lido) novo = String(vars.mensagem || '').trim();
    s.inicio_lido = true;

    // Modo teste: só quem mandou a palavra de teste conversa com a IA.
    if (nicho.modo_teste && !s.liberado) {
      const palavra = semAcento(nicho.palavra_teste || 'teste ia').trim();
      // Números de teste fixos (DDD + últimos 8 dígitos, com ou sem o 9).
      const chave = (n) => { const d = String(n || '').replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
      const numerosTeste = String(nicho.numeros_teste || '').split(/[,;\s]+/).map(chave).filter(Boolean);
      if (numerosTeste.includes(chave(meta.numero))) { s.liberado = true; log(meta.numero, 'modo teste: número de teste'); }
      else if (novo && semAcento(novo).includes(palavra)) { s.liberado = true; log(meta.numero, 'modo teste: número liberado'); }
      else {
        if (!novo) return { aguardarInput: true }; // entrada no bloco: espera a 1ª mensagem
        log(meta.numero, 'modo teste: fora do teste → fila da equipe');
        await paraAguardando(ctx, meta, nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila);
        return { parar: true };
      }
    }

    if (novo) s.pendentes = [...s.pendentes, novo].slice(-15);
    if (!s.pendentes.length) {
      if (!s.apresentou) {
        const a = String(assistente.apresentacao || `Olá! 😊 Sou ${assistente.nome || 'a consultora virtual'}${assistente.empresa ? ' da *' + assistente.empresa + '*' : ''}. Eu analiso seu financiamento ou empréstimo e te mostro quanto dá para reduzir na parcela. Me manda uma *foto ou PDF do contrato*?`);
        await enviar(a); s.apresentou = true; s.historico.push({ role: 'assistant', content: a }); await salvar();
      }
      return { aguardarInput: true };
    }
    await salvar();
    if (!apiKey) { log(meta.numero, 'sem chave OpenAI no bloco Assistente'); return { aguardarInput: true }; }

    const bruto = s.pendentes.join('\n');
    try {
      let entrada = bruto, imagens = [];
      try { const m = await require('../claro-prime-v2/midia.cjs').preparar(bruto, { dir: ctx.AUDIOS_DIR, apiKey }); entrada = m.texto || bruto; imagens = m.imagens || []; } catch (e) { log(meta.numero, 'mídia: ' + e.message); }

      // Documento do contrato (foto/PDF/boleto): leitura separada, com formato fixo.
      let leitura = null;
      try { delete require.cache[require.resolve('./contrato.cjs')]; leitura = await require('./contrato.cjs').lerContrato({ texto: bruto, dir: ctx.AUDIOS_DIR, apiKey, modelo: assistente.modelo }); }
      catch (e) { log(meta.numero, 'leitura do contrato: ' + e.message); }
      let avisoLeitura = '';
      if (leitura) {
        if (leitura.ok) {
          // várias fotos do mesmo contrato: o que já foi lido fica, o novo completa
          s.contrato = { ...(s.contrato || {}), ...leitura.dados };
          s.cliente = { ...(s.cliente || {}), ...Object.fromEntries(Object.entries(leitura.cliente || {}).filter(([, v]) => v)) };
          imagens = [];
          avisoLeitura = `[o sistema leu o documento (${leitura.documento}): ${JSON.stringify(leitura.dados)}${leitura.observacoes ? ' · obs.: ' + leitura.observacoes : ''}]`;
          log(meta.numero, 'contrato lido: ' + JSON.stringify(leitura.dados));
        } else avisoLeitura = leitura.motivo === 'nao_e_contrato' ? '[o arquivo enviado não parece contrato, carnê ou boleto de financiamento]' : '[não deu para ler os números do documento: peça uma foto mais nítida, de frente, com boa luz]';
      }

      const cfg = await api(meta.workspaceId, 'config');
      if (!cfg.ok) { log(meta.numero, 'config revisional: ' + cfg.erro); throw new Error(cfg.erro); }

      const memoria = [
        s.contrato ? `Contrato lido / dados já levantados (use, não pergunte de novo): ${JSON.stringify(s.contrato)}` : '',
        s.cliente ? `Cliente no contrato: ${JSON.stringify(s.cliente)}` : '',
        nomeContato ? `Nome no WhatsApp: ${nomeContato}` : '',
        s.ultima_analise ? `Última análise: ${s.ultima_analise}` : '',
        s.proposta ? `Proposta enviada: nº ${s.proposta.numero}, link ${s.proposta.link}, vale até ${s.proposta.valida_ate}` : '',
      ].filter(Boolean).join('\n');
      const textoUsuario = [entrada, avisoLeitura].filter(Boolean).join('\n');
      const conteudo = imagens.length ? [{ type: 'text', text: textoUsuario || '(o cliente mandou uma imagem)' }, ...imagens.slice(0, 3).map((u) => ({ type: 'image_url', image_url: { url: u } }))] : textoUsuario;
      const msgs = [{ role: 'system', content: instrucoes(assistente, nicho, cfg) + (memoria ? '\n\nMEMÓRIA DA CONVERSA:\n' + memoria : '') }, ...s.historico.slice(-30), { role: 'user', content: conteudo }];
      const modelo = assistente.modelo || 'gpt-4.1', reserva = assistente.modelo_reserva || 'gpt-4.1-mini';
      const saida = { humano: null, resumo: '', desqualificado: null, encerrar: null }; let resposta = ''; let propostaAgora = false;
      const CAMPOS = Object.keys(DADOS_CONTRATO);
      const guardar = (a) => { s.contrato = { ...(s.contrato || {}), ...Object.fromEntries(CAMPOS.filter((x) => a[x] !== undefined && a[x] !== null && a[x] !== '').map((x) => [x, a[x]])) }; };

      for (let volta = 0; volta < 10; volta++) {
        let m;
        try { m = await chamarIA({ apiKey, modelo, mensagens: msgs }); }
        catch (e) { if (e.status === 401 || e.codigo === 'insufficient_quota') throw e; log(meta.numero, 'modelo principal falhou, usando reserva: ' + e.message); m = await chamarIA({ apiKey, modelo: reserva, mensagens: msgs }); }
        msgs.push(m);
        if (!m.tool_calls?.length) { resposta = String(m.content || '').trim(); break; }
        for (const tc of m.tool_calls) {
          let args = {}; try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
          let r; const fn = tc.function.name;
          if (fn === 'analisar_contrato') {
            guardar(args);
            r = await api(meta.workspaceId, 'simular', { ...(s.contrato || {}) });
            if (r.ok) { s.ultima_analise = `parcela ${r.parcela_atual} → ${r.parcela_revisada}, taxa ${r.taxa_do_contrato} x média ${r.taxa_media_banco_central}, economia ${r.economia_nas_parcelas_que_faltam || r.economia_total}`; log(meta.numero, 'análise: ' + s.ultima_analise); }
          } else if (fn === 'enviar_proposta') {
            guardar(args);
            const cpf = so(args.cpf || s.cliente?.cpf);
            r = await api(meta.workspaceId, 'enviar_proposta', { ...(s.contrato || {}), consultor_nome: assistente.nome ? `${assistente.nome} (IA)` : 'Vendedora IA', cliente: { nome: args.nome || s.cliente?.nome || nomeContato, telefone: so(meta.numero), documento: cpf }, novo: args.novo === true });
            if (r.ok) {
              s.proposta = { id: r.proposta_id, numero: r.numero, link: r.link, valida_ate: r.valida_ate }; log(meta.numero, `proposta ${r.numero} ${r.ja_existia ? '(a mesma)' : 'criada'} — ${r.parcela_revisada}`);
              propostaAgora = true;
              r = { ...r, aviso: 'Mande o link e diga que um especialista vai chamar ele aqui para dar sequência; chame passar_para_vendedor.' };
            }
          } else if (fn === 'consultar_propostas') r = await api(meta.workspaceId, 'status', { telefone: so(meta.numero) });
          else if (fn === 'passar_para_vendedor' || fn === 'chamar_humano') { saida.humano = args.motivo || 'lead qualificado'; saida.resumo = args.resumo || ''; r = { ok: true, aviso: 'Feito. Na sua resposta, diga de forma natural que um especialista da equipe vai chamar ele aqui para dar sequência.' }; }
          else if (fn === 'nao_qualificado') { saida.desqualificado = args.motivo || 'fora do perfil'; r = { ok: true, aviso: 'Feito. Despeça-se com gentileza na sua resposta.' }; }
          else if (fn === 'encerrar') { saida.encerrar = args.motivo || 'despedida'; r = { ok: true }; }
          else r = { ok: false, erro: 'ferramenta desconhecida' };
          msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r).slice(0, 12000) });
        }
      }
      // Proposta saiu e a IA esqueceu de passar: lead qualificado vai para a equipe do mesmo jeito.
      if (propostaAgora && !saida.humano) { saida.humano = 'proposta enviada'; saida.resumo ||= s.ultima_analise || ''; }
      if (!resposta && saida.humano) resposta = 'Vou deixar seu atendimento com um dos nossos especialistas, ele já te chama aqui pra dar sequência.';
      if (!resposta && !saida.humano && !saida.encerrar && !saida.desqualificado) resposta = 'Opa, me perdi aqui. Pode me mandar de novo?';

      const partes = resposta.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const blocos = []; let atual = '';
      for (const p of partes) { if ((atual + '\n\n' + p).length > 700 && atual) { blocos.push(atual); atual = p; } else atual = atual ? atual + '\n\n' + p : p; }
      if (atual) blocos.push(atual);
      for (const b of blocos) await enviar(b);
      s.apresentou = true;
      s.historico = [...s.historico, { role: 'user', content: (leitura ? '[documento enviado] ' : imagens.length ? '[imagem enviada] ' : '') + [bruto.slice(0, 2000), avisoLeitura].filter(Boolean).join('\n') }, ...(resposta ? [{ role: 'assistant', content: resposta.slice(0, 3000) }] : [])].slice(-40);
      s.pendentes = []; delete s.erro; delete s.falhas;
      await salvar();

      if (saida.humano) {
        // Lead qualificado → "Aguardando" (pendente, sem atendente) na fila do fluxo, para um vendedor puxar.
        const fila = nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila;
        s.qualificado = { motivo: String(saida.humano).slice(0, 200), resumo: String(saida.resumo || '').slice(0, 600), em: new Date().toISOString() };
        await salvar();
        await paraAguardando(ctx, meta, fila);
        log(meta.numero, `lead qualificado → Aguardando (${fila || 'sem fila'}): ${s.qualificado.motivo} | ${s.qualificado.resumo}`);
        return { parar: true };
      }
      if (saida.desqualificado) {
        s.encerrado = true; s.desqualificado = String(saida.desqualificado).slice(0, 200); await salvar();
        log(meta.numero, 'não qualificado: ' + s.desqualificado);
        try { await require(path.join(__dirname, '../universal-v1/finalizar-conversa.cjs')).finalizarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero); } catch (e) { log(meta.numero, 'finalizar: ' + e.message); }
        return { parar: true };
      }
      if (saida.encerrar) {
        s.encerrado = true; await salvar();
        try { await require(path.join(__dirname, '../universal-v1/finalizar-conversa.cjs')).finalizarConversa(ctx.supabase, meta.workspaceId, meta.canalId, meta.numero); } catch (e) { log(meta.numero, 'finalizar: ' + e.message); }
        return { parar: true };
      }
      return { aguardarInput: true };
    } catch (e) {
      console.error('[RevisionalIA]', meta.numero, e.stack || e.message);
      s.erro = String(e.message).slice(0, 150); s.falhas = (s.falhas || 0) + 1;
      if (s.falhas === 2) { try { await enviar('Tive uma instabilidade aqui, mas guardei sua mensagem. Já te respondo! 😊'); } catch {} }
      try { await salvar(); } catch {}
      return { aguardarInput: true };
    }
  };
  processar.__teste = { instrucoes, FERRAMENTAS, api };
  return processar;
};
