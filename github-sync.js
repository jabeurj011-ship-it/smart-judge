/**
 * github-sync.js
 * وحدة مزامنة الملفات مع GitHub لتطبيق Smart Judge
 * المستودع الافتراضي: jabeurj011-ship-it/smart-judge (الفرع: main)
 */

(() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    owner: 'jabeurj011-ship-it',
    repo: 'smart-judge',
    branch: 'main',
    defaultPath: 'index.html',
    storageKey: 'smart_judge_github_sync'
  });

  function cleanText(val) {
    return String(val ?? '').trim();
  }

  function sanitizeName(name) {
    const cleaned = cleanText(name).replace(/[\\/:*?"<>|]/g, '_');
    return cleaned || 'index.html';
  }

  function readStoredConfig() {
    try {
      const raw = localStorage.getItem(DEFAULTS.storageKey);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function writeStoredConfig(cfg) {
    try {
      localStorage.setItem(DEFAULTS.storageKey, JSON.stringify(cfg));
      if (cfg.token) {
        localStorage.setItem('github_token', cfg.token);
        localStorage.setItem('smart_judge_token', cfg.token);
      }
    } catch (err) {
      console.warn('[SmartJudge GitHub Sync] تعذر حفظ الإعدادات في localStorage:', err);
    }
  }

  function findSyncModal() {
    const selectors = [
      '.github-sync-modal',
      '#githubSyncModal',
      '[data-sync-modal="github"]',
      '[data-modal="github-sync"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }

    const headings = [...document.querySelectorAll('h1, h2, h3, h4, div, span')];
    for (const h of headings) {
      if ((h.textContent || '').includes('مزامنة الملفات مع GitHub')) {
        const container = h.closest('.modal, .dialog, .popup, [role="dialog"]') || h.parentElement?.parentElement;
        if (container) return container;
      }
    }
    return document;
  }

  function getSyncConfig() {
    const scope = findSyncModal();
    const inputs = [...scope.querySelectorAll('input, textarea')];
    const stored = readStoredConfig();

    const matchField = (keywords) => {
      for (const el of inputs) {
        if (el.type === 'password') continue;
        const meta = `${el.id || ''} ${el.name || ''} ${el.placeholder || ''} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
        if (keywords.some((k) => meta.includes(k.toLowerCase()))) {
          const val = cleanText(el.value);
          if (val) return val;
        }
      }
      return '';
    };

    const owner =
      matchField(['owner', 'المالك', 'jabeurj011']) ||
      cleanText(stored.owner) ||
      DEFAULTS.owner;

    const repo =
      matchField(['repo', 'المستودع', 'smart-judge']) ||
      cleanText(stored.repo) ||
      DEFAULTS.repo;

    const branch =
      matchField(['branch', 'الفرع', 'main']) ||
      cleanText(stored.branch) ||
      DEFAULTS.branch;

    const filePath =
      matchField(['path', 'file', 'index.html', 'مسار', 'ملف']) ||
      cleanText(stored.filePath) ||
      DEFAULTS.defaultPath;

    const commitMessage =
      matchField(['message', 'commit', 'التحديث', 'رسالة']) ||
      cleanText(stored.commitMessage) ||
      `Update ${filePath} via Smart Judge`;

    const tokenInput = inputs.find(
      (el) => el.type === 'password' || /token|توكن/i.test(`${el.id || ''} ${el.name || ''} ${el.placeholder || ''}`)
    );

    const token =
      cleanText(tokenInput?.value) ||
      cleanText(stored.token) ||
      cleanText(localStorage.getItem('github_token')) ||
      cleanText(localStorage.getItem('smart_judge_token'));

    const config = { owner, repo, branch, filePath, commitMessage, token };
    writeStoredConfig(config);
    return config;
  }

  function getApprovedContent() {
    const globalSources = [
      window.approvedCode,
      window.approvedFileContent,
      window.smartJudgeApprovedContent,
      window.lastApprovedCode,
      window.lastSilentRunResult?.content,
      window.lastSilentRunResult?.code,
      window.currentApprovedFile?.content,
      window.currentApprovedFile?.code
    ];

    for (const src of globalSources) {
      if (typeof src === 'string' && src.trim().length > 0) {
        return src;
      }
    }

    const domSelectors = [
      '[data-approved-code]',
      '[data-approved-content]',
      '.approved-code pre',
      '.approved-code code',
      '.approved-code textarea',
      '.silent-approved pre',
      '.silent-approved code',
      'textarea.approved-output',
      'pre code',
      'pre'
    ];

    for (const sel of domSelectors) {
      const elements = [...document.querySelectorAll(sel)];
      for (let i = elements.length - 1; i >= 0; i--) {
        const el = elements[i];
        const raw = typeof el.value === 'string' ? el.value : (el.textContent ?? '');
        const trimmed = raw.trim();
        if (
          trimmed.includes('<!DOCTYPE') ||
          trimmed.includes('<html') ||
          trimmed.includes('<head') ||
          trimmed.includes('<body') ||
          raw.split('\n').length >= 25
        ) {
          return raw;
        }
      }
    }

    return '';
  }

  function notifyUser(message, isError = false) {
    if (isError) {
      console.error('[SmartJudge GitHub Sync]', message);
    } else {
      console.log('[SmartJudge GitHub Sync]', message);
    }

    let toast = document.getElementById('sjGithubSyncToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'sjGithubSyncToast';
      toast.setAttribute('role', 'status');
      toast.style.cssText = [
        'position:fixed',
        'bottom:18px',
        'left:14px',
        'right:14px',
        'z-index:999999',
        'padding:12px 14px',
        'border-radius:10px',
        'font-size:13px',
        'font-weight:600',
        'line-height:1.5',
        'text-align:center',
        'box-shadow:0 8px 24px rgba(0,0,0,0.25)',
        'font-family:system-ui,-apple-system,sans-serif',
        'transition:opacity 0.2s ease'
      ].join(';');
      document.body.appendChild(toast);
    }

    toast.textContent = message;
    toast.style.background = isError ? '#991b1b' : '#14532d';
    toast.style.color = '#ffffff';
    toast.style.display = 'block';
    toast.style.opacity = '1';

    clearTimeout(toast._hideTimer);
    toast._hideTimer = setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => {
        toast.style.display = 'none';
      }, 220);
    }, 6500);
  }

  function downloadForInspection() {
    const content = getApprovedContent();
    if (!content) {
      notifyUser(
        'تعذر العثور على نص النسخة المعتمدة في الصفحة؛ افتح عرض الكود المعتمد أو انسخه يدوياً.',
        true
      );
      return false;
    }

    const cfg = getSyncConfig();
    const baseName = sanitizeName((cfg.filePath.split('/').pop() || 'index.html'));
    const mimeType = baseName.endsWith('.js')
      ? 'application/javascript;charset=utf-8'
      : baseName.endsWith('.css')
        ? 'text/css;charset=utf-8'
        : 'text/html;charset=utf-8';

    const blob = new Blob([content], { type: mimeType });
    const blobUrl = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = baseName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
    notifyUser(`تم بدء تنزيل الملف (${baseName}) للفحص.`);
    return true;
  }

  function encodeUtf8ToBase64(text) {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(text);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }

  function buildContentsApiUrl(owner, repo, filePath, branch = '') {
    const encodedPath = cleanText(filePath)
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map(encodeURIComponent)
      .join('/');

    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`;
    return branch ? `${base}?ref=${encodeURIComponent(branch)}` : base;
  }

  async function fetchCurrentFileSha(owner, repo, filePath, branch, token) {
    const url = buildContentsApiUrl(owner, repo, filePath, branch);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });

    if (res.status === 404) {
      return null;
    }

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.message || `تعذر التحقق من الملف الحالي (HTTP ${res.status})`);
    }

    const data = await res.json();
    return data && typeof data.sha === 'string' ? data.sha : null;
  }

  async function uploadApprovedFile(triggerBtn) {
    const cfg = getSyncConfig();
    const content = getApprovedContent();

    if (!cfg.owner || !cfg.repo || !cfg.branch) {
      notifyUser('يرجى التأكد من تعبئة المالك والمستودع والفرع بشكل صحيح.', true);
      return false;
    }

    if (!cfg.token) {
      notifyUser('رمز GitHub غير موجود. ألصق الرمز في الخانة ثم اضغط حفظ الإعدادات.', true);
      return false;
    }

    if (!content) {
      notifyUser('نص النسخة المعتمدة غير متوفر للقراءة؛ تأكد من وجود النسخة المعتمدة في الصفحة.', true);
      return false;
    }

    const originalLabel = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = 'جارٍ الرفع...';
    }

    try {
      const existingSha = await fetchCurrentFileSha(
        cfg.owner,
        cfg.repo,
        cfg.filePath,
        cfg.branch,
        cfg.token
      );

      const putUrl = buildContentsApiUrl(cfg.owner, cfg.repo, cfg.filePath);
      const payload = {
        message: cfg.commitMessage,
        content: encodeUtf8ToBase64(content),
        branch: cfg.branch
      };

      if (existingSha) {
        payload.sha = existingSha;
      }

      const response = await fetch(putUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28'
        },
        body: JSON.stringify(payload)
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.message || `فشل رفع الملف إلى GitHub (HTTP ${response.status})`);
      }

      notifyUser(`تم رفع ${cfg.filePath} بنجاح إلى ${cfg.owner}/${cfg.repo} على الفرع ${cfg.branch}.`);
      return true;
    } catch (err) {
      notifyUser(`خطأ أثناء الرفع: ${err.message}`, true);
      return false;
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = originalLabel || 'رفع النسخة المعتمدة';
      }
    }
  }

  function bindSyncButtons() {
    document.addEventListener(
      'click',
      (event) => {
        const clickable = event.target.closest('button, [role="button"], a');
        if (!clickable) return;

        const text = (clickable.textContent || '').trim();
        if (text.includes('تنزيل للفحص')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          downloadForInspection();
        } else if (text.includes('رفع النسخة المعتمدة')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          uploadApprovedFile(clickable);
        }
      },
      true
    );
  }

  bindSyncButtons();

  window.githubSync = {
    version: '1.0.0',
    ready: true,
    getSyncConfig,
    getApprovedContent,
    downloadForInspection,
    uploadApprovedFile
  };
})();
