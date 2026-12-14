// ============================================
// routes/webhook.js
// Webhook que recebe eventos da Meta
// (Instagram Direct + Facebook Messenger)
// ============================================

const express = require('express');
const crypto = require('crypto');
const router = express.Router();

const handlerInstagram = require('../handlers/instagram');
const handlerMessenger = require('../handlers/messenger');
const handlerLeadgen = require('../handlers/leadgen');

const VERIFY_TOKEN = process.env.META_VERIFY_TOKEN;
const APP_SECRET = process.env.META_APP_SECRET;

// ============================================
// GET /webhook
// Verificação inicial do webhook (Meta chama UMA vez ao configurar)
// ============================================
router.get('/', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  console.log(`[WEBHOOK] Verificação recebida: mode=${mode}, token=${token ? '***' : 'vazio'}`);

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('[WEBHOOK] ✅ Verificado com sucesso pela Meta');
    return res.status(200).send(challenge);
  }

  console.warn('[WEBHOOK] ❌ Verificação falhou - token inválido');
  return res.sendStatus(403);
});

// ============================================
// POST /webhook
// Recebe eventos de mensagens
// ============================================
router.post('/', async (req, res) => {
  // ⚡ IMPORTANTE: responder 200 IMEDIATAMENTE pra Meta
  // Se demorar mais de 20s, Meta reenvia o evento (causa duplicação)
  res.sendStatus(200);

  // Validação de assinatura HMAC (segurança)
  if (!validarAssinatura(req)) {
    console.warn('[WEBHOOK] ⚠️ Assinatura inválida - evento descartado');
    return;
  }

  const body = req.body;
  const objeto = body.object; // 'instagram' ou 'page' (page = messenger)

  // Processa em background (já respondemos 200 pra Meta)
  try {
    if (objeto === 'instagram') {
      await processarEntradas(body.entry, handlerInstagram, 'instagram');
    } else if (objeto === 'page') {
      await processarEntradas(body.entry, handlerMessenger, 'messenger');
      await processarLeads(body.entry);
    } else {
      console.warn(`[WEBHOOK] Objeto desconhecido: ${objeto}`);
    }
  } catch (err) {
    console.error('[WEBHOOK] Erro ao processar:', err.message);
    console.error(err.stack);
  }
});

/**
 * Processa array de entries (cada entry = uma fan page).
 * Cada entry pode ter múltiplos eventos (messaging[]).
 */
async function processarEntradas(entries, handler, tipo) {
  if (!Array.isArray(entries)) return;

  for (const entry of entries) {
    const pageId = entry.id;
    const events = entry.messaging || [];

    for (const event of events) {
      try {
        await handler.processarEvento(pageId, event);
      } catch (err) {
        console.error(`[${tipo.toUpperCase()}] Erro processando evento:`, err.message);
        // Continua processando os próximos eventos mesmo se um falhar
      }
    }
  }
}

/**
 * Leads de Formulário Instantâneo: vêm em entry.changes[] com field='leadgen'
 * (as mensagens do Messenger vêm em entry.messaging[], tratadas acima).
 */
async function processarLeads(entries) {
  if (!Array.isArray(entries)) return;
  for (const entry of entries) {
    for (const change of entry.changes || []) {
      if (change.field !== 'leadgen') continue;
      try {
        await handlerLeadgen.processarMudanca(entry.id, change);
      } catch (err) {
        console.error('[LEADGEN] Erro processando lead:', err.message);
      }
    }
  }
}

/**
 * Valida assinatura HMAC SHA256 enviada pela Meta no header X-Hub-Signature-256.
 * Garante que o evento veio da Meta mesmo (ninguém forjou).
 */
function validarAssinatura(req) {
  if (!APP_SECRET) {
    console.warn('[WEBHOOK] APP_SECRET não definido - validação pulada (INSEGURO)');
    return true; // permite em desenvolvimento, mas avisa
  }

  const signature = req.headers['x-hub-signature-256'];
  if (!signature) {
    console.warn('[WEBHOOK] Header X-Hub-Signature-256 ausente');
    return false;
  }

  const rawBody = req.rawBody || JSON.stringify(req.body);
  const expectedSignature = 'sha256=' + crypto
    .createHmac('sha256', APP_SECRET)
    .update(rawBody)
    .digest('hex');

  // Comparação timing-safe (proteção contra timing attacks)
  try {
    return crypto.timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(expectedSignature)
    );
  } catch (err) {
    return false;
  }
}

module.exports = router;