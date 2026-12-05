(() => {
  'use strict';

  const DEFAULT_PROXY_URL = 'https://tlgfwkbsgaiyylhhmywv.supabase.co/functions/v1/council-proxy';
  const DEFAULT_WEBHOOK_URL = 'https://tlgfwkbsgaiyylhhmywv.supabase.co/functions/v1/social-webhook';

  function getEndpoints() {
    const cfg = window.SMART_JUDGE_CONFIG || {};
    return {
      proxyUrl: cfg.councilProxyUrl || DEFAULT_PROXY_URL,
      webhookUrl: cfg.socialWebhookUrl || DEFAULT_WEBHOOK_URL
    };
  }

  async function runCouncilQuery({ prompt, providers, fileContext }) {
    const { proxyUrl } = getEndpoints();
    try {
      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, providers, fileContext })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || `HTTP ${res.status}`,
          responses: Array.isArray(data.responses) ? data.responses : []
        };
      }
      return {
        ok: true,
        unified: data.unified || '',
        responses: Array.isArray(data.responses) ? data.responses : []
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : 'تعذر الاتصال بخادم council-proxy',
        responses: []
      };
    }
  }

  async function testSocialWebhook({ sender, message }) {
    const { webhookUrl } = getEndpoints();
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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