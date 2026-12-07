import React, { useEffect, useRef, useState } from 'react';
import { Check, Mic, MicOff, Sparkles, Square, Volume2, X } from 'lucide-react';
import { calculateRowCommission } from '../lib/commission';
import { formatEntryTimestamp, formatTaka } from '../lib/businessDay';
import { fallbackParseVoiceTranscript } from '../lib/voiceFallbackParser';
import { ExcelDateCell } from './ExcelDateCell';
import type {
  BikashEntry,
  BusOperator,
  CommissionOverride,
  ExpenseEntry,
  ExpenseEntryType,
  ParsedVoiceSale,
  TicketSale,
  VoiceEntryKind,
} from '../types/ledger';

interface VoiceAssistantProps {
  businessDate: string;
  operators: BusOperator[];
  overrides: CommissionOverride[];
  places: string[];
  hintKind?: VoiceEntryKind;
  onConfirmSave: (
    sale: Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onSaveExpense?: (
    expense: Omit<ExpenseEntry, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
  onSaveBikash?: (
    entry: Omit<BikashEntry, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<void>;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export const VoiceAssistant: React.FC<VoiceAssistantProps> = ({
  businessDate,
  operators,
  overrides,
  places,
  hintKind = 'sale',
  onConfirmSave,
  onSaveExpense,
  onSaveBikash,
}) => {
  // Draggable floating mic position (leaves clearance above bottom nav on mobile)
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 500 };
    const isMobile = window.innerWidth < 768;
    return {
      x: Math.max(16, window.innerWidth - 76),
      y: Math.max(80, window.innerHeight - (isMobile ? 142 : 90)),
    };
  });

  const dragState = useRef<{
    dragging: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const makeEmptyDraft = (kind: VoiceEntryKind = hintKind): ParsedVoiceSale => ({
    entryKind: kind,
    transcript: '',
    correctionNote: '',
    operator: operators[0]?.name || 'Ena',
    coachNumber: '',
    travelDate: businessDate,
    fromPlace: '',
    toPlace: '',
    tickets: 1,
    totalTaka: 0,
    cashReceived: 0,
    due: 0,
    expenseType: 'expense',
    personName: '',
    reason: '',
    bikashNote: '',
    amount: 0,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [lang, setLang] = useState<'bn-BD' | 'en-US' | 'hi-IN'>('bn-BD');
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [aiCorrected, setAiCorrected] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [manualPhrase, setManualPhrase] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [draft, setDraft] = useState<ParsedVoiceSale>(() => makeEmptyDraft());
  const [saving, setSaving] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const debounceTimerRef = useRef<number | null>(null);
  const latestTranscriptRef = useRef<string>('');
  const requestSeqRef = useRef(0);
  const userStoppedRef = useRef(false);
  const stopListeningRef = useRef<() => void>(() => {});

  useEffect(() => {
    const onResize = () => {
      const isMobile = window.innerWidth < 768;
      setPos((p) => ({
        x: Math.min(Math.max(12, p.x), Math.max(12, window.innerWidth - 70)),
        y: Math.min(
          Math.max(64, p.y),
          Math.max(64, window.innerHeight - (isMobile ? 142 : 76)),
        ),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const cleanupAudioHardware = () => {
    if (levelRafRef.current !== null) {
      cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setMicLevel(0);
  };

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      cleanupAudioHardware();
    };
  }, []);

  // Auto-stop microphone automatically on mouse scroll / page scroll
  useEffect(() => {
    if (!listening) return;
    const handleMouseScroll = () => {
      stopListeningRef.current();
    };
    window.addEventListener('wheel', handleMouseScroll, { passive: true });
    window.addEventListener('scroll', handleMouseScroll, { passive: true });
    return () => {
      window.removeEventListener('wheel', handleMouseScroll);
      window.removeEventListener('scroll', handleMouseScroll);
    };
  }, [listening]);

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragState.current = {
      dragging: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragState.current.dragging) return;
    const dx = e.clientX - dragState.current.startX;
    const dy = e.clientY - dragState.current.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      dragState.current.moved = true;
    }
    const maxX = Math.max(12, window.innerWidth - 70);
    const maxY = Math.max(64, window.innerHeight - (window.innerWidth < 768 ? 142 : 76));
    setPos({
      x: Math.min(maxX, Math.max(12, dragState.current.origX + dx)),
      y: Math.min(maxY, Math.max(64, dragState.current.origY + dy)),
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.releasePointerCapture(e.pointerId);
    const wasMoved = dragState.current.moved;
    dragState.current.dragging = false;
    if (!wasMoved) {
      setDraft((prev) => (prev.transcript ? prev : makeEmptyDraft(hintKind)));
      setModalOpen(true);
      setErrorMsg('');
    }
  };

  const parseWithServerOrFallback = async (
    payload: {
      transcript?: string;
      audioBase64?: string;
      mimeType?: string;
    },
    silentIfFallback = false,
  ) => {
    const seq = ++requestSeqRef.current;

    // Immediate local live preview if transcript is available
    if (payload.transcript) {
      const localParsed = fallbackParseVoiceTranscript(
        payload.transcript,
        businessDate,
        operators,
        places,
        hintKind,
      );
      setDraft((prev) => ({
        ...localParsed,
        entryKind: prev.transcript && prev.entryKind && !payload.audioBase64 ? localParsed.entryKind : localParsed.entryKind,
      }));
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      payload.audioBase64 ? 20_000 : 12_000,
    );

    setParsing(true);
    if (!silentIfFallback) setErrorMsg('');

    try {
      const resp = await fetch('/api/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...payload,
          hintKind,
          businessDate,
          operators: operators.map((o) => ({ name: o.name, coaches: o.coaches })),
          places,
        }),
      });

      if (seq !== requestSeqRef.current && !payload.audioBase64) {
        return;
      }

      if (resp.ok) {
        const data = (await resp.json()) as { parsed?: ParsedVoiceSale };
        if (data.parsed) {
          setDraft({
            ...data.parsed,
            entryKind: data.parsed.entryKind || 'sale',
          });
          if (data.parsed.transcript) {
            setManualPhrase(data.parsed.transcript);
          }
          setAiCorrected(true);
          return;
        }
      }

      if (!payload.transcript && payload.audioBase64) {
        const errData = await resp.json().catch(() => ({}));
        setErrorMsg(
          (errData as { error?: string }).error ||
            'Could not parse audio. Please try speaking again or type the phrase below.',
        );
      }
    } catch {
      if (!payload.transcript && !silentIfFallback) {
        setErrorMsg('Network lag interrupted audio upload. Local values kept—try again or edit below.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (seq === requestSeqRef.current || payload.audioBase64) {
        setParsing(false);
      }
    }
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const dataUrl = String(reader.result || '');
        resolve(dataUrl.split(',')[1] || '');
      };
      reader.readAsDataURL(blob);
    });

  const startLiveAudioCapture = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      // Live audio level meter
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!audioCtxRef.current) return;
            analyser.getByteFrequencyData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i += 1) sum += buf[i];
            const avg = Math.min(100, Math.round((sum / buf.length / 128) * 100));
            setMicLevel(avg);
            levelRafRef.current = requestAnimationFrame(tick);
          };
          tick();
        }
      } catch {
        // level meter is optional
      }

      if (typeof MediaRecorder !== 'undefined') {
        const recorder = new MediaRecorder(stream);
        mediaRecorderRef.current = recorder;
        audioChunksRef.current = [];

        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunksRef.current.push(e.data);
        };

        recorder.onstop = async () => {
          const chunks = [...audioChunksRef.current];
          const mime = recorder.mimeType || 'audio/webm';
          cleanupAudioHardware();
          if (chunks.length === 0) return;
          const blob = new Blob(chunks, { type: mime });
          if (blob.size < 600) return;

          const base64 = await blobToBase64(blob);
          if (base64) {
            // Send real recorded audio + live ASR text to Gemini so background noise & ASR errors are fixed
            await parseWithServerOrFallback(
              {
                audioBase64: base64,
                mimeType: blob.type || 'audio/webm',
                transcript: latestTranscriptRef.current.trim() || undefined,
              },
              Boolean(latestTranscriptRef.current.trim()),
            );
          }
        };

        recorder.start(1000);
        return true;
      }
      return true;
    } catch {
      return false;
    }
  };

  const stopListening = () => {
    userStoppedRef.current = true;
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      cleanupAudioHardware();
    }
    setListening(false);
  };

  stopListeningRef.current = stopListening;

  const startListening = async () => {
    setErrorMsg('');
    setAiCorrected(false);
    userStoppedRef.current = false;
    latestTranscriptRef.current = '';

    // Always capture noise-suppressed audio in parallel so Gemini can hear raw voice if ASR lags or fails
    const micOk = await startLiveAudioCapture();

    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition;

    if (SpeechRecCtor) {
      try {
        const rec = new SpeechRecCtor();
        rec.lang = lang;
        rec.interimResults = true;
        rec.continuous = true;
        rec.maxAlternatives = 1;
        recognitionRef.current = rec;
        setListening(true);

        rec.onresult = (ev) => {
          let combined = '';
          let hasFinal = false;
          for (let i = 0; i < ev.results.length; i += 1) {
            const res = ev.results[i];
            const piece = res?.[0]?.transcript || '';
            if (piece) combined += (combined ? ' ' : '') + piece;
            if (res?.isFinal) hasFinal = true;
          }

          const clean = combined.trim();
          if (!clean) return;

          latestTranscriptRef.current = clean;
          setManualPhrase(clean);
          setAiCorrected(false);

          // Real-time zero-latency form field filling while speaking
          const liveParsed = fallbackParseVoiceTranscript(
            clean,
            businessDate,
            operators,
            places,
            hintKind,
          );
          setDraft(liveParsed);

          // Queued debounced AI refinement while still talking
          if (debounceTimerRef.current) {
            window.clearTimeout(debounceTimerRef.current);
          }
          debounceTimerRef.current = window.setTimeout(
            () => {
              if (latestTranscriptRef.current.trim()) {
                void parseWithServerOrFallback(
                  { transcript: latestTranscriptRef.current.trim() },
                  true,
                );
              }
            },
            hasFinal ? 550 : 1200,
          );
        };

        rec.onerror = (ev) => {
          if (ev.error === 'aborted') return;
          // If Web Speech API hits network lag, MediaRecorder continues silently capturing clean audio!
          if (ev.error === 'network' || ev.error === 'service-not-allowed') {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              setErrorMsg('Live speech lagged — recording direct audio for AI...');
              return;
            }
          }
          if (ev.error === 'not-allowed') {
            setListening(false);
            cleanupAudioHardware();
            setErrorMsg('Microphone permission denied. You can type your entry below.');
          }
        };

        rec.onend = () => {
          // If browser ASR ends early on silence/lag while user hasn't pressed Stop, keep audio recording running
          // unless user stopped or no MediaRecorder is active
          if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== 'recording') {
            setListening(false);
          }
        };

        rec.start();
        return;
      } catch {
        // fall through to audio-only mode
      }
    }

    if (micOk) {
      setListening(true);
    } else {
      setListening(false);
      setErrorMsg('Microphone permission denied or unavailable. Type your entry below to parse.');
    }
  };

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const kind: VoiceEntryKind = draft.entryKind || 'sale';

      if (kind === 'expense' && onSaveExpense) {
        const amt = Math.max(0, Number(draft.amount ?? draft.totalTaka) || 0);
        await onSaveExpense({
          businessDate,
          entryType: (draft.expenseType || 'expense') as ExpenseEntryType,
          personName: (draft.personName || '').trim(),
          reason: (draft.reason || draft.transcript || '').trim(),
          amount: amt,
        });
      } else if (kind === 'bikash' && onSaveBikash) {
        const amt = Math.max(0, Number(draft.amount ?? draft.totalTaka) || 0);
        await onSaveBikash({
          businessDate,
          entryTime: formatEntryTimestamp(new Date()),
          note: (draft.bikashNote || draft.transcript || '').trim(),
          amount: amt,
        });
      } else {
        const tickets = Math.max(0, Number(draft.tickets) || 0);
        const totalTaka = Math.max(0, Number(draft.totalTaka) || 0);
        const cashReceived = Math.max(0, Number(draft.cashReceived) || 0);
        const due = Number(draft.due) || 0;
        const commission = calculateRowCommission(
          tickets,
          draft.operator,
          draft.coachNumber,
          operators,
          overrides,
        );

        await onConfirmSave({
          businessDate,
          entryDate: formatEntryTimestamp(new Date()),
          operator: draft.operator.trim() || operators[0]?.name || 'Ena',
          coachNumber: draft.coachNumber.trim(),
          travelDate: draft.travelDate || businessDate,
          fromPlace: draft.fromPlace.trim(),
          toPlace: draft.toPlace.trim(),
          tickets,
          totalTaka,
          cashReceived,
          due,
          commission,
        });
      }

      setDraft(makeEmptyDraft(hintKind));
      setManualPhrase('');
      setAiCorrected(false);
      latestTranscriptRef.current = '';
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const draftComm = calculateRowCommission(
    Number(draft.tickets) || 0,
    draft.operator,
    draft.coachNumber,
    operators,
    overrides,
  );

  const activeKind: VoiceEntryKind = draft.entryKind || 'sale';

  return (
    <>
      {/* Draggable Floating Mic Button */}
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ left: pos.x, top: pos.y, touchAction: 'none' }}
        title="Voice Entry Assistant (Drag to move)"
        aria-label="Open Voice Entry Assistant"
        className="fixed z-40 w-14 h-14 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white shadow-xl border-2 border-amber-300 flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
      >
        <Mic className="w-6 h-6" />
      </button>

      {/* Voice Entry Modal (Bottom Sheet on Mobile, Centered Dialog on Desktop) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end md:items-center justify-center md:p-4">
          <div className="bg-white border-t md:border border-slate-300 rounded-t-3xl md:rounded-sm shadow-2xl w-full max-w-2xl overflow-hidden max-h-[92vh] flex flex-col">
            {/* Mobile Sheet Drag Handle */}
            <div className="md:hidden pt-2.5 pb-1 flex justify-center bg-gradient-to-r from-[#043927] via-[#065f46] to-[#92630a]">
              <div className="w-12 h-1.5 rounded-full bg-amber-200/70" />
            </div>

            <div className="px-4 py-3 bg-gradient-to-r from-[#043927] via-[#065f46] to-[#92630a] text-white border-b-2 border-amber-400 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-5 h-5 text-amber-300 shrink-0" />
                <h2 className="text-base font-bold text-amber-100 truncate">
                  Smart Bengali Voice AI
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (listening) stopListening();
                  setModalOpen(false);
                }}
                aria-label="Close voice assistant"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-white/90 hover:text-white rounded-full cursor-pointer shrink-0"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="p-4 md:p-5 space-y-4 overflow-y-auto flex-1">
              {/* Language + Big Tap Start/Stop Microphone Control */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label htmlFor="voice-lang" className="text-sm font-semibold text-slate-800 shrink-0">
                    Speech:
                  </label>
                  <select
                    id="voice-lang"
                    value={lang}
                    onChange={(e) => setLang(e.target.value as 'bn-BD' | 'en-US' | 'hi-IN')}
                    className="flex-1 sm:flex-initial min-h-[44px] px-3 py-2 text-sm font-medium border border-slate-300 rounded-xl md:rounded-sm bg-white text-slate-900"
                  >
                    <option value="bn-BD">বাংলা (Bengali)</option>
                    <option value="en-US">English</option>
                    <option value="hi-IN">हिन्दी (Hindi)</option>
                  </select>
                </div>

                {!listening ? (
                  <button
                    type="button"
                    onClick={() => void startListening()}
                    className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-base md:text-sm font-bold rounded-xl md:rounded-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <Mic className="w-5 h-5" />
                    Start Speaking
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopListening}
                    className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white text-base md:text-sm font-bold rounded-xl md:rounded-sm flex items-center justify-center gap-2 cursor-pointer animate-pulse shadow-sm"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    Stop &amp; Apply AI
                  </button>
                )}
              </div>

              {/* Real-time Mic Audio Level & Status */}
              {listening && (
                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl md:rounded-sm space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-emerald-950">
                    <span className="inline-flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4 text-emerald-700" />
                      Listening in {lang === 'bn-BD' ? 'বাংলা' : lang === 'hi-IN' ? 'हिन्दी' : 'English'} (noise-filtered audio + live AI)...
                    </span>
                    <span className="font-mono-num">{micLevel}%</span>
                  </div>
                  <div className="h-2 bg-emerald-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-100"
                      style={{ width: `${Math.max(8, micLevel)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Live Transcript / Manual Fallback Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="voice-phrase-input" className="text-xs font-bold text-slate-700">
                    Spoken text (editable anytime):
                  </label>
                  <div className="flex items-center gap-2">
                    {parsing && (
                      <span className="text-xs font-semibold text-emerald-700">
                        AI correcting...
                      </span>
                    )}
                    {!parsing && aiCorrected && (
                      <span className="text-xs font-semibold text-emerald-800">
                        AI auto-corrected
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="voice-phrase-input"
                    type="text"
                    value={manualPhrase}
                    onChange={(e) => {
                      const val = e.target.value;
                      setManualPhrase(val);
                      setAiCorrected(false);
                      latestTranscriptRef.current = val;
                      if (val.trim()) {
                        setDraft(
                          fallbackParseVoiceTranscript(
                            val,
                            businessDate,
                            operators,
                            places,
                            hintKind,
                          ),
                        );
                      }
                    }}
                    placeholder="e.g. এনা ৭৯২ ঢাকা থেকে ফেনী ২টা টিকিট ১২০০ টাকা, অথবা চা নাস্তা খরচ ১০০"
                    className="flex-1 min-h-[48px] md:min-h-[40px] px-3 py-2 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm outline-none focus:border-emerald-600"
                  />
                  <button
                    type="button"
                    disabled={parsing || !manualPhrase.trim()}
                    onClick={() => void parseWithServerOrFallback({ transcript: manualPhrase })}
                    className="min-h-[48px] md:min-h-[40px] px-4 py-2 text-sm font-bold bg-slate-900 text-white hover:bg-slate-800 rounded-xl md:rounded-sm cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    {parsing ? 'Fixing...' : 'AI Parse'}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl md:rounded-sm text-xs font-medium text-amber-950 flex items-center gap-2">
                  <MicOff className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Intent Switcher + Live Auto-Filled Fields */}
              <div className="border border-slate-300 rounded-2xl md:rounded-sm overflow-hidden">
                <div className="px-3 py-2.5 bg-slate-100 border-b border-slate-300 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      {draft.transcript
                        ? `Understood: “${draft.transcript}”`
                        : 'Live Entry Fields (auto-fills as you speak)'}
                    </span>
                  </div>
                  {draft.correctionNote && (
                    <div className="text-xs text-emerald-800 font-medium">
                      {draft.correctionNote}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-1.5 bg-slate-200/80 p-1 rounded-xl md:rounded-sm">
                    <button
                      type="button"
                      onClick={() => setDraft((d) => ({ ...d, entryKind: 'sale' }))}
                      className={`min-h-[40px] px-2 py-1.5 text-xs font-bold rounded-lg md:rounded-sm cursor-pointer transition-colors ${
                        activeKind === 'sale'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-700 hover:bg-white/70'
                      }`}
                    >
                      Ticket Sale
                    </button>
                    <button
                      type="button"
                      disabled={!onSaveExpense}
                      onClick={() => setDraft((d) => ({ ...d, entryKind: 'expense' }))}
                      className={`min-h-[40px] px-2 py-1.5 text-xs font-bold rounded-lg md:rounded-sm cursor-pointer transition-colors disabled:opacity-40 ${
                        activeKind === 'expense'
                          ? 'bg-purple-600 text-white shadow-sm'
                          : 'text-slate-700 hover:bg-white/70'
                      }`}
                    >
                      Expense
                    </button>
                    <button
                      type="button"
                      disabled={!onSaveBikash}
                      onClick={() => setDraft((d) => ({ ...d, entryKind: 'bikash' }))}
                      className={`min-h-[40px] px-2 py-1.5 text-xs font-bold rounded-lg md:rounded-sm cursor-pointer transition-colors disabled:opacity-40 ${
                        activeKind === 'bikash'
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'text-slate-700 hover:bg-white/70'
                      }`}
                    >
                      Bikash
                    </button>
                  </div>
                </div>

                {activeKind === 'sale' && (
                  <div className="p-3.5 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-white">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Operator</label>
                      <input
                        type="text"
                        value={draft.operator}
                        onChange={(e) => setDraft({ ...draft, operator: e.target.value })}
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Coach Number</label>
                      <input
                        type="text"
                        value={draft.coachNumber}
                        onChange={(e) => setDraft({ ...draft, coachNumber: e.target.value })}
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <label className="block font-bold text-slate-700 mb-1">Travel Date</label>
                      <div className="h-[46px] md:h-9 border border-slate-300 rounded-xl md:rounded-sm bg-white overflow-hidden">
                        <ExcelDateCell
                          value={draft.travelDate}
                          ariaLabel="Voice travel date"
                          onChange={(val) => setDraft({ ...draft, travelDate: val })}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">From</label>
                      <input
                        type="text"
                        value={draft.fromPlace}
                        onChange={(e) => setDraft({ ...draft, fromPlace: e.target.value })}
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">To</label>
                      <input
                        type="text"
                        value={draft.toPlace}
                        onChange={(e) => setDraft({ ...draft, toPlace: e.target.value })}
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Tickets</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draft.tickets}
                        onChange={(e) => setDraft({ ...draft, tickets: Number(e.target.value) || 0 })}
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm font-mono-num text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Total Taka (৳)</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draft.totalTaka}
                        onChange={(e) => setDraft({ ...draft, totalTaka: Number(e.target.value) || 0 })}
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm font-mono-num text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Cash Received (৳)</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draft.cashReceived}
                        onChange={(e) =>
                          setDraft({ ...draft, cashReceived: Number(e.target.value) || 0 })
                        }
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm font-mono-num text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Due (Manual)</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        value={draft.due ?? 0}
                        onChange={(e) =>
                          setDraft({ ...draft, due: Number(e.target.value) || 0 })
                        }
                        className="w-full min-h-[46px] md:min-h-[36px] px-2.5 py-1.5 text-base md:text-sm font-mono-num text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div className="flex flex-col justify-end pb-1 font-mono-num text-slate-900 col-span-2 sm:col-span-3">
                      <div className="text-sm">
                        Commission: <strong className="text-emerald-800">৳{formatTaka(draftComm)}</strong>
                      </div>
                    </div>
                  </div>
                )}

                {activeKind === 'expense' && (
                  <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-white">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Type</label>
                      <select
                        value={draft.expenseType || 'expense'}
                        onChange={(e) =>
                          setDraft({ ...draft, expenseType: e.target.value as ExpenseEntryType })
                        }
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm bg-white"
                      >
                        <option value="expense">Expense (Cash Out)</option>
                        <option value="given">Given to Person (Out)</option>
                        <option value="taken">Taken from Person (In)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Amount (৳)</label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draft.amount ?? draft.totalTaka ?? 0}
                        onChange={(e) =>
                          setDraft({ ...draft, amount: Number(e.target.value) || 0 })
                        }
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base md:text-sm font-mono-num text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Person Name</label>
                      <input
                        type="text"
                        value={draft.personName || ''}
                        onChange={(e) => setDraft({ ...draft, personName: e.target.value })}
                        placeholder="Optional"
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Reason / Note</label>
                      <input
                        type="text"
                        value={draft.reason || ''}
                        onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                        placeholder="e.g. Tea, Advance"
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                  </div>
                )}

                {activeKind === 'bikash' && (
                  <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-white">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Note (Optional)</label>
                      <input
                        type="text"
                        value={draft.bikashNote || ''}
                        onChange={(e) => setDraft({ ...draft, bikashNote: e.target.value })}
                        placeholder="e.g. Ticket due / Cash out"
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Amount Owed to Bikash (৳)
                      </label>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={draft.amount ?? draft.totalTaka ?? 0}
                        onChange={(e) =>
                          setDraft({ ...draft, amount: Number(e.target.value) || 0 })
                        }
                        className="w-full min-h-[46px] px-2.5 py-1.5 text-base md:text-sm font-mono-num text-slate-950 border border-slate-300 rounded-xl md:rounded-sm"
                      />
                    </div>
                  </div>
                )}

                <div className="px-3.5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(makeEmptyDraft(hintKind));
                      setManualPhrase('');
                      setAiCorrected(false);
                      latestTranscriptRef.current = '';
                    }}
                    className="min-h-[46px] md:min-h-[36px] px-4 py-2 text-sm md:text-xs font-semibold text-slate-700 border border-slate-300 bg-white rounded-xl md:rounded-sm hover:bg-slate-100 cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleConfirm()}
                    className="flex-1 sm:flex-initial min-h-[48px] md:min-h-[36px] px-5 py-2 text-base md:text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl md:rounded-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" />
                    {saving
                      ? 'Saving...'
                      : activeKind === 'expense'
                        ? 'Save Expense'
                        : activeKind === 'bikash'
                          ? 'Save Bikash'
                          : 'Save Row'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
