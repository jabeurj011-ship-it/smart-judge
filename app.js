(() => {
  'use strict';

  const A = window.SmartAnalyzer || {};
  const C = window.CouncilClient || {};
  const Arch = window.SmartJudgeArchive || null;
  const $ = (id) => document.getElementById(id);

  const STORAGE_KEY = 'smart_judge_history_v1';
  const SELECTED_KEY = 'smart_judge_selected_providers_v1';

  const state = {
    selectedProviders: JSON.parse(
      localStorage.getItem(SELECTED_KEY) || '["gemini","groq","openrouter","deepseek","cohere"]'
    ),
    history: JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'),
    attachedFileName: '',
    attachedFileText: '',
    attachedAnalysis: null
  };

  function setStatus(msg) {
    const el = $('statusText');
    if (el) el.textContent = msg;
  }

  function saveState() {
    localStorage.setItem(SELECTED_KEY, JSON.stringify(state.selectedProviders));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.history.slice(0, 30)));
  }

  function renderProviders() {
    const bar = $('providersBar');
    if (!bar || !Array.isArray(A.FREE_PROVIDERS)) return;
    bar.innerHTML = A.FREE_PROVIDERS.map((p) => {
      const active = state.selectedProviders.includes(p.id);
      return `
        <button type="button" data-pid="${p.id}" class="sj-provider-pill ${active ? 'active' : ''}">
          <span>${active ? '✓' : '+'}</span>
          <span>${p.name}</span>
        </button>
      `;
    }).join('');
    if ($('activeProvidersCount')) {
      $('activeProvidersCount').textContent = `${state.selectedProviders.length} مزود نشط`;
    }
  }

  function normalizeHistoryItems(items) {
    if (!Array.isArray(items)) return [];
    return items.map((item) => ({
      id: item.id || String(Date.now()),
      title: item.title || item.prompt_preview || 'جلسة فحص',
      time: item.created_at ? new Date(item.created_at).toLocaleString('ar-TN') : item.time || '',
      summary:
        item.verdict?.detailed_report ||
        item.verdict?.clean_code ||
        item.prompt_preview ||
        item.summary ||
        ''
    }));
  }

  function renderHistory() {
    const list = $('historyList');
    if (!list) return;
    const rows =
      Arch && typeof Arch.listLocal === 'function' ? normalizeHistoryItems(Arch.listLocal()) : state.history;
    if (!rows.length) {
      list.innerHTML = '<div class="sj-history-item">لا توجد محادثات محفوظة بعد.</div>';
      return;
    }
    list.innerHTML = rows
      .map(
        (h, idx) => `
      <div class="sj-history-item">
        <div class="sj-history-meta">
          <strong>${h.title}</strong>
          <span class="sj-sub">${h.time}</span>
        </div>
        ${h.summary ? `<div class="sj-code-box sj-small-box">${String(h.summary).slice(0, 500)}</div>` : ''}
        <div class="sj-actions">
          <button type="button" data-restore-idx="${idx}" class="sj-btn sj-btn-ghost">استعادة</button>
          <button type="button" data-export-idx="${idx}" class="sj-btn sj-btn-ghost">تصدير MD</button>
        </div>
      </div>
    `
      )
      .join('');
  }

  function renderResponses(responses) {
    const box = $('modelsOutputList');
    if (!box) return;
    if (!Array.isArray(responses) || !responses.length) {
      box.innerHTML = '<div class="sj-model-item">لا توجد ردود فردية لعرضها.</div>';
      return;
    }
    box.innerHTML = responses
      .map(
        (r) => `
      <div class="sj-model-item">
        <strong>${r.provider || r.id || 'نموذج'}</strong>
        <div class="sj-code-box sj-small-box">${r.text || r.error || ''}</div>
      </div>
    `
      )
      .join('');
  }

  function bindEvents() {
    if ($('providersBar')) {
      $('providersBar').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-pid]');
        if (!btn) return;
        const pid = btn.getAttribute('data-pid');
        if (state.selectedProviders.includes(pid)) {
          if (state.selectedProviders.length > 1) {
            state.selectedProviders = state.selectedProviders.filter((x) => x !== pid);
          }
        } else {
          state.selectedProviders.push(pid);
        }
        saveState();
        renderProviders();
      });
    }

    if ($('fileInput')) {
      $('fileInput').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const text = await file.text();
        state.attachedFileName = file.name;
        state.attachedFileText = text;
        state.attachedAnalysis =
          typeof A.analyzeFileContent === 'function'
            ? A.analyzeFileContent(file.name, text)
            : { fileName: file.name, lineCount: text.split(/\r?\n/).length, findings: [] };

        const chip = $('attachedFileBox');
        if (chip) {
          chip.classList.remove('hidden');
          chip.innerHTML = `<span>${file.name} (${state.attachedAnalysis.lineCount} سطر)</span><button id="removeFileBtn" type="button" class="sj-btn sj-btn-ghost">إزالة</button>`;
          const rmBtn = $('removeFileBtn');
          if (rmBtn) {
            rmBtn.addEventListener('click', () => {
              state.attachedFileName = '';
              state.attachedFileText = '';
              state.attachedAnalysis = null;
              $('fileInput').value = '';
              chip.classList.add('hidden');
            });
          }
        }
      });
    }

    if ($('voiceBtn')) {
      $('voiceBtn').addEventListener('click', () => {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
          setStatus('الإدخال الصوتي غير مدعوم على هذا المتصفح.');
          return;
        }
        const rec = new SR();
        rec.lang = 'ar-TN';
        rec.onresult = (ev) => {
          const spoken = ev.results[0][0].transcript;
          const inp = $('promptInput');
          if (inp) {
            inp.value = (inp.value ? inp.value + ' ' : '') + spoken;
          }
        };
        rec.start();
      });
    }

    if ($('runJudgeBtn')) {
      $('runJudgeBtn').addEventListener('click', async () => {
        const rawPrompt = ($('promptInput') && $('promptInput').value) || '';
        const combined =
          typeof A.buildCombinedPrompt === 'function'
            ? A.buildCombinedPrompt(rawPrompt, state.attachedAnalysis, state.attachedFileText)
            : rawPrompt;

        if (!combined.trim()) {
          setStatus('اكتب سؤالاً أو ارفع ملفاً أولاً.');
          return;
        }

        setStatus('جاري إرسال الطلب إلى النماذج...');
        const result =
          typeof C.runCouncilQuery === 'function'
            ? await C.runCouncilQuery({
                prompt: combined,
                providers: state.selectedProviders,
                fileContext: state.attachedAnalysis
              })
            : { ok: false, error: 'CouncilClient غير متوفر', responses: [] };

        const unifiedText =
          result.unified ||
          (typeof A.synthesizeJudgeResponses === 'function' ? A.synthesizeJudgeResponses(result.responses) : '');

        if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
        if ($('unifiedOutput')) $('unifiedOutput').textContent = unifiedText;
        renderResponses(result.responses);
        setStatus(result.ok ? 'اكتمل التحكيم الموحد.' : `تنبيه: ${result.error}`);

        const entry = {
          title: (rawPrompt || state.attachedFileName || 'فحص').slice(0, 60),
          time: new Date().toLocaleString('ar-TN'),
          summary: unifiedText
        };
        state.history.unshift(entry);
        saveState();

        if (Arch && typeof Arch.saveSession === 'function') {
          await Arch.saveSession({
            mode: 'code',
            target: state.selectedProviders.join(','),
            content: combined,
            files: state.attachedFileName ? [{ name: state.attachedFileName }] : [],
            result: {
              judgeName: 'مجلس الكود',
              verdict: {
                confirmed_errors: state.attachedAnalysis?.findings || [],
                additional_notes: [],
                clean_code: unifiedText,
                detailed_report: unifiedText
              },
              members: (result.responses || []).map((r) => ({
                name: r.provider || r.id || 'نموذج',
                participated: Boolean(r.ok),
                durationMs: Number(r.durationMs || 0)
              }))
            }
          });
        }

        renderHistory();
      });
    }

    if ($('historyList')) {
      $('historyList').addEventListener('click', (e) => {
        const restoreBtn = e.target.closest('[data-restore-idx]');
        const exportBtn = e.target.closest('[data-export-idx]');
        const rows = Arch && typeof Arch.listLocal === 'function' ? Arch.listLocal() : state.history;

        if (restoreBtn) {
          const idx = Number(restoreBtn.getAttribute('data-restore-idx'));
          const item = rows[idx];
          if (!item) return;
          const text =
            item.verdict?.clean_code || item.verdict?.detailed_report || item.summary || item.prompt_preview || '';
          if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
          if ($('unifiedOutput')) $('unifiedOutput').textContent = text;
          setStatus('تمت استعادة الجلسة المحددة.');
        }

        if (exportBtn) {
          const idx = Number(exportBtn.getAttribute('data-export-idx'));
          const item = rows[idx];
          if (!item) return;
          const md =
            Arch && typeof Arch.exportSessionAsMarkdown === 'function'
              ? Arch.exportSessionAsMarkdown(item)
              : `# ${item.title || 'جلسة'}\n\n${item.summary || ''}`;
          const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${(item.title || 'session').slice(0, 30)}.md`;
          a.click();
          URL.revokeObjectURL(url);
        }
      });
    }

    if ($('copyUnifiedBtn')) {
      $('copyUnifiedBtn').addEventListener('click', async () => {
        const txt = ($('unifiedOutput') && $('unifiedOutput').textContent) || '';
        if (!txt) return;
        try {
          await navigator.clipboard.writeText(txt);
          setStatus('تم نسخ النتيجة الموحدة.');
        } catch (_) {}
      });
    }

    if ($('testWebhookBtn')) {
      $('testWebhookBtn').addEventListener('click', async () => {
        const sender = ($('webhookSender') && $('webhookSender').value) || 'visitor@example.com';
        const message = ($('webhookMessage') && $('webhookMessage').value) || 'مرحباً';
        if ($('webhookOutput')) $('webhookOutput').textContent = 'جاري الاختبار...';
        const out =
          typeof C.testSocialWebhook === 'function'
            ? await C.testSocialWebhook({ sender, message })
            : { ok: false, error: 'CouncilClient غير متوفر' };
        if ($('webhookOutput')) $('webhookOutput').textContent = JSON.stringify(out, null, 2);
      });
    }

    if ($('clearBtn')) {
      $('clearBtn').addEventListener('click', () => {
        if ($('promptInput')) $('promptInput').value = '';
        if ($('unifiedOutput')) $('unifiedOutput').textContent = '';
        if ($('unifiedResultCard')) $('unifiedResultCard').classList.add('hidden');
        if ($('modelsOutputList')) $('modelsOutputList').innerHTML = '';
        setStatus('تم بدء محادثة جديدة.');
      });
    }

    if ($('syncBtn')) {
      $('syncBtn').addEventListener('click', async () => {
        if (Arch && typeof Arch.syncNow === 'function') {
          await Arch.syncNow();
        }
        renderHistory();
        setStatus('تمت مزامنة السجل.');
      });
    }
  }

  renderProviders();
  renderHistory();
  bindEvents();
})();