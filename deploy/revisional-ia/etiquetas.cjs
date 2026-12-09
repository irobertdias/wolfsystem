'use strict';
// Etiquetas que a Júlia (Vendedora IA do revisional) põe na conversa para o vendedor bater o olho.
//   Perfil (só uma):  Cliente curioso | Minha Casa Minha Vida | Não tem revisional
//   Etapa  (só uma):  Proposta aceita | Proposta recusada  — as mesmas do tick do revisional
//                     (src/services/revisional/tick.cjs), que também cuida de "Cliente parou de responder".
const ETQ = {
  curioso: { nome: 'Cliente curioso', cor: '#0EA5E9', icone: '🤔', grupo: 'perfil' },
  mcmv: { nome: 'Minha Casa Minha Vida', cor: '#9333EA', icone: '🏠', grupo: 'perfil' },
  sem_revisional: { nome: 'Não tem revisional', cor: '#475569', icone: '🚫', grupo: 'perfil' },
  aceita: { nome: 'Proposta aceita', cor: '#15803D', icone: '✅', grupo: 'etapa' },
  recusada: { nome: 'Proposta recusada', cor: '#DC2626', icone: '❌', grupo: 'etapa' },
  parou: { nome: 'Cliente parou de responder', cor: '#EA580C', icone: '🟠', grupo: 'engaj' },
  // Qualificação do lead (só uma): confirmou que tem financiamento/empréstimo × não tem o que revisar.
  semi: { nome: 'Semi-Qualificado', cor: '#F9A8D4', icone: '🌸', grupo: 'qualif' },
  qualif: { nome: 'Qualificado', cor: '#16A34A', icone: '⭐', grupo: 'qualif' },
  desq: { nome: 'DESQUALIFICADO', cor: '#E00000', icone: '⛔', grupo: 'qualif' },
};
const ETAPA_TICK = ['Proposta enviada', 'Viu a proposta', 'Proposta vencida', 'Proposta aceita', 'Contrato assinado', 'Proposta recusada'];
const ENGAJ_TICK = ['Respondendo', 'Cliente parou de responder'];
const ids = new Map();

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
  const nomesGrupo = e.grupo === 'etapa' ? ETAPA_TICK : e.grupo === 'engaj' ? ENGAJ_TICK : Object.values(ETQ).filter((o) => o.grupo === e.grupo).map((o) => o.nome);
  const { data: outras } = await db.from('etiquetas').select('id').eq('workspace_id', ws).in('nome', nomesGrupo.filter((n) => n !== e.nome));
  const tirar = (outras || []).map((o) => o.id);
  if (tirar.length) await db.from('atendimento_etiquetas').delete().eq('atendimento_id', atId).in('etiqueta_id', tirar);
  const ja = await db.from('atendimento_etiquetas').select('atendimento_id').eq('atendimento_id', atId).eq('etiqueta_id', id).limit(1);
  if (ja.data?.length) return;
  const r = await db.from('atendimento_etiquetas').insert({ atendimento_id: atId, etiqueta_id: id });
  if (r.error && r.error.code !== '23505') throw r.error;
}

/** Sem esperar: erro de etiqueta nunca atrapalha o atendimento. */
function marcarDepois(db, ws, canal, numero, chave, log) {
  marcar(db, ws, canal, numero, chave).catch((err) => log && log(numero, 'etiqueta ' + chave + ': ' + err.message));
}

/** Etiqueta de perfil pelo motivo que a IA deu ao desqualificar/encerrar. */
function perfilDoMotivo(motivo, tipo) {
  const t = String(tipo || '') + ' ' + String(motivo || '');
  if (/minha.?casa|mcmv|casa verde|subs[ií]dio|habita[cç][aã]o popular/i.test(t)) return 'mcmv';
  if (/curios/i.test(t)) return 'curioso';
  return 'sem_revisional';
}

module.exports = { ETQ, marcar, marcarDepois, perfilDoMotivo };
