'use strict';
// Chamado por src/services/mensagens.js quando nasce um atendimento (patch ROLETA-ENTRADA-REVISIONAL).
// Canal cujo fluxo é a Vendedora IA do revisional: a roleta NÃO sorteia na 1ª mensagem —
// o lead fica no Automático com a Júlia e só vai ao vendedor quando aceita a proposta
// (atendimento.cjs → paraAguardando / eventos.cjs). Recarregado a quente.
const cache = new Map(); // canal → { em, pular }

async function pular(db, ws, canalId) {
  const k = String(canalId);
  const c = cache.get(k);
  if (c && Date.now() - c.em < 300000) return c.pular;
  let resultado = false;
  const { data: canal } = await db.from('conexoes').select('*').eq('id', canalId).eq('workspace_id', ws).maybeSingle();
  const fluxoId = canal && (canal.fluxo_id || canal.fluxoId);
  if (canal && canal.modo === 'fluxo' && fluxoId) {
    const { data: f } = await db.from('fluxos').select('nos').eq('id', fluxoId).maybeSingle();
    // Modo "só triagem" (so_triagem): o lead vai à roleta já na chegada; a Júlia só faz a pergunta.
    resultado = (f?.nos || []).some((n) => n.tipo === 'nicho_atendimento' && n.dados?.nicho === 'revisional' && !n.dados?.so_triagem);
  }
  cache.set(k, { em: Date.now(), pular: resultado });
  return resultado;
}

module.exports = { pular };
