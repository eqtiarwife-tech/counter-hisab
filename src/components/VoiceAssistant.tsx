import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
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
  onAutoSavedSection?: (kind: VoiceEntryKind) => void;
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

function downsampleTo16k(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / 16000;
  const newLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function int16ToBase64(pcm: Int16Array): string {
  return uint8ToBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
}

function encodeWav16kBase64(chunks: Int16Array[]): string {
  let totalSamples = 0;
  for (const c of chunks) totalSamples += c.length;
  if (totalSamples === 0) return '';

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 16000, true); // sample rate
  view.setUint32(28, 32000, true); // byte rate (16000 * 1 * 2)
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i += 1) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }

  return uint8ToBase64(new Uint8Array(buffer));
}

function mergeLiveSegments(existingFinal: string, incoming: string, isFinal: boolean): {
  nextFinal: string;
  nextInterim: string;
} {
  const clean = incoming.trim();
  if (!clean) {
    return { nextFinal: existingFinal, nextInterim: '' };
  }
  if (!isFinal) {
    if (existingFinal && clean.startsWith(existingFinal)) {
      return { nextFinal: existingFinal, nextInterim: clean.slice(existingFinal.length).trim() };
    }
    return { nextFinal: existingFinal, nextInterim: clean };
  }
  if (!existingFinal) {
    return { nextFinal: clean, nextInterim: '' };
  }
  if (clean.startsWith(existingFinal)) {
    return { nextFinal: clean, nextInterim: '' };
  }
  if (existingFinal.endsWith(clean)) {
    return { nextFinal: existingFinal, nextInterim: '' };
  }
  return { nextFinal: `${existingFinal} ${clean}`.trim(), nextInterim: '' };
}

function hasSaveableContent(entry: ParsedVoiceSale): boolean {
  const kind: VoiceEntryKind = entry.entryKind || 'sale';
  if (kind === 'expense') {
    const amt = Number(entry.amount ?? entry.totalTaka) || 0;
    return amt > 0 || Boolean((entry.reason || '').trim() || (entry.personName || '').trim());
  }
  if (kind === 'bikash') {
    const amt = Number(entry.amount ?? entry.totalTaka) || 0;
    return amt > 0 || Boolean((entry.bikashNote || '').trim());
  }
  return (
    (Number(entry.totalTaka) || 0) > 0 ||
    (Number(entry.cashReceived) || 0) > 0 ||
    (Number(entry.due) || 0) > 0 ||
    Boolean((entry.coachNumber || '').trim() || (entry.fromPlace || '').trim() || (entry.toPlace || '').trim())
  );
}

export const VoiceAssistant: React.FC<VoiceAssistantProps> = ({
  businessDate,
  operators,
  overrides,
  places,
  hintKind = 'sale',
  onAutoSavedSection,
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
  const [silenceProgress, setSilenceProgress] = useState(0);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [manualPhrase, setManualPhrase] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [autoSavedBanner, setAutoSavedBanner] = useState('');
  const [draft, setDraft] = useState<ParsedVoiceSale>(() => makeEmptyDraft());
  const [saving, setSaving] = useState(false);

  // Latest props ref so real-time callbacks never read stale closures
  const configRef = useRef({
    businessDate,
    operators,
    overrides,
    places,
    hintKind,
    lang,
    onAutoSavedSection,
  });
  configRef.current = {
    businessDate,
    operators,
    overrides,
    places,
    hintKind,
    lang,
    onAutoSavedSection,
  };

  // Live capture & VAD refs
  const listeningRef = useRef(false);
  const finalizingRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const liveWsRef = useRef<WebSocket | null>(null);
  const wsReadyRef = useRef(false);
  const pendingWsAudioRef = useRef<string[]>([]);
  const wsFallbackTimerRef = useRef<number | null>(null);
  const vadTimerRef = useRef<number | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);

  const pcmChunksRef = useRef<Int16Array[]>([]);
  const wsFinalTextRef = useRef('');
  const wsInterimTextRef = useRef('');
  const latestTranscriptRef = useRef('');
  const speechDetectedRef = useRef(false);
  const loudFramesRef = useRef(0);
  const ambientRmsRef = useRef(0.008);
  const recordingStartAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const requestSeqRef = useRef(0);

  const stopAndFinalizeRef = useRef<
    (opts?: { autoSave?: boolean; noSpeechTimeout?: boolean }) => Promise<void>
  >(async () => {});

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

  const clearAutoCloseTimer = () => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  };

  const cleanupAudioHardware = () => {
    if (wsFallbackTimerRef.current !== null) {
      window.clearTimeout(wsFallbackTimerRef.current);
      wsFallbackTimerRef.current = null;
    }
    if (vadTimerRef.current !== null) {
      window.clearInterval(vadTimerRef.current);
      vadTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (liveWsRef.current) {
      try {
        liveWsRef.current.onopen = null;
        liveWsRef.current.onmessage = null;
        liveWsRef.current.onerror = null;
        liveWsRef.current.onclose = null;
        liveWsRef.current.close();
      } catch {
        // ignore
      }
      liveWsRef.current = null;
    }
    wsReadyRef.current = false;
    pendingWsAudioRef.current = [];

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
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
    setSilenceProgress(0);
  };

  useEffect(() => {
    return () => {
      clearAutoCloseTimer();
      cleanupAudioHardware();
    };
  }, []);

  // Auto-stop microphone automatically on mouse scroll / page scroll
  useEffect(() => {
    if (!listening) return;
    const handleMouseScroll = () => {
      void stopAndFinalizeRef.current({ autoSave: false });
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

  const persistEntry = async (entry: ParsedVoiceSale): Promise<VoiceEntryKind> => {
    const cfg = configRef.current;
    const kind: VoiceEntryKind = entry.entryKind || 'sale';

    if (kind === 'expense' && onSaveExpense) {
      const amt = Math.max(0, Number(entry.amount ?? entry.totalTaka) || 0);
      await onSaveExpense({
        businessDate: cfg.businessDate,
        entryType: (entry.expenseType || 'expense') as ExpenseEntryType,
        personName: (entry.personName || '').trim(),
        reason: (entry.reason || entry.transcript || '').trim(),
        amount: amt,
      });
    } else if (kind === 'bikash' && onSaveBikash) {
      const amt = Math.max(0, Number(entry.amount ?? entry.totalTaka) || 0);
      await onSaveBikash({
        businessDate: cfg.businessDate,
        entryTime: formatEntryTimestamp(new Date()),
        note: (entry.bikashNote || entry.transcript || '').trim(),
        amount: amt,
      });
    } else {
      const tickets = Math.max(0, Number(entry.tickets) || 0);
      const totalTaka = Math.max(0, Number(entry.totalTaka) || 0);
      const cashReceived = Math.max(0, Number(entry.cashReceived) || 0);
      const due = Number(entry.due) || 0;
      const commission = calculateRowCommission(
        tickets,
        entry.operator,
        entry.coachNumber,
        cfg.operators,
        cfg.overrides,
      );

      await onConfirmSave({
        businessDate: cfg.businessDate,
        entryDate: formatEntryTimestamp(new Date()),
        operator: entry.operator.trim() || cfg.operators[0]?.name || 'Ena',
        coachNumber: entry.coachNumber.trim(),
        travelDate: entry.travelDate || cfg.businessDate,
        fromPlace: entry.fromPlace.trim(),
        toPlace: entry.toPlace.trim(),
        tickets,
        totalTaka,
        cashReceived,
        due,
        commission,
      });
    }

    return kind;
  };

  const applyLiveTranscriptText = (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    latestTranscriptRef.current = clean;
    setManualPhrase(clean);
    setAiCorrected(false);

    const cfg = configRef.current;
    const liveParsed = fallbackParseVoiceTranscript(
      clean,
      cfg.businessDate,
      cfg.operators,
      cfg.places,
      cfg.hintKind,
    );
    setDraft(liveParsed);
  };

  const parseWithServerOrFallback = async (payload: {
    transcript?: string;
    audioBase64?: string;
    mimeType?: string;
  }): Promise<ParsedVoiceSale | null> => {
    const seq = ++requestSeqRef.current;
    const cfg = configRef.current;

    let localFallback: ParsedVoiceSale | null = null;
    if (payload.transcript) {
      localFallback = fallbackParseVoiceTranscript(
        payload.transcript,
        cfg.businessDate,
        cfg.operators,
        cfg.places,
        cfg.hintKind,
      );
      setDraft(localFallback);
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(
      () => controller.abort(),
      payload.audioBase64 ? 22_000 : 12_000,
    );

    setParsing(true);
    setErrorMsg('');

    try {
      const resp = await fetch('/api/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ...payload,
          hintKind: cfg.hintKind,
          businessDate: cfg.businessDate,
          operators: cfg.operators.map((o) => ({ name: o.name, coaches: o.coaches })),
          places: cfg.places,
        }),
      });

      if (resp.ok) {
        const data = (await resp.json()) as { parsed?: ParsedVoiceSale };
        if (data.parsed && (seq === requestSeqRef.current || Boolean(payload.audioBase64))) {
          const finalParsed: ParsedVoiceSale = {
            ...data.parsed,
            entryKind: data.parsed.entryKind || cfg.hintKind || 'sale',
          };
          setDraft(finalParsed);
          if (finalParsed.transcript) {
            latestTranscriptRef.current = finalParsed.transcript;
            setManualPhrase(finalParsed.transcript);
          }
          setAiCorrected(true);
          return finalParsed;
        }
      }

      // If server parse failed/unavailable but we have local transcript, keep local parsed fields cleanly
      if (localFallback) {
        return localFallback;
      }

      if (payload.audioBase64) {
        setErrorMsg("Didn't catch clear words — tap Speak Again or type your entry below.");
      }
      return null;
    } catch {
      if (localFallback) {
        return localFallback;
      }
      if (payload.audioBase64) {
        setErrorMsg("Network slowed down — tap Speak Again or type your entry below.");
      }
      return null;
    } finally {
      window.clearTimeout(timeoutId);
      setParsing(false);
    }
  };

  const stopAndFinalize = async (opts?: { autoSave?: boolean; noSpeechTimeout?: boolean }) => {
    if (finalizingRef.current) return;
    finalizingRef.current = true;
    const autoSave = opts?.autoSave ?? true;
    const noSpeechTimeout = opts?.noSpeechTimeout ?? false;

    try {
      listeningRef.current = false;
      setListening(false);

      const capturedPcm = [...pcmChunksRef.current];
      const capturedTranscript = latestTranscriptRef.current.trim();
      const heardVoice = speechDetectedRef.current || capturedTranscript.length > 0;

      cleanupAudioHardware();

      if (noSpeechTimeout && !heardVoice) {
        setErrorMsg("Didn't hear any speech — tap Speak Again whenever ready.");
        return;
      }

      if (!heardVoice && capturedPcm.length < 6) {
        return;
      }

      const audioBase64 = capturedPcm.length >= 4 ? encodeWav16kBase64(capturedPcm) : '';
      if (!audioBase64 && !capturedTranscript) {
        return;
      }

      const resolved = await parseWithServerOrFallback({
        audioBase64: audioBase64 || undefined,
        mimeType: audioBase64 ? 'audio/wav' : undefined,
        transcript: capturedTranscript || undefined,
      });

      if (!resolved) {
        return;
      }

      if (autoSave) {
        if (!hasSaveableContent(resolved)) {
          setErrorMsg('Captured your words — please add or confirm the amount, then tap Save.');
          return;
        }

        setSaving(true);
        try {
          const savedKind = await persistEntry(resolved);
          configRef.current.onAutoSavedSection?.(savedKind);
          const sectionLabel =
            savedKind === 'expense'
              ? 'Expenses & Person Ledger'
              : savedKind === 'bikash'
                ? 'Bikash'
                : 'Ticket Sales';
          setAutoSavedBanner(`Auto-saved to ${sectionLabel}!`);
          setErrorMsg('');

          clearAutoCloseTimer();
          autoCloseTimerRef.current = window.setTimeout(() => {
            setDraft(makeEmptyDraft(configRef.current.hintKind));
            setManualPhrase('');
            setAiCorrected(false);
            setAutoSavedBanner('');
            latestTranscriptRef.current = '';
            setModalOpen(false);
          }, 1800);
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Failed to save entry automatically.',
          );
        } finally {
          setSaving(false);
        }
      }
    } finally {
      finalizingRef.current = false;
    }
  };

  stopAndFinalizeRef.current = stopAndFinalize;

  const startBrowserSpeechBackup = () => {
    if (!listeningRef.current || recognitionRef.current || wsReadyRef.current) return;
    const SpeechRecCtor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition;

    if (!SpeechRecCtor) return;

    try {
      const rec = new SpeechRecCtor();
      rec.lang = configRef.current.lang;
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      recognitionRef.current = rec;

      rec.onresult = (ev) => {
        let combined = '';
        for (let i = 0; i < ev.results.length; i += 1) {
          const piece = ev.results[i]?.[0]?.transcript || '';
          if (piece) combined += (combined ? ' ' : '') + piece;
        }
        const clean = combined.trim();
        if (!clean) return;
        speechDetectedRef.current = true;
        setSpeechDetected(true);
        lastSpeechAtRef.current = performance.now();
        applyLiveTranscriptText(clean);
      };

      rec.onerror = () => {
        // Direct 16kHz WAV capture continues seamlessly regardless of Web Speech API errors
      };

      rec.onend = () => {
        recognitionRef.current = null;
      };

      rec.start();
    } catch {
      recognitionRef.current = null;
    }
  };

  const startListening = async () => {
    if (listeningRef.current || finalizingRef.current) return;

    clearAutoCloseTimer();
    cleanupAudioHardware();

    setErrorMsg('');
    setAutoSavedBanner('');
    setAiCorrected(false);
    setSpeechDetected(false);
    setSilenceProgress(0);
    setManualPhrase('');
    setDraft(makeEmptyDraft(configRef.current.hintKind));

    pcmChunksRef.current = [];
    wsFinalTextRef.current = '';
    wsInterimTextRef.current = '';
    latestTranscriptRef.current = '';
    speechDetectedRef.current = false;
    loudFramesRef.current = 0;
    ambientRmsRef.current = 0.008;
    recordingStartAtRef.current = performance.now();
    lastSpeechAtRef.current = performance.now();

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('Microphone capture is not supported in this browser. Type your entry below.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      mediaStreamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      listeningRef.current = true;
      setListening(true);

      // Connect live Gemini Bengali transcription WebSocket
      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProtocol}//${window.location.host}/api/live-transcribe`;
      try {
        const ws = new WebSocket(wsUrl);
        liveWsRef.current = ws;

        ws.onmessage = (event) => {
          if (!listeningRef.current) return;
          try {
            const msg = JSON.parse(String(event.data)) as {
              type?: 'ready' | 'interim' | 'final' | 'error';
              text?: string;
            };
            if (msg.type === 'ready') {
              wsReadyRef.current = true;
              if (recognitionRef.current) {
                try {
                  recognitionRef.current.stop();
                } catch {
                  // ignore
                }
                recognitionRef.current = null;
              }
              while (pendingWsAudioRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
                const queued = pendingWsAudioRef.current.shift();
                if (queued) ws.send(JSON.stringify({ audio: queued }));
              }
            } else if ((msg.type === 'interim' || msg.type === 'final') && msg.text) {
              const merged = mergeLiveSegments(
                wsFinalTextRef.current,
                msg.text,
                msg.type === 'final',
              );
              wsFinalTextRef.current = merged.nextFinal;
              wsInterimTextRef.current = merged.nextInterim;
              const display = [merged.nextFinal, merged.nextInterim].filter(Boolean).join(' ').trim();
              if (display) {
                speechDetectedRef.current = true;
                setSpeechDetected(true);
                lastSpeechAtRef.current = performance.now();
                applyLiveTranscriptText(display);
              }
            } else if (msg.type === 'error') {
              startBrowserSpeechBackup();
            }
          } catch {
            // ignore malformed socket frame
          }
        };

        ws.onerror = () => {
          startBrowserSpeechBackup();
        };

        wsFallbackTimerRef.current = window.setTimeout(() => {
          if (!wsReadyRef.current && listeningRef.current) {
            startBrowserSpeechBackup();
          }
        }, 900);
      } catch {
        startBrowserSpeechBackup();
      }

      // Raw PCM 16kHz pipeline (works reliably across Android, iOS, and Desktop)
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        if (!listeningRef.current) return;
        const input = e.inputBuffer.getChannelData(0);

        // Compute RMS energy
        let sumSq = 0;
        for (let i = 0; i < input.length; i += 1) {
          const s = input[i];
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / input.length);
        const levelPct = Math.min(100, Math.round(rms * 550));
        setMicLevel(levelPct);

        // Calibrate room noise floor during initial 380ms
        const elapsed = performance.now() - recordingStartAtRef.current;
        if (elapsed < 380) {
          ambientRmsRef.current = Math.min(
            0.028,
            ambientRmsRef.current * 0.75 + rms * 0.25,
          );
        } else {
          const threshold = Math.max(0.015, ambientRmsRef.current * 2.2);
          if (rms > threshold) {
            loudFramesRef.current += 1;
            if (loudFramesRef.current >= 2) {
              if (!speechDetectedRef.current) {
                speechDetectedRef.current = true;
                setSpeechDetected(true);
              }
              lastSpeechAtRef.current = performance.now();
            }
          } else {
            loudFramesRef.current = 0;
          }
        }

        // Convert to 16kHz PCM for both WAV upload and live WebSocket streaming
        const pcm16 = downsampleTo16k(input, ctx.sampleRate);
        pcmChunksRef.current.push(pcm16);

        const ws = liveWsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          const b64 = int16ToBase64(pcm16);
          if (wsReadyRef.current) {
            ws.send(JSON.stringify({ audio: b64 }));
          } else if (pendingWsAudioRef.current.length < 18) {
            pendingWsAudioRef.current.push(b64);
          }
        }
      };

      // Automatic End-of-Speech Silence Detector (VAD)
      vadTimerRef.current = window.setInterval(() => {
        if (!listeningRef.current || finalizingRef.current) return;
        const now = performance.now();
        const totalElapsed = now - recordingStartAtRef.current;

        if (speechDetectedRef.current) {
          const silenceMs = now - lastSpeechAtRef.current;
          if (silenceMs > 300) {
            setSilenceProgress(Math.min(100, Math.round(((silenceMs - 300) / 1050) * 100)));
          } else {
            setSilenceProgress(0);
          }

          if (silenceMs >= 1350 || totalElapsed >= 20_000) {
            void stopAndFinalizeRef.current({ autoSave: true });
          }
        } else if (totalElapsed >= 8500) {
          void stopAndFinalizeRef.current({ autoSave: false, noSpeechTimeout: true });
        }
      }, 120);
    } catch {
      cleanupAudioHardware();
      listeningRef.current = false;
      setListening(false);
      setErrorMsg('Microphone permission denied or unavailable. Type your entry below.');
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.currentTarget.releasePointerCapture(e.pointerId);
    const wasMoved = dragState.current.moved;
    dragState.current.dragging = false;
    if (!wasMoved) {
      clearAutoCloseTimer();
      setModalOpen(true);
      setErrorMsg('');
      setAutoSavedBanner('');
      void startListening();
    }
  };

  const handleConfirm = async () => {
    if (saving) return;
    clearAutoCloseTimer();
    setSaving(true);
    try {
      const savedKind = await persistEntry(draft);
      configRef.current.onAutoSavedSection?.(savedKind);
      setDraft(makeEmptyDraft(configRef.current.hintKind));
      setManualPhrase('');
      setAiCorrected(false);
      setAutoSavedBanner('');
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
        title="Voice Entry Assistant (Tap to speak, Drag to move)"
        aria-label="Open Voice Entry Assistant"
        className={`fixed z-40 w-14 h-14 rounded-full text-white shadow-xl border-2 border-amber-300 flex items-center justify-center cursor-grab active:cursor-grabbing select-none ${
          listening
            ? 'bg-red-600 animate-pulse'
            : 'bg-emerald-700 hover:bg-emerald-800'
        }`}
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
                  Smart Bengali Voice AI (Hands-Free)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearAutoCloseTimer();
                  cleanupAudioHardware();
                  listeningRef.current = false;
                  setListening(false);
                  setModalOpen(false);
                }}
                aria-label="Close voice assistant"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-white/90 hover:text-white rounded-full cursor-pointer shrink-0"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="p-4 md:p-5 space-y-4 overflow-y-auto flex-1">
              {/* Language + Auto-Listening Control */}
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
                    disabled={parsing || saving}
                    onClick={() => void startListening()}
                    className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white text-base md:text-sm font-bold rounded-xl md:rounded-sm flex items-center justify-center gap-2 cursor-pointer shadow-sm disabled:opacity-60"
                  >
                    <Mic className="w-5 h-5" />
                    Speak Again
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void stopAndFinalize({ autoSave: true })}
                    className="w-full sm:w-auto min-h-[48px] px-5 py-2.5 bg-red-600 hover:bg-red-700 text-white text-base md:text-sm font-bold rounded-xl md:rounded-sm flex items-center justify-center gap-2 cursor-pointer animate-pulse shadow-sm"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    Listening... (Auto-stops when done)
                  </button>
                )}
              </div>

              {/* Real-time Mic Level + Auto-Stop Silence Bar */}
              {listening && (
                <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl md:rounded-sm space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-emerald-950 gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      {silenceProgress > 15
                        ? 'Finished speaking detected — auto-parsing & saving...'
                        : speechDetected
                          ? 'Hearing Bengali voice... pause briefly when done'
                          : 'Mic ready — speak now in Bengali (or English)...'}
                    </span>
                    <span className="font-mono-num shrink-0">{micLevel}%</span>
                  </div>
                  <div className="h-2 bg-emerald-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-600 transition-all duration-100"
                      style={{ width: `${Math.max(8, micLevel)}%` }}
                    />
                  </div>
                  {silenceProgress > 0 && (
                    <div className="h-1.5 bg-amber-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-amber-500 transition-all duration-100"
                        style={{ width: `${silenceProgress}%` }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* AI Parsing / Saving Progress Indicator */}
              {(parsing || saving) && (
                <div className="p-3 bg-blue-50 border border-blue-300 rounded-xl md:rounded-sm text-xs font-bold text-blue-950 flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" />
                  <span>
                    {saving
                      ? 'Saving entry automatically to your ledger...'
                      : 'AI understanding your Bengali speech & filling all fields...'}
                  </span>
                </div>
              )}

              {/* Zero-Tap Auto-Saved Confirmation Banner */}
              {autoSavedBanner && (
                <div className="p-3.5 bg-emerald-100 border-2 border-emerald-500 rounded-xl md:rounded-sm flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-extrabold text-emerald-950">
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                    <span>{autoSavedBanner}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        clearAutoCloseTimer();
                        void startListening();
                      }}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-bold bg-emerald-700 text-white rounded-lg cursor-pointer inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Speak Next
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearAutoCloseTimer();
                        setAutoSavedBanner('');
                      }}
                      className="min-h-[38px] px-3 py-1.5 text-xs font-semibold bg-white border border-emerald-400 text-emerald-900 rounded-lg cursor-pointer"
                    >
                      Keep Open
                    </button>
                  </div>
                </div>
              )}

              {/* Live Recognized Speech Box */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="voice-phrase-input" className="text-xs font-bold text-slate-700">
                    Live recognized speech:
                  </label>
                  <div className="flex items-center gap-2">
                    {parsing && (
                      <span className="text-xs font-semibold text-emerald-700">
                        AI parsing...
                      </span>
                    )}
                    {!parsing && aiCorrected && (
                      <span className="text-xs font-semibold text-emerald-800">
                        AI corrected &amp; filled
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
                        const cfg = configRef.current;
                        setDraft(
                          fallbackParseVoiceTranscript(
                            val,
                            cfg.businessDate,
                            cfg.operators,
                            cfg.places,
                            cfg.hintKind,
                          ),
                        );
                      }
                    }}
                    placeholder="যেমন: এনা ৭৯২ ঢাকা থেকে ফেনী ২টা টিকিট ১২০০ টাকা, অথবা চা নাস্তা ৮০, অথবা বিকাশ ৫০০"
                    className="flex-1 min-h-[48px] md:min-h-[40px] px-3 py-2 text-base md:text-sm text-slate-950 border border-slate-300 rounded-xl md:rounded-sm outline-none focus:border-emerald-600"
                  />
                  {!listening && (
                    <button
                      type="button"
                      disabled={parsing || !manualPhrase.trim()}
                      onClick={() => void parseWithServerOrFallback({ transcript: manualPhrase })}
                      className="min-h-[48px] md:min-h-[40px] px-4 py-2 text-sm font-bold bg-slate-900 text-white hover:bg-slate-800 rounded-xl md:rounded-sm cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      {parsing ? 'Fixing...' : 'Re-Parse Text'}
                    </button>
                  )}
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
                        : 'Live Entry Fields (auto-fills & saves automatically)'}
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
                      clearAutoCloseTimer();
                      setAutoSavedBanner('');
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
