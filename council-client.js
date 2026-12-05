(() => {
  'use strict';

  const DEFAULT_PROXY_URL = 'https://fbiilkvgtcmuflvhcaxr.supabase.co/functions/v1/council-proxy';
  const DEFAULT_WEBHOOK_URL = 'https://fbiilkvgtcmuflvhcaxr.supabase.co/functions/v1/social-webhook';

  function getEndpoints() {
    const cfg = window.SMART_JUDGE_CONFIG || window.APP_CONFIG || {};
    const savedProxy =
      localStorage.getItem('code_council_endpoint_v1') ||
      localStorage.getItem('smart_judge_proxy_url') ||
      localStorage.getItem('council_proxy_url') ||
      '';

    const validSaved =
      savedProxy && !savedProxy.includes('tlgfwkbsgaiyylhhmywv') ? savedProxy : '';

    const proxyUrl = (
      validSaved ||
      cfg.councilProxyUrl ||
      cfg.DEFAULT_ENDPOINT ||
      cfg.PROXY_URL ||
      DEFAULT_PROXY_URL
    ).trim();

    let webhookUrl = (cfg.socialWebhookUrl || cfg.WEBHOOK_URL || '').trim();
    if (!webhookUrl) {
      webhookUrl = proxyUrl.includes('/council-proxy')
        ? proxyUrl.replace('/council-proxy', '/social-webhook')
        : DEFAULT_WEBHOOK_URL;
    }

    const anonKey =
      cfg.supabaseAnonKey ||
      cfg.SUPABASE_ANON_KEY ||
      cfg.anonKey ||
      window.SUPABASE_ANON_KEY ||
      '';

    return { proxyUrl, webhookUrl, anonKey };
  }

  function buildHeaders(anonKey) {
    const headers = { 'Content-Type': 'application/json' };
    if (anonKey) {
      headers.apikey = anonKey;
      headers.Authorization = `Bearer ${anonKey}`;
    }
    return headers;
  }

  async function runCouncilQuery({ prompt, providers, fileContext, files, mode }) {
    const { proxyUrl, anonKey } = getEndpoints();
    const looksLikeCode =
      (files && files.length > 0) ||
      /[{};=<>]/.test(prompt || '') ||
      /\b(function|const|let|var|import|class|html|css|sql)\b/i.test(prompt || '');

    const payload = {
      mode: mode || (looksLikeCode ? 'code' : 'question'),
      content: prompt || '',
      files: Array.isArray(files) ? files : [],
      target: 'all',
      providers: Array.isArray(providers) ? providers : []
    };

    try {
      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: buildHeaders(anonKey),
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || data.message || `HTTP ${res.status}`,
          responses: [],
          crossExam: null
        };
      }

      const members = Array.isArray(data.members) ? data.members : [];
      const responses = members.map((m) => ({
        provider: m.name || 'نموذج',
        ok: Boolean(m.participated),
        text: m.report || '',
        error: m.reason || '',
        durationMs: m.durationMs || 0
      }));

      const verdict = data.verdict || {};
      const parts = [];
      if (data.judgeName) parts.push(`القاضي: ${data.judgeName}`);
      if (Array.isArray(verdict.confirmed_errors) && verdict.confirmed_errors.length) {
        parts.push('الحقائق / الأخطاء المؤكدة:\n• ' + verdict.confirmed_errors.join('\n• '));
      }
      if (Array.isArray(verdict.additional_notes) && verdict.additional_notes.length) {
        parts.push('ملاحظات إضافية:\n• ' + verdict.additional_notes.join('\n• '));
      }
      if (verdict.clean_code) {
        parts.push('النسخة المصححة:\n' + verdict.clean_code);
      }

      return {
        ok: true,
        unified: parts.join('\n\n') || data.unified || '',
        responses,
        crossExam: data.crossExam || null,
        raw: data
      };
    } catch (err) {
      return {
        ok: false,
        error: `تعذر الاتصال بـ (${proxyUrl}): ${err && err.message ? err.message : 'Failed to fetch'}`,
        responses: [],
        crossExam: null
      };
    }
  }

  async function testSocialWebhook({ sender, message }) {
    const { webhookUrl, anonKey } = getEndpoints();
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: buildHeaders(anonKey),
        body: JSON.stringify({ sender, message })
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, data };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'تعذر الوصول إلى social-webhook' };
    }
  }

  window.CouncilClient = {
    getEndpoints,
    runCouncilQuery,
    testSocialWebhook
  };
})();