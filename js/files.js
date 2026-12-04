import { APP_CONFIG } from './config.js';

export class FileManager {
  constructor({ fileInput, filesPanel, filesSummaryText, filesChipsList, clearAllBtn, onChange, onError }) {
    this.files = [];
    this.fileInput = fileInput;
    this.filesPanel = filesPanel;
    this.filesSummaryText = filesSummaryText;
    this.filesChipsList = filesChipsList;
    this.clearAllBtn = clearAllBtn;
    this.onChange = onChange;
    this.onError = onError;

    this.bindEvents();
  }

  bindEvents() {
    this.fileInput.addEventListener('change', async (e) => {
      const selected = Array.from(e.target.files || []);
      if (selected.length === 0) return;

      for (const file of selected) {
        if (file.size > APP_CONFIG.MAX_SINGLE_FILE_BYTES) {
          this.onError(`تم تجاوز الحد الأقصى لحجم الملف الواحد (800 KB) في: ${file.name}`);
          continue;
        }
        try {
          const text = await this.readFileAsText(file);
          const idx = this.files.findIndex((f) => f.name === file.name);
          const entry = { name: file.name, content: text, size: file.size };
          if (idx >= 0) {
            this.files[idx] = entry;
          } else {
            this.files.push(entry);
          }
        } catch (err) {
          this.onError(err.message);
        }
      }

      this.fileInput.value = '';
      this.render();
      this.onChange(this.files);
    });

    this.clearAllBtn.addEventListener('click', () => this.clear());
  }

  readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => resolve(String(ev.target?.result || ''));
      reader.onerror = () => reject(new Error(`تعذر قراءة الملف: ${file.name}`));
      reader.readAsText(file);
    });
  }

  clear() {
    this.files = [];
    this.fileInput.value = '';
    this.render();
    this.onChange(this.files);
  }

  render() {
    if (this.files.length === 0) {
      this.filesPanel.classList.add('hidden');
      this.filesChipsList.innerHTML = '';
      return;
    }

    this.filesPanel.classList.remove('hidden');
    const totalKb = (this.files.reduce((s, f) => s + f.size, 0) / 1024).toFixed(1);
    this.filesSummaryText.textContent = `📁 الملفات الجاهزة للإرسال إلى DeepSeek (${this.files.length} ملف • ${totalKb} KB):`;

    this.filesChipsList.innerHTML = '';
    this.files.forEach((f, idx) => {
      const chip = document.createElement('span');
      chip.className = 'file-chip';

      const label = document.createElement('span');
      label.textContent = f.name;

      const sizeTag = document.createElement('small');
      sizeTag.textContent = `(${(f.size / 1024).toFixed(1)}K)`;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'file-chip-remove';
      removeBtn.title = 'إزالة';
      removeBtn.textContent = '✕';
      removeBtn.addEventListener('click', () => {
        this.files.splice(idx, 1);
        this.render();
        this.onChange(this.files);
      });

      chip.appendChild(label);
      chip.appendChild(sizeTag);
      chip.appendChild(removeBtn);
      this.filesChipsList.appendChild(chip);
    });
  }

  getFilesPayload() {
    return this.files.map((f) => ({ name: f.name, content: f.content }));
  }

  getTotalChars() {
    return this.files.reduce((sum, f) => sum + f.content.length, 0);
  }
}
