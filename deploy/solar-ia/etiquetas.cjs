'use strict';
// Etiquetas automáticas dos leads da Vendedora IA solar (aparecem na lista de conversas).
//   Engajamento (só uma): Respondendo | Parou de responder
//   Etapa (só uma):       Proposta enviada | Proposta aceita | Documentos recebidos | Desistiu
const ETQ = {
  respondendo: { nome: 'Respondendo', cor: '#16A34A', icone: '🟢', grupo: 'engaj' },
  parou: { nome: 'Parou de responder', cor: '#EA580C', icone: '🟠', grupo: 'engaj' },
  enviada: { nome: 'Proposta enviada', cor: '#2563EB', icone: '📨', grupo: 'etapa' },
  aceita: { nome: 'Proposta aceita', cor: '#15803D', icone: '✅', grupo: 'etapa' },
  docs: { nome: 'Documentos recebidos', cor: '#7C3AED', icone: '📎', grupo: 'etapa' },
  desistiu: { nome: 'Desistiu', cor: '#DC2626', icone: '❌', grupo: 'etapa' },
  // Qualificação: passou consumo + cidade e a simulação saiu.
  qualificado: { nome: 'Lead qualificado', cor: '#CA8A04', icone: '⭐', grupo: 'qualif' },
};
const ids = new Map(); // ws|nome → id

async function idEtiqueta(db, ws, e) {
  const k = ws + '|' + e.nome;
  if (ids.has(k)) return ids.get(k);
  let r = await db.from('etiquetas').select('id').eq('workspace_id', ws).eq('nome', e.nome).limit(1);
  if (r.error) throw r.error;
  if (!r.data?.length) { r = await db.from('etiquetas').insert({ workspace_id: ws, nome: e.nome, cor: e.cor, icone: e.icone }).select('id'); if (r.error) throw r.error; }
  ids.set(k, r.data[0].id);
  return r.data[0].id;
}

/** Põe a etiqueta na conversa mais recente do número e tira as outras do mesmo grupo. */
async function marcar(db, ws, canal, numero, chave) {
  const e = ETQ[chave]; if (!e || !db || !ws || !numero) return;
  let q = db.from('atendimentos').select('id').eq('workspace_id', ws).eq('numero', numero).order('created_at', { ascending: false }).limit(1);
  if (canal) q = q.eq('canal_id', canal);
  const at = await q; if (at.error) throw at.error; if (!at.data?.length) return;
  const atId = at.data[0].id;
  const id = await idEtiqueta(db, ws, e);
  const outras = [];
  for (const o of Object.values(ETQ)) if (o.grupo === e.grupo && o.nome !== e.nome) { const k = ws + '|' + o.nome; if (ids.has(k)) outras.push(ids.get(k)); else { const r = await db.from('etiquetas').select('id').eq('workspace_id', ws).eq('nome', o.nome).limit(1); if (r.data?.length) { ids.set(k, r.data[0].id); outras.push(r.data[0].id); } } }
  if (outras.length) await db.from('atendimento_etiquetas').delete().eq('atendimento_id', atId).in('etiqueta_id', outras);
  const ja = await db.from('atendimento_etiquetas').select('atendimento_id').eq('atendimento_id', atId).eq('etiqueta_id', id).limit(1);
  if (ja.data?.length) return;
  const r = await db.from('atendimento_etiquetas').insert({ atendimento_id: atId, etiqueta_id: id });
  if (r.error && r.error.code !== '23505') throw r.error;
}

/** Sem esperar: erro de etiqueta nunca atrapalha o atendimento. */
function marcarDepois(db, ws, canal, numero, chave, log) {
  marcar(db, ws, canal, numero, chave).catch((err) => log && log(numero, 'etiqueta ' + chave + ': ' + err.message));
}

module.exports = { ETQ, marcar, marcarDepois };
