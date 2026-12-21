'use strict';
// ROLETA-VENDEDORES (Prime, 18/12/2026)
// Horário comercial (20/12): seg–sex 08h–20h, sáb e dom 08h–18h. Nele a IA só qualifica
//          (Goiás + conta/consumo + nome) e passa o lead, na roleta, para um vendedor.
//          O vendedor recebe a ficha no WhatsApp dele e chama o cliente do próprio número.
// Fora dele: a IA faz o atendimento completo; os leads ficam guardados e, às 08h do dia seguinte,
//          vão na roleta para os vendedores com o relatório completo.
// No fim do expediente (20h / 18h): relatório do dia para o WhatsApp de avisos.
// Config no bloco Nicho do fluxo: nicho.roleta = { ativo, vendedores:[{nome,whatsapp,email}], inicio:8, fim:20, fim_fds:18, canal_id }
const fs = require('fs');
const path = require('path');

const SECO = process.env.SOLAR_ROLETA_SECO === '1'; // teste: não envia nada, só mostra
const ARQ = path.join(__dirname, SECO ? 'roleta-estado.teste.json' : 'roleta-estado.json');
const PORTA = process.env.PORT || 3001;
const SEGREDO = () => String(process.env.WOLF_INTERNAL_API_SECRET || process.env.WOLF_SIGNATURE_PROXY_SECRET || '');
const API = (process.env.LOJA_API_URL || 'https://app.wolfgyn.com.br').replace(/\/+$/, '');
const NOME_UF = { AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais', PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins' };

const so = (v) => String(v || '').replace(/\D/g, '');
const chave = (x) => { let d = so(x); if (d.startsWith('55') && d.length >= 12) d = d.slice(2); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : ''; };
const com55 = (x) => { const d = so(x); return d.startsWith('55') ? d : '55' + d; };
const sem55 = (x) => { const d = so(x); return d.startsWith('55') && d.length >= 12 ? d.slice(2) : d; };

function agoraSP() {
  if (process.env.SOLAR_ROLETA_HORA) { const h = Number(process.env.SOLAR_ROLETA_HORA); return { h, m: 0, dia: process.env.SOLAR_ROLETA_DIA || '2099-01-01', dow: Number(process.env.SOLAR_ROLETA_DOW ?? 1) }; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  const dow = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday] ?? 1;
  return { h: Number(p.hour), m: Number(p.minute), dia: `${p.year}-${p.month}-${p.day}`, dow };
}
/** Dias da roleta (0=dom … 6=sáb). Padrão: segunda a sexta. Sábado e domingo a IA atende tudo sozinha (19/12). */
// 20/12: roleta todos os dias — segunda a sexta 8h–20h (inicio/fim), sábado e domingo 8h–18h (inicio_fds/fim_fds).
const diasDe = (r) => (Array.isArray(r?.dias) && r.dias.length ? r.dias.map(Number) : [0, 1, 2, 3, 4, 5, 6]);
const diaUtil = (r) => diasDe(r).includes(agoraSP().dow);
const cfgOk = (r) => !!(r && r.ativo && Array.isArray(r.vendedores) && r.vendedores.filter((v) => so(v.whatsapp).length >= 10).length);
const vendedoresDe = (r) => (r.vendedores || []).filter((v) => so(v.whatsapp).length >= 10);
const fds = (dow) => dow === 0 || dow === 6;
const num = (x, pad) => (x !== undefined && x !== null && x !== '' && Number.isFinite(Number(x)) ? Number(x) : pad);
const inicio = (r, dow = agoraSP().dow) => fds(dow) ? num(r.inicio_fds, num(r.inicio, 8)) : num(r.inicio, 8);
const fim = (r, dow = agoraSP().dow) => fds(dow) ? num(r.fim_fds, 18) : num(r.fim, 20);
/** Horário comercial: a IA só qualifica e passa para o vendedor. */
function horarioComercial(r) { if (!cfgOk(r) || !diaUtil(r)) return false; const { h } = agoraSP(); return h >= inicio(r) && h < fim(r); }
/** Texto do horário humano: "de segunda a sexta, das 8h às 20h, e sábado e domingo, das 8h às 18h". */
function horarioTxt(r) {
  const d = diasDe(r).slice().sort();
  const nomes = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const uteis = d.filter((x) => !fds(x)), fim_ = d.filter(fds);
  const partes = [];
  if (uteis.length) partes.push(`${uteis.join() === '1,2,3,4,5' ? 'de segunda a sexta' : uteis.map((x) => nomes[x]).join(', ')}, das ${inicio(r, 1)}h às ${fim(r, 1)}h`);
  if (fim_.length) partes.push(`${fim_.length === 2 ? 'sábado e domingo' : nomes[fim_[0]]}, das ${inicio(r, 6)}h às ${fim(r, 6)}h`);
  return partes.join(', e ');
}
/** Números que recebem os avisos da empresa (fin_config.config.solar.dono_whatsapp). */
async function donos(db, ws) {
  let solar = {}; try { const c = await db.from('fin_config').select('config').eq('workspace_id', ws).maybeSingle(); solar = c.data?.config?.solar || {}; } catch {}
  return [...new Set(String(solar.dono_whatsapp || '').split(/[,;/\n]+/).map(so).filter((x) => x.length >= 10))];
}
/** Espelho da ficha para o número principal (19/12): "Keila recebeu o lead X". */
async function espelho(db, ws, canalId, v, ficha) {
  const texto = `📋 *Espelho*: lead enviado para ${v.fem ? 'a vendedora' : 'o vendedor'} *${v.nome}*\n\n${ficha}`;
  for (const n of await donos(db, ws)) {
    if (chave(n) === chave(v.whatsapp)) continue;
    const env = await enviarTexto(ws, canalId, n, texto);
    console.log('[Roleta] espelho', ws, n, '→', v.nome, env.ok ? 'enviado' : 'FALHOU ' + env.erro);
  }
}

function lerEstado() { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')); } catch { return {}; } }
function gravarEstado(e) { const tmp = ARQ + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(e, null, 1)); fs.renameSync(tmp, ARQ); }
function doWs(e, ws) { e[ws] ||= {}; const w = e[ws]; w.proximo ||= 0; w.transferidos ||= []; w.noite ||= {}; return w; }

/** Escolhe o próximo vendedor da roleta e já registra a transferência (sem await no meio: não sorteia dois iguais). */
function sortearERegistrar(ws, r, item) {
  const lista = vendedoresDe(r); const e = lerEstado(); const w = doWs(e, ws);
  const v = lista[w.proximo % lista.length]; w.proximo = (w.proximo + 1) % lista.length;
  const { dia } = agoraSP();
  w.transferidos.push({ dia, em: new Date().toISOString(), vendedor: v.nome, numero: so(item.numero), nome: item.nome || '', origem: item.origem || 'dia' });
  const corte = new Date(Date.now() - 45 * 864e5).toISOString();
  w.transferidos = w.transferidos.filter((x) => x.em >= corte);
  delete w.noite[chave(item.numero)];
  gravarEstado(e);
  return v;
}
function jaTransferido(ws, numero) { const w = lerEstado()[ws]; const k = chave(numero); return !!(w && k && (w.transferidos || []).some((x) => chave(x.numero) === k)); }
function ehVendedor(r, numero) { const k = chave(numero); return !!k && (r?.vendedores || []).some((v) => chave(v.whatsapp) === k); }
/** Lead atendido à noite: guarda o retrato da conversa para a roleta das 08h. */
function guardarNoite(ws, numero, canalId, snap) {
  const e = lerEstado(); const w = doWs(e, ws); const k = chave(numero); if (!k) return;
  w.noite[k] = { ...(w.noite[k] || {}), ...snap, numero: so(numero), canal_id: canalId, atualizado: new Date().toISOString() };
  gravarEstado(e);
}

async function enviarTexto(ws, canalId, numero, texto) {
  if (SECO) { console.log(`\n[ROLETA-SECO] → ${numero} (canal ${canalId}):\n${texto}\n`); return { ok: true }; }
  try {
    const r = await fetch(`http://127.0.0.1:${PORTA}/enviar`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() }, body: JSON.stringify({ numero: com55(numero), mensagem: texto, canalId, workspaceId: ws }), signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    return r.ok && j.success !== false ? { ok: true } : { ok: false, erro: j.error || 'HTTP ' + r.status };
  } catch (e) { return { ok: false, erro: e.message }; }
}

const brl = (n) => 'R$ ' + Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const foneTxt = (x) => { let d = sem55(x); /* celular salvo sem o nono dígito */ if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2); return d.length === 11 ? `${d.slice(0, 2)} ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `${d.slice(0, 2)} ${d.slice(2, 6)}-${d.slice(6)}` : d; };
function faturaTxt(conta = {}, fatura, sim) {
  const valor = Number(fatura?.valor_total) || Number(conta.conta_valor) || 0;
  const kwh = Number(fatura?.media_kwh) || Number(conta.consumo_kwh) || 0;
  if (valor && kwh) return `${brl(valor)} (${kwh} kWh/mês)`;
  if (valor) return brl(valor);
  if (kwh) return `${kwh} kWh/mês${sim?.conta_hoje ? ' (≈ ' + sim.conta_hoje + ')' : ''}`;
  return 'não informada';
}
function localTxt(conta = {}) { const uf = String(conta.uf || '').toUpperCase(); return [conta.cidade, uf ? (conta.cidade ? uf : NOME_UF[uf] || uf) : ''].filter(Boolean).join('/') || 'não informado'; }
function kitTxt(sim) {
  if (!sim || !sim.ok) return 'calcular com o cliente';
  const base = `${sim.paineis} placas de ${sim.painel_w} W (${sim.potencia}), gera ~${Math.round(sim.geracao_kwh_mes)} kWh/mês`;
  if (sim.promocao) { const pn = String(sim.promocao.nome || '').trim(); return `${sim.promocao.kit}, ${sim.promocao.investimento} (${/^promo/i.test(pn) ? pn : 'promoção ' + pn})`.replace(/ \(promoção \)$/, ' (promoção)') + `\nKit da tabela: ${base}, ${sim.investimento}`; }
  return `${base}, ${sim.investimento}`;
}

async function simular(ws, conta) {
  try {
    const r = await fetch(API + '/api/solar/agente', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() }, body: JSON.stringify({ workspaceId: ws, acao: 'simular', ...conta }), signal: AbortSignal.timeout(45000) });
    return await r.json().catch(() => ({ ok: false }));
  } catch { return { ok: false }; }
}
async function statusPropostas(ws, numero) {
  try {
    const r = await fetch(API + '/api/solar/agente', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() }, body: JSON.stringify({ workspaceId: ws, acao: 'status', telefone: so(numero) }), signal: AbortSignal.timeout(45000) });
    return await r.json().catch(() => ({ ok: false }));
  } catch { return { ok: false }; }
}

function fichaDia({ nome, conta, fatura, sim, numero }) {
  return [`Lead: ${nome || 'não informado'}`, `Fatura: ${faturaTxt(conta, fatura, sim)}`, `Cidade e Estado: ${localTxt(conta)}`, `Qual KIT oferecer: ${kitTxt(sim)}`, `WhatsApp: ${foneTxt(numero)}`].join('\n');
}
function fichaNoite(snap, st) {
  const p = (st?.propostas || [])[0];
  const linhas = ['🌙 Lead atendido pela IA fora do horário comercial', '', fichaDia({ nome: snap.nome, conta: snap.conta, fatura: snap.fatura, sim: snap.sim, numero: snap.numero })];
  if (snap.conta?.inversor_tipo === 'micro') linhas.push('Inversor: *MICROINVERSOR* (pedido do cliente)');
  linhas.push('');
  if (p) {
    linhas.push(`Proposta: nº ${p.numero || p.proposta_id} · ${p.potencia || ''} · ${p.valor}`.replace(/ · {2}·/, ' ·'));
    linhas.push(`Situação: ${p.aceita ? 'ACEITA pelo cliente ✅' : p.etapa}${!p.aceita && p.link_valido === false ? ' (link vencido)' : ''}`);
    if (p.link) linhas.push(`Link: ${p.link}`);
  } else linhas.push(`Proposta: não enviada${snap.ultima_simulacao ? ' (simulou: ' + snap.ultima_simulacao + ')' : ''}`);
  if (snap.pagamento) linhas.push(`Pagamento escolhido: ${snap.pagamento}${snap.prazo ? ' em ' + snap.prazo + 'x' : ''}${snap.financiamento ? ' (em análise de crédito)' : ''}`);
  if (p?.visita || snap.visita) linhas.push(`Visita: ${p?.visita || snap.visita}`);
  if (snap.docs) linhas.push(`Documentos: ${snap.docs}`);
  if (snap.desistencia) linhas.push(`Objeção/desistência: ${snap.desistencia}`);
  if (snap.interesse) linhas.push(`Interesse: ${snap.interesse}`);
  return linhas.join('\n');
}

/** Trava a IA e deixa a conversa aberta no Wolf com o vendedor. */
async function passarConversa(db, ws, canalId, numero, v, extra = {}) {
  if (SECO) return;
  const upd = { bloqueado_ia: true, bloqueado_fluxo: true, bloqueado_typebot: true, updated_at: new Date().toISOString(), ...(v.email ? { atendente: v.email, status: 'aberto' } : {}) };
  try { if (extra.atendimento_id) await db.from('atendimentos').update(upd).eq('id', extra.atendimento_id); else await db.from('atendimentos').update(upd).eq('workspace_id', ws).eq('canal_id', canalId).eq('numero', numero).neq('status', 'resolvido'); } catch (e) { console.error('[Roleta] passar conversa:', e.message); }
  // Etiquetas "LEAD TRANSFERIDO" + nome do vendedor na conversa.
  try { const arqE = require.resolve('./etiquetas.cjs'); if (!require(arqE).marcarVendedor) delete require.cache[arqE]; await require(arqE).marcarVendedor(db, ws, canalId, numero, v, vendedoresDe(extra.r || {})); } catch (e) { console.error('[Roleta] etiquetas:', e.message); }
  // Lead no CRM Solar no nome do vendedor (cria como LEAD ou passa a proposta da IA para ele).
  try {
    const conta = extra.conta || {};
    const consumo = Number(conta.consumo_kwh) || Number(extra.fatura?.media_kwh) || undefined;
    const r = await fetch(API + '/api/solar/agente', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-wolf-internal-secret': SEGREDO() }, body: JSON.stringify({ workspaceId: ws, acao: 'lead_vendedor', ...conta, ...(consumo ? { consumo_kwh: consumo } : {}), cliente: { nome: extra.nome, telefone: so(numero), cidade: conta.cidade, uf: conta.uf }, vendedor_email: v.email, vendedor_nome: v.nome }), signal: AbortSignal.timeout(45000) });
    const j = await r.json().catch(() => ({}));
    console.log('[Roleta] CRM', numero, '→', v.nome, j.ok ? (j.criada ? 'lead criado #' + j.proposta_id : 'proposta #' + j.proposta_id + ' passada') : 'FALHOU ' + (j.erro || r.status));
  } catch (e) { console.error('[Roleta] CRM:', e.message); }
}

/** Chamado pelo tick (~5 min): roleta das 08h e relatório das 19h. */
async function tick(db) {
  const { data: fl, error } = await db.from('fluxos').select('id,workspace_id,ativo,nos').eq('ativo', true);
  if (error) throw error;
  const { h, dia } = agoraSP();
  for (const f of fl || []) {
    const no = (f.nos || []).find((n) => n.tipo === 'nicho_atendimento' && n.dados?.integracao === 'solar_sistema');
    const r = no?.dados?.roleta; if (!cfgOk(r)) continue;
    const ws = f.workspace_id;
    let solar = {}; try { const c = await db.from('fin_config').select('config').eq('workspace_id', ws).maybeSingle(); solar = c.data?.config?.solar || {}; } catch {}
    const canal = Number(r.canal_id || solar.canal_id) || null;
    // 08h: leads da noite → roleta + relatório completo
    let e = lerEstado(); let w = doWs(e, ws);
    // Sábado e domingo: sem roleta nem relatório; os leads do fim de semana vão na segunda às 08h.
    if (!diaUtil(r)) continue;
    if (h >= inicio(r) && h < fim(r) && w.manha !== dia) {
      w.manha = dia; gravarEstado(e);
      const pend = Object.values(w.noite || {});
      for (const snap of pend) {
        const cid = snap.canal_id || canal;
        // Só leads do estado da empresa (nicho.so_uf, ex.: GO). 19/12: lead de TO chegou a vendedor.
        const soUF = String(no.dados.so_uf || '').trim().toUpperCase(), ufL = String(snap.conta?.uf || '').trim().toUpperCase();
        if (soUF && ufL && ufL !== soUF) { const e3 = lerEstado(); delete doWs(e3, ws).noite[chave(snap.numero)]; gravarEstado(e3); console.log('[Roleta] noite: fora de ' + soUF, snap.numero, ufL); continue; }
        try {
          const at = await db.from('atendimentos').select('id,status,atendente,nome').eq('workspace_id', ws).eq('canal_id', cid).eq('numero', snap.numero).order('created_at', { ascending: false }).limit(1).maybeSingle();
          // encerrado pelo robô ainda vai para o vendedor (reabre a conversa); só pula se um humano já pegou
          if (at.data && at.data.atendente && at.data.atendente !== 'BOT') { const e2 = lerEstado(); delete doWs(e2, ws).noite[chave(snap.numero)]; gravarEstado(e2); console.log('[Roleta] noite: já com humano', snap.numero); continue; }
          // sem nome guardado: usa o nome do contato no WhatsApp (se não for só número)
          if (!snap.nome && at.data?.nome && !/^\+?\d[\d\s()-]*$/.test(at.data.nome)) snap.nome = String(at.data.nome).trim().slice(0, 80);
          const st = await statusPropostas(ws, snap.numero);
          const v = sortearERegistrar(ws, r, { numero: snap.numero, nome: snap.nome, origem: 'noite' });
          const fn = fichaNoite(snap, st);
          const env = await enviarTexto(ws, cid, v.whatsapp, fn);
          await espelho(db, ws, cid, v, fn);
          await passarConversa(db, ws, cid, snap.numero, v, { r, nome: snap.nome, conta: snap.conta, fatura: snap.fatura, atendimento_id: at.data?.id });
          console.log('[Roleta] noite →', v.nome, snap.numero, env.ok ? 'enviado' : 'FALHOU ' + env.erro);
        } catch (er) { console.error('[Roleta] noite', snap.numero, er.message); }
      }
    }
    // 19h: relatório do dia
    e = lerEstado(); w = doWs(e, ws);
    const horaRel = fim(r); // fim do expediente do dia: 20h nos dias úteis, 18h no sábado e domingo
    if (h >= horaRel && w.relatorio !== dia) {
      w.relatorio = dia; gravarEstado(e);
      const hoje = (w.transferidos || []).filter((x) => x.dia === dia);
      const linhas = vendedoresDe(r).map((v) => `${v.nome}: ${hoje.filter((x) => x.vendedor === v.nome).length}`);
      const [a, m, d] = dia.split('-');
      const texto = [`Leads qualificados transferidos para os vendedores (${d}/${m})`, ...linhas, '', `Total: ${hoje.length}`].join('\n');
      const donos = [...new Set(String(solar.dono_whatsapp || '').split(/[,;/\n]+/).map(so).filter((x) => x.length >= 10))];
      for (const n of donos) { const env = await enviarTexto(ws, canal, n, texto); console.log('[Roleta] relatório', ws, n, env.ok ? 'enviado' : 'FALHOU ' + env.erro); }
    }
  }
}

module.exports = { horarioTxt, espelho, diaUtil, horarioComercial, jaTransferido, ehVendedor, guardarNoite, sortearERegistrar, enviarTexto, simular, fichaDia, fichaNoite, passarConversa, tick, agoraSP, cfgOk, _arquivo: ARQ };
