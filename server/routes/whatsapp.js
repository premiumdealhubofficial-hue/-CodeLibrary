const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { getDb } = require('../db/schema');
const config = require('../utils/config');
const { applyWebhookStatusUpdate, redactSecrets } = require('../utils/whatsapp');

function sanitizeEnv(val) {
  if (!val || typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

/**
 * GET /api/whatsapp/webhook
 * Meta WhatsApp Cloud API Webhook verification challenge.
 * Set WHATSAPP_WEBHOOK_VERIFY_TOKEN in backend environment variables.
 */
router.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = req.query['hub.challenge'];

  const configuredToken = sanitizeEnv(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) || config.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  if (!configuredToken || configuredToken.includes('your_verify_token')) {
    return res.status(403).send('Webhook verification token is not configured');
  }

  if (mode === 'subscribe' && token) {
    const tokenBuf = Buffer.from(token, 'utf-8');
    const expBuf = Buffer.from(configuredToken, 'utf-8');
    if (tokenBuf.length === expBuf.length && crypto.timingSafeEqual(tokenBuf, expBuf)) {
      return res.status(200).send(String(challenge || ''));
    }
  }

  return res.status(403).send('Forbidden');
});

/**
 * POST /api/whatsapp/webhook
 * Receives delivery status updates (sent, delivered, read, failed) from Meta WhatsApp Cloud API.
 * Strictly verifies X-Hub-Signature-256 HMAC-SHA256 using WHATSAPP_APP_SECRET (fails closed).
 */
router.post('/webhook', (req, res) => {
  const appSecret = sanitizeEnv(process.env.WHATSAPP_APP_SECRET) || config.WHATSAPP_APP_SECRET || '';
  if (!appSecret || appSecret.includes('your_app_secret')) {
    console.error('[WhatsApp Webhook] Rejected: WHATSAPP_APP_SECRET is not configured');
    return res.status(500).json({ error: 'WhatsApp webhook secret is not configured' });
  }

  const signatureHeader = req.headers['x-hub-signature-256'];
  if (!signatureHeader || typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
    return res.status(401).json({ error: 'Missing or invalid webhook signature header' });
  }

  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf-8');
  const expectedSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');

  const sigBuf = Buffer.from(signatureHeader.trim(), 'utf-8');
  const expBuf = Buffer.from(expectedSig, 'utf-8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    console.error('[WhatsApp Webhook] Rejected: X-Hub-Signature-256 verification failed');
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  try {
    const payload = JSON.parse(rawBody.toString('utf-8'));
    if (payload.object === 'whatsapp_business_account' && Array.isArray(payload.entry)) {
      const db = getDb();
      for (const entry of payload.entry) {
        const changes = Array.isArray(entry.changes) ? entry.changes : [];
        for (const change of changes) {
          const statuses = change.value && Array.isArray(change.value.statuses) ? change.value.statuses : [];
          for (const st of statuses) {
            applyWebhookStatusUpdate(db, st);
          }
        }
      }
    }
    return res.status(200).json({ status: 'ok' });
  } catch (err) {
    console.error('[WhatsApp Webhook] Processing error:', redactSecrets(err.message));
    return res.status(400).json({ error: 'Invalid webhook payload' });
  }
});

module.exports = router;
