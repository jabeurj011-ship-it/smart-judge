// Smart Judge — smart-analyzer.js (تحليل محلي ذكي وتجميع موحد للنتائج)
(() => {
  'use strict';

  const FREE_PROVIDERS = [
    { id: 'gemini', name: 'Gemini', defaultModel: 'gemini-2.5-flash', free: true },
    { id: 'groq', name: 'Groq (GPT-OSS)', defaultModel: 'openai/gpt-oss-120b', free: true },
    { id: 'openrouter', name: 'OpenRouter', defaultModel: 'openrouter/free', free: true },
    { id: 'cerebras', name: 'Cerebras', defaultModel: 'llama-3.3-70b', free: true },
    { id: 'cohere', name: 'Cohere', defaultModel: 'command-r-plus', free: true },
    { id: 'cloudflare', name: 'Cloudflare AI', defaultModel: '@cf/meta/llama-3.1-8b-instruct', free: true },
    { id: 'deepseek', name: 'DeepSeek', defaultModel: 'deepseek-chat', free: true },
    { id: 'mistral', name: 'Mistral', defaultModel: 'mistral-small-latest', free: true },
    { id: 'chatgpt', name: 'ChatGPT', defaultModel: 'gpt-4o-mini', free: false },
    { id: 'claude', name: 'Claude', defaultModel: 'claude-3-5-haiku-latest', free: false },
    { id: 'meta', name: 'Meta AI', defaultModel: 'llama-3.3-70b', free: true }
  ];

  function analyzeFileContent(fileName, content) {
    const text = String(content || '');
    const lines = text.split(/\r?\n/);
    const ext = String(fileName || '').split('.').pop().toLowerCase();
    const isEdgeFunction = /(^|\/)index\.ts$/i.test(fileName || '') || /Deno\.serve\s*\(/i.test(text);
    const findings = [];

    if (!text.trim()) {
      findings.push('الملف فارغ ولا يحتوي على نص قابل للقراءة.');
    }

    if (!isEdgeFunction && /innerHTML\s*=/.test(text)) {
      findings.push('تنبيه أمني: استخدام innerHTML مباشرة قد يعرّض الواجهة لـ XSS إذا لم يُعقّم النص.');
    }

    if (/\.src\s*=/.test(text) && !/https?:\/\//i.test(text)) {
      findings.push('ملاحظة: تحقق من مصدر إسناد خاصية .src قبل تمرير قيم خارجية.');
    }

    if (/supabase\.from\s*\(/.test(text)) {
      findings.push('ملاحظة قاعدة بيانات: تم رصد استعلام supabase.from؛ تأكد من سياسات RLS وصلاحيات الحقول.');
    }

    if (/(api_key|secret_key|password|token)\s*=\s*['"][^'"]{8,}['"]/i.test(text)) {
      findings.push('تحذير أمني: تم رصد قيمة تبدو كمفتاح أو سر نصي داخل الملف.');
    }

    if ((ext === 'js' || ext === 'ts') && /\beval\s*\(/.test(text)) {
      findings.push('ملاحظة برمجية: استخدام eval قد يسبب ثغرات أمنية ومشاكل أداء.');
    }

    const openBrace = (text.match(/\{/g) || []).length;
    const closeBrace = (text.match(/\}/g) || []).length;
    if (openBrace !== closeBrace) {
      findings.push(`تنبيه بنية: عدم توازن الأقواس المعقوفة ({ = ${openBrace} ، } = ${closeBrace}).`);
    }

    return {
      fileName: fileName || 'attached.txt',
      extension: ext,
      isEdgeFunction,
      lineCount: lines.length,
      charCount: text.length,
      findings
    };
  }

  function buildCombinedPrompt(userPrompt, fileAnalysis, rawFileText) {
    const parts = [];
    if (userPrompt && userPrompt.trim()) {
      parts.push(`المطلوب:\n${userPrompt.trim()}`);
    }
    if (fileAnalysis) {
      parts.push(
        `معلومات الملف المرفق: ${fileAnalysis.fileName} (${fileAnalysis.lineCount} سطر، ${fileAnalysis.charCount} حرف)`
      );
      if (fileAnalysis.findings.length) {
        parts.push(`ملاحظات الفحص المحلي:\n- ${fileAnalysis.findings.join('\n- ')}`);
      }
      if (rawFileText) {
        parts.push(`محتوى الملف:\n\`\`\`\n${rawFileText.slice(0, 12000)}\n\`\`\``);
      }
    }
    return parts.join('\n\n');
  }

  function synthesizeJudgeResponses(responses) {
    const valid = (responses || []).filter((r) => r && r.ok && String(r.text || '').trim());
    if (!valid.length) {
      return 'لم يتم استلام رد ناجح من النماذج المحددة. تحقق من مفاتيح Secrets في Supabase أو أعد المحاولة.';
    }
    if (valid.length === 1) {
      return `[${valid[0].provider}]\n${valid[0].text.trim()}`;
    }
    const sections = valid.map(
      (item, idx) => `--- ${idx + 1}) ${item.provider} ---\n${item.text.trim()}`
    );
    return `الخلاصة الموحّدة (${valid.length} نماذج):\n\n${sections.join('\n\n')}`;
  }

  window.SmartAnalyzer = {
    FREE_PROVIDERS,
    analyzeFileContent,
    buildCombinedPrompt,
    synthesizeJudgeResponses
  };
})();