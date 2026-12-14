// ============================================
// handlers/leadgen.js
// Leads de Formulário Instantâneo (Lead Ads) da Meta → Wolf
// ============================================
//
// Chega pelo webhook da Página (object='page', change.field='leadgen').
// Só recebe quem conectou a Página pelo Wolf DEPOIS desta versão
// (a inscrição 'leadgen' é feita em routes/auth.js). Canais antigos não mudam.
//
// O que faz com cada lead:
//   1. Busca os dados do lead na Graph API (nome, telefone, e-mail, respostas).
//   2. Se já existe conversa aberta com esse telefone no workspace → anexa ali.
//      Senão → cria um atendimento novo (status pendente, origem 'formulario').
//   3. Grava uma mensagem de sistema com todas as respostas do formulário.
//   4. Coloca a etiqueta "Formulário Facebook" (cria a etiqueta se não existir).
//   Duplicado (Meta reenvia) é ignorado pelo provider_message_id = 'lead_<id>'.

const axios = require('axios');
const supabase = require('../services/supabase');
const workspace = require('../services/workspace');

const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;
const ETIQUETA_NOME = 'Formulário Facebook';
const ETIQUETA_COR = '#1877F2';

const ROTULOS = {
  full_name: 'Nome', first_name: 'Nome', last_name: 'Sobrenome', email: 'E-mail', phone_number: 'Telefone',
  city: 'Cidade', state: 'Estado', zip: 'CEP', street_address: 'Endereço', date_of_birth: 'Nascimento',
  cpf: 'CPF', company_name: 'Empresa', job_title: 'Cargo', whatsapp_number: 'WhatsApp',
};

async function processarMudanca(pageId, change) {
  const v = change?.value || {};
  const leadId = v.leadgen_id;
  if (!leadId) { console.warn('[LEADGEN] Evento sem leadgen_id'); return; }

  const ctx = await workspace.buscarWorkspacePorPageId(pageId || v.page_id);
  if (!ctx) { console.warn(`[LEADGEN] ⚠️ Sem workspace pra page_id=${pageId} — lead ${leadId} descartado`); return; }

  const marca = `lead_${leadId}`;
  const { data: ja } = await supabase.from('mensagens').select('id').eq('workspace_id', ctx.workspace_id).eq('provider_message_id', marca).limit(1).maybeSingle();
  if (ja) { console.log(`[LEADGEN] Lead duplicado ignorado: ${leadId}`); return; }

  const lead = await buscarLead(leadId, ctx.page_access_token);
  if (!lead) return;
  const formNome = lead.form_id ? await buscarNomeForm(lead.form_id, ctx.page_access_token) : null;

  const campos = lerCampos(lead.field_data);
  const telefone = normalizarTelefone(campos.phone_number || campos.whatsapp_number || '');
  const nome = (campos.full_name || [campos.first_name, campos.last_name].filter(Boolean).join(' ') || '').trim() || `Lead ${String(leadId).slice(-6)}`;
  const numero = telefone || marca;

  const atendimento = await garantirAtendimento({ ctx, numero, nome });
  if (!atendimento) return;

  const linhas = [`📋 *Lead do formulário${formNome ? ` "${formNome}"` : ''}*`];
  for (const [chave, valor] of Object.entries(campos)) {
    if (!valor) continue;
    linhas.push(`${ROTULOS[chave] || rotuloPergunta(chave)}: ${valor}`);
  }
  if (lead.campaign_name || lead.ad_name) linhas.push(`Anúncio: ${[lead.campaign_name, lead.adset_name, lead.ad_name].filter(Boolean).join(' › ')}`);
  if (lead.platform) linhas.push(`Plataforma: ${lead.platform === 'ig' ? 'Instagram' : lead.platform === 'fb' ? 'Facebook' : lead.platform}`);
  if (lead.is_organic) linhas.push('Origem: orgânico (sem anúncio)');

  const { error } = await supabase.from('mensagens').insert({
    workspace_id: ctx.workspace_id,
    canal_id: atendimento.canal_id || ctx.canal_id,
    atendimento_id: atendimento.id,
    numero: atendimento.numero || numero,
    mensagem: linhas.join('\n'),
    tipo: 'texto',
    de: 'sistema',
    origem: 'formulario',
    provider_message_id: marca,
    created_at: lead.created_time ? new Date(lead.created_time).toISOString() : new Date().toISOString(),
  });
  if (error) { console.error('[LEADGEN] Erro ao salvar mensagem do lead:', error.message); return; }

  await supabase.from('atendimentos').update({ updated_at: new Date().toISOString() }).eq('id', atendimento.id).eq('workspace_id', ctx.workspace_id);
  await etiquetar(ctx.workspace_id, atendimento.id);

  console.log(`[LEADGEN] ✅ Lead ${leadId} salvo | ws=${ctx.workspace_id} | atend=${atendimento.id} | ${atendimento.novo ? 'novo' : 'conversa existente'}`);
}

async function buscarLead(leadId, token) {
  // Campos básicos primeiro (só precisam de leads_retrieval). Os de anúncio vêm à parte:
  // se a permissão de anúncios faltar, o lead não se perde por isso.
  let lead;
  try {
    const r = await axios.get(`${GRAPH_BASE}/${leadId}`, { params: { fields: 'created_time,field_data,form_id,ad_id,platform,is_organic', access_token: token }, timeout: 15000 });
    lead = r.data;
  } catch (err) {
    console.error(`[LEADGEN] Erro ao ler lead ${leadId}:`, err.response?.data?.error?.message || err.message);
    return null;
  }
  try {
    const r = await axios.get(`${GRAPH_BASE}/${leadId}`, { params: { fields: 'ad_name,adset_name,campaign_name', access_token: token }, timeout: 10000 });
    Object.assign(lead, r.data);
  } catch (_) { /* sem permissão de anúncios: segue sem os nomes */ }
  return lead;
}

async function buscarNomeForm(formId, token) {
  try {
    const r = await axios.get(`${GRAPH_BASE}/${formId}`, { params: { fields: 'name', access_token: token }, timeout: 10000 });
    return r.data?.name || null;
  } catch (_) { return null; }
}

function lerCampos(fieldData) {
  const out = {};
  for (const f of Array.isArray(fieldData) ? fieldData : []) {
    if (!f?.name) continue;
    out[f.name] = (Array.isArray(f.values) ? f.values : []).join(', ');
  }
  return out;
}

// Perguntas personalizadas chegam com o nome "qual_contrato_você_tem_hoje?" → "Qual contrato você tem hoje?"
function rotuloPergunta(chave) {
  const t = String(chave).replace(/_/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function normalizarTelefone(tel) {
  let d = String(tel).replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 || d.length === 11) d = '55' + d; // número brasileiro sem DDI
  return d.length >= 10 ? d : '';
}

async function garantirAtendimento({ ctx, numero, nome }) {
  // Conversa aberta com esse telefone em qualquer canal do workspace (ex.: a pessoa já chamou no WhatsApp)
  const { data: aberto } = await supabase.from('atendimentos').select('id, canal_id, numero')
    .eq('workspace_id', ctx.workspace_id).eq('numero', numero).in('status', ['pendente', 'aberto', 'em_atendimento'])
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (aberto) return { ...aberto, novo: false };

  const agora = new Date().toISOString();
  const { data: novo, error } = await supabase.from('atendimentos').insert({
    workspace_id: ctx.workspace_id,
    canal_id: ctx.canal_id,
    numero,
    nome,
    status: 'pendente',
    atendente: null,
    origem: 'formulario',
    created_at: agora,
    updated_at: agora,
  }).select('id, canal_id, numero').limit(1).maybeSingle();
  if (error) { console.error('[LEADGEN] Erro ao criar atendimento:', error.message); return null; }
  return { ...novo, novo: true };
}

async function etiquetar(workspaceId, atendimentoId) {
  try {
    let { data: etq } = await supabase.from('etiquetas').select('id').eq('workspace_id', workspaceId).eq('nome', ETIQUETA_NOME).limit(1).maybeSingle();
    if (!etq) {
      const r = await supabase.from('etiquetas').insert({ workspace_id: workspaceId, nome: ETIQUETA_NOME, cor: ETIQUETA_COR, icone: '📋' }).select('id').maybeSingle();
      etq = r.data;
    }
    if (!etq) return;
    const { data: tem } = await supabase.from('atendimento_etiquetas').select('atendimento_id').eq('atendimento_id', atendimentoId).eq('etiqueta_id', etq.id).limit(1).maybeSingle();
    if (!tem) await supabase.from('atendimento_etiquetas').insert({ atendimento_id: atendimentoId, etiqueta_id: etq.id });
  } catch (e) {
    console.warn('[LEADGEN] Não deu pra etiquetar:', e.message);
  }
}

module.exports = { processarMudanca, _interno: { lerCampos, normalizarTelefone, rotuloPergunta } };
