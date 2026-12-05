(() => {
  'use strict';

  const STORAGE_KEY_CFG = 'smart_judge_github_cfg_v1';

  function loadConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CFG);
      if (!raw) {
        return {
          owner: 'jabeurj011-ship-it',
          repo: 'smart-judge',
          branch: 'main',
          token: ''
        };
      }
      const parsed = JSON.parse(raw);
      return {
        owner: String(parsed.owner || 'jabeurj011-ship-it').trim(),
        repo: String(parsed.repo || 'smart-judge').trim(),
        branch: String(parsed.branch || 'main').trim(),
        token: String(parsed.token || '').trim()
      };
    } catch (_) {
      return {
        owner: 'jabeurj011-ship-it',
        repo: 'smart-judge',
        branch: 'main',
        token: ''
      };
    }
  }

  function saveConfig(cfg) {
    const clean = {
      owner: String(cfg.owner || '').trim(),
      repo: String(cfg.repo || '').trim(),
      branch: String(cfg.branch || 'main').trim() || 'main',
      token: String(cfg.token || '').trim()
    };
    localStorage.setItem(STORAGE_KEY_CFG, JSON.stringify(clean));
    return clean;
  }

  function normalizePath(path) {
    return String(path || '')
      .trim()
      .replace(/^\/+/, '')
      .replace(/\/+/g, '/');
  }

  function toBase64Utf8(text) {
    const bytes = new TextEncoder().encode(String(text ?? ''));
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
  }

  function fromBase64Utf8(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  function buildHeaders(token) {
    const headers = {
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  async function pullFile(path, customCfg = null) {
    const cfg = customCfg || loadConfig();
    const cleanPath = normalizePath(path);
    if (!cfg.owner || !cfg.repo || !cleanPath) {
      return { ok: false, error: 'يرجى تحديد المالك والمستودع ومسار الملف.' };
    }

    const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/contents/${cleanPath.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(
      cfg.branch || 'main'
    )}`;

    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: buildHeaders(cfg.token)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: data.message || `تعذر تنزيل الملف (HTTP ${res.status})`
        };
      }
      if (Array.isArray(data)) {
        return { ok: false, error: 'المسار يشير إلى مجلد وليس ملفاً.' };
      }
      const content = data.content ? fromBase64Utf8(data.content) : '';
      return {
        ok: true,
        path: data.path || cleanPath,
        sha: data.sha || '',
        content,
        size: data.size || content.length,
        htmlUrl: data.html_url || ''
      };
    } catch (err) {
      return {
        ok: false,
        error: `خطأ شبكة أثناء التنزيل من GitHub: ${err && err.message ? err.message : 'Failed to fetch'}`
      };
    }
  }

  async function pushFile({ path, content, message, customCfg = null }) {
    const cfg = customCfg || loadConfig();
    const cleanPath = normalizePath(path);
    if (!cfg.owner || !cfg.repo || !cleanPath) {
      return { ok: false, error: 'يرجى تحديد المالك والمستودع ومسار الملف.' };
    }
    if (!cfg.token) {
      return {
        ok: false,
        error: 'مطلوب GitHub Personal Access Token (بصلاحية Contents: Read and write) للرفع المباشر.'
      };
    }

    const encodedPath = cleanPath.split('/').map(encodeURIComponent).join('/');
    const baseUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(
      cfg.repo
    )}/contents/${encodedPath}`;

    let existingSha = '';
    try {
      const checkRes = await fetch(`${baseUrl}?ref=${encodeURIComponent(cfg.branch || 'main')}`, {
        method: 'GET',
        headers: buildHeaders(cfg.token)
      });
      if (checkRes.ok) {
        const existing = await checkRes.json().catch(() => ({}));
        if (existing && existing.sha) {
          existingSha = existing.sha;
        }
      }
    } catch (_) {}

    const body = {
      message:
        String(message || '').trim() ||
        `Smart Judge v3.4: ${existingSha ? 'update' : 'create'} ${cleanPath}`,
      content: toBase64Utf8(content),
      branch: cfg.branch || 'main'
    };
    if (existingSha) {
      body.sha = existingSha;
    }

    try {
      const res = await fetch(baseUrl, {
        method: 'PUT',
        headers: buildHeaders(cfg.token),
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: data.message || `فشل الرفع إلى GitHub (HTTP ${res.status})`
        };
      }
      return {
        ok: true,
        path: data.content?.path || cleanPath,
        sha: data.content?.sha || '',
        commitSha: data.commit?.sha || '',
        htmlUrl: data.content?.html_url || ''
      };
    } catch (err) {
      return {
        ok: false,
        error: `خطأ شبكة أثناء الرفع إلى GitHub: ${err && err.message ? err.message : 'Failed to fetch'}`
      };
    }
  }

  window.GitHubSync = {
    loadConfig,
    saveConfig,
    normalizePath,
    pullFile,
    pushFile
  };
})();