(function () {
  const GITHUB_STORAGE_KEY = "sj_connector_github_v2";
  const SUPABASE_STORAGE_KEY = "sj_connector_supabase_v2";
  const mem = window.__sjConnectorMem || { github: {}, supabase: {}, files: {} };
  window.__sjConnectorMem = mem;

  function readStore(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function writeStore(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
      return true;
    } catch (_) {
      return false;
    }
  }

  function cleanSupabaseUrl(url) {
    const raw = (url || "").trim();
    if (!raw) return "https://fbiilkvgtc.supabase.co";
    const match = raw.match(/https:\/\/[a-z0-9-]+\.supabase\.co/i);
    return match ? match[0].replace(/\/+$/, "") : raw.replace(/\/+$/, "");
  }

  function findControl(patterns) {
    const els = Array.from(document.querySelectorAll("input, textarea, select"));
    return (
      els.find((el) => {
        const meta = `${el.id || ""} ${el.name || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""}`.toLowerCase();
        return patterns.some((p) => meta.includes(p.toLowerCase()));
      }) || null
    );
  }

  function getControls() {
    return {
      owner: findControl(["owner", "المالك", "jabeurj011"]),
      repo: findControl(["repo", "المستودع", "smart-judge"]),
      branch: findControl(["branch", "الفرع", "main"]),
      ghToken: findControl(["github token", "token", "رمز"]),
      filePath: findControl(["مسار الملف", "path", "app.js"]),
      commitMsg: findControl(["رسالة التحديث", "commit"]),
      subDir: findControl(["مجلد فرعي", "src"]),
      supaUrl: findControl(["supabase.co", "رابط", "url"]),
      supaKey: findControl(["anon", "مفتاح", "key"]),
      supaBucket: findControl(["bucket", "storage"]),
      supaTables: findControl(["auto_rules", "inbox_messages", "جداول", "tables"])
    };
  }

  function getGithubConfig() {
    const saved = { ...readStore(GITHUB_STORAGE_KEY), ...mem.github };
    const c = getControls();
    const owner = (c.owner && c.owner.value.trim()) || saved.owner || "jabeurj011-ship-it";
    const repo = (c.repo && c.repo.value.trim()) || saved.repo || "smart-judge";
    const branch = (c.branch && c.branch.value.trim()) || saved.branch || "main";
    const token = (c.ghToken && c.ghToken.value.trim()) || saved.token || "";
    let subDir = c.subDir ? c.subDir.value.trim() : (saved.subDir || "");
    if (subDir && subDir === owner) subDir = "";
    const filePath = c.filePath ? c.filePath.value.trim() : (saved.filePath || "");
    const commitMsg = c.commitMsg ? c.commitMsg.value.trim() : (saved.commitMsg || "");

    return { owner, repo, branch, token, subDir, filePath, commitMsg };
  }

  function getSupabaseConfig() {
    const saved = { ...readStore(SUPABASE_STORAGE_KEY), ...mem.supabase };
    const c = getControls();
    const url = cleanSupabaseUrl((c.supaUrl && c.supaUrl.value.trim()) || saved.url || "https://fbiilkvgtc.supabase.co");
    const anonKey = (c.supaKey && c.supaKey.value.trim()) || saved.anonKey || "";
    const bucket = c.supaBucket ? c.supaBucket.value.trim() : (saved.bucket || "");
    const tables = (c.supaTables && c.supaTables.value.trim()) || saved.tables || "auto_rules,inbox_messages";

    return { url, anonKey, bucket, tables };
  }

  function setStatus(text) {
    const nodes = Array.from(document.querySelectorAll("div, p, span, small"));
    const box = nodes.find(
      (el) =>
        el.children.length === 0 &&
        typeof el.textContent === "string" &&
        (el.textContent.includes("التشغيل الصامت") ||
          el.textContent.includes("مصادر مشروع") ||
          el.textContent.includes("مطابقة للسحب") ||
          el.textContent.includes("GitHub"))
    );
    if (box) box.textContent = text;
  }

  function saveAll(notify) {
    const gh = getGithubConfig();
    const sb = getSupabaseConfig();
    mem.github = { ...gh };
    mem.supabase = { ...sb };
    window.SJ_GITHUB_CONFIG = { ...gh };
    window.SJ_SUPABASE_CONFIG = { ...sb };

    const ghOk = writeStore(GITHUB_STORAGE_KEY, gh);
    const sbOk = writeStore(SUPABASE_STORAGE_KEY, sb);

    if (notify) {
      setStatus(
        ghOk && sbOk
          ? "تم حفظ إعدادات GitHub وSupabase محلياً بنجاح."
          : "تم حفظ إعدادات GitHub وSupabase في الجلسة الحالية."
      );
    }
    return { gh, sb };
  }

  function restoreAll(force) {
    const gh = getGithubConfig();
    const sb = getSupabaseConfig();
    const c = getControls();

    const setVal = (el, val) => {
      if (!el || !val) return;
      if (force || !el.value.trim()) {
        el.value = val;
      }
    };

    setVal(c.owner, gh.owner);
    setVal(c.repo, gh.repo);
    setVal(c.branch, gh.branch);
    setVal(c.ghToken, gh.token);
    setVal(c.filePath, gh.filePath);
    setVal(c.commitMsg, gh.commitMsg);
    setVal(c.supaUrl, sb.url);
    setVal(c.supaKey, sb.anonKey);
    setVal(c.supaBucket, sb.bucket);
    setVal(c.supaTables, sb.tables);

    if (c.subDir && c.subDir.value.trim() === gh.owner) {
      c.subDir.value = "";
    }
  }

  function appendToComposer(blockTitle, contentText) {
    const composer = Array.from(document.querySelectorAll("textarea, input[type='text']")).find((el) => {
      const ph = (el.placeholder || "").toLowerCase();
      return ph.includes("اكتب رسالتك") || ph.includes("التعديل المطلوب");
    });
    if (!composer) return;

    const entry = `--- [${blockTitle}] ---\n${contentText}\n--- نهاية [${blockTitle}] ---`;
    if (!composer.value.includes(`--- [${blockTitle}] ---`)) {
      composer.value = composer.value.trim() ? `${composer.value.trim()}\n\n${entry}` : entry;
      composer.dispatchEvent(new Event("input", { bubbles: true }));
      composer.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  async function fetchGithubSingleFile(cfg, explicitPath) {
    const cleanPath = (explicitPath || cfg.filePath || "").trim().replace(/^\/+/, "");
    if (!cleanPath) {
      throw new Error("أدخل مسار الملف في خانة (مسار الملف) مثل index.html أو main.js.");
    }

    const encodedPath = cleanPath.split("/").filter(Boolean).map(encodeURIComponent).join("/");
    const url = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}?ref=${encodeURIComponent(cfg.branch)}`;
    const headers = { Accept: "application/vnd.github+json" };
    if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;

    const res = await fetch(url, { headers });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`فشل جلب ${cleanPath} (${res.status}): ${body.slice(0, 120)}`);
    }
    const json = await res.json();
    if (!json.content) {
      throw new Error(`الملف ${cleanPath} غير نصي أو فارغ.`);
    }
    const rawBin = atob(json.content.replace(/\n/g, ""));
    const bytes = new Uint8Array(rawBin.length);
    for (let i = 0; i < rawBin.length; i++) bytes[i] = rawBin.charCodeAt(i);
    const text = new TextDecoder("utf-8").decode(bytes);

    mem.files[cleanPath] = { path: cleanPath, content: text, sha: json.sha };
    window.SJ_PROJECT_FILES = mem.files;
    appendToComposer(`github:${cleanPath}`, text);
    return mem.files[cleanPath];
  }

  async function fetchGithubBatch(cfg) {
    const dir = (cfg.subDir || "").trim().replace(/^\/+|\/+$/g, "");
    const treeUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/trees/${encodeURIComponent(cfg.branch)}?recursive=1`;
    const headers = { Accept: "application/vnd.github+json" };
    if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;

    const res = await fetch(treeUrl, { headers });
    if (!res.ok) {
      throw new Error(`تعذّر قراءة شجرة المستودع (${res.status}). استخدم مسار الملف المباشر للتنزيل.`);
    }
    const treeData = await res.json();
    const allowedExts = [".html", ".js", ".ts", ".tsx", ".css", ".json", ".sql", ".md"];
    const blobs = (treeData.tree || []).filter((item) => {
      if (item.type !== "blob") return false;
      if (dir && !item.path.startsWith(`${dir}/`)) return false;
      return allowedExts.some((ext) => item.path.toLowerCase().endsWith(ext));
    });

    if (!blobs.length) {
      throw new Error("لم يتم العثور على ملفات مطابقة عبر السحب الجماعي؛ أدخل مسار الملف يدوياً واضغط تنزيل للفحص.");
    }

    const selected = blobs.slice(0, 20);
    const fetched = [];
    for (const item of selected) {
      const f = await fetchGithubSingleFile(cfg, item.path);
      fetched.push(f);
    }
    return fetched;
  }

  async function fetchSupabaseTables(sb) {
    const tableList = (sb.tables || "auto_rules,inbox_messages")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);

    if (!sb.url || !sb.anonKey) {
      throw new Error("يرجى التأكد من وجود رابط Supabase ومفتاح anon.");
    }

    const summary = {};
    for (const tbl of tableList) {
      const endpoint = `${sb.url}/rest/v1/${encodeURIComponent(tbl)}?select=*&limit=20`;
      const res = await fetch(endpoint, {
        headers: {
          apikey: sb.anonKey,
          Authorization: `Bearer ${sb.anonKey}`,
          Accept: "application/json"
        }
      });
      if (!res.ok) {
        summary[tbl] = { error: `HTTP ${res.status}`, rows: [] };
      } else {
        summary[tbl] = { rows: await res.json() };
      }
    }

    mem.supabaseSnapshot = summary;
    window.SJ_SUPABASE_SNAPSHOT = summary;
    appendToComposer(`supabase:${sb.url}`, JSON.stringify(summary, null, 2));
    return summary;
  }

  function runLocalIntegrityCheck() {
    const files = Object.values(mem.files || {});
    const sb = getSupabaseConfig();
    const findings = [];

    if (!files.length) {
      findings.push("تحذير: لا توجد ملفات مستخرجة من GitHub في الذاكرة بعد؛ استخدم (تنزيل للفحص) أو أرفق الملفات من الجهاز.");
    }

    files.forEach((f) => {
      const code = f.content || "";
      const openParens = (code.match(/\(/g) || []).length;
      const closeParens = (code.match(/\)/g) || []).length;
      const openBraces = (code.match(/\{/g) || []).length;
      const closeBraces = (code.match(/\}/g) || []).length;

      if (openParens !== closeParens) {
        findings.push(`[${f.path}] عدم توازن الأقواس () (${openParens} مقابل ${closeParens}).`);
      }
      if (openBraces !== closeBraces) {
        findings.push(`[${f.path}] عدم توازن الأقواس المعقوفة {} (${openBraces} مقابل ${closeBraces}).`);
      }
      if (code.includes("supabase") && !code.includes(sb.url)) {
        findings.push(`[${f.path}] يشير إلى Supabase لكنه لا يستخدم الرابط المعتمد (${sb.url}) صراحةً.`);
      }
      if (code.includes("fetch(") && !code.includes(".catch(") && !code.includes("try {")) {
        findings.push(`[${f.path}] يحتوي على fetch دون معالجة أخطاء صريحة (.catch أو try/catch).`);
      }
    });

    const report = findings.length ? findings.join("\n") : "الفحص المحلي الأولي سليم ولم يرصد خللاً واضحاً في الأقواس أو الربط.";
    mem.localReport = report;
    window.SJ_LOCAL_REPORT = report;
    return report;
  }

  function bindEvents() {
    const c = getControls();
    Object.values(c).forEach((el) => {
      if (!el) return;
      el.addEventListener("input", () => saveAll(false));
      el.addEventListener("change", () => saveAll(false));
    });

    document.addEventListener(
      "click",
      async (ev) => {
        const btn = ev.target.closest("button");
        if (!btn) return;
        const txt = (btn.textContent || "").trim();

        if (txt.includes("حفظ الإعدادات") || txt.includes("حفظ التفويض")) {
          ev.preventDefault();
          saveAll(true);
        } else if (txt.includes("تنزيل للفحص")) {
          const { gh } = saveAll(false);
          restoreAll(false);
          try {
            setStatus(`جاري تنزيل ${gh.filePath || "الملف"} للفحص...`);
            const fileObj = await fetchGithubSingleFile(gh);
            setStatus(`تم تنزيل ${fileObj.path} وإضافته للفحص (${fileObj.content.length} حرف).`);
          } catch (err) {
            setStatus(err.message || "تعذّر تنزيل الملف.");
          }
        } else if (txt.includes("سحب من GitHub")) {
          ev.preventDefault();
          const { gh } = saveAll(false);
          restoreAll(false);
          try {
            setStatus("جاري سحب ملفات المشروع من GitHub...");
            const list = gh.filePath ? [await fetchGithubSingleFile(gh)] : await fetchGithubBatch(gh);
            setStatus(`تم سحب ${list.length} ملف من GitHub بنجاح.`);
          } catch (err) {
            setStatus(err.message || "تعذّر السحب من GitHub.");
          }
        } else if (txt.includes("سحب من Supabase")) {
          ev.preventDefault();
          const { sb } = saveAll(false);
          restoreAll(false);
          try {
            setStatus("جاري سحب جداول auto_rules وinbox_messages من Supabase...");
            const snap = await fetchSupabaseTables(sb);
            const count = Object.keys(snap).length;
            setStatus(`تم سحب ${count} جدول من Supabase بنجاح.`);
          } catch (err) {
            setStatus(err.message || "تعذّر السحب من Supabase.");
          }
        } else if (txt.includes("تحكيم موحد")) {
          saveAll(false);
          const localReport = runLocalIntegrityCheck();
          window.SJ_LAST_LOCAL_CHECK = localReport;
        }
      },
      true
    );

    const observer = new MutationObserver(() => {
      const modalActive = Array.from(document.querySelectorAll("div, h2, h3, span")).some(
        (el) =>
          el.textContent &&
          (el.textContent.includes("مزامنة الملفات مع GitHub") ||
            el.textContent.includes("صلاحية الوصول لملفات وبيانات المشروع"))
      );
      if (modalActive) {
        restoreAll(false);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.SmartJudgeConnectors = {
    save: () => saveAll(true),
    restore: () => restoreAll(true),
    fetchFile: (p) => fetchGithubSingleFile(getGithubConfig(), p),
    fetchBatch: () => fetchGithubBatch(getGithubConfig()),
    fetchSupabase: () => fetchSupabaseTables(getSupabaseConfig()),
    localCheck: runLocalIntegrityCheck
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      restoreAll(true);
      bindEvents();
    });
  } else {
    restoreAll(true);
    bindEvents();
  }
})();
