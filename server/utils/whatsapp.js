const { v4: uuidv4 } = require('uuid');
const config = require('./config');

const DEFAULT_API_VERSION = 'v21.0';
const DEFAULT_REQUEST_TIMEOUT_MS = 10000;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_RETRY_BASE_MS = 500;

// Human-readable hints for common Meta WhatsApp Cloud API error codes
const META_ERROR_HINTS = {
  10: 'Permission denied. Check WhatsApp Business app permissions (whatsapp_business_messaging).',
  100: 'Invalid parameter sent to Meta Graph API. Verify Phone Number ID and template format.',
  190: 'Access token is invalid or expired. Generate a permanent System User token and update WHATSAPP_ACCESS_TOKEN.',
  200: 'Missing WhatsApp permissions on the System User or Access Token.',
  130429: 'WhatsApp Cloud API throughput limit hit. Will retry automatically.',
  131000: 'Something went wrong on Meta servers. Retryable transient error.',
  131026: 'Message undeliverable. Recipient number may not be registered on WhatsApp or blocked.',
  131042: 'Business eligibility payment issue on WhatsApp Business Account.',
  131047: 'Re-engagement message required. Outside 24-hour customer service window—use an approved template.',
  131051: 'Unsupported message type.',
  131056: 'Pair rate limit hit for this recipient.',
  132000: 'Template parameter count mismatch. Check the approved template placeholders in Meta Business Manager.',
  132001: 'Template does not exist or is not approved for this language code in Meta Business Manager.',
  132005: 'Template hydrated text is too long.',
  132007: 'Template format character policy violated.',
  132012: 'Template parameter format mismatch.',
  132015: 'Template is paused due to low quality rating.',
  132016: 'Template has been disabled.',
  133010: 'WhatsApp Business phone number is not registered.'
};

// Monotonic status ranking so stale webhook callbacks never downgrade a newer status
const STATUS_RANK = {
  pending: 1,
  sending: 2,
  failed: 3,
  skipped: 3,
  sent: 4,
  delivered: 5,
  read: 6
};

// Overridable hooks strictly for automated testing
let fetchImpl = null;
let sleepImpl = null;
let retryBaseMs = DEFAULT_RETRY_BASE_MS;

function _setTestHooks(hooks = {}) {
  fetchImpl = hooks.fetchImpl !== undefined ? hooks.fetchImpl : null;
  sleepImpl = hooks.sleepImpl !== undefined ? hooks.sleepImpl : null;
  retryBaseMs = typeof hooks.retryBaseMs === 'number' ? hooks.retryBaseMs : DEFAULT_RETRY_BASE_MS;
}

function _resetTestHooks() {
  fetchImpl = null;
  sleepImpl = null;
  retryBaseMs = DEFAULT_RETRY_BASE_MS;
}

function getFetch() {
  return fetchImpl || global.fetch;
}

function defaultSleep(ms) {
  if (sleepImpl) return sleepImpl(ms);
  return new Promise(resolve => setTimeout(resolve, ms));
}

function sanitizeEnv(val) {
  if (!val || typeof val !== 'string') return '';
  return val.trim().replace(/^["']|["']$/g, '').trim();
}

function sanitizeSettingBool(val, defaultVal = false) {
  if (val === undefined || val === null || val === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  if (['0', 'false', 'no', 'off'].includes(s)) return false;
  return defaultVal;
}

/**
 * Strips any secret tokens, Bearer values, or sensitive query parameters from strings before logging.
 */
function redactSecrets(input) {
  if (!input) return '';
  let str = typeof input === 'string' ? input : (input.message || String(input));

  const envToken = sanitizeEnv(process.env.WHATSAPP_ACCESS_TOKEN) || config.WHATSAPP_ACCESS_TOKEN || '';
  if (envToken && envToken.length >= 6) {
    str = str.split(envToken).join('[REDACTED]');
  }
  const appSecret = sanitizeEnv(process.env.WHATSAPP_APP_SECRET) || config.WHATSAPP_APP_SECRET || '';
  if (appSecret && appSecret.length >= 6) {
    str = str.split(appSecret).join('[REDACTED]');
  }
  const verifyToken = sanitizeEnv(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) || config.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  if (verifyToken && verifyToken.length >= 6) {
    str = str.split(verifyToken).join('[REDACTED]');
  }

  // Redact Bearer tokens & Meta EAA* tokens & download query tokens
  str = str.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]');
  str = str.replace(/EAA[A-Za-z0-9]{12,}/g, '[REDACTED_META_TOKEN]');
  str = str.replace(/([?&]token=)[^&\s"']+/gi, '$1[REDACTED]');
  str = str.replace(/(access_token=)[^&\s"']+/gi, '$1[REDACTED]');

  return str.substring(0, 500);
}

/**
 * Masks a phone number for safe console logs (keeps country/last 4 digits only).
 */
function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return '*'.repeat(Math.max(2, digits.length - 4)) + digits.slice(-4);
}

/**
 * Normalizes a phone number to WhatsApp Cloud API E.164 digit format (no leading +).
 * Returns null if the number is invalid.
 */
function normalizeWhatsAppPhone(rawPhone, defaultCountryCode = '91') {
  if (!rawPhone) return null;
  const trimmed = String(rawPhone).trim();
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  // Strip international exit prefix 00
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  // Strip single leading trunk zero on domestic numbers (e.g. 09876543210 -> 9876543210)
  if (!hasPlus && digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  const cleanCC = String(defaultCountryCode || '91').replace(/\D/g, '') || '91';
  if (digits.length === 10 && !hasPlus) {
    digits = cleanCC + digits;
  }

  // E.164 allows up to 15 digits; valid mobile numbers are at least 10 digits with CC
  if (digits.length < 10 || digits.length > 15) {
    return null;
  }

  return digits;
}

/**
 * Truncates and flattens a value so it satisfies Meta WhatsApp template body parameter constraints
 * (no newlines/tabs, no more than 4 consecutive spaces, safe length).
 */
function cleanTemplateParam(val, maxLen = 250) {
  if (val === null || val === undefined) return '-';
  const cleaned = String(val)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '-';
  return cleaned.length > maxLen ? cleaned.substring(0, maxLen - 3) + '...' : cleaned;
}

/**
 * Resolves effective WhatsApp Cloud API configuration combining secure environment variables
 * (for ALL secrets) and non-secret dashboard settings stored in SQLite.
 */
function getEffectiveWhatsAppConfig(db) {
  const settings = {};
  if (db) {
    try {
      const rows = db.prepare(`
        SELECT key, value FROM settings WHERE key IN (
          'whatsapp_phone_number_id',
          'whatsapp_business_account_id',
          'whatsapp_admin_phone',
          'whatsapp_notifications_enabled',
          'whatsapp_customer_confirm_enabled',
          'whatsapp_ebook_delivery_enabled',
          'whatsapp_admin_notify_enabled',
          'whatsapp_default_country_code',
          'whatsapp_template_language',
          'whatsapp_template_order_confirm',
          'whatsapp_template_ebook_delivery',
          'whatsapp_template_admin_order',
          'whatsapp_template_test',
          'contact_whatsapp'
        )
      `).all();
      for (const r of rows) {
        settings[r.key] = (r.value || '').trim();
      }
    } catch (e) {
      // Safe fallback to env vars if settings table isn't ready
    }
  }

  // Secrets MUST ONLY come from environment variables (never database)
  const accessToken = sanitizeEnv(process.env.WHATSAPP_ACCESS_TOKEN) || config.WHATSAPP_ACCESS_TOKEN || '';
  const appSecret = sanitizeEnv(process.env.WHATSAPP_APP_SECRET) || config.WHATSAPP_APP_SECRET || '';
  const webhookVerifyToken = sanitizeEnv(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) || config.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';

  // Phone Number ID (non-secret): dashboard DB override or env var
  const envPhoneId = sanitizeEnv(process.env.WHATSAPP_PHONE_NUMBER_ID) || config.WHATSAPP_PHONE_NUMBER_ID || '';
  const dbPhoneId = settings.whatsapp_phone_number_id || '';
  const phoneNumberId = dbPhoneId || envPhoneId;
  const phoneNumberIdSource = dbPhoneId ? 'database' : (envPhoneId ? 'environment' : 'none');

  const envWabaId = sanitizeEnv(process.env.WHATSAPP_BUSINESS_ACCOUNT_ID) || config.WHATSAPP_BUSINESS_ACCOUNT_ID || '';
  const wabaId = settings.whatsapp_business_account_id || envWabaId;

  const envAdminPhone = sanitizeEnv(process.env.WHATSAPP_ADMIN_PHONE) || config.WHATSAPP_ADMIN_PHONE || '';
  const adminPhoneRaw = settings.whatsapp_admin_phone || envAdminPhone || settings.contact_whatsapp || '';

  const envCountryCode = sanitizeEnv(process.env.WHATSAPP_DEFAULT_COUNTRY_CODE) || config.WHATSAPP_DEFAULT_COUNTRY_CODE || '91';
  const defaultCountryCode = (settings.whatsapp_default_country_code || envCountryCode).replace(/\D/g, '') || '91';
  const apiVersion = sanitizeEnv(process.env.WHATSAPP_API_VERSION) || config.WHATSAPP_API_VERSION || DEFAULT_API_VERSION;

  // Master toggle: explicit DB setting (set via Admin UI) overrides env var;
  // otherwise env var is honored; otherwise defaults to false.
  const rawEnvMaster = sanitizeEnv(process.env.WHATSAPP_NOTIFICATIONS_ENABLED) || config.WHATSAPP_NOTIFICATIONS_ENABLED;
  const envMasterEnabled = rawEnvMaster !== undefined && rawEnvMaster !== ''
    ? sanitizeSettingBool(rawEnvMaster, false)
    : undefined;
  const hasExplicitDbMaster = settings.whatsapp_notifications_enabled !== undefined && settings.whatsapp_notifications_enabled !== '';
  const notificationsEnabled = hasExplicitDbMaster
    ? sanitizeSettingBool(settings.whatsapp_notifications_enabled, false)
    : (envMasterEnabled !== undefined ? envMasterEnabled : false);

  const customerConfirmEnabled = sanitizeSettingBool(settings.whatsapp_customer_confirm_enabled, true);
  const ebookDeliveryEnabled = sanitizeSettingBool(settings.whatsapp_ebook_delivery_enabled, true);
  const adminNotifyEnabled = sanitizeSettingBool(settings.whatsapp_admin_notify_enabled, true);

  const templateLanguage = settings.whatsapp_template_language || sanitizeEnv(process.env.WHATSAPP_TEMPLATE_LANGUAGE) || config.WHATSAPP_TEMPLATE_LANGUAGE || 'en';
  const templateOrderConfirm = settings.whatsapp_template_order_confirm || sanitizeEnv(process.env.WHATSAPP_TEMPLATE_ORDER_CONFIRM) || config.WHATSAPP_TEMPLATE_ORDER_CONFIRM || 'codelibrary_order_confirmation';
  const templateEbookDelivery = settings.whatsapp_template_ebook_delivery || sanitizeEnv(process.env.WHATSAPP_TEMPLATE_EBOOK_DELIVERY) || config.WHATSAPP_TEMPLATE_EBOOK_DELIVERY || 'codelibrary_ebook_delivery';
  const templateAdminOrder = settings.whatsapp_template_admin_order || sanitizeEnv(process.env.WHATSAPP_TEMPLATE_ADMIN_ORDER) || config.WHATSAPP_TEMPLATE_ADMIN_ORDER || 'codelibrary_admin_new_order';
  const templateTest = settings.whatsapp_template_test || sanitizeEnv(process.env.WHATSAPP_TEMPLATE_TEST) || config.WHATSAPP_TEMPLATE_TEST || 'hello_world';

  const isTokenValidFormat = Boolean(accessToken && !accessToken.includes('your_whatsapp') && !accessToken.includes('placeholder'));
  const isPhoneIdValid = Boolean(phoneNumberId && /^\d{5,25}$/.test(phoneNumberId));

  return {
    accessToken: isTokenValidFormat ? accessToken : '',
    accessTokenConfigured: isTokenValidFormat,
    accessTokenSource: isTokenValidFormat ? 'environment' : 'none',
    appSecretConfigured: Boolean(appSecret && !appSecret.includes('your_app_secret')),
    webhookVerifyTokenConfigured: Boolean(webhookVerifyToken && !webhookVerifyToken.includes('your_verify_token')),
    phoneNumberId,
    phoneNumberIdValid: isPhoneIdValid,
    phoneNumberIdSource,
    wabaId,
    adminPhoneRaw,
    adminPhoneNormalized: normalizeWhatsAppPhone(adminPhoneRaw, defaultCountryCode),
    defaultCountryCode,
    apiVersion: /^v\d+\.\d+$/.test(apiVersion) ? apiVersion : DEFAULT_API_VERSION,
    notificationsEnabled,
    customerConfirmEnabled,
    ebookDeliveryEnabled,
    adminNotifyEnabled,
    templateLanguage,
    templateOrderConfirm,
    templateEbookDelivery,
    templateAdminOrder,
    templateTest,
    isApiReady: isTokenValidFormat && isPhoneIdValid
  };
}

/**
 * Returns a safe public-for-admin configuration view (NEVER contains any secrets or tokens).
 */
function getSafeAdminConfigView(db) {
  const cfg = getEffectiveWhatsAppConfig(db);
  const baseUrl = (sanitizeEnv(process.env.BASE_URL) || config.BASE_URL || '').replace(/\/+$/, '');
  const rzpWebhookSecret = sanitizeEnv(process.env.RAZORPAY_WEBHOOK_SECRET) || config.RAZORPAY_WEBHOOK_SECRET || '';

  let dbRzpWebhook = '';
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'razorpay_webhook_secret'").get();
    dbRzpWebhook = row ? (row.value || '').trim() : '';
  } catch (e) {}

  const effectiveRzpWebhook = dbRzpWebhook || rzpWebhookSecret;
  const rzpWebhookConfigured = Boolean(effectiveRzpWebhook && !effectiveRzpWebhook.includes('your_webhook') && !effectiveRzpWebhook.includes('placeholder'));

  return {
    phone_number_id: cfg.phoneNumberId || '',
    phone_number_id_valid: cfg.phoneNumberIdValid,
    phone_number_id_source: cfg.phoneNumberIdSource,
    business_account_id: cfg.wabaId || '',
    access_token_configured: cfg.accessTokenConfigured,
    access_token_source: cfg.accessTokenSource,
    app_secret_configured: cfg.appSecretConfigured,
    webhook_verify_token_configured: cfg.webhookVerifyTokenConfigured,
    razorpay_webhook_configured: rzpWebhookConfigured,
    api_version: cfg.apiVersion,
    is_api_ready: cfg.isApiReady,
    admin_phone: cfg.adminPhoneRaw || '',
    admin_phone_normalized: cfg.adminPhoneNormalized || '',
    default_country_code: cfg.defaultCountryCode,
    notifications_enabled: cfg.notificationsEnabled,
    customer_confirm_enabled: cfg.customerConfirmEnabled,
    ebook_delivery_enabled: cfg.ebookDeliveryEnabled,
    admin_notify_enabled: cfg.adminNotifyEnabled,
    template_language: cfg.templateLanguage,
    template_order_confirm: cfg.templateOrderConfirm,
    template_ebook_delivery: cfg.templateEbookDelivery,
    template_admin_order: cfg.templateAdminOrder,
    template_test: cfg.templateTest,
    webhook_url: baseUrl ? `${baseUrl}/api/whatsapp/webhook` : '/api/whatsapp/webhook',
    stats: getDeliveryStats(db)
  };
}

function getDeliveryStats(db) {
  const stats = { total: 0, pending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 };
  if (!db) return stats;
  try {
    const rows = db.prepare('SELECT status, COUNT(*) as count FROM whatsapp_message_logs GROUP BY status').all();
    for (const r of rows) {
      stats.total += r.count;
      if (stats[r.status] !== undefined) stats[r.status] = r.count;
    }
  } catch (e) {}
  return stats;
}

/**
 * Classifies whether a Meta Graph API HTTP response error is transient (retryable).
 */
function isRetryableFailure(httpStatus, errorCode) {
  if (httpStatus === 0 || httpStatus === 408 || httpStatus === 429) return true;
  if (httpStatus >= 500 && httpStatus < 600) return true;
  const numericCode = Number(errorCode);
  if ([1, 2, 4, 17, 341, 130429, 131000, 131056].includes(numericCode)) return true;
  return false;
}

/**
 * Builds a single WhatsApp Cloud API request with timeout and exponential backoff retry.
 */
async function callMetaMessagesApi({ apiVersion, phoneNumberId, accessToken, payload, maxAttempts = DEFAULT_MAX_ATTEMPTS }) {
  const url = `https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`;
  const fetchFn = getFetch();
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      attempts: 1,
      errorCode: 'NO_FETCH',
      errorMessage: 'Fetch API is not available in this Node.js runtime.'
    };
  }

  let lastResult = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);

      let data = {};
      try {
        data = await response.json();
      } catch (e) {
        data = {};
      }

      if (response.ok && data && Array.isArray(data.messages) && data.messages[0]?.id) {
        return {
          ok: true,
          attempts: attempt,
          waMessageId: data.messages[0].id,
          httpStatus: response.status
        };
      }

      const metaErr = (data && data.error) || {};
      const errCode = metaErr.code !== undefined ? String(metaErr.code) : String(response.status);
      const hint = META_ERROR_HINTS[Number(metaErr.code)] || '';
      const rawMsg = metaErr.error_user_msg || metaErr.message || `HTTP ${response.status} error from WhatsApp Cloud API`;
      const safeMsg = redactSecrets(hint ? `${rawMsg} (${hint})` : rawMsg);

      lastResult = {
        ok: false,
        attempts: attempt,
        httpStatus: response.status,
        errorCode: errCode,
        errorMessage: safeMsg
      };

      if (!isRetryableFailure(response.status, metaErr.code) || attempt >= maxAttempts) {
        return lastResult;
      }
    } catch (err) {
      clearTimeout(timer);
      const isAbort = err && (err.name === 'AbortError' || String(err.message).includes('abort'));
      lastResult = {
        ok: false,
        attempts: attempt,
        httpStatus: 0,
        errorCode: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        errorMessage: redactSecrets(isAbort ? 'WhatsApp Cloud API request timed out' : (err.message || 'Network error'))
      };

      if (attempt >= maxAttempts) {
        return lastResult;
      }
    }

    // Exponential backoff with small deterministic jitter cap
    const backoffMs = retryBaseMs * Math.pow(2, attempt - 1);
    if (backoffMs > 0) {
      await defaultSleep(backoffMs);
    }
  }

  return lastResult || {
    ok: false,
    attempts: maxAttempts,
    errorCode: 'UNKNOWN',
    errorMessage: 'Unknown WhatsApp delivery failure'
  };
}

/**
 * Claims an idempotency slot in whatsapp_message_logs before calling Meta API.
 * Prevents duplicate messages even under concurrent requests (/verify + /webhook).
 */
function claimMessageLog(db, record, options = {}) {
  const { allowRetry = false } = options;
  const id = uuidv4();
  const metadataJson = JSON.stringify(record.metadata || {});

  const insertRes = db.prepare(`
    INSERT OR IGNORE INTO whatsapp_message_logs (
      id, idempotency_key, order_id, recipient_phone, recipient_type, message_type,
      template_name, language_code, status, attempts, max_attempts, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)
  `).run(
    id,
    record.idempotencyKey,
    record.orderId || null,
    record.recipientPhone,
    record.recipientType,
    record.messageType,
    record.templateName || null,
    record.languageCode || null,
    record.maxAttempts || DEFAULT_MAX_ATTEMPTS,
    metadataJson
  );

  if (insertRes.changes > 0) {
    return { claimed: true, logId: id };
  }

  // Row already exists -> inspect status
  const existing = db.prepare('SELECT id, status, wa_message_id FROM whatsapp_message_logs WHERE idempotency_key = ?').get(record.idempotencyKey);
  if (!existing) {
    return { claimed: false, duplicate: true, existingStatus: 'unknown' };
  }

  // Only allow explicit retry if the prior attempt failed
  if (allowRetry && existing.status === 'failed') {
    const upd = db.prepare(`
      UPDATE whatsapp_message_logs
      SET status = 'sending',
          recipient_phone = ?,
          template_name = ?,
          language_code = ?,
          error_code = NULL,
          error_message = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'failed'
    `).run(
      record.recipientPhone,
      record.templateName || null,
      record.languageCode || null,
      existing.id
    );
    if (upd.changes > 0) {
      return { claimed: true, logId: existing.id, isRetry: true };
    }
  }

  return {
    claimed: false,
    duplicate: true,
    logId: existing.id,
    existingStatus: existing.status,
    waMessageId: existing.wa_message_id || null
  };
}

function finalizeMessageLog(db, logId, update) {
  try {
    if (update.status === 'sent') {
      db.prepare(`
        UPDATE whatsapp_message_logs
        SET status = 'sent',
            wa_message_id = ?,
            attempts = attempts + ?,
            error_code = NULL,
            error_message = NULL,
            sent_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(update.waMessageId || null, update.attempts || 1, logId);
    } else if (update.status === 'skipped') {
      db.prepare(`
        UPDATE whatsapp_message_logs
        SET status = 'skipped',
            attempts = attempts + ?,
            error_code = ?,
            error_message = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(update.attempts || 0, update.errorCode || 'SKIPPED', redactSecrets(update.errorMessage || ''), logId);
    } else {
      db.prepare(`
        UPDATE whatsapp_message_logs
        SET status = 'failed',
            attempts = attempts + ?,
            error_code = ?,
            error_message = ?,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(update.attempts || 1, update.errorCode || 'ERROR', redactSecrets(update.errorMessage || ''), logId);
    }
  } catch (err) {
    console.error('[WhatsApp] Failed to update message log:', redactSecrets(err.message));
  }
}

function buildTemplatePayload(toPhone, templateName, languageCode, bodyParams = []) {
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toPhone,
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode || 'en' }
    }
  };

  if (bodyParams.length > 0) {
    payload.template.components = [
      {
        type: 'body',
        parameters: bodyParams.map(val => ({
          type: 'text',
          text: cleanTemplateParam(val)
        }))
      }
    ];
  }

  return payload;
}

function buildTextPayload(toPhone, bodyText) {
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: toPhone,
    type: 'text',
    text: {
      preview_url: true,
      body: String(bodyText || '').substring(0, 4096)
    }
  };
}

/**
 * Core idempotent sender for any WhatsApp message (template or text).
 */
async function sendIdempotentMessage(db, params) {
  const {
    idempotencyKey,
    orderId = null,
    rawPhone,
    recipientType,
    messageType,
    templateName = null,
    languageCode = 'en',
    bodyParams = [],
    textBody = null,
    metadata = {},
    skipReason = null,
    allowRetry = false,
    requireNotificationsEnabled = true
  } = params;

  const cfg = getEffectiveWhatsAppConfig(db);
  const normalizedPhone = normalizeWhatsAppPhone(rawPhone, cfg.defaultCountryCode);

  if (!normalizedPhone) {
    const logPhone = rawPhone ? 'invalid' : 'missing';
    const claim = claimMessageLog(db, {
      idempotencyKey,
      orderId,
      recipientPhone: logPhone,
      recipientType,
      messageType,
      templateName,
      languageCode,
      metadata
    }, { allowRetry });
    if (claim.claimed) {
      finalizeMessageLog(db, claim.logId, {
        status: 'skipped',
        attempts: 0,
        errorCode: 'INVALID_PHONE',
        errorMessage: 'Recipient phone number is missing or invalid for WhatsApp delivery.'
      });
    }
    return { sent: false, skipped: true, logId: claim.logId, errorCode: 'INVALID_PHONE' };
  }

  const claim = claimMessageLog(db, {
    idempotencyKey,
    orderId,
    recipientPhone: normalizedPhone,
    recipientType,
    messageType,
    templateName,
    languageCode,
    metadata
  }, { allowRetry });

  if (!claim.claimed) {
    return {
      sent: false,
      skipped: true,
      duplicate: true,
      logId: claim.logId,
      existingStatus: claim.existingStatus,
      waMessageId: claim.waMessageId
    };
  }

  // If disabled or explicitly skipped, record skipped state cleanly
  if (skipReason) {
    finalizeMessageLog(db, claim.logId, {
      status: 'skipped',
      attempts: 0,
      errorCode: 'DISABLED',
      errorMessage: skipReason
    });
    return { sent: false, skipped: true, logId: claim.logId, errorCode: 'DISABLED', errorMessage: skipReason };
  }

  if (requireNotificationsEnabled && !cfg.notificationsEnabled) {
    finalizeMessageLog(db, claim.logId, {
      status: 'skipped',
      attempts: 0,
      errorCode: 'NOTIFICATIONS_DISABLED',
      errorMessage: 'WhatsApp notifications are currently disabled in Admin Settings.'
    });
    return { sent: false, skipped: true, logId: claim.logId, errorCode: 'NOTIFICATIONS_DISABLED' };
  }

  if (!cfg.isApiReady) {
    const reason = !cfg.accessTokenConfigured
      ? 'WHATSAPP_ACCESS_TOKEN environment variable is not configured.'
      : 'WhatsApp Business Phone Number ID is missing or invalid.';
    finalizeMessageLog(db, claim.logId, {
      status: 'failed',
      attempts: 0,
      errorCode: 'NOT_CONFIGURED',
      errorMessage: reason
    });
    return { sent: false, skipped: false, logId: claim.logId, errorCode: 'NOT_CONFIGURED', errorMessage: reason };
  }

  // Mark as sending right before network call
  db.prepare("UPDATE whatsapp_message_logs SET status = 'sending', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(claim.logId);

  const payload = textBody
    ? buildTextPayload(normalizedPhone, textBody)
    : buildTemplatePayload(normalizedPhone, templateName, languageCode, bodyParams);

  const apiResult = await callMetaMessagesApi({
    apiVersion: cfg.apiVersion,
    phoneNumberId: cfg.phoneNumberId,
    accessToken: cfg.accessToken,
    payload
  });

  if (apiResult.ok) {
    finalizeMessageLog(db, claim.logId, {
      status: 'sent',
      waMessageId: apiResult.waMessageId,
      attempts: apiResult.attempts
    });
    console.log(`[WhatsApp] Sent ${messageType} to ${maskPhone(normalizedPhone)} (msgId: ${apiResult.waMessageId}, attempts: ${apiResult.attempts})`);
    return {
      sent: true,
      logId: claim.logId,
      waMessageId: apiResult.waMessageId,
      attempts: apiResult.attempts
    };
  }

  finalizeMessageLog(db, claim.logId, {
    status: 'failed',
    attempts: apiResult.attempts,
    errorCode: apiResult.errorCode,
    errorMessage: apiResult.errorMessage
  });
  console.error(`[WhatsApp] Failed ${messageType} to ${maskPhone(normalizedPhone)} (code: ${apiResult.errorCode}): ${apiResult.errorMessage}`);
  return {
    sent: false,
    logId: claim.logId,
    errorCode: apiResult.errorCode,
    errorMessage: apiResult.errorMessage,
    attempts: apiResult.attempts
  };
}

function formatAmountInr(amountInPaise) {
  const num = Number(amountInPaise || 0) / 100;
  return `₹${num.toFixed(2)}`;
}

function getBaseUrl() {
  const raw = sanitizeEnv(process.env.BASE_URL) || config.BASE_URL || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

function buildItemsSummary(purchasedProducts = [], order = {}) {
  if (Array.isArray(purchasedProducts) && purchasedProducts.length > 0) {
    if (purchasedProducts.length === 1) return purchasedProducts[0].title || 'CodeLibrary eBook';
    if (purchasedProducts.length <= 3) return purchasedProducts.map(p => p.title).join(', ');
    return `${purchasedProducts[0].title} + ${purchasedProducts.length - 1} more eBooks`;
  }
  return order.order_type === 'bundle' ? 'Complete Programming Bundle' : 'CodeLibrary eBook';
}

function buildDeliveryLink(purchasedProducts = [], order = {}) {
  const baseUrl = getBaseUrl();
  // Single product: prefer Google Drive URL if configured, otherwise tokenized download URL
  if (Array.isArray(purchasedProducts) && purchasedProducts.length === 1) {
    const item = purchasedProducts[0];
    if (item.google_drive_url && item.google_drive_url.startsWith('https://')) {
      return item.google_drive_url;
    }
    if (item.download_url) {
      return item.download_url.startsWith('http') ? item.download_url : `${baseUrl}${item.download_url}`;
    }
  }
  // Multi-book bundle/cart: link to the secure tokenized order page containing every download & Drive link
  if (order.id && order.download_token) {
    return `${baseUrl}/api/orders/${order.id}/invoice?token=${order.download_token}`;
  }
  return baseUrl;
}

/**
 * Dispatches post-payment WhatsApp notifications (Customer confirmation, eBook delivery link, Admin alert).
 * STRICTLY call this ONLY after the server has verified a captured Razorpay payment and committed status='paid'.
 */
async function sendOrderPaidNotifications(db, order, purchasedProducts = [], options = {}) {
  if (!order || order.status !== 'paid') {
    return {
      skipped: true,
      reason: 'Order is not verified as paid. Refusing to send WhatsApp notifications.'
    };
  }

  const cfg = getEffectiveWhatsAppConfig(db);
  const shortOrderId = String(order.id).substring(0, 8).toUpperCase();
  const customerName = (order.customer_name || 'Customer').trim();
  const amountText = formatAmountInr(order.amount);
  const itemsSummary = buildItemsSummary(purchasedProducts, order);
  const deliveryLink = buildDeliveryLink(purchasedProducts, order);
  const paymentId = order.razorpay_payment_id || '-';
  const baseMetadata = {
    order_short_id: shortOrderId,
    amount_paise: order.amount,
    item_count: Array.isArray(purchasedProducts) ? purchasedProducts.length : 0,
    trigger: options.trigger || 'payment_verified'
  };

  const results = {};

  // 1. Customer Order Confirmation Template
  results.customer_confirmation = await sendIdempotentMessage(db, {
    idempotencyKey: `order:${order.id}:customer_order_confirmation`,
    orderId: order.id,
    rawPhone: order.customer_phone,
    recipientType: 'customer',
    messageType: 'order_confirmation',
    templateName: cfg.templateOrderConfirm,
    languageCode: cfg.templateLanguage,
    bodyParams: [customerName, shortOrderId, amountText, itemsSummary],
    metadata: baseMetadata,
    skipReason: cfg.notificationsEnabled && !cfg.customerConfirmEnabled ? 'Customer order confirmation notifications disabled.' : null,
    allowRetry: Boolean(options.allowRetry && (!options.onlyType || options.onlyType === 'order_confirmation'))
  });

  // 2. Customer eBook Delivery Link Template
  results.ebook_delivery = await sendIdempotentMessage(db, {
    idempotencyKey: `order:${order.id}:customer_ebook_delivery`,
    orderId: order.id,
    rawPhone: order.customer_phone,
    recipientType: 'customer',
    messageType: 'ebook_delivery',
    templateName: cfg.templateEbookDelivery,
    languageCode: cfg.templateLanguage,
    bodyParams: [customerName, itemsSummary, deliveryLink],
    metadata: { ...baseMetadata, delivery_mode: purchasedProducts.length === 1 && purchasedProducts[0]?.google_drive_url ? 'google_drive' : 'order_page' },
    skipReason: cfg.notificationsEnabled && !cfg.ebookDeliveryEnabled ? 'eBook delivery WhatsApp notifications disabled.' : null,
    allowRetry: Boolean(options.allowRetry && (!options.onlyType || options.onlyType === 'ebook_delivery'))
  });

  // 3. Admin New Order Notification Template
  results.admin_notification = await sendIdempotentMessage(db, {
    idempotencyKey: `order:${order.id}:admin_new_order`,
    orderId: order.id,
    rawPhone: cfg.adminPhoneRaw,
    recipientType: 'admin',
    messageType: 'admin_new_order',
    templateName: cfg.templateAdminOrder,
    languageCode: cfg.templateLanguage,
    bodyParams: [shortOrderId, customerName, amountText, itemsSummary, paymentId],
    metadata: baseMetadata,
    skipReason: cfg.notificationsEnabled && !cfg.adminNotifyEnabled ? 'Admin new-order notifications disabled.' : null,
    allowRetry: Boolean(options.allowRetry && (!options.onlyType || options.onlyType === 'admin_new_order'))
  });

  return results;
}

/**
 * Retries a single failed WhatsApp message log for a verified paid order.
 */
async function retryFailedOrderMessage(db, logRow, purchasedProducts = []) {
  if (!logRow || logRow.status !== 'failed') {
    return { sent: false, errorCode: 'NOT_RETRYABLE', errorMessage: 'Only failed notifications can be retried.' };
  }
  if (!logRow.order_id) {
    return { sent: false, errorCode: 'NO_ORDER', errorMessage: 'Test messages cannot be retried from order logs. Please send a new test message.' };
  }

  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(logRow.order_id);
  if (!order || order.status !== 'paid') {
    return { sent: false, errorCode: 'ORDER_NOT_PAID', errorMessage: 'Cannot send notification for an order that is not verified as paid.' };
  }

  const cfg = getEffectiveWhatsAppConfig(db);
  const shortOrderId = String(order.id).substring(0, 8).toUpperCase();
  const customerName = (order.customer_name || 'Customer').trim();
  const amountText = formatAmountInr(order.amount);
  const itemsSummary = buildItemsSummary(purchasedProducts, order);
  const deliveryLink = buildDeliveryLink(purchasedProducts, order);
  const paymentId = order.razorpay_payment_id || '-';

  if (logRow.message_type === 'order_confirmation') {
    return sendIdempotentMessage(db, {
      idempotencyKey: logRow.idempotency_key,
      orderId: order.id,
      rawPhone: order.customer_phone,
      recipientType: 'customer',
      messageType: 'order_confirmation',
      templateName: cfg.templateOrderConfirm,
      languageCode: cfg.templateLanguage,
      bodyParams: [customerName, shortOrderId, amountText, itemsSummary],
      allowRetry: true
    });
  }
  if (logRow.message_type === 'ebook_delivery') {
    return sendIdempotentMessage(db, {
      idempotencyKey: logRow.idempotency_key,
      orderId: order.id,
      rawPhone: order.customer_phone,
      recipientType: 'customer',
      messageType: 'ebook_delivery',
      templateName: cfg.templateEbookDelivery,
      languageCode: cfg.templateLanguage,
      bodyParams: [customerName, itemsSummary, deliveryLink],
      allowRetry: true
    });
  }
  if (logRow.message_type === 'admin_new_order') {
    return sendIdempotentMessage(db, {
      idempotencyKey: logRow.idempotency_key,
      orderId: order.id,
      rawPhone: cfg.adminPhoneRaw,
      recipientType: 'admin',
      messageType: 'admin_new_order',
      templateName: cfg.templateAdminOrder,
      languageCode: cfg.templateLanguage,
      bodyParams: [shortOrderId, customerName, amountText, itemsSummary, paymentId],
      allowRetry: true
    });
  }

  return { sent: false, errorCode: 'UNKNOWN_TYPE', errorMessage: 'Unsupported notification type for retry.' };
}

/**
 * Sends a test WhatsApp message triggered by an authenticated administrator.
 */
async function sendTestMessage(db, { recipientPhone, mode = 'template', templateName, languageCode, message }) {
  const cfg = getEffectiveWhatsAppConfig(db);
  const chosenMode = mode === 'text' ? 'text' : 'template';
  const chosenTemplate = (templateName || cfg.templateTest || 'hello_world').trim();
  const chosenLang = (languageCode || (chosenTemplate === 'hello_world' ? 'en_US' : cfg.templateLanguage) || 'en_US').trim();
  const chosenText = (message || 'CodeLibrary WhatsApp Cloud API test message. Integration is active!').trim();

  return sendIdempotentMessage(db, {
    idempotencyKey: `test:${uuidv4()}`,
    orderId: null,
    rawPhone: recipientPhone,
    recipientType: 'test',
    messageType: 'test_message',
    templateName: chosenMode === 'template' ? chosenTemplate : null,
    languageCode: chosenMode === 'template' ? chosenLang : null,
    bodyParams: [],
    textBody: chosenMode === 'text' ? chosenText : null,
    metadata: { mode: chosenMode },
    requireNotificationsEnabled: false // Admin test works even before turning on live notifications
  });
}

/**
 * Updates message delivery log status from Meta WhatsApp Cloud API webhook callbacks.
 * Advances monotonically (sent -> delivered -> read) so out-of-order webhooks never regress status.
 */
function applyWebhookStatusUpdate(db, statusEvent) {
  if (!statusEvent || !statusEvent.id || !statusEvent.status) return false;
  const waMessageId = String(statusEvent.id).trim();
  const incomingStatus = String(statusEvent.status).trim().toLowerCase();
  if (!['sent', 'delivered', 'read', 'failed'].includes(incomingStatus)) return false;

  const existing = db.prepare('SELECT id, status FROM whatsapp_message_logs WHERE wa_message_id = ?').get(waMessageId);
  if (!existing) return false;

  const currentRank = STATUS_RANK[existing.status] || 0;
  const incomingRank = STATUS_RANK[incomingStatus] || 0;

  // Never downgrade read -> delivered -> sent; allow 'failed' only if not already delivered/read
  if (incomingStatus === 'failed' && currentRank >= STATUS_RANK.delivered) return false;
  if (incomingStatus !== 'failed' && incomingRank < currentRank) return false;

  let errorCode = null;
  let errorMessage = null;
  if (incomingStatus === 'failed' && Array.isArray(statusEvent.errors) && statusEvent.errors[0]) {
    const errObj = statusEvent.errors[0];
    errorCode = errObj.code !== undefined ? String(errObj.code) : 'WEBHOOK_FAILED';
    const hint = META_ERROR_HINTS[Number(errObj.code)] || '';
    const msg = errObj.message || errObj.title || 'Delivery failed via WhatsApp webhook';
    errorMessage = redactSecrets(hint ? `${msg} (${hint})` : msg);
  }

  db.prepare(`
    UPDATE whatsapp_message_logs
    SET status = ?,
        error_code = COALESCE(?, error_code),
        error_message = COALESCE(?, error_message),
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(incomingStatus, errorCode, errorMessage, existing.id);

  return true;
}

module.exports = {
  normalizeWhatsAppPhone,
  maskPhone,
  redactSecrets,
  cleanTemplateParam,
  getEffectiveWhatsAppConfig,
  getSafeAdminConfigView,
  getDeliveryStats,
  sendIdempotentMessage,
  sendOrderPaidNotifications,
  retryFailedOrderMessage,
  sendTestMessage,
  applyWebhookStatusUpdate,
  _setTestHooks,
  _resetTestHooks
};
