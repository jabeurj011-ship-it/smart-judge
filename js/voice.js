export class VoiceController {
  constructor({ voiceInputBtn, voiceStatusBar, voiceStatusText, stopVoiceBtn, speakVerdictBtn, onTranscript, onStartSpeech, onError }) {
    this.voiceInputBtn = voiceInputBtn;
    this.voiceStatusBar = voiceStatusBar;
    this.voiceStatusText = voiceStatusText;
    this.stopVoiceBtn = stopVoiceBtn;
    this.speakVerdictBtn = speakVerdictBtn;
    this.onTranscript = onTranscript;
    this.onStartSpeech = onStartSpeech;
    this.onError = onError;

    this.recognition = null;
    this.isRecording = false;
    this.isSpeaking = false;

    this.initRecognition();
    this.bindEvents();
  }

  initRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    this.recognition = new SpeechRecognition();
    this.recognition.lang = 'ar-SA';
    this.recognition.continuous = true;
    this.recognition.interimResults = true;

    this.recognition.onstart = () => {
      this.isRecording = true;
      this.voiceInputBtn.classList.add('btn-recording');
      this.voiceInputBtn.textContent = '⏹️ إيقاف الصوت';
      this.voiceStatusBar.classList.remove('hidden');
      this.voiceStatusText.textContent = '🎙️ جاري الاستماع... تحدث الآن';
      this.onStartSpeech();
    };

    this.recognition.onresult = (event) => {
      let transcript = '';
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      this.onTranscript(transcript);
    };

    this.recognition.onerror = (event) => {
      this.stopRecording();
      if (event.error === 'not-allowed') {
        this.onError('تم رفض إذن الميكروفون. يرجى السماح للمتصفح باستخدامه.');
      } else {
        this.onError('تعذر التعرف على الصوت، حاول التحدث بوضوح.');
      }
    };

    this.recognition.onend = () => this.stopRecording();
  }

  bindEvents() {
    this.voiceInputBtn.addEventListener('click', () => {
      if (!this.recognition) {
        this.onError('متصفحك الحالي لا يدعم الإملاء الصوتي. استخدم Chrome على الهاتف.');
        return;
      }
      if (this.isRecording) {
        this.stopRecording();
      } else {
        this.recognition.start();
      }
    });

    this.stopVoiceBtn.addEventListener('click', () => this.stopRecording());
  }

  stopRecording() {
    if (this.recognition && this.isRecording) {
      try {
        this.recognition.stop();
      } catch {}
    }
    this.isRecording = false;
    this.voiceInputBtn.classList.remove('btn-recording');
    this.voiceInputBtn.textContent = '🎤 تحدث';
    this.voiceStatusBar.classList.add('hidden');
  }

  toggleSpeak(textToSpeak) {
    if (!('speechSynthesis' in window)) {
      this.onError('متصفحك لا يدعم القراءة الصوتية للنصوص.');
      return;
    }

    if (this.isSpeaking) {
      this.stopSpeaking();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = 'ar-SA';
    utterance.rate = 1.0;

    utterance.onstart = () => {
      this.isSpeaking = true;
      this.speakVerdictBtn.textContent = '⏹️ إيقاف القراءة';
    };
    utterance.onend = () => this.stopSpeaking();
    utterance.onerror = () => this.stopSpeaking();

    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  stopSpeaking() {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
    this.speakVerdictBtn.textContent = '🔊 استماع';
  }
}
