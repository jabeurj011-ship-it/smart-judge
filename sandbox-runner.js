(() => {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 2800;

  function detectType(fileName, code) {
    const name = String(fileName || '').toLowerCase().trim();
    if (name.endsWith('.html') || name.endsWith('.htm')) return 'html';
    if (name.endsWith('.css')) return 'css';
    if (name.endsWith('.json')) return 'json';
    if (name.endsWith('.ts') || name.endsWith('.tsx')) return 'ts';
    if (name.endsWith('.js') || name.endsWith('.mjs') || name.endsWith('.cjs')) return 'js';

    const sample = String(code || '').trim();
    if (/^<!doctype\s+html/i.test(sample) || /<html[\s>]/i.test(sample) || /<body[\s>]/i.test(sample)) {
      return 'html';
    }
    if ((sample.startsWith('{') && sample.endsWith('}')) || (sample.startsWith('[') && sample.endsWith(']'))) {
      try {
        JSON.parse(sample);
        return 'json';
      } catch (_) {}
    }
    if (/\binterface\s+\w+|\bimport\s+.*from\s+["']https?:\/\//.test(sample)) {
      return 'ts';
    }
    return 'js';
  }

  function checkDelimiters(code) {
    const errors = [];
    const stack = [];
    const pairs = { '{': '}', '(': ')', '[': ']' };
    const closing = { '}': '{', ')': '(', ']': '[' };
    let inSingle = false;
    let inDouble = false;
    let inTemplate = false;
    let inLineComment = false;
    let inBlockComment = false;
    let escaped = false;
    let line = 1;

    for (let i = 0; i < code.length; i++) {
      const ch = code[i];
      const next = code[i + 1] || '';

      if (ch === '\n') {
        line++;
        inLineComment = false;
        escaped = false;
        continue;
      }

      if (inLineComment) continue;
      if (inBlockComment) {
        if (ch === '*' && next === '/') {
          inBlockComment = false;
          i++;
        }
        continue;
      }

      if (inSingle || inDouble || inTemplate) {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\') {
          escaped = true;
          continue;
        }
        if (inSingle && ch === "'") inSingle = false;
        else if (inDouble && ch === '"') inDouble = false;
        else if (inTemplate && ch === '`') inTemplate = false;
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
      if (ch === "'") { inSingle = true; continue; }
      if (ch === '"') { inDouble = true; continue; }
      if (ch === '`') { inTemplate = true; continue; }

      if (pairs[ch]) {
        stack.push({ ch, line });
      } else if (closing[ch]) {
        if (!stack.length || stack[stack.length - 1].ch !== closing[ch]) {
          errors.push(`قوس إغلاق غير متوقع '${ch}' في السطر ${line}`);
        } else {
          stack.pop();
        }
      }
    }

    if (inSingle || inDouble || inTemplate) {
      errors.push('يوجد نص (String/Template) غير مغلق في الملف.');
    }
    if (inBlockComment) {
      errors.push('يوجد تعليق متعدد الأسطر /* غير مغلق.');
    }
    if (stack.length) {
      const last = stack[stack.length - 1];
      errors.push(`قوس مفتوح '${last.ch}' في السطر ${last.line} لم يُغلق.`);
    }
    return errors;
  }

  function runInHiddenIframe(srcdoc, timeoutMs = DEFAULT_TIMEOUT_MS) {
    return new Promise((resolve) => {
      const runId = 'sj_sb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const start = performance.now();
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';

      let settled = false;

      function cleanup() {
        window.removeEventListener('message', onMessage);
        clearTimeout(timer);
        if (iframe.parentNode) {
          iframe.parentNode.removeChild(iframe);
        }
      }

      function finish(result) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          ...result,
          durationMs: Math.round(performance.now() - start)
        });
      }

      function onMessage(ev) {
        const data = ev.data;
        if (!data || data.__sjSandboxId !== runId) return;
        finish({
          ok: Boolean(data.ok),
          errors: Array.isArray(data.errors) ? data.errors : [],
          warnings: Array.isArray(data.warnings) ? data.warnings : [],
          mode: data.mode || 'runtime'
        });
      }

      window.addEventListener('message', onMessage);

      const timer = setTimeout(() => {
        finish({
          ok: false,
          errors: ['تجاوز الاختبار المهلة الزمنية (قد توجد حلقة لا نهائية أو كود معلّق).'],
          warnings: [],
          mode: 'runtime'
        });
      }, timeoutMs);

      iframe.srcdoc = srcdoc.replace(/__SJ_RUN_ID__/g, runId);
      document.body.appendChild(iframe);
    });
  }

  function buildJsSrcdoc(code) {
    const safeJsonCode = JSON.stringify(code).replace(/<\/script/gi, '<\\/script');
    return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body>
<script>
(function() {
  var RUN_ID = '__SJ_RUN_ID__';
  var errors = [];
  var warnings = [];
  var sent = false;

  function report() {
    if (sent) return;
    sent = true;
    parent.postMessage({
      __sjSandboxId: RUN_ID,
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      mode: 'runtime'
    }, '*');
  }

  window.alert = function() {};
  window.confirm = function() { return false; };
  window.prompt = function() { return ''; };
  window.open = function() { return null; };
  window.fetch = function() {
    warnings.push('تم حجب طلب fetch خارجي أثناء الاختبار الصامت.');
    return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };

  var origErr = console.error;
  console.error = function() {
    var msg = Array.prototype.slice.call(arguments).map(function(a) {
      return typeof a === 'object' ? JSON.stringify(a) : String(a);
    }).join(' ');
    if (msg) errors.push('console.error: ' + msg);
    if (origErr) origErr.apply(console, arguments);
  };

  window.addEventListener('error', function(e) {
    var loc = e.lineno ? ' (السطر ' + e.lineno + ')' : '';
    errors.push((e.message || 'خطأ تشغيل غير معروف') + loc);
  });

  window.addEventListener('unhandledrejection', function(e) {
    var reason = e && e.reason ? (e.reason.message || String(e.reason)) : 'Promise مرفوض بدون معالجة';
    errors.push('UnhandledRejection: ' + reason);
  });

  var sourceCode = ${safeJsonCode};

  try {
    new Function(sourceCode);
  } catch (syntaxErr) {
    errors.push('SyntaxError: ' + (syntaxErr && syntaxErr.message ? syntaxErr.message : String(syntaxErr)));
    report();
    return;
  }

  try {
    var script = document.createElement('script');
    script.textContent = sourceCode;
    document.body.appendChild(script);
  } catch (runErr) {
    errors.push('RuntimeError: ' + (runErr && runErr.message ? runErr.message : String(runErr)));
  }

  setTimeout(report, 260);
})();
<\/script>
</body>
</html>`;
  }

  function buildHtmlSrcdoc(htmlCode) {
    const probe = `<script>
(function() {
  var RUN_ID = '__SJ_RUN_ID__';
  var errors = [];
  var warnings = [];
  var sent = false;

  function report() {
    if (sent) return;
    sent = true;
    parent.postMessage({
      __sjSandboxId: RUN_ID,
      ok: errors.length === 0,
      errors: errors,
      warnings: warnings,
      mode: 'runtime'
    }, '*');
  }

  window.alert = function() {};
  window.confirm = function() { return false; };
  window.prompt = function() { return ''; };
  window.open = function() { return null; };

  window.addEventListener('error', function(e) {
    var loc = e.lineno ? ' (السطر ' + e.lineno + ')' : '';
    errors.push((e.message || 'خطأ داخل الصفحة') + loc);
  });

  window.addEventListener('unhandledrejection', function(e) {
    var reason = e && e.reason ? (e.reason.message || String(e.reason)) : 'Promise مرفوض';
    errors.push('UnhandledRejection: ' + reason);
  });

  var origErr = console.error;
  console.error = function() {
    var msg = Array.prototype.slice.call(arguments).map(String).join(' ');
    if (msg) errors.push('console.error: ' + msg);
    if (origErr) origErr.apply(console, arguments);
  };

  window.addEventListener('load', function() {
    setTimeout(report, 300);
  });
  setTimeout(report, 1800);
})();
<\/script>`;

    if (/<head[^>]*>/i.test(htmlCode)) {
      return htmlCode.replace(/<head[^>]*>/i, (m) => m + '\n' + probe);
    }
    return probe + '\n' + htmlCode;
  }

  async function verifyCode(code, fileName) {
    const start = performance.now();
    const text = String(code || '').trim();
    const type = detectType(fileName, text);

    if (!text) {
      return {
        ok: false,
        type,
        badge: 'لا يوجد كود',
        summary: 'الكود فارغ ولا يمكن اختباره.',
        errors: ['الكود فارغ.'],
        warnings: [],
        durationMs: 0
      };
    }

    if (type === 'json') {
      try {
        JSON.parse(text);
        return {
          ok: true,
          type,
          badge: 'مُختبر (JSON) ✓',
          summary: 'صيغة JSON سليمة 100% وخالية من أخطاء البنية.',
          errors: [],
          warnings: [],
          durationMs: Math.round(performance.now() - start)
        };
      } catch (e) {
        return {
          ok: false,
          type,
          badge: 'خطأ صيغة JSON ✗',
          summary: 'رُصد خطأ في بنية JSON.',
          errors: [e && e.message ? e.message : String(e)],
          warnings: [],
          durationMs: Math.round(performance.now() - start)
        };
      }
    }

    if (type === 'css') {
      const delimErrors = checkDelimiters(text);
      const ok = delimErrors.length === 0;
      return {
        ok,
        type,
        badge: ok ? 'مُختبر (CSS) ✓' : 'خطأ تنسيق CSS ✗',
        summary: ok ? 'أقواس وقواعد CSS متوازنة وسليمة.' : 'رُصدت أخطاء في أقواس أو بنية CSS.',
        errors: delimErrors,
        warnings: [],
        durationMs: Math.round(performance.now() - start)
      };
    }

    if (type === 'ts') {
      const delimErrors = checkDelimiters(text);
      const ok = delimErrors.length === 0;
      return {
        ok,
        type,
        badge: ok ? 'فحص بنيوي (TS) ✓' : 'خلل بنيوي (TS) ✗',
        summary: ok
          ? 'تم التحقق البنيوي من توازن الأقواس والنصوص (ملفات TypeScript/Deno تُشغَّل على الخادم).'
          : 'رُصدت أخطاء بنيوية في ملف TypeScript قبل النشر.',
        errors: delimErrors,
        warnings: ['التشغيل الفعلي لـ Deno/TS يتم على Supabase، وهنا تم التحقق من سلامة البنية والأقواس.'],
        durationMs: Math.round(performance.now() - start)
      };
    }

    if (type === 'html') {
      const res = await runInHiddenIframe(buildHtmlSrcdoc(text));
      return {
        ok: res.ok,
        type,
        badge: res.ok ? 'مُختبر بالتشغيل ✓' : 'أخطاء تشغيل ✗',
        summary: res.ok
          ? `تم تشغيل صفحة HTML بصمت في بيئة معزولة خلال ${res.durationMs}ms دون أي أخطاء.`
          : `رُصد ${res.errors.length} خطأ أثناء التشغيل الصامت لصفحة HTML.`,
        errors: res.errors,
        warnings: res.warnings,
        durationMs: res.durationMs
      };
    }

    // JavaScript default
    const res = await runInHiddenIframe(buildJsSrcdoc(text));
    return {
      ok: res.ok,
      type: 'js',
      badge: res.ok ? 'مُختبر بالتشغيل ✓' : 'أخطاء تشغيل ✗',
      summary: res.ok
        ? `اجتاز الكود فحص النحو (Syntax) والتشغيل الصامت في بيئة معزولة خلال ${res.durationMs}ms دون أي أخطاء.`
        : `رُصد ${res.errors.length} خطأ أثناء التشغيل الصامت في البيئة المعزولة.`,
      errors: res.errors,
      warnings: res.warnings,
      durationMs: res.durationMs
    };
  }

  window.SandboxRunner = {
    detectType,
    verifyCode
  };
})();