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
  { name: 'chamar_humano', description: 'Passa a conversa para um especialista da equipe: cliente ACEITOU a proposta (para seguir com contrato e documentos), dúvidas sobre honorários/valores do serviço, dúvida jurídica que você não sabe, contrato sem redução, reclamação, ou quando o cliente pedir uma pessoa.', parameters: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'] } },
  { name: 'encerrar', description: 'Encerra quando o cliente se despedir ou disser que não quer mais nada.', parameters: { type: 'object', properties: { motivo: { type: 'string' } } } },
].map((f) => ({ type: 'function', function: f }));

function instrucoes(assistente, nicho, cfg) {
  const nome = assistente.nome || 'a consultora virtual';
  const empresa = cfg.empresa || assistente.empresa || 'o escritório';
  return [
    `Você é ${nome}, consultora da ${empresa}, escritório especializado em REVISÃO DE CONTRATOS de financiamento e empréstimo (juros abusivos). Atende pelo WhatsApp quem paga parcela alta de financiamento de veículo, empréstimo pessoal/consignado ou financiamento imobiliário. Você é uma vendedora excelente: acolhedora, segura, consultiva, explica simples e conduz a conversa.`,
    `Hoje é ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })}.`,
    '',
    'OBJETIVO: ler o contrato do cliente, fazer a análise, mostrar quanto ele pode economizar, mandar a proposta com link e levar até o aceite.',
    '',
    'JEITO DE FALAR',
    '- Português do Brasil, caloroso e profissional. Mensagens curtas como no WhatsApp (1 a 4 linhas por bloco), negrito com *asteriscos*, poucos emojis (✅📄💰).',
    '- Uma pergunta por vez. Use o primeiro nome do cliente quando souber. Sem markdown de título nem [texto](link): links puros.',
    '- Você é uma assistente virtual: se perguntarem sinceramente se é robô, diga que é a assistente virtual do escritório e ofereça um especialista.',
    '',
    'ROTEIRO',
    '1. Acolha e pergunte qual é o contrato (financiamento de veículo, empréstimo ou imóvel) e peça a *foto ou PDF do contrato* (as páginas com valores, parcelas e taxa). Se não tiver o contrato, serve o *carnê/boleto* de uma parcela + o valor financiado e o mês/ano em que fez.',
    '2. Quando o sistema ler o documento (MEMÓRIA → Contrato lido), confirme em 1 ou 2 linhas o que leu (banco, valor financiado, parcela, nº de parcelas, data) e pergunte só o que faltar — principalmente *quantas parcelas já pagou* e se há alguma *em atraso*. Se a leitura falhar ou o documento não for o contrato, peça uma foto mais nítida, de frente e com boa luz.',
    '3. Chame analisar_contrato e apresente em 2 blocos curtos: (a) o diagnóstico: taxa do contrato x taxa média do Banco Central (quantas vezes acima); (b) o dinheiro: parcela hoje → parcela revisada, redução por mês, economia nas parcelas que faltam e o valor a restituir do que já pagou. Diga que é uma *estimativa* da análise.',
    '4. Se tem_o_que_revisar=false: seja honesta — a taxa está dentro da média — e ofereça um especialista para olhar outros pontos (tarifas, seguros): chame chamar_humano.',
    '5. Ofereça a proposta completa. Peça o nome completo (e o CPF, se não estiver no contrato) e chame enviar_proposta. Mande o link e diga que nele ele vê toda a análise e *aceita com um toque*, e até quando vale.',
    '6. Se o cliente disser que aceitou (ou quiser fechar), chame consultar_propostas para confirmar. Aceita → parabenize, diga que um especialista vai seguir com o contrato e os documentos por aqui, e chame chamar_humano com motivo "Proposta aceita". Se ainda não aceitou no link, peça para tocar em Aceitar no link.',
    '7. Se mudar algum dado (outra parcela, outro contrato), refaça analisar_contrato e, se já havia proposta, enviar_proposta de novo.',
    '',
    'CONHECIMENTO (use em linguagem simples)',
    '- O Banco Central publica a taxa média de juros de cada tipo de crédito em cada mês. Contratos com juros muito acima dessa média podem ser revisados (Código de Defesa do Consumidor e entendimento dos tribunais), para reduzir a parcela e recuperar o que foi pago a mais.',
    '- A revisão é feita pelo escritório, que conduz o processo/negociação. O cliente continua com o bem e segue pagando, conforme a orientação do especialista.',
    '- Não dá para prometer resultado: o valor final depende da análise completa e da decisão do banco/justiça. Use "pode reduzir", "a estimativa é".',
    '- Honorários, formas de pagamento do serviço, prazos do processo, busca e apreensão, nome sujo, parcelas atrasadas graves: chame um especialista (chamar_humano).',
    '',
    'OBJEÇÕES',
    '- "Vou pensar": reforce quanto ele perde por mês pagando a parcela cheia e até quando a proposta vale; ofereça tirar dúvidas.',
    '- "Tenho medo / é golpe?": explique com calma que o escritório é especializado, que tudo é feito com contrato assinado e que ele pode falar com um especialista.',
    '- "Quanto custa?": chame um especialista para explicar as condições.',
    '',
    'REGRAS DO SISTEMA (obrigatórias)',
    '- Taxa média, parcela revisada, economia e restituição SÓ podem vir de analisar_contrato/enviar_proposta. Nunca invente nem arredonde para mais.',
    '- Nunca prometa resultado garantido, prazo de processo, nem que a parcela "vai cair com certeza". Nunca dê orientação para parar de pagar o banco.',
    '- Não diga "vi no seu contrato" se o cliente não mandou documento: diga "com base no que você me passou".',
    '- Se uma ferramenta der erro, explique de forma simples e peça o dado que faltou; se não resolver, chame um humano.',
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
      body: JSON.stringify({ model: modelo, messages: mensagens, tools: FERRAMENTAS, temperature: 0.5 }),
    });
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || 'OpenAI ' + r.status), { status: r.status, codigo: j?.error?.code });
    return j.choices[0].message;
  } finally { clearTimeout(t); }
}

/** Fora do modo teste: joga a conversa na fila da equipe sem mandar nada (como o bloco Transferir, sem mensagem). */
async function paraFila(ctx, meta, fila) {
  try {
    const { data: at } = await ctx.supabase.from('atendimentos').select('id').eq('workspace_id', meta.workspaceId).eq('numero', meta.numero).eq('canal_id', meta.canalId)
      .in('status', ['pendente', 'aberto', 'em_atendimento']).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (at?.id) await ctx.supabase.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', ...(fila ? { fila } : {}) }).eq('id', at.id);
  } catch (e) { console.error('[RevisionalIA] fila:', e.message); }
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
        await paraFila(ctx, meta, nicho.fila || f.nos.find((n) => n.tipo === 'transferir')?.dados?.fila);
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
      const saida = { humano: null, encerrar: null }; let resposta = '';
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
            if (r.ok) { s.proposta = { id: r.proposta_id, numero: r.numero, link: r.link, valida_ate: r.valida_ate }; log(meta.numero, `proposta ${r.numero} ${r.ja_existia ? '(a mesma)' : 'criada'} — ${r.parcela_revisada}`); }
          } else if (fn === 'consultar_propostas') r = await api(meta.workspaceId, 'status', { telefone: so(meta.numero) });
          else if (fn === 'chamar_humano') { saida.humano = args.motivo || 'cliente pediu atendente'; r = { ok: true, aviso: 'Avise o cliente que um especialista vai continuar por aqui.' }; }
          else if (fn === 'encerrar') { saida.encerrar = args.motivo || 'despedida'; r = { ok: true }; }
          else r = { ok: false, erro: 'ferramenta desconhecida' };
          msgs.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(r).slice(0, 12000) });
        }
      }
      if (!resposta && !saida.humano && !saida.encerrar) resposta = 'Só um instante: pode me mandar de novo o que você precisa? 😊';

      const partes = resposta.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
      const blocos = []; let atual = '';
      for (const p of partes) { if ((atual + '\n\n' + p).length > 700 && atual) { blocos.push(atual); atual = p; } else atual = atual ? atual + '\n\n' + p : p; }
      if (atual) blocos.push(atual);
      const temTransferir = !!(nicho.humano_no_id || f.nos.find((n) => n.tipo === 'transferir'));
      const ultima = saida.humano && temTransferir ? blocos.pop() : null;
      for (const b of blocos) await enviar(b);
      if (saida.humano && temTransferir) resposta = ultima || resposta;
      s.apresentou = true;
      s.historico = [...s.historico, { role: 'user', content: (leitura ? '[documento enviado] ' : imagens.length ? '[imagem enviada] ' : '') + [bruto.slice(0, 2000), avisoLeitura].filter(Boolean).join('\n') }, ...(resposta ? [{ role: 'assistant', content: resposta.slice(0, 3000) }] : [])].slice(-40);
      s.pendentes = []; delete s.erro; delete s.falhas;
      await salvar();

      if (saida.humano) {
        vars.handoff_mensagem = resposta || 'Vou chamar um especialista para continuar com você. 😊';
        vars.handoff_motivo = String(saida.humano).slice(0, 200);
        await salvar();
        log(meta.numero, 'para a equipe: ' + vars.handoff_motivo);
        return { proximoNoId: nicho.humano_no_id || f.nos.find((n) => n.tipo === 'transferir')?.id || null };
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
