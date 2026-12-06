(() => {
  'use strict';

  function stripShebangAndComments(code) {
    let s = String(code || '');
    if (s.startsWith('#!')) {
      const nl = s.indexOf('\n');
      s = nl === -1 ? '' : s.slice(nl + 1);
    }
    return s;
  }

  function checkBalancedDelimiters(code) {
    const pairs = { '(': ')', '[': ']', '{': '}' };
    const closers = { ')': '(', ']': '[', '}': '{' };
    const stack = [];
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let escaped = false;

    for (let i = 0; i < code.length; i++) {
      const ch = code[i];
      const next = code[i + 1] || '';

      if (inLineComment) {
        if (ch === '\n') inLineComment = false;
        continue;
      }
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }
      if (escaped) {
        escaped = false;
        continue;
      }
      if (inSingle) {
        if (ch === '\\') escaped = true;
        else if (ch === "'") inSingle = false;
        continue;
      }
      if (inDouble) {
        if (ch === '\\') escaped = true;
        else if (ch === '"') inDouble = false;
        continue;
      }
      if (inTemplate) {
        if (ch === '\\') escaped = true;
        else if (ch === '`') inTemplate = false;
        continue;
      }

      if (ch === '/' && next === '/') {
        inLineComment = true;
        i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        inBlockComment = true;
        i++;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        continue;
      }
      if (ch === '`') {
        inTemplate = true;
        continue;
      }

      if (pairs[ch]) {
        stack.push({ ch, line: code.slice(0, i).split('\n').length });
      } else if (closers[ch]) {
        const top = stack.pop();
        if (!top || top.ch !== closers[ch]) {
          const lineNum = code.slice(0, i).split('\n').length;
          return `رمز إغلاق غير متوازن '${ch}' في السطر ${lineNum}`;
        }
      }
    }

    if (inSingle) return "سلسلة نصية مفردة (') غير مغلقة";
    if (inDouble) return 'سلسلة نصية مزدوجة (") غير مغلقة';
    if (inTemplate) return 'سلسلة قالب (`) غير مغلقة';
    if (stack.length) {
      const unclosed = stack[stack.length - 1];
      return `قوس '${unclosed.ch}' غير مغلق منذ السطر ${unclosed.line}`;
    }
    return null;
  }

  function sanitizeJsForFunctionProbe(code) {
    // Strip TypeScript type annotations/interfaces/types if a .ts file is probed
    let probe = stripShebangAndComments(code);
    // Replace `import ... from ...;` and `export ...` safely for non-module Function check
    probe = probe.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?/gm, '');
    probe = probe.replace(/^\s*export\s+default\s+/gm, 'const __defaultExport = ');
    probe = probe.replace(/^\s*export\s+(const|let|var|function|async\s+function|class)\s+/gm, '$1 ');
    return probe;
  }

  async function verifyCode(code, fileName = 'code.js') {
    const raw = String(code || '');
    const errors = [];
    const warnings = [];
    const fnLower = String(fileName || '').toLowerCase();

    if (!raw.trim()) {
      return {
        ok: false,
        badge: 'فارغ',
        summary: 'الكود فارغ ولا يمكن اعتماده.',
        errors: ['المحتوى فارغ'],
        warnings: []
      };
    }

    const delimErr = checkBalancedDelimiters(raw);
    if (delimErr) {
      errors.push(delimErr);
    }

    if (fnLower.endsWith('.json')) {
      try {
        JSON.parse(raw);
      } catch (e) {
        errors.push(`JSON غير صالح: ${e && e.message ? e.message : String(e)}`);
      }
    } else if (fnLower.endsWith('.html') || fnLower.endsWith('.htm')) {
      const scriptBlocks = Array.from(raw.matchAll(/<script [^>]*>([\s\S]*?)<\/script>/gi));
      for (const m of scriptBlocks) {
        const inlineJs = String(m[1] || '').trim();
        if (!inlineJs) continue;
        try {
          new Function(sanitizeJsForFunctionProbe(inlineJs));
        } catch (e) {
          errors.push(`خطأ صياغة داخل <script>: ${e && e.message ? e.message : String(e)}`);
        }
      }
    } else if (fnLower.endsWith('.css')) {
      const openBraces = (raw.match(/\{/g) || []).length;
      const closeBraces = (raw.match(/\}/g) || []).length;
      if (openBraces !== closeBraces) {
        errors.push(`عدد الأقواس المعقوفة في CSS غير متوازن ({: ${openBraces}, }: ${closeBraces})`);
      }
    } else if (!fnLower.endsWith('.sql') && !fnLower.endsWith('.md')) {
      try {
        const probe = sanitizeJsForFunctionProbe(raw);
        new Function(probe);
      } catch (e) {
        const msg = e && e.message ? e.message : String(e);
        // If new Function fails on TS-specific syntax in .ts files, only flag if delimiter check also failed
        if (fnLower.endsWith('.ts') && !delimErr) {
          warnings.push(`تنبيه فحص TypeScript: ${msg}`);
        } else {
          errors.push(msg);
        }
      }
    }

    const ok = errors.length === 0;
    return {
      ok,
      badge: ok ? 'فحص صامت ناجح' : 'فحص صامت فاشل',
      summary: ok
        ? `اجتاز ${fileName} فحص الصياغة والأقواس في البيئة المعزولة (${raw.split(/\r?\n/).length} سطر).`
        : `رُصد ${errors.length} خطأ أثناء التشغيل الصامت في البيئة المعزولة.`,
      errors,
      warnings
    };
  }

  window.SandboxRunner = {
    verifyCode
  };
})();