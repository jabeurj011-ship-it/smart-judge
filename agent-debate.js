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
      model: "qwen/qwen-2.5-coder-32b-instruct:free",
      maxTokens: 420,
      temperature: 0.65
    },
    {
      id: "deepseek",
      round: 2,
      name: "DeepSeek",
      role: "ناقد ومفكّر في المخاطر",
      model: "deepseek/deepseek-chat-v3-0324:free",
      maxTokens: 420,
      temperature: 0.5
    },
    {
      id: "gemini",
      round: 3,
      name: "Gemini / Judge",
      role: "حكم نهائي",
      model: "google/gemini-2.0-flash-exp:free",
      maxTokens: 380,
      temperature: 0.35
    }
  ];

  const state = {
    running: false,
    lastQuestion: "",
    verdict: null, // { text, error, modelUsed, fromFallback, elapsedMs }
    deliberation: [], // محفوظة للكواليس فقط
    showAudit: false,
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

  function formatText(str) {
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
      return { ok: false, text: "أدخل مفتاح OpenRouter أولاً من زر «🔑 المفتاح»." };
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
          "X-Title": "Smart Judge Verdict"
        },
        body: JSON.stringify({
          model: selectedModel,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: agent.temperature ?? 0.5,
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
        return { ok: false, text: `رد فارغ من ${agent.name} (${selectedModel}).` };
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
      const res = await askAgent(agent, systemPrompt, userPrompt, 28000, candidates[i]);
      if (res.ok) return res;
      lastResult = res;
      if (i < candidates.length - 1) await sleep(800);
    }
    return lastResult;
  }

  function getPromptsForRound(round, question, draftText, critiqueText) {
    if (round === 1) {
      return {
        system:
          "أنت مصمم حلول ومعماري. صِغ أفضل إجابة عملية ومباشرة لسؤال المستخدم في نقاط مركّزة دون مقدمات إنشائية.",
        user: question
      };
    }
    if (round === 2) {
      return {
        system:
          "أنت مدقق صارم. ابحث عن المغالطات والثغرات والعموميات في المسودة، واذكر كيف تُصحَّح فوراً بإيجاز.",
        user: `السؤال: ${question}\nالمسودة:\n${draftText}`
      };
    }
    return {
      system:
        "أنت الحَكَم النهائي. لا تستعرض الآراء ولا تذكر أسماء الوكلاء. قدّم الجواب الأصوب والأكثر دقة وتنفيذية مباشرة للمستخدم، مع تصحيح أي ضعف ظهر في التدقيق.",
      user: `السؤال: ${question}\n\nالمسودة:\n${draftText}\n\nالتدقيق:\n${critiqueText}`
    };
  }

  function setStatus(txt) {
    const el = document.getElementById("sj-council-status");
    if (el) el.textContent = txt;
  }

  function createUI() {
    if (document.getElementById("sj-council-fab")) return;

    const fab = document.createElement("button");
    fab.id = "sj-council-fab";
    fab.type = "button";
    fab.textContent = "⚖️ الحسم الذكي";
    fab.style.cssText = [
      "position:fixed",
      "left:14px",
      "bottom:14px",
      "z-index:9999",
      "padding:10px 14px",
      "border:0",
      "border-radius:999px",
      "background:#0f766e",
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
          <div style="font-weight:800;font-size:15px;">الجواب الأصوب — حسم صامت</div>
          <div id="sj-council-status" style="font-size:11.5px;color:#64748b;">اكتب سؤالك ليُدقّق في الخلفية ويُحسم</div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="sj-council-key-btn" type="button" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;cursor:pointer;font-size:12px;">🔑 المفتاح</button>
          <button id="sj-council-clear-btn" type="button" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;cursor:pointer;font-size:12px;">مسح</button>
          <button id="sj-council-close-btn" type="button" style="padding:7px 12px;border:0;border-radius:10px;background:#0f172a;color:#fff;cursor:pointer;font-size:12px;">✕</button>
        </div>
      </div>

      <div id="sj-council-key-bar" style="display:none;gap:8px;padding:10px 14px;background:#f0fdfa;border-bottom:1px solid #99f6e4;flex-wrap:wrap;">
        <input id="sj-council-key-input" type="password" placeholder="مفتاح OpenRouter (sk-or-v1-...)" style="flex:1;min-width:190px;padding:8px 10px;border:1px solid #94a3b8;border-radius:10px;background:#fff;" />
        <input id="sj-council-model-input" type="text" placeholder="openrouter/free" style="width:170px;padding:8px 10px;border:1px solid #94a3b8;border-radius:10px;background:#fff;" />
        <button id="sj-council-save-key-btn" type="button" style="padding:8px 14px;border:0;border-radius:10px;background:#0f766e;color:#fff;cursor:pointer;font-weight:700;">حفظ</button>
      </div>

      <div id="sj-council-feed" style="flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:12px;"></div>

      <div style="padding:10px 14px;background:#fff;border-top:1px solid #cbd5e1;display:flex;gap:8px;align-items:flex-end;">
        <textarea id="sj-council-input" rows="2" placeholder="اطرح سؤالك ليُحسم..." style="flex:1;padding:10px 12px;border:1px solid #cbd5e1;border-radius:12px;font-family:inherit;font-size:14px;resize:none;"></textarea>
        <button id="sj-council-send-btn" type="button" style="padding:11px 16px;border:0;border-radius:12px;background:#0f766e;color:#fff;font-weight:700;cursor:pointer;white-space:nowrap;">حسم السؤال</button>
      </div>
    `;
    document.body.appendChild(modal);

    const openModal = () => {
      state.modalOpen = true;
      modal.style.display = "flex";
      renderFeed();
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
      state.lastQuestion = "";
      state.verdict = null;
      state.deliberation = [];
      state.showAudit = false;
      renderFeed();
      setStatus("تم المسح.");
    });

    document.getElementById("sj-council-send-btn").addEventListener("click", () => runSilentVerdict());
    document.getElementById("sj-council-input").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        runSilentVerdict();
      }
    });

    renderFeed();
  }

  function renderFeed() {
    const feed = document.getElementById("sj-council-feed");
    if (!feed) return;

    if (state.running) {
      feed.innerHTML = `
        <div style="padding:16px;border-radius:14px;background:#fff;border:1px solid #cbd5e1;font-size:13.5px;line-height:1.7;">
          <div style="font-weight:700;color:#0f766e;margin-bottom:4px;">جاري التحقق والحسم في الخلفية…</div>
          <div style="color:#64748b;font-size:12.5px;">السؤال: ${escapeHtml(state.lastQuestion)}</div>
        </div>
      `;
      return;
    }

    if (!state.verdict) {
      feed.innerHTML = `
        <div style="padding:14px;border-radius:14px;background:#fff;border:1px solid #e2e8f0;color:#475569;font-size:13.5px;line-height:1.65;">
          تُدار المداولة والنقد بصمت في الخلفية، ولا يظهر لك إلا <strong>الجواب الأصوب</strong>.
        </div>
      `;
      return;
    }

    const v = state.verdict;
    const meta = [
      v.modelUsed ? `المصدر: ${v.modelUsed}` : "",
      v.elapsedMs ? `${(v.elapsedMs / 1000).toFixed(1)} ث` : "",
      v.fromFallback ? "بديل مختصر (تعذر إتمام المداولة الكاملة)" : ""
    ]
      .filter(Boolean)
      .join(" · ");

    const auditHtml =
      state.showAudit && state.deliberation.length
        ? `
          <div style="display:flex;flex-direction:column;gap:8px;margin-top:4px;">
            ${state.deliberation
              .map(
                (d) => `
                  <div style="padding:10px 12px;border-radius:12px;background:#f1f5f9;border:1px solid #e2e8f0;font-size:12.5px;line-height:1.55;">
                    <div style="font-weight:700;color:#334155;margin-bottom:4px;">${escapeHtml(d.label)} ${d.ok ? "" : "— تعذّر"}</div>
                    <div style="white-space:pre-wrap;">${formatText(d.text)}</div>
                  </div>
                `
              )
              .join("")}
          </div>
        `
        : "";

    feed.innerHTML = `
      <div style="align-self:flex-start;max-width:94%;padding:9px 12px;border-radius:12px;background:#e2e8f0;color:#0f172a;font-size:13px;">
        <strong>السؤال:</strong> ${escapeHtml(state.lastQuestion)}
      </div>

      <div style="padding:14px;border-radius:14px;background:#fff;border:1.5px solid ${v.error ? "#fca5a5" : "#99f6e4"};font-size:14px;line-height:1.7;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <strong style="color:${v.error ? "#b91c1c" : "#0f766e"};">الجواب الأصوب</strong>
          <span style="font-size:11.5px;color:#64748b;">${escapeHtml(meta)}</span>
        </div>
        <div style="white-space:pre-wrap;">${formatText(v.text)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
          <button id="sj-copy-verdict-btn" type="button" style="padding:6px 11px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;cursor:pointer;font-size:12px;">نسخ الجواب</button>
          <button id="sj-retry-verdict-btn" type="button" style="padding:6px 11px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;cursor:pointer;font-size:12px;">إعادة الحسم</button>
          ${
            state.deliberation.length
              ? `<button id="sj-toggle-audit-btn" type="button" style="padding:6px 11px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;cursor:pointer;font-size:12px;">${state.showAudit ? "إخفاء الكواليس" : "عرض الكواليس"}</button>`
              : ""
          }
        </div>
      </div>

      ${auditHtml}
    `;

    document.getElementById("sj-copy-verdict-btn")?.addEventListener("click", () => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(v.text).catch(() => {});
      }
      setStatus("تم نسخ الجواب.");
    });

    document.getElementById("sj-retry-verdict-btn")?.addEventListener("click", () => {
      runSilentVerdict(state.lastQuestion);
    });

    document.getElementById("sj-toggle-audit-btn")?.addEventListener("click", () => {
      state.showAudit = !state.showAudit;
      renderFeed();
    });
  }

  async function runSilentVerdict(overrideQuestion = null) {
    if (state.running) return;
    const input = document.getElementById("sj-council-input");
    const question = (overrideQuestion ?? input?.value ?? "").trim();
    if (!question) {
      setStatus("اكتب سؤالاً أولاً.");
      return;
    }

    if (!overrideQuestion && input) input.value = "";
    state.lastQuestion = question;
    state.running = true;
    state.verdict = null;
    state.deliberation = [];
    state.showAudit = false;

    const sendBtn = document.getElementById("sj-council-send-btn");
    if (sendBtn) {
      sendBtn.disabled = true;
      sendBtn.textContent = "يحسم…";
    }
    renderFeed();

    const startedAt = Date.now();
    const [qwen, deepseek, gemini] = AGENTS;

    try {
      if (!getApiKey()) {
        state.verdict = {
          text: "أدخل مفتاح OpenRouter أولاً من زر «🔑 المفتاح» ليتمكن المجلس من التحقق والحسم.",
          error: true
        };
        setStatus("المفتاح غير مضبوط.");
        return;
      }

      setStatus("صياغة المسودة في الخلفية…");
      const p1 = getPromptsForRound(1, question, "", "");
      const r1 = await askAgentSmart(qwen, p1.system, p1.user);
      state.deliberation.push({
        label: "مسودة أولية",
        ok: r1.ok,
        text: r1.text
      });

      await sleep(700);

      setStatus("تدقيق الثغرات في الخلفية…");
      const draftForCritique = r1.ok ? r1.text : `(تعذّر الوصول للمسودة: ${r1.text})`;
      const p2 = getPromptsForRound(2, question, draftForCritique, "");
      const r2 = await askAgentSmart(deepseek, p2.system, p2.user);
      state.deliberation.push({
        label: "تدقيق وملاحظات",
        ok: r2.ok,
        text: r2.text
      });

      await sleep(700);

      setStatus("إصدار الجواب الأصوب…");
      const critiqueForJudge = r2.ok ? r2.text : `(تعذّر الوصول للتدقيق: ${r2.text})`;
      const p3 = getPromptsForRound(3, question, draftForCritique, critiqueForJudge);
      const r3 = await askAgentSmart(gemini, p3.system, p3.user);

      const elapsedMs = Date.now() - startedAt;

      if (r3.ok) {
        state.verdict = {
          text: r3.text,
          error: false,
          modelUsed: r3.modelUsed,
          fromFallback: false,
          elapsedMs
        };
        setStatus("تم الحسم.");
      } else if (r1.ok) {
        // إذا تعذّر الحَكَم الأخير فقط، نعرض المسودة المُجمّعة بوضوح بدل تصفير النتيجة
        state.verdict = {
          text: r1.text,
          error: false,
          modelUsed: r1.modelUsed,
          fromFallback: true,
          elapsedMs
        };
        setStatus("تم عرض أفضل مسودة متاحة (تعذّر الحسم النهائي).");
      } else {
        state.verdict = {
          text: r3.text || r1.text || "تعذّر الوصول إلى المزوّد.",
          error: true,
          elapsedMs
        };
        setStatus("تعذّر الحسم.");
      }
    } finally {
      state.running = false;
      if (sendBtn) {
        sendBtn.disabled = false;
        sendBtn.textContent = "حسم السؤال";
      }
      renderFeed();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", createUI);
  } else {
    createUI();
  }
})();
