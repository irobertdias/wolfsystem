'use strict';
// Chamado por src/services/mensagens.js quando nasce um atendimento (patch ROLETA-ENTRADA-REVISIONAL).
// Canal cujo fluxo é a Vendedora IA do revisional: a roleta NÃO sorteia na 1ª mensagem —
// o lead fica no Automático com a Júlia e só vai ao vendedor quando aceita a proposta
// (atendimento.cjs → paraAguardando / eventos.cjs). Recarregado a quente.
const cache = new Map(); // canal → { em, pular }

async function pular(db, ws, canalId) {
  const k = String(canalId);
  const c = cache.get(k);
  if (c && Date.now() - c.em < 300000) return c.pular === 'triagem' ? !expediente() : c.pular;
  let resultado = false;
  const { data: canal } = await db.from('conexoes').select('*').eq('id', canalId).eq('workspace_id', ws).maybeSingle();
  const fluxoId = canal && (canal.fluxo_id || canal.fluxoId);
  if (canal && canal.modo === 'fluxo' && fluxoId) {
    const { data: f } = await db.from('fluxos').select('nos').eq('id', fluxoId).maybeSingle();
    // Revisional (inclusive Click/Aprove com o funil rápido): a roleta não sorteia na chegada.
    // O lead vai ao vendedor quando a Júlia qualifica (funil) ou às 08h (roleta da manhã);
    // desqualificado é encerrado sem passar por vendedor.
    const nicho = (f?.nos || []).find((n) => n.tipo === 'nicho_atendimento' && n.dados?.nicho === 'revisional');
    resultado = !!nicho;
  }
  cache.set(k, { em: Date.now(), pular: resultado });
  return resultado === 'triagem' ? !expediente() : resultado;
}
function expediente() { const p = require.resolve('./horario.cjs'); delete require.cache[p]; return require(p).expediente(); }

module.exports = { pular };
