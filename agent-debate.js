(function () {
  const DEBATE_STORAGE_KEY = "sj_agent_debate_history_v2";
  const OPENROUTER_KEY_STORAGE = "sj_openrouter_api_key_v1";
  const OPENROUTER_MODEL_STORAGE = "sj_openrouter_model_v1";

  const state = {
    running: false,
    rounds: 2,
    history: [],
    agents: [
      { id: "coder", name: "Qwen Coder", role: "تحليل تقني وبناء", model: "qwen/qwen-2.5-coder-32b-instruct:free" },
      { id: "critic", name: "DeepSeek", role: "نقد وتدقيق المخاطر", model: "deepseek/deepseek-chat-v3-0324:free" },
      { id: "judge", name: "Gemini / GPT-OSS", role: "خلاصة وحسم نهائي", model: "google/gemini-2.0-flash-exp:free" }
    ]
  };

  function safeLoadHistory() {
    try {
      const raw = sessionStorage.getItem(DEBATE_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function safeSaveHistory(items) {
    try {
      sessionStorage.setItem(DEBATE_STORAGE_KEY, JSON.stringify(items.slice(-40)));
    } catch (_) {}
  }

  function getOpenRouterKey() {
    try {
      const direct =
        localStorage.getItem(OPENROUTER_KEY_STORAGE) ||
        localStorage.getItem("openrouter_api_key") ||
        localStorage.getItem("OPENROUTER_API_KEY") ||
        window.SJ_OPENROUTER_KEY ||
        "";
      return String(direct || "").trim();
    } catch (_) {
      return String(window.SJ_OPENROUTER_KEY || "").trim();
    }
  }

  function setOpenRouterKey(key) {
    const clean = String(key || "").trim();
    window.SJ_OPENROUTER_KEY = clean;
    try {
      if (clean) {
        localStorage.setItem(OPENROUTER_KEY_STORAGE, clean);
      } else {
        localStorage.removeItem(OPENROUTER_KEY_STORAGE);
      }
    } catch (_) {}
  }

  function getOpenRouterModel() {
    try {
      return (
        localStorage.getItem(OPENROUTER_MODEL_STORAGE) ||
        window.SJ_OPENROUTER_MODEL ||
        "openrouter/free"
      ).trim();
    } catch (_) {
      return "openrouter/free";
    }
  }

  function setOpenRouterModel(model) {
    const clean = String(model || "").trim() || "openrouter/free";
    window.SJ_OPENROUTER_MODEL = clean;
    try {
      localStorage.setItem(OPENROUTER_MODEL_STORAGE, clean);
    } catch (_) {}
  }

  function findComposer() {
    return (
      Array.from(document.querySelectorAll("textarea, input[type='text']")).find((el) => {
        const ph = (el.placeholder || "").toLowerCase();
        return ph.includes("اكتب رسالتك") || ph.includes("التعديل المطلوب");
      }) || null
    );
  }

  function getLoadedFilesMap() {
    window.SJ_PROJECT_FILES = window.SJ_PROJECT_FILES || {};
    if (window.SJ_FETCHED_GITHUB_FILES && typeof window.SJ_FETCHED_GITHUB_FILES === "object") {
      Object.entries(window.SJ_FETCHED_GITHUB_FILES).forEach(([k, v]) => {
        if (!window.SJ_PROJECT_FILES[k]) window.SJ_PROJECT_FILES[k] = v;
      });
    }
    return window.SJ_PROJECT_FILES;
  }

  function buildContextSummary() {
    const composer = findComposer();
    const userPrompt = (composer && composer.value ? composer.value : "").trim();
    const filesMap = getLoadedFilesMap();
    const fileNames = Object.keys(filesMap);

    const fileSummaries = fileNames.slice(0, 8).map((name) => {
      const item = filesMap[name] || {};
      const content = String(item.content || "");
      return `- ${name} (${content.split("\n").length} سطر)`;
    });

    const isCodeAuditRequest =
      fileNames.length > 0 ||
      /(supabase|github|rls|auto_rules|inbox_messages|كود|ملف|مزامنة|خطأ|bug)/i.test(userPrompt);

    return {
      userPrompt,
      fileNames,
      fileSummaries,
      isCodeAuditRequest
    };
  }

  async function callOpenRouterAgent(agent, systemPrompt, userMessage) {
    const apiKey = getOpenRouterKey();
    if (!apiKey) {
      return { ok: false, error: "مفتاح OpenRouter غير مضبوط. اضغط «إعداد المفتاح» لإضافته محلياً." };
    }

    const endpoint = window.SJ_OPENROUTER_ENDPOINT || "https://openrouter.ai/api/v1/chat/completions";
    const model = getOpenRouterModel() || agent.model;

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": window.location.origin || "https://github.com",
          "X-Title": "Smart Judge"
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage }
          ],
          temperature: 0.6
        })
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        return { ok: false, error: `خطأ OpenRouter (${res.status}): ${errText.slice(0, 140)}` };
      }

      const data = await res.json();
      const content =
        data &&
        data.choices &&
        data.choices[0] &&
        data.choices[0].message &&
        data.choices[0].message.content;

      if (!content || !String(content).trim()) {
        return { ok: false, error: "أعاد المزوّد رداً فارغاً." };
      }

      return { ok: true, text: String(content).trim() };
    } catch (err) {
      return { ok: false, error: `تعذّر الاتصال بـ OpenRouter: ${err && err.message ? err.message : "خطأ شبكة"}` };
    }
  }

  async function tryExternalHooks(agent, systemPrompt, userMessage) {
    const hooks = [
      window.SmartJudgeAskProvider,
      window.sjCallProvider,
      window.callActiveProvider
    ].filter((fn) => typeof fn === "function");

    if (hooks.length) {
      try {
        const res = await hooks[0]({
          agentId: agent.id,
          agentName: agent.name,
          role: agent.role,
          system: systemPrompt,
          prompt: userMessage
        });
        if (typeof res === "string" && res.trim()) return { ok: true, text: res.trim() };
        if (res && typeof res.text === "string" && res.text.trim()) return { ok: true, text: res.text.trim() };
      } catch (_) {}
    }

    return callOpenRouterAgent(agent, systemPrompt, userMessage);
  }

  function ensurePanel() {
    let panel = document.getElementById("sj-agent-debate-panel");
    if (panel) return panel;

    panel = document.createElement("section");
    panel.id = "sj-agent-debate-panel";
    panel.style.cssText = [
      "margin:10px 0",
      "padding:10px",
      "border:1px solid #cbd5e1",
      "border-radius:12px",
      "background:#f8fafc",
      "color:#0f172a",
      "font-family:inherit",
      "font-size:13px",
      "direction:rtl"
    ].join(";");

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <strong>🗣️ حوار الوكلاء (OpenRouter)</strong>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="sj-start-debate-btn" type="button" style="padding:6px 10px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;cursor:pointer;">بدء الحوار</button>
          <button id="sj-key-debate-btn" type="button" style="padding:6px 10px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:#0f172a;cursor:pointer;">إعداد المفتاح</button>
          <button id="sj-copy-debate-btn" type="button" style="padding:6px 10px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:#0f172a;cursor:pointer;">نسخ الملخص</button>
          <button id="sj-toggle-debate-btn" type="button" style="padding:6px 10px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:#0f172a;cursor:pointer;">طي/فتح</button>
        </div>
      </div>
      <div id="sj-debate-key-box" style="display:none;gap:6px;flex-wrap:wrap;margin-bottom:8px;padding:8px;background:#fff;border:1px solid #e2e8f0;border-radius:10px;">
        <input id="sj-or-key-input" type="password" placeholder="sk-or-v1-..." style="flex:1;min-width:180px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;" />
        <input id="sj-or-model-input" type="text" placeholder="openrouter/free" style="width:180px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;" />
        <button id="sj-or-save-btn" type="button" style="padding:7px 12px;border:0;border-radius:8px;background:#0f766e;color:#fff;cursor:pointer;">حفظ</button>
      </div>
      <div id="sj-debate-files-bar" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;"></div>
      <div id="sj-debate-log" style="max-height:320px;overflow:auto;display:flex;flex-direction:column;gap:8px;"></div>
    `;

    const composer = findComposer();
    if (composer && composer.parentElement) {
      composer.parentElement.insertBefore(panel, composer);
    } else {
      document.body.appendChild(panel);
    }

    document.getElementById("sj-start-debate-btn").addEventListener("click", runDebate);
    document.getElementById("sj-copy-debate-btn").addEventListener("click", copyDebateSummary);
    document.getElementById("sj-toggle-debate-btn").addEventListener("click", () => {
      const log = document.getElementById("sj-debate-log");
      if (!log) return;
      log.style.display = log.style.display === "none" ? "flex" : "none";
    });

    document.getElementById("sj-key-debate-btn").addEventListener("click", () => {
      const box = document.getElementById("sj-debate-key-box");
      if (!box) return;
      const open = box.style.display === "flex";
      box.style.display = open ? "none" : "flex";
      document.getElementById("sj-or-key-input").value = getOpenRouterKey();
      document.getElementById("sj-or-model-input").value = getOpenRouterModel();
    });

    document.getElementById("sj-or-save-btn").addEventListener("click", () => {
      const k = document.getElementById("sj-or-key-input").value;
      const m = document.getElementById("sj-or-model-input").value;
      setOpenRouterKey(k);
      setOpenRouterModel(m);
      document.getElementById("sj-debate-key-box").style.display = "none";
      renderLog();
    });

    return panel;
  }

  function renderFileChips() {
    ensurePanel();
    const bar = document.getElementById("sj-debate-files-bar");
    if (!bar) return;
    const filesMap = getLoadedFilesMap();
    const names = Object.keys(filesMap);

    if (!names.length) {
      const keyStatus = getOpenRouterKey() ? "OpenRouter جاهز" : "أدخل مفتاح OpenRouter للردود الحية";
      bar.innerHTML = `<span style="color:#64748b;font-size:12px;">${keyStatus} — لا توجد ملفات محمّلة في الذاكرة.</span>`;
      return;
    }

    bar.innerHTML = names
      .map((name) => {
        const safeName = name.replace(/"/g, "&quot;");
        return `<span style="display:inline-flex;align-items:center;gap:6px;padding:3px 8px;border-radius:999px;background:#e2e8f0;font-size:12px;">
          <span>${safeName}</span>
          <button type="button" data-remove-file="${safeName}" style="border:0;background:transparent;cursor:pointer;font-weight:bold;">×</button>
        </span>`;
      })
      .join("");

    bar.querySelectorAll("[data-remove-file]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.getAttribute("data-remove-file");
        delete window.SJ_PROJECT_FILES[target];
        if (window.SJ_FETCHED_GITHUB_FILES) delete window.SJ_FETCHED_GITHUB_FILES[target];
        renderFileChips();
      });
    });
  }

  function renderLog() {
    ensurePanel();
    const log = document.getElementById("sj-debate-log");
    if (!log) return;

    if (!state.history.length) {
      log.innerHTML = `<div style="color:#64748b;">اكتب سؤالك في المربع بالأسفل ثم اضغط «بدء الحوار» (تأكد من إضافة مفتاح OpenRouter عبر «إعداد المفتاح»).</div>`;
      return;
    }

    log.innerHTML = state.history
      .map((entry) => {
        const badgeColor = entry.error
          ? "#b91c1c"
          : entry.agentId === "judge"
          ? "#0f766e"
          : entry.agentId === "critic"
          ? "#b45309"
          : "#1d4ed8";

        return `
          <div style="padding:8px 10px;border-radius:10px;background:#fff;border:1px solid ${entry.error ? "#fecaca" : "#e2e8f0"};">
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;font-size:12px;">
              <strong style="color:${badgeColor};">${entry.agentName} — ${entry.role}</strong>
              <span style="color:#64748b;">الجولة ${entry.round}</span>
            </div>
            <div style="white-space:pre-wrap;line-height:1.55;">${entry.text}</div>
          </div>
        `;
      })
      .join("");

    log.scrollTop = log.scrollHeight;
  }

  async function runDebate() {
    if (state.running) return;
    const ctx = buildContextSummary();

    if (!ctx.userPrompt) {
      state.history = [
        {
          round: 1,
          agentId: "judge",
          agentName: "النظام",
          role: "تنبيه",
          error: true,
          text: "اكتب سؤالك أولاً في مربع الرسائل ثم اضغط «بدء الحوار»."
        }
      ];
      renderLog();
      return;
    }

    state.running = true;
    state.history = [];
    renderFileChips();
    renderLog();

    const btn = document.getElementById("sj-start-debate-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "جاري الحوار...";
    }

    let previousRoundText = "";

    try {
      for (let round = 1; round <= state.rounds; round++) {
        const speakers = round === 1 ? state.agents.slice(0, 2) : state.agents;
        const roundChunks = [];

        for (const agent of speakers) {
          const contextBlock = ctx.isCodeAuditRequest && ctx.fileSummaries.length
            ? `\nملفات المشروع:\n${ctx.fileSummaries.join("\n")}`
            : "";

          const sysPrompt = `أنت ${agent.name} بدور ${agent.role} باللغة العربية. أجب مباشرة عن سؤال المستخدم دون افتراض مشاكل غير مذكورة.`;
          const userMsg =
            round === 1
              ? `سؤال المستخدم: ${ctx.userPrompt}${contextBlock}`
              : `سؤال المستخدم: ${ctx.userPrompt}\nآراء الجولة السابقة:\n${previousRoundText}\nانقد أو طوّر الأفكار السابقة بإيجاز.`;

          const result = await tryExternalHooks(agent, sysPrompt, userMsg);

          if (!result.ok) {
            state.history.push({
              round,
              agentId: agent.id,
              agentName: agent.name,
              role: "خطأ اتصال",
              error: true,
              text: result.error
            });
            renderLog();
            return;
          }

          state.history.push({
            round,
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            text: result.text
          });
          roundChunks.push(`${agent.name}: ${result.text}`);
          renderLog();
        }

        previousRoundText = roundChunks.join("\n\n");
      }

      const judge = state.agents[2];
      const finalResult = await tryExternalHooks(
        judge,
        "أنت القاضي النهائي. لخّص أفضل إجابة عملية ومباشرة لسؤال المستخدم في نقاط واضحة.",
        `السؤال: ${ctx.userPrompt}\n\nملخص النقاش:\n${previousRoundText}`
      );

      if (finalResult.ok) {
        state.history.push({
          round: 3,
          agentId: judge.id,
          agentName: judge.name,
          role: "القرار النهائي",
          text: finalResult.text
        });
      }

      safeSaveHistory(state.history);
      window.SJ_LAST_DEBATE = state.history;
      renderLog();
    } finally {
      state.running = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = "بدء الحوار";
      }
    }
  }

  function copyDebateSummary() {
    if (!state.history.length) return;
    const text = state.history
      .map((e) => `[الجولة ${e.round} - ${e.agentName} (${e.role})]\n${e.text}`)
      .join("\n\n");

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => {});
    }
    window.SJ_LAST_DEBATE_TEXT = text;
  }

  function init() {
    state.history = safeLoadHistory();
    ensurePanel();
    renderFileChips();
    renderLog();
  }

  window.SmartJudgeDebate = {
    run: runDebate,
    setKey: setOpenRouterKey,
    setModel: setOpenRouterModel,
    getHistory: () => state.history.slice(),
    refreshFiles: renderFileChips
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
