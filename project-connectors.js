(() => {
  'use strict';

  const STORAGE_KEY = 'smart_judge_project_connectors_v1';
  const CODE_EXTS = [
    '.js', '.ts', '.tsx', '.jsx', '.html', '.css',
    '.json', '.sql', '.md', '.txt', '.py', '.sh', '.yml', '.yaml'
  ];

  function loadConnectorsConfig() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        sbUrl: String(parsed.sbUrl || '').trim(),
        sbAnonKey: String(parsed.sbAnonKey || '').trim(),
        sbBucket: String(parsed.sbBucket || '').trim(),
        sbTables: String(parsed.sbTables || 'auto_rules,inbox_messages').trim(),
        ghFolderPrefix: String(parsed.ghFolderPrefix || '').trim()
      };
    } catch (_) {
      return {
        sbUrl: '',
        sbAnonKey: '',
        sbBucket: '',
        sbTables: 'auto_rules,inbox_messages',
        ghFolderPrefix: ''
      };
    }
  }

  function saveConnectorsConfig(cfg) {
    const clean = {
      sbUrl: String(cfg?.sbUrl || '').trim().replace(/\/+$/, ''),
      sbAnonKey: String(cfg?.sbAnonKey || '').trim(),
      sbBucket: String(cfg?.sbBucket || '').trim(),
      sbTables: String(cfg?.sbTables || '').trim(),
      ghFolderPrefix: String(cfg?.ghFolderPrefix || '').trim().replace(/^\/+|\/+$/g, '')
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch (_) {}
    return clean;
  }

  function isCodeOrTextFile(path) {
    const low = String(path || '').toLowerCase();
    return CODE_EXTS.some((ext) => low.endsWith(ext));
  }

  async function listRepoFilesFromGitHub(ghCfg, folderPrefix = '') {
    const owner = String(ghCfg?.owner || '').trim();
    const repo = String(ghCfg?.repo || '').trim();
    const branch = String(ghCfg?.branch || 'main').trim() || 'main';
    const token = String(ghCfg?.token || '').trim();

    if (!owner || !repo) {
      return { ok: false, error: 'أدخل اسم المالك والمستودع في إعدادات GitHub أولاً.' };
    }

    const headers = { Accept: 'application/vnd.github+json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`;
    const treeRes = await fetch(treeUrl, { headers });
    if (!treeRes.ok) {
      return { ok: false, error: `تعذر الدخول إلى المستودع (${treeRes.status}).` };
    }

    const treeJson = await treeRes.json();
    const cleanPrefix = String(folderPrefix || '').trim().replace(/^\/+|\/+$/g, '');
    const files = (Array.isArray(treeJson.tree) ? treeJson.tree : [])
      .filter((item) => item && item.type === 'blob' && isCodeOrTextFile(item.path))
      .filter((item) => !cleanPrefix || String(item.path).startsWith(cleanPrefix + '/') || item.path === cleanPrefix)
      .map((item) => ({
        path: item.path,
        size: Number(item.size || 0)
      }));

    return {
      ok: true,
      source: `${owner}/${repo}@${branch}`,
      files
    };
  }

  async function pullRepoTreeFromGitHub(ghCfg, folderPrefix = '', selectedPaths = null) {
    const owner = String(ghCfg?.owner || '').trim();
    const repo = String(ghCfg?.repo || '').trim();
    const branch = String(ghCfg?.branch || 'main').trim() || 'main';
    const token = String(ghCfg?.token || '').trim();

    const listing = await listRepoFilesFromGitHub(ghCfg, folderPrefix);
    if (!listing.ok) return listing;

    const allowedSet = Array.isArray(selectedPaths) && selectedPaths.length
      ? new Set(selectedPaths)
      : null;

    const targets = listing.files
      .filter((f) => !allowedSet || allowedSet.has(f.path))
      .slice(0, 20);

    if (!targets.length) {
      return { ok: false, error: 'لا توجد ملفات مطابقة للسحب والفحص.' };
    }

    const pulledFiles = [];
    for (const item of targets) {
      try {
        const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${item.path}`;
        const headers = {};
        if (token) headers.Authorization = `Bearer ${token}`;
        const r = await fetch(rawUrl, { headers });
        if (r.ok) {
          const text = await r.text();
          if (text.length <= 28000) {
            pulledFiles.push({ name: item.path, content: text });
          }
        }
      } catch (_) {}
    }

    if (!pulledFiles.length) {
      return { ok: false, error: 'تعذر قراءة محتوى الملفات من المستودع.' };
    }

    return {
      ok: true,
      source: `GitHub (${owner}/${repo}@${branch})`,
      files: pulledFiles
    };
  }

  async function pullFromSupabaseConnector(sbCfg) {
    const url = String(sbCfg?.sbUrl || '').trim().replace(/\/+$/, '');
    const anonKey = String(sbCfg?.sbAnonKey || '').trim();
    const bucket = String(sbCfg?.sbBucket || '').trim();
    const tables = String(sbCfg?.sbTables || '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 5);

    if (!url || !anonKey) {
      return { ok: false, error: 'أدخل Supabase Project URL و Anon Key لمنح Smart Judge صلاحية الوصول.' };
    }

    const headers = {
      apikey: anonKey,
      Authorization: `Bearer ${anonKey}`,
      'Content-Type': 'application/json'
    };

    const collectedFiles = [];
    const schemaSummary = [];

    if (bucket) {
      try {
        const listRes = await fetch(`${url}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ prefix: '', limit: 20 })
        });
        if (listRes.ok) {
          const objects = await listRes.json();
          const targets = (Array.isArray(objects) ? objects : [])
            .filter((o) => o && o.name && isCodeOrTextFile(o.name))
            .slice(0, 12);

          for (const obj of targets) {
            try {
              const fileRes = await fetch(
                `${url}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodeURIComponent(obj.name)}`,
                { headers: anonKey ? { apikey: anonKey } : {} }
              );
              if (fileRes.ok) {
                const txt = await fileRes.text();
                collectedFiles.push({
                  name: `supabase-storage/${bucket}/${obj.name}`,
                  content: txt.slice(0, 24000)
                });
              }
            } catch (_) {}
          }
          schemaSummary.push(`Storage Bucket "${bucket}": ${targets.length} ملف قابل للقراءة.`);
        } else {
          schemaSummary.push(`Storage Bucket "${bucket}": تعذر السرد (${listRes.status}).`);
        }
      } catch (e) {
        schemaSummary.push(`Storage Bucket "${bucket}": ${e && e.message ? e.message : 'خطأ اتصال'}`);
      }
    }

    for (const tbl of tables) {
      try {
        const qRes = await fetch(`${url}/rest/v1/${encodeURIComponent(tbl)}?select=*&limit=10`, {
          method: 'GET',
          headers
        });
        if (qRes.ok) {
          const rows = await qRes.json();
          const cols = Array.isArray(rows) && rows.length ? Object.keys(rows[0]) : [];
          schemaSummary.push(`Table "${tbl}": أعمدة [${cols.join(', ')}] • ${Array.isArray(rows) ? rows.length : 0} سجلات.`);
          collectedFiles.push({
            name: `supabase-db/${tbl}-snapshot.json`,
            content: JSON.stringify({ table: tbl, columns: cols, sampleRows: Array.isArray(rows) ? rows.slice(0, 5) : [] }, null, 2)
          });
        } else {
          schemaSummary.push(`Table "${tbl}": غير متاح أو مقيد (${qRes.status}).`);
        }
      } catch (e) {
        schemaSummary.push(`Table "${tbl}": ${e && e.message ? e.message : 'خطأ'}`);
      }
    }

    if (!collectedFiles.length && !schemaSummary.length) {
      return { ok: false, error: 'تعذر الوصول إلى أي حاوية أو جدول في Supabase.' };
    }

    return {
      ok: true,
      source: `Supabase (${url})`,
      files: collectedFiles,
      schemaNote: schemaSummary.join('\n')
    };
  }

  async function pullFromExternalUrlOrJson(sourceUrl, customHeaderKey = '', customHeaderVal = '') {
    const cleanUrl = String(sourceUrl || '').trim();
    if (!cleanUrl) {
      return { ok: false, error: 'أدخل رابط JSON أو ملف/أرشيف خارجي أولاً.' };
    }
    const headers = { Accept: 'application/json, text/plain, */*' };
    if (customHeaderKey && customHeaderVal) headers[customHeaderKey] = customHeaderVal;
    try {
      const res = await fetch(cleanUrl, { method: 'GET', headers });
      if (!res.ok) return { ok: false, error: `تعذر جلب المصدر الخارجي (${res.status}).` };
      const rawText = await res.text();
      const safeName = cleanUrl.split('/').filter(Boolean).pop()?.split('?')[0] || 'external-archive.json';
      const finalName = safeName.includes('.') ? `external/${safeName}` : `external/${safeName}.json`;
      return {
        ok: true,
        source: cleanUrl,
        files: [{ name: finalName, content: rawText.slice(0, 28000) }]
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? `تعذر الاتصال بالمصدر الخارجي: ${err.message}` : 'تعذر الاتصال بالمصدر الخارجي.'
      };
    }
  }

  function parseZipArchiveFiles(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const files = [];
    let offset = 0;

    while (offset + 30 <= bytes.length) {
      const sig = view.getUint32(offset, true);
      if (sig !== 0x04034b50) break;
      const compressionMethod = view.getUint16(offset + 8, true);
      const compSize = view.getUint32(offset + 18, true);
      const nameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const nameEnd = nameStart + nameLen;
      if (nameEnd > bytes.length) break;

      const entryName = new TextDecoder('utf-8').decode(bytes.slice(nameStart, nameEnd));
      const dataStart = nameEnd + extraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > bytes.length) break;

      if (compressionMethod === 0 && !entryName.endsWith('/') && isCodeOrTextFile(entryName)) {
        const content = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(dataStart, dataEnd));
        if (content.length <= 28000) files.push({ name: entryName, content });
      }
      offset = dataEnd;
    }

    return files;
  }

  window.ProjectConnectors = {
    loadConfig: loadConnectorsConfig,
    saveConfig: saveConnectorsConfig,
    listRepoFilesFromGitHub,
    pullRepoTreeFromGitHub,
    pullFromSupabaseConnector,
    pullFromExternalUrlOrJson,
    parseZipArchiveFiles
  };
})();
