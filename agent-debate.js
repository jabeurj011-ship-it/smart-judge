(function () {
  const KEY_STORAGE = "sj_or_key_v3";
  const MODEL_STORAGE = "sj_or_model_v3";
  const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

  const AGENTS = [
    {
      id: "qwen",
      name: "Qwen Coder",
      role: "معماري ومصمم حلول",
      color: "#1d4ed8",
      model: "qwen/qwen-2.5-coder-32b-instruct:free",
      maxTokens: 240,
      temperature: 0.7
    },
    {
      id: "deepseek",
      name: "DeepSeek",
      role: "ناقد ومفكّر في المخاطر",
      color: "#b45309",
      model: "deepseek/deepseek-chat-v3-0324:free",
      maxTokens: 240,
      temperature: 0.55
    },
    {
      id: "gemini",
      name: "Gemini / Judge",
      role: "قاضٍ وموحّد للقرار",
      color: "#0f766e",
      model: "google/gemini-2.0-flash-exp:free",
      maxTokens: 190,
      temperature: 0.4
    }
  ];

  const state = {
    running: false,
    messages: [],
    modalOpen: false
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

  async function askAgent(agent, systemPrompt, userPrompt, timeoutMs = 35000) {
    const apiKey = getApiKey();
    if (!apiKey) {
      return { ok: false, text: "أدخل مفتاح OpenRouter أولاً من زر «المفتاح» داخل النافذة." };
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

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
          model: getModel() || agent.model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: agent.temperature ?? 0.6,
          max_tokens: agent.maxTokens ?? 240
        }),
        signal: controller ? controller.signal : undefined
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        return { ok: false, text: `فشل ${agent.name} (${res.status}): ${errBody.slice(0, 140)}` };
      }

      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (!text || !String(text).trim()) {
        return { ok: false, text: `أعاد ${agent.name} رداً فارغاً.` };
      }
      return { ok: true, text: String(text).trim() };
    } catch (err) {
      const reason = err?.name === "AbortError" ? "انتهت مهلة الاتصال" : (err?.message || "تعذّر الاتصال");
      return { ok: false, text: `خطأ شبكة مع ${agent.name}: ${reason}` };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function askAgentWithRetry(agent, systemPrompt, userPrompt, retries = 2) {
    let lastError = "";
    for (let attempt = 0; attempt <= retries; attempt++) {
      const res = await askAgent(agent, systemPrompt, userPrompt);
      if (res.ok) return res;
      lastError = res.text;
      if (attempt < retries) {
        await sleep(1500 * (attempt + 1));
      }
    }
    return { ok: false, text: lastError };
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
        <div style="display:flex;gap:6px;">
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
      renderFeed();
      setStatus("تم مسح سجل الحوار.");
    });

    document.getElementById("sj-council-send-btn").addEventListener("click", startCouncilDebate);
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
  }

  async function startCouncilDebate() {
    if (state.running) return;
    const input = document.getElementById("sj-council-input");
    const question = (input?.value || "").trim();
    if (!question) {
      setStatus("اكتب سؤالاً أولاً.");
      return;
    }

    state.running = true;
    const sendBtn = document.getElementById("sj-council-send-btn");
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = "يتحاورون...";
    }

    if (input) input.value = "";
    state.messages.push({ type: "question", text: question });
    renderFeed();

    const [qwen, deepseek, gemini] = AGENTS;

    try {
      // الجولة 1: 3 أفكار ملموسة فقط
      setStatus("الجولة 1/3: Qwen Coder يطرح 3 أفكار...");
      const r1 = await askAgentWithRetry(
        qwen,
        "أنت معماري منتجات مباشر. أجب عن سؤال المستخدم بـ 3 أفكار ملموسة فقط، كل فكرة في سطرين: (اسم الفكرة - الفئة المستهدفة - مصدر الدخل). ممنوع المقدمات الطويلة أو شرح البنية التقنية العامة.",
        question
      );
      state.messages.push({
        type: "agent",
        round: 1,
        agentName: qwen.name,
        role: qwen.role,
        color: qwen.color,
        text: r1.text,
        error: !r1.ok
      });
      renderFeed();
      if (!r1.ok && !getApiKey()) return;

      await sleep(1200);

      // الجولة 2: نقد فكرة واحدة وتعديل فوري
      setStatus("الجولة 2/3: DeepSeek ينتقد فكرة واحدة...");
      const r2 = await askAgentWithRetry(
        deepseek,
        "أنت ناقد عملي حاد. اختر فكرة واحدة فقط من رد Qwen Coder، واذكر: 1) أضعف نقطة فيها 2) كيف تعالجها خلال أسبوع. حد أقصى 5 أسطر بالعربية.",
        `السؤال: ${question}\nرد Qwen Coder:\n${r1.text}`
      );
      const criticText = r2.ok
        ? r2.text
        : `تعذّر وصول رد الناقد في هذه الجولة (${r2.text}). سأتابع التحكيم بناءً على طرح المعماري.`;

      state.messages.push({
        type: "agent",
        round: 2,
        agentName: deepseek.name,
        role: deepseek.role,
        color: deepseek.color,
        text: criticText,
        error: !r2.ok
      });
      renderFeed();

      await sleep(1200);

      // الجولة 3: قرار نهائي من 3 أسطر فقط
      setStatus("الجولة 3/3: Gemini / Judge يحسم القرار...");
      const r3 = await askAgentWithRetry(
        gemini,
        "أنت القاضي النهائي. أخرج قراراً من 3 أسطر فقط بالضبط: السطر 1: الفكرة الفائزة. السطر 2: أول خطوة تنفيذ اليوم. السطر 3: سؤال توضيحي واحد فقط. ممنوع القوائم الطويلة.",
        `السؤال: ${question}\n\nالمعماري:\n${r1.text}\n\nالناقد:\n${criticText}`
      );
      state.messages.push({
        type: "agent",
        round: 3,
        agentName: gemini.name,
        role: gemini.role,
        color: gemini.color,
        text: r3.text,
        error: !r3.ok
      });
      renderFeed();
      setStatus(r3.ok ? "اكتمل الحوار." : "اكتمل الحوار مع تنبيه اتصال.");
    } finally {
      state.running = false;
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "إرسال للحوار";
      }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", createUI);
  } else {
    createUI();
  }
})();
