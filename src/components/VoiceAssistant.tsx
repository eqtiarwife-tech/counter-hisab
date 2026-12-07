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
import { formatDisplayDate, formatEntryTimestamp, formatTaka } from '../lib/businessDay';
import { fallbackParseVoiceTranscript, parseSpokenNumber } from '../lib/voiceFallbackParser';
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

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
}

type AssistantPhase = 'idle' | 'listening' | 'speaking' | 'saving' | 'confirmed' | 'error';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike extends ArrayLike<SpeechRecognitionAlternativeLike> {
  isFinal: boolean;
}

interface SpeechRecognitionEventLike extends Event {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
}

interface VoiceDraft {
  entry: ParsedVoiceSale;
  cashSpecified: boolean;
}

type PendingField =
  | 'sale-operator'
  | 'sale-coach'
  | 'sale-from'
  | 'sale-to'
  | 'sale-tickets'
  | 'sale-amount'
  | 'sale-cash'
  | 'expense-name'
  | 'expense-reason'
  | 'expense-amount'
  | 'bikash-amount';

function isRecognizableAction(text: string, entry: ParsedVoiceSale): boolean {
  return Boolean(
    /বিকাশ|বিকাস|bikash|bkash|খরচ|নাস্তা|চা|পানি|ভাড়া|ভাড়া|বিল|বেতন|কুলি|expense|দিলাম|দিয়েছি|দিয়েছি|পাঠালাম|ধার|নিলাম|নিয়েছি|নিয়েছি|পেয়েছি|পেয়েছি|taken|given|টিকিট|টিকেট|সিট|কোচ|গাড়ি|গাড়ি|sale|বিক্রি|সেল/i.test(text) ||
      entry.operator ||
      entry.coachNumber ||
      entry.fromPlace ||
      entry.toPlace,
  );
}

function getIntent(
  text: string,
  parsed: ParsedVoiceSale,
  previous: VoiceDraft | null,
  hintKind: VoiceEntryKind,
): VoiceEntryKind | null {
  if (previous) return previous.entry.entryKind ?? hintKind;
  if (!isRecognizableAction(text, parsed)) return null;
  return parsed.entryKind ?? hintKind;
}

function mergeEntry(
  previous: VoiceDraft | null,
  parsed: ParsedVoiceSale,
  kind: VoiceEntryKind,
  text: string,
  pendingField: PendingField | null,
): VoiceDraft {
  const old = previous?.entry;
  const hasTravelDateCue = /পরশু|tomorrow|আগামীকাল|কালকে|কাল\b|তারিখ|date/i.test(text);
  const hasExpenseTypeCue =
    /নিলাম|নিয়েছি|নিয়েছি|পেয়েছি|পেয়েছি|taken|দিলাম|দিয়েছি|দিয়েছি|পাঠালাম|ধার|given/i.test(
      text,
    );
  const entry: ParsedVoiceSale = {
    ...(old ?? parsed),
    ...parsed,
    entryKind: kind,
    expenseType: hasExpenseTypeCue
      ? parsed.expenseType
      : (old?.expenseType ?? parsed.expenseType),
    operator: parsed.operator || old?.operator || '',
    coachNumber: parsed.coachNumber || old?.coachNumber || '',
    fromPlace: parsed.fromPlace || old?.fromPlace || '',
    toPlace: parsed.toPlace || old?.toPlace || '',
    tickets: parsed.tickets || old?.tickets || 0,
    totalTaka: parsed.totalTaka || old?.totalTaka || 0,
    cashReceived: parsed.cashReceived || old?.cashReceived || 0,
    due: parsed.due || old?.due || 0,
    personName: parsed.personName || old?.personName || '',
    reason: parsed.reason || old?.reason || '',
    bikashNote: parsed.bikashNote || old?.bikashNote || '',
    amount: parsed.amount || old?.amount || 0,
    travelDate:
      old && !hasTravelDateCue
        ? old.travelDate
        : (parsed.travelDate || old?.travelDate || ''),
  };
  if (kind === 'expense' && entry.expenseType !== 'expense') entry.reason = '';

  if (pendingField === 'sale-from' && (parsed.fromPlace || parsed.toPlace)) {
    entry.fromPlace = parsed.fromPlace || parsed.toPlace;
  } else if (pendingField === 'sale-to' && (parsed.toPlace || parsed.fromPlace)) {
    entry.toPlace = parsed.toPlace || parsed.fromPlace;
  }
  if (pendingField === 'sale-cash' && old?.totalTaka) {
    entry.totalTaka = old.totalTaka;
  }

  const directNumber = parseSpokenNumber(text);
  if (directNumber !== null) {
    if (pendingField === 'sale-tickets') entry.tickets = directNumber;
    if (pendingField === 'sale-amount') {
      entry.totalTaka = directNumber;
      entry.amount = directNumber;
    }
    if (pendingField === 'sale-cash') entry.cashReceived = directNumber;
    if (pendingField === 'expense-amount') entry.amount = directNumber;
    if (pendingField === 'bikash-amount') entry.amount = directNumber;
  }
  if (pendingField === 'expense-name' && !entry.personName) {
    entry.personName = text.trim();
  }
  if (pendingField === 'expense-reason' && !entry.reason) {
    entry.reason = text.trim();
  }

  const cashSpecified =
    (previous?.cashSpecified ?? false) ||
    (kind === 'sale' && Boolean(parsed.cashReceivedSpecified)) ||
    (pendingField === 'sale-cash' && directNumber !== null);
  return { entry, cashSpecified };
}

function getMissingField(draft: VoiceDraft): PendingField | null {
  const entry = draft.entry;
  if (entry.entryKind === 'sale') {
    if (!entry.operator) return 'sale-operator';
    if (!entry.coachNumber) return 'sale-coach';
    if (!entry.fromPlace) return 'sale-from';
    if (!entry.toPlace) return 'sale-to';
    if (entry.tickets <= 0) return 'sale-tickets';
    if (entry.totalTaka <= 0) return 'sale-amount';
    if (!draft.cashSpecified) return 'sale-cash';
  } else if (entry.entryKind === 'expense') {
    if (entry.expenseType !== 'expense' && !entry.personName) return 'expense-name';
    if ((entry.amount ?? 0) <= 0) return 'expense-amount';
    if (entry.expenseType === 'expense' && !entry.reason?.trim()) return 'expense-reason';
  } else if ((entry.amount ?? 0) <= 0) {
    return 'bikash-amount';
  }
  return null;
}

function questionFor(field: PendingField): string {
  const questions: Record<PendingField, string> = {
    'sale-operator': 'কোন বাস কোম্পানির টিকিট?',
    'sale-coach': 'কোচ নম্বর কত?',
    'sale-from': 'কোথা থেকে যাত্রা?',
    'sale-to': 'কোথায় যাবেন?',
    'sale-tickets': 'কতটি টিকিট?',
    'sale-amount': 'মোট ভাড়া কত টাকা?',
    'sale-cash': 'নগদ কত টাকা পেয়েছেন?',
    'expense-name': 'কার সঙ্গে এই হিসাব?',
    'expense-reason': 'কী খরচ হয়েছে?',
    'expense-amount': 'কত টাকা?',
    'bikash-amount': 'বিকাশের টাকার পরিমাণ কত?',
  };
  return questions[field];
}

function summaryFor(entry: ParsedVoiceSale, commission: number): string {
  if (entry.entryKind === 'sale') {
    return `টিকিট বিক্রি: ${entry.operator}, কোচ ${entry.coachNumber}, ${entry.fromPlace} থেকে ${entry.toPlace}, ${entry.tickets}টি টিকিট, মোট ${formatTaka(entry.totalTaka)} টাকা, নগদ ${formatTaka(entry.cashReceived)} টাকা, কমিশন ${formatTaka(commission)} টাকা।`;
  }
  if (entry.entryKind === 'expense') {
    const type =
      entry.expenseType === 'given'
        ? 'ব্যক্তিকে দিয়েছেন'
        : entry.expenseType === 'taken'
          ? 'ব্যক্তির কাছ থেকে নিয়েছেন'
          : 'খরচ';
    return `${type}: ${entry.personName ? `${entry.personName}, ` : ''}${entry.reason || 'হিসাব'}, ${formatTaka(entry.amount ?? 0)} টাকা।`;
  }
  return `বিকাশের হিসাব: ${formatTaka(entry.amount ?? 0)} টাকা${entry.bikashNote ? `, ${entry.bikashNote}` : ''}।`;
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
  const [pos, setPos] = useState(() => ({
    x: typeof window === 'undefined' ? 24 : Math.max(16, window.innerWidth - 76),
    y:
      typeof window === 'undefined'
        ? 500
        : Math.max(80, window.innerHeight - (window.innerWidth < 768 ? 142 : 90)),
  }));
  const dragState = useRef({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [phase, setPhase] = useState<AssistantPhase>('idle');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draftPreview, setDraftPreview] = useState<ParsedVoiceSale | null>(null);
  const [savedNotice, setSavedNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [typedText, setTypedText] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const draftRef = useRef<VoiceDraft | null>(null);
  const pendingFieldRef = useRef<PendingField | null>(null);
  const messageIdRef = useRef(0);
  const startListeningRef = useRef<() => void>(() => {});
  const handleTranscriptRef = useRef<(text: string) => void>(() => {});
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const onResize = () => {
      setPos((current) => ({
        x: Math.min(Math.max(12, current.x), Math.max(12, window.innerWidth - 70)),
        y: Math.min(
          Math.max(64, current.y),
          Math.max(64, window.innerHeight - (window.innerWidth < 768 ? 142 : 76)),
        ),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const addMessage = (role: ChatMessage['role'], text: string) => {
    setMessages((current) => [...current, { id: ++messageIdRef.current, role, text }]);
  };

  const stopListening = () => {
    const recognizer = recognitionRef.current;
    recognitionRef.current = null;
    if (recognizer) {
      recognizer.onresult = null;
      recognizer.onend = null;
      recognizer.onerror = null;
      try {
        recognizer.stop();
      } catch {
        // The recognizer may already have stopped after delivering a final result.
      }
    }
  };

  const speak = (text: string, after?: () => void) => {
    stopListening();
    addMessage('assistant', text);
    setPhase('speaking');
    const synth = window.speechSynthesis;
    if (!synth) {
      setPhase('error');
      setErrorMsg('এই ব্রাউজারে বাংলা কথা শোনানোর সুবিধা নেই।');
      return;
    }

    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'bn-BD';
    const bengaliVoice = synth
      .getVoices()
      .find((voice) => /^bn-(BD|IN)$/i.test(voice.lang));
    if (bengaliVoice) utterance.voice = bengaliVoice;
    utterance.onend = () => after?.();
    utterance.onerror = () => {
      setPhase('error');
      setErrorMsg('বাংলা উত্তর শোনানো যায়নি।');
      after?.();
    };
    synth.speak(utterance);
  };

  const closeConversation = () => {
    activeRef.current = false;
    stopListening();
    window.speechSynthesis?.cancel();
    setModalOpen(false);
    setPhase('idle');
  };

  const saveEntry = async (entry: ParsedVoiceSale) => {
    setPhase('saving');
    try {
      if (entry.entryKind === 'sale') {
        const operator = operators.find(
          (item) => item.name.toLowerCase() === entry.operator.toLowerCase(),
        );
        if (!operator) throw new Error('অপারেটরটি তালিকায় পাওয়া যায়নি।');
        const commission = calculateRowCommission(
          entry.tickets,
          operator.name,
          entry.coachNumber,
          operators,
          overrides,
        );
        await onConfirmSave({
          businessDate,
          entryDate: formatEntryTimestamp(new Date()),
          operator: operator.name,
          coachNumber: entry.coachNumber,
          travelDate: entry.travelDate || businessDate,
          fromPlace: entry.fromPlace,
          toPlace: entry.toPlace,
          tickets: entry.tickets,
          totalTaka: entry.totalTaka,
          cashReceived: entry.cashReceived,
          due: entry.due,
          commission,
        });
      } else if (entry.entryKind === 'expense') {
        if (!onSaveExpense) throw new Error('খরচের হিসাব সেভ করা যাচ্ছে না।');
        const entryType: ExpenseEntryType = entry.expenseType ?? 'expense';
        await onSaveExpense({
          businessDate,
          entryType,
          personName: entry.personName ?? '',
          reason:
            entry.reason?.trim() ||
            (entry.personName ? `${entryType} - ${entry.personName}` : ''),
          amount: entry.amount ?? 0,
        });
      } else {
        if (!onSaveBikash) throw new Error('বিকাশের হিসাব সেভ করা যাচ্ছে না।');
        await onSaveBikash({
          businessDate,
          entryTime: formatEntryTimestamp(new Date()),
          note: entry.bikashNote ?? '',
          amount: entry.amount ?? 0,
        });
      }

      onAutoSavedSection?.(entry.entryKind ?? hintKind);
      setSavedNotice('হিসাবটি সেভ হয়েছে।');
      setPhase('confirmed');
      draftRef.current = null;
      pendingFieldRef.current = null;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'হিসাব সেভ করা যায়নি।';
      setErrorMsg(message);
      setPhase('error');
      speak(`হিসাব সেভ করা যায়নি। ${message}`, () => setPhase('error'));
    }
  };

  const handleTranscript = (text: string) => {
    const transcript = text.trim();
    if (!transcript) {
      speak('আমি বুঝতে পারিনি, দয়া করে আবার বলুন।', () => startListeningRef.current());
      return;
    }
    addMessage('user', transcript);

    const previous = draftRef.current;
    const contextKind = previous?.entry.entryKind ?? hintKind;
    const parsed = fallbackParseVoiceTranscript(
      transcript,
      businessDate,
      operators,
      places,
      contextKind,
    );
    const kind = getIntent(transcript, parsed, previous, hintKind);
    if (!kind) {
      speak('আমি বুঝতে পারিনি, দয়া করে আবার বলুন।', () => startListeningRef.current());
      return;
    }

    const merged = mergeEntry(previous, parsed, kind, transcript, pendingFieldRef.current);
    merged.entry.entryKind = kind;
    draftRef.current = merged;
    setDraftPreview(merged.entry);
    setErrorMsg('');

    const missing = getMissingField(merged);
    if (missing) {
      if (previous && missing === pendingFieldRef.current) {
        speak('আমি বুঝতে পারিনি, দয়া করে আবার বলুন।', () => startListeningRef.current());
        return;
      }
      pendingFieldRef.current = missing;
      speak(questionFor(missing), () => startListeningRef.current());
      return;
    }

    pendingFieldRef.current = null;
    const operator = operators.find(
      (item) => item.name.toLowerCase() === merged.entry.operator.toLowerCase(),
    );
    const commission =
      kind === 'sale' && operator
        ? calculateRowCommission(
            merged.entry.tickets,
            operator.name,
            merged.entry.coachNumber,
            operators,
            overrides,
          )
        : 0;
    const summary = summaryFor(merged.entry, commission);
    speak(summary, () => void saveEntry(merged.entry));
  };
  handleTranscriptRef.current = handleTranscript;

  const startListening = () => {
    if (!activeRef.current) return;
    const SpeechRecognition =
      (window as SpeechRecognitionWindow).SpeechRecognition ??
      (window as SpeechRecognitionWindow).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setPhase('error');
      setErrorMsg('এই ব্রাউজারে বাংলা কথা শোনার সুবিধা নেই। Chrome ব্যবহার করুন।');
      speak('এই ব্রাউজারে বাংলা কথা শোনার সুবিধা নেই। Chrome ব্যবহার করুন।', () =>
        setPhase('error'),
      );
      return;
    }

    stopListening();
    const recognizer = new SpeechRecognition();
    recognitionRef.current = recognizer;
    recognizer.lang = 'bn-BD';
    recognizer.continuous = false;
    recognizer.interimResults = true;
    recognizer.onresult = (event) => {
      let transcript = '';
      for (let index = event.results.length - 1; index >= 0; index -= 1) {
        const result = event.results[index];
        if (result.isFinal) {
          transcript = result[0]?.transcript ?? '';
          break;
        }
      }
      if (transcript) {
        handleTranscriptRef.current(transcript);
      }
    };
    recognizer.onerror = (event) => {
      recognitionRef.current = null;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        activeRef.current = false;
        setPhase('error');
        setErrorMsg('মাইক্রোফোন ব্যবহারের অনুমতি দিন, তারপর আবার চেষ্টা করুন।');
        speak('মাইক্রোফোন ব্যবহারের অনুমতি দিন, তারপর আবার চেষ্টা করুন।', () =>
          setPhase('error'),
        );
      } else if (event.error === 'aborted') {
        activeRef.current = false;
      } else if (event.error !== 'no-speech') {
        activeRef.current = false;
        setPhase('error');
        setErrorMsg('কথা শোনা যায়নি। আবার চেষ্টা করুন।');
      }
    };
    recognizer.onend = () => {
      if (recognitionRef.current === recognizer) recognitionRef.current = null;
      if (activeRef.current && !window.speechSynthesis?.speaking) {
        window.setTimeout(() => startListeningRef.current(), 250);
      }
    };
    setPhase('listening');
    try {
      recognizer.start();
    } catch {
      recognitionRef.current = null;
      setPhase('error');
      setErrorMsg('মাইক্রোফোন চালু করা যায়নি। আবার চেষ্টা করুন।');
    }
  };
  startListeningRef.current = startListening;

  const startConversation = () => {
    setModalOpen(true);
    setMessages([]);
    setDraftPreview(null);
    setSavedNotice('');
    setErrorMsg('');
    setTypedText('');
    draftRef.current = null;
    pendingFieldRef.current = null;
    activeRef.current = true;
    startListeningRef.current();
  };

  useEffect(
    () => () => {
      activeRef.current = false;
      stopListening();
      window.speechSynthesis?.cancel();
    },
    [],
  );

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragState.current = {
      dragging: true,
      moved: false,
      startX: event.clientX,
      startY: event.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragState.current.dragging) return;
    const dx = event.clientX - dragState.current.startX;
    const dy = event.clientY - dragState.current.startY;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) dragState.current.moved = true;
    setPos({
      x: Math.min(Math.max(12, dragState.current.origX + dx), Math.max(12, window.innerWidth - 70)),
      y: Math.min(
        Math.max(64, dragState.current.origY + dy),
        Math.max(64, window.innerHeight - (window.innerWidth < 768 ? 142 : 76)),
      ),
    });
  };
  const onPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.releasePointerCapture(event.pointerId);
    const moved = dragState.current.moved;
    dragState.current.dragging = false;
    if (!moved) startConversation();
  };

  const handleManualQuickSend = (event: React.FormEvent) => {
    event.preventDefault();
    const text = typedText.trim();
    if (!text) return;
    setTypedText('');
    handleTranscript(text);
  };

  const active = phase === 'listening' || phase === 'speaking';
  const previewAmount =
    draftPreview?.entryKind === 'sale'
      ? draftPreview.totalTaka
      : (draftPreview?.amount ?? 0);

  return (
    <>
      <button
        type="button"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{ left: pos.x, top: pos.y, touchAction: 'none' }}
        title="বাংলা ভয়েস অ্যাসিস্ট্যান্ট (ট্যাপ করে কথা বলুন)"
        aria-label="Open Bengali Voice Assistant"
        className={`fixed z-40 w-14 h-14 rounded-full text-white shadow-xl border-2 border-amber-300 flex items-center justify-center cursor-grab active:cursor-grabbing select-none transition-colors ${
          modalOpen && active ? 'bg-red-600 animate-pulse' : 'bg-emerald-700 hover:bg-emerald-800'
        }`}
      >
        <Mic className="w-6 h-6" />
      </button>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-sm flex items-end md:items-center justify-center md:p-4">
          <div className="bg-slate-900 text-white border-t md:border border-amber-400/50 rounded-t-3xl md:rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden max-h-[92vh] flex flex-col">
            <div className="md:hidden pt-2.5 pb-1 flex justify-center counter-header-gradient">
              <div className="w-12 h-1.5 rounded-full bg-amber-200/70" />
            </div>
            <div className="px-4 py-3 counter-header-gradient border-b border-amber-400/50 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <Sparkles className="w-5 h-5 text-amber-300 shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-base font-extrabold text-amber-100 truncate">
                    বাংলা ভয়েস অ্যাসিস্ট্যান্ট
                  </h2>
                  <p className="text-[11px] text-amber-200/90 truncate">
                    টিকিট, খরচ, ব্যক্তি ও বিকাশের হিসাব
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeConversation}
                aria-label="Close voice assistant"
                className="min-w-[42px] min-h-[42px] flex items-center justify-center text-white/90 hover:text-white rounded-full cursor-pointer"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <div className="px-4 pt-6 pb-4 flex flex-col items-center justify-center counter-voice-panel-gradient shrink-0">
              <div className="relative flex items-center justify-center w-36 h-36">
                {active && (
                  <>
                    <div
                      className={`absolute inset-0 rounded-full transition-transform duration-150 ${
                        phase === 'speaking'
                          ? 'bg-amber-400/20 border border-amber-300/40'
                          : 'bg-emerald-400/20 border border-emerald-300/40'
                      }`}
                    />
                    <div
                      className={`absolute inset-3 rounded-full ${
                        phase === 'speaking' ? 'bg-amber-400/25' : 'bg-emerald-400/25'
                      }`}
                    />
                  </>
                )}
                <div
                  className={`relative z-10 w-24 h-24 rounded-full flex items-center justify-center shadow-2xl border-2 transition-all duration-200 ${
                    phase === 'confirmed'
                      ? 'bg-emerald-600 border-emerald-200'
                      : phase === 'speaking'
                        ? 'counter-speaking-orb-gradient border-amber-200'
                        : phase === 'listening'
                          ? 'counter-listening-orb-gradient border-emerald-200'
                          : phase === 'error'
                            ? 'bg-red-700 border-red-300'
                            : 'bg-slate-800 border-amber-400/60'
                  }`}
                >
                  {phase === 'saving' ? (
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
              <div className="mt-3 h-6 flex items-center justify-center gap-1.5">
                {[6, 10, 14, 11, 7, 12, 8].map((height, index) => (
                  <span
                    key={index}
                    className={`w-1.5 rounded-full ${
                      phase === 'speaking'
                        ? 'bg-amber-400'
                        : phase === 'listening'
                          ? 'bg-emerald-400'
                          : 'bg-slate-600'
                    }`}
                    style={{ height: `${active ? height : 5}px` }}
                  />
                ))}
              </div>
              <p className="mt-2 text-sm font-bold text-amber-100 text-center">
                {phase === 'listening' && 'বলুন — আমি শুনছি...'}
                {phase === 'speaking' && 'অ্যাসিস্ট্যান্ট বাংলায় উত্তর দিচ্ছে...'}
                {phase === 'saving' && 'আপনার হিসাব সেভ করা হচ্ছে...'}
                {phase === 'confirmed' && 'কনফার্ম ও সেভ সম্পন্ন হয়েছে!'}
                {phase === 'error' && 'আবার চেষ্টা করুন'}
                {phase === 'idle' && 'মাইক্রোফোন চালু করতে ট্যাপ করুন'}
              </p>
            </div>

            <div
              ref={chatScrollRef}
              className="px-4 py-3 space-y-3 overflow-y-auto flex-1 bg-slate-950/90 border-t border-slate-800"
            >
              {messages.length === 0 && !errorMsg && (
                <div className="text-center py-4 text-xs text-slate-400">
                  যেমন বলুন: &ldquo;এনা ৭৯২ ঢাকা থেকে ফেনী ২টা টিকিট, মোট ১২০০ টাকা, নগদ ১০০০ টাকা&rdquo;,
                  &ldquo;চা ৮০ টাকা খরচ&rdquo;, অথবা &ldquo;বিকাশে ৫০০ টাকা&rdquo;।
                </div>
              )}
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] px-3.5 py-2 rounded-2xl text-sm leading-relaxed ${
                      message.role === 'user'
                        ? 'bg-emerald-700 text-white rounded-br-sm'
                        : 'bg-slate-800 border border-amber-400/30 text-amber-50 rounded-bl-sm'
                    }`}
                  >
                    <div className="text-[10px] font-bold opacity-75 mb-0.5">
                      {message.role === 'user' ? 'আপনি' : 'অ্যাসিস্ট্যান্ট'}
                    </div>
                    <div>{message.text}</div>
                  </div>
                </div>
              ))}
              {savedNotice && (
                <div className="p-3 bg-emerald-900/70 border border-emerald-400 rounded-xl flex items-center gap-2 text-sm font-bold text-emerald-100">
                  <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
                  <span>{savedNotice}</span>
                </div>
              )}
              {draftPreview && (
                <div className="p-3 bg-slate-900 border border-slate-700 rounded-xl space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-amber-300">
                      {draftPreview.entryKind === 'sale'
                        ? 'টিকিট সেল'
                        : draftPreview.entryKind === 'bikash'
                          ? 'বিকাশ হিসাব'
                          : 'খরচ / ব্যক্তি হিসাব'}
                    </span>
                    <span className="font-mono-num text-emerald-300 font-bold">
                      ৳{formatTaka(previewAmount)}
                    </span>
                  </div>
                  {draftPreview.entryKind === 'sale' && (
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-slate-200">
                      <div>অপারেটর: <strong>{draftPreview.operator || '—'}</strong></div>
                      <div>কোচ: <strong>{draftPreview.coachNumber || '—'}</strong></div>
                      <div>তারিখ: <strong>{formatDisplayDate(draftPreview.travelDate)}</strong></div>
                      <div>টিকিট: <strong>{draftPreview.tickets || '—'}</strong></div>
                      <div className="col-span-2">
                        রুট: <strong>{draftPreview.fromPlace || '—'} → {draftPreview.toPlace || '—'}</strong>
                      </div>
                      <div>নগদ: <strong>৳{formatTaka(draftPreview.cashReceived)}</strong></div>
                    </div>
                  )}
                  {draftPreview.entryKind === 'expense' && (
                    <div className="text-slate-200">
                      {draftPreview.personName && <div>ব্যক্তি: <strong>{draftPreview.personName}</strong></div>}
                      <div>বিবরণ: <strong>{draftPreview.reason || '—'}</strong></div>
                    </div>
                  )}
                  {draftPreview.entryKind === 'bikash' && (
                    <div className="text-slate-200">নোট: <strong>{draftPreview.bikashNote || '—'}</strong></div>
                  )}
                </div>
              )}
              {errorMsg && (
                <div className="p-3 bg-red-950/70 border border-red-400/60 rounded-xl text-xs text-red-100">
                  {errorMsg}
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-900 border-t border-slate-800 space-y-2.5 shrink-0">
              <form onSubmit={handleManualQuickSend} className="flex gap-2">
                <input
                  type="text"
                  value={typedText}
                  onChange={(event) => setTypedText(event.target.value)}
                  placeholder="লিখেও হিসাব দিতে পারেন..."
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
                    onClick={startConversation}
                    className="flex-1 min-h-[46px] px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold rounded-xl flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Mic className="w-4 h-4" />
                    আবার চেষ্টা করুন
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={closeConversation}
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
