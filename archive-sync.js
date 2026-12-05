(function () {
  const STORAGE_KEY = "sj_archive_items_v1";
  const SYNC_USER_KEY = "sj_sync_user_key_v1";
  const CFG_URL_KEY = "sj_sb_url_v1";
  const CFG_ANON_KEY = "sj_sb_anon_v1";

  function getOrCreateUserKey() {
    let k = localStorage.getItem(SYNC_USER_KEY);
    if (!k) {
      k = "sj_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now().toString(36);
      localStorage.setItem(SYNC_USER_KEY, k);
    }
    return k;
  }

  function detectSupabaseConfig() {
    const winUrl = window.SUPABASE_URL || window.supabaseUrl || window.CONFIG?.SUPABASE_URL || "";
    const winKey = window.SUPABASE_ANON_KEY || window.supabaseAnonKey || window.CONFIG?.SUPABASE_ANON_KEY || "";
    return {
      url: (winUrl || localStorage.getItem(CFG_URL_KEY) || "").trim().replace(/\/+$/, ""),
      anonKey: (winKey || localStorage.getItem(CFG_ANON_KEY) || "").trim(),
    };
  }

  function saveLocalArchives(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 40)));
    } catch (_) {}
  }

  function loadLocalArchives() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function buildArchiveRecord({ mode, target, content, files, result }) {
    const fileNames = Array.isArray(files)
      ? files.map((f) => String(f?.name || "file")).filter(Boolean)
      : [];
    const preview = String(content || "").trim().slice(0, 240);
    const judge = result?.judgeName || result?.orchestrator?.name || "مجلس الكود";
    const firstErr = Array.isArray(result?.verdict?.confirmed_errors)
      ? result.verdict.confirmed_errors[0] || ""
      : "";
    const title =
      fileNames[0] ||
      (preview ? preview.split("\n")[0].slice(0, 50) : "") ||
      `${mode === "question" ? "سؤال" : "فحص"} (${judge})`;

    return {
      id: crypto?.randomUUID ? crypto.randomUUID() : String(Date.now()) + "_" + Math.random().toString(36).slice(2, 7),
      user_key: getOrCreateUserKey(),
      title,
      mode: mode === "question" ? "question" : "code",
      target: String(target || "all"),
      prompt_preview: preview,
      file_names: fileNames,
      verdict: {
        confirmed_errors: Array.isArray(result?.verdict?.confirmed_errors) ? result.verdict.confirmed_errors.slice(0, 25) : [],
        additional_notes: Array.isArray(result?.verdict?.additional_notes) ? result.verdict.additional_notes.slice(0, 25) : [],
        clean_code: String(result?.verdict?.clean_code || "").slice(0, 12000),
        detailed_report: String(result?.finalAudit?.note || result?.orchestrator?.summary || firstErr || ""),
      },
      members_summary: Array.isArray(result?.members)
        ? result.members.map((m) => ({
            name: m.name,
            participated: Boolean(m.participated),
            durationMs: Number(m.durationMs || 0),
          }))
        : [],
      created_at: new Date().toISOString(),
    };
  }

  async function pushToSupabase(record) {
    const cfg = detectSupabaseConfig();
    if (!cfg.url || !cfg.anonKey) return false;
    try {
      const res = await fetch(`${cfg.url}/rest/v1/smart_judge_archives`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: cfg.anonKey,
          Authorization: `Bearer ${cfg.anonKey}`,
          Prefer: "return=representation",
        },
        body: JSON.stringify(record),
      });
      if (!res.ok) return false;
      const rows = await res.json();
      return Array.isArray(rows) && rows[0] ? rows[0] : true;
    } catch (_) {
      return false;
    }
  }

  async function pullFromSupabase() {
    const cfg = detectSupabaseConfig();
    const userKey = getOrCreateUserKey();
    if (!cfg.url || !cfg.anonKey) return null;
    try {
      const url = `${cfg.url}/rest/v1/smart_judge_archives?user_key=eq.${encodeURIComponent(userKey)}&order=created_at.desc&limit=30`;
      const res = await fetch(url, {
        headers: {
          apikey: cfg.anonKey,
          Authorization: `Bearer ${cfg.anonKey}`,
        },
      });
      if (!res.ok) return null;
      const rows = await res.json();
      return Array.isArray(rows) ? rows : null;
    } catch (_) {
      return null;
    }
  }

  async function deleteFromSupabase(id) {
    const cfg = detectSupabaseConfig();
    if (!cfg.url || !cfg.anonKey || !id) return false;
    try {
      const res = await fetch(
        `${cfg.url}/rest/v1/smart_judge_archives?id=eq.${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: {
            apikey: cfg.anonKey,
            Authorization: `Bearer ${cfg.anonKey}`,
          },
        }
      );
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  window.SmartJudgeArchive = {
    getUserKey: getOrCreateUserKey,
    setUserKey(newKey) {
      const clean = String(newKey || "").trim();
      if (clean) localStorage.setItem(SYNC_USER_KEY, clean);
    },
    setSupabaseConfig(url, anonKey) {
      if (url) localStorage.setItem(CFG_URL_KEY, String(url).trim().replace(/\/+$/, ""));
      if (anonKey) localStorage.setItem(CFG_ANON_KEY, String(anonKey).trim());
    },
    getSupabaseConfig: detectSupabaseConfig,
    listLocal: loadLocalArchives,

    async saveSession(payload) {
      const record = buildArchiveRecord(payload);
      const current = loadLocalArchives().filter((x) => x.id !== record.id);
      current.unshift(record);
      saveLocalArchives(current);

      const synced = await pushToSupabase(record);
      if (synced && typeof synced === "object" && synced.id) {
        const updated = [synced, ...current.filter((x) => x.id !== record.id)];
        saveLocalArchives(updated);
        return synced;
      }
      return record;
    },

    async syncNow() {
      const cloudRows = await pullFromSupabase();
      if (cloudRows) {
        saveLocalArchives(cloudRows);
        return cloudRows;
      }
      return loadLocalArchives();
    },

    async removeSession(id) {
      const remaining = loadLocalArchives().filter((x) => x.id !== id);
      saveLocalArchives(remaining);
      await deleteFromSupabase(id);
      return remaining;
    },

    exportSessionAsMarkdown(item) {
      const lines = [
        `# ${item.title || "جلسة Smart Judge"}`,
        `- التاريخ: ${item.created_at || ""}`,
        `- النمط: ${item.mode || "code"} | المسار: ${item.target || "all"}`,
        item.file_names?.length ? `- الملفات: ${item.file_names.join(", ")}` : "",
        item.prompt_preview ? `\n## النص / السؤال\n\`\`\`\n${item.prompt_preview}\n\`\`\`` : "",
        `\n## الأخطاء المؤكدة والحقائق`,
        ...(item.verdict?.confirmed_errors?.length ? item.verdict.confirmed_errors.map((e) => `- ${e}`) : ["- لا توجد أخطاء مؤكدة."]),
        `\n## ملاحظات التحسين والأمان`,
        ...(item.verdict?.additional_notes?.length ? item.verdict.additional_notes.map((n) => `- ${n}`) : ["- لا توجد ملاحظات إضافية."]),
        item.verdict?.clean_code ? `\n## الكود المصحح\n\`\`\`\n${item.verdict.clean_code}\n\`\`\`` : "",
      ].filter(Boolean);
      return lines.join("\n");
    },
  };
})();
