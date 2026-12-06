'use strict';
// ═══════════════════════════════════════════════════════════════════════
// Vendedora IA do revisional — eventos da proposta (rodado pelo tick do push, ~20 s).
//  • Cliente ACEITOU ou RECUSOU no link de uma proposta da IA → acorda a IA na conversa
//    com um aviso "[sistema] ..." para ela continuar (documentos / entender a recusa).
//  • Proposta da IA sem decisão há 3 h (cliente sumiu) → conversa vai para "Aguardando"
//    para um vendedor puxar. Aceitou mas os documentos pararam há 24 h → idem.
// Só mexe em conversa que ainda está com a IA (atendente BOT, fluxo não bloqueado).
// Marca na proposta (dados.ia_evento) para não repetir.
// ═══════════════════════════════════════════════════════════════════════
const SEM_DECISAO_MIN = 180;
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

const comIA = (at) => at && !at.bloqueado_fluxo && (!at.atendente || at.atendente === 'BOT');

module.exports = async function eventosRevisionalIA(ctx) {
  if (Date.now() - ultimo < 20000) return; ultimo = Date.now();
  const db = ctx.supabase; if (!db || typeof ctx.executarFluxo !== 'function') return;
  const desde = new Date(Date.now() - 3 * 86400000).toISOString();
  const { data: props, error } = await db.from('revisional_propostas')
    .select('id,workspace_id,numero,status,cliente_nome,cliente_telefone,dados,resultado,created_at,respondida_em,motivo_recusa')
    .eq('dados->>origem', 'vendedora_ia').gte('created_at', desde).order('created_at', { ascending: true }).limit(200);
  if (error) { console.error('[RevisionalIA eventos]', error.message); return; }

  for (const p of props || []) {
    const feito = p.dados?.ia_evento;
    try {
      // 1) aceitou / recusou no link
      if (['aceita', 'recusada'].includes(p.status) && feito !== p.status) {
        await marcar(db, p, p.status);
        const at = await atendimentoDo(db, p.workspace_id, p.cliente_telefone);
        if (!comIA(at)) { console.log(`[RevisionalIA eventos] ${p.numero} ${p.status}: conversa já com a equipe, IA não entra`); continue; }
        const { data: ses } = await db.from('fluxo_sessoes').select('fluxo_id,variaveis,status').eq('workspace_id', p.workspace_id).eq('numero', at.numero).eq('status', 'ativo').order('id', { ascending: false }).limit(1).maybeSingle();
        const est = ler(ler(ses?.variaveis)?.__revisional_ia);
        if (est.decisao === p.status) continue; // a IA já sabe (o cliente contou na conversa)
        const config = await ctx.getConfigCanal(at.canal_id);
        if (!config || String(config.tipo || '').toLowerCase() !== 'waba') { console.log(`[RevisionalIA eventos] ${p.numero}: canal ${at.canal_id} não é WABA`); continue; }
        const fnEnviar = async (txt) => {
          await ctx.enviarMensagemWaba(config, at.numero, txt);
          await ctx.salvarMensagem(p.workspace_id, at.canal_id, at.fila || 'Fila Principal', at.numero, txt, 'bot', at.nome || p.cliente_nome);
        };
        const aviso = p.status === 'aceita'
          ? `[sistema] O cliente ACEITOU a proposta nº ${p.numero} no link agora. Siga com ele: próximo passo e documentos.`
          : `[sistema] O cliente RECUSOU a proposta nº ${p.numero} no link agora.${p.motivo_recusa ? ' Motivo que ele escreveu: "' + String(p.motivo_recusa).slice(0, 300) + '".' : ' Ele não escreveu o motivo.'}`;
        console.log(`[RevisionalIA eventos] ${p.numero} ${p.status} → IA na conversa ${at.numero}`);
        await ctx.executarFluxo(p.workspace_id, at.canal_id, at.numero, aviso, fnEnviar, ses?.fluxo_id || config.fluxoId || config.fluxo_id || null, { canalTipo: 'waba' });
        continue;
      }
      // 2) aceitou, mas a conversa ficou parada com a IA (documentos não chegaram) há 24 h → Aguardando
      if (p.status === 'aceita' && feito === 'aceita' && Date.now() - Date.parse(p.dados?.ia_evento_em || p.respondida_em || p.created_at) > 24 * 3600000) {
        await marcar(db, p, 'aceita_parada');
        const at = await atendimentoDo(db, p.workspace_id, p.cliente_telefone);
        if (!comIA(at)) continue;
        await db.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', atendente: null }).eq('id', at.id);
        console.log(`[RevisionalIA eventos] ${p.numero} aceita, documentos parados há 24 h → Aguardando (${at.numero})`);
        continue;
      }
      // 3) sem decisão há 3 h → Aguardando
      if (['enviada', 'visualizada'].includes(p.status) && !feito && Date.now() - Date.parse(p.created_at) > SEM_DECISAO_MIN * 60000) {
        await marcar(db, p, 'sem_decisao');
        const at = await atendimentoDo(db, p.workspace_id, p.cliente_telefone);
        if (!comIA(at)) continue;
        await db.from('atendimentos').update({ bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, status: 'pendente', atendente: null }).eq('id', at.id);
        console.log(`[RevisionalIA eventos] ${p.numero} sem decisão há 3 h → Aguardando (${at.numero})`);
      }
    } catch (e) { console.error('[RevisionalIA eventos]', p.numero, e.message); }
  }
};
