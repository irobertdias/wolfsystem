'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Vendedora IA do revisional — eventos da proposta (rodado pelo tick do push, ~20 s).
//  • ACEITOU no link  → a IA comemora e a roleta de distribuição entrega a um vendedor
//    (sem roleta / fora do horário → "Aguardando").
//  • RECUSOU no link  → a IA continua com o cliente para tentar o aceite (nova proposta).
//  • VENCEU sem decisão → idem: a IA retoma e oferece uma proposta nova.
// Só mexe em conversa que ainda está com a IA (atendente BOT/vazio, fluxo não bloqueado).
// Marca na proposta (dados.ia_evento) para não repetir.
// Também processa /root/wolf-whatsapp/_revisional_reprocessar.json (lista de
// { ws, numero, texto }) para acordar a IA numa conversa específica.
// ═══════════════════════════════════════════════════════════════════════
const fs = require('node:fs');
const etq = () => { const p = require.resolve('./etiquetas.cjs'); delete require.cache[p]; return require(p); };
const hor = () => { const p = require.resolve('./horario.cjs'); delete require.cache[p]; return require(p); };
const REPROCESSAR = '/root/wolf-whatsapp/_revisional_reprocessar.json';
const semPais = (v) => { let d = String(v ?? '').replace(/\D/g, ''); if (d.startsWith('55') && d.length >= 12) d = d.slice(2); return d; };
const ler = (v) => { try { return typeof v === 'string' ? JSON.parse(v) : v || {}; } catch { return {}; } };
let ultimo = 0;

async function marcar(db, p, evento) {
  const dados = { ...(p.dados || {}), ia_evento: evento, ia_evento_em: new Date().toISOString() };
  await db.from('revisional_propostas').update({ dados }).eq('id', p.id).eq('workspace_id', p.workspace_id);
}

/** Atendimento aberto deste telefone (mesmo DDD + 8 últimos dígitos). */
async function atendimentoDo(db, ws, telefone) {
  const n = semPais(telefone); if (n.length < 10) return null;
  const { data } = await db.from('atendimentos').select('id,numero,canal_id,atendente,status,fila,bloqueado_fluxo,nome')
    .eq('workspace_id', ws).like('numero', `%${n.slice(-8)}`).in('status', ['pendente', 'aberto', 'em_atendimento'])
    .order('created_at', { ascending: false }).limit(5);
  return (data || []).find((a) => semPais(a.numero).slice(0, 2) === n.slice(0, 2)) || null;
}

// A roleta pode pôr o e-mail do vendedor já na entrada (com o robô ainda ativo): vale o bloqueio do fluxo.
const comIA = (at) => at && !at.bloqueado_fluxo;
async function vendedorDaRoleta(ctx, ws, fila) {
  if (typeof ctx.distribuirViaRoleta !== 'function') return null;
  try { return (await ctx.distribuirViaRoleta(ws, fila || '')) || (fila ? await ctx.distribuirViaRoleta(ws, '') : null) || null; }
  catch (e) { console.error('[RevisionalIA eventos] roleta:', e.message); return null; }
}

/** Acorda a IA na conversa com um aviso "[sistema] ...". */
async function acordar(ctx, ws, at, aviso, nomeCliente) {
  const db = ctx.supabase;
  const { data: ses } = await db.from('fluxo_sessoes').select('fluxo_id').eq('workspace_id', ws).eq('numero', at.numero).eq('status', 'ativo').order('id', { ascending: false }).limit(1).maybeSingle();
  const config = await ctx.getConfigCanal(at.canal_id);
  if (!config || String(config.tipo || '').toLowerCase() !== 'waba') { console.log(`[RevisionalIA eventos] canal ${at.canal_id} não é WABA`); return false; }
  const fnEnviar = async (txt) => {
    await ctx.enviarMensagemWaba(config, at.numero, txt);
    await ctx.salvarMensagem(ws, at.canal_id, at.fila || 'Fila Principal', at.numero, txt, 'bot', at.nome || nomeCliente);
  };
  await ctx.executarFluxo(ws, at.canal_id, at.numero, aviso, fnEnviar, ses?.fluxo_id || config.fluxoId || null, { canalTipo: 'waba' });
  return true;
}

// ── Modo "só triagem": o vendedor escreveu na conversa → a Júlia para na hora ──
// O lead já chega com vendedor (roleta na entrada) e a IA roda em paralelo só para a pergunta
// de triagem. Qualquer mensagem do vendedor (de 'humano') trava IA/fluxo daquela conversa.
let ultimaPausa = 0, triagem = { em: 0, canais: [], fluxos: [] };
async function carregarTriagem(db) {
  if (Date.now() - triagem.em <= 300000) return triagem;
  const { data: fl } = await db.from('fluxos').select('id,workspace_id,nos').eq('ativo', true).limit(2000);
  const fluxos = (fl || []).map((f) => ({ f, n: (f.nos || []).find((n) => n.tipo === 'nicho_atendimento' && n.dados?.nicho === 'revisional' && n.dados?.so_triagem) }))
    .filter((x) => x.n).map(({ f, n }) => ({ id: Number(f.id), ws: f.workspace_id, fila: n.dados?.fila || (f.nos || []).find((x) => x.tipo === 'transferir')?.dados?.fila || '' }));
  const wss = [...new Set(fluxos.map((f) => f.ws))];
  let canais = [];
  if (wss.length) {
    const { data: cx } = await db.from('conexoes').select('*').in('workspace_id', wss);
    const idsF = new Set(fluxos.map((f) => f.id));
    canais = (cx || []).filter((c) => c.modo === 'fluxo' && idsF.has(Number(c.fluxo_id || c.fluxoId))).map((c) => ({ ws: c.workspace_id, id: c.id }));
  }
  triagem = { em: Date.now(), canais, fluxos };
  return triagem;
}

// ── 08h (início do expediente): a Júlia para nas conversas que tocou de noite ──
// Conversa ainda com a IA (não qualificada, não encerrada, robô não travado) → trava a IA e
// vai para a roleta (vendedor que já era dono do lead continua com ele).
let ultimaEntrega = 0;
async function entregarDeManha(ctx) {
  if (Date.now() - ultimaEntrega < 60000) return; ultimaEntrega = Date.now();
  if (!hor().expediente()) return;
  const db = ctx.supabase;
  const { fluxos } = await carregarTriagem(db);
  if (!fluxos.length) return;
  const { data: sess } = await db.from('fluxo_sessoes').select('id,workspace_id,numero,canal_id,fluxo_id,variaveis').in('fluxo_id', fluxos.map((f) => f.id)).eq('status', 'ativo')
    .gte('updated_at', new Date(Date.now() - 4 * 86400000).toISOString()).limit(500);
  for (const row of sess || []) {
    try {
      const v = typeof row.variaveis === 'string' ? ler(row.variaveis) : row.variaveis || {};
      const s = ler(v.__revisional_ia);
      if (!s.noite || s.qualificado || s.encerrado) continue;
      if (s.etq_qualif !== 'semi') continue; // sem saber se é financiamento, não vai à roleta (14/12)
      const { data: at } = await db.from('atendimentos').select('id,numero,atendente,fila,bloqueado_ia,bloqueado_fluxo,bloqueado_typebot')
        .eq('workspace_id', row.workspace_id).eq('canal_id', row.canal_id).eq('numero', row.numero).neq('status', 'resolvido').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!at || (at.bloqueado_ia && at.bloqueado_fluxo && at.bloqueado_typebot)) continue;
      const fila = fluxos.find((f) => f.id === Number(row.fluxo_id))?.fila || at.fila || '';
      const jaTem = at.atendente && String(at.atendente).includes('@') ? at.atendente : null;
      const vendedor = jaTem || await vendedorDaRoleta(ctx, row.workspace_id, fila);
      const { error } = await db.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', atendente: vendedor || null }).eq('id', at.id);
      console.log(`[RevisionalIA expediente] ${row.workspace_id} ${row.numero}: Júlia para (conversa da noite) → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'}${error ? ' erro: ' + error.message : ''}`);
    } catch (e) { console.error('[RevisionalIA expediente]', row.numero, e.message); }
  }
}

// ── DESQUALIFICADO = encerrado, sempre ──
// Qualquer conversa aberta com a etiqueta DESQUALIFICADO (posta pela IA ou pelo vendedor) é
// finalizada e o contato fica bloqueado 7 dias. Roda a cada minuto e antes da roleta das 08h.
let ultimaDesq = 0;
async function encerrarDesqualificados(ctx) {
  if (Date.now() - ultimaDesq < 60000) return; ultimaDesq = Date.now();
  const db = ctx.supabase;
  const { canais } = await carregarTriagem(db);
  const wss = [...new Set(canais.map((c) => c.ws))];
  if (!wss.length) return;
  const { data: etqs } = await db.from('etiquetas').select('id').in('workspace_id', wss).ilike('nome', 'desqualificado');
  if (!etqs?.length) return;
  const { data: rel } = await db.from('atendimento_etiquetas').select('atendimento_id').in('etiqueta_id', etqs.map((e) => e.id)).limit(5000);
  const ids = [...new Set((rel || []).map((r) => r.atendimento_id))];
  const bloqueio = () => new Date(Date.now() + 7 * 86400000).toISOString();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: abertos } = await db.from('atendimentos').select('id,workspace_id,canal_id,numero,nome,atendente')
      .in('id', ids.slice(i, i + 200)).in('workspace_id', wss).in('status', ['pendente', 'aberto', 'em_atendimento']);
    for (const a of abertos || []) {
      try {
        try { await require('../universal-v1/finalizar-conversa.cjs').finalizarConversa(db, a.workspace_id, a.canal_id, a.numero); } catch (e) { console.error('[RevisionalIA desq] finalizar', a.numero, e.message); }
        const { error } = await db.from('atendimentos').update({ status: 'resolvido', bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, bloqueado_contato: true, bloqueado_ate: bloqueio(), atendente_finalizou: a.atendente && String(a.atendente).includes('@') ? a.atendente : 'BOT' }).eq('id', a.id);
        console.log(`[RevisionalIA desq] ${a.workspace_id} ${a.numero} (${a.nome || ''}): etiqueta DESQUALIFICADO → encerrado e bloqueado 7 dias${error ? ' erro: ' + error.message : ''}`);
      } catch (e) { console.error('[RevisionalIA desq]', a.numero, e.message); }
    }
  }
}

// ── 08h: roleta com TODOS os leads sem vendedor (BOT/Aguardando) dos canais da triagem ──
// Uma vez por dia, no 1º tick do expediente. Lead de antes das 08h de hoje: trava a IA (fica
// com o humano). Lead de hoje no expediente: só ganha o vendedor (a triagem segue e a Júlia
// para quando o vendedor escrever). Marca do dia em arquivo para não repetir após reload.
const MARCA_ROLETA = '/root/wolf-whatsapp/_revisional_roleta_manha.json';
const hojeBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
let ultimaVarredura = 0;
async function roletaDaManha(ctx) {
  if (Date.now() - ultimaVarredura < 60000) return; ultimaVarredura = Date.now();
  if (!hor().expediente() || typeof ctx.distribuirViaRoleta !== 'function') return;
  const dia = hojeBR();
  let marca = {}; try { marca = JSON.parse(fs.readFileSync(MARCA_ROLETA, 'utf8')) || {}; } catch {}
  const db = ctx.supabase;
  const { canais, fluxos } = await carregarTriagem(db);
  const pendentes = canais.filter((c) => marca[c.ws] !== dia);
  if (!pendentes.length) return;
  for (const c of pendentes) marca[c.ws] = dia;   // marca do dia por empresa
  fs.writeFileSync(MARCA_ROLETA, JSON.stringify(marca));
  const inicioHoje = new Date(`${dia}T08:00:00-03:00`).getTime();
  for (const c of pendentes) {
    const { data: ats } = await db.from('atendimentos').select('id,numero,atendente,fila,created_at,bloqueado_fluxo')
      .eq('workspace_id', c.ws).eq('canal_id', c.id).in('status', ['pendente', 'aberto', 'em_atendimento']).limit(2000);
    // Só vai à roleta quem a IA já sabe que tem financiamento (Semi-Qualificado ou Qualificado) — pedido de 14/12.
    const { data: etqQ } = await db.from('etiquetas').select('id').eq('workspace_id', c.ws).in('nome', ['Semi-Qualificado', 'Qualificado']);
    const idsQ = new Set();
    const semDono = (ats || []).filter((a) => !(a.atendente && String(a.atendente).includes('@')));
    if (etqQ?.length && semDono.length) {
      for (let i = 0; i < semDono.length; i += 200) {
        const { data: rel } = await db.from('atendimento_etiquetas').select('atendimento_id').in('etiqueta_id', etqQ.map((e) => e.id)).in('atendimento_id', semDono.slice(i, i + 200).map((a) => a.id));
        for (const r of rel || []) idsQ.add(r.atendimento_id);
      }
    }
    const semVendedor = semDono.filter((a) => idsQ.has(a.id));
    const fila = fluxos.find((f) => f.ws === c.ws)?.fila || '';
    const conta = {};
    for (const a of semVendedor) {
      try {
        const vendedor = await vendedorDaRoleta(ctx, c.ws, fila || a.fila || '');
        if (!vendedor) { console.log(`[RevisionalIA 08h] ${c.ws}: roleta não devolveu vendedor — parando`); break; }
        const travar = new Date(a.created_at).getTime() < inicioHoje;
        const upd = { atendente: vendedor, status: 'pendente', ...(travar ? { bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true } : {}) };
        const { error } = await db.from('atendimentos').update(upd).eq('id', a.id);
        if (error) console.error(`[RevisionalIA 08h] ${a.numero}:`, error.message);
        else conta[vendedor] = (conta[vendedor] || 0) + 1;
      } catch (e) { console.error('[RevisionalIA 08h]', a.numero, e.message); }
    }
    console.log(`[RevisionalIA 08h] ${c.ws} canal ${c.id}: ${semVendedor.length} sem vendedor → roleta ${JSON.stringify(conta)}`);
  }
}

// ── Semi-Qualificado parado: cliente não responde há 20 min → roleta (fora do horário: Aguardando) ──
const SEMI_PARADO_MIN = 20;
let ultimoSemi = 0;
async function semiParado(ctx) {
  if (Date.now() - ultimoSemi < 60000) return; ultimoSemi = Date.now();
  const db = ctx.supabase;
  const { fluxos } = await carregarTriagem(db);
  if (!fluxos.length) return;
  const { data: sess } = await db.from('fluxo_sessoes').select('id,workspace_id,numero,canal_id,fluxo_id,variaveis').in('fluxo_id', fluxos.map((f) => f.id)).eq('status', 'ativo')
    .gte('updated_at', new Date(Date.now() - 2 * 86400000).toISOString()).limit(1000);
  for (const row of sess || []) {
    try {
      const v = typeof row.variaveis === 'string' ? ler(row.variaveis) : row.variaveis || {};
      const s = ler(v.__revisional_ia);
      if (!s.unico || s.etq_qualif !== 'semi' || s.funil_ok || s.encerrado || s.qualificado) continue;
      const { data: at } = await db.from('atendimentos').select('id,numero,atendente,fila,status,bloqueado_ia,bloqueado_fluxo')
        .eq('workspace_id', row.workspace_id).eq('canal_id', row.canal_id).eq('numero', row.numero).neq('status', 'resolvido').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!at || at.bloqueado_fluxo || at.bloqueado_ia || (at.atendente && String(at.atendente).includes('@'))) continue;
      const { data: msgs } = await db.from('mensagens').select('de,created_at').eq('workspace_id', row.workspace_id).eq('canal_id', row.canal_id).eq('numero', row.numero).order('created_at', { ascending: false }).limit(1);
      const ult = msgs?.[0];
      if (!ult || ult.de === 'cliente' || (Date.now() - Date.parse(ult.created_at)) / 60000 < SEMI_PARADO_MIN) continue;
      const fila = fluxos.find((f) => f.id === Number(row.fluxo_id))?.fila || at.fila || '';
      const vendedor = hor().expediente() ? await vendedorDaRoleta(ctx, row.workspace_id, fila) : null;
      const { error } = await db.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', atendente: vendedor || null, ...(fila ? { fila } : {}) }).eq('id', at.id);
      console.log(`[RevisionalIA semi] ${row.workspace_id} ${row.numero}: Semi parado ${SEMI_PARADO_MIN} min → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'}${error ? ' erro: ' + error.message : ''}`);
    } catch (e) { console.error('[RevisionalIA semi]', row.numero, e.message); }
  }
}

async function pausarSeVendedorRespondeu(ctx) {
  if (Date.now() - ultimaPausa < 5000) return; ultimaPausa = Date.now();
  const db = ctx.supabase;
  await carregarTriagem(db);
  for (const c of triagem.canais) {
    const { data: msgs } = await db.from('mensagens').select('numero').eq('workspace_id', c.ws).eq('canal_id', c.id).eq('de', 'humano')
      .gte('created_at', new Date(Date.now() - 180000).toISOString()).limit(200);
    for (const numero of new Set((msgs || []).map((m) => m.numero))) {
      const { data: at } = await db.from('atendimentos').select('id,atendente,bloqueado_ia,bloqueado_fluxo,bloqueado_typebot')
        .eq('workspace_id', c.ws).eq('canal_id', c.id).eq('numero', numero).neq('status', 'resolvido').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!at || (at.bloqueado_ia && at.bloqueado_fluxo && at.bloqueado_typebot)) continue;
      const { error } = await db.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true }).eq('id', at.id);
      console.log(`[RevisionalIA triagem] ${c.ws} ${numero}: vendedor respondeu → Júlia pausada${error ? ' (erro: ' + error.message + ')' : ''} (${at.atendente || 'sem atendente'})`);
    }
  }
}

module.exports = async function eventosRevisionalIA(ctx) {
  try { if (ctx.supabase) await pausarSeVendedorRespondeu(ctx); } catch (e) { console.error('[RevisionalIA triagem] pausa:', e.message); }
  try { if (ctx.supabase) await entregarDeManha(ctx); } catch (e) { console.error('[RevisionalIA expediente]', e.message); }
  try { if (ctx.supabase) await encerrarDesqualificados(ctx); } catch (e) { console.error('[RevisionalIA desq]', e.message); }
  try { if (ctx.supabase) await roletaDaManha(ctx); } catch (e) { console.error('[RevisionalIA 08h]', e.message); }
  try { if (ctx.supabase) await semiParado(ctx); } catch (e) { console.error('[RevisionalIA semi]', e.message); }
  if (Date.now() - ultimo < 20000) return; ultimo = Date.now();
  const db = ctx.supabase; if (!db || typeof ctx.executarFluxo !== 'function') return;

  // Reprocessar conversas pedidas à mão (arquivo some depois de lido).
  if (fs.existsSync(REPROCESSAR)) {
    let lista = []; try { lista = JSON.parse(fs.readFileSync(REPROCESSAR, 'utf8')); } catch {}
    try { fs.unlinkSync(REPROCESSAR); } catch {}
    for (const r of Array.isArray(lista) ? lista : []) {
      try {
        const at = await atendimentoDo(db, r.ws, r.numero);
        if (!at) { console.log('[RevisionalIA eventos] reprocessar: sem atendimento', r.numero); continue; }
        if (at.bloqueado_fluxo) await db.from('atendimentos').update({ bloqueado_ia: false, bloqueado_fluxo: false, bloqueado_typebot: false }).eq('id', at.id);
        console.log('[RevisionalIA eventos] reprocessar', r.ws, at.numero);
        await acordar(ctx, r.ws, { ...at, bloqueado_fluxo: false }, String(r.texto || '[sistema] Continue a conversa.'), null);
      } catch (e) { console.error('[RevisionalIA eventos] reprocessar', r.numero, e.message); }
    }
  }

  const desde = new Date(Date.now() - 7 * 86400000).toISOString();
  const { data: props, error } = await db.from('revisional_propostas')
    .select('id,workspace_id,numero,status,cliente_nome,cliente_telefone,dados,created_at,respondida_em,expira_em,motivo_recusa')
    .eq('dados->>origem', 'vendedora_ia').gte('created_at', desde).order('created_at', { ascending: true }).limit(300);
  if (error) { console.error('[RevisionalIA eventos]', error.message); return; }

  for (const p of props || []) {
    const feito = p.dados?.ia_evento;
    const venceu = ['enviada', 'visualizada'].includes(p.status) && p.expira_em && Date.parse(p.expira_em) < Date.now();
    const evento = ['aceita', 'recusada'].includes(p.status) ? p.status : venceu ? 'expirada' : null;
    if (!evento || feito === evento) continue;
    try {
      await marcar(db, p, evento);
      const at = await atendimentoDo(db, p.workspace_id, p.cliente_telefone);
      if (!at) continue;
      if (evento === 'aceita' || evento === 'recusada') etq().marcarDepois(db, p.workspace_id, at.canal_id, at.numero, evento, (n, m) => console.error('[RevisionalIA eventos]', n, m));
      if (!comIA(at)) {
        // Aceitou mas a conversa ficou parada com o robô bloqueado e sem vendedor: roleta (ou Aguardando).
        if (evento === 'aceita' && (!at.atendente || at.atendente === 'BOT')) {
          const vendedor = hor().expediente() ? await vendedorDaRoleta(ctx, p.workspace_id, at.fila) : null;
          await db.from('atendimentos').update({ status: 'pendente', atendente: vendedor || null }).eq('id', at.id);
          console.log(`[RevisionalIA eventos] ${p.numero} aceita → ${vendedor ? 'roleta: ' + vendedor : 'Aguardando'} (${at.numero})`);
        }
        continue;
      }
      const aviso = evento === 'aceita'
        ? `[sistema] O cliente ACEITOU a proposta nº ${p.numero} no link agora.`
        : evento === 'recusada'
          ? `[sistema] O cliente RECUSOU a proposta nº ${p.numero} no link agora.${p.motivo_recusa ? ' Motivo que ele escreveu: "' + String(p.motivo_recusa).slice(0, 300) + '".' : ' Ele não escreveu o motivo.'}`
          : `[sistema] A proposta nº ${p.numero} VENCEU sem o cliente decidir.`;
      console.log(`[RevisionalIA eventos] ${p.numero} ${evento} → IA na conversa ${at.numero}`);
      await acordar(ctx, p.workspace_id, at, aviso, p.cliente_nome);
    } catch (e) { console.error('[RevisionalIA eventos]', p.numero, e.message); }
  }

  try { await lembretes(ctx); } catch (e) { console.error('[RevisionalIA lembretes]', e.message); }
};

// ── Lembretes ao cliente que parou de responder ─────────────────────────────
// No máximo 4 por silêncio do cliente, só das 8h às 22h (Brasília), sempre dentro da janela
// de 24 h do WhatsApp oficial (depois disso a Meta só aceita modelo aprovado). Quem escreve
// é a própria Júlia, retomando de onde parou. Cliente respondeu → a contagem recomeça.
const EST_LEMB = '/root/wolf-whatsapp/revisional-ia-lembretes.json';
const LEMB_MIN = [30, 180, 480, 1320]; // depois da última mensagem do cliente: 30 min, 3 h, 8 h, 22 h
const LEMB_JANELA_MIN = 23 * 60 + 30;
const LEMB_INTERVALO_MIN = 20; // nunca dois lembretes colados (quando a fila acumula fora do horário)
// Modo só triagem (Click/Aprove): de 8 em 8 h. Cabem 3 dentro da janela de 24 h da Meta.
const LEMB_TRIAGEM_MIN = [480, 960, 1400];
let ultimoLemb = 0, fluxosRev = { em: 0, ids: [] };
const lerJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return {}; } };
const horaBR = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));

async function lembretes(ctx) {
  if (Date.now() - ultimoLemb < 60000) return; ultimoLemb = Date.now();
  const h = horaBR(); if (h < 8 || h >= 22) return;
  const db = ctx.supabase;
  if (Date.now() - fluxosRev.em > 600000) {
    const { data: fl } = await db.from('fluxos').select('id,nos').eq('ativo', true).limit(2000);
    fluxosRev = { em: Date.now(), ids: (fl || []).filter((f) => (f.nos || []).some((n) => n.tipo === 'nicho_atendimento' && n.dados?.nicho === 'revisional')).map((f) => f.id) };
  }
  if (!fluxosRev.ids.length) return;
  const { data: sess } = await db.from('fluxo_sessoes').select('id,workspace_id,numero,canal_id,fluxo_id,variaveis,no_atual')
    .in('fluxo_id', fluxosRev.ids).eq('status', 'ativo').eq('aguardando_input', true).gte('updated_at', new Date(Date.now() - 26 * 3600000).toISOString()).limit(500);
  const est = lerJson(EST_LEMB); let mudou = false;
  // Só silêncios que começaram depois que isto foi ligado (não dispara em conversa antiga).
  if (!est._inicio) { est._inicio = new Date().toISOString(); mudou = true; }
  // Modo só triagem: lembrete só fora do expediente, no máximo de 8 em 8 h.
  const idsTriagem = new Set((await carregarTriagem(db)).fluxos.map((f) => f.id));
  const expedienteAgora = hor().expediente();
  for (const row of sess || []) {
    try {
      const v = typeof row.variaveis === 'string' ? ler(row.variaveis) : row.variaveis || {};
      const s = ler(v.__revisional_ia);
      if (s.encerrado || s.qualificado || s.funil_ok || !s.apresentou) continue;
      // Funil que qualifica (14/12): follow-up para quem ainda não disse se é financiamento ou empréstimo,
      // o dia todo (8h–22h). O Semi parado vai à roleta em 20 min (semiParado), sem lembrete.
      const funilNovo = !!s.unico;
      if (funilNovo && s.etq_qualif === 'semi') continue;
      const ehTriagem = !funilNovo && idsTriagem.has(Number(row.fluxo_id));
      if (ehTriagem && expedienteAgora) continue;
      const PASSOS = ehTriagem ? LEMB_TRIAGEM_MIN : LEMB_MIN, INTERVALO = ehTriagem ? 480 : LEMB_INTERVALO_MIN;
      const { data: at } = await db.from('atendimentos').select('id,numero,canal_id,atendente,status,fila,bloqueado_fluxo,bloqueado_ia,nome')
        .eq('workspace_id', row.workspace_id).eq('canal_id', row.canal_id).eq('numero', row.numero).neq('status', 'resolvido').order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (!at || at.bloqueado_fluxo || at.bloqueado_ia || (at.atendente && at.atendente !== 'BOT')) continue;
      if ((await ctx.verificarBloqueioManualBot?.(row.workspace_id, row.canal_id, row.numero))?.bloqueado) continue;
      const { data: msgs } = await db.from('mensagens').select('id,de,created_at').eq('workspace_id', row.workspace_id).eq('canal_id', row.canal_id).eq('numero', row.numero).order('created_at', { ascending: false }).limit(30);
      if (!msgs?.length || msgs[0].de !== 'bot') continue;
      const cli = msgs.find((m) => m.de === 'cliente'); if (!cli || Date.parse(cli.created_at) < Date.parse(est._inicio)) continue;
      const k = `${row.workspace_id}|${row.numero}`;
      let e = est[k];
      if (!e || e.cliente !== cli.id) { e = est[k] = { cliente: cli.id, enviados: 0, ultimo: 0 }; mudou = true; }
      if (e.enviados >= PASSOS.length) continue;
      const desde = (Date.now() - Date.parse(cli.created_at)) / 60000;
      if (desde > LEMB_JANELA_MIN) { e.enviados = PASSOS.length; mudou = true; continue; }
      if (desde < PASSOS[e.enviados] || (Date.now() - e.ultimo) / 60000 < INTERVALO) continue;
      const n = e.enviados + 1;
      e.enviados = n; e.ultimo = Date.now(); mudou = true;
      fs.writeFileSync(EST_LEMB, JSON.stringify(est)); // grava antes de mandar: nunca repete
      const aviso = `[sistema] LEMBRETE ${n} de ${PASSOS.length}: o cliente não responde há ${desde < 90 ? Math.round(desde) + ' minutos' : Math.round(desde / 60) + ' horas'}. ` +
        'Mande UMA mensagem curta e natural retomando de onde vocês pararam (não repita a sua última mensagem, não use frase pronta de robô). ' +
        (ehTriagem ? 'Retome a pergunta que ficou pendente no funil (sem simulação nem proposta). ' : s.proposta ? `Ele já recebeu a proposta nº ${s.proposta.numero}: lembre quanto ele economiza e chame para abrir o link e aceitar. ` : 'Puxe a conversa para a simulação com o que ele já contou. ') +
        (n === PASSOS.length ? 'É o último lembrete: deixe a porta aberta para ele chamar quando quiser. ' : '') +
        'Não encerre o atendimento e não passe para vendedor por causa do silêncio.';
      console.log(`[RevisionalIA lembretes] ${row.workspace_id} ${row.numero} lembrete ${n}/${PASSOS.length}`);
      await acordar(ctx, row.workspace_id, at, aviso, at.nome);
      if (n === PASSOS.length) etq().marcarDepois(db, row.workspace_id, at.canal_id, at.numero, 'parou', (x, m) => console.error('[RevisionalIA lembretes]', x, m));
    } catch (err) { console.error('[RevisionalIA lembretes]', row.numero, err.message); }
  }
  // limpa conversas paradas há mais de 3 dias
  for (const [k, e] of Object.entries(est)) if (k !== '_inicio' && e.ultimo && Date.now() - e.ultimo > 3 * 86400000) { delete est[k]; mudou = true; }
  if (mudou) fs.writeFileSync(EST_LEMB, JSON.stringify(est));
}
