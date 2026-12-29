(function () {
  const DEBATE_STORAGE_KEY = "sj_agent_debate_history_v1";
  const state = {
    running: false,
    rounds: 2,
    history: [],
    agents: [
      { id: "coder", name: "Qwen Coder", role: "مبرمج ومعماري" },
      { id: "critic", name: "DeepSeek", role: "ناقد أمني ومنطقي" },
      { id: "judge", name: "Gemini / GPT-OSS", role: "قاضٍ وحاسم للإجماع" }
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
      sessionStorage.setItem(DEBATE_STORAGE_KEY, JSON.stringify(items.slice(-30)));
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
      const lines = content.split("\n").length;
      const hasFetch = content.includes("fetch(");
      const hasCatch = content.includes(".catch(") || content.includes("try {");
      const hasSupabase = content.toLowerCase().includes("supabase");
      return `- ${name} (${lines} سطر | fetch:${hasFetch ? "نعم" : "لا"} | catch:${hasCatch ? "نعم" : "لا"} | supabase:${hasSupabase ? "نعم" : "لا"})`;
    });

    const supaSnap = window.SJ_SUPABASE_SNAPSHOT || null;
    let supaInfo = "غير مسحوب بعد أو أعاد 0 عنصر/ملف.";
    if (supaSnap && typeof supaSnap === "object") {
      supaInfo = Object.entries(supaSnap)
        .map(([tbl, val]) => {
          const count = Array.isArray(val && val.rows) ? val.rows.length : 0;
          const err = val && val.error ? ` (${val.error})` : "";
          return `${tbl}: ${count} صف${err}`;
        })
        .join(" | ");
    }

    return {
      userPrompt: userPrompt || "فحص الترابط الكامل لمشروع Smart Judge مع GitHub وSupabase وتفادي تعليق الإدخال.",
      fileNames,
      fileSummaries,
      supaInfo
    };
  }

  async function tryExternalProviderCall(agent, systemPrompt, userMessage) {
    const hooks = [
      window.SmartJudgeAskProvider,
      window.sjCallProvider,
      window.callActiveProvider
    ].filter((fn) => typeof fn === "function");

    if (!hooks.length) return null;

    try {
      const res = await hooks[0]({
        agentId: agent.id,
        agentName: agent.name,
        role: agent.role,
        system: systemPrompt,
        prompt: userMessage
      });
      if (typeof res === "string" && res.trim()) return res.trim();
      if (res && typeof res.text === "string" && res.text.trim()) return res.text.trim();
      return null;
    } catch (_) {
      return null;
    }
  }

  function buildLocalAgentReply(agent, round, ctx, previousRoundText) {
    const filesCount = ctx.fileNames.length;
    const firstFile = ctx.fileNames[0] || "github-sync.js";

    if (round === 1) {
      if (agent.id === "coder") {
        return [
          `أبدأ بفحص المهمة: "${ctx.userPrompt.slice(0, 120)}".`,
          filesCount
            ? `الملفات المتوفرة في الذاكرة (${filesCount}): ${ctx.fileNames.slice(0, 5).join(", ")}.`
            : "لا توجد ملفات مرفقة في الذاكرة حالياً؛ أنصح بالاعتماد على الفحص الموضعي لـ github-sync.js وproject-connectors.js.",
          `أقترح إبقاء محتوى الملفات داخل window.SJ_PROJECT_FILES وعدم حقنه في textarea لتفادي ثقل الهاتف.`
        ].join(" ");
      }
      if (agent.id === "critic") {
        return [
          `أرصد نقطتين حرجتين: (1) حالة Supabase الحالية (${ctx.supaInfo})،`,
          `(2) احتمال فقدان الملفات عند التحديث إذا لم يُفصل التنزيل عن الكتابة.`,
          `يجب التحقق من سياسات SELECT على auto_rules وinbox_messages قبل الاعتماد على الجلب التلقائي.`
        ].join(" ");
      }
      return [
        `ملخصي الأولي: الأولوية الآن هي استقرار التحرير على الهاتف،`,
        `ثم توحيد مصدر الملفات (${firstFile})، ثم حسم صلاحيات القراءة في Supabase.`
      ].join(" ");
    }

    if (round === 2) {
      if (agent.id === "coder") {
        return [
          `أتفق مع DeepSeek بشأن RLS. سأحافظ على حقول GitHub في localStorage مع fallback في الذاكرة،`,
          `وأربط زر الحذف (×) بمسح الملف من المصفوفة فقط دون لمس رسالة المستخدم.`
        ].join(" ");
      }
      if (agent.id === "critic") {
        return [
          `ملاحظة إضافية على رد Qwen: عند تخزين لقطات في sessionStorage يجب لفها بـ try/catch`,
          `حتى لا يرمي المتصفح QuotaExceededError على الهواتف ذات الذاكرة المحدودة.`
        ].join(" ");
      }
      return [
        `أعتمد النقاش: لا يوجد تعارض جوهري بين الطرفين؛`,
        `الحل الأمثل هو فصل واجهة الحوار في لوحة مستقلة عن مربع الإدخال.`
      ].join(" ");
    }

    return [
      `قرار الإجماع النهائي:`,
      `1) إبقاء textarea خالياً من أكواد الملفات الكبيرة.`,
      `2) اعتماد ${ctx.supaInfo} كمرجع تشخيصي لـ Supabase.`,
      `3) تشغيل التحكيم الموحد على الملفات المحددة في الشريط العلوي فقط.`
    ].join(" ");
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
        <strong>🗣️ حوار الوكلاء (Multi-Agent Debate)</strong>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="sj-start-debate-btn" type="button" style="padding:6px 10px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;cursor:pointer;">بدء الحوار</button>
          <button id="sj-copy-debate-btn" type="button" style="padding:6px 10px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:#0f172a;cursor:pointer;">نسخ الملخص</button>
          <button id="sj-toggle-debate-btn" type="button" style="padding:6px 10px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:#0f172a;cursor:pointer;">طي/فتح</button>
        </div>
      </div>
      <div id="sj-debate-files-bar" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;"></div>
      <div id="sj-debate-log" style="max-height:280px;overflow:auto;display:flex;flex-direction:column;gap:8px;"></div>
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

    return panel;
  }

  function renderFileChips() {
    ensurePanel();
    const bar = document.getElementById("sj-debate-files-bar");
    if (!bar) return;
    const filesMap = getLoadedFilesMap();
    const names = Object.keys(filesMap);

    if (!names.length) {
      bar.innerHTML = `<span style="color:#64748b;font-size:12px;">لا توجد ملفات في الذاكرة (يمكنك البدء مباشرة أو إرفاق ملفات).</span>`;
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
      log.innerHTML = `<div style="color:#64748b;">اضغط «بدء الحوار» لإدارة نقاش متسلسل بين المبرمج والناقد والقاضي.</div>`;
      return;
    }

    log.innerHTML = state.history
      .map((entry) => {
        const badgeColor =
          entry.agentId === "judge" ? "#0f766e" : entry.agentId === "critic" ? "#b45309" : "#1d4ed8";
        return `
          <div style="padding:8px 10px;border-radius:10px;background:#fff;border:1px solid #e2e8f0;">
            <div style="display:flex;justify-content:space-between;margin-bottom:4px;font-size:12px;">
              <strong style="color:${badgeColor};">${entry.agentName} — ${entry.role}</strong>
              <span style="color:#64748b;">الجولة ${entry.round}</span>
            </div>
            <div style="white-space:pre-wrap;line-height:1.5;">${entry.text}</div>
          </div>
        `;
      })
      .join("");

    log.scrollTop = log.scrollHeight;
  }

  async function runDebate() {
    if (state.running) return;
    state.running = true;
    state.history = [];
    renderFileChips();
    renderLog();

    const btn = document.getElementById("sj-start-debate-btn");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "جاري الحوار...";
    }

    const ctx = buildContextSummary();
    let previousRoundText = "";

    try {
      for (let round = 1; round <= state.rounds; round++) {
        const speakers = round === 1 ? state.agents.slice(0, 2) : state.agents;
        const roundChunks = [];

        for (const agent of speakers) {
          const sysPrompt = `أنت ${agent.name} بدور ${agent.role} في Smart Judge. كن مختصراً وعملياً.`;
          const userMsg = `المهمة: ${ctx.userPrompt}\nSupabase: ${ctx.supaInfo}\nالملفات:\n${ctx.fileSummaries.join("\n")}\nالجولة السابقة:\n${previousRoundText || "لا يوجد"}`;

          const extReply = await tryExternalProviderCall(agent, sysPrompt, userMsg);
          const reply = extReply || buildLocalAgentReply(agent, round, ctx, previousRoundText);

          const item = {
            round,
            agentId: agent.id,
            agentName: agent.name,
            role: agent.role,
            text: reply
          };
          state.history.push(item);
          roundChunks.push(`${agent.name}: ${reply}`);
          renderLog();
        }

        previousRoundText = roundChunks.join("\n");
      }

      const judge = state.agents[2];
      const finalText =
        (await tryExternalProviderCall(
          judge,
          "أنت القاضي النهائي في Smart Judge. أصدر قراراً موجزاً من 3 نقاط.",
          previousRoundText
        )) || buildLocalAgentReply(judge, 3, ctx, previousRoundText);

      state.history.push({
        round: 3,
        agentId: judge.id,
        agentName: judge.name,
        role: "القرار النهائي",
        text: finalText
      });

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
    getHistory: () => state.history.slice(),
    refreshFiles: renderFileChips
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
