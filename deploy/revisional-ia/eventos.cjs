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

module.exports = async function eventosRevisionalIA(ctx) {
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
      if (!comIA(at)) {
        // Aceitou mas a conversa ficou parada com o robô bloqueado e sem vendedor: roleta (ou Aguardando).
        if (evento === 'aceita' && (!at.atendente || at.atendente === 'BOT')) {
          const vendedor = await vendedorDaRoleta(ctx, p.workspace_id, at.fila);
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
};
