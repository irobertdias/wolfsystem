'use strict';
// Proposta solar enviada pela Ana e o cliente não respondeu nem depois dos lembretes:
// avisa (uma vez) o WhatsApp de avisos da empresa, para o vendedor entrar em contato.
// Chamado pelo tick do push a cada ~5 min (recarregado a quente).
const ESPERA_MIN = 150; // depois do último lembrete (120 min) + folga
const INICIO = Date.parse('2026-12-01T14:45:00Z'); // só propostas enviadas depois que este aviso foi ligado (sem enxurrada das antigas)
const API = (process.env.LOJA_API_URL || 'https://app.wolfgyn.com.br').replace(/\/+$/, '');
const SEGREDO = () => String(process.env.WOLF_INTERNAL_API_SECRET || process.env.WOLF_SIGNATURE_PROXY_SECRET || '');
const fones = (t) => { const d = String(t || '').replace(/\D/g, ''); return [...new Set([d, d.startsWith('55') ? d.slice(2) : '55' + d])].filter((x) => x.length >= 10); };

module.exports = async function verificar(db) {
  // ROLETA-VENDEDORES: leads da noite às 08h e relatório das 19h (recarregado a quente).
  try { const arq = require.resolve('./roleta.cjs'); delete require.cache[arq]; await require(arq).tick(db); } catch (e) { console.error('[Roleta] tick:', e.message); }
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  if (h >= 21 || h < 8) return; // à noite espera a manhã
  const desde = new Date(Date.now() - 3 * 86400000).toISOString();
  const { data, error } = await db.from('proposta').select('id,workspace_id,telefone1,status_venda,dados_customizados').eq('status_venda', 'PROPOSTA ENVIADA').gte('updated_at', desde).limit(300);
  if (error) throw error;
  for (const p of data || []) {
    const d = p.dados_customizados?.solar;
    if (!d?.token || d.aceite || d.recusa || d.dono_avisado?.sem_resposta) continue;
    const base = Date.parse(d.enviada_em || '');
    if (!base || base < INICIO || Date.now() - base < ESPERA_MIN * 60000) continue;
    const nums = fones(p.telefone1); if (!nums.length) continue;
    const m = await db.from('mensagens').select('id').eq('workspace_id', p.workspace_id).in('numero', nums).eq('de', 'cliente').gt('created_at', new Date(base).toISOString()).limit(1);
    if (m.error || m.data?.length) continue; // respondeu depois da proposta
    try {
      const r = await fetch(API + '/api/solar/agente', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() }, body: JSON.stringify({ workspaceId: p.workspace_id, acao: 'sem_resposta', proposta_id: p.id }), signal: AbortSignal.timeout(30000) });
      const j = await r.json().catch(() => ({}));
      console.log('[SolarSemResposta]', p.workspace_id, p.id, j.ok ? 'avisado' : j.motivo || j.erro || r.status);
    } catch (e) { console.error('[SolarSemResposta]', p.id, e.message); }
  }
};
