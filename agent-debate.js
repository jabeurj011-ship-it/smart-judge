(function () {
  const KEY_STORAGE = "sj_or_key_v3";
  const MODEL_STORAGE = "sj_or_model_v3";
  const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

  const FALLBACK_MODELS = [
    "openrouter/free",
    "deepseek/deepseek-chat-v3-0324:free",
    "qwen/qwen-2.5-coder-32b-instruct:free",
    "google/gemini-2.0-flash-exp:free"
  ];

  const AGENTS = [
    {
      id: "qwen",
      round: 1,
      name: "Qwen Coder",
      role: "معماري ومصمم حلول",
      color: "#1d4ed8",
      model: "qwen/qwen-2.5-coder-32b-instruct:free",
      maxTokens: 420,
      temperature: 0.65
    },
    {
      id: "deepseek",
      round: 2,
      name: "DeepSeek",
      role: "ناقد ومفكّر في المخاطر",
      color: "#b45309",
      model: "deepseek/deepseek-chat-v3-0324:free",
      maxTokens: 420,
      temperature: 0.5
    },
    {
      id: "gemini",
      round: 3,
      name: "Gemini / Judge",
      role: "قاضٍ وموحّد للقرار",
      color: "#0f766e",
      model: "google/gemini-2.0-flash-exp:free",
      maxTokens: 340,
      temperature: 0.35
    }
  ];

  const state = {
    running: false,
    messages: [],
    modalOpen: false,
    lastQuestion: ""
  };

  function loadPref(key, fallback) {
    try {
      return (localStorage.getItem(key) || fallback || "").trim();
    } catch (_) {
      return fallback || "";
    }
  }

  function savePref(key, val) {
    try {
      if (val) localStorage.setItem(key, val.trim());
      else localStorage.removeItem(key);
    } catch (_) {}
  }

  function getApiKey() {
    return (
      loadPref(KEY_STORAGE, "") ||
      loadPref("openrouter_api_key", "") ||
      String(window.SJ_OPENROUTER_KEY || "").trim()
    );
  }

  function getModel() {
    return loadPref(MODEL_STORAGE, "openrouter/free") || "openrouter/free";
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatAgentText(str) {
    const cleaned = String(str || "")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/^\s*---+\s*$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    const safe = escapeHtml(cleaned);
    return safe.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function extractTextFromResponse(data) {
    const choice = data?.choices?.[0];
    if (!choice) return "";

    const msg = choice.message || {};
    if (typeof msg.content === "string" && msg.content.trim()) {
      return msg.content.trim();
    }

    if (Array.isArray(msg.content)) {
      const joined = msg.content
        .map((part) => (typeof part === "string" ? part : part?.text || ""))
        .join("\n")
        .trim();
      if (joined) return joined;
    }

    if (typeof msg.reasoning === "string" && msg.reasoning.trim()) {
      return msg.reasoning.trim();
    }

    if (typeof choice.text === "string" && choice.text.trim()) {
      return choice.text.trim();
    }

    return "";
  }

  async function askAgent(agent, systemPrompt, userPrompt, timeoutMs = 28000, modelOverride = null) {
    const apiKey = getApiKey();
    if (!apiKey) {
      return { ok: false, text: "أدخل مفتاح OpenRouter أولاً من زر «المفتاح» داخل النافذة." };
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const selectedModel = modelOverride || getModel() || agent.model;

    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": window.location.origin || "https://github.com",
          "X-Title": "Smart Judge Council"
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: agent.temperature ?? 0.55,
          max_tokens: agent.maxTokens ?? 380
        }),
        signal: controller ? controller.signal : undefined
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        return { ok: false, text: `فشل ${agent.name} (${res.status}): ${errBody.slice(0, 120)}` };
      }

      const data = await res.json();
      const text = extractTextFromResponse(data);
      if (!text) {
        return { ok: false, text: `أعاد ${agent.name} رداً فارغاً (${selectedModel}).` };
      }
      return { ok: true, text, modelUsed: selectedModel };
    } catch (err) {
      const reason = err?.name === "AbortError" ? "انتهت مهلة الاتصال" : (err?.message || "تعذّر الاتصال");
      return { ok: false, text: `خطأ شبكة مع ${agent.name}: ${reason}` };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function askAgentSmart(agent, systemPrompt, userPrompt) {
    const candidates = Array.from(
      new Set([getModel(), agent.model, ...FALLBACK_MODELS].filter(Boolean))
    );

    let lastResult = { ok: false, text: `تعذّر وصول رد من ${agent.name}.` };

    for (let i = 0; i < candidates.length; i++) {
      const model = candidates[i];
      const res = await askAgent(agent, systemPrompt, userPrompt, 28000, model);
      if (res.ok) return res;
      lastResult = res;
      if (i < candidates.length - 1) {
        await sleep(800);
      }
    }

    return lastResult;
  }

  function buildQuickFallback(agent, reason) {
    if (agent.id === "qwen") {
      return [
        "1. حاسبة اشتراكات وفواتير العائلة (تنبيهات استحقاق + تصدير PDF) — اشتراك شهري بسيط.",
        "2. منصة حجز صيانة منزلية سريعة (سباكة/كهرباء حسب الحي) — عمولة على الطلب.",
        "3. مساعد قوائم تسوّق ومقارنة أسعار محلية — إعلانات محلية أو خطة Pro.",
        `(ملاحظة: أفكار أولية بسبب ${reason || "تعذر الاستجابة"})`
      ].join("\n");
    }
    if (agent.id === "gemini") {
      return [
        "السطر 1: الفكرة الفائزة هي أداة متابعة اشتراكات/فواتير مع تنبيهات واستخدام مجاني محدود.",
        "السطر 2: انشر صفحة هبوط + نموذج تسجيل مسبق اليوم واختبر اهتمام 10 مستخدمين.",
        "السطر 3: هل تستهدف السوق المحلي أم الأسواق الناطقة بالإنجليزية؟",
        `(تنبيه: ${reason || "تعذر الاستجابة"})`
      ].join("\n");
    }
    return `تعذّر وصول رد مباشر في هذه الجولة (${reason || "تعذر الاستجابة"}).`;
  }

  function getPromptsForRound(round, question, coderText, criticText) {
    if (round === 1) {
      return {
        system:
          "أنت معماري منتجات مباشر. أجب عن سؤال المستخدم بـ 3 أفكار ملموسة فقط، كل فكرة في سطرين: (اسم الفكرة - الفئة المستهدفة - مصدر الدخل). ممنوع المقدمات الطويلة.",
        user: question
      };
    }
    if (round === 2) {
      return {
        system:
          "أنت ناقد عملي حاد. اختر فكرة واحدة فقط من رد Qwen Coder، واذكر: 1) أضعف نقطة فيها 2) كيف تعالجها خلال أسبوع. حد أقصى 5 أسطر بالعربية.",
        user: `السؤال: ${question}\nرد Qwen Coder:\n${coderText}`
      };
    }
    return {
      system:
        "أنت القاضي النهائي. أخرج قراراً من 3 أسطر فقط بالضبط: السطر 1: الفكرة الفائزة. السطر 2: أول خطوة تنفيذ اليوم. السطر 3: سؤال توضيحي واحد فقط.",
      user: `السؤال: ${question}\n\nالمعماري:\n${coderText}\n\nالناقد:\n${criticText}`
    };
  }

  function findFirstFailedRound() {
    const failed = state.messages.find((m) => m.type === "agent" && m.error && m.round);
    return failed ? failed.round : null;
  }

  function updateRetryButton() {
    const btn = document.getElementById("sj-council-retry-btn");
    if (!btn) return;
    const failedRound = findFirstFailedRound();
    if (failedRound && !state.running) {
      btn.style.display = "inline-block";
      btn.textContent = `↻ إعادة الجولة ${failedRound}`;
    } else {
      btn.style.display = "none";
    }
  }

  function createUI() {
    if (document.getElementById("sj-council-fab")) return;

    const fab = document.createElement("button");
    fab.id = "sj-council-fab";
    fab.type = "button";
    fab.textContent = "🗣️ نافذة الوكلاء";
    fab.style.cssText = [
      "position:fixed",
      "left:14px",
      "bottom:14px",
      "z-index:9999",
      "padding:10px 14px",
      "border:0",
      "border-radius:999px",
      "background:#1d4ed8",
      "color:#fff",
      "font-weight:700",
      "font-size:13px",
      "box-shadow:0 6px 20px rgba(15,23,42,0.22)",
      "cursor:pointer"
    ].join(";");
    document.body.appendChild(fab);

    const modal = document.createElement("div");
    modal.id = "sj-council-modal";
    modal.style.cssText = [
      "position:fixed",
      "inset:0",
      "z-index:10000",
      "display:none",
      "flex-direction:column",
      "background:#f8fafc",
      "color:#0f172a",
      "direction:rtl",
      "font-family:inherit"
    ].join(";");

    modal.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;background:#fff;border-bottom:1px solid #cbd5e1;">
        <div>
          <div style="font-weight:800;font-size:15px;">مجلس الوكلاء — حوار مباشر</div>
          <div id="sj-council-status" style="font-size:11.5px;color:#64748b;">جاهز لاستقبال سؤالك</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="sj-council-retry-btn" type="button" style="display:none;padding:7px 10px;border:0;border-radius:10px;background:#b45309;color:#fff;cursor:pointer;font-size:12px;font-weight:700;">↻ إعادة الجولة</button>
          <button id="sj-council-key-btn" type="button" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;cursor:pointer;font-size:12px;">🔑 المفتاح</button>
          <button id="sj-council-clear-btn" type="button" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;cursor:pointer;font-size:12px;">مسح</button>
          <button id="sj-council-close-btn" type="button" style="padding:7px 12px;border:0;border-radius:10px;background:#0f172a;color:#fff;cursor:pointer;font-size:12px;">✕</button>
        </div>
      </div>

      <div id="sj-council-key-bar" style="display:none;gap:8px;padding:10px 14px;background:#eef2ff;border-bottom:1px solid #c7d2fe;flex-wrap:wrap;">
        <input id="sj-council-key-input" type="password" placeholder="مفتاح OpenRouter (sk-or-v1-...)" style="flex:1;min-width:190px;padding:8px 10px;border:1px solid #94a3b8;border-radius:10px;background:#fff;" />
        <input id="sj-council-model-input" type="text" placeholder="openrouter/free" style="width:170px;padding:8px 10px;border:1px solid #94a3b8;border-radius:10px;background:#fff;" />
        <button id="sj-council-save-key-btn" type="button" style="padding:8px 14px;border:0;border-radius:10px;background:#0f766e;color:#fff;cursor:pointer;font-weight:700;">حفظ</button>
      </div>

      <div id="sj-council-feed" style="flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;">
        <div style="padding:12px;border-radius:12px;background:#fff;border:1px solid #e2e8f0;color:#475569;font-size:13px;">
          اكتب سؤالاً محدداً بالأسفل واضغط <strong>إرسال للحوار</strong>. ستحصل على 3 أفكار مركّزة، ثم نقد مباشر، ثم قرار نهائي موجز.
        </div>
      </div>

      <div style="padding:10px 14px;background:#fff;border-top:1px solid #cbd5e1;display:flex;gap:8px;align-items:flex-end;">
        <textarea id="sj-council-input" rows="2" placeholder="اكتب سؤالك هنا..." style="flex:1;padding:10px 12px;border:1px solid #cbd5e1;border-radius:12px;font-family:inherit;font-size:14px;resize:none;"></textarea>
        <button id="sj-council-send-btn" type="button" style="padding:11px 16px;border:0;border-radius:12px;background:#1d4ed8;color:#fff;font-weight:700;cursor:pointer;white-space:nowrap;">إرسال للحوار</button>
      </div>
    `;
    document.body.appendChild(modal);

    const openModal = () => {
      state.modalOpen = true;
      modal.style.display = "flex";
      updateRetryButton();
      setTimeout(() => document.getElementById("sj-council-input")?.focus(), 50);
    };
    const closeModal = () => {
      state.modalOpen = false;
      modal.style.display = "none";
    };

    fab.addEventListener("click", openModal);
    document.getElementById("sj-council-close-btn").addEventListener("click", closeModal);

    document.getElementById("sj-council-key-btn").addEventListener("click", () => {
      const bar = document.getElementById("sj-council-key-bar");
      const show = bar.style.display !== "flex";
      bar.style.display = show ? "flex" : "none";
      document.getElementById("sj-council-key-input").value = getApiKey();
      document.getElementById("sj-council-model-input").value = getModel();
    });

    document.getElementById("sj-council-save-key-btn").addEventListener("click", () => {
      savePref(KEY_STORAGE, document.getElementById("sj-council-key-input").value);
      savePref(MODEL_STORAGE, document.getElementById("sj-council-model-input").value || "openrouter/free");
      document.getElementById("sj-council-key-bar").style.display = "none";
      setStatus("تم حفظ مفتاح OpenRouter محلياً.");
    });

    document.getElementById("sj-council-clear-btn").addEventListener("click", () => {
      if (state.running) return;
      state.messages = [];
      state.lastQuestion = "";
      renderFeed();
      setStatus("تم مسح سجل الحوار.");
    });

    document.getElementById("sj-council-retry-btn").addEventListener("click", () => {
      const failedRound = findFirstFailedRound();
      if (failedRound) executeRounds(failedRound);
    });

    document.getElementById("sj-council-send-btn").addEventListener("click", () => startCouncilDebate());
    document.getElementById("sj-council-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        startCouncilDebate();
      }
    });
  }

  function setStatus(txt) {
    const el = document.getElementById("sj-council-status");
    if (el) el.textContent = txt;
  }

  function renderFeed() {
    const feed = document.getElementById("sj-council-feed");
    if (!feed) return;

    if (!state.messages.length) {
      feed.innerHTML = `<div style="padding:12px;border-radius:12px;background:#fff;border:1px solid #e2e8f0;color:#475569;font-size:13px;">اكتب سؤالاً محدداً بالأسفل واضغط <strong>إرسال للحوار</strong>.</div>`;
      updateRetryButton();
      return;
    }

    feed.innerHTML = state.messages
      .map((m) => {
        if (m.type === "question") {
          return `
            <div style="align-self:flex-start;max-width:92%;padding:10px 13px;border-radius:14px;background:#1d4ed8;color:#fff;font-size:13.5px;line-height:1.55;">
              <div style="font-size:11px;opacity:0.85;margin-bottom:3px;">سؤالك</div>
              <div style="white-space:pre-wrap;">${escapeHtml(m.text)}</div>
            </div>
          `;
        }
        return `
          <div style="padding:11px 13px;border-radius:14px;background:#fff;border:1px solid ${m.error ? "#fca5a5" : "#e2e8f0"};font-size:13.5px;line-height:1.6;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;font-size:12px;">
              <strong style="color:${m.error ? "#b91c1c" : m.color};">${escapeHtml(m.agentName)} — ${escapeHtml(m.role)}</strong>
              <span style="color:#64748b;">الجولة ${m.round}</span>
            </div>
            <div style="white-space:pre-wrap;">${formatAgentText(m.text)}</div>
          </div>
        `;
      })
      .join("");

    feed.scrollTop = feed.scrollHeight;
    updateRetryButton();
  }

  function upsertAgentMessage(entry) {
    const idx = state.messages.findIndex((m) => m.type === "agent" && m.round === entry.round);
    if (idx >= 0) state.messages[idx] = entry;
    else state.messages.push(entry);
  }

  async function executeRounds(startRound = 1) {
    if (state.running || !state.lastQuestion) return;
    state.running = true;

    const sendBtn = document.getElementById("sj-council-send-btn");
    const retryBtn = document.getElementById("sj-council-retry-btn");
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = "يتحاورون...";
    }
    if (retryBtn) retryBtn.style.display = "none";

    let coderText = state.messages.find((m) => m.round === 1)?.text || "";
    let criticText = state.messages.find((m) => m.round === 2)?.text || "";

    try {
      for (const agent of AGENTS) {
        if (agent.round < startRound) continue;

        setStatus(`الجولة ${agent.round}/3: ${agent.name} يعمل...`);
        const prompts = getPromptsForRound(agent.round, state.lastQuestion, coderText, criticText);
        const res = await askAgentSmart(agent, prompts.system, prompts.user);

        const isFallback = !res.ok;
        const text = res.ok ? res.text : buildQuickFallback(agent, res.text);

        upsertAgentMessage({
          type: "agent",
          round: agent.round,
          agentName: agent.name,
          role: agent.role,
          color: agent.color,
          text,
          error: isFallback
        });
        renderFeed();

        if (agent.round === 1) coderText = text;
        if (agent.round === 2) criticText = text;

        if (!res.ok && !getApiKey()) return;
        if (agent.round < 3) await sleep(900);
      }

      const hasErrors = state.messages.some((m) => m.type === "agent" && m.error);
      setStatus(hasErrors ? "اكتمل الحوار مع تنبيه — يمكنك إعادة الجولة الفاشلة." : "اكتمل الحوار.");
    } finally {
      state.running = false;
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "إرسال للحوار";
      }
      updateRetryButton();
    }
  }

  async function startCouncilDebate() {
    if (state.running) return;
    const input = document.getElementById("sj-council-input");
    const question = (input?.value || "").trim();
    if (!question) {
      setStatus("اكتب سؤالاً أولاً.");
      return;
    }

    if (input) input.value = "";
    state.lastQuestion = question;
    state.messages = [{ type: "question", text: question }];
    renderFeed();

    await executeRounds(1);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", createUI);
  } else {
    createUI();
  }
})();
