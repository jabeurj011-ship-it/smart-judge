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
        folder: item.folder || inferFolderForEntry(title, summary, false),
        pinned: Boolean(item.pinned)
      };
    });
  }

  const state = {
    selectedProviders: safeReadJson(SELECTED_KEY, ['gemini', 'groq', 'openrouter', 'deepseek', 'cohere']),
    history: normalizeHistoryItems(safeReadJson(STORAGE_KEY, [])),
    folders: loadFolders(),
    activeFolder: 'الكل',
    searchQuery: '',
    chatMessages: [],
    attachedFileName: '',
    attachedFileText: '',
    attachedAnalysis: null,
    attachedImageName: '',
    attachedImageMime: '',
    attachedImageDataUrl: '',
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

  function setStatus(msg) {
    const el = $('statusText');
    if (!el) return;
    const badge = $('thinkingTimerBadge');
    const sec = (state.lastThinkingDurationMs / 1000).toFixed(1);
    const badgeHtml = `<span id="thinkingTimerBadge" class="sj-badge" style="margin-right:6px;">⏱️ مدة التفكير: ${sec}ث</span>`;
    el.innerHTML = `${escapeHtml(msg)} ${badge ? badgeHtml : ''}`;
  }

  function updateThinkingTimerDisplay(ms, running = false) {
    const badge = $('thinkingTimerBadge');
    if (!badge) return;
    const sec = (ms / 1000).toFixed(1);
    badge.textContent = running ? `⏳ جاري التفكير... ${sec}ث` : `⏱️ مدة التفكير: ${sec}ث`;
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

  function saveState() {
    try {
      localStorage.setItem(SELECTED_KEY, JSON.stringify(state.selectedProviders));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.history.slice(0, 60)));
      saveFolders(state.folders);
    } catch (_) {}
  }

  function recordArchiveEntry({ title, summary, folder, pinned = false }) {
    const cleanTitle = String(title || 'حوار جديد').trim().slice(0, 70);
    const cleanSummary = String(summary || '').trim();
    const resolvedFolder =
      folder && folder !== 'الكل' && folder !== 'مثبّتة'
        ? folder
        : inferFolderForEntry(cleanTitle, cleanSummary, cleanTitle.startsWith('💬'));

    if (!state.folders.includes(resolvedFolder)) {
      state.folders.push(resolvedFolder);
    }

    const entry = {
      id: `sj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      time: new Date().toLocaleString('ar-TN'),
      summary: cleanSummary,
      folder: resolvedFolder,
      pinned: Boolean(pinned)
    };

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

  function renderProcessParticipants() {
    const body = $('processParticipantsBody');
    const badge = $('participantsSummaryBadge');
    if (!body) return;

    const judgeRes = state.lastJudgeData;
    const members = Array.isArray(judgeRes?.responses) ? judgeRes.responses : [];
    const activeMembers = members.filter((m) => m.ok).map((m) => m.provider || 'نموذج');
    const failedMembers = members
      .filter((m) => !m.ok)
      .map((m) => `${m.provider || 'نموذج'} (${m.error || 'لم يشارك'})`);

    const crossExam = judgeRes?.crossExam || null;
    const duelNames = Array.isArray(crossExam?.duel)
      ? crossExam.duel.map((d) => `${d.name} [${d.stance || 'محايد'}]`)
      : [];

    const hasCleanCode = Boolean(state.lastCleanCode);
    const proof = state.lastSandboxProof;
    const gh = state.lastGhAction;

    if (badge) {
      badge.textContent = judgeRes
        ? `${activeMembers.length} مشارك نشط`
        : 'بانتظار عملية';
    }

    const judgeBlock = !judgeRes
      ? '<strong>1. التحكيم / المحادثة:</strong> لم يُنفّذ بعد.'
      : [
          `<strong>1. التحكيم / المحادثة:</strong>`,
          `• المشاركون الفعليون (${activeMembers.length}): ${activeMembers.length ? activeMembers.join('، ') : 'لا يوجد'}`,
          failedMembers.length ? `• لم يشاركوا: ${failedMembers.join('، ')}` : '',
          state.lastThinkingDurationMs ? `• مدة التفكير: ${(state.lastThinkingDurationMs / 1000).toFixed(1)}ث` : '',
          judgeRes.raw?.judgeName ? `• القاضي / المنسّق: ${judgeRes.raw.judgeName}` : ''
        ]
          .filter(Boolean)
          .join('\n');

    const crossBlock = !judgeRes
      ? '<strong>2. محكمة التناقضات:</strong> لم تُنفّذ بعد.'
      : !crossExam || !crossExam.enabled
      ? '<strong>2. محكمة التناقضات:</strong> غير مفعّلة في هذا الوضع أو لم تُرجع بيانات.'
      : !crossExam.hasConflict
      ? `<strong>2. محكمة التناقضات:</strong> شارك ${activeMembers.length} أعضاء — إجماع كامل بدون مواجهة.`
      : [
          `<strong>2. محكمة التناقضات:</strong>`,
          `• أطراف المواجهة: ${duelNames.length ? duelNames.join(' × ') : 'عضوان متنازعان'}`,
          `• المحقق / الحكم: ${crossExam.finalRuling || 'اكتمل الاستجواب'}`
        ].join('\n');

    const cleanAndSandboxBlock = !hasCleanCode
      ? '<strong>3. النسخة النظيفة والتشغيل الصامت:</strong> لا توجد نسخة نظيفة معتمدة.'
      : [
          `<strong>3. النسخة النظيفة والتشغيل الصامت:</strong>`,
          `• المُعدّ: مجلس النماذج (${activeMembers.join('، ') || 'العضو الأساسي'})`,
          `• المُختبِر الصامت: SandboxRunner (${proof ? `${proof.type.toUpperCase()} — ${proof.badge}` : 'قيد الفحص'})`,
          `• الاعتماد النهائي: ${state.lastCleanCodeApproved ? '✅ معتمدة بعد نجاح التشغيل الصامت' : '⛔ مرفوضة — لم تجتز التشغيل الصامت'}`
        ].join('\n');

    const ghBlock = !gh
      ? ''
      : [
          `<strong>4. مزامنة GitHub (${gh.type === 'pull' ? 'تنزيل' : 'رفع'}):</strong>`,
          `• المنفّذ: GitHubSync API ← ${gh.repoLabel} (${gh.path})`
        ].join('\n');

    body.innerHTML = [judgeBlock, crossBlock, cleanAndSandboxBlock, ghBlock]
      .filter(Boolean)
      .map((htmlLine) => `<div class="sj-code-box sj-small-box">${htmlLine.replace(/\n/g, '<br>')}</div>`)
      .join('');
  }

  function refreshGhBadge() {
    const badge = $('ghConnectionBadge');
    if (!badge || !GH || typeof GH.loadConfig !== 'function') return;
    const cfg = GH.loadConfig();
    if (cfg.owner && cfg.repo && cfg.token) {
      badge.textContent = `متصل للرفع (${cfg.repo})`;
    } else if (cfg.owner && cfg.repo) {
      badge.textContent = `قراءة فقط (${cfg.repo})`;
    } else {
      badge.textContent = 'غير مضبوط';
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

  function setAttachedFile(fileName, text) {
    state.attachedFileName = fileName;
    state.attachedFileText = text;
    state.attachedAnalysis =
      typeof A.analyzeFileContent === 'function'
        ? A.analyzeFileContent(fileName, text)
        : { fileName, lineCount: text.split(/\r?\n/).length, findings: [] };

    if ($('ghPathInput') && !$('ghPathInput').value.trim()) {
      $('ghPathInput').value = fileName;
    }

    const chip = $('attachedFileBox');
    if (chip) {
      chip.classList.remove('hidden');
      chip.innerHTML = `<span>📄 ${escapeHtml(fileName)} (${state.attachedAnalysis.lineCount} سطر)</span><button id="removeFileBtn" type="button" class="sj-btn sj-btn-ghost">إزالة</button>`;
      const rmBtn = $('removeFileBtn');
      if (rmBtn) {
        rmBtn.addEventListener('click', () => {
          state.attachedFileName = '';
          state.attachedFileText = '';
          state.attachedAnalysis = null;
          if ($('fileInput')) $('fileInput').value = '';
          chip.classList.add('hidden');
        });
      }
    }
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
        <img src="${escapeHtml(dataUrl)}" alt="${escapeHtml(fileName)}" style="width:52px;height:52px;object-fit:cover;border-radius:8px;border:1px solid #cbd5e1;" />
        <span>🖼️ ${escapeHtml(fileName)}</span>
      </div>
      <button id="removeImageBtn" type="button" class="sj-btn sj-btn-ghost">إزالة الصورة</button>
    `;
    const rmBtn = $('removeImageBtn');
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

  function getProvidersList() {
    return Array.isArray(A.FREE_PROVIDERS) && A.FREE_PROVIDERS.length
      ? A.FREE_PROVIDERS
      : FALLBACK_PROVIDERS;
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

  async function renderCleanCode(cleanCode, fileName) {
    const card = $('cleanCodeCard');
    const out = $('cleanCodeOutput');
    const badge = $('cleanCodeFileBadge');
    const details = $('cleanCodeDetails');
    if (!card || !out) return null;

    const trimmed = String(cleanCode || '').trim();
    if (!trimmed) {
      state.lastCleanCode = '';
      state.lastSandboxProof = null;
      applyCleanCodeGateButtons(false);
      card.classList.add('hidden');
      renderProcessParticipants();
      return null;
    }

    state.lastCleanCode = trimmed;
    state.lastCleanFileName = fileName || 'fixed-code.js';
    const lineCount = trimmed.split(/\r?\n/).length;

    out.textContent = trimmed;
    if (badge) badge.textContent = `${state.lastCleanFileName} (${lineCount} سطر) — قيد الفحص`;
    if (details) details.open = true;
    card.classList.remove('hidden');

    return await runSilentSandboxProof(trimmed, state.lastCleanFileName);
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
        folder: item.folder || inferFolderForEntry(title, summary, false),
        pinned: Boolean(item.pinned)
      };
    });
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
      list.innerHTML = '<div class="sj-history-item">لا توجد حوارات مطابقة في هذا الدفتر.</div>';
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
      <div class="sj-history-item">
        <div class="sj-history-meta" style="gap:8px;flex-wrap:wrap;">
          <div>
            <strong>${h.pinned ? '📌 ' : ''}${escapeHtml(h.title)}</strong>
            <div class="sj-sub">${escapeHtml(h.time)} • <span class="sj-badge">${escapeHtml(h.folder || 'عام')}</span></div>
          </div>
          <select data-move-folder-idx="${realIdx}" style="padding:4px 8px;border-radius:8px;border:1px solid #cbd5e1;background:#fff;">
            ${folderOptionsHtml(h.folder)}
          </select>
        </div>
        ${h.summary ? `<div class="sj-code-box sj-small-box">${escapeHtml(String(h.summary).slice(0, 420))}</div>` : ''}
        <div class="sj-actions" style="flex-wrap:wrap;">
          <button type="button" data-restore-idx="${realIdx}" class="sj-btn sj-btn-ghost">استعادة</button>
          <button type="button" data-pin-idx="${realIdx}" class="sj-btn sj-btn-ghost">${h.pinned ? 'إلغاء التثبيت' : 'تثبيت'}</button>
          <button type="button" data-export-idx="${realIdx}" class="sj-btn sj-btn-ghost">تصدير MD</button>
          <button type="button" data-delete-idx="${realIdx}" class="sj-btn sj-btn-ghost">حذف</button>
        </div>
      </div>
    `;
      })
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
      .map((r) => {
        const display = r.ok ? formatModelText(r.text) : r.error || 'لم يشارك';
        const timeTag = r.durationMs ? ` (${(r.durationMs / 1000).toFixed(1)}ث)` : '';
        return `
      <div class="sj-model-item">
        <strong>${escapeHtml(r.provider || r.id || 'نموذج')} ${r.ok ? '✓' : '✗'}${escapeHtml(timeTag)}</strong>
        <div class="sj-code-box sj-small-box">${escapeHtml(display)}</div>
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
    const attachedFiles = state.attachedFileName
      ? [{ name: state.attachedFileName, content: state.attachedFileText }]
      : [];

    if (!combinedPrompt.trim() && !attachedFiles.length && !state.attachedImageDataUrl) {
      setStatus('اكتب سؤالاً أو رسالة للمحادثة أو ارفع صورة أولاً.');
      return;
    }

    if ($('unifiedResultTitle')) {
      $('unifiedResultTitle').textContent = '💬 المحادثة والأسئلة';
    }
    if ($('crossExamCard')) $('crossExamCard').classList.add('hidden');
    await renderCleanCode('', '');

    startThinkingTimer();
    setStatus('جاري إرسال السؤال إلى النماذج وحساب مدة التفكير...');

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
      message: commitMsg || `Smart Judge v3.8: verified update ${rawPath}`,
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
        setAttachedFile(file.name, text);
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
        setGhStatus(`💾 تم حفظ إعدادات GitHub (${saved.owner}/${saved.repo} @ ${saved.branch}) محلياً على جهازك.`);
      });
    }

    if ($('pullGhFileBtn')) {
      $('pullGhFileBtn').addEventListener('click', async () => {
        if (!GH || typeof GH.pullFile !== 'function') return;
        const cfg = readGhFormConfig();
        const path = (($('ghPathInput') && $('ghPathInput').value) || '').trim();
        if (!path) {
          setGhStatus('أدخل مسار الملف المراد تنزيله من GitHub (مثال: index.html أو js/app.js).');
          return;
        }
        setGhStatus(`⏳ جاري تنزيل ${path} من ${cfg.owner}/${cfg.repo} (${cfg.branch})...`);
        const res = await GH.pullFile(path, cfg);
        if (res.ok) {
          setAttachedFile(res.path, res.content);
          state.lastGhAction = {
            type: 'pull',
            repoLabel: `${cfg.owner}/${cfg.repo}@${cfg.branch}`,
            path: res.path
          };
          renderProcessParticipants();
          setGhStatus(`✅ تم تنزيل ${res.path} (${res.content.split(/\r?\n/).length} سطر) وإرفاقه جاهزاً للفحص.`);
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
        if ($('githubSyncDetails')) $('githubSyncDetails').open = true;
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
          if (inp) {
            inp.value = (inp.value ? inp.value + ' ' : '') + spoken;
          }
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
        const attachedFiles = state.attachedFileName
          ? [{ name: state.attachedFileName, content: state.attachedFileText }]
          : [];

        if (!combinedPrompt.trim() && !attachedFiles.length && !state.attachedImageDataUrl) {
          setStatus('اكتب سؤالاً أو ارفع ملفاً أو صورة أولاً.');
          return;
        }

        if ($('unifiedResultTitle')) {
          $('unifiedResultTitle').textContent = 'التقرير الموحد والأخطاء المرصودة';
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
        if (cleanCode) {
          setStatus('جاري اختبار النسخة النظيفة بالتشغيل الصامت...');
          let proof = await renderCleanCode(cleanCode, targetFileName);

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
      });
    }

    if ($('rerunSandboxBtn')) {
      $('rerunSandboxBtn').addEventListener('click', async () => {
        if (!state.lastCleanCode) return;
        const proof = await runSilentSandboxProof(state.lastCleanCode, state.lastCleanFileName);
        if (proof && proof.ok) {
          setStatus('✅ نجح إعادة الاختبار الصامت وتم اعتماد النسخة.');
        } else {
          setStatus('⛔ ما زالت النسخة مرفوضة لعدم نجاح التشغيل الصامت.');
        }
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
          setStatus('تعذر النسخ التلقائي — يمكنك التحديد والنسخ من داخل البطاقة.');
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

    if ($('archiveSearchInput')) {
      $('archiveSearchInput').addEventListener('input', (e) => {
        state.searchQuery = e.target.value || '';
        renderHistory();
      });
    }

    if ($('archiveFoldersBar')) {
      $('archiveFoldersBar').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-folder]');
        if (!btn) return;
        state.activeFolder = btn.getAttribute('data-folder') || 'الكل';
        renderHistory();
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
          const idx = Number(restoreBtn.getAttribute('data-restore-idx'));
          const item = state.history[idx];
          if (!item) return;
          const text = item.summary || item.title || '';
          if ($('unifiedResultCard')) $('unifiedResultCard').classList.remove('hidden');
          if ($('unifiedOutput')) $('unifiedOutput').textContent = text;
          setStatus(`تمت استعادة "${item.title}".`);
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
          setStatus('تم نسخ التقرير الموحد.');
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
        stopThinkingTimer(false);
        if ($('promptInput')) $('promptInput').value = '';
        if ($('unifiedOutput')) $('unifiedOutput').textContent = '';
        if ($('unifiedResultCard')) $('unifiedResultCard').classList.add('hidden');
        if ($('crossExamCard')) $('crossExamCard').classList.add('hidden');
        if ($('cleanCodeCard')) $('cleanCodeCard').classList.add('hidden');
        if ($('modelsOutputList')) $('modelsOutputList').innerHTML = '';
        state.lastCleanCode = '';
        state.lastJudgeData = null;
        state.lastSandboxProof = null;
        state.lastCleanCodeApproved = false;
        state.autoRepairAttemptedForCurrentRun = false;
        state.chatMessages = [];
        applyCleanCodeGateButtons(false);
        renderProcessParticipants();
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
  renderProcessParticipants();
  applyCleanCodeGateButtons(false);
  initGhForm();
  bindEvents();
})();