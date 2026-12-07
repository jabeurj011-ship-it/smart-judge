(function () {
  const STORAGE_KEY = "smart_judge_github_config_v1";
  const memoryFallback = window.__sjGithubConfig || {};

  function safeReadStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function safeWriteStorage(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return true;
    } catch (_) {
      return false;
    }
  }

  function findField(patterns) {
    const controls = Array.from(document.querySelectorAll("input, textarea, select"));
    return (
      controls.find((el) => {
        const hay = `${el.id || ""} ${el.name || ""} ${el.placeholder || ""} ${el.getAttribute("aria-label") || ""}`.toLowerCase();
        return patterns.some((p) => hay.includes(p.toLowerCase()));
      }) || null
    );
  }

  function getFormFields() {
    return {
      owner: findField(["owner", "المالك", "jabeurj011"]),
      repo: findField(["repo", "المستودع", "smart-judge"]),
      branch: findField(["branch", "الفرع", "main"]),
      token: findField(["token", "github token", "رمز"]),
      filePath: findField(["مسار الملف", "path", "app.js"]),
      commitMsg: findField(["رسالة التحديث", "commit"])
    };
  }

  function getMergedConfig() {
    const stored = safeReadStorage();
    const fields = getFormFields();
    const base = {
      owner: "jabeurj011-ship-it",
      repo: "smart-judge",
      branch: "main",
      token: "",
      filePath: "",
      commitMsg: "",
      ...stored,
      ...memoryFallback
    };

    return {
      owner: (fields.owner && fields.owner.value.trim()) || base.owner || "jabeurj011-ship-it",
      repo: (fields.repo && fields.repo.value.trim()) || base.repo || "smart-judge",
      branch: (fields.branch && fields.branch.value.trim()) || base.branch || "main",
      token: (fields.token && fields.token.value.trim()) || base.token || "",
      filePath: fields.filePath ? fields.filePath.value.trim() : (base.filePath || ""),
      commitMsg: fields.commitMsg ? fields.commitMsg.value.trim() : (base.commitMsg || "")
    };
  }

  function showStatusMessage(message) {
    const candidates = Array.from(document.querySelectorAll("div, p, span, small"));
    const target = candidates.find(
      (el) =>
        el.children.length === 0 &&
        typeof el.textContent === "string" &&
        (el.textContent.includes("التشغيل الصامت") ||
          el.textContent.includes("المالك والمستودع") ||
          el.textContent.includes("حفظ") ||
          el.textContent.includes("GitHub"))
    );
    if (target) {
      target.textContent = message;
    }
  }

  function saveConfig(notifyUser = false) {
    const current = getMergedConfig();
    Object.assign(memoryFallback, current);
    window.__sjGithubConfig = current;
    window.SJ_GITHUB_CONFIG = current;
    window.SJ_ACTIVE_GITHUB = current;

    const savedToLocal = safeWriteStorage(current);
    if (notifyUser) {
      showStatusMessage(
        savedToLocal
          ? "تم حفظ إعدادات GitHub محلياً بنجاح."
          : "تم حفظ إعدادات GitHub في ذاكرة الجلسة الحالية."
      );
    }
    return current;
  }

  function restoreConfigToInputs(forceOverwrite = false) {
    const cfg = getMergedConfig();
    const fields = getFormFields();

    const applyValue = (input, val, fallbackDefault) => {
      if (!input) return;
      const currentVal = input.value.trim();
      if (forceOverwrite || !currentVal || (fallbackDefault && currentVal === fallbackDefault)) {
        if (val) {
          input.value = val;
        }
      }
    };

    applyValue(fields.owner, cfg.owner, "");
    applyValue(fields.repo, cfg.repo, "");
    applyValue(fields.branch, cfg.branch, "");
    applyValue(fields.token, cfg.token, "");
    applyValue(fields.filePath, cfg.filePath, "");
    applyValue(fields.commitMsg, cfg.commitMsg, "");

    Object.assign(memoryFallback, cfg);
    window.__sjGithubConfig = cfg;
    window.SJ_GITHUB_CONFIG = cfg;
    window.SJ_ACTIVE_GITHUB = cfg;
    return cfg;
  }

  function fetchFileFromGithub(cfg, pathOverride) {
    const owner = encodeURIComponent(cfg.owner || "jabeurj011-ship-it");
    const repo = encodeURIComponent(cfg.repo || "smart-judge");
    const branch = encodeURIComponent(cfg.branch || "main");
    const filePath = (pathOverride || cfg.filePath || "").trim().replace(/^\/+/, "");

    if (!filePath) {
      return Promise.reject(new Error("يرجى إدخال مسار الملف أولاً (مثال: index.html)."));
    }

    const encodedPath = filePath
      .split("/")
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");

    const apiUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${encodedPath}?ref=${branch}`;
    const headers = {
      Accept: "application/vnd.github+json"
    };
    if (cfg.token) {
      headers.Authorization = `Bearer ${cfg.token}`;
    }

    return fetch(apiUrl, { headers }).then(async (res) => {
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`تعذّر جلب ${filePath} (${res.status}) ${errText.slice(0, 120)}`);
      }
      const data = await res.json();
      if (!data.content) {
        throw new Error(`الملف ${filePath} لا يحتوي على محتوى نصي مباشر.`);
      }
      const binaryStr = atob(data.content.replace(/\n/g, ""));
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }
      const content = new TextDecoder("utf-8").decode(bytes);
      return { path: filePath, content, sha: data.sha };
    });
  }

  function attachFetchedFileToSession(fileObj) {
    window.SJ_FETCHED_GITHUB_FILES = window.SJ_FETCHED_GITHUB_FILES || {};
    window.SJ_FETCHED_GITHUB_FILES[fileObj.path] = fileObj;

    const msgBox = Array.from(document.querySelectorAll("textarea, input[type='text']")).find((el) => {
      const ph = (el.placeholder || "").toLowerCase();
      return ph.includes("اكتب رسالتك") || ph.includes("التعديل المطلوب");
    });

    if (msgBox) {
      const marker = `--- [${fileObj.path}] ---\n${fileObj.content}\n--- نهاية [${fileObj.path}] ---`;
      if (!msgBox.value.includes(`--- [${fileObj.path}] ---`)) {
        msgBox.value = msgBox.value.trim()
          ? `${msgBox.value.trim()}\n\n${marker}`
          : marker;
        msgBox.dispatchEvent(new Event("input", { bubbles: true }));
        msgBox.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
  }

  function bindUiEvents() {
    const fields = getFormFields();
    Object.values(fields).forEach((input) => {
      if (!input) return;
      input.addEventListener("input", () => saveConfig(false));
      input.addEventListener("change", () => saveConfig(false));
    });

    document.addEventListener(
      "click",
      (event) => {
        const btn = event.target.closest("button");
        if (!btn) return;
        const label = (btn.textContent || "").trim();

        if (label.includes("حفظ الإعدادات")) {
          event.preventDefault();
          saveConfig(true);
        } else if (label.includes("تنزيل للفحص")) {
          const cfg = saveConfig(false);
          restoreConfigToInputs(false);
          if (cfg.filePath) {
            showStatusMessage(`جاري جلب ${cfg.filePath} من GitHub...`);
            fetchFileFromGithub(cfg)
              .then((fileObj) => {
                attachFetchedFileToSession(fileObj);
                showStatusMessage(`تم تنزيل ${fileObj.path} وإضافته للفحص بنجاح.`);
              })
              .catch((err) => {
                showStatusMessage(err.message || "تعذّر تنزيل الملف من GitHub.");
              });
          }
        } else if (label.includes("سحب من GitHub")) {
          const cfg = saveConfig(false);
          restoreConfigToInputs(false);
          window.SJ_ACTIVE_GITHUB = cfg;
        }
      },
      true
    );

    const observer = new MutationObserver(() => {
      const modalOpen = Array.from(document.querySelectorAll("div, h2, h3, span")).some(
        (el) => el.textContent && el.textContent.includes("مزامنة الملفات مع GitHub")
      );
      if (modalOpen) {
        restoreConfigToInputs(false);
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
  }

  window.SmartJudgeGithubSync = {
    save: () => saveConfig(true),
    restore: () => restoreConfigToInputs(true),
    getConfig: getMergedConfig,
    fetchFile: (filePath) => {
      const cfg = getMergedConfig();
      return fetchFileFromGithub(cfg, filePath).then((fileObj) => {
        attachFetchedFileToSession(fileObj);
        return fileObj;
      });
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      restoreConfigToInputs(true);
      bindUiEvents();
    });
  } else {
    restoreConfigToInputs(true);
    bindUiEvents();
  }
})();
