import React, { useEffect, useRef, useState } from 'react';
import { Check, Mic, MicOff, Square, X } from 'lucide-react';
import { calculateRowCommission } from '../lib/commission';
import { formatEntryTimestamp, formatTaka } from '../lib/businessDay';
import { fallbackParseVoiceTranscript } from '../lib/voiceFallbackParser';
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

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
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

  const [modalOpen, setModalOpen] = useState(false);
  const [lang, setLang] = useState<'en-US' | 'bn-BD' | 'hi-IN'>('en-US');
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [manualPhrase, setManualPhrase] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [draft, setDraft] = useState<ParsedVoiceSale | null>(null);
  const [saving, setSaving] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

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
      setModalOpen(true);
      setErrorMsg('');
    }
  };

  const parseWithServerOrFallback = async (payload: {
    transcript?: string;
    audioBase64?: string;
    mimeType?: string;
  }) => {
    setParsing(true);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
          return;
        }
      }

      // Fallback for static GitHub Pages or if server endpoint is unavailable
      if (payload.transcript) {
        setDraft(
          fallbackParseVoiceTranscript(
            payload.transcript,
            businessDate,
            operators,
            places,
          ),
        );
      } else {
        const errData = await resp.json().catch(() => ({}));
        setErrorMsg(
          (errData as { error?: string }).error ||
            'Could not parse audio. Please try speaking again or type the phrase below.',
        );
      }
    } catch {
      if (payload.transcript) {
        setDraft(
          fallbackParseVoiceTranscript(
            payload.transcript,
            businessDate,
            operators,
            places,
          ),
        );
      } else {
        setErrorMsg('Voice parsing failed. Please try again or type below.');
      }
    } finally {
      setParsing(false);
    }
  };

  const stopListening = () => {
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
  };

  const startListening = async () => {
    setErrorMsg('');
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;

    if (SpeechRecCtor) {
      try {
        const rec = new SpeechRecCtor();
        rec.lang = lang;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        recognitionRef.current = rec;
        setListening(true);

        rec.onresult = (ev) => {
          const text = ev.results?.[0]?.[0]?.transcript || '';
          setListening(false);
          if (text) {
            setManualPhrase(text);
            void parseWithServerOrFallback({ transcript: text });
          } else {
            setErrorMsg('Did not catch any speech. Please try again.');
          }
        };

        rec.onerror = (ev) => {
          setListening(false);
          if (ev.error !== 'aborted') {
            setErrorMsg(`Microphone error: ${ev.error}. You can also type the phrase below.`);
          }
        };

        rec.onend = () => {
          setListening(false);
        };

        rec.start();
        return;
      } catch {
        setListening(false);
      }
    }

    // Fallback: record audio via MediaRecorder and send to Gemini on server
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      audioChunksRef.current = [];
      setListening(true);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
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

  const handleConfirm = async () => {
    if (!draft || saving) return;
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

      setDraft(null);
      setManualPhrase('');
      setModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const draftComm = draft
    ? calculateRowCommission(
        Number(draft.tickets) || 0,
        draft.operator,
        draft.coachNumber,
        operators,
        overrides,
      )
    : 0;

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
        title="Voice Entry (Drag to move anywhere, tap to speak)"
        aria-label="Open voice entry assistant"
        className="w-14 h-14 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white shadow-lg border-2 border-white flex items-center justify-center cursor-grab active:cursor-grabbing select-none"
      >
        <Mic className="w-6 h-6" />
      </button>

      {/* Voice Entry & Confirmation Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-sm shadow-xl w-full max-w-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-100 border-b border-slate-300 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">Voice Ticket Entry</h2>
                <p className="text-xs text-slate-600">
                  Speak in English, বাংলা (Bengali), or हिन्दी (Hindi) · Review before saving
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopListening();
                  setModalOpen(false);
                }}
                aria-label="Close voice assistant"
                className="p-1.5 text-slate-600 hover:text-slate-900 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {/* Language & Mic Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value as 'en-US' | 'bn-BD' | 'hi-IN')}
                  aria-label="Speech language"
                  className="px-2.5 py-2 text-sm border border-slate-300 rounded-sm bg-white"
                >
                  <option value="en-US">English</option>
                  <option value="bn-BD">বাংলা (Bengali)</option>
                  <option value="hi-IN">हिन्दी (Hindi)</option>
                </select>

                {!listening ? (
                  <button
                    type="button"
                    onClick={() => void startListening()}
                    disabled={parsing}
                    className="px-4 py-2 bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold rounded-sm flex items-center gap-2 cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                    Speak Ticket Sale
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopListening}
                    className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-sm flex items-center gap-2 cursor-pointer"
                  >
                    <Square className="w-4 h-4" />
                    Stop Listening
                  </button>
                )}

                {parsing && (
                  <span className="text-xs font-medium text-slate-600">
                    Understanding speech...
                  </span>
                )}
              </div>

              {/* Manual / Editable Phrase Input */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualPhrase}
                  onChange={(e) => setManualPhrase(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && manualPhrase.trim()) {
                      void parseWithServerOrFallback({ transcript: manualPhrase });
                    }
                  }}
                  placeholder='Example: "Lal Sabuj, coach 205 CTG, two tickets, fifteenth, nine hundred taka"'
                  className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-300 rounded-sm outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={!manualPhrase.trim() || parsing}
                  onClick={() => void parseWithServerOrFallback({ transcript: manualPhrase })}
                  className="px-3 py-2 bg-slate-800 text-white text-xs font-semibold rounded-sm hover:bg-slate-900 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  Parse
                </button>
              </div>

              {errorMsg && (
                <div className="p-2.5 bg-red-50 border border-red-200 text-xs text-red-700 rounded-sm flex items-center gap-2">
                  <MicOff className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Preview & Confirmation Step before saving */}
              {draft && (
                <div className="border border-slate-300 rounded-sm overflow-hidden">
                  <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 text-xs font-semibold text-slate-800">
                    Understood: &ldquo;{draft.transcript}&rdquo; — Correct any field before saving
                  </div>
                  <div className="p-3 grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Operator</label>
                      <input
                        type="text"
                        value={draft.operator}
                        onChange={(e) => setDraft({ ...draft, operator: e.target.value })}
                        className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Coach Number</label>
                      <input
                        type="text"
                        value={draft.coachNumber}
                        onChange={(e) => setDraft({ ...draft, coachNumber: e.target.value })}
                        className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Travel Date</label>
                      <input
                        type="date"
                        value={draft.travelDate}
                        onChange={(e) => setDraft({ ...draft, travelDate: e.target.value })}
                        className="w-full px-2 py-1.5 text-sm font-mono-num border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">From</label>
                      <input
                        type="text"
                        value={draft.fromPlace}
                        onChange={(e) => setDraft({ ...draft, fromPlace: e.target.value })}
                        className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">To</label>
                      <input
                        type="text"
                        value={draft.toPlace}
                        onChange={(e) => setDraft({ ...draft, toPlace: e.target.value })}
                        className="w-full px-2 py-1.5 text-sm border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Tickets</label>
                      <input
                        type="number"
                        min={0}
                        value={draft.tickets}
                        onChange={(e) => setDraft({ ...draft, tickets: Number(e.target.value) || 0 })}
                        className="w-full px-2 py-1.5 text-sm font-mono-num border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Total Taka</label>
                      <input
                        type="number"
                        min={0}
                        value={draft.totalTaka}
                        onChange={(e) => setDraft({ ...draft, totalTaka: Number(e.target.value) || 0 })}
                        className="w-full px-2 py-1.5 text-sm font-mono-num border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Cash Received</label>
                      <input
                        type="number"
                        min={0}
                        value={draft.cashReceived}
                        onChange={(e) =>
                          setDraft({ ...draft, cashReceived: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2 py-1.5 text-sm font-mono-num border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Due (Manual)</label>
                      <input
                        type="number"
                        value={draft.due ?? 0}
                        onChange={(e) =>
                          setDraft({ ...draft, due: Number(e.target.value) || 0 })
                        }
                        className="w-full px-2 py-1.5 text-sm font-mono-num border border-slate-300 rounded-sm"
                      />
                    </div>
                    <div className="flex flex-col justify-end pb-1 font-mono-num text-slate-700 col-span-2 sm:col-span-3">
                      <div>
                        Commission: <strong className="text-emerald-800">৳{formatTaka(draftComm)}</strong>
                      </div>
                    </div>
                  </div>
                  <div className="px-3 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setDraft(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded-sm hover:bg-slate-100 cursor-pointer"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleConfirm()}
                      className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-sm flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      {saving ? 'Saving...' : 'Confirm & Save Row'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
