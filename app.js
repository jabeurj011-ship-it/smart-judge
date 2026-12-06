(() => {
  'use strict';

  const FALLBACK_PROVIDERS = [
    { id: 'gemini', name: 'Gemini' },
    { id: 'groq', name: 'Groq (GPT-OSS)' },
    { id: 'openrouter', name: 'OpenRouter' },
    { id: 'cohere', name: 'Cohere' },
    { id: 'cloudflare', name: 'Cloudflare AI' },
    { id: 'deepseek', name: 'DeepSeek' }
  ];

  const DEFAULT_FOLDERS = [
    'الكل',
    'مثبّتة',
    'مشروع Smart Judge',
    'وسيطك',
    'TounsiTrade',
    'أسئلة ومحادثات'
  ];

  const A = window.SmartAnalyzer || {};
  const C = window.CouncilClient || {};
  const S = window.SandboxRunner || null;
  const GH = window.GitHubSync || null;
  const PC = window.ProjectConnectors || null;
  const Arch = window.SmartJudgeArchive || null;
  const $ = (id) => document.getElementById(id);

  const STORAGE_KEY = 'smart_judge_history_v1';
  const FOLDERS_KEY = 'smart_judge_archive_folders_v1';
  const SELECTED_KEY = 'smart_judge_selected_providers_v1';

  function safeReadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatStructuredObj(obj) {
    const parts = [];
    if (Array.isArray(obj.confirmed_errors) && obj.confirmed_errors.length) {
      parts.push('الأخطاء / الحقائق المؤكدة:\n• ' + obj.confirmed_errors.join('\n• '));
    }
    if (Array.isArray(obj.additional_notes) && obj.additional_notes.length) {
      parts.push('ملاحظات إضافية:\n• ' + obj.additional_notes.join('\n• '));
    }
    if (obj.detailed_report && String(obj.detailed_report).trim()) {
      parts.push('التقرير:\n' + String(obj.detailed_report).trim());
    }
    return parts.join('\n\n');
  }

  function formatModelText(raw) {
    if (!raw) return '';
    let text = String(raw).trim();
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced && fenced[1]) {
      text = fenced[1].trim();
    } else {
      const firstBrace = text.indexOf('{');
      if (firstBrace > 0 && firstBrace < 120 && text.includes('"confirmed_errors"')) {
        text = text.slice(firstBrace).trim();
      }
    }

    if (text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') {
          const formatted = formatStructuredObj(parsed);
          if (formatted) return formatted;
        }
      } catch (_) {
        const extracted = [];
        const errMatch = text.match(/"confirmed_errors"\s*:\s*\[([\s\S]*?)\]/);
        if (errMatch) {
          const items = Array.from(errMatch[1].matchAll(/"((?:\\.|[^"\\])*)"/g)).map((m) =>
            m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"')
          );
          if (items.length) extracted.push('الأخطاء / الحقائق المؤكدة:\n• ' + items.join('\n• '));
        }
        const notesMatch = text.match(/"additional_notes"\s*:\s*\[([\s\S]*?)\]/);
        if (notesMatch) {
          const items = Array.from(notesMatch[1].matchAll(/"((?:\\.|[^"\\])*)"/g)).map((m) =>
            m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"')
          );
          if (items.length) extracted.push('ملاحظات إضافية:\n• ' + items.join('\n• '));
        }
        const repMatch = text.match(/"detailed_report"\s*:\s*"((?:\\.|[^"\\])*)"/);
        if (repMatch && repMatch[1].trim()) {
          extracted.push('التقرير:\n' + repMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'));
        }
        if (extracted.length) return extracted.join('\n\n');
        return text.replace(/\\n/g, '\n').replace(/\\"/g, '"');
      }
    }
    return text;
  }

  function loadFolders() {
    const saved = safeReadJson(FOLDERS_KEY, []);
    const merged = [...DEFAULT_FOLDERS];
    saved.forEach((f) => {
      const clean = String(f || '').trim();
      if (clean && !merged.includes(clean)) merged.push(clean);
    });
    return merged;
  }

  function saveFolders(folders) {
    const customOnly = folders.filter((f) => !DEFAULT_FOLDERS.includes(f));
    try {
      localStorage.setItem(FOLDERS_KEY, JSON.stringify(customOnly));
    } catch (_) {}
  }

  function inferFolderForEntry(title, summary, isChat) {
    const txt = `${title} ${summary}`.toLowerCase();
    if (txt.includes('وسيطك') || txt.includes('خوذ بايك') || txt.includes('leaflet')) return 'وسيطك';
    if (txt.includes('tounsitrade') || txt.includes('tradexplore') || txt.includes('بورصة')) return 'TounsiTrade';
    if (isChat || txt.startsWith('💬')) return 'أسئلة ومحادثات';
    return 'مشروع Smart Judge';
  }

  function normalizeHistoryItems(items) {
    if (!Array.isArray(items)) return [];
    return items.map((item, i) => {
      const title = item.title || item.prompt_preview || 'جلسة فحص';
      const summary =
        item.verdict?.detailed_report ||
        item.verdict?.clean_code ||
        item.prompt_preview ||
        item.summary ||
        '';
      return {
        id: item.id || `sj_item_${i}_${Date.now()}`,
        title,
        time: item.created_at ? new Date(item.created_at).toLocaleString('ar-TN') : item.time || '',
        summary,
        cleanCode: item.cleanCode || item.verdict?.clean_code || '',
        folder: item.folder || inferFolderForEntry(title, summary, false),
        pinned: Boolean(item.pinned)
      };
    });
  }

  const state = {
    activeView: 'workspace',
    activeSessionId: null,
    selectedProviders: safeReadJson(SELECTED_KEY, ['gemini', 'groq', 'openrouter', 'deepseek', 'cohere']),
    history: normalizeHistoryItems(safeReadJson(STORAGE_KEY, [])),
    folders: loadFolders(),
    activeFolder: 'الكل',
    searchQuery: '',
    chatMessages: [],
    attachedFiles: [],
    attachedFileName: '',
    attachedFileText: '',
    attachedAnalysis: null,
    attachedImageName: '',
    attachedImageMime: '',
    attachedImageDataUrl: '',
    cleanFilesMap: {},
    lastCleanCode: '',
    lastCleanFileName: 'fixed-file.js',
    lastJudgeData: null,
    lastSandboxProof: null,
    lastCleanCodeApproved: false,
    autoRepairAttemptedForCurrentRun: false,
    lastGhAction: null,
    thinkingInterval: null,
    thinkingStartTime: 0,
    lastThinkingDurationMs: 0
  };

  function setComposerVisible(visible) {
    const wrap = $('workspaceComposerWrap');
    const toggleBtn = $('toggleComposerInsideModalBtn');
    if (wrap) wrap.classList.toggle('hidden', !visible);
    if (toggleBtn) {
      toggleBtn.textContent = visible ? '🙈 إخفاء صندوق الإدخال' : '⌨️ إظهار صندوق الإدخال';
    }
  }

  function downloadAllApprovedCleanFiles() {
    const approvedEntries = Object.entries(state.cleanFilesMap || {}).filter(([, info]) => info && info.approved && info.code);
    if (!approvedEntries.length) {
      setStatus('⛔ لا توجد نسخ معتمدة للتنزيل بعد.');
      return;
    }
    approvedEntries.forEach(([fn, info], idx) => {
      setTimeout(() => {
        const blob = new Blob([info.code], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fn.split('/').pop() || fn;
        a.click();
        URL.revokeObjectURL(url);
      }, idx * 260);
    });
    setStatus(`⬇️ جاري تنزيل ${approvedEntries.length} ملف معتمد...`);
  }

  function syncFloatingModalContent() {
    const body = $('floatingModalBody');
    const titleEl = $('floatingModalTitle');
    const subEl = $('floatingModalSub');
    if (!body) return;

    const unifiedTxt = (($('unifiedOutput') && $('unifiedOutput').textContent) || '').trim();
    const titleTxt = (($('unifiedResultTitle') && $('unifiedResultTitle').textContent) || '✨ النتيجة الكاملة').trim();
    const sec = (state.lastThinkingDurationMs / 1000).toFixed(1);
    if (titleEl) titleEl.textContent = titleTxt;
    if (subEl) {
      const totalClean = Object.keys(state.cleanFilesMap || {}).length;
      const okClean = Object.values(state.cleanFilesMap || {}).filter((x) => x.approved).length;
      subEl.textContent = `مدة المعالجة: ${sec}ث • النسخ المعتمدة بالتشغيل الصامت: ${okClean} / ${totalClean}`;
    }

    const cleanEntries = Object.entries(state.cleanFilesMap || {});
    const activeEntry = state.cleanFilesMap[state.lastCleanFileName] || (cleanEntries[0] ? cleanEntries[0][1] : null);
    const activeProof = activeEntry ? activeEntry.proof : state.lastSandboxProof;
    const isApproved = Boolean(activeEntry && activeEntry.approved);
    const approvedCount = cleanEntries.filter(([, inf]) => inf && inf.approved).length;

    const sandboxDetailLines = activeProof
      ? [
          activeProof.ok
            ? `✅ نتيجة التشغيل الصامت (${state.lastCleanFileName}): ${activeProof.summary}`
            : `⛔ فشل التشغيل الصامت (${state.lastCleanFileName}): ${activeProof.summary}`,
          activeProof.errors && activeProof.errors.length
            ? 'الأخطاء:\n• ' + activeProof.errors.join('\n• ')
            : '',
          activeProof.warnings && activeProof.warnings.length
            ? 'ملاحظات:\n• ' + activeProof.warnings.join('\n• ')
            : ''
        ]
          .filter(Boolean)
          .join('\n')
      : 'لم يُنفّذ التشغيل الصامت بعد.';

    const cleanHtml = cleanEntries.length
      ? `
        <div class="sj-card">
          <div class="sj-card-head">
            <h2>🛠️ النسخ النظيفة والتشغيل الصامت (${approvedCount} / ${cleanEntries.length} معتمدة)</h2>
            <span class="sj-badge">${escapeHtml(state.lastCleanFileName)}</span>
          </div>

          <div class="sj-chip-wrap" style="margin:10px 0;">
            ${cleanEntries
              .map(([fn, info]) => {
                const icon = info.approved ? '✅' : info.proof ? '⛔' : '⏳';
                const isSel = fn === state.lastCleanFileName;
                return `<button type="button" data-modal-clean-tab="${escapeHtml(fn)}" class="sj-provider-pill ${
                  isSel ? 'active' : ''
                }"><span>${icon} ${escapeHtml(fn)}</span></button>`;
              })
              .join('')}
          </div>

          <div class="sj-mini-note" style="margin:8px 0;">${escapeHtml(sandboxDetailLines)}</div>

          <div class="sj-btn-row" style="margin:10px 0;">
            <button type="button" id="modalCopyCleanBtn" class="sj-btn sj-btn-primary sj-btn-sm" ${
              isApproved ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'
            }>📋 نسخ هذا الملف</button>
            <button type="button" id="modalDownloadCleanBtn" class="sj-btn sj-btn-ghost sj-btn-sm" ${
              isApproved ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'
            }>⬇️ تنزيل هذا الملف</button>
            <button type="button" id="modalDownloadAllCleanBtn" class="sj-btn sj-btn-ghost sj-btn-sm" ${
              approvedCount ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'
            }>📦 تنزيل كل المعتمدة (${approvedCount})</button>
            <button type="button" id="modalPushGhBtn" class="sj-btn sj-btn-ghost sj-btn-sm" ${
              isApproved ? '' : 'disabled style="opacity:0.45;cursor:not-allowed;"'
            }>⬆️ رفع إلى GitHub</button>
            <button type="button" id="modalRerunSandboxBtn" class="sj-btn sj-btn-ghost sj-btn-sm">🔄 إعادة الاختبار الصامت</button>
          </div>

          ${
            state.lastCleanCode
              ? `<pre class="sj-code-pre" dir="ltr">${escapeHtml(state.lastCleanCode)}</pre>`
              : ''
          }
        </div>
      `
      : '';

    const incompleteNames = getIncompleteMemberNames(state.lastJudgeData);
    const hasJudgeAttempt = Boolean(state.lastJudgeData);
    const hasAnyOk = Array.isArray(state.lastJudgeData?.responses) && state.lastJudgeData.responses.some((m) => m.ok);
    const commandHtml = hasJudgeAttempt
      ? `
        <div class="sj-card">
          <div class="sj-card-head">
            <h2>👥 المشاركون وأوامر الإتمام والإجماع</h2>
            <button type="button" id="modalConsensusBtn" class="sj-btn sj-btn-primary sj-btn-sm">🤝 استخراج النسخة الأخيرة بالإجماع</button>
          </div>
          ${
            incompleteNames.length
              ? `<div class="sj-chip-wrap" style="margin-top:8px;">${incompleteNames
                  .map(
                    (nm) =>
                      `<button type="button" data-modal-cmd-member="${escapeHtml(
                        nm
                      )}" class="sj-btn sj-btn-ghost sj-btn-sm">📣 أمر ${escapeHtml(nm)} بإنهاء الفحص</button>`
                  )
                  .join('')}</div>`
              : ''
          }
          <div class="sj-prose-box">${escapeHtml(
            ($('processParticipantsBody') && $('processParticipantsBody').innerText) || ''
          )}</div>
        </div>
      `
      : '';

    const crossCard = $('crossExamCard');
    const crossHtml =
      crossCard && !crossCard.classList.contains('hidden')
        ? `
        <div class="sj-card">
          <div class="sj-card-head">
            <h2>⚖️ محكمة التناقضات والاستجواب المتبادل</h2>
            <span class="sj-badge">${escapeHtml(
              ($('crossExamBadge') && $('crossExamBadge').textContent) || ''
            )}</span>
          </div>
          <div class="sj-prose-box">${escapeHtml(
            ($('crossExamOutput') && $('crossExamOutput').textContent) || ''
          )}</div>
        </div>
      `
        : '';

    const unifiedHtml = unifiedTxt
      ? `
        <div class="sj-card sj-assistant-bubble">
          <div class="sj-card-head">
            <h2>${escapeHtml(titleTxt)}</h2>
            <button type="button" id="modalCopyUnifiedBtn" class="sj-btn sj-btn-ghost sj-btn-sm">نسخ التقرير</button>
          </div>
          <div class="sj-prose-box">${escapeHtml(unifiedTxt)}</div>
        </div>
      `
      : '';

    const responsesList = Array.isArray(state.lastJudgeData?.responses) ? state.lastJudgeData.responses : [];
    const modelsHtml = responsesList.length
      ? `
        <div class="sj-card">
          <details>
            <summary class="sj-card-summary">
              <span>🤖 ردود أعضاء المجلس الفردية (${responsesList.filter((r) => r.ok).length} / ${responsesList.length})</span>
            </summary>
            <div class="sj-models-list">
              ${responsesList
                .map((r) => {
                  const display = r.ok ? formatModelText(r.text) : r.error || 'لم يشارك';
                  const timeTag = r.durationMs ? ` (${(r.durationMs / 1000).toFixed(1)}ث)` : '';
                  return `<div class="sj-model-item"><strong>${escapeHtml(r.provider || 'نموذج')} ${
                    r.ok ? '✓' : '✗'
                  }${escapeHtml(timeTag)}</strong><div class="sj-prose-box">${escapeHtml(display)}</div></div>`;
                })
                .join('')}
            </div>
          </details>
        </div>
      `
      : '';

    body.innerHTML = `${cleanHtml}${unifiedHtml}${crossHtml}${commandHtml}${modelsHtml}`;
  }

  function openFloatingResultModal(hideComposer = true) {
    syncFloatingModalContent();
    const modal = $('floatingResultModal');
    if (modal) modal.classList.remove('hidden');
    if (hideComposer) setComposerVisible(false);
  }

  function closeFloatingResultModal(restoreComposer = true) {
    const modal = $('floatingResultModal');
    if (modal) modal.classList.add('hidden');
    if (restoreComposer) setComposerVisible(true);
  }

  function setSidebarOpen(open) {
    const sb = $('appSidebar');
    const bd = $('sidebarBackdrop');
    if (sb) sb.classList.toggle('open', Boolean(open));
    if (bd) bd.classList.toggle('hidden', !open);
  }

  function switchView(viewName) {
    state.activeView = viewName === 'archive' ? 'archive' : 'workspace';
    const ws = $('workspaceView');
    const ap = $('archivePageView');
    const titleEl = $('currentViewTitle');

    if (ws) ws.classList.toggle('hidden', state.activeView !== 'workspace');
    if (ap) ap.classList.toggle('hidden', state.activeView !== 'archive');
    if (titleEl) {
      titleEl.textContent =
        state.activeView === 'archive' ? 'أرشيف المحادثات والدفاتر' : 'Smart Judge';
    }

    document.querySelectorAll('[data-nav-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-nav-view') === state.activeView);
    });

    if (state.activeView === 'archive') {
      renderHistory();
    }
    setSidebarOpen(false);
  }

  function toggleTopDrawer(drawerId) {
    const ids = ['providersDrawer', 'githubDrawer', 'connectorsDrawer', 'webhookDrawer'];
    ids.forEach((id) => {
      const el = $(id);
      if (!el) return;
      if (id === drawerId) {
        el.classList.toggle('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
  }

  function hideEmptyHeroIfActive() {
    const hero = $('emptyHeroBox');
    if (hero) hero.classList.add('hidden');
  }

  function showEmptyHero() {
    const hero = $('emptyHeroBox');
    if (hero) hero.classList.remove('hidden');
  }

  function setStatus(msg) {
    const el = $('statusText');
    if (el) el.textContent = msg;
  }

  function updateThinkingTimerDisplay(ms, running = false) {
    const badge = $('thinkingTimerBadge');
    if (!badge) return;
    const sec = (ms / 1000).toFixed(1);
    badge.textContent = running ? `⏳ ${sec}ث` : `⏱️ ${sec}ث`;
    badge.style.background = running ? '#fef3c7' : '';
    badge.style.color = running ? '#92400e' : '';
  }

  function startThinkingTimer() {
    stopThinkingTimer(false);
    state.thinkingStartTime = performance.now();
    updateThinkingTimerDisplay(0, true);
    state.thinkingInterval = setInterval(() => {
      const elapsed = performance.now() - state.thinkingStartTime;
      updateThinkingTimerDisplay(elapsed, true);
    }, 100);
  }

  function stopThinkingTimer(keepFinal = true) {
    if (state.thinkingInterval) {
      clearInterval(state.thinkingInterval);
      state.thinkingInterval = null;
    }
    if (keepFinal && state.thinkingStartTime > 0) {
      state.lastThinkingDurationMs = Math.max(0, performance.now() - state.thinkingStartTime);
      updateThinkingTimerDisplay(state.lastThinkingDurationMs, false);
    } else if (!keepFinal) {
      state.lastThinkingDurationMs = 0;
      updateThinkingTimerDisplay(0, false);
    }
  }

  function setGhStatus(msg) {
    const el = $('ghSyncStatusBox');
    if (el) el.textContent = msg;
  }

  function setConnectorsStatus(msg) {
    const el = $('connectorsStatusBox');
    if (el) el.textContent = msg;
  }

  function saveState() {
    try {
      localStorage.setItem(SELECTED_KEY, JSON.stringify(state.selectedProviders));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.history.slice(0, 80)));
      saveFolders(state.folders);
    } catch (_) {}
  }

  function recordArchiveEntry({ title, summary, folder, pinned = false }) {
    const cleanTitle = String(title || 'حوار جديد').trim().slice(0, 72);
    const cleanSummary = String(summary || '').trim();
    const resolvedFolder =
      folder && folder !== 'الكل' && folder !== 'مثبّتة'
        ? folder
        : inferFolderForEntry(cleanTitle, cleanSummary, cleanTitle.startsWith('💬'));

    if (!state.folders.includes(resolvedFolder)) {
      state.folders.push(resolvedFolder);
    }

    const id = `sj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const entry = {
      id,
      title: cleanTitle,
      time: new Date().toLocaleString('ar-TN'),
      summary: cleanSummary,
      cleanCode: state.lastCleanCodeApproved ? state.lastCleanCode : '',
      folder: resolvedFolder,
      pinned: Boolean(pinned)
    };

    state.activeSessionId = id;
    state.history.unshift(entry);
    saveState();
    renderHistory();
  }

  function applyCleanCodeGateButtons(approved) {
    state.lastCleanCodeApproved = Boolean(approved);
    const copyBtn = $('copyCleanCodeBtn');
    const dlBtn = $('downloadCleanCodeBtn');
    const pushCardBtn = $('pushCleanCodeFromCardBtn');
    const pushGhBtn = $('pushCleanCodeGhBtn');

    [copyBtn, dlBtn, pushCardBtn].forEach((btn) => {
      if (!btn) return;
      btn.disabled = !approved;
      btn.style.opacity = approved ? '' : '0.45';
      btn.style.cursor = approved ? 'pointer' : 'not-allowed';
    });

    if (pushGhBtn) {
      const canPush = Boolean(state.lastCleanCode) && approved;
      pushGhBtn.disabled = !canPush;
      pushGhBtn.style.opacity = canPush ? '' : '0.45';
      pushGhBtn.style.cursor = canPush ? 'pointer' : 'not-allowed';
    }
  }

  function getIncompleteMemberNames(judgeRes) {
    const members = Array.isArray(judgeRes?.responses) ? judgeRes.responses : [];
    return members
      .filter((m) => !m.ok || !String(m.text || '').trim())
      .map((m) => String(m.provider || m.id || 'نموذج').trim())
      .filter(Boolean);
  }

  function renderIncompleteCommandBar(judgeRes) {
    const bar = $('incompleteMembersActionBar');
    const btnsBox = $('incompleteMemberButtons');
    const consensusBtn = $('extractConsensusFinalBtn');
    if (!bar || !btnsBox) return;

    const incompleteNames = getIncompleteMemberNames(judgeRes);
    const hasAnyResponse = Array.isArray(judgeRes?.responses) && judgeRes.responses.some((m) => m.ok && m.text);

    if (!judgeRes || (!incompleteNames.length && !hasAnyResponse)) {
      bar.classList.add('hidden');
      btnsBox.innerHTML = '';
      return;
    }

    bar.classList.remove('hidden');
    if (consensusBtn) {
      consensusBtn.disabled = !hasAnyResponse;
      consensusBtn.style.opacity = hasAnyResponse ? '' : '0.45';
    }

    if (!incompleteNames.length) {
      btnsBox.innerHTML = '<span class="sj-archive-card-meta">جميع الأعضاء أتمّوا مشاركتهم في هذه الجولة.</span>';
      return;
    }

    btnsBox.innerHTML = incompleteNames
      .map(
        (name) =>
          `<button type="button" data-cmd-member="${escapeHtml(
            name
          )}" class="sj-btn sj-btn-ghost sj-btn-sm">📣 أمر ${escapeHtml(name)} بإنهاء الفحص</button>`
      )
      .join('');
  }

  function getProvidersList() {
    return Array.isArray(A.FREE_PROVIDERS) && A.FREE_PROVIDERS.length
      ? A.FREE_PROVIDERS
      : FALLBACK_PROVIDERS;
  }

  function renderProcessParticipants() {
    const body = $('processParticipantsBody');
    const badge = $('participantsSummaryBadge');
    if (!body) return;

    const judgeRes = state.lastJudgeData;
    const members = Array.isArray(judgeRes?.responses) ? judgeRes.responses : [];
    const activeMembers = members.filter((m) => m.ok).map((m) => m.provider || 'نموذج');
    const selectedList = Array.isArray(state.selectedProviders) ? state.selectedProviders : [];
    const activeIds = new Set(members.filter((m) => m.ok).map((m) => String(m.id || m.provider || '').toLowerCase()));

    const BACKEND_WIRED_KEYWORDS = [
      'gemini', 'groq', 'gpt-oss', 'openrouter', 'cohere', 'cloudflare', 'deepseek', 'qwen'
    ];

    const failedMembers = members
      .filter((m) => !m.ok)
      .map((m) => {
        const rawErr = String(m.error || '').trim();
        const reason =
          !rawErr || rawErr === 'لم يشارك'
            ? 'لم يُرجِع رداً ضمن المهلة أو ينقصه مفتاح في Supabase Secrets'
            : rawErr;
        return `${m.provider || 'نموذج'} ← ${reason}`;
      });

    selectedList.forEach((pid) => {
      const pObj = getProvidersList().find((x) => x.id === pid);
      const label = String(pObj ? pObj.name : pid);
      const lowLabel = label.toLowerCase();
      const lowPid = String(pid).toLowerCase();
      const matchedActive = activeMembers.some(
        (am) => am.toLowerCase().includes(lowPid) || am.toLowerCase().includes(lowLabel)
      );
      const alreadyFailed = failedMembers.some(
        (fm) => fm.toLowerCase().includes(lowPid) || fm.toLowerCase().includes(lowLabel)
      );
      if (!activeIds.has(lowPid) && !matchedActive && !alreadyFailed) {
        const isWiredInBackend = BACKEND_WIRED_KEYWORDS.some(
          (kw) => lowPid.includes(kw) || lowLabel.includes(kw)
        );
        if (isWiredInBackend) {
          failedMembers.push(`${label} ← لم يشارك في هذه الجولة (تحقق من المفتاح في Supabase Secrets أو المهلة)`);
        } else {
          failedMembers.push(`${label} ← غير مربوط في مسارات council-proxy الحالية في index.ts`);
        }
      }
    });

    renderIncompleteCommandBar(judgeRes);

    const crossExam = judgeRes?.crossExam || null;
    const duelNames = Array.isArray(crossExam?.duel)
      ? crossExam.duel.map((d) => `${d.name} [${d.stance || 'محايد'}]`)
      : [];

    const hasCleanCode = Boolean(state.lastCleanCode);
    const proof = state.lastSandboxProof;
    const gh = state.lastGhAction;

    if (badge) {
      badge.textContent = judgeRes ? `${activeMembers.length} مشارك نشط` : 'بانتظار عملية';
    }

    if (!judgeRes && !hasCleanCode && !gh) {
      body.innerHTML = '<div class="sj-mini-note">لم تُنفّذ أي عملية بعد.</div>';
      return;
    }

    const blocks = [];
    if (judgeRes) {
      blocks.push(
        [
          `<strong>1. التحكيم / المحادثة:</strong>`,
          `• المشاركون (${activeMembers.length}): ${activeMembers.length ? activeMembers.join('، ') : 'لا يوجد'}`,
          failedMembers.length ? `• لم يشاركوا: ${failedMembers.join(' | ')}` : '',
          judgeRes.raw?.judgeName ? `• القاضي / المنسّق: ${judgeRes.raw.judgeName}` : ''
        ]
          .filter(Boolean)
          .join('\n')
      );

      if (crossExam && crossExam.enabled) {
        blocks.push(
          !crossExam.hasConflict
            ? `<strong>2. محكمة التناقضات:</strong> إجماع كامل بين الأعضاء (${activeMembers.length}).`
            : `<strong>2. محكمة التناقضات:</strong> مواجهة بين ${duelNames.join(' × ')} — ${crossExam.finalRuling || 'اكتمل الاستجواب'}`
        );
      }
    }

    if (hasCleanCode) {
      blocks.push(
        `<strong>3. التشغيل الصامت والاعتماد:</strong> ${
          state.lastCleanCodeApproved
            ? `✅ معتمدة (${proof ? proof.badge : 'اجتازت الفحص'})`
            : `⛔ مرفوضة (${proof ? proof.badge : 'فشلت في التشغيل الصامت'})`
        }`
      );
    }

    if (gh) {
      blocks.push(`<strong>4. مزامنة GitHub:</strong> ${gh.type === 'pull' ? 'تنزيل' : 'رفع'} ${gh.path} (${gh.repoLabel})`);
    }

    body.innerHTML = blocks
      .map((line) => `<div class="sj-mini-note">${line.replace(/\n/g, '<br>')}</div>`)
      .join('');
  }

  function refreshGhBadge() {
    const badge = $('ghConnectionBadge');
    if (!badge || !GH || typeof GH.loadConfig !== 'function') return;
    const cfg = GH.loadConfig();
    if (cfg.owner && cfg.repo && cfg.token) {
      badge.textContent = `${cfg.repo} ✓`;
    } else if (cfg.owner && cfg.repo) {
      badge.textContent = `${cfg.repo}`;
    } else {
      badge.textContent = 'GitHub';
    }
  }

  function initGhForm() {
    if (!GH || typeof GH.loadConfig !== 'function') return;
    const cfg = GH.loadConfig();
    if ($('ghOwnerInput')) $('ghOwnerInput').value = cfg.owner || '';
    if ($('ghRepoInput')) $('ghRepoInput').value = cfg.repo || '';
    if ($('ghBranchInput')) $('ghBranchInput').value = cfg.branch || 'main';
    if ($('ghTokenInput')) $('ghTokenInput').value = cfg.token || '';
    refreshGhBadge();
  }

  function readGhFormConfig() {
    const current = GH && typeof GH.loadConfig === 'function' ? GH.loadConfig() : {};
    return {
      owner: (($('ghOwnerInput') && $('ghOwnerInput').value) || current.owner || '').trim(),
      repo: (($('ghRepoInput') && $('ghRepoInput').value) || current.repo || '').trim(),
      branch: (($('ghBranchInput') && $('ghBranchInput').value) || current.branch || 'main').trim() || 'main',
      token: (($('ghTokenInput') && $('ghTokenInput').value) || current.token || '').trim()
    };
  }

  function initConnectorsForm() {
    if (!PC || typeof PC.loadConfig !== 'function') return;
    const cfg = PC.loadConfig();
    if ($('ghFolderPrefixInput')) $('ghFolderPrefixInput').value = cfg.ghFolderPrefix || '';
    if ($('sbUrlInput')) $('sbUrlInput').value = cfg.sbUrl || '';
    if ($('sbAnonKeyInput')) $('sbAnonKeyInput').value = cfg.sbAnonKey || '';
    if ($('sbBucketInput')) $('sbBucketInput').value = cfg.sbBucket || '';
    if ($('sbTablesInput')) $('sbTablesInput').value = cfg.sbTables || 'auto_rules,inbox_messages';
  }

  function readConnectorsFormConfig() {
    const current = PC && typeof PC.loadConfig === 'function' ? PC.loadConfig() : {};
    return {
      ghFolderPrefix: (($('ghFolderPrefixInput') && $('ghFolderPrefixInput').value) || current.ghFolderPrefix || '').trim(),
      sbUrl: (($('sbUrlInput') && $('sbUrlInput').value) || current.sbUrl || '').trim(),
      sbAnonKey: (($('sbAnonKeyInput') && $('sbAnonKeyInput').value) || current.sbAnonKey || '').trim(),
      sbBucket: (($('sbBucketInput') && $('sbBucketInput').value) || current.sbBucket || '').trim(),
      sbTables: (($('sbTablesInput') && $('sbTablesInput').value) || current.sbTables || '').trim()
    };
  }

  function syncPrimaryFileState() {
    if (!state.attachedFiles.length) {
      state.attachedFileName = '';
      state.attachedFileText = '';
      state.attachedAnalysis = null;
      return;
    }
    const first = state.attachedFiles[0];
    state.attachedFileName = first.name;
    state.attachedFileText = first.content;
    state.attachedAnalysis = first.analysis;
    if ($('ghPathInput') && !$('ghPathInput').value.trim()) {
      $('ghPathInput').value = first.name;
    }
  }

  function renderAttachedFilesChip() {
    const chip = $('attachedFileBox');
    if (!chip) return;
    if (!state.attachedFiles.length) {
      chip.classList.add('hidden');
      chip.innerHTML = '';
      return;
    }
    chip.classList.remove('hidden');
    const totalLines = state.attachedFiles.reduce((acc, f) => acc + (f.lineCount || 0), 0);
    const itemsHtml = state.attachedFiles
      .map(
        (f, idx) =>
          `<span class="sj-badge" style="gap:6px;">📄 ${escapeHtml(f.name)} (${f.lineCount} س) <button type="button" data-rm-file-idx="${idx}" style="border:none;background:transparent;cursor:pointer;font-weight:700;">×</button></span>`
      )
      .join(' ');
    chip.innerHTML = `<div class="sj-chip-wrap"><strong>${state.attachedFiles.length} ملف (${totalLines} سطر):</strong> ${itemsHtml}</div><button id="removeAllFilesBtn" type="button" class="sj-btn sj-btn-ghost sj-btn-sm">إزالة الكل</button>`;

    const rmAll = $('removeAllFilesBtn');
    if (rmAll) {
      rmAll.addEventListener('click', () => {
        state.attachedFiles = [];
        syncPrimaryFileState();
        if ($('fileInput')) $('fileInput').value = '';
        renderAttachedFilesChip();
      });
    }

    chip.querySelectorAll('[data-rm-file-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rm-file-idx'));
        if (idx >= 0 && idx < state.attachedFiles.length) {
          state.attachedFiles.splice(idx, 1);
          syncPrimaryFileState();
          renderAttachedFilesChip();
        }
      });
    });
  }

  function addAttachedFile(fileName, text) {
    const lineCount = String(text || '').split(/\r?\n/).length;
    const analysis =
      typeof A.analyzeFileContent === 'function'
        ? A.analyzeFileContent(fileName, text)
        : { fileName, lineCount, findings: [] };

    const existingIdx = state.attachedFiles.findIndex((f) => f.name === fileName);
    const entry = {
      name: fileName,
      content: text,
      lineCount: analysis.lineCount || lineCount,
      analysis
    };
    if (existingIdx >= 0) {
      state.attachedFiles[existingIdx] = entry;
    } else if (state.attachedFiles.length < 25) {
      state.attachedFiles.push(entry);
    }
    syncPrimaryFileState();
    renderAttachedFilesChip();
  }

  function setAttachedFile(fileName, text) {
    addAttachedFile(fileName, text);
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
      reader.readAsDataURL(file);
    });
  }

  function setAttachedImage(fileName, mimeType, dataUrl) {
    state.attachedImageName = fileName;
    state.attachedImageMime = mimeType || 'image/jpeg';
    state.attachedImageDataUrl = dataUrl;

    const box = $('attachedImageBox');
    if (!box) return;
    box.classList.remove('hidden');
    box.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <img src="${escapeHtml(dataUrl)}" alt="${escapeHtml(fileName)}" style="width:40px;height:40px;object-fit:cover;border-radius:8px;border:1px solid #cbd5e1;" />
        <span>🖼️ ${escapeHtml(fileName)}</span>
      </div>
      <button id="clearImageChipBtn" type="button" class="sj-btn sj-btn-ghost sj-btn-sm">إزالة</button>
    `;
    const rmBtn = $('clearImageChipBtn');
    if (rmBtn) {
      rmBtn.addEventListener('click', () => {
        state.attachedImageName = '';
        state.attachedImageMime = '';
        state.attachedImageDataUrl = '';
        if ($('imageInput')) $('imageInput').value = '';
        box.classList.add('hidden');
        box.innerHTML = '';
      });
    }
  }

  function buildPromptWithMedia(rawPrompt) {
    const parts = [];
    const text = String(rawPrompt || '').trim();
    if (text) parts.push(text);

    if (state.attachedImageDataUrl) {
      const approxKb = Math.round((state.attachedImageDataUrl.length * 3) / 4 / 1024);
      parts.push(
        `[صورة مرفقة: ${state.attachedImageName || 'image'} | النوع: ${state.attachedImageMime} | الحجم التقريبي: ${approxKb}KB]\nملاحظة: أجب عن أي سؤال متعلق بالصورة أو وصف محتواها وما يظهر فيها بوضوح ودقة، وإذا لم تتمكن من معاينة بيانات الصورة مباشرة فأوضِح ذلك بوضوح.`
      );
    }

    return parts.join('\n\n').trim();
  }

  function renderProviders() {
    const bar = $('providersBar');
    if (!bar) return;
    const providers = getProvidersList();
    bar.innerHTML = providers
      .map((p) => {
        const active = state.selectedProviders.includes(p.id);
        return `
        <button type="button" data-pid="${escapeHtml(p.id)}" class="sj-provider-pill ${active ? 'active' : ''}">
          <span>${active ? '✓' : '+'}</span>
          <span>${escapeHtml(p.name)}</span>
        </button>
      `;
      })
      .join('');
    if ($('activeProvidersCount')) {
      $('activeProvidersCount').textContent = `${state.selectedProviders.length} مزود نشط`;
    }
  }

  function renderCrossExam(crossExam) {
    const card = $('crossExamCard');
    const out = $('crossExamOutput');
    const badge = $('crossExamBadge');
    if (!card || !out) return;

    if (!crossExam || !crossExam.enabled) {
      card.classList.add('hidden');
      return;
    }

    card.classList.remove('hidden');

    if (!crossExam.hasConflict) {
      if (badge) badge.textContent = 'إجماع كامل ✓';
      out.textContent = crossExam.consensusNote || 'لم تُرصد أي تناقضات جوهرية بين أعضاء المجلس.';
      return;
    }

    if (badge) badge.textContent = 'مواجهة مباشرة ⚡';
    const lines = [`📌 نقطة الخلاف: ${crossExam.topic || 'خلاف تقني بين عضوين'}`, ''];
    (crossExam.duel || []).forEach((d) => {
      const icon = d.stance === 'صمد' ? '🛡️' : d.stance === 'تراجع' ? '🏳️' : '⚖️';
      lines.push(`${icon} ${d.name} [${d.stance || 'محايد'}]:`);
      if (d.initialClaim) lines.push(`  • الادعاء الأولي: ${d.initialClaim}`);
      if (d.defense) lines.push(`  • الرد بعد الاستجواب: ${d.defense}`);
      lines.push('');
    });
    if (crossExam.finalRuling) {
      lines.push(`⚖️ الحكم النهائي: ${crossExam.finalRuling}`);
    }
    out.textContent = lines.join('\n');
  }

  async function runSilentSandboxProof(code, fileName) {
    const statusBadge = $('sandboxStatusBadge');
    const reportBox = $('sandboxReportBox');
    const fileBadge = $('cleanCodeFileBadge');
    if (!statusBadge || !reportBox) return null;

    if (!S || typeof S.verifyCode !== 'function') {
      state.lastSandboxProof = null;
      applyCleanCodeGateButtons(false);
      statusBadge.textContent = '⛔ مرفوضة — المختبر غير متاح';
      statusBadge.style.background = '#fee2e2';
      statusBadge.style.color = '#991b1b';
      if (fileBadge) fileBadge.textContent = 'غير معتمدة';
      reportBox.textContent = '⛔ لا يمكن اعتماد أي نسخة نهائية لأن ملف sandbox-runner.js غير متوفر.';
      renderProcessParticipants();
      return null;
    }

    statusBadge.textContent = 'جاري الاختبار الصامت...';
    statusBadge.style.background = '#fef3c7';
    statusBadge.style.color = '#92400e';
    reportBox.textContent = '⏳ جاري تشغيل الكود بصمت في بيئة معزولة للتأكد من خلوّه من الأخطاء قبل اعتماده...';

    const proof = await S.verifyCode(code, fileName);
    state.lastSandboxProof = proof;
    const approved = Boolean(proof && proof.ok);
    applyCleanCodeGateButtons(approved);

    statusBadge.textContent = approved ? `✅ معتمدة (${proof.badge})` : `⛔ مرفوضة (${proof.badge})`;
    if (fileBadge) {
      const lineCount = String(code || '').split(/\r?\n/).length;
      fileBadge.textContent = approved
        ? `${state.lastCleanFileName} (${lineCount} سطر) — معتمدة`
        : `مرفوضة — فشلت في التشغيل الصامت`;
    }

    if (approved) {
      statusBadge.style.background = '#dcfce7';
      statusBadge.style.color = '#166534';
    } else {
      statusBadge.style.background = '#fee2e2';
      statusBadge.style.color = '#991b1b';
    }

    const lines = [
      approved
        ? `✅ نجح التشغيل الصامت وتم اعتماد النسخة النهائية: ${proof.summary}`
        : `⛔ لم تُعتمد نسخة نهائية لأن التشغيل الصامت فشل: ${proof.summary}`
    ];
    if (proof.errors && proof.errors.length) {
      lines.push('\nالأخطاء التي منعت الاعتماد:\n• ' + proof.errors.join('\n• '));
    }
    if (proof.warnings && proof.warnings.length) {
      lines.push('\nملاحظات البيئة المعزولة:\n• ' + proof.warnings.join('\n• '));
    }
    reportBox.textContent = lines.join('\n');
    renderProcessParticipants();
    return proof;
  }

  function renderCleanFilesTabs() {
    const tabsBar = $('cleanFilesTabsBar');
    if (!tabsBar) return;
    const names = Object.keys(state.cleanFilesMap || {});
    if (names.length <= 1) {
      tabsBar.classList.add('hidden');
      tabsBar.innerHTML = '';
      return;
    }
    tabsBar.classList.remove('hidden');
    tabsBar.innerHTML = names
      .map((fn) => {
        const entry = state.cleanFilesMap[fn] || {};
        const isSelected = fn === state.lastCleanFileName;
        const icon = entry.approved ? '✅' : entry.proof ? '⛔' : '⏳';
        return `<button type="button" data-clean-tab="${escapeHtml(fn)}" class="sj-provider-pill ${
          isSelected ? 'active' : ''
        }"><span>${icon} ${escapeHtml(fn)}</span></button>`;
      })
      .join('');
  }

  async function selectCleanFileTab(fileName) {
    const entry = state.cleanFilesMap[fileName];
    if (!entry) return;
    state.lastCleanFileName = fileName;
    state.lastCleanCode = entry.code;
    state.lastSandboxProof = entry.proof || null;

    const out = $('cleanCodeOutput');
    const badge = $('cleanCodeFileBadge');
    const statusBadge = $('sandboxStatusBadge');
    const reportBox = $('sandboxReportBox');

    if (out) out.textContent = entry.code;
    const lineCount = String(entry.code || '').split(/\r?\n/).length;
    if (badge) {
      badge.textContent = entry.approved
        ? `${fileName} (${lineCount} سطر) — معتمدة`
        : `${fileName} (${lineCount} سطر) — مرفوضة`;
    }

    if (entry.proof) {
      const approved = Boolean(entry.proof.ok);
      applyCleanCodeGateButtons(approved);
      if (statusBadge) {
        statusBadge.textContent = approved ? `✅ معتمدة (${entry.proof.badge})` : `⛔ مرفوضة (${entry.proof.badge})`;
        statusBadge.style.background = approved ? '#dcfce7' : '#fee2e2';
        statusBadge.style.color = approved ? '#166534' : '#991b1b';
      }
      if (reportBox) {
        const lines = [
          approved
            ? `✅ نجح التشغيل الصامت وتم اعتماد النسخة: ${entry.proof.summary}`
            : `⛔ لم تُعتمد النسخة لأن التشغيل الصامت فشل: ${entry.proof.summary}`
        ];
        if (entry.proof.errors && entry.proof.errors.length) {
          lines.push('\nالأخطاء التي منعت الاعتماد:\n• ' + entry.proof.errors.join('\n• '));
        }
        reportBox.textContent = lines.join('\n');
      }
    } else {
      applyCleanCodeGateButtons(false);
    }

    if ($('ghPathInput')) {
      $('ghPathInput').value = fileName;
    }

    renderCleanFilesTabs();
    renderProcessParticipants();
    const modal = $('floatingResultModal');
    if (modal && !modal.classList.contains('hidden')) syncFloatingModalContent();
  }

  async function processCleanFilesBatch(verdictObj, attachedFiles, fallbackFileName) {
    const card = $('cleanCodeCard');
    const details = $('cleanCodeDetails');
    const rawSingle = String(verdictObj?.clean_code || '').trim();
    const rawMap =
      verdictObj?.clean_codes && typeof verdictObj.clean_codes === 'object'
        ? verdictObj.clean_codes
        : {};

    const entries = {};
    for (const [k, v] of Object.entries(rawMap)) {
      const codeStr = String(v || '').trim();
      if (codeStr && codeStr.length > 10) {
        entries[String(k)] = { code: codeStr, proof: null, approved: false, sourceTag: 'مصحح من المجلس' };
      }
    }

    // Ensure EVERY attached file (e.g. all 7 files) has a clean entry ready for SandboxRunner & download
    if (Array.isArray(attachedFiles) && attachedFiles.length > 0) {
      attachedFiles.forEach((af, idx) => {
        const afName = String(af.name || `file_${idx + 1}.js`);
        const matchedKey = Object.keys(entries).find(
          (ek) => ek === afName || ek.endsWith('/' + afName) || afName.endsWith('/' + ek)
        );
        if (!matchedKey) {
          if (idx === 0 && rawSingle && rawSingle.length > 10) {
            entries[afName] = { code: rawSingle, proof: null, approved: false, sourceTag: 'مصحح من المجلس' };
          } else if (af.content && String(af.content).trim()) {
            entries[afName] = {
              code: String(af.content).trim(),
              proof: null,
              approved: false,
              sourceTag: 'نسخة الملف المفحوصة'
            };
          }
        }
      });
    } else if (!Object.keys(entries).length && rawSingle) {
      const targetName = fallbackFileName || 'fixed-code.js';
      entries[targetName] = { code: rawSingle, proof: null, approved: false, sourceTag: 'مصحح من المجلس' };
    }

    const fileNames = Object.keys(entries);
    if (!fileNames.length) {
      state.cleanFilesMap = {};
      state.lastCleanCode = '';
      state.lastSandboxProof = null;
      applyCleanCodeGateButtons(false);
      if (card) card.classList.add('hidden');
      renderCleanFilesTabs();
      renderProcessParticipants();
      return null;
    }

    state.cleanFilesMap = entries;
    if (card) card.classList.remove('hidden');
    if (details) details.open = true;

    let passedCount = 0;
    for (const fn of fileNames) {
      const codeStr = state.cleanFilesMap[fn].code;
      const proof = S && typeof S.verifyCode === 'function'
        ? await S.verifyCode(codeStr, fn)
        : { ok: false, badge: 'المختبر غير متاح', summary: 'sandbox-runner.js غير متوفر', errors: [] };
      const approved = Boolean(proof && proof.ok);
      if (approved) passedCount++;
      state.cleanFilesMap[fn] = {
        code: codeStr,
        proof,
        approved
      };
    }

    const primaryName = fileNames[0];
    await selectCleanFileTab(primaryName);
    return {
      total: fileNames.length,
      passed: passedCount,
      primaryProof: state.cleanFilesMap[primaryName]?.proof || null
    };
  }

  async function renderCleanCode(cleanCode, fileName) {
    if (!String(cleanCode || '').trim()) {
      return await processCleanFilesBatch({ clean_code: '', clean_codes: {} }, [], fileName);
    }
    return await processCleanFilesBatch({ clean_code: cleanCode }, [], fileName);
  }

  function renderSidebarFolders() {
    const list = $('sidebarFoldersList');
    if (!list) return;
    list.innerHTML = state.folders
      .map((folder) => {
        const active = state.activeFolder === folder;
        const count =
          folder === 'الكل'
            ? state.history.length
            : folder === 'مثبّتة'
            ? state.history.filter((x) => x.pinned).length
            : state.history.filter((x) => x.folder === folder).length;
        const icon = folder === 'مثبّتة' ? '📌' : folder === 'الكل' ? '🗂️' : '📁';
        return `
          <button type="button" data-folder="${escapeHtml(folder)}" class="sj-folder-row ${active ? 'active' : ''}">
            <span style="display:flex;align-items:center;gap:7px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <span>${icon}</span>
              <span>${escapeHtml(folder)}</span>
            </span>
            <span style="font-size:11px;opacity:0.75;">${count}</span>
          </button>
        `;
      })
      .join('');
  }

  function renderSidebarHistory() {
    const list = $('sidebarHistoryList');
    const totalPill = $('archiveTotalPill');
    if (totalPill) totalPill.textContent = String(state.history.length);
    if (!list) return;

    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.history.filter((h) => {
      const folderOk =
        state.activeFolder === 'الكل'
          ? true
          : state.activeFolder === 'مثبّتة'
          ? Boolean(h.pinned)
          : h.folder === state.activeFolder;
      if (!folderOk) return false;
      if (!q) return true;
      return `${h.title} ${h.summary} ${h.folder}`.toLowerCase().includes(q);
    });

    if (!filtered.length) {
      list.innerHTML = '<div style="padding:8px;font-size:12px;color:#64748b;">لا توجد محادثات هنا.</div>';
      return;
    }

    list.innerHTML = filtered
      .slice(0, 30)
      .map((h) => {
        const realIdx = state.history.findIndex((x) => x.id === h.id);
        const isActive = state.activeSessionId === h.id;
        return `
          <button type="button" data-side-restore-idx="${realIdx}" class="sj-side-chat-row ${isActive ? 'active' : ''}" title="${escapeHtml(h.title)}">
            <span>${h.pinned ? '📌' : '💬'}</span>
            <span class="sj-side-chat-title">${escapeHtml(h.title)}</span>
          </button>
        `;
      })
      .join('');
  }

  function renderArchiveFoldersBar() {
    const bar = $('archiveFoldersBar');
    if (!bar) return;
    bar.innerHTML = state.folders
      .map((folder) => {
        const active = state.activeFolder === folder;
        const count =
          folder === 'الكل'
            ? state.history.length
            : folder === 'مثبّتة'
            ? state.history.filter((x) => x.pinned).length
            : state.history.filter((x) => x.folder === folder).length;
        const icon = folder === 'مثبّتة' ? '📌 ' : folder === 'الكل' ? '🗂️ ' : '📁 ';
        return `
        <button type="button" data-folder="${escapeHtml(folder)}" class="sj-provider-pill ${active ? 'active' : ''}">
          <span>${icon}${escapeHtml(folder)}</span>
          <span>(${count})</span>
        </button>
      `;
      })
      .join('');
  }

  function renderHistory() {
    renderSidebarFolders();
    renderSidebarHistory();
    renderArchiveFoldersBar();

    const list = $('historyList');
    const countBadge = $('archiveCountBadge');
    if (!list) return;

    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.history.filter((h) => {
      const folderOk =
        state.activeFolder === 'الكل'
          ? true
          : state.activeFolder === 'مثبّتة'
          ? Boolean(h.pinned)
          : h.folder === state.activeFolder;
      if (!folderOk) return false;
      if (!q) return true;
      return `${h.title} ${h.summary} ${h.folder}`.toLowerCase().includes(q);
    });

    if (countBadge) {
      countBadge.textContent = `${filtered.length} / ${state.history.length} حوار`;
    }

    if (!filtered.length) {
      list.innerHTML = '<div class="sj-mini-note">لا توجد محادثات مطابقة في هذا الدفتر.</div>';
      return;
    }

    const folderOptionsHtml = (currentFolder) =>
      state.folders
        .filter((f) => f !== 'الكل' && f !== 'مثبّتة')
        .map(
          (f) =>
            `<option value="${escapeHtml(f)}" ${f === currentFolder ? 'selected' : ''}>${escapeHtml(f)}</option>`
        )
        .join('');

    list.innerHTML = filtered
      .map((h) => {
        const realIdx = state.history.findIndex((x) => x.id === h.id);
        return `
      <article class="sj-archive-card">
        <div>
          <div class="sj-archive-card-top">
            <div>
              <h3 class="sj-archive-card-title">${h.pinned ? '📌 ' : ''}${escapeHtml(h.title)}</h3>
              <div class="sj-archive-card-meta">${escapeHtml(h.time)} • <span class="sj-badge">${escapeHtml(h.folder || 'عام')}</span></div>
            </div>
            <select data-move-folder-idx="${realIdx}" style="padding:4px 6px;border-radius:8px;border:1px solid #cbd5e1;font-size:12px;">
              ${folderOptionsHtml(h.folder)}
            </select>
          </div>
          ${h.summary ? `<div class="sj-archive-card-snippet" style="margin-top:8px;">${escapeHtml(String(h.summary).slice(0, 320))}</div>` : ''}
        </div>
        <div class="sj-archive-card-actions">
          <button type="button" data-restore-idx="${realIdx}" class="sj-btn sj-btn-primary sj-btn-sm">فتح</button>
          <button type="button" data-pin-idx="${realIdx}" class="sj-btn sj-btn-ghost sj-btn-sm">${h.pinned ? 'إلغاء التثبيت' : 'تثبيت'}</button>
          <button type="button" data-export-idx="${realIdx}" class="sj-btn sj-btn-ghost sj-btn-sm">MD</button>
          <button type="button" data-delete-idx="${realIdx}" class="sj-btn sj-btn-ghost sj-btn-sm">حذف</button>
        </div>
      </article>
    `;
      })
      .join('');
  }

  function restoreSessionByIndex(idx) {
    const item = state.history[idx];
    if (!item) return;
    state.activeSessionId = item.id;
    switchView('workspace');
    hideEmptyHeroIfActive();
    if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
    if ($('unifiedResultTitle')) $('unifiedResultTitle').textContent = `🗂️ ${item.title}`;
    if ($('unifiedOutput')) $('unifiedOutput').textContent = item.summary || item.title || '';
    renderSidebarHistory();
    openFloatingResultModal(true);
    setStatus(`تم فتح "${item.title}" من الأرشيف.`);
  }

  function renderResponses(responses) {
    const box = $('modelsOutputList');
    const secCard = $('modelsSectionCard');
    const countBadge = $('modelsCountBadge');
    if (!box) return;

    if (!Array.isArray(responses) || !responses.length) {
      if (secCard) secCard.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    if (secCard) secCard.classList.remove('hidden');
    const okCount = responses.filter((r) => r.ok).length;
    if (countBadge) countBadge.textContent = `${okCount} / ${responses.length} رد`;

    box.innerHTML = responses
      .map((r) => {
        const display = r.ok ? formatModelText(r.text) : r.error || 'لم يشارك';
        const timeTag = r.durationMs ? ` (${(r.durationMs / 1000).toFixed(1)}ث)` : '';
        return `
      <div class="sj-model-item">
        <strong>${escapeHtml(r.provider || r.id || 'نموذج')} ${r.ok ? '✓' : '✗'}${escapeHtml(timeTag)}</strong>
        <div class="sj-prose-box">${escapeHtml(display)}</div>
      </div>
    `;
      })
      .join('');
  }

  function buildChatTranscript(newUserText) {
    const historyLines = state.chatMessages.slice(-8).map((m) =>
      m.role === 'user' ? `المستخدم: ${m.text}` : `المساعد: ${m.text}`
    );
    if (!historyLines.length) return newUserText;
    return `سياق المحادثة السابقة:\n${historyLines.join('\n')}\n\nالسؤال / الرسالة الجديدة:\n${newUserText}`;
  }

  async function handleRunChatQuestion() {
    const rawPrompt = ($('promptInput') && $('promptInput').value) || '';
    const combinedPrompt = buildPromptWithMedia(buildChatTranscript(rawPrompt));
    const attachedFiles = state.attachedFiles.length
      ? state.attachedFiles.map((f) => ({ name: f.name, content: f.content }))
      : state.attachedFileName
      ? [{ name: state.attachedFileName, content: state.attachedFileText }]
      : [];

    if (!combinedPrompt.trim() && !attachedFiles.length && !state.attachedImageDataUrl) {
      setStatus('اكتب سؤالاً أو رسالة للمحادثة أو ارفع صورة أولاً.');
      return;
    }

    hideEmptyHeroIfActive();
    if ($('unifiedResultTitle')) {
      $('unifiedResultTitle').textContent = '💬 المحادثة والأسئلة';
    }
    if ($('crossExamCard')) $('crossExamCard').classList.add('hidden');
    await renderCleanCode('', '');

    startThinkingTimer();
    setStatus('جاري إرسال السؤال إلى النماذج...');

    const result =
      typeof C.runCouncilQuery === 'function'
        ? await C.runCouncilQuery({
            prompt: combinedPrompt,
            mode: 'question',
            providers: state.selectedProviders,
            fileContext: state.attachedAnalysis,
            files: attachedFiles,
            image: state.attachedImageDataUrl
              ? {
                  name: state.attachedImageName,
                  mimeType: state.attachedImageMime,
                  dataUrl: state.attachedImageDataUrl
                }
              : null
          })
        : { ok: false, error: 'CouncilClient غير متوفر', responses: [], crossExam: null };

    stopThinkingTimer(true);
    state.lastJudgeData = result;

    const firstOk = Array.isArray(result.responses) ? result.responses.find((r) => r.ok && r.text) : null;
    const replyText = firstOk
      ? formatModelText(firstOk.text)
      : result.unified || result.error || 'لم يرد أي نموذج.';

    if (rawPrompt.trim()) {
      state.chatMessages.push({ role: 'user', text: rawPrompt.trim() });
      if ($('promptInput')) $('promptInput').value = '';
    }
    if (firstOk) {
      state.chatMessages.push({ role: 'assistant', text: replyText.slice(0, 800) });
    }

    if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
    if ($('unifiedOutput')) $('unifiedOutput').textContent = replyText;
    renderResponses(result.responses);
    renderProcessParticipants();

    const sec = (state.lastThinkingDurationMs / 1000).toFixed(1);
    setStatus(result.ok ? `تمت الإجابة في ${sec}ث.` : `تنبيه (${sec}ث): ${result.error}`);

    recordArchiveEntry({
      title: `💬 ${(rawPrompt || state.attachedImageName || 'محادثة').slice(0, 56)}`,
      summary: replyText,
      folder: 'أسئلة ومحادثات'
    });

    openFloatingResultModal(true);
  }

  async function attemptAutoRepairCleanCode(failedCode, fileName, sandboxErrors, basePrompt, attachedFiles) {
    if (state.autoRepairAttemptedForCurrentRun || typeof C.runCouncilQuery !== 'function') {
      return null;
    }
    state.autoRepairAttemptedForCurrentRun = true;

    const repairPrompt = [
      'فشل التشغيل الصامت للنسخة المصححة السابقة وأُوقِف اعتمادها. أعد كتابة الملف كاملاً ومكتملاً بدون أي قطع أو اختصار أو أخطاء تشغيل:',
      `اسم الملف: ${fileName}`,
      `أخطاء التشغيل الصامت: ${(sandboxErrors || []).join(' | ')}`,
      basePrompt ? `المطلوب الأصلي: ${basePrompt}` : '',
      `النسخة التي فشلت:\n${String(failedCode || '').slice(0, 3500)}`
    ]
      .filter(Boolean)
      .join('\n\n');

    setStatus('🔄 فشل التشغيل الصامت — جاري محاولة إصلاح تلقائية للنسخة...');
    const repairResult = await C.runCouncilQuery({
      prompt: repairPrompt,
      mode: 'code',
      providers: state.selectedProviders,
      fileContext: state.attachedAnalysis,
      files: attachedFiles
    });

    const repairedCode = String(repairResult?.raw?.verdict?.clean_code || '').trim();
    if (!repairedCode) return null;
    return repairedCode;
  }

  async function commandIncompleteMember(memberName) {
    if (typeof C.runCouncilQuery !== 'function') {
      setStatus('CouncilClient غير متوفر.');
      return;
    }
    const cleanMember = String(memberName || '').trim();
    const rawPrompt = ($('promptInput') && $('promptInput').value) || '';
    const attachedFiles = state.attachedFiles.length
      ? state.attachedFiles.map((f) => ({ name: f.name, content: f.content }))
      : state.attachedFileName
      ? [{ name: state.attachedFileName, content: state.attachedFileText }]
      : [];

    const prevOkReports = Array.isArray(state.lastJudgeData?.responses)
      ? state.lastJudgeData.responses
          .filter((r) => r.ok && r.text)
          .map((r) => `[${r.provider}]: ${String(r.text).slice(0, 900)}`)
          .join('\n\n')
      : '';

    const directivePrompt = [
      `أمر إلزامي للعضو (${cleanMember}) الذي لم يتم فحصه في الجولة السابقة: أتمّ الفحص فوراً وأعطِ رأيك الكامل ونسخة كود نظيفة ومكتملة بدون أي قطع أو اختصار.`,
      rawPrompt ? `الطلب الأصلي:\n${rawPrompt}` : '',
      prevOkReports ? `ملخص ردود الأعضاء السابقين:\n${prevOkReports}` : ''
    ]
      .filter(Boolean)
      .join('\n\n');

    startThinkingTimer();
    setStatus(`📣 جاري توجيه أمر إتمام الفحص إلى ${cleanMember}...`);

    const followUp = await C.runCouncilQuery({
      prompt: directivePrompt,
      mode: 'code',
      providers: state.selectedProviders,
      fileContext: state.attachedAnalysis,
      files: attachedFiles
    });

    stopThinkingTimer(true);

    const existingResponses = Array.isArray(state.lastJudgeData?.responses)
      ? [...state.lastJudgeData.responses]
      : [];
    const newOkList = Array.isArray(followUp?.responses) ? followUp.responses.filter((r) => r.ok && r.text) : [];

    if (newOkList.length) {
      const targetIdx = existingResponses.findIndex(
        (m) => String(m.provider || '').toLowerCase() === cleanMember.toLowerCase()
      );
      const promoted = {
        ...newOkList[0],
        provider: `${cleanMember} (مُكمّل بأمر مباشر)`
      };
      if (targetIdx >= 0) {
        existingResponses[targetIdx] = promoted;
      } else {
        existingResponses.push(promoted);
      }
    }

    const mergedJudgeData = {
      ...(state.lastJudgeData || {}),
      ok: existingResponses.some((r) => r.ok) || Boolean(followUp?.ok),
      responses: existingResponses,
      raw: {
        ...(state.lastJudgeData?.raw || {}),
        verdict: {
          ...(state.lastJudgeData?.raw?.verdict || {}),
          clean_code:
            followUp?.raw?.verdict?.clean_code ||
            state.lastJudgeData?.raw?.verdict?.clean_code ||
            ''
        }
      }
    };

    state.lastJudgeData = mergedJudgeData;
    renderResponses(mergedJudgeData.responses);
    renderProcessParticipants();

    const followUpClean = String(followUp?.raw?.verdict?.clean_code || '').trim();
    if (followUpClean) {
      await renderCleanCode(followUpClean, state.attachedFileName || 'fixed-code.js');
    }

    setStatus(
      newOkList.length
        ? `✅ أتمّ ${cleanMember} استجابة الأمر وأضاف تقريره.`
        : `⚠️ لم يستجب ${cleanMember} ضمن المهلة.`
    );
  }

  async function extractFinalConsensusVersion() {
    if (typeof C.runCouncilQuery !== 'function') {
      setStatus('CouncilClient غير متوفر.');
      return;
    }

    const incompleteList = getIncompleteMemberNames(state.lastJudgeData);
    if (incompleteList.length) {
      setStatus(`⚡ جاري حث الأعضاء غير المكتملين (${incompleteList.join('، ')}) قبل استخراج النسخة بالإجماع...`);
      for (const missingName of incompleteList.slice(0, 3)) {
        await commandIncompleteMember(missingName);
      }
    }

    const members = Array.isArray(state.lastJudgeData?.responses)
      ? state.lastJudgeData.responses.filter((r) => r.ok && r.text)
      : [];
    if (!members.length) {
      setStatus('لا توجد ردود مشاركة لاستخراج النسخة بالإجماع منها.');
      return;
    }

    const rawPrompt = ($('promptInput') && $('promptInput').value) || '';
    const attachedFiles = state.attachedFiles.length
      ? state.attachedFiles.map((f) => ({ name: f.name, content: f.content }))
      : state.attachedFileName
      ? [{ name: state.attachedFileName, content: state.attachedFileText }]
      : [];

    const councilSummary = members
      .map((m, idx) => `--- عضو ${idx + 1}: ${m.provider} ---\n${String(m.text).slice(0, 1400)}`)
      .join('\n\n');

    const consensusPrompt = [
      'بناءً على آراء جميع الأعضاء المشاركين أدناه، استخرج "النسخة الأخيرة بالإجماع" الكاملة والموحدة والمتفق عليها، واكتب الكود النهائي كاملاً ومكتملاً بدون أي نقص أو اختصار داخل clean_code، مع توضيح نقاط الإجماع في detailed_report:',
      rawPrompt ? `الطلب الأصلي:\n${rawPrompt}` : '',
      state.lastCleanCode ? `النسخة المرشحة الحالية:\n${state.lastCleanCode.slice(0, 2800)}` : '',
      `ردود الأعضاء المشاركين (${members.length}):\n${councilSummary}`
    ]
      .filter(Boolean)
      .join('\n\n');

    state.autoRepairAttemptedForCurrentRun = false;
    startThinkingTimer();
    setStatus('🤝 جاري صياغة النسخة الأخيرة بالإجماع...');

    const consensusRes = await C.runCouncilQuery({
      prompt: consensusPrompt,
      mode: 'code',
      providers: state.selectedProviders,
      fileContext: state.attachedAnalysis,
      files: attachedFiles
    });

    stopThinkingTimer(true);

    const consensusText =
      consensusRes?.unified ||
      (typeof A.synthesizeJudgeResponses === 'function' ? A.synthesizeJudgeResponses(consensusRes.responses) : '') ||
      '';

    if (consensusText) {
      if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
      if ($('unifiedOutput')) $('unifiedOutput').textContent = consensusText;
    }

    const consensusCode = String(
      consensusRes?.raw?.verdict?.clean_code || state.lastCleanCode || ''
    ).trim();
    const targetFileName = state.attachedFileName || state.lastCleanFileName || 'fixed-code.js';

    if (consensusCode) {
      let proof = await renderCleanCode(consensusCode, targetFileName);
      if (proof && !proof.ok) {
        const repaired = await attemptAutoRepairCleanCode(
          consensusCode,
          targetFileName,
          proof.errors || [],
          rawPrompt,
          attachedFiles
        );
        if (repaired) {
          proof = await renderCleanCode(repaired, targetFileName);
        }
      }
      if (proof && proof.ok) {
        setStatus('✅ تم استخراج النسخة الأخيرة بالإجماع واجتازت التشغيل الصامت.');
      } else {
        setStatus('⛔ تم إعداد نسخة الإجماع لكنها لم تجتز التشغيل الصامت بعد.');
      }
    } else {
      setStatus('تم استخراج خلاصة الإجماع من الأعضاء المشاركين.');
    }

    openFloatingResultModal(true);
  }

  async function handlePushCleanCode() {
    if (!GH || typeof GH.pushFile !== 'function') {
      setGhStatus('وحدة github-sync.js غير متوفرة.');
      return;
    }
    if (!state.lastCleanCode) {
      setGhStatus('لا توجد نسخة نظيفة جاهزة للرفع بعد. نفّذ الفحص أولاً.');
      return;
    }
    if (!state.lastCleanCodeApproved) {
      setGhStatus('⛔ الرفع مرفوض: لم تجتز هذه النسخة التشغيل الصامت بنجاح.');
      setStatus('تم منع الرفع إلى GitHub لأن التشغيل الصامت لم ينجح.');
      return;
    }

    const cfg = readGhFormConfig();
    const rawPath =
      (($('ghPathInput') && $('ghPathInput').value) || state.attachedFileName || state.lastCleanFileName || '').trim();
    const commitMsg = (($('ghCommitMsgInput') && $('ghCommitMsgInput').value) || '').trim();

    if (!rawPath) {
      setGhStatus('أدخل مسار الملف المطلوب رفعه (مثال: app.js أو js/app.js).');
      return;
    }

    setGhStatus(`⏳ جاري رفع النسخة المعتمدة إلى ${cfg.owner}/${cfg.repo} (${cfg.branch}) عبر المسار ${rawPath}...`);
    const res = await GH.pushFile({
      path: rawPath,
      content: state.lastCleanCode,
      message: commitMsg || `Smart Judge v4.5: verified update ${rawPath}`,
      customCfg: cfg
    });

    if (res.ok) {
      state.lastGhAction = {
        type: 'push',
        repoLabel: `${cfg.owner}/${cfg.repo}@${cfg.branch}`,
        path: res.path
      };
      renderProcessParticipants();
      setGhStatus(`✅ تم رفع الملف المعتمد (${res.path}) بنجاح إلى فرع ${cfg.branch} (Commit: ${(res.commitSha || '').slice(0, 7)}).`);
      setStatus(`تم رفع ${res.path} إلى GitHub بنجاح.`);
    } else {
      setGhStatus(`❌ فشل الرفع: ${res.error}`);
    }
  }

  function resetCurrentWorkspace() {
    closeFloatingResultModal(true);
    stopThinkingTimer(false);
    if ($('promptInput')) $('promptInput').value = '';
    if ($('unifiedOutput')) $('unifiedOutput').textContent = '';
    if ($('unifiedResultCard')) $('unifiedResultCard').classList.add('hidden');
    if ($('crossExamCard')) $('crossExamCard').classList.add('hidden');
    if ($('cleanCodeCard')) $('cleanCodeCard').classList.add('hidden');
    if ($('modelsSectionCard')) $('modelsSectionCard').classList.add('hidden');
    if ($('modelsOutputList')) $('modelsOutputList').innerHTML = '';
    state.activeSessionId = null;
    state.cleanFilesMap = {};
    state.lastCleanCode = '';
    state.lastJudgeData = null;
    state.lastSandboxProof = null;
    state.lastCleanCodeApproved = false;
    state.autoRepairAttemptedForCurrentRun = false;
    state.chatMessages = [];
    applyCleanCodeGateButtons(false);
    renderCleanFilesTabs();
    renderProcessParticipants();
    renderSidebarHistory();
    showEmptyHero();
    setStatus('جاهز لمحادثة أو فحص جديد.');
  }

  function bindEvents() {
    if ($('openFloatingResultBtn')) {
      $('openFloatingResultBtn').addEventListener('click', () => openFloatingResultModal(true));
    }

    if ($('floatingModalBody')) {
      $('floatingModalBody').addEventListener('click', async (e) => {
        const tabBtn = e.target.closest('[data-modal-clean-tab]');
        if (tabBtn) {
          const fn = tabBtn.getAttribute('data-modal-clean-tab') || '';
          if (fn) {
            await selectCleanFileTab(fn);
            syncFloatingModalContent();
          }
          return;
        }

        const cmdBtn = e.target.closest('[data-modal-cmd-member]');
        if (cmdBtn) {
          const nm = cmdBtn.getAttribute('data-modal-cmd-member') || '';
          if (nm) {
            await commandIncompleteMember(nm);
            syncFloatingModalContent();
          }
          return;
        }

        if (e.target.closest('#modalCopyCleanBtn')) {
          if (!state.lastCleanCode || !state.lastCleanCodeApproved) return;
          try {
            await navigator.clipboard.writeText(state.lastCleanCode);
            setStatus(`✅ تم نسخ ${state.lastCleanFileName} بالكامل.`);
          } catch (_) {}
          return;
        }

        if (e.target.closest('#modalDownloadCleanBtn')) {
          if (!state.lastCleanCode || !state.lastCleanCodeApproved) return;
          const blob = new Blob([state.lastCleanCode], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = state.lastCleanFileName.split('/').pop() || state.lastCleanFileName || 'fixed-code.js';
          a.click();
          URL.revokeObjectURL(url);
          return;
        }

        if (e.target.closest('#modalDownloadAllCleanBtn')) {
          downloadAllApprovedCleanFiles();
          return;
        }

        if (e.target.closest('#modalPushGhBtn')) {
          if (!state.lastCleanCodeApproved) return;
          closeFloatingResultModal(true);
          if ($('githubDrawer')) $('githubDrawer').classList.remove('hidden');
          await handlePushCleanCode();
          return;
        }

        if (e.target.closest('#modalRerunSandboxBtn')) {
          if (!state.lastCleanCode) return;
          const proof = await runSilentSandboxProof(state.lastCleanCode, state.lastCleanFileName);
          if (state.cleanFilesMap[state.lastCleanFileName]) {
            state.cleanFilesMap[state.lastCleanFileName].proof = proof;
            state.cleanFilesMap[state.lastCleanFileName].approved = Boolean(proof && proof.ok);
          }
          syncFloatingModalContent();
          return;
        }

        if (e.target.closest('#modalConsensusBtn')) {
          await extractFinalConsensusVersion();
          syncFloatingModalContent();
          return;
        }

        if (e.target.closest('#modalCopyUnifiedBtn')) {
          const txt = ($('unifiedOutput') && $('unifiedOutput').textContent) || '';
          if (!txt) return;
          try {
            await navigator.clipboard.writeText(txt);
            setStatus('تم نسخ التقرير الموحد.');
          } catch (_) {}
        }
      });
    }

    if ($('closeFloatingResultBtn')) {
      $('closeFloatingResultBtn').addEventListener('click', () => closeFloatingResultModal(true));
    }
    if ($('toggleComposerInsideModalBtn')) {
      $('toggleComposerInsideModalBtn').addEventListener('click', () => {
        const wrap = $('workspaceComposerWrap');
        const currentlyHidden = wrap ? wrap.classList.contains('hidden') : false;
        setComposerVisible(currentlyHidden);
      });
    }

    if ($('openSidebarBtn')) {
      $('openSidebarBtn').addEventListener('click', () => setSidebarOpen(true));
    }
    if ($('closeSidebarBtn')) {
      $('closeSidebarBtn').addEventListener('click', () => setSidebarOpen(false));
    }
    if ($('sidebarBackdrop')) {
      $('sidebarBackdrop').addEventListener('click', () => setSidebarOpen(false));
    }

    document.querySelectorAll('[data-nav-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchView(btn.getAttribute('data-nav-view') || 'workspace');
      });
    });

    if ($('backToWorkspaceBtn')) {
      $('backToWorkspaceBtn').addEventListener('click', () => switchView('workspace'));
    }

    if ($('newChatSidebarBtn')) {
      $('newChatSidebarBtn').addEventListener('click', () => {
        resetCurrentWorkspace();
        switchView('workspace');
      });
    }

    if ($('toggleNewFolderBtn')) {
      $('toggleNewFolderBtn').addEventListener('click', () => {
        const box = $('newFolderInlineBox');
        if (box) box.classList.toggle('hidden');
      });
    }

    if ($('openProvidersDrawerBtn')) {
      $('openProvidersDrawerBtn').addEventListener('click', () => toggleTopDrawer('providersDrawer'));
    }
    if ($('openGithubDrawerBtn')) {
      $('openGithubDrawerBtn').addEventListener('click', () => toggleTopDrawer('githubDrawer'));
    }
    if ($('openConnectorsDrawerBtn')) {
      $('openConnectorsDrawerBtn').addEventListener('click', () => toggleTopDrawer('connectorsDrawer'));
    }
    if ($('openWebhookDrawerBtn')) {
      $('openWebhookDrawerBtn').addEventListener('click', () => toggleTopDrawer('webhookDrawer'));
    }

    document.querySelectorAll('[data-close-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-close-drawer');
        if (id && $(id)) $(id).classList.add('hidden');
      });
    });

    document.querySelectorAll('[data-quick-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const txt = btn.getAttribute('data-quick-prompt') || '';
        const inp = $('promptInput');
        if (inp) {
          inp.value = txt;
          inp.focus();
        }
      });
    });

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

    if ($('cleanFilesTabsBar')) {
      $('cleanFilesTabsBar').addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-clean-tab]');
        if (!btn) return;
        const fn = btn.getAttribute('data-clean-tab') || '';
        if (fn) await selectCleanFileTab(fn);
      });
    }

    if ($('saveConnectorsBtn')) {
      $('saveConnectorsBtn').addEventListener('click', () => {
        if (!PC || typeof PC.saveConfig !== 'function') return;
        PC.saveConfig(readConnectorsFormConfig());
        setConnectorsStatus('💾 تم حفظ إعدادات صلاحيات مصادر المشروع محلياً على جهازك.');
      });
    }

    if ($('pullFullRepoBtn')) {
      $('pullFullRepoBtn').addEventListener('click', async () => {
        if (!PC || typeof PC.pullRepoTreeFromGitHub !== 'function') return;
        const ghCfg = readGhFormConfig();
        const connCfg = PC.saveConfig(readConnectorsFormConfig());
        setConnectorsStatus('⏳ جاري سحب ملفات المشروع من GitHub...');
        const res = await PC.pullRepoTreeFromGitHub(ghCfg, connCfg.ghFolderPrefix);
        if (res.ok && Array.isArray(res.files)) {
          res.files.forEach((f) => addAttachedFile(f.name, f.content));
          setConnectorsStatus(`✅ تم سحب ${res.files.length} ملف من ${res.source} وإضافتها إلى الجلسة.`);
          setStatus(`تم سحب ${res.files.length} ملف من GitHub جاهزة للفحص.`);
        } else {
          setConnectorsStatus(`❌ ${res.error || 'تعذر سحب الملفات.'}`);
        }
      });
    }

    if ($('pullExternalSourceBtn')) {
      $('pullExternalSourceBtn').addEventListener('click', async () => {
        if (!PC || typeof PC.pullFromExternalUrlOrJson !== 'function') return;
        const urlVal = (($('extArchiveUrlInput') && $('extArchiveUrlInput').value) || '').trim();
        const keyVal = (($('extAuthHeaderInput') && $('extAuthHeaderInput').value) || '').trim();
        setConnectorsStatus('⏳ جاري سحب الأرشيف / البيانات من المصدر الخارجي...');
        const res = await PC.pullFromExternalUrlOrJson(
          urlVal,
          keyVal ? 'Authorization' : '',
          keyVal ? `Bearer ${keyVal}` : ''
        );
        if (res.ok && Array.isArray(res.files)) {
          res.files.forEach((f) => addAttachedFile(f.name, f.content));
          setConnectorsStatus(`✅ تم سحب ${res.files.length} ملف من المصدر الخارجي وإضافته للجلسة.`);
          setStatus(`تم سحب بيانات الأرشيف الخارجي (${res.files.length} ملف).`);
        } else {
          setConnectorsStatus(`❌ ${res.error || 'تعذر سحب المصدر الخارجي.'}`);
        }
      });
    }

    if ($('pullSupabaseProjectBtn')) {
      $('pullSupabaseProjectBtn').addEventListener('click', async () => {
        if (!PC || typeof PC.pullFromSupabaseConnector !== 'function') return;
        const connCfg = PC.saveConfig(readConnectorsFormConfig());
        setConnectorsStatus('⏳ جاري قراءة ملفات وبيانات المشروع من Supabase...');
        const res = await PC.pullFromSupabaseConnector(connCfg);
        if (res.ok) {
          (res.files || []).forEach((f) => addAttachedFile(f.name, f.content));
          const infoText = [
            `✅ تم الاتصال بـ ${res.source} وسحب ${(res.files || []).length} عنصر/ملف.`,
            res.schemaNote ? `\nملخص البنية:\n${res.schemaNote}` : ''
          ].join('');
          setConnectorsStatus(infoText);
          setStatus(`تم سحب بيانات وملفات المشروع من Supabase (${(res.files || []).length} ملف).`);
        } else {
          setConnectorsStatus(`❌ ${res.error || 'تعذر الوصول إلى Supabase.'}`);
        }
      });
    }

    if ($('incompleteMemberButtons')) {
      $('incompleteMemberButtons').addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-cmd-member]');
        if (!btn) return;
        const memberName = btn.getAttribute('data-cmd-member') || '';
        if (memberName) await commandIncompleteMember(memberName);
      });
    }

    if ($('extractConsensusFinalBtn')) {
      $('extractConsensusFinalBtn').addEventListener('click', extractFinalConsensusVersion);
    }

    if ($('fileInput')) {
      $('fileInput').addEventListener('change', async (e) => {
        const filesList = Array.from(e.target.files || []);
        if (!filesList.length) return;
        for (const file of filesList.slice(0, 25)) {
          if (String(file.name || '').toLowerCase().endsWith('.zip') && PC && typeof PC.parseZipArchiveFiles === 'function') {
            try {
              const buf = await file.arrayBuffer();
              const extracted = PC.parseZipArchiveFiles(buf);
              if (extracted.length) {
                extracted.forEach((ef) => addAttachedFile(ef.name, ef.content));
                setConnectorsStatus(`✅ تم فك أرشيف ${file.name} وإضافة ${extracted.length} ملف.`);
                continue;
              }
            } catch (_) {}
          }
          const text = await file.text();
          addAttachedFile(file.name, text);
        }
        setStatus(`تم إرفاق ${Math.min(filesList.length, 25)} ملف.`);
      });
    }

    if ($('imageInput')) {
      $('imageInput').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const dataUrl = await readFileAsDataUrl(file);
          setAttachedImage(file.name, file.type || 'image/jpeg', dataUrl);
          setStatus(`تم إرفاق الصورة (${file.name}).`);
        } catch (err) {
          setStatus(err && err.message ? err.message : 'تعذر تحميل الصورة.');
        }
      });
    }

    if ($('saveGhConfigBtn')) {
      $('saveGhConfigBtn').addEventListener('click', () => {
        if (!GH || typeof GH.saveConfig !== 'function') return;
        const saved = GH.saveConfig(readGhFormConfig());
        refreshGhBadge();
        setGhStatus(`💾 تم حفظ إعدادات GitHub (${saved.owner}/${saved.repo} @ ${saved.branch}) محلياً.`);
      });
    }

    if ($('pullGhFileBtn')) {
      $('pullGhFileBtn').addEventListener('click', async () => {
        if (!GH || typeof GH.pullFile !== 'function') return;
        const cfg = readGhFormConfig();
        const path = (($('ghPathInput') && $('ghPathInput').value) || '').trim();
        if (!path) {
          setGhStatus('أدخل مسار الملف المراد تنزيله من GitHub.');
          return;
        }
        setGhStatus(`⏳ جاري تنزيل ${path}...`);
        const res = await GH.pullFile(path, cfg);
        if (res.ok) {
          setAttachedFile(res.path, res.content);
          state.lastGhAction = {
            type: 'pull',
            repoLabel: `${cfg.owner}/${cfg.repo}@${cfg.branch}`,
            path: res.path
          };
          renderProcessParticipants();
          setGhStatus(`✅ تم تنزيل ${res.path} (${res.content.split(/\r?\n/).length} سطر).`);
          setStatus(`تم تنزيل ${res.path} من GitHub.`);
        } else {
          setGhStatus(`❌ تعذر التنزيل: ${res.error}`);
        }
      });
    }

    if ($('pushCleanCodeGhBtn')) {
      $('pushCleanCodeGhBtn').addEventListener('click', handlePushCleanCode);
    }

    if ($('pushCleanCodeFromCardBtn')) {
      $('pushCleanCodeFromCardBtn').addEventListener('click', async () => {
        if (!state.lastCleanCodeApproved) {
          setStatus('⛔ لا يمكن رفع نسخة لم تنجح في التشغيل الصامت.');
          return;
        }
        if ($('githubDrawer')) $('githubDrawer').classList.remove('hidden');
        await handlePushCleanCode();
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
          if (inp) inp.value = (inp.value ? inp.value + ' ' : '') + spoken;
        };
        rec.start();
      });
    }

    if ($('runChatBtn')) {
      $('runChatBtn').addEventListener('click', handleRunChatQuestion);
    }

    if ($('runJudgeBtn')) {
      $('runJudgeBtn').addEventListener('click', async () => {
        const rawPrompt = ($('promptInput') && $('promptInput').value) || '';
        const combinedPrompt = buildPromptWithMedia(rawPrompt);
        const attachedFiles = state.attachedFiles.length
          ? state.attachedFiles.map((f) => ({ name: f.name, content: f.content }))
          : state.attachedFileName
          ? [{ name: state.attachedFileName, content: state.attachedFileText }]
          : [];

        if (!combinedPrompt.trim() && !attachedFiles.length && !state.attachedImageDataUrl) {
          setStatus('اكتب سؤالاً أو ارفع ملفاً أو صورة أولاً.');
          return;
        }

        hideEmptyHeroIfActive();
        if ($('unifiedResultTitle')) {
          $('unifiedResultTitle').textContent = '✨ التقرير الموحد والأخطاء المرصودة';
        }
        state.autoRepairAttemptedForCurrentRun = false;

        startThinkingTimer();
        setStatus('جاري إرسال الطلب إلى مجلس النماذج ومحكمة التناقضات...');

        const result =
          typeof C.runCouncilQuery === 'function'
            ? await C.runCouncilQuery({
                prompt: combinedPrompt,
                providers: state.selectedProviders,
                fileContext: state.attachedAnalysis,
                files: attachedFiles,
                image: state.attachedImageDataUrl
                  ? {
                      name: state.attachedImageName,
                      mimeType: state.attachedImageMime,
                      dataUrl: state.attachedImageDataUrl
                    }
                  : null
              })
            : { ok: false, error: 'CouncilClient غير متوفر', responses: [], crossExam: null };

        stopThinkingTimer(true);
        state.lastJudgeData = result;
        let cleanCode = result.raw?.verdict?.clean_code || '';
        renderCrossExam(result.crossExam);

        const unifiedText =
          result.unified ||
          (typeof A.synthesizeJudgeResponses === 'function' ? A.synthesizeJudgeResponses(result.responses) : '');

        if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
        if ($('unifiedOutput')) $('unifiedOutput').textContent = unifiedText || result.error || '';
        renderResponses(result.responses);
        renderProcessParticipants();

        const targetFileName = state.attachedFileName || 'fixed-code.js';
        const hasAnyClean =
          Boolean(String(cleanCode || '').trim()) ||
          (result.raw?.verdict?.clean_codes && Object.keys(result.raw.verdict.clean_codes).length > 0);

        if (hasAnyClean) {
          setStatus('جاري توليد النسخ النظيفة وتشغيل الفحص الصامت في الخلفية لجميع الملفات...');
          const batchSummary = await processCleanFilesBatch(
            result.raw?.verdict || {},
            attachedFiles,
            targetFileName
          );
          let proof = batchSummary ? batchSummary.primaryProof : null;

          if (proof && !proof.ok) {
            const repairedCode = await attemptAutoRepairCleanCode(
              cleanCode,
              targetFileName,
              proof.errors || [],
              rawPrompt,
              attachedFiles
            );
            if (repairedCode) {
              cleanCode = repairedCode;
              proof = await renderCleanCode(cleanCode, targetFileName);
            }
          }

          const sec = (state.lastThinkingDurationMs / 1000).toFixed(1);
          if (proof && proof.ok) {
            setStatus(`✅ نجح التشغيل الصامت وتم اعتماد النسخة النهائية في ${sec}ث.`);
          } else {
            setStatus(`⛔ لم تُعتمد نسخة نهائية لأن التشغيل الصامت فشل (${sec}ث).`);
          }
        } else {
          await renderCleanCode('', '');
          const sec = (state.lastThinkingDurationMs / 1000).toFixed(1);
          setStatus(
            result.ok
              ? `اكتمل التحكيم الموحد ومحكمة التناقضات في ${sec}ث.`
              : `تنبيه (${sec}ث): ${result.error}`
          );
        }

        const fallbackTitle = rawPrompt || state.attachedFileName || state.attachedImageName || 'فحص';
        recordArchiveEntry({
          title: fallbackTitle.slice(0, 60),
          summary: unifiedText
        });

        openFloatingResultModal(true);
      });
    }

    if ($('rerunSandboxBtn')) {
      $('rerunSandboxBtn').addEventListener('click', async () => {
        if (!state.lastCleanCode) return;
        const proof = await runSilentSandboxProof(state.lastCleanCode, state.lastCleanFileName);
        setStatus(
          proof && proof.ok
            ? '✅ نجح إعادة الاختبار الصامت وتم اعتماد النسخة.'
            : '⛔ ما زالت النسخة مرفوضة لعدم نجاح التشغيل الصامت.'
        );
        syncFloatingModalContent();
      });
    }

    if ($('copyCleanCodeBtn')) {
      $('copyCleanCodeBtn').addEventListener('click', async () => {
        if (!state.lastCleanCode || !state.lastCleanCodeApproved) {
          setStatus('⛔ النسخ معطّل لأن هذه النسخة لم تنجح في التشغيل الصامت.');
          return;
        }
        try {
          await navigator.clipboard.writeText(state.lastCleanCode);
          setStatus('تم نسخ النسخة المعتمدة بالكامل.');
        } catch (_) {
          setStatus('تعذر النسخ التلقائي.');
        }
      });
    }

    if ($('downloadCleanCodeBtn')) {
      $('downloadCleanCodeBtn').addEventListener('click', () => {
        if (!state.lastCleanCode || !state.lastCleanCodeApproved) {
          setStatus('⛔ التنزيل معطّل لأن هذه النسخة لم تنجح في التشغيل الصامت.');
          return;
        }
        const blob = new Blob([state.lastCleanCode], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = state.lastCleanFileName || 'fixed-code.js';
        a.click();
        URL.revokeObjectURL(url);
      });
    }

    const syncSearchInputs = (val) => {
      state.searchQuery = val || '';
      if ($('archiveSearchInput') && $('archiveSearchInput').value !== state.searchQuery) {
        $('archiveSearchInput').value = state.searchQuery;
      }
      if ($('archivePageSearchInput') && $('archivePageSearchInput').value !== state.searchQuery) {
        $('archivePageSearchInput').value = state.searchQuery;
      }
      renderHistory();
    };

    if ($('archiveSearchInput')) {
      $('archiveSearchInput').addEventListener('input', (e) => syncSearchInputs(e.target.value));
    }
    if ($('archivePageSearchInput')) {
      $('archivePageSearchInput').addEventListener('input', (e) => syncSearchInputs(e.target.value));
    }

    const handleFolderClick = (e) => {
      const btn = e.target.closest('[data-folder]');
      if (!btn) return;
      state.activeFolder = btn.getAttribute('data-folder') || 'الكل';
      renderHistory();
    };

    if ($('archiveFoldersBar')) $('archiveFoldersBar').addEventListener('click', handleFolderClick);
    if ($('sidebarFoldersList')) $('sidebarFoldersList').addEventListener('click', handleFolderClick);

    if ($('sidebarHistoryList')) {
      $('sidebarHistoryList').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-side-restore-idx]');
        if (!btn) return;
        restoreSessionByIndex(Number(btn.getAttribute('data-side-restore-idx')));
      });
    }

    if ($('addArchiveFolderBtn')) {
      $('addArchiveFolderBtn').addEventListener('click', () => {
        const inp = $('newArchiveFolderInput');
        const name = inp ? inp.value.trim() : '';
        if (!name) return;
        if (!state.folders.includes(name)) {
          state.folders.push(name);
          saveState();
        }
        state.activeFolder = name;
        if (inp) inp.value = '';
        if ($('newFolderInlineBox')) $('newFolderInlineBox').classList.add('hidden');
        renderHistory();
        setStatus(`تم إنشاء الدفتر "${name}".`);
      });
    }

    if ($('saveCurrentToArchiveBtn')) {
      $('saveCurrentToArchiveBtn').addEventListener('click', () => {
        const promptTxt = (($('promptInput') && $('promptInput').value) || '').trim();
        const outTxt = (($('unifiedOutput') && $('unifiedOutput').textContent) || '').trim();
        const title = promptTxt || state.attachedFileName || state.attachedImageName || 'حوار محفوظ';
        const approvedCode = state.lastCleanCodeApproved ? state.lastCleanCode : '';
        const summary = outTxt || promptTxt || approvedCode;
        if (!summary) {
          setStatus('لا يوجد محتوى حالي لأرشفته.');
          return;
        }
        const targetFolder =
          state.activeFolder !== 'الكل' && state.activeFolder !== 'مثبّتة'
            ? state.activeFolder
            : inferFolderForEntry(title, summary, title.startsWith('💬'));
        recordArchiveEntry({ title, summary, folder: targetFolder });
        setStatus(`تمت أرشفة الحوار داخل دفتر "${targetFolder}".`);
      });
    }

    if ($('historyList')) {
      $('historyList').addEventListener('click', (e) => {
        const restoreBtn = e.target.closest('[data-restore-idx]');
        const pinBtn = e.target.closest('[data-pin-idx]');
        const exportBtn = e.target.closest('[data-export-idx]');
        const deleteBtn = e.target.closest('[data-delete-idx]');

        if (restoreBtn) {
          restoreSessionByIndex(Number(restoreBtn.getAttribute('data-restore-idx')));
        }

        if (pinBtn) {
          const idx = Number(pinBtn.getAttribute('data-pin-idx'));
          if (!state.history[idx]) return;
          state.history[idx].pinned = !state.history[idx].pinned;
          saveState();
          renderHistory();
        }

        if (exportBtn) {
          const idx = Number(exportBtn.getAttribute('data-export-idx'));
          const item = state.history[idx];
          if (!item) return;
          const md =
            Arch && typeof Arch.exportSessionAsMarkdown === 'function'
              ? Arch.exportSessionAsMarkdown(item)
              : `# ${item.title || 'جلسة'}\n\n**الدفتر:** ${item.folder || 'عام'}\n\n${item.summary || ''}`;
          const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${(item.title || 'session').slice(0, 30)}.md`;
          a.click();
          URL.revokeObjectURL(url);
        }

        if (deleteBtn) {
          const idx = Number(deleteBtn.getAttribute('data-delete-idx'));
          if (idx < 0 || !state.history[idx]) return;
          state.history.splice(idx, 1);
          saveState();
          renderHistory();
          setStatus('تم حذف الحوار من الأرشيف.');
        }
      });

      $('historyList').addEventListener('change', (e) => {
        const sel = e.target.closest('[data-move-folder-idx]');
        if (!sel) return;
        const idx = Number(sel.getAttribute('data-move-folder-idx'));
        if (!state.history[idx]) return;
        state.history[idx].folder = sel.value;
        saveState();
        renderHistory();
        setStatus(`تم نقل الحوار إلى دفتر "${sel.value}".`);
      });
    }

    if ($('copyUnifiedBtn')) {
      $('copyUnifiedBtn').addEventListener('click', async () => {
        const txt = ($('unifiedOutput') && $('unifiedOutput').textContent) || '';
        if (!txt) return;
        try {
          await navigator.clipboard.writeText(txt);
          setStatus('تم نسخ النتيجة.');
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
      $('clearBtn').addEventListener('click', resetCurrentWorkspace);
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
  renderProcessParticipants();
  applyCleanCodeGateButtons(false);
  initGhForm();
  initConnectorsForm();
  bindEvents();
})();