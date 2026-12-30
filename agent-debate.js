(function () {
  const KEY_STORAGE = "sj_or_key_v3";
  const MODEL_STORAGE = "sj_or_model_v3";
  const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
  const DEFAULT_MODEL = "openrouter/free";
  const REQUEST_TIMEOUT_MS = 45000;
  const TOTAL_BUDGET_MS = 85000;

  const ROUTE_META = {
    code: { label: "مسار: كود ومنطق", badgeBg: "#dbeafe", badgeColor: "#1d4ed8" },
    strategy: { label: "مسار: منتجات واستراتيجية", badgeBg: "#fef3c7", badgeColor: "#b45309" },
    factual: { label: "مسار: تحقق حقائق وقرارات", badgeBg: "#ccfbf1", badgeColor: "#0f766e" }
  };

  const AGENTS = [
    { id: "draft", round: 1, name: "Draft", maxTokens: 900, temperature: 0.5 },
    { id: "audit", round: 2, name: "Audit", maxTokens: 650, temperature: 0.35 },
    { id: "judge", round: 3, name: "Judge", maxTokens: 900, temperature: 0.25 }
  ];

  const state = {
    running: false,
    lastQuestion: "",
    route: "factual",
    verdict: null,
    deliberation: [],
    showAudit: false,
    modalOpen: false
  };

  function loadPref(key, fallback) {
    try { return (localStorage.getItem(key) || fallback || "").trim(); } catch (_) { return fallback || ""; }
  }
  function savePref(key, val) {
    try { if (val) localStorage.setItem(key, val.trim()); else localStorage.removeItem(key); } catch (_) {}
  }
  function isDeprecatedFreeSlug(model) {
    const m = String(model || "").toLowerCase();
    return m.includes(":free") || m.includes("gemini-2.0-flash-exp");
  }
  function getApiKey() {
    return loadPref(KEY_STORAGE, "") || loadPref("openrouter_api_key", "") || String(window.SJ_OPENROUTER_KEY || "").trim();
  }
  function getModel() {
    const m = loadPref(MODEL_STORAGE, DEFAULT_MODEL) || DEFAULT_MODEL;
    if (isDeprecatedFreeSlug(m)) {
      savePref(MODEL_STORAGE, DEFAULT_MODEL);
      return DEFAULT_MODEL;
    }
    return m;
  }
  function escapeHtml(str) {
    return String(str || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function formatText(str) {
    const cleaned = String(str || "")
      .replace(/^#{1,6}\s*/gm, "")
      .replace(/^\s*---+\s*$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return escapeHtml(cleaned).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function looksLikePromptLeak(text) {
    const t = String(text || "").toLowerCase();
    return [
      "the user wants me to act",
      "internal monologue",
      "scratchpad",
      "two-step prompt",
      "system prompt",
      "audit the draft",
      "produce the final answer"
    ].some((p) => t.includes(p));
  }

  function classifyQuestion(question) {
    const q = String(question || "").toLowerCase();
    const code = ["كود", "برمج", "خطأ", "bug", "api", "sql", "supabase", "github", "js", "python", "html", "css"].filter((k) => q.includes(k)).length;
    const strat = ["فكرة", "تطبيق", "مشروع", "ربح", "تسويق", "سوق", "mvp", "خطة", "اقتراح"].filter((k) => q.includes(k)).length;
    const fact = ["قانون", "نظام", "ترخيص", "ضريبة", "سعر", "تاريخ", "طبي", "رسمي"].filter((k) => q.includes(k)).length;
    if (code > strat && code >= fact) return "code";
    if (strat > code && strat >= fact) return "strategy";
    return fact > 0 ? "factual" : (strat > 0 ? "strategy" : "factual");
  }

  function extractFinalContent(data) {
    const msg = data?.choices?.[0]?.message;
    if (!msg) return "";
    if (typeof msg.content === "string" && msg.content.trim()) return msg.content.trim();
    if (Array.isArray(msg.content)) {
      return msg.content.map((p) => (typeof p === "string" ? p : p?.text || "")).join("\n").trim();
    }
    return "";
  }

  function parseEmptyReason(data, model) {
    const choice = data?.choices?.[0];
    if (!choice) return `رد فارغ من ${model} (لا توجد اختيارات في الاستجابة).`;
    const msg = choice.message || {};
    if (typeof msg.refusal === "string" && msg.refusal.trim()) {
      return `رفض المزوّد (${model}): ${msg.refusal.trim().slice(0, 140)}`;
    }
    const reason = choice.finish_reason || choice.native_finish_reason || "unknown";
    return `رد فارغ من ${model} (finish_reason: ${reason}).`;
  }

  async function askAgent(agent, systemPrompt, userPrompt, modelOverride, timeoutMs = REQUEST_TIMEOUT_MS, maxTokensOverride = null) {
    const apiKey = getApiKey();
    if (!apiKey) return { ok: false, empty: false, text: "أدخل مفتاح OpenRouter أولاً من زر «🔑 المفتاح»." };

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const model = modelOverride || getModel();
    const maxTokens = maxTokensOverride || agent.maxTokens;

    try {
      const res = await fetch(ENDPOINT, {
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
            { role: "user", content: userPrompt }
          ],
          temperature: agent.temperature,
          max_tokens: maxTokens
        }),
        signal: controller ? controller.signal : undefined
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        return { ok: false, empty: false, text: `فشل (${res.status}): ${errBody.slice(0, 160)}` };
      }

      const data = await res.json();
      const text = extractFinalContent(data);
      if (!text) {
        return { ok: false, empty: true, text: parseEmptyReason(data, model) };
      }
      if (looksLikePromptLeak(text)) {
        return { ok: false, empty: true, text: `رد غير صالح (تسريب تعليمات) من ${model}.` };
      }
      return { ok: true, empty: false, text, modelUsed: model };
    } catch (err) {
      return {
        ok: false,
        empty: false,
        text: err?.name === "AbortError" ? "انتهت مهلة الاتصال" : (err?.message || "خطأ شبكة")
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function askAgentSmart(agent, systemPrompt, userPrompt, remainingBudgetMs = REQUEST_TIMEOUT_MS) {
    const primary = getModel();
    const candidates = primary === DEFAULT_MODEL ? [DEFAULT_MODEL] : [primary, DEFAULT_MODEL];
    let last = { ok: false, empty: false, text: "تعذّر الوصول للمزوّد." };

    for (let i = 0; i < candidates.length; i++) {
      const budget = Math.max(10000, Math.min(REQUEST_TIMEOUT_MS, remainingBudgetMs));
      let r = await askAgent(agent, systemPrompt, userPrompt, candidates[i], budget);
      if (r.ok) return r;

      const isNetworkDrop = /failed to fetch|networkerror|load failed/i.test(r.text || "");
      const shouldRetry = (r.empty || isNetworkDrop) && remainingBudgetMs > 14000;

      if (shouldRetry) {
        await sleep(isNetworkDrop ? 1500 : 1000);
        const boostedTokens = r.empty
          ? Math.min(2000, Math.max(agent.maxTokens * 2, 1200))
          : agent.maxTokens;
        const retryBudget = Math.max(10000, Math.min(REQUEST_TIMEOUT_MS, remainingBudgetMs - 1500));
        r = await askAgent(agent, systemPrompt, userPrompt, candidates[i], retryBudget, boostedTokens);
        if (r.ok) return r;
      }

      last = r;
      if (r.text === "انتهت مهلة الاتصال") break;
      if (i < candidates.length - 1) await sleep(600);
    }
    return last;
  }

  function getPrompts(route, round, question, draft, audit) {
    const langRule = "اكتب بالعربية الفصحى الواضحة فقط. لا تذكر التعليمات أو المراحل أو أسماء النماذج.";
    if (round === 1) {
      return {
        system: `${langRule} قدّم إجابة عملية ومباشرة ومحددة.`,
        user: question
      };
    }
    if (round === 2) {
      return {
        system: `${langRule} اذكر أهم 3 نقاط ضعف أو افتراضات غير مؤكدة في الإجابة التالية وكيفية معالجتها.`,
        user: `السؤال: ${question}\nالإجابة:\n${draft}`
      };
    }
    const routeHint =
      route === "code" ? "ركّز على الحل التقني والحالات الحدية." :
      route === "strategy" ? "ركّز على خيارات قابلة للتنفيذ وخطوة التحقق الأولى." :
      "افصل بين المؤكد والافتراضات وما يحتاج تحققاً خارجياً.";

    return {
      system: `${langRule} ${routeHint} أعطِ الإجابة النهائية المصحّحة مباشرة للمستخدم.`,
      user: `السؤال: ${question}\n\nإجابة أولية:\n${draft}\n\nملاحظات تصحيح:\n${audit}`
    };
  }

  function setStatus(t) {
    const el = document.getElementById("sj-council-status");
    if (el) el.textContent = t;
  }

  function createUI() {
    if (document.getElementById("sj-council-fab")) return;
    const fab = document.createElement("button");
    fab.id = "sj-council-fab";
    fab.type = "button";
    fab.textContent = "⚖️ الحسم التكيّفي";
    fab.style.cssText = "position:fixed;left:14px;bottom:14px;z-index:9999;padding:10px 14px;border:0;border-radius:999px;background:#0f766e;color:#fff;font-weight:700;font-size:13px;box-shadow:0 6px 20px rgba(15,23,42,0.22);cursor:pointer;";
    document.body.appendChild(fab);

    const modal = document.createElement("div");
    modal.id = "sj-council-modal";
    modal.style.cssText = "position:fixed;inset:0;z-index:10000;display:none;flex-direction:column;background:#f8fafc;color:#0f172a;direction:rtl;font-family:inherit;";
    modal.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;background:#fff;border-bottom:1px solid #cbd5e1;">
        <div>
          <div style="font-weight:800;font-size:15px;">الجواب الأصوب — حسم صامت</div>
          <div id="sj-council-status" style="font-size:11.5px;color:#64748b;">جاهز</div>
        </div>
        <div style="display:flex;gap:6px;">
          <button id="sj-council-key-btn" type="button" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;cursor:pointer;font-size:12px;">🔑 المفتاح</button>
          <button id="sj-council-clear-btn" type="button" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:10px;background:#fff;cursor:pointer;font-size:12px;">مسح</button>
          <button id="sj-council-close-btn" type="button" style="padding:7px 12px;border:0;border-radius:10px;background:#0f766e;color:#fff;cursor:pointer;font-size:12px;">✕</button>
        </div>
      </div>
      <div id="sj-council-key-bar" style="display:none;gap:8px;padding:10px 14px;background:#f0fdfa;border-bottom:1px solid #99f6e4;flex-wrap:wrap;">
        <input id="sj-council-key-input" type="password" placeholder="مفتاح OpenRouter (sk-or-v1-...)" style="flex:1;min-width:190px;padding:8px 10px;border:1px solid #94a3b8;border-radius:10px;background:#fff;" />
        <input id="sj-council-model-input" type="text" placeholder="openrouter/free" style="width:170px;padding:8px 10px;border:1px solid #94a3b8;border-radius:10px;background:#fff;" />
        <button id="sj-council-save-key-btn" type="button" style="padding:8px 14px;border:0;border-radius:10px;background:#0f766e;color:#fff;cursor:pointer;font-weight:700;">حفظ</button>
      </div>
      <div id="sj-council-feed" style="flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:12px;"></div>
      <div style="padding:10px 14px;background:#fff;border-top:1px solid #cbd5e1;display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap;">
        <textarea id="sj-council-input" rows="2" placeholder="اطرح سؤالك..." style="flex:1;min-width:180px;padding:10px 12px;border:1px solid #cbd5e1;border-radius:12px;font-family:inherit;font-size:14px;resize:none;"></textarea>
        <button id="sj-council-fast-btn" type="button" style="padding:11px 12px;border:1px solid #0f766e;border-radius:12px;background:#f0fdfa;color:#0f766e;font-weight:700;cursor:pointer;white-space:nowrap;">سريع</button>
        <button id="sj-council-send-btn" type="button" style="padding:11px 16px;border:0;border-radius:12px;background:#0f766e;color:#fff;font-weight:700;cursor:pointer;white-space:nowrap;">حسم السؤال</button>
      </div>
    `;
    document.body.appendChild(modal);

    fab.addEventListener("click", () => { state.modalOpen = true; modal.style.display = "flex"; renderFeed(); });
    document.getElementById("sj-council-close-btn").addEventListener("click", () => { state.modalOpen = false; modal.style.display = "none"; });
    document.getElementById("sj-council-key-btn").addEventListener("click", () => {
      const bar = document.getElementById("sj-council-key-bar");
      bar.style.display = bar.style.display !== "flex" ? "flex" : "none";
      document.getElementById("sj-council-key-input").value = getApiKey();
      document.getElementById("sj-council-model-input").value = getModel();
    });
    document.getElementById("sj-council-save-key-btn").addEventListener("click", () => {
      savePref(KEY_STORAGE, document.getElementById("sj-council-key-input").value);
      const chosen = document.getElementById("sj-council-model-input").value || DEFAULT_MODEL;
      savePref(MODEL_STORAGE, isDeprecatedFreeSlug(chosen) ? DEFAULT_MODEL : chosen);
      document.getElementById("sj-council-key-bar").style.display = "none";
      setStatus("تم الحفظ.");
    });
    document.getElementById("sj-council-clear-btn").addEventListener("click", () => {
      if (state.running) return;
      state.lastQuestion = ""; state.verdict = null; state.deliberation = []; state.showAudit = false;
      renderFeed(); setStatus("تم المسح.");
    });
    document.getElementById("sj-council-send-btn").addEventListener("click", () => runAdaptiveVerdict(null, false));
    document.getElementById("sj-council-fast-btn").addEventListener("click", () => runAdaptiveVerdict(null, true));
    renderFeed();
  }

  function renderFeed() {
    const feed = document.getElementById("sj-council-feed");
    if (!feed) return;
    const meta = ROUTE_META[state.route] || ROUTE_META.factual;

    if (state.running) {
      feed.innerHTML = `<div style="padding:16px;border-radius:14px;background:#fff;border:1px solid #cbd5e1;">جاري التحقق والحسم في الخلفية…</div>`;
      return;
    }
    if (!state.verdict) {
      feed.innerHTML = `<div style="padding:14px;border-radius:14px;background:#fff;border:1px solid #e2e8f0;color:#475569;">اكتب سؤالك ليُدقّق بصمت ويُعرض الجواب النهائي فقط.</div>`;
      return;
    }

    const v = state.verdict;
    const auditHtml = state.showAudit && state.deliberation.length
      ? state.deliberation.map((d) => `<div style="padding:10px 12px;border-radius:12px;background:#f1f5f9;font-size:12.5px;"><strong>${escapeHtml(d.label)}:</strong><div style="white-space:pre-wrap;margin-top:4px;">${formatText(d.text)}</div></div>`).join("")
      : "";

    const tag = v.fallback ? " · إنقاذ تلقائي" : "";
    feed.innerHTML = `
      <div style="padding:9px 12px;border-radius:12px;background:#e2e8f0;font-size:13px;"><strong>السؤال:</strong> ${escapeHtml(state.lastQuestion)}</div>
      <div style="padding:14px;border-radius:14px;background:#fff;border:1.5px solid ${v.error ? "#fca5a5" : "#99f6e4"};font-size:14px;line-height:1.7;">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <span style="padding:2px 9px;border-radius:999px;background:${meta.badgeBg};color:${meta.badgeColor};font-size:11.5px;font-weight:700;">${escapeHtml(meta.label)}</span>
          <span style="font-size:11.5px;color:#64748b;">${escapeHtml([v.modelUsed, v.elapsedMs ? `${(v.elapsedMs / 1000).toFixed(1)} ث` : "", tag.replace(/^ · /, "")].filter(Boolean).join(" · "))}</span>
        </div>
        <div style="white-space:pre-wrap;">${formatText(v.text)}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
          <button id="sj-copy-btn" type="button" style="padding:6px 11px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;cursor:pointer;font-size:12px;">نسخ</button>
          <button id="sj-retry-btn" type="button" style="padding:6px 11px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;cursor:pointer;font-size:12px;">إعادة الحسم</button>
          <button id="sj-audit-btn" type="button" style="padding:6px 11px;border:1px solid #cbd5e1;border-radius:9px;background:#fff;cursor:pointer;font-size:12px;">${state.showAudit ? "إخفاء الكواليس" : "عرض الكواليس"}</button>
        </div>
      </div>
      ${auditHtml}
    `;

    document.getElementById("sj-copy-btn")?.addEventListener("click", () => navigator.clipboard?.writeText(v.text).catch(() => {}));
    document.getElementById("sj-retry-btn")?.addEventListener("click", () => runAdaptiveVerdict(state.lastQuestion, false));
    document.getElementById("sj-audit-btn")?.addEventListener("click", () => { state.showAudit = !state.showAudit; renderFeed(); });
  }

  async function runAdaptiveVerdict(overrideQuestion = null, fastMode = false) {
    if (state.running) return;
    const input = document.getElementById("sj-council-input");
    const question = (overrideQuestion ?? input?.value ?? "").trim();
    if (!question) { setStatus("اكتب سؤالاً أولاً."); return; }

    if (!overrideQuestion && input) input.value = "";
    state.lastQuestion = question;
    state.route = classifyQuestion(question);
    state.running = true;
    state.verdict = null;
    state.deliberation = [];
    state.showAudit = false;
    renderFeed();

    const startedAt = Date.now();
    const remaining = () => TOTAL_BUDGET_MS - (Date.now() - startedAt);
    const [draftAgent, auditAgent, judgeAgent] = AGENTS;

    try {
      setStatus(fastMode ? "وضع سريع: صياغة…" : "1/3 صياغة…");
      const p1 = getPrompts(state.route, 1, question, "", "");
      const r1 = await askAgentSmart(draftAgent, p1.system, p1.user, remaining());
      state.deliberation.push({ label: "صياغة", text: r1.text });

      if (fastMode) {
        const elapsedMs = Date.now() - startedAt;
        if (r1.ok) {
          state.verdict = { text: r1.text, error: false, modelUsed: r1.modelUsed, elapsedMs };
          setStatus("تم (وضع سريع).");
        } else {
          state.verdict = { text: r1.text || "تعذّر الوصول للمزوّد.", error: true, elapsedMs };
          setStatus("تعذّر الحسم.");
        }
        return;
      }

      if (remaining() < 12000) {
        const elapsedMs = Date.now() - startedAt;
        state.verdict = r1.ok
          ? { text: r1.text, error: false, modelUsed: r1.modelUsed, fallback: true, elapsedMs }
          : { text: r1.text || "انتهت مهلة الاتصال", error: true, elapsedMs };
        setStatus(r1.ok ? "تم عرض أفضل إجابة متاحة." : "انتهت مهلة الاتصال.");
        return;
      }

      await sleep(400);
      setStatus("2/3 تدقيق…");
      const p2 = getPrompts(state.route, 2, question, r1.ok ? r1.text : "", "");
      const r2 = await askAgentSmart(auditAgent, p2.system, p2.user, remaining());
      state.deliberation.push({ label: "تدقيق", text: r2.text });

      if (remaining() < 12000) {
        const elapsedMs = Date.now() - startedAt;
        const best = r2.ok ? r2.text : (r1.ok ? r1.text : "انتهت مهلة الاتصال");
        state.verdict = { text: best, error: !(r1.ok || r2.ok), modelUsed: r2.modelUsed || r1.modelUsed, fallback: true, elapsedMs };
        setStatus("تم عرض أفضل إجابة متاحة.");
        return;
      }

      await sleep(400);
      setStatus("3/3 حسم…");
      const p3 = getPrompts(state.route, 3, question, r1.ok ? r1.text : "", r2.ok ? r2.text : "");
      const r3 = await askAgentSmart(judgeAgent, p3.system, p3.user, remaining());

      const elapsedMs = Date.now() - startedAt;
      if (r3.ok) {
        state.verdict = { text: r3.text, error: false, modelUsed: r3.modelUsed, elapsedMs };
        setStatus("تم الحسم.");
      } else if (r2.ok) {
        state.verdict = { text: r2.text, error: false, modelUsed: r2.modelUsed, fallback: true, elapsedMs };
        setStatus("تم عرض أفضل إجابة متاحة.");
      } else if (r1.ok) {
        state.verdict = { text: r1.text, error: false, modelUsed: r1.modelUsed, fallback: true, elapsedMs };
        setStatus("تم عرض أفضل إجابة متاحة.");
      } else {
        state.verdict = { text: r3.text || r2.text || r1.text || "تعذّر الوصول للمزوّد.", error: true, elapsedMs };
        setStatus("تعذّر الحسم.");
      }
    } finally {
      state.running = false;
      renderFeed();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", createUI);
  else createUI();
})();
