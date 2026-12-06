(() => {
  'use strict';

  const STORAGE_KEY = 'smart_judge_project_connectors_v1';
  const CODE_EXTS = ['.js', '.ts', '.tsx', '.jsx', '.html', '.css', '.json', '.sql', '.md', '.txt', '.py', '.sh', '.yml', '.yaml'];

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

  async function pullRepoTreeFromGitHub(ghCfg, folderPrefix = '') {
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
      return { ok: false, error: `تعذر قراءة شجرة المستودع (${treeRes.status}).` };
    }

    const treeJson = await treeRes.json();
    const cleanPrefix = String(folderPrefix || '').trim().replace(/^\/+|\/+$/g, '');
    const blobs = (Array.isArray(treeJson.tree) ? treeJson.tree : [])
      .filter((item) => item && item.type === 'blob' && isCodeOrTextFile(item.path))
      .filter((item) => !cleanPrefix || String(item.path).startsWith(cleanPrefix + '/') || item.path === cleanPrefix)
      .slice(0, 20);

    if (!blobs.length) {
      return { ok: false, error: 'لم يتم العثور على ملفات كود أو نص قابلة للسحب في المسار المحدد.' };
    }

    const pulledFiles = [];
    for (const blob of blobs) {
      try {
        const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${blob.path}`;
        const r = await fetch(rawUrl);
        if (r.ok) {
          const text = await r.text();
          if (text.length <= 28000) {
            pulledFiles.push({ name: blob.path, content: text });
          }
        }
      } catch (_) {}
    }

    if (!pulledFiles.length) {
      return { ok: false, error: 'تعذر تنزيل محتوى الملفات من المستودع.' };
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

    // 1. Optional Storage bucket listing & file download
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
          schemaSummary.push(`Storage Bucket "${bucket}": تعذر السرد (${listRes.status} — تأكد من سياسة القراءة أو أن الحاوية عامة/مسموحة).`);
        }
      } catch (e) {
        schemaSummary.push(`Storage Bucket "${bucket}": ${e && e.message ? e.message : 'خطأ اتصال'}`);
      }
    }

    // 2. Inspect allowed tables & recent archive/records snapshot
    for (const tbl of tables) {
      try {
        const qRes = await fetch(`${url}/rest/v1/${encodeURIComponent(tbl)}?select=*&limit=10`, {
          method: 'GET',
          headers
        });
        if (qRes.ok) {
          const rows = await qRes.json();
          const cols = Array.isArray(rows) && rows.length ? Object.keys(rows[0]) : [];
          schemaSummary.push(`Table "${tbl}": أعمدة [${cols.join(', ')}] • ${Array.isArray(rows) ? rows.length : 0} سجلات عينة.`);
          collectedFiles.push({
            name: `supabase-db/${tbl}-snapshot.json`,
            content: JSON.stringify(
              {
                table: tbl,
                columns: cols,
                sampleRows: Array.isArray(rows) ? rows.slice(0, 5) : []
              },
              null,
              2
            )
          });
        } else {
          schemaSummary.push(`Table "${tbl}": غير متاح أو مقيد بسياسة RLS (${qRes.status}).`);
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

  window.ProjectConnectors = {
    loadConfig: loadConnectorsConfig,
    saveConfig: saveConnectorsConfig,
    pullRepoTreeFromGitHub,
    pullFromSupabaseConnector
  };
})();