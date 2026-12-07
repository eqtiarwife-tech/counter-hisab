import React, { useEffect, useRef, useState } from 'react';
import { Check, Mic, MicOff, Sparkles, Square, X } from 'lucide-react';
import { calculateRowCommission } from '../lib/commission';
import { formatEntryTimestamp, formatTaka } from '../lib/businessDay';
import { fallbackParseVoiceTranscript } from '../lib/voiceFallbackParser';
import { ExcelDateCell } from './ExcelDateCell';
import type {
  BusOperator,
  CommissionOverride,
  ParsedVoiceSale,
  TicketSale,
} from '../types/ledger';

interface VoiceAssistantProps {
  businessDate: string;
  operators: BusOperator[];
  overrides: CommissionOverride[];
  places: string[];
  onConfirmSave: (
    sale: Omit<TicketSale, 'id' | 'workspaceId' | 'updatedBy' | 'createdAt' | 'updatedAt'>,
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
  onConfirmSave,
}) => {
  // Draggable floating mic position
  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(16, window.innerWidth - 76) : 24,
    y: typeof window !== 'undefined' ? Math.max(80, window.innerHeight - 90) : 500,
  }));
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

  const makeEmptyDraft = (): ParsedVoiceSale => ({
    transcript: '',
    operator: operators[0]?.name || 'Ena',
    coachNumber: '',
    travelDate: businessDate,
    fromPlace: '',
    toPlace: '',
    tickets: 1,
    totalTaka: 0,
    cashReceived: 0,
    due: 0,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [lang, setLang] = useState<'bn-BD' | 'en-US' | 'hi-IN'>('bn-BD');
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [aiCorrected, setAiCorrected] = useState(false);
  const [manualPhrase, setManualPhrase] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [draft, setDraft] = useState<ParsedVoiceSale>(makeEmptyDraft);
  const [saving, setSaving] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const debounceTimerRef = useRef<number | null>(null);
  const latestTranscriptRef = useRef<string>('');
  const abortControllerRef = useRef<AbortController | null>(null);
  const userStoppedRef = useRef(false);

  useEffect(() => {
    const onResize = () => {
      setPos((p) => ({
        x: Math.min(Math.max(12, p.x), Math.max(12, window.innerWidth - 68)),
        y: Math.min(Math.max(12, p.y), Math.max(12, window.innerHeight - 68)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const stopListeningRef = useRef<() => void>(() => {});

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) window.clearTimeout(debounceTimerRef.current);
      abortControllerRef.current?.abort();
    };
  }, []);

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
    const maxX = Math.max(12, window.innerWidth - 68);
    const maxY = Math.max(12, window.innerHeight - 68);
    setPos({
      x: Math.min(maxX, Math.max(12, dragState.current.origX + dx)),
      y: Math.min(maxY, Math.max(12, dragState.current.origY + dy)),
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.releasePointerCapture(e.pointerId);
    const wasMoved = dragState.current.moved;
    dragState.current.dragging = false;
    if (!wasMoved) {
      setDraft((prev) => (prev.transcript ? prev : makeEmptyDraft()));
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
    // Immediate local live preview if transcript is available
    if (payload.transcript) {
      const localParsed = fallbackParseVoiceTranscript(
        payload.transcript,
        businessDate,
        operators,
        places,
      );
      setDraft(localParsed);
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 12_000);

    setParsing(true);
    if (!silentIfFallback) setErrorMsg('');

    try {
      const resp = await fetch('/api/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...payload,
          businessDate,
          operators: operators.map((o) => ({ name: o.name, coaches: o.coaches })),
          places,
        }),
      });

      if (resp.ok) {
        const data = (await resp.json()) as { parsed?: ParsedVoiceSale };
        if (data.parsed) {
          setDraft(data.parsed);
          if (data.parsed.transcript) {
            setManualPhrase(data.parsed.transcript);
          }
          setAiCorrected(true);
          return;
        }
      }

      if (!payload.transcript) {
        const errData = await resp.json().catch(() => ({}));
        setErrorMsg(
          (errData as { error?: string }).error ||
            'Could not parse audio. Please try speaking again or type the phrase below.',
        );
      }
    } catch {
      // Keep local fallback values if offline or lagged; show error only for raw audio-only failures
      if (!payload.transcript && !silentIfFallback) {
        setErrorMsg('Network lag interrupted audio upload. Please speak again or type below.');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setParsing(false);
    }
  };

  const startMediaRecorderFallback = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      setListening(true);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          const base64 = dataUrl.split(',')[1] || '';
          if (base64) {
            void parseWithServerOrFallback({
              audioBase64: base64,
              mimeType: blob.type || 'audio/webm',
            });
          }
        };
        reader.readAsDataURL(blob);
      };

      recorder.start();
    } catch {
      setListening(false);
      setErrorMsg('Microphone permission denied or unavailable. Type your entry below to parse.');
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
    }
    setListening(false);

    if (latestTranscriptRef.current.trim()) {
      void parseWithServerOrFallback({ transcript: latestTranscriptRef.current.trim() });
    }
  };

  stopListeningRef.current = stopListening;

  const startListening = async () => {
    setErrorMsg('');
    setAiCorrected(false);
    userStoppedRef.current = false;
    latestTranscriptRef.current = '';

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

          // Real-time live form field filling while user speaks
          const liveParsed = fallbackParseVoiceTranscript(
            clean,
            businessDate,
            operators,
            places,
          );
          setDraft(liveParsed);

          // Debounced smart AI correction so transcription mistakes & lag get fixed automatically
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
            hasFinal ? 450 : 1100,
          );
        };

        rec.onerror = (ev) => {
          if (ev.error === 'aborted') return;
          setListening(false);
          recognitionRef.current = null;

          // If network lag blocks browser Web Speech API, automatically switch to audio recording + Gemini AI
          if (ev.error === 'network' || ev.error === 'service-not-allowed') {
            setErrorMsg('Browser speech lagged — switched to direct audio recording for AI...');
            void startMediaRecorderFallback();
            return;
          }
          if (ev.error !== 'no-speech') {
            setErrorMsg(`Microphone notice: ${ev.error}. You can speak again or type below.`);
          }
        };

        rec.onend = () => {
          setListening(false);
          if (!userStoppedRef.current && latestTranscriptRef.current.trim()) {
            void parseWithServerOrFallback(
              { transcript: latestTranscriptRef.current.trim() },
              true,
            );
          }
        };

        rec.start();
        return;
      } catch {
        setListening(false);
      }
    }

    await startMediaRecorderFallback();
  };

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    try {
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

      setDraft(makeEmptyDraft());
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

  return (
    <>
      {/* Draggable Floating Microphone Button */}
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{
          position: 'fixed',
          left: pos.x,
          top: pos.y,
          zIndex: 45,
          touchAction: 'none',
        }}
        title="Smart Bengali Voice Entry (Drag to move, tap to speak)"
        aria-label="Open voice entry assistant"
        className="w-14 h-14 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white shadow-lg border-2 border-white flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
      >
        <Mic className="w-6 h-6" />
      </button>

      {/* Voice Entry & Real-Time Form Fill Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-emerald-600 rounded-sm shadow-xl w-full max-w-xl overflow-hidden">
            <div className="px-4 py-3 bg-emerald-700 text-white border-b border-emerald-600 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-white">Smart Voice Ticket Entry</h2>
                <p className="text-xs text-emerald-100">
                  Speak in বাংলা (Bengali) or English · Auto-corrects &amp; fills fields in real time
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopListening();
                  setModalOpen(false);
                }}
                aria-label="Close voice assistant"
                className="p-1.5 text-white hover:bg-emerald-800 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {/* Language & Mic Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value as 'bn-BD' | 'en-US' | 'hi-IN')}
                  aria-label="Speech language"
                  className="px-2.5 py-2 text-sm border border-slate-300 rounded-sm bg-white text-slate-900"
                >
                  <option value="bn-BD">বাংলা (Bengali)</option>
                  <option value="en-US">English</option>
                  <option value="hi-IN">हिन्दी (Hindi)</option>
                </select>

                {!listening ? (
                  <button
                    type="button"
                    onClick={() => void startListening()}
                    className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-sm flex items-center gap-2 cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                    Speak Now
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopListening}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-sm flex items-center gap-2 cursor-pointer"
                  >
                    <Square className="w-4 h-4" />
                    Stop &amp; Refine
                  </button>
                )}

                {listening && (
                  <span className="text-xs font-semibold text-red-700">
                    Listening live...
                  </span>
                )}
                {parsing && (
                  <span className="text-xs font-semibold text-emerald-700 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    AI correcting...
                  </span>
                )}
                {!listening && !parsing && aiCorrected && (
                  <span className="text-xs font-semibold text-emerald-800 flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    AI corrected
                  </span>
                )}
              </div>

              {/* Live / Editable Transcript Input */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualPhrase}
                  onChange={(e) => {
                    const text = e.target.value;
                    setManualPhrase(text);
                    setAiCorrected(false);
                    if (text.trim()) {
                      setDraft(
                        fallbackParseVoiceTranscript(text, businessDate, operators, places),
                      );
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && manualPhrase.trim()) {
                      void parseWithServerOrFallback({ transcript: manualPhrase });
                    }
                  }}
                  placeholder='Example: "লাল সবুজ ২০৫ সিটিজি, দুইটা টিকেট, ঢাকা থেকে চট্টগ্রাম, বারোশো টাকা"'
                  className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-300 rounded-sm text-slate-900 outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={!manualPhrase.trim() || parsing}
                  onClick={() => void parseWithServerOrFallback({ transcript: manualPhrase })}
                  className="px-3 py-2 bg-slate-800 text-white text-xs font-semibold rounded-sm hover:bg-slate-900 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  AI Fix
                </button>
              </div>

              {errorMsg && (
                <div className="p-2.5 bg-amber-50 border border-amber-300 text-xs text-amber-950 rounded-sm flex items-center gap-2">
                  <MicOff className="w-4 h-4 shrink-0 text-amber-700" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Live Form Fields (always visible & updating in real time as user speaks) */}
              <div className="border border-slate-300 rounded-sm overflow-hidden">
                <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 text-xs font-semibold text-slate-900">
                  {draft.transcript
                    ? `Understood: “${draft.transcript}”`
                    : 'Live Form Fields (auto-fills as you speak)'}
                </div>
                <div className="p-3 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-white">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Operator</label>
                    <input
                      type="text"
                      value={draft.operator}
                      onChange={(e) => setDraft({ ...draft, operator: e.target.value })}
                      className="w-full px-2 py-1.5 text-sm text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Coach Number</label>
                    <input
                      type="text"
                      value={draft.coachNumber}
                      onChange={(e) => setDraft({ ...draft, coachNumber: e.target.value })}
                      className="w-full px-2 py-1.5 text-sm text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Travel Date</label>
                    <div className="h-9 border border-slate-300 rounded-sm bg-white">
                      <ExcelDateCell
                        value={draft.travelDate}
                        ariaLabel="Voice travel date"
                        onChange={(val) => setDraft({ ...draft, travelDate: val })}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">From</label>
                    <input
                      type="text"
                      value={draft.fromPlace}
                      onChange={(e) => setDraft({ ...draft, fromPlace: e.target.value })}
                      className="w-full px-2 py-1.5 text-sm text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">To</label>
                    <input
                      type="text"
                      value={draft.toPlace}
                      onChange={(e) => setDraft({ ...draft, toPlace: e.target.value })}
                      className="w-full px-2 py-1.5 text-sm text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Tickets</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.tickets}
                      onChange={(e) => setDraft({ ...draft, tickets: Number(e.target.value) || 0 })}
                      className="w-full px-2 py-1.5 text-sm font-mono-num text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Total Taka</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.totalTaka}
                      onChange={(e) => setDraft({ ...draft, totalTaka: Number(e.target.value) || 0 })}
                      className="w-full px-2 py-1.5 text-sm font-mono-num text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Cash Received</label>
                    <input
                      type="number"
                      min={0}
                      value={draft.cashReceived}
                      onChange={(e) =>
                        setDraft({ ...draft, cashReceived: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2 py-1.5 text-sm font-mono-num text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Due (Manual)</label>
                    <input
                      type="number"
                      value={draft.due ?? 0}
                      onChange={(e) =>
                        setDraft({ ...draft, due: Number(e.target.value) || 0 })
                      }
                      className="w-full px-2 py-1.5 text-sm font-mono-num text-slate-950 border border-slate-300 rounded-sm"
                    />
                  </div>
                  <div className="flex flex-col justify-end pb-1 font-mono-num text-slate-900 col-span-2 sm:col-span-3">
                    <div>
                      Commission: <strong className="text-emerald-800">৳{formatTaka(draftComm)}</strong>
                    </div>
                  </div>
                </div>
                <div className="px-3 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDraft(makeEmptyDraft());
                      setManualPhrase('');
                      setAiCorrected(false);
                      latestTranscriptRef.current = '';
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded-sm hover:bg-slate-100 cursor-pointer"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleConfirm()}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" />
                    {saving ? 'Saving...' : 'Save Row'}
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
