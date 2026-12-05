import { APP_CONFIG } from './config.js';
import { FileManager } from './files.js';
import { VoiceController } from './voice.js';
import { renderResultsView } from './render.js';
import './smart-analyzer.js';

document.addEventListener('DOMContentLoaded', () => {
  let currentMode = 'code';
  let baseTextBeforeSpeech = '';

  const settingsPanel = document.getElementById('settingsPanel');
  const toggleSettingsBtn = document.getElementById('toggleSettingsBtn');
  const endpointInput = document.getElementById('endpointInput');
  const saveEndpointBtn = document.getElementById('saveEndpointBtn');
  const modeChips = document.querySelectorAll('.chip[data-mode]');
  const codeInput = document.getElementById('codeInput');
  const charCounter = document.getElementById('charCounter');
  const analyzeBtn = document.getElementById('analyzeBtn');
  const loadingSection = document.getElementById('loadingSection');
  const errorBanner = document.getElementById('errorBanner');
  const copyCodeBtn = document.getElementById('copyCodeBtn');
  const downloadCodeBtn = document.getElementById('downloadCodeBtn');
  const finalCleanCode = document.getElementById('finalCleanCode');

  const viewElements = {
    orchestratorCard: document.getElementById('orchestratorCard'),
    orchestratorBadge: document.getElementById('orchestratorBadge'),
    orchestratorSummary: document.getElementById('orchestratorSummary'),
    modelsStatusGrid: document.getElementById('modelsStatusGrid'),
    judgeBadge: document.getElementById('judgeBadge'),
    auditorBox: document.getElementById('auditorBox'),
    auditorTitle: document.getElementById('auditorTitle'),
    auditorStatusTag: document.getElementById('auditorStatusTag'),
    auditorSummaryText: document.getElementById('auditorSummaryText'),
    confirmedErrorsList: document.getElementById('confirmedErrorsList'),
    additionalNotesList: document.getElementById('additionalNotesList'),
    cleanCodeContainer: document.getElementById('cleanCodeContainer'),
    finalCleanCode,
    individualReportsList: document.getElementById('individualReportsList'),
    resultsSection: document.getElementById('resultsSection')
  };

  function showError(msg) {
    errorBanner.textContent = `⚠️ ${msg}`;
    errorBanner.classList.remove('hidden');
  }

  function hideError() {
    errorBanner.classList.add('hidden');
  }

  function setMode(mode) {
    currentMode = mode;
    modeChips.forEach((c) => c.classList.toggle('active', c.dataset.mode === mode));
    codeInput.placeholder =
      currentMode === 'code'
        ? 'ارفع أي عدد تشاء من ملفات مشروعك من الأعلى (يتم فرزها محلياً في 0.05ث ثم توزيعها على المجلس)، أو الصق الكود/السؤال هنا...'
        : 'اكتب سؤالك الهندسي أو المعماري المعقد بالتفصيل ليتم تحليله عبر المجلس...';
  }

  function updateCounter() {
    const filesCount = fileManager.files.length;
    const totalChars = fileManager.getTotalChars() + codeInput.value.length;
    charCounter.textContent =
      filesCount > 0
        ? `${filesCount} ملف + نص (${totalChars.toLocaleString('ar-EG')} حرف إجمالي)`
        : `${totalChars.toLocaleString('ar-EG')} حرف`;
  }

  // تهيئة مدير الملفات المفتوح
  const fileManager = new FileManager({
    fileInput: document.getElementById('fileInput'),
    filesPanel: document.getElementById('filesPanel'),
    filesSummaryText: document.getElementById('filesSummaryText'),
    filesChipsList: document.getElementById('filesChipsList'),
    clearAllBtn: document.getElementById('clearAllFilesBtn'),
    onChange: (files) => {
      if (files.length > 0) setMode('code');
      updateCounter();
    },
    onError: showError
  });

  // تهيئة وحدة الصوت
  const voiceCtrl = new VoiceController({
    voiceInputBtn: document.getElementById('voiceInputBtn'),
    voiceStatusBar: document.getElementById('voiceStatusBar'),
    voiceStatusText: document.getElementById('voiceStatusText'),
    stopVoiceBtn: document.getElementById('stopVoiceBtn'),
    speakVerdictBtn: document.getElementById('speakVerdictBtn'),
    onStartSpeech: () => {
      hideError();
      baseTextBeforeSpeech = codeInput.value ? codeInput.value + '\n' : '';
      if (!codeInput.value.trim() && fileManager.files.length === 0) {
        setMode('question');
      }
    },
    onTranscript: (transcript) => {
      codeInput.value = baseTextBeforeSpeech + transcript;
      updateCounter();
    },
    onError: showError
  });

  document.getElementById('speakVerdictBtn').addEventListener('click', () => {
    const errorsText = viewElements.confirmedErrorsList.innerText.trim();
    const notesText = viewElements.additionalNotesList.innerText.trim();
    voiceCtrl.toggleSpeak(`قرار قاضي المجلس. أولاً، الأخطاء المؤكدة: ${errorsText}. ثانياً، ملاحظات إضافية: ${notesText}.`);
  });

  // إعدادات الرابط
  const savedEndpoint = localStorage.getItem(APP_CONFIG.STORAGE_KEY) || APP_CONFIG.DEFAULT_ENDPOINT;
  endpointInput.value = savedEndpoint;
  if (!savedEndpoint) settingsPanel.classList.remove('hidden');

  toggleSettingsBtn.addEventListener('click', () => settingsPanel.classList.toggle('hidden'));
  saveEndpointBtn.addEventListener('click', () => {
    const val = endpointInput.value.trim();
    if (!val) return showError('يرجى إدخال رابط دالة Supabase الصحيح.');
    localStorage.setItem(APP_CONFIG.STORAGE_KEY, val);
    hideError();
    settingsPanel.classList.add('hidden');
  });

  modeChips.forEach((chip) => chip.addEventListener('click', () => setMode(chip.dataset.mode)));
  codeInput.addEventListener('input', updateCounter);

  // نسخ وتنزيل الكود النهائي
  copyCodeBtn.addEventListener('click', async () => {
    const codeText = finalCleanCode.textContent || '';
    if (!codeText) return;
    try {
      await navigator.clipboard.writeText(codeText);
      const orig = copyCodeBtn.textContent;
      copyCodeBtn.textContent = '✔️ تم النسخ';
      setTimeout(() => (copyCodeBtn.textContent = orig), 2000);
    } catch {
      showError('تعذر النسخ التلقائي.');
    }
  });

  downloadCodeBtn.addEventListener('click', () => {
    const codeText = finalCleanCode.textContent || '';
    if (!codeText) return;
    const fileName = fileManager.files.length === 1 ? `fixed_${fileManager.files[0].name}` : 'council_fixed_files.txt';
    const blob = new Blob([codeText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  });

  // إرسال الطلب للمجلس بنظام البرق الفوري (Local Pre-Scan + Dual Wave Streaming)
  analyzeBtn.addEventListener('click', async () => {
    voiceCtrl.stopRecording();
    voiceCtrl.stopSpeaking();

    const endpoint = (localStorage.getItem(APP_CONFIG.STORAGE_KEY) || endpointInput.value).trim();
    const content = codeInput.value.trim();
    const files = fileManager.getFilesPayload();

    if (!endpoint) {
      settingsPanel.classList.remove('hidden');
      return showError('يرجى إدخال رابط Supabase Edge Function أولاً من إعدادات الخادم.');
    }
    if (files.length === 0 && !content) {
      return showError('يرجى رفع ملف واحد على الأقل أو كتابة الكود/السؤال.');
    }

    hideError();
    viewElements.resultsSection.classList.add('hidden');
    loadingSection.classList.remove('hidden');
    analyzeBtn.disabled = true;

    try {
      if (typeof window.runLightningCouncil === 'function') {
        const finalData = await window.runLightningCouncil({
          endpoint,
          headers: { 'Content-Type': 'application/json' },
          mode: currentMode,
          content,
          files,
          onPartial: (fastData) => {
            loadingSection.classList.add('hidden');
            renderResultsView(fastData, viewElements);
          },
          onFinal: (mergedData) => {
            if (mergedData && !mergedData.error) {
              renderResultsView(mergedData, viewElements);
            }
          }
        });

        if (!finalData || finalData.error) {
          throw new Error(finalData?.error || 'لم يرد أي عضو ضمن المهلة السريعة.');
        }
      } else {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: currentMode, files, content })
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `خطأ من الخادم (${response.status})`);
        renderResultsView(data, viewElements);
      }
    } catch (err) {
      showError(err.message || 'حدث خطأ أثناء الاتصال بخادم المجلس.');
    } finally {
      loadingSection.classList.add('hidden');
      analyzeBtn.disabled = false;
    }
  });
});