(() => {
  'use strict';

  var STORAGE_KEY = 'smart_judge_history_v1';
  var FOLDERS_KEY = 'smart_judge_archive_folders_v1';
  var SYNC_META_KEY = 'smart_judge_archive_sync_meta_v1';

  function safeReadArray(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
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

  function exportSessionAsMarkdown(session) {
    var item = session && typeof session === 'object' ? session : {};
    var title = String(item.title || 'جلسة Smart Judge').trim();
    var folder = String(item.folder || 'مشروع Smart Judge').trim();
    var time = String(item.time || new Date().toLocaleString('ar-TN')).trim();
    var summary = String(item.summary || '').trim();
    var cleanCode = String(item.cleanCode || '').trim();
    var nl = String.fromCharCode(10);
    var fence = String.fromCharCode(96, 96, 96);

    var parts = [
      '# ' + title,
      '',
      '- **الدفتر:** ' + folder,
      '- **التاريخ:** ' + time,
      ''
    ];

    if (summary) {
      parts.push('## الملخص والتقرير', '', summary, '');
    }

    if (cleanCode) {
      parts.push('## النسخة النظيفة المعتمدة', '', fence + 'javascript', cleanCode, fence, '');
    }

    return parts.join(nl).trim() + nl;
  }

  function getConnectorConfig() {
    try {
      if (window.ProjectConnectors && typeof window.ProjectConnectors.loadConfig === 'function') {
        return window.ProjectConnectors.loadConfig();
      }
    } catch (_) {}
    return {};
  }

  async function syncNow() {
    var history = safeReadArray(STORAGE_KEY);
    var folders = safeReadArray(FOLDERS_KEY);
    var meta = {
      lastSyncAt: new Date().toISOString(),
      localCount: history.length,
      customFoldersCount: folders.length,
      cloudStatus: 'local-ready'
    };

    var cfg = getConnectorConfig();
    if (cfg && cfg.sbUrl && cfg.sbAnonKey) {
      var baseUrl = String(cfg.sbUrl).replace(/\/+$/, '');
      var endpoint = baseUrl + '/rest/v1/smart_judge_sessions?select=id,title,created_at&limit=20';
      try {
        var res = await fetch(endpoint, {
          headers: {
            apikey: cfg.sbAnonKey,
            Authorization: 'Bearer ' + cfg.sbAnonKey
          }
        });
        if (res.ok) {
          var remoteRows = await res.json();
          meta.cloudStatus = 'supabase-connected';
          meta.remoteCount = Array.isArray(remoteRows) ? remoteRows.length : 0;
        } else {
          meta.cloudStatus = 'supabase-http-' + res.status;
        }
      } catch (err) {
        meta.cloudStatus = 'local-fallback';
        meta.cloudNote = err && err.message ? err.message : 'تعذر الوصول السحابي';
      }
    }

    safeWriteJson(SYNC_META_KEY, meta);
    return {
      ok: true,
      meta: meta,
      count: history.length
    };
  }

  window.SmartJudgeArchive = {
    exportSessionAsMarkdown: exportSessionAsMarkdown,
    syncNow: syncNow
  };
})();