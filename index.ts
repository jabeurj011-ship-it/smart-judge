import { serve } from "https://deno.land/std@0.177.0/http/server.ts";

const ALLOWED_ORIGINS = [
  "https://jabeurj011-ship-it.github.io"
];

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin)
    ? origin
    : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS"
  };
}

interface FileEntry { name: string; content: string; }
interface MemberResult {
  name: string;
  participated: boolean;
  totalKeys: number;
  durationMs: number;
  keyUsedIndex?: number;
  reason?: string;
  report?: string;
}
interface ProviderCallResult {
  ok: boolean;
  text?: string;
  error?: string;
  keyIndex?: number;
  durationMs: number;
}
interface OpenAIChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
  message?: string;
}
interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
  }>;
  error?: { message?: string };
}
interface CohereResponse {
  message?: { content?: Array<{ text?: string }> };
}
interface CloudflareResponse {
  result?: {
    response?: string;
    choices?: Array<{ message?: { content?: string } }>;
  };
  errors?: Array<{ message?: string }>;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function getKeys(prefix: string): string[] {
  const keys: string[] = [];
  const base = Deno.env.get(prefix);
  if (base && base.trim()) keys.push(base.trim());
  for (let i = 1; i <= 5; i++) {
    const k = Deno.env.get(`${prefix}_${i}`);
    if (k && k.trim() && !keys.includes(k.trim())) {
      keys.push(k.trim());
    }
  }
  return keys;
}

function extractJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw);
  } catch {
    const cleaned = raw
      .replace(/```json\s*/gi, "")
      .replace(/```\s*/g, "")
      .trim();
    try {
      return JSON.parse(cleaned);
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) {
        try { return JSON.parse(match[0]); } catch { return null; }
      }
      return null;
    }
  }
}

async function safeJsonFetch(
  url: string,
  options: RequestInit,
  timeoutMs = 9500
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal
    });
    const rawText = await res.text();
    clearTimeout(timer);
    let data: Record<string, unknown> | null = null;
    try {
      data = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        status: res.status,
        data: null,
        rawError: rawText.slice(0, 120)
      };
    }
    return { ok: res.ok, status: res.status, data, rawError: "" };
  } catch (e: unknown) {
    clearTimeout(timer);
    const isAbort = e instanceof Error && e.name === "AbortError";
    return {
      ok: false,
      status: 0,
      data: null,
      rawError: isAbort ? "تجاوز الحد السريع (9ث)" : getErrorMessage(e)
    };
  }
}

async function callOpenAICompatible(
  url: string,
  models: string[],
  prompt: string,
  keys: string[],
  providerLabel: string,
  extraHeaders: Record<string, string> = {},
  timeoutMs = 9500
): Promise<ProviderCallResult> {
  const start = Date.now();
  if (keys.length === 0) {
    return {
      ok: false,
      error: `مفتاح ${providerLabel} غير مضاف`,
      durationMs: 0
    };
  }
  let lastErr = `فشل الاتصال بـ ${providerLabel}`;
  for (let kIdx = 0; kIdx < keys.length; kIdx++) {
    for (const model of models) {
      const res = await safeJsonFetch(
        url,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${keys[kIdx]}`,
            ...extraHeaders
          },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
            temperature: 0.1
          })
        },
        timeoutMs
      );
      const payload = res.data as OpenAIChatResponse | null;
      const text = payload?.choices?.[0]?.message?.content;
      if (res.ok && text) {
        const cleaned = String(text)
          .replace(/<think>[\s\S]*?<\/think>/gi, "")
          .trim();
        return {
          ok: true,
          text: cleaned || String(text),
          keyIndex: kIdx + 1,
          durationMs: Date.now() - start
        };
      }
      lastErr =
        payload?.error?.message ||
        payload?.message ||
        res.rawError ||
        `HTTP ${res.status}`;
      if (Date.now() - start > timeoutMs) break;
    }
    if (Date.now() - start > timeoutMs) break;
  }
  return { ok: false, error: lastErr, durationMs: Date.now() - start };
}

async function callGemini(
  prompt: string,
  keys: string[],
  timeoutMs = 9500
): Promise<ProviderCallResult> {
  const start = Date.now();
  if (keys.length === 0) {
    return {
      ok: false,
      error: "مفتاح GEMINI_API_KEY غير مضاف",
      durationMs: 0
    };
  }
  const models = [
    "gemini-2.5-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-3-flash-preview"
  ];
  let lastErr = "فشل الاتصال بـ Gemini";
  for (let kIdx = 0; kIdx < keys.length; kIdx++) {
    for (const model of models) {
      const res = await safeJsonFetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": keys[kIdx]
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.1
            }
          })
        },
        timeoutMs
      );
      const payload = res.data as GeminiResponse | null;
      const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (res.ok && text) {
        return {
          ok: true,
          text,
          keyIndex: kIdx + 1,
          durationMs: Date.now() - start
        };
      }
      lastErr =
        payload?.error?.message ||
        res.rawError ||
        `HTTP ${res.status}`;
      if (Date.now() - start > timeoutMs) break;
    }
    if (Date.now() - start > timeoutMs) break;
  }
  return { ok: false, error: lastErr, durationMs: Date.now() - start };
}

async function callCohere(
  prompt: string,
  keys: string[],
  timeoutMs = 9500
): Promise<ProviderCallResult> {
  const start = Date.now();
  if (keys.length === 0) {
    return {
      ok: false,
      error: "مفتاح COHERE_API_KEY غير مضاف",
      durationMs: 0
    };
  }
  let lastErr = "فشل الاتصال بـ Cohere";
  for (let kIdx = 0; kIdx < keys.length; kIdx++) {
    const res = await safeJsonFetch(
      "https://api.cohere.com/v2/chat",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${keys[kIdx]}`
        },
        body: JSON.stringify({
          model: "command-a-03-2025",
          messages: [{ role: "user", content: prompt }],
          temperature: 0.1
        })
      },
      timeoutMs
    );
    const payload = res.data as CohereResponse | null;
    const text = payload?.message?.content?.[0]?.text;
    if (res.ok && text) {
      return {
        ok: true,
        text,
        keyIndex: kIdx + 1,
        durationMs: Date.now() - start
      };
    }
    lastErr = res.rawError || `HTTP ${res.status}`;
    if (Date.now() - start > timeoutMs) break;
  }
  return { ok: false, error: lastErr, durationMs: Date.now() - start };
}

async function callCloudflare(
  prompt: string,
  accountIds: string[],
  apiTokens: string[],
  models: string[],
  timeoutMs = 9500
): Promise<ProviderCallResult> {
  const start = Date.now();
  if (accountIds.length === 0 || apiTokens.length === 0) {
    return {
      ok: false,
      error: "مفاتيح Cloudflare غير مكتملة",
      durationMs: 0
    };
  }
  let lastErr = "فشل الاتصال بـ Cloudflare";
  for (const model of models) {
    const res = await safeJsonFetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountIds[0]}/ai/run/${model}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiTokens[0]}`
        },
        body: JSON.stringify({
          messages: [{ role: "user", content: prompt }]
        })
      },
      timeoutMs
    );
    const d = res.data as CloudflareResponse | null;
    const text =
      d?.result?.response || d?.result?.choices?.[0]?.message?.content;
    if (res.ok && text) {
      const cleaned = String(text)
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim();
      return {
        ok: true,
        text: cleaned || String(text),
        keyIndex: 1,
        durationMs: Date.now() - start
      };
    }
    lastErr = d?.errors?.[0]?.message || res.rawError || `HTTP ${res.status}`;
    if (Date.now() - start > timeoutMs) break;
  }
  return { ok: false, error: lastErr, durationMs: Date.now() - start };
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const mode = body.mode === "question" ? "question" : "code";
    const files: FileEntry[] = Array.isArray(body.files) ? body.files : [];
    const content = String(body.content || "").trim();
    const targetMember = String(body.target || "all");

    let combinedFiles = "";
    for (const f of files) {
      const safeName = String(f.name || "file").replace(/[^\w.\-\/]/g, "_");
      combinedFiles += `\n--- FILE: ${safeName} ---\n${String(f.content || "").slice(0, 6000)}\n`;
      if (combinedFiles.length >= 6500) break;
    }
    files.length = 0;

    const payloadText = `${content}\n${combinedFiles}`.trim().slice(0, 6800);
    if (!payloadText) {
      return new Response(
        JSON.stringify({ error: "يرجى إدخال كود أو سؤال قبل بدء الفحص." }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" }
        }
      );
    }

    const geminiKeys = getKeys("GEMINI_API_KEY");
    const groqKeys = getKeys("GROQ_API_KEY");
    const openrouterKeys = getKeys("OPENROUTER_API_KEY");
    const cohereKeys = getKeys("COHERE_API_KEY");
    const cfAccountIds = getKeys("CLOUDFLARE_ACCOUNT_ID");
    const cfTokens = getKeys("CLOUDFLARE_API_TOKEN");
    const cerebrasKeys = getKeys("CEREBRAS_API_KEY");
    const mistralKeys = getKeys("MISTRAL_API_KEY");
    const xaiKeys = getKeys("XAI_API_KEY");
    const nvidiaKeys = getKeys("NVIDIA_API_KEY");

    const systemInstruction =
      mode === "code"
        ? `أنت عضو في "مجلس تدقيق الكود". راجع الكود المرفق وأعد النتيجة حصراً بصيغة JSON صالحة ومختصرة جداً:
{
  "confirmed_errors": ["الأخطاء المؤكدة بالعربية مع اسم الملف والسطر"],
  "additional_notes": ["ملاحظات التحسين والأمان بالعربية"],
  "clean_code": "الكود المصحح للأجزاء المعطوبة فقط",
  "detailed_report": "ملخص التحليل بالعربية"
}`
        : `أنت عضو في "مجلس التحليل المعرفي". أجب عن السؤال بدقة وأعد النتيجة حصراً بصيغة JSON صالحة:
{
  "confirmed_errors": ["الحقائق المؤكدة والإجابة المباشرة بالعربية"],
  "additional_notes": ["تفاصيل وسياق إضافي بالعربية"],
  "clean_code": "",
  "detailed_report": "الشرح الكامل بالعربية"
}`;

    const fullPrompt = `${systemInstruction}\n\nالمحتوى:\n${payloadText}`;
    const orHeaders = {
      "HTTP-Referer": "https://jabeurj011-ship-it.github.io/smart-judge/",
      "X-Title": "Smart Judge Lightning"
    };

    const tasks: Array<{
      name: string;
      totalKeys: number;
      promise: Promise<ProviderCallResult>;
    }> = [];

    if (targetMember === "all" || targetMember === "fast") {
      tasks.push(
        {
          name: "OpenAI GPT-OSS (120B)",
          totalKeys: groqKeys.length,
          promise: callOpenAICompatible(
            "https://api.groq.com/openai/v1/chat/completions",
            ["openai/gpt-oss-120b"],
            fullPrompt,
            groqKeys,
            "GROQ_API_KEY",
            {},
            8500
          )
        },
        {
          name: "Cloudflare (Qwen Coder)",
          totalKeys: cfTokens.length,
          promise: callCloudflare(
            fullPrompt,
            cfAccountIds,
            cfTokens,
            ["@cf/qwen/qwen2.5-coder-32b-instruct"],
            9000
          )
        },
        {
          name: "Google Gemini",
          totalKeys: geminiKeys.length,
          promise: callGemini(fullPrompt, geminiKeys, 9000)
        }
      );

      if (cerebrasKeys.length > 0) {
        tasks.push({
          name: "Cerebras (Qwen3 Coder)",
          totalKeys: cerebrasKeys.length,
          promise: callOpenAICompatible(
            "https://api.cerebras.ai/v1/chat/completions",
            ["qwen-3-coder-480b", "llama-3.3-70b"],
            fullPrompt,
            cerebrasKeys,
            "CEREBRAS_API_KEY",
            {},
            8500
          )
        });
      }
    }

    if (targetMember === "all" || targetMember === "deep") {
      tasks.push(
        {
          name: "DeepSeek (R1 Qwen 32B)",
          totalKeys: cfTokens.length,
          promise: callCloudflare(
            fullPrompt,
            cfAccountIds,
            cfTokens,
            [
              "@cf/deepseek-ai/deepseek-r1-distill-qwen-32b",
              "@cf/meta/llama-3.3-70b-instruct-fp8-fast"
            ],
            10500
          )
        },
        {
          name: "Cohere (Command A)",
          totalKeys: cohereKeys.length,
          promise: callCohere(fullPrompt, cohereKeys, 10500)
        },
        {
          name: "Groq (Llama 3.3 70B)",
          totalKeys: groqKeys.length,
          promise: callOpenAICompatible(
            "https://api.groq.com/openai/v1/chat/completions",
            ["llama-3.3-70b-versatile"],
            fullPrompt,
            groqKeys,
            "GROQ_API_KEY",
            {},
            9500
          )
        },
        {
          name: "OpenRouter (Free Router)",
          totalKeys: openrouterKeys.length,
          promise: callOpenAICompatible(
            "https://openrouter.ai/api/v1/chat/completions",
            ["openrouter/free"],
            fullPrompt,
            openrouterKeys,
            "OPENROUTER_API_KEY",
            orHeaders,
            10500
          )
        }
      );

      if (mistralKeys.length > 0) {
        tasks.push({
          name: "Mistral AI (Codestral)",
          totalKeys: mistralKeys.length,
          promise: callOpenAICompatible(
            "https://api.mistral.ai/v1/chat/completions",
            ["codestral-latest", "mistral-small-latest"],
            fullPrompt,
            mistralKeys,
            "MISTRAL_API_KEY",
            {},
            9500
          )
        });
      }

      if (xaiKeys.length > 0) {
        tasks.push({
          name: "xAI Grok (Official)",
          totalKeys: xaiKeys.length,
          promise: callOpenAICompatible(
            "https://api.x.ai/v1/chat/completions",
            ["grok-3-mini-fast", "grok-2-latest"],
            fullPrompt,
            xaiKeys,
            "XAI_API_KEY",
            {},
            10000
          )
        });
      }

      if (nvidiaKeys.length > 0) {
        tasks.push({
          name: "NVIDIA NIM (Qwen Coder)",
          totalKeys: nvidiaKeys.length,
          promise: callOpenAICompatible(
            "https://integrate.api.nvidia.com/v1/chat/completions",
            ["qwen/qwen2.5-coder-32b-instruct"],
            fullPrompt,
            nvidiaKeys,
            "NVIDIA_API_KEY",
            {},
            10000
          )
        });
      }
    }

    const results = await Promise.all(tasks.map((t) => t.promise));
    const members: MemberResult[] = [];
    const parsedReports: Array<{
      name: string;
      parsed: Record<string, unknown>;
      raw: string;
    }> = [];

    results.forEach((res, i) => {
      const meta = tasks[i];
      if (res.ok && res.text) {
        const parsed = extractJson(res.text) || {
          confirmed_errors: [],
          additional_notes: [],
          clean_code: "",
          detailed_report: res.text
        };
        const reportText =
          String(parsed.detailed_report || "") ||
          [
            ...(Array.isArray(parsed.confirmed_errors)
              ? parsed.confirmed_errors
              : []),
            ...(Array.isArray(parsed.additional_notes)
              ? parsed.additional_notes
              : [])
          ].join("\n• ") ||
          res.text;

        members.push({
          name: meta.name,
          participated: true,
          totalKeys: meta.totalKeys,
          durationMs: res.durationMs,
          keyUsedIndex: res.keyIndex,
          report: reportText
        });
        parsedReports.push({ name: meta.name, parsed, raw: res.text });
      } else {
        members.push({
          name: meta.name,
          participated: false,
          totalKeys: meta.totalKeys,
          durationMs: res.durationMs,
          reason:
            meta.totalKeys === 0
              ? "غير مفعّل"
              : res.error || "تجاوز المهلة"
        });
      }
    });

    if (parsedReports.length === 0) {
      return new Response(
        JSON.stringify({
          error: "لم يرد أي عضو ضمن المهلة السريعة. أعد المحاولة."
        }),
        {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" }
        }
      );
    }

    const primary = parsedReports[0];
    const allErrors = new Set<string>();
    const allNotes = new Set<string>();
    let bestCleanCode = "";

    for (const item of parsedReports) {
      const errs = item.parsed.confirmed_errors;
      if (Array.isArray(errs)) {
        errs.forEach((e) => {
          if (typeof e === "string" && e.trim()) allErrors.add(e.trim());
        });
      }
      const notes = item.parsed.additional_notes;
      if (Array.isArray(notes)) {
        notes.forEach((n) => {
          if (typeof n === "string" && n.trim()) allNotes.add(n.trim());
        });
      }
      if (mode === "code") {
        const codeCandidate = String(item.parsed.clean_code || "")
          .replace(/^[\s\S]*?```[\w]*\n?/i, "")
          .replace(/```$/i, "")
          .trim();
        if (!bestCleanCode && codeCandidate) {
          bestCleanCode = codeCandidate;
        }
      }
    }

    return new Response(
      JSON.stringify({
        orchestrator: {
          name: "Local AST + Lightning Router",
          summary: `تمت المعالجة الفورية على ${parsedReports.length} أعضاء نشطين دون انتظار الخادم.`
        },
        members,
        judgeName: primary.name,
        finalAudit: {
          auditorName:
            parsedReports.length > 1
              ? parsedReports[parsedReports.length - 1].name
              : primary.name,
          adjusted: Boolean(bestCleanCode),
          note: `تمت مطابقة ${parsedReports.length} تقارير فورية وإصدار القرار الموحد.`
        },
        verdict: {
          confirmed_errors: Array.from(allErrors),
          additional_notes: Array.from(allNotes),
          clean_code: bestCleanCode
        }
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      }
    );
  } catch (err: unknown) {
    return new Response(
      JSON.stringify({ error: getErrorMessage(err) || "خطأ داخلي" }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" }
      }
    );
  }
});
