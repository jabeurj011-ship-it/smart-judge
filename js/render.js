export function renderResultsView(data, elements) {
  const {
    orchestratorCard,
    orchestratorBadge,
    orchestratorSummary,
    modelsStatusGrid,
    judgeBadge,
    auditorBox,
    auditorTitle,
    auditorStatusTag,
    auditorSummaryText,
    confirmedErrorsList,
    additionalNotesList,
    cleanCodeContainer,
    finalCleanCode,
    individualReportsList,
    resultsSection
  } = elements;

  // 0. بطاقة الموزّع الذكي (DeepSeek / الاحتياطي)
  if (data.orchestrator && data.orchestrator.name) {
    orchestratorCard.classList.remove('hidden');
    orchestratorBadge.textContent = `الموزّع: ${data.orchestrator.name}`;
    orchestratorSummary.textContent = data.orchestrator.summary || 'تم تحليل بنية الملفات وتوزيع حزم العمل على الأعضاء.';
  } else {
    orchestratorCard.classList.add('hidden');
  }

  // 1. شارات حالة الأعضاء
  modelsStatusGrid.innerHTML = '';
  (data.members || []).forEach((m) => {
    const pill = document.createElement('div');
    pill.className = `status-pill ${m.participated ? 'ok' : 'off'}`;

    const headerRow = document.createElement('div');
    headerRow.className = 'status-header-row';

    const title = document.createElement('span');
    title.className = 'status-name';
    title.textContent = `${m.participated ? '✅' : '⏸️'} ${m.name}`;

    const totalKeys = Number(m.totalKeys || 0);
    const keysBadge = document.createElement('span');
    keysBadge.className = `keys-badge ${totalKeys === 0 ? 'zero' : ''}`;
    keysBadge.textContent = totalKeys > 1 ? `🔑 ${totalKeys} مفاتيح` : totalKeys === 1 ? '🔑 مفتاح 1' : '0 مفاتيح';

    headerRow.appendChild(title);
    headerRow.appendChild(keysBadge);

    const desc = document.createElement('span');
    if (m.participated) {
      const keyTag = m.keyUsedIndex && m.keyUsedIndex > 1 ? ` • حساب #${m.keyUsedIndex}` : '';
      desc.textContent = `شارك (${m.durationMs}ms${keyTag})`;
    } else {
      desc.textContent = m.reason || 'غير مفعّل / نفد الرصيد';
    }

    pill.appendChild(headerRow);
    pill.appendChild(desc);
    modelsStatusGrid.appendChild(pill);
  });

  // 2. حكم القاضي والمدقق النهائي
  const verdict = data.verdict || {};
  judgeBadge.textContent = `القاضي: ${data.judgeName || 'غير محدد'}`;

  if (data.finalAudit && data.finalAudit.auditorName) {
    auditorBox.classList.remove('hidden');
    auditorTitle.textContent = `🛡️ جولة التدقيق النهائية (${data.finalAudit.auditorName}):`;
    auditorStatusTag.textContent = data.finalAudit.adjusted ? 'تم تنقيح وتحسين الكود' : 'معتمد بدون ملاحظات';
    auditorSummaryText.textContent = data.finalAudit.note || 'تمت مراجعة النسخة النهائية واعتمادها.';
  } else {
    auditorBox.classList.add('hidden');
  }

  renderBulletList(confirmedErrorsList, verdict.confirmed_errors, 'لم يثبت وجود أخطاء حرجة بإجماع المجلس.');
  renderBulletList(additionalNotesList, verdict.additional_notes, 'لا توجد ملاحظات إضافية.');

  if (verdict.clean_code && verdict.clean_code.trim()) {
    cleanCodeContainer.classList.remove('hidden');
    finalCleanCode.textContent = verdict.clean_code.trim();
  } else {
    cleanCodeContainer.classList.add('hidden');
  }

  // 3. التقارير الفردية
  individualReportsList.innerHTML = '';
  const activeMembers = (data.members || []).filter((m) => m.participated && m.report);
  if (activeMembers.length === 0) {
    individualReportsList.textContent = 'لا توجد تقارير فردية متاحة.';
  } else {
    activeMembers.forEach((m) => {
      const details = document.createElement('details');
      details.className = 'member-item';

      const summary = document.createElement('summary');
      const keyInfo = m.keyUsedIndex && m.keyUsedIndex > 1 ? ` (حساب #${m.keyUsedIndex})` : '';
      summary.textContent = `🤖 تقرير ${m.name}${keyInfo}`;

      const body = document.createElement('div');
      body.className = 'member-body';
      body.textContent = m.report;

      details.appendChild(summary);
      details.appendChild(body);
      individualReportsList.appendChild(details);
    });
  }

  resultsSection.classList.remove('hidden');
  resultsSection.scrollIntoView({ behavior: 'smooth' });
}

function renderBulletList(container, items, emptyFallback) {
  container.innerHTML = '';
  if (!Array.isArray(items) || items.length === 0) {
    const p = document.createElement('p');
    p.textContent = emptyFallback;
    container.appendChild(p);
    return;
  }

  const ul = document.createElement('ul');
  items.forEach((item) => {
    const li = document.createElement('li');
    li.textContent = typeof item === 'string' ? item : JSON.stringify(item);
    ul.appendChild(li);
  });
  container.appendChild(ul);
}
