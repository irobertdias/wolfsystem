// ============================================
// routes/auth.js
// Embedded Signup - 2 endpoints:
//   POST /auth/listar-pages      -> lista pages do usuario (sem salvar)
//   POST /auth/conectar-pages    -> cria 1 canal UNICO por page selecionada
//                                   (tipo='meta', flags instagram_ativo + messenger_ativo)
// ============================================

const express = require('express');
const router = express.Router();
const axios = require('axios');

const supabase = require('../services/supabase');
const workspace = require('../services/workspace');

const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || 'v21.0';
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

const APP_ID = process.env.META_APP_ID;
const APP_SECRET = process.env.META_APP_SECRET;

router.post('/listar-pages', async (req, res) => {
  const { accessToken } = req.body;

  if (!accessToken) {
    return res.status(400).json({ erro: 'accessToken obrigatorio' });
  }

  if (!APP_ID || !APP_SECRET) {
    console.error('[AUTH] META_APP_ID ou META_APP_SECRET nao configurados');
    return res.status(500).json({ erro: 'Backend mal configurado' });
  }

  try {
    console.log('[AUTH/LISTAR] Trocando token short-lived por long-lived...');
    const llResp = await axios.get(`${GRAPH_BASE}/oauth/access_token`, {
      params: {
        grant_type: 'fb_exchange_token',
        client_id: APP_ID,
        client_secret: APP_SECRET,
        fb_exchange_token: accessToken
      },
      timeout: 15000
    });

    const longLivedUserToken = llResp.data.access_token;
    if (!longLivedUserToken) {
      return res.status(400).json({ erro: 'Falha ao gerar long-lived token' });
    }

    console.log('[AUTH/LISTAR] Buscando pages do usuario...');
    const pagesResp = await axios.get(`${GRAPH_BASE}/me/accounts`, {
      params: {
        fields: 'id,name,access_token,instagram_business_account{id,username,profile_picture_url}',
        access_token: longLivedUserToken
      },
      timeout: 15000
    });

    const pages = pagesResp.data.data || [];
    console.log(`[AUTH/LISTAR] ${pages.length} page(s) encontrada(s)`);

    return res.json({
      sucesso: true,
      pages: pages.map(p => ({
        id: p.id,
        name: p.name,
        access_token: p.access_token,
        instagram_id: p.instagram_business_account?.id || null,
        instagram_username: p.instagram_business_account?.username || null,
        instagram_avatar: p.instagram_business_account?.profile_picture_url || null
      }))
    });
  } catch (err) {
    const erroMeta = err.response?.data?.error;
    console.error('[AUTH/LISTAR] Erro:', erroMeta || err.message);
    return res.status(500).json({
      erro: erroMeta?.message || err.message
    });
  }
});

/**
 * POST /auth/conectar-pages
 * Body: { workspaceId, pages: [{ id, name, access_token, instagram_id, instagram_username }, ...] }
 *
 * Pra cada page selecionada cria 1 CANAL UNICO (tipo='meta'):
 *   - page_id = page_id Facebook (usado pra envio em /{page-id}/messages)
 *   - numero = page_id Facebook (default; webhook Messenger usa esse)
 *   - instagram_business_id = IGSID (webhook Instagram usa esse)
 *   - instagram_ativo = true SE tem Instagram vinculado
 *   - messenger_ativo = true (sempre, toda page tem Messenger)
 */
router.post('/conectar-pages', async (req, res) => {
  const { workspaceId, pages } = req.body;

  if (!workspaceId || !Array.isArray(pages) || pages.length === 0) {
    return res.status(400).json({
      erro: 'workspaceId e pages (array nao-vazio) obrigatorios'
    });
  }

  const resultados = [];

  for (const page of pages) {
    const pageId = page.id;
    const pageName = page.name;
    const pageToken = page.access_token;
    const igId = page.instagram_id || null;
    const igUsername = page.instagram_username || null;

    if (!pageId || !pageToken) {
      resultados.push({ page_id: pageId, erro: 'Dados incompletos' });
      continue;
    }

    console.log(`[AUTH/CONECTAR] Processando: ${pageName} (${pageId})`);

    try {
      // 1) Inscreve fan page nos webhooks do app.
      //    Tenta incluir 'leadgen' (leads de Formulário Instantâneo). Se a Meta recusar
      //    (app ainda sem leads_retrieval, ou quem conectou não deu essa permissão),
      //    inscreve só as mensagens, como antes — a conexão da página não falha por isso.
      const CAMPOS_MSG = 'messages,messaging_postbacks,message_reactions';
      let leadsAtivo = false;
      try {
        await axios.post(`${GRAPH_BASE}/${pageId}/subscribed_apps`, null, {
          params: { subscribed_fields: `${CAMPOS_MSG},leadgen`, access_token: pageToken },
          timeout: 10000
        });
        leadsAtivo = true;
      } catch (errLead) {
        console.warn(`[AUTH/CONECTAR] Page ${pageId}: leadgen recusado (${errLead.response?.data?.error?.message || errLead.message}) — seguindo só com mensagens`);
        await axios.post(`${GRAPH_BASE}/${pageId}/subscribed_apps`, null, {
          params: { subscribed_fields: CAMPOS_MSG, access_token: pageToken },
          timeout: 10000
        });
      }
      console.log(`[AUTH/CONECTAR] Page ${pageId} inscrita no webhook${leadsAtivo ? ' (com leads de formulário)' : ''}`);

      // 2) Cria/atualiza UM canal unico (tipo 'meta')
      const canal = await upsertCanalMeta({
        workspaceId,
        pageId,
        pageName,
        pageToken,
        igId,
        igUsername
      });

      // 3) Limpa cache de roteamento pros 2 IDs possíveis
      workspace.limparCache(pageId);
      if (igId) workspace.limparCache(igId);

      resultados.push({
        page_id: pageId,
        page_name: pageName,
        instagram_id: igId,
        instagram_username: igUsername,
        canal_id: canal?.id,
        instagram_ativo: !!igId,
        messenger_ativo: true,
        leads_formulario: leadsAtivo
      });
    } catch (errPage) {
      const erroMeta = errPage.response?.data?.error?.message || errPage.message;
      console.error(`[AUTH/CONECTAR] Erro na page ${pageId}:`, erroMeta);
      resultados.push({
        page_id: pageId,
        page_name: pageName,
        erro: erroMeta
      });
    }
  }

  return res.json({
    sucesso: true,
    pages_processadas: resultados.length,
    resultados
  });
});

/**
 * Cria canal Meta unico OU atualiza existente.
 *   - tipo: 'meta'
 *   - page_id: page_id Facebook
 *   - numero: page_id Facebook (default)
 *   - instagram_business_id: IGSID (se houver)
 *   - instagram_ativo: true se IG vinculado
 *   - messenger_ativo: true sempre
 */
async function upsertCanalMeta({ workspaceId, pageId, pageName, pageToken, igId, igUsername }) {
  // Procura canal existente pra esse workspace + page
  const { data: existente } = await supabase
    .from('conexoes')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('tipo', 'meta')
    .eq('page_id', pageId)
    .limit(1)
    .maybeSingle();

  const dados = {
    nome: pageName,
    page_access_token: pageToken,
    instagram_business_id: igId,
    instagram_username: igUsername,
    instagram_ativo: !!igId,
    messenger_ativo: true,
    status: 'conectado'
  };

  if (existente) {
    const { data: atualizado } = await supabase
      .from('conexoes')
      .update(dados)
      .eq('id', existente.id)
      .select('id')
      .maybeSingle();

    console.log(`[AUTH] Canal meta atualizado: id=${existente.id}`);
    return atualizado;
  }

  const { data: novo, error } = await supabase
    .from('conexoes')
    .insert({
      workspace_id: workspaceId,
      tipo: 'meta',
      page_id: pageId,
      numero: pageId, // default = page_id Facebook
      created_at: new Date().toISOString(),
      ...dados
    })
    .select('id')
    .maybeSingle();

  if (error) {
    console.error(`[AUTH] Erro ao criar canal meta:`, error.message);
    return null;
  }

  console.log(`[AUTH] Canal meta criado: id=${novo?.id}`);
  return novo;
}

module.exports = router;