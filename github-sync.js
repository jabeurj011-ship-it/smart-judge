(() => {
  'use strict';

  var GH_CONFIG_KEY = 'smart_judge_github_config_v1';
  var GH_LAST_SYNC_KEY = 'smart_judge_github_last_sync_v1';

  function safeReadJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function safeWriteJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (_) {
      return false;
    }
  }

  function toBase64Utf8(text) {
    try {
      var bytes = new TextEncoder().encode(String(text || ''));
      var bin = '';
      for (var i = 0; i < bytes.length; i += 1) {
        bin += String.fromCharCode(bytes[i]);
      }
      return btoa(bin);
    } catch (_) {
      return '';
    }
  }

  function getGitHubConfig() {
    var stored = safeReadJson(GH_CONFIG_KEY, null);
    if (stored && typeof stored === 'object') {
      return stored;
    }
    try {
      if (window.ProjectConnectors && typeof window.ProjectConnectors.loadConfig === 'function') {
        var cfg = window.ProjectConnectors.loadConfig() || {};
        return {
          owner: cfg.ghOwner || cfg.owner || '',
          repo: cfg.ghRepo || cfg.repo || '',
          branch: cfg.ghBranch || cfg.branch || 'main',
          token: cfg.ghToken || cfg.token || ''
        };
      }
    } catch (_) {}
    return {
      owner: '',
      repo: '',
      branch: 'main',
      token: ''
    };
  }

  function saveGitHubConfig(cfg) {
    var current = getGitHubConfig();
    var next = {
      owner: String((cfg && cfg.owner) || current.owner || '').trim(),
      repo: String((cfg && cfg.repo) || current.repo || '').trim(),
      branch: String((cfg && cfg.branch) || current.branch || 'main').trim() || 'main',
      token: String((cfg && cfg.token) || current.token || '').trim()
    };
    safeWriteJson(GH_CONFIG_KEY, next);
    return next;
  }

  async function getFileSha(cfg, filePath) {
    var cleanPath = String(filePath || '').replace(/^\/+/, '');
    var url = 'https://api.github.com/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo) + '/contents/' + cleanPath + '?ref=' + encodeURIComponent(cfg.branch || 'main');
    var res = await fetch(url, {
      headers: {
        Authorization: 'Bearer ' + cfg.token,
        Accept: 'application/vnd.github+json'
      }
    });
    if (!res.ok) return null;
    var data = await res.json();
    return data && data.sha ? data.sha : null;
  }

  async function pushFileToGitHub(filePath, content, commitMessage) {
    var cfg = getGitHubConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      return {
        ok: false,
        error: 'missing-github-config',
        message: 'يرجى ضبط owner و repo و token في إعدادات GitHub أولاً.'
      };
    }

    var cleanPath = String(filePath || '').replace(/^\/+/, '').trim();
    if (!cleanPath) {
      return {
        ok: false,
        error: 'missing-file-path',
        message: 'مسار الملف مطلوب للرفع إلى GitHub.'
      };
    }

    var encoded = toBase64Utf8(content);
    if (!encoded) {
      return {
        ok: false,
        error: 'encoding-failed',
        message: 'تعذر ترميز محتوى الملف بصيغة Base64.'
      };
    }

    try {
      var sha = await getFileSha(cfg, cleanPath);
      var apiUrl = 'https://api.github.com/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo) + '/contents/' + cleanPath;
      var payload = {
        message: String(commitMessage || ('Update ' + cleanPath + ' via Smart Judge')).trim(),
        content: encoded,
        branch: cfg.branch || 'main'
      };
      if (sha) {
        payload.sha = sha;
      }

      var res = await fetch(apiUrl, {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + cfg.token,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      var json = null;
      try {
        json = await res.json();
      } catch (_) {}

      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: 'github-api-error',
          message: (json && json.message) ? json.message : ('فشل الرفع إلى GitHub برمز ' + res.status)
        };
      }

      var record = {
        path: cleanPath,
        branch: cfg.branch || 'main',
        syncedAt: new Date().toISOString(),
        commitSha: (json && json.commit && json.commit.sha) ? json.commit.sha : ''
      };
      safeWriteJson(GH_LAST_SYNC_KEY, record);

      return {
        ok: true,
        record: record
      };
    } catch (err) {
      return {
        ok: false,
        error: 'network-error',
        message: (err && err.message) ? err.message : 'تعذر الاتصال بواجهة GitHub API.'
      };
    }
  }

  window.SmartJudgeGitHub = {
    getGitHubConfig: getGitHubConfig,
    saveGitHubConfig: saveGitHubConfig,
    pushFileToGitHub: pushFileToGitHub
  };
})();