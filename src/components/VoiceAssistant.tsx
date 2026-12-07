import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { calculateRowCommission } from '../lib/commission';
import {
  formatDisplayDate,
  formatEntryTimestamp,
  formatTaka,
} from '../lib/businessDay';
import { fallbackParseVoiceTranscript } from '../lib/voiceFallbackParser';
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
  sales: TicketSale[];
  expenses: ExpenseEntry[];
  bikashEntries: BikashEntry[];
  openingCash: number;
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

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  final: boolean;
}

type AssistantPhase =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'saving'
  | 'confirmed'
  | 'error';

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

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function decodePcm24kBase64(base64: string): { floats: Float32Array; rms: number } {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(len / 2);
  const floats = new Float32Array(sampleCount);
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const val = view.getInt16(i * 2, true) / 32768;
    floats[i] = val;
    sumSq += val * val;
  }
  const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
  return { floats, rms };
}

export const VoiceAssistant: React.FC<VoiceAssistantProps> = ({
  businessDate,
  operators,
  overrides,
  places,
  sales,
  expenses,
  bikashEntries,
  openingCash,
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

  const [modalOpen, setModalOpen] = useState(false);
  const [phase, setPhase] = useState<AssistantPhase>('idle');
  const [voiceName, setVoiceName] = useState<'bn-in-assistant-1' | 'bn-in-podcaster-1'>(
    'bn-in-assistant-1',
  );
  const [micLevel, setMicLevel] = useState(0);
  const [outputLevel, setOutputLevel] = useState(0);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftPreview, setDraftPreview] = useState<ParsedVoiceSale | null>(null);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [typedText, setTypedText] = useState('');

  const configRef = useRef({
    businessDate,
    operators,
    overrides,
    places,
    sales,
    expenses,
    bikashEntries,
    openingCash,
    hintKind,
    voiceName,
    onAutoSavedSection,
  });
  configRef.current = {
    businessDate,
    operators,
    overrides,
    places,
    sales,
    expenses,
    bikashEntries,
    openingCash,
    hintKind,
    voiceName,
    onAutoSavedSection,
  };

  // WebSocket & Audio refs
  const activeSessionRef = useRef(false);
  const liveReadyRef = useRef(false);
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const pendingAutoCloseRef = useRef(false);
  const autoCloseTimerRef = useRef<number | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<AssistantPhase>('idle');

  const setPhaseSync = (next: AssistantPhase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages]);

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

  const buildLedgerSnapshot = () => {
    const c = configRef.current;
    const totalTickets = c.sales.reduce((sum, s) => sum + (Number(s.tickets) || 0), 0);
    const totalSales = c.sales.reduce((sum, s) => sum + (Number(s.totalTaka) || 0), 0);
    const totalCashReceived = c.sales.reduce((sum, s) => sum + (Number(s.cashReceived) || 0), 0);
    const totalDue = c.sales.reduce((sum, s) => sum + (Number(s.due) || 0), 0);
    const totalCommission = c.sales.reduce((sum, s) => sum + (Number(s.commission) || 0), 0);
    const totalExpensesOut = c.expenses
      .filter((e) => e.entryType !== 'taken')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const totalTakenIn = c.expenses
      .filter((e) => e.entryType === 'taken')
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const cashInHand = totalCashReceived - totalExpensesOut + totalTakenIn;
    const bikashTotal = c.bikashEntries.reduce((sum, b) => sum + (Number(b.amount) || 0), 0);

    const perOperator = c.operators.map((op) => {
      const opRows = c.sales.filter(
        (s) => s.operator.trim().toLowerCase() === op.name.trim().toLowerCase(),
      );
      return {
        name: op.name,
        tickets: opRows.reduce((s, r) => s + (Number(r.tickets) || 0), 0),
        totalSales: opRows.reduce((s, r) => s + (Number(r.totalTaka) || 0), 0),
        cashReceived: opRows.reduce((s, r) => s + (Number(r.cashReceived) || 0), 0),
        due: opRows.reduce((s, r) => s + (Number(r.due) || 0), 0),
        commission: opRows.reduce((s, r) => s + (Number(r.commission) || 0), 0),
      };
    });

    return {
      businessDate: c.businessDate,
      hintKind: c.hintKind,
      voiceName: c.voiceName,
      operators: c.operators.map((o) => ({
        name: o.name,
        coaches: o.coaches,
        defaultCommission: o.defaultCommission,
      })),
      overrides: c.overrides.map((ov) => ({
        operatorName: ov.operatorName,
        coachNumber: ov.coachNumber,
        rate: ov.rate,
      })),
      places: c.places,
      sales: c.sales.map((s) => ({
        operator: s.operator,
        coachNumber: s.coachNumber,
        travelDate: s.travelDate,
        fromPlace: s.fromPlace,
        toPlace: s.toPlace,
        tickets: s.tickets,
        totalTaka: s.totalTaka,
        cashReceived: s.cashReceived,
        due: s.due,
        commission: s.commission,
      })),
      expenses: c.expenses.map((e) => ({
        entryType: e.entryType,
        personName: e.personName,
        reason: e.reason,
        amount: e.amount,
      })),
      bikashEntries: c.bikashEntries.map((b) => ({
        entryTime: b.entryTime,
        note: b.note,
        amount: b.amount,
      })),
      totals: {
        totalTickets,
        totalSales,
        totalCashReceived,
        totalDue,
        totalCommission,
        totalExpensesOut,
        totalTakenIn,
        cashInHand,
        bikashTotal,
        openingCash: c.openingCash,
        perOperator,
      },
    };
  };

  // Push fresh context updates if data changes while Live conversation is active
  useEffect(() => {
    if (!activeSessionRef.current || !liveReadyRef.current) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'context_update', context: buildLedgerSnapshot() }));
    }
  }, [sales, expenses, bikashEntries, openingCash, businessDate]);

  const clearAutoCloseTimer = () => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  };

  const stopOutputPlayback = () => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    setOutputLevel(0);
  };

  const closeConversation = (keepModalOpen = false) => {
    activeSessionRef.current = false;
    liveReadyRef.current = false;
    pendingAutoCloseRef.current = false;
    clearAutoCloseTimer();
    stopOutputPlayback();

    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }

    if (inputAudioCtxRef.current) {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }

    if (outputAudioCtxRef.current) {
      void outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    setMicLevel(0);
    setOutputLevel(0);
    if (!keepModalOpen) {
      setPhaseSync('idle');
      setModalOpen(false);
    }
  };

  const closeConversationRef = useRef(closeConversation);
  closeConversationRef.current = closeConversation;

  useEffect(() => {
    return () => {
      closeConversationRef.current(true);
    };
  }, []);

  // Stop listening automatically when user scrolls with mouse/page
  useEffect(() => {
    if (!modalOpen || (phase !== 'listening' && phase !== 'speaking')) return;
    const handleScroll = () => {
      closeConversationRef.current(false);
    };
    window.addEventListener('wheel', handleScroll, { passive: true });
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('wheel', handleScroll);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [modalOpen, phase]);

  const appendOrUpdateBubble = (role: 'user' | 'assistant', chunk: string) => {
    if (!chunk) return;
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && !last.final) {
        const nextText = chunk.startsWith(last.text)
          ? chunk
          : last.text + chunk;
        return [...prev.slice(0, -1), { ...last, text: nextText }];
      }
      return [
        ...prev.slice(-14),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: chunk,
          final: false,
        },
      ];
    });
  };

  const finalizeBubbles = (role?: 'user' | 'assistant') => {
    setMessages((prev) =>
      prev.map((m) => (!role || m.role === role ? { ...m, final: true } : m)),
    );
  };

  const scheduleAutoCloseIfConfirmed = () => {
    if (!pendingAutoCloseRef.current) return;
    if (activeSourcesRef.current.size > 0) return;

    clearAutoCloseTimer();
    autoCloseTimerRef.current = window.setTimeout(() => {
      if (pendingAutoCloseRef.current && activeSourcesRef.current.size === 0) {
        closeConversationRef.current(false);
      }
    }, 700);
  };

  const play24kPcmChunk = (base64Audio: string) => {
    const outCtx = outputAudioCtxRef.current;
    if (!outCtx) return;

    if (outCtx.state === 'suspended') {
      void outCtx.resume().catch(() => {});
    }

    const { floats, rms } = decodePcm24kBase64(base64Audio);
    if (floats.length === 0) return;

    const audioBuffer = outCtx.createBuffer(1, floats.length, 24000);
    audioBuffer.getChannelData(0).set(floats);

    const source = outCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(outCtx.destination);

    const now = outCtx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    if (phaseRef.current !== 'saving' && phaseRef.current !== 'confirmed') {
      setPhaseSync('speaking');
    }
    setOutputLevel(Math.min(100, Math.max(18, Math.round(rms * 420))));

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        setOutputLevel(0);
        if (activeSessionRef.current && phaseRef.current === 'speaking') {
          setPhaseSync('listening');
        }
        scheduleAutoCloseIfConfirmed();
      }
    };

    source.start(startAt);
  };

  const handleToolCall = async (
    id: string,
    name: string,
    args: Record<string, unknown>,
  ) => {
    const cfg = configRef.current;
    const sendToolReply = (response: Record<string, unknown>) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'tool_response', id, name, response }));
      }
    };

    try {
      if (name === 'preview_draft_fields') {
        const kind =
          args.entryKind === 'expense' || args.entryKind === 'bikash' ? args.entryKind : 'sale';
        setDraftPreview({
          entryKind: kind,
          transcript: '',
          operator: String(args.operator || cfg.operators[0]?.name || 'Ena'),
          coachNumber: String(args.coachNumber || ''),
          travelDate: String(args.travelDate || cfg.businessDate),
          fromPlace: String(args.fromPlace || ''),
          toPlace: String(args.toPlace || ''),
          tickets: Math.max(1, Number(args.tickets) || 1),
          totalTaka: Math.max(0, Number(args.totalTaka) || 0),
          cashReceived: Math.max(0, Number(args.cashReceived ?? args.totalTaka) || 0),
          due: Number(args.due) || 0,
          expenseType: (args.expenseType as ExpenseEntryType) || 'expense',
          personName: String(args.personName || ''),
          reason: String(args.reason || ''),
          bikashNote: String(args.bikashNote || ''),
          amount: Math.max(0, Number(args.amount ?? args.totalTaka) || 0),
        });
        sendToolReply({ ok: true });
        return;
      }

      if (name === 'get_ledger_report') {
        const snap = buildLedgerSnapshot();
        sendToolReply({ ok: true, report: snap.totals, sales: snap.sales, bikash: snap.bikashEntries });
        return;
      }

      if (name === 'close_assistant') {
        pendingAutoCloseRef.current = true;
        sendToolReply({ ok: true });
        scheduleAutoCloseIfConfirmed();
        return;
      }

      if (name === 'save_ticket_sale') {
        const requestedOperator = String(args.operator || '').trim();
        const knownOperator = cfg.operators.find(
          (item) => item.name.trim().toLowerCase() === requestedOperator.toLowerCase(),
        );
        const operator = knownOperator?.name || '';
        const coachNumber = String(args.coachNumber || '').trim();
        const travelDate =
          typeof args.travelDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.travelDate)
            ? args.travelDate
            : cfg.businessDate;
        const fromPlace = String(args.fromPlace || '').trim();
        const toPlace = String(args.toPlace || '').trim();
        const tickets = Math.max(1, Number(args.tickets) || 1);
        const totalTaka = Math.max(0, Number(args.totalTaka) || 0);
        const due = Math.max(0, Number(args.due) || 0);
        const cashReceived =
          args.cashReceived !== undefined && Number(args.cashReceived) >= 0
            ? Number(args.cashReceived)
            : totalTaka;

        if (!operator) {
          sendToolReply({
            ok: false,
            error: `Unknown or missing operator. Ask Boss in Bengali to choose one of: ${cfg.operators.map((item) => item.name).join(', ') || 'the configured operators'}.`,
          });
          return;
        }

        if (!coachNumber) {
          sendToolReply({
            ok: false,
            error: 'Missing coach number. Ask Boss in Bengali which coach number to use before saving.',
          });
          return;
        }

        if (totalTaka <= 0) {
          sendToolReply({
            ok: false,
            error: 'Missing fare amount. Ask Boss in Bengali for the ticket fare before saving.',
          });
          return;
        }

        const commission = calculateRowCommission(
          tickets,
          operator,
          coachNumber,
          cfg.operators,
          cfg.overrides,
        );

        setDraftPreview({
          entryKind: 'sale',
          transcript: '',
          operator,
          coachNumber,
          travelDate,
          fromPlace,
          toPlace,
          tickets,
          totalTaka,
          cashReceived,
          due,
        });
        setPhaseSync('saving');

        await onConfirmSave({
          businessDate: cfg.businessDate,
          entryDate: formatEntryTimestamp(new Date()),
          operator,
          coachNumber,
          travelDate,
          fromPlace,
          toPlace,
          tickets,
          totalTaka,
          cashReceived,
          due,
          commission,
        });

        cfg.onAutoSavedSection?.('sale');
        setSavedNotice(`টিকিট সেল সেভ হয়েছে (${operator} · ৳${formatTaka(totalTaka)})`);
        setPhaseSync('confirmed');
        pendingAutoCloseRef.current = true;
        sendToolReply({
          ok: true,
          savedSection: 'Ticket Sales',
          instruction:
            'Entry is saved! Now say warmly in Bengali: "বস, আমি কনফার্ম করে সেভ করে দিয়েছি, ধন্যবাদ।" and do not ask any follow-up questions.',
        });
        return;
      }

      if (name === 'save_expense_entry') {
        if (!onSaveExpense) {
          sendToolReply({ ok: false, error: 'Expense saving not available' });
          return;
        }
        const entryType: ExpenseEntryType =
          args.entryType === 'given' || args.entryType === 'taken' ? args.entryType : 'expense';
        const personName = String(args.personName || '').trim();
        const reason = String(args.reason || '').trim();
        const amount = Math.max(0, Number(args.amount) || 0);

        if (amount <= 0) {
          sendToolReply({
            ok: false,
            error: 'Missing expense amount. Ask Boss in Bengali how many Taka it was.',
          });
          return;
        }
        if (!reason || (entryType !== 'expense' && !personName)) {
          sendToolReply({
            ok: false,
            error: entryType === 'expense'
              ? 'Missing expense reason. Ask Boss in Bengali what the expense was for before saving.'
              : 'Missing person name. Ask Boss in Bengali who the money was given to or received from before saving.',
          });
          return;
        }

        setDraftPreview({
          entryKind: 'expense',
          transcript: '',
          operator: '',
          coachNumber: '',
          travelDate: cfg.businessDate,
          fromPlace: '',
          toPlace: '',
          tickets: 1,
          totalTaka: amount,
          cashReceived: amount,
          due: 0,
          expenseType: entryType,
          personName,
          reason,
          amount,
        });
        setPhaseSync('saving');

        await onSaveExpense({
          businessDate: cfg.businessDate,
          entryType,
          personName,
          reason: reason || (personName ? `${entryType} - ${personName}` : 'Expense'),
          amount,
        });

        cfg.onAutoSavedSection?.('expense');
        setSavedNotice(`খরচ / হিসাব সেভ হয়েছে (৳${formatTaka(amount)})`);
        setPhaseSync('confirmed');
        pendingAutoCloseRef.current = true;
        sendToolReply({
          ok: true,
          savedSection: 'Expenses',
          instruction:
            'Entry is saved! Now say warmly in Bengali: "বস, আমি কনফার্ম করে সেভ করে দিয়েছি, ধন্যবাদ।" and do not ask any follow-up questions.',
        });
        return;
      }

      if (name === 'save_bikash_entry') {
        if (!onSaveBikash) {
          sendToolReply({ ok: false, error: 'Bikash saving not available' });
          return;
        }
        const note = String(args.note || '').trim();
        const amount = Math.max(0, Number(args.amount) || 0);

        if (amount <= 0) {
          sendToolReply({
            ok: false,
            error: 'Missing Bikash amount. Ask Boss in Bengali how much Bikash is owed.',
          });
          return;
        }

        setDraftPreview({
          entryKind: 'bikash',
          transcript: '',
          operator: '',
          coachNumber: '',
          travelDate: cfg.businessDate,
          fromPlace: '',
          toPlace: '',
          tickets: 1,
          totalTaka: amount,
          cashReceived: amount,
          due: 0,
          bikashNote: note,
          amount,
        });
        setPhaseSync('saving');

        await onSaveBikash({
          businessDate: cfg.businessDate,
          entryTime: formatEntryTimestamp(new Date()),
          note,
          amount,
        });

        cfg.onAutoSavedSection?.('bikash');
        setSavedNotice(`বিকাশ সেভ হয়েছে (৳${formatTaka(amount)})`);
        setPhaseSync('confirmed');
        pendingAutoCloseRef.current = true;
        sendToolReply({
          ok: true,
          savedSection: 'Bikash',
          instruction:
            'Entry is saved! Now say warmly in Bengali: "বস, আমি কনফার্ম করে সেভ করে দিয়েছি, ধন্যবাদ।" and do not ask any follow-up questions.',
        });
        return;
      }
    } catch (err) {
      setPhaseSync('listening');
      sendToolReply({
        ok: false,
        error: err instanceof Error ? err.message : 'Save failed',
      });
    }
  };

  const startLiveConversation = async (overrideVoice?: 'bn-in-assistant-1' | 'bn-in-podcaster-1') => {
    closeConversation(true);
    clearAutoCloseTimer();

    setMessages([]);
    setDraftPreview(null);
    setSavedNotice('');
    setErrorMsg('');
    setPhaseSync('connecting');
    activeSessionRef.current = true;
    liveReadyRef.current = false;
    pendingAutoCloseRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setPhaseSync('error');
      setErrorMsg('এই ব্রাউজারে মাইক্রোফোন সাপোর্ট নেই।');
      return;
    }

    try {
      // Unlock both input and output AudioContext inside user gesture (critical for mobile iOS/Android)
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inCtx = new AudioCtx();
      inputAudioCtxRef.current = inCtx;
      if (inCtx.state === 'suspended') await inCtx.resume();

      let outCtx: AudioContext;
      try {
        outCtx = new AudioCtx({ sampleRate: 24000 });
      } catch {
        outCtx = new AudioCtx();
      }
      outputAudioCtxRef.current = outCtx;
      if (outCtx.state === 'suspended') await outCtx.resume();

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });

      if (!activeSessionRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      mediaStreamRef.current = stream;

      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${wsProtocol}//${window.location.host}/api/live-assistant`);
      wsRef.current = ws;

      ws.onopen = () => {
        const snapshot = buildLedgerSnapshot();
        if (overrideVoice) snapshot.voiceName = overrideVoice;
        ws.send(JSON.stringify({ type: 'start', context: snapshot }));
      };

      ws.onmessage = (event) => {
        if (!activeSessionRef.current) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            audio?: string;
            text?: string;
            id?: string;
            name?: string;
            args?: Record<string, unknown>;
            error?: string;
            idle?: boolean;
          };

          if (msg.type === 'ready') {
            liveReadyRef.current = true;
            setPhaseSync('listening');
          } else if (msg.type === 'audio' && msg.audio) {
            play24kPcmChunk(msg.audio);
          } else if (msg.type === 'input_transcript' && msg.text) {
            finalizeBubbles('assistant');
            appendOrUpdateBubble('user', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            finalizeBubbles('user');
            appendOrUpdateBubble('assistant', msg.text);
          } else if (msg.type === 'interrupted') {
            // Boss started speaking over the assistant: stop audio immediately & cancel auto-close
            stopOutputPlayback();
            pendingAutoCloseRef.current = false;
            clearAutoCloseTimer();
            finalizeBubbles('assistant');
            setPhaseSync('listening');
          } else if (msg.type === 'tool_call' && msg.id && msg.name) {
            void handleToolCall(msg.id, msg.name, msg.args || {});
          } else if (msg.type === 'turn_complete') {
            finalizeBubbles();
            if (activeSourcesRef.current.size === 0) {
              if (pendingAutoCloseRef.current) {
                scheduleAutoCloseIfConfirmed();
              } else if (phaseRef.current !== 'confirmed') {
                setPhaseSync('listening');
              }
            }
          } else if (msg.type === 'error') {
            setPhaseSync('error');
            setErrorMsg(msg.error || 'ভয়েস কানেকশনে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
          }
        } catch {
          // ignore malformed message
        }
      };

      ws.onerror = () => {
        if (activeSessionRef.current) {
          setPhaseSync('error');
          setErrorMsg('লাইভ ভয়েস সার্ভারের সাথে সংযোগ করা যায়নি।');
        }
      };

      ws.onclose = () => {
        if (activeSessionRef.current && phaseRef.current === 'connecting') {
          setPhaseSync('error');
          setErrorMsg('লাইভ সেশন চালু করা যায়নি। আবার মাইক বাটনে চাপ দিন।');
        }
      };

      // Mic 16kHz PCM capture loop
      const source = inCtx.createMediaStreamSource(stream);
      const processor = inCtx.createScriptProcessor(2048, 1, 1);
      const silentGain = inCtx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(inCtx.destination);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        if (!activeSessionRef.current) return;
        const input = e.inputBuffer.getChannelData(0);

        let sumSq = 0;
        for (let i = 0; i < input.length; i += 1) {
          const s = input[i];
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / input.length);
        setMicLevel(Math.min(100, Math.round(rms * 550)));

        if (liveReadyRef.current && ws.readyState === WebSocket.OPEN) {
          const pcm16 = downsampleTo16k(input, inCtx.sampleRate);
          ws.send(JSON.stringify({ type: 'audio', audio: int16ToBase64(pcm16) }));
        }
      };
    } catch {
      setPhaseSync('error');
      setErrorMsg('মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার সেটিংস থেকে মাইক অনুমতি দিন।');
    }
  };

  // Optional quick text fallback inside modal if someone is in a super noisy spot
  const handleManualQuickSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = typedText.trim();
    if (!text) return;
    setTypedText('');
    appendOrUpdateBubble('user', text);
    finalizeBubbles('user');

    const cfg = configRef.current;
    const parsed = fallbackParseVoiceTranscript(
      text,
      cfg.businessDate,
      cfg.operators,
      cfg.places,
      cfg.hintKind,
    );
    setDraftPreview(parsed);
    try {
      const resp = await fetch('/api/parse-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: text,
          hintKind: cfg.hintKind,
          businessDate: cfg.businessDate,
          operators: cfg.operators.map((o) => ({ name: o.name, coaches: o.coaches })),
          places: cfg.places,
        }),
      });
      const finalParsed = resp.ok
        ? (((await resp.json()) as { parsed?: ParsedVoiceSale }).parsed ?? parsed)
        : parsed;
      setDraftPreview(finalParsed);
      const kind = finalParsed.entryKind || 'sale';
      const hasKnownOperator = cfg.operators.some(
        (operator) => operator.name.trim().toLowerCase() === finalParsed.operator.trim().toLowerCase(),
      );
      if (
        kind === 'sale' &&
        (!hasKnownOperator || !finalParsed.coachNumber.trim() || finalParsed.totalTaka <= 0)
      ) {
        const missing = [
          !hasKnownOperator ? 'কোন অপারেটর' : '',
          !finalParsed.coachNumber.trim() ? 'কোচ নাম্বার' : '',
          finalParsed.totalTaka <= 0 ? 'ভাড়া কত' : '',
        ].filter(Boolean);
        appendOrUpdateBubble('assistant', `বস, ${missing.join(' আর ')} বলবেন?`);
        finalizeBubbles('assistant');
        return;
      }
      if (
        kind === 'expense' &&
        ((finalParsed.amount ?? 0) <= 0 ||
          !finalParsed.reason?.trim() ||
          ((finalParsed.expenseType === 'given' || finalParsed.expenseType === 'taken') &&
            !finalParsed.personName?.trim()))
      ) {
        const missing = [
          (finalParsed.amount ?? 0) <= 0 ? 'কত টাকা' : '',
          !finalParsed.reason?.trim() ? 'কী কারণে' : '',
          ((finalParsed.expenseType === 'given' || finalParsed.expenseType === 'taken') &&
            !finalParsed.personName?.trim())
            ? 'কাকে বা কার কাছ থেকে' : '',
        ].filter(Boolean);
        appendOrUpdateBubble('assistant', `বস, ${missing.join(' আর ')} বলবেন?`);
        finalizeBubbles('assistant');
        return;
      }
      if (kind === 'bikash' && (finalParsed.amount ?? 0) <= 0) {
        appendOrUpdateBubble('assistant', 'বস, বিকাশের কত টাকা লিখব?');
        finalizeBubbles('assistant');
        return;
      }
      if (kind === 'expense' && onSaveExpense && (finalParsed.amount ?? 0) > 0) {
        await onSaveExpense({
          businessDate: cfg.businessDate,
          entryType: finalParsed.expenseType || 'expense',
          personName: finalParsed.personName || '',
          reason: finalParsed.reason || text,
          amount: Number(finalParsed.amount) || 0,
        });
        cfg.onAutoSavedSection?.('expense');
        setSavedNotice(`খরচ সেভ হয়েছে (৳${formatTaka(Number(finalParsed.amount) || 0)})`);
      } else if (kind === 'bikash' && onSaveBikash && (finalParsed.amount ?? 0) > 0) {
        await onSaveBikash({
          businessDate: cfg.businessDate,
          entryTime: formatEntryTimestamp(new Date()),
          note: finalParsed.bikashNote || text,
          amount: Number(finalParsed.amount) || 0,
        });
        cfg.onAutoSavedSection?.('bikash');
        setSavedNotice(`বিকাশ সেভ হয়েছে (৳${formatTaka(Number(finalParsed.amount) || 0)})`);
      } else if ((finalParsed.totalTaka || 0) > 0) {
        const comm = calculateRowCommission(
          finalParsed.tickets || 1,
          finalParsed.operator,
          finalParsed.coachNumber,
          cfg.operators,
          cfg.overrides,
        );
        await onConfirmSave({
          businessDate: cfg.businessDate,
          entryDate: formatEntryTimestamp(new Date()),
          operator: finalParsed.operator || cfg.operators[0]?.name || 'Ena',
          coachNumber: finalParsed.coachNumber || '',
          travelDate: finalParsed.travelDate || cfg.businessDate,
          fromPlace: finalParsed.fromPlace || '',
          toPlace: finalParsed.toPlace || '',
          tickets: finalParsed.tickets || 1,
          totalTaka: finalParsed.totalTaka || 0,
          cashReceived: finalParsed.cashReceived ?? finalParsed.totalTaka ?? 0,
          due: finalParsed.due || 0,
          commission: comm,
        });
        cfg.onAutoSavedSection?.('sale');
        setSavedNotice(`টিকিট সেল সেভ হয়েছে (৳${formatTaka(finalParsed.totalTaka || 0)})`);
      }
      setPhaseSync('confirmed');
      appendOrUpdateBubble('assistant', 'বস, আমি কনফার্ম করে সেভ করে দিয়েছি, ধন্যবাদ।');
      finalizeBubbles('assistant');
    } catch {
      setErrorMsg('টেক্সট সেভ করতে সমস্যা হয়েছে।');
    }
  };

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
      setModalOpen(true);
      void startLiveConversation();
    }
  };

  const activeLevel = phase === 'speaking' ? outputLevel : micLevel;

  return (
    <>
      {/* Draggable Floating Mic Button */}
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ left: pos.x, top: pos.y, touchAction: 'none' }}
        title="বাংলা ভয়েস অ্যাসিস্ট্যান্ট (ট্যাপ করে কথা বলুন)"
        aria-label="Open Bengali Live Voice Assistant"
        className={`fixed z-40 w-14 h-14 rounded-full text-white shadow-xl border-2 border-amber-300 flex items-center justify-center cursor-grab active:cursor-grabbing select-none transition-colors ${
          modalOpen && (phase === 'listening' || phase === 'speaking')
            ? 'bg-red-600 animate-pulse'
            : 'bg-emerald-700 hover:bg-emerald-800'
        }`}
      >
        <Mic className="w-6 h-6" />
      </button>

      {/* Two-Way Bengali Gemini Live Voice Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end md:items-center justify-center md:p-4">
          <div className="bg-slate-900 text-white border-t md:border border-amber-400/50 rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden max-h-[92vh] flex flex-col">
            {/* Mobile Sheet Handle */}
            <div className="md:hidden pt-2.5 pb-1 flex justify-center bg-gradient-to-r from-[#043927] via-[#065f46] to-[#92630a]">
              <div className="w-12 h-1.5 rounded-full bg-amber-200/70" />
            </div>

            {/* Header */}
            <div className="px-4 py-3 bg-gradient-to-r from-[#043927] via-[#065f46] to-[#92630a] border-b border-amber-400/50 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-5 h-5 text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-amber-100 truncate">
                    বাংলা লাইভ ভয়েস অ্যাসিস্ট্যান্ট
                  </h2>
                  <p className="text-[11px] text-amber-200/90 truncate">
                    দুই-মুখী সরাসরি কথা বলুন · টিকিট, খরচ ও বিকাশ
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const next =
                      voiceName === 'bn-in-assistant-1'
                        ? 'bn-in-podcaster-1'
                        : 'bn-in-assistant-1';
                    setVoiceName(next);
                    if (activeSessionRef.current) {
                      void startLiveConversation(next);
                    }
                  }}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-950/70 hover:bg-emerald-900 border border-amber-300/60 text-amber-100 rounded-lg cursor-pointer"
                  title="কণ্ঠ পরিবর্তন করুন"
                >
                  {voiceName === 'bn-in-assistant-1' ? 'নারী কণ্ঠ' : 'পুরুষ কণ্ঠ'}
                </button>
                <button
                  type="button"
                  onClick={() => closeConversation(false)}
                  aria-label="Close voice assistant"
                  className="min-w-[42px] min-h-[42px] flex items-center justify-center text-white/90 hover:text-white rounded-full cursor-pointer"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>
            </div>

            {/* Voice Orb & Animated Status */}
            <div className="px-4 pt-6 pb-4 flex flex-col items-center justify-center bg-gradient-to-b from-slate-900 to-slate-950 shrink-0">
              <div className="relative flex items-center justify-center w-36 h-36">
                {/* Outer animated wave rings */}
                {(phase === 'listening' || phase === 'speaking') && (
                  <>
                    <div
                      className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                        phase === 'speaking'
                          ? 'bg-amber-400/20 border border-amber-300/40'
                          : 'bg-emerald-400/20 border border-emerald-300/40'
                      }`}
                      style={{
                        transform: `scale(${1 + (activeLevel / 100) * 0.42})`,
                      }}
                    />
                    <div
                      className={`absolute inset-3 rounded-full transition-transform duration-100 ${
                        phase === 'speaking' ? 'bg-amber-400/25' : 'bg-emerald-400/25'
                      }`}
                      style={{
                        transform: `scale(${1 + (activeLevel / 100) * 0.25})`,
                      }}
                    />
                  </>
                )}

                {/* Core Orb */}
                <div
                  className={`relative z-10 w-24 h-24 rounded-full flex items-center justify-center shadow-2xl border-2 transition-all duration-200 ${
                    phase === 'confirmed'
                      ? 'bg-emerald-600 border-emerald-200'
                      : phase === 'speaking'
                        ? 'bg-gradient-to-br from-amber-500 to-emerald-600 border-amber-200'
                        : phase === 'listening'
                          ? 'bg-gradient-to-br from-emerald-500 to-teal-700 border-emerald-200'
                          : phase === 'error'
                            ? 'bg-red-700 border-red-300'
                            : 'bg-slate-800 border-amber-400/60'
                  }`}
                >
                  {phase === 'connecting' || phase === 'saving' ? (
                    <Loader2 className="w-10 h-10 text-amber-200 animate-spin" />
                  ) : phase === 'speaking' ? (
                    <Volume2 className="w-10 h-10 text-white animate-pulse" />
                  ) : phase === 'confirmed' ? (
                    <CheckCircle2 className="w-10 h-10 text-white" />
                  ) : phase === 'error' ? (
                    <MicOff className="w-9 h-9 text-red-100" />
                  ) : (
                    <Mic className="w-10 h-10 text-white" />
                  )}
                </div>
              </div>

              {/* Equalizer Bars */}
              <div className="mt-3 h-6 flex items-center justify-center gap-1.5">
                {[0.45, 0.85, 1.0, 0.75, 0.5, 0.9, 0.6].map((weight, idx) => {
                  const barHeight =
                    phase === 'listening' || phase === 'speaking'
                      ? Math.max(6, Math.min(24, 6 + activeLevel * 0.2 * weight))
                      : 5;
                  return (
                    <span
                      key={idx}
                      className={`w-1.5 rounded-full transition-all duration-100 ${
                        phase === 'speaking'
                          ? 'bg-amber-400'
                          : phase === 'listening'
                            ? 'bg-emerald-400'
                            : 'bg-slate-600'
                      }`}
                      style={{ height: `${barHeight}px` }}
                    />
                  );
                })}
              </div>

              {/* Status Label */}
              <div className="mt-2 text-center">
                <p className="text-sm font-bold text-amber-100">
                  {phase === 'connecting' && 'কানেক্ট হচ্ছে... একটু অপেক্ষা করুন'}
                  {phase === 'listening' && 'বস, বলুন — আমি শুনছি...'}
                  {phase === 'speaking' && 'অ্যাসিস্ট্যান্ট বাংলায় উত্তর দিচ্ছে...'}
                  {phase === 'saving' && 'আপনার হিসাব সেভ করা হচ্ছে...'}
                  {phase === 'confirmed' && 'কনফার্ম ও সেভ সম্পন্ন হয়েছে!'}
                  {phase === 'error' && 'সংযোগ বিচ্ছিন্ন হয়েছে'}
                </p>
              </div>
            </div>

            {/* Conversation Transcript Feed & Live Preview Card */}
            <div
              ref={chatScrollRef}
              className="px-4 py-3 space-y-3 overflow-y-auto flex-1 bg-slate-950/90 border-t border-slate-800"
            >
              {messages.length === 0 && !errorMsg && (
                <div className="text-center py-4 text-xs text-slate-400">
                  যেমন বলুন: &ldquo;এনা ৭৯২ আজকে ঢাকা থেকে ফেনী ২টা টিকিট ১২০০ টাকা&rdquo;, &ldquo;চা নাস্তা ৮০ টাকা খরচ&rdquo;, &ldquo;বিকাশে ৫০০ টাকা পাবে&rdquo;, অথবা &ldquo;আজকে মোট বাকি কত?&rdquo;
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] px-3.5 py-2 rounded-2xl text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-emerald-700 text-white rounded-br-sm'
                        : 'bg-slate-800 border border-amber-400/30 text-amber-50 rounded-bl-sm'
                    }`}
                  >
                    <div className="text-[10px] font-bold opacity-75 mb-0.5">
                      {m.role === 'user' ? 'আপনি (বস)' : 'অ্যাসিস্ট্যান্ট'}
                    </div>
                    <div>{m.text}</div>
                  </div>
                </div>
              ))}

              {/* Saved Banner */}
              {savedNotice && (
                <div className="p-3 bg-emerald-900/70 border border-emerald-400 rounded-xl flex items-center gap-2 text-sm font-bold text-emerald-100">
                  <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
                  <span>{savedNotice}</span>
                </div>
              )}

              {/* Live Entry Preview Card */}
              {draftPreview && (
                <div className="p-3 bg-slate-900 border border-slate-700 rounded-xl space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-300">
                      {draftPreview.entryKind === 'expense'
                        ? 'খরচ / ব্যক্তি হিসাব'
                        : draftPreview.entryKind === 'bikash'
                          ? 'বিকাশ হিসাব'
                          : 'টিকিট সেল'}
                    </span>
                    <span className="font-mono-num text-emerald-300 font-bold">
                      ৳
                      {formatTaka(
                        draftPreview.entryKind === 'sale'
                          ? draftPreview.totalTaka
                          : draftPreview.amount ?? 0,
                      )}
                    </span>
                  </div>

                  {draftPreview.entryKind === 'sale' ? (
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-200">
                      <div>অপারেটর: <strong>{draftPreview.operator || '—'}</strong></div>
                      <div>কোচ: <strong>{draftPreview.coachNumber || '—'}</strong></div>
                      <div>তারিখ: <strong>{formatDisplayDate(draftPreview.travelDate)}</strong></div>
                      <div>টিকিট: <strong className="font-mono-num">{draftPreview.tickets}</strong></div>
                      <div className="col-span-2">
                        রুট: <strong>{draftPreview.fromPlace || '—'} → {draftPreview.toPlace || '—'}</strong>
                      </div>
                      <div>নগদ: <strong className="font-mono-num">৳{formatTaka(draftPreview.cashReceived)}</strong></div>
                      <div>বাকি: <strong className="font-mono-num">৳{formatTaka(draftPreview.due)}</strong></div>
                    </div>
                  ) : draftPreview.entryKind === 'expense' ? (
                    <div className="text-slate-200 space-y-0.5">
                      <div>ধরন: <strong>{draftPreview.expenseType || 'expense'}</strong></div>
                      {draftPreview.personName && (
                        <div>ব্যক্তি: <strong>{draftPreview.personName}</strong></div>
                      )}
                      <div>কারণ: <strong>{draftPreview.reason || '—'}</strong></div>
                    </div>
                  ) : (
                    <div className="text-slate-200">
                      নোট: <strong>{draftPreview.bikashNote || '—'}</strong>
                    </div>
                  )}
                </div>
              )}

              {errorMsg && (
                <div className="p-3 bg-red-950/70 border border-red-400/60 rounded-xl text-xs text-red-100 flex items-center justify-between gap-2">
                  <span>{errorMsg}</span>
                  <button
                    type="button"
                    onClick={() => void startLiveConversation()}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white font-bold rounded-lg cursor-pointer shrink-0"
                  >
                    আবার চেষ্টা
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Controls: Quick Type Fallback + End Call */}
            <div className="p-3 bg-slate-900 border-t border-slate-800 space-y-2.5 shrink-0">
              <form onSubmit={(e) => void handleManualQuickSend(e)} className="flex gap-2">
                <input
                  type="text"
                  value={typedText}
                  onChange={(e) => setTypedText(e.target.value)}
                  placeholder="শব্দ বেশি থাকলে লিখেও সেভ করতে পারেন..."
                  className="flex-1 min-h-[42px] px-3 py-2 text-sm bg-slate-800 border border-slate-700 rounded-xl text-white placeholder-slate-400 outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={!typedText.trim()}
                  aria-label="Send text"
                  className="min-w-[44px] min-h-[42px] px-3 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white rounded-xl flex items-center justify-center cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                </button>
              </form>

              <div className="flex items-center justify-center gap-3">
                {phase === 'error' ? (
                  <button
                    type="button"
                    onClick={() => void startLiveConversation()}
                    className="flex-1 min-h-[46px] px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                    আবার কথা বলুন
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => closeConversation(false)}
                    className="flex-1 min-h-[46px] px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <PhoneOff className="w-4 h-4" />
                    কথোপকথন বন্ধ করুন
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
