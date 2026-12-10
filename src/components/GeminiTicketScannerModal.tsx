import React, { useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, X } from 'lucide-react';
import { parseDmyToYyyyMmDd } from '../lib/businessDay';
import {
  getMissingTicketFields,
  type TicketScanValues,
} from '../lib/ticketScan';
import type { BusOperator } from '../types/ledger';

interface GeminiTicketScannerModalProps {
  open: boolean;
  operators: BusOperator[];
  onClose: () => void;
  onAutoAdd: (values: TicketScanValues) => Promise<void>;
  onFallback: () => void;
}

interface GeminiTicketResult {
  company: string;
  passenger_name: string;
  phone: string;
  coach_number: string;
  journey_date: string;
  destination: string;
  ticket_count: string;
  total_fare: string;
  due: string;
}

const GEMINI_API_KEY_STORAGE = 'counterHisabGeminiApiKey';
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_PROMPT = 'Read the whole bus ticket photo, including Bengali text and any handwritten red number. Check the company logo and English words. Return JSON only with exactly these fields: company, passenger_name, phone, coach_number, journey_date, destination, ticket_count, total_fare, due. Use empty strings for unreadable fields. Use due as an empty string only when no Due is written; use "unclear" if Due is written but its number cannot be read. Use numbers for ticket_count, total_fare, and due when legible.';

const TICKET_RESULT_FIELDS = [
  'company',
  'passenger_name',
  'phone',
  'coach_number',
  'journey_date',
  'destination',
  'ticket_count',
  'total_fare',
  'due',
];

const months: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const normalizeDigits = (value: string): string => value
  .replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
  .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)));

const parseTicketDate = (value: string): string => {
  const clean = normalizeDigits(value.trim());
  const parsed = parseDmyToYyyyMmDd(clean);
  if (parsed) return parsed;
  const monthDate = /^(\d{1,2})[\s-]+([a-z]+)[,\s-]+(\d{2,4})$/i.exec(clean);
  if (!monthDate) return '';
  const month = months[monthDate[2].toLowerCase()];
  if (!month) return '';
  const year = monthDate[3].length === 2 ? `20${monthDate[3]}` : monthDate[3];
  return parseDmyToYyyyMmDd(`${monthDate[1]}/${month}/${year}`) || '';
};

const normalizeNumber = (value: string | number, integer = false): string => {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const clean = normalizeDigits(String(value)).replace(/,/g, '').trim();
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return '';
  const number = Number(clean);
  if (!Number.isFinite(number) || number < 0 || (integer && Math.floor(number) !== number)) return '';
  return String(number);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseGeminiResponse = (value: unknown): GeminiTicketResult => {
  if (!isRecord(value) || !Array.isArray(value.candidates)) {
    throw new Error('Gemini returned no ticket details.');
  }
  const firstCandidate = value.candidates[0];
  if (!isRecord(firstCandidate) || !isRecord(firstCandidate.content)) {
    throw new Error('Gemini returned no ticket details.');
  }
  const parts = firstCandidate.content.parts;
  if (!Array.isArray(parts)) throw new Error('Gemini returned no ticket details.');
  const responseText = parts
    .filter((part): part is Record<string, unknown> => isRecord(part))
    .map((part) => typeof part.text === 'string' ? part.text : '')
    .join('')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(responseText);
  } catch (_error) {
    throw new Error('Gemini returned invalid ticket data.');
  }
  if (!isRecord(parsed)) throw new Error('Gemini returned invalid ticket data.');
  const keys = Object.keys(parsed).sort();
  const expectedKeys = TICKET_RESULT_FIELDS.slice().sort();
  if (
    keys.length !== expectedKeys.length ||
    !expectedKeys.every((key, index) => keys[index] === key)
  ) throw new Error('Gemini returned invalid ticket fields.');

  const textField = (field: string): string =>
    typeof parsed[field] === 'string' ? (parsed[field] as string).trim() : '';
  const count = normalizeNumber(
    typeof parsed.ticket_count === 'string' || typeof parsed.ticket_count === 'number'
      ? parsed.ticket_count
      : '',
    true,
  );
  const fare = normalizeNumber(
    typeof parsed.total_fare === 'string' || typeof parsed.total_fare === 'number'
      ? parsed.total_fare
      : '',
  );
  let due = '';
  if (parsed.due === 'unclear') {
    due = 'unclear';
  } else if (parsed.due !== '' && parsed.due !== null && parsed.due !== undefined) {
    due = normalizeNumber(
      typeof parsed.due === 'string' || typeof parsed.due === 'number' ? parsed.due : '',
    ) || 'unclear';
  }
  if (due !== '' && due !== 'unclear' && fare !== '' && Number(due) > Number(fare)) {
    due = 'unclear';
  }

  return {
    company: textField('company'),
    passenger_name: textField('passenger_name'),
    phone: textField('phone'),
    coach_number: textField('coach_number'),
    journey_date: textField('journey_date'),
    destination: textField('destination'),
    ticket_count: count && Number(count) > 0 ? count : '',
    total_fare: fare,
    due,
  };
};

const normalizeCompany = (company: string, operators: BusOperator[]): string => {
  const normalized = company.trim().toLowerCase().replace(/[^a-z]+/g, ' ');
  let expected = '';
  if (normalized === 'lal sabuj' || normalized === 'lal sabuj paribahan') {
    expected = 'lal sabuj';
  } else if (normalized === 'ena' || normalized === 'ena transport') {
    expected = 'ena';
  } else if (normalized === 'imperial' || normalized === 'imperial express') {
    expected = 'imperial';
  }
  if (!expected) return '';
  const operator = operators.find((item) =>
    item.name.trim().toLowerCase().replace(/[^a-z]+/g, ' ').indexOf(expected) === 0,
  );
  return operator ? operator.name : '';
};

const makeTicketValues = (
  result: GeminiTicketResult,
  operators: BusOperator[],
): TicketScanValues => {
  const tickets = normalizeNumber(result.ticket_count, true);
  const totalTaka = normalizeNumber(result.total_fare);
  const date = parseTicketDate(result.journey_date);
  const rawDue = result.due === 'unclear' ? 'unclear' : normalizeNumber(result.due);
  const dueUnclear = rawDue === 'unclear' ||
    (result.due !== '' && rawDue === '') ||
    (rawDue !== '' && totalTaka !== '' && Number(rawDue) > Number(totalTaka));
  const due = dueUnclear ? '' : rawDue;
  const cashReceived = due !== '' && totalTaka !== ''
    ? String(Math.max(0, Number(totalTaka) - Number(due)))
    : '';

  return {
    operator: normalizeCompany(result.company, operators),
    operatorWarning: '',
    fareWarning: '',
    fareMatchesSeatTotal: true,
    doubtfulFields: [],
    coachNumber: result.coach_number.trim(),
    passengerName: result.passenger_name.trim(),
    phoneNumber: normalizeDigits(result.phone).replace(/\D/g, ''),
    travelDate: date,
    dateNeedsConfirmation: !date,
    dueUnclear,
    toPlace: result.destination.trim(),
    tickets: tickets && Number(tickets) > 0 ? tickets : '',
    totalTaka,
    cashReceived,
    due,
    paymentMode: due !== '' ? 'due' : '',
  };
};

const getMissingFields = (values: TicketScanValues): Array<keyof TicketScanValues> => {
  const missing = getMissingTicketFields(values);
  if (!values.tickets || !Number.isInteger(Number(values.tickets)) || Number(values.tickets) <= 0) {
    missing.push('tickets');
  }
  if (!values.totalTaka || !Number.isFinite(Number(values.totalTaka)) || Number(values.totalTaka) < 0) {
    missing.push('totalTaka');
  }
  return Array.from(new Set(missing));
};

const getAudioConstructor = (): typeof AudioContext | undefined =>
  window.AudioContext ||
  (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

let geminiAudio: AudioContext | null = null;

export const primeGeminiScanAudio = (): void => {
  if (window.localStorage.getItem('ticketScanSound') === 'off') return;
  const AudioConstructor = getAudioConstructor();
  if (!AudioConstructor) return;
  if (!geminiAudio || geminiAudio.state === 'closed') geminiAudio = new AudioConstructor();
  void geminiAudio.resume().catch((error: unknown) => {
    console.error('Could not enable Gemini scan audio:', error);
  });
};

const playGeminiSound = async (success: boolean): Promise<void> => {
  if (window.localStorage.getItem('ticketScanSound') === 'off') return;
  primeGeminiScanAudio();
  if (!geminiAudio) return;
  const audio = geminiAudio;
  await audio.resume();
  const playTone = (frequency: number, start: number, duration: number) => {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.12, audio.currentTime + start);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + start + duration);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(audio.currentTime + start);
    oscillator.stop(audio.currentTime + start + duration);
  };
  if (success) {
    playTone(880, 0, 0.13);
  } else {
    playTone(300, 0, 0.18);
    playTone(220, 0.23, 0.2);
  }
};

const compressImage = (source: HTMLVideoElement | HTMLImageElement): string => {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!width || !height) throw new Error('The ticket photo is not ready.');
  const scale = Math.min(1, 1000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not prepare the photo.');
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
  return dataUrl.substring(dataUrl.indexOf(',') + 1);
};

const requestGemini = async (image: string): Promise<GeminiTicketResult> => {
  let key = '';
  try {
    key = window.localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
  } catch (_error) {
    throw new Error('Could not read the Gemini key from this browser.');
  }
  if (!key) throw new Error('Add Gemini key in Settings');

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 60000);
  let response: Response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(key)}`,
      {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { text: GEMINI_PROMPT },
              { inline_data: { mime_type: 'image/jpeg', data: image } },
            ],
          }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      },
    );
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Gemini request timed out.');
    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
  if (!response.ok) {
    if (response.status === 429) throw new Error('Gemini daily limit reached.');
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new Error('Gemini key is invalid. Check Settings.');
    }
    throw new Error('Gemini could not read this ticket.');
  }
  return parseGeminiResponse(await response.json());
};

export const GeminiTicketScannerModal: React.FC<GeminiTicketScannerModalProps> = ({
  open,
  operators,
  onClose,
  onAutoAdd,
  onFallback,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const addStartedRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [cameraReady, setCameraReady] = useState(false);
  const [reading, setReading] = useState(false);
  const [scanError, setScanError] = useState('');
  const [form, setForm] = useState<TicketScanValues | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(
    () => window.localStorage.getItem('ticketScanSound') !== 'off',
  );

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setCameraError('');
    setCameraReady(false);
    setScanError('');
    setForm(null);
    setReading(false);
    addStartedRef.current = false;
    primeGeminiScanAudio();

    let savedKey = '';
    try {
      savedKey = window.localStorage.getItem(GEMINI_API_KEY_STORAGE) || '';
    } catch (_error) {
      setScanError('Add Gemini key in Settings');
    }
    if (!savedKey) {
      setScanError('Add Gemini key in Settings');
      void playGeminiSound(false).catch((error: unknown) => {
        console.error('Could not play Gemini failure sound:', error);
      });
      fallbackTimerRef.current = window.setTimeout(() => {
        fallbackTimerRef.current = null;
        onFallback();
      }, 1000);
      return () => {
        active = false;
        if (fallbackTimerRef.current !== null) {
          window.clearTimeout(fallbackTimerRef.current);
          fallbackTimerRef.current = null;
        }
        stopCamera();
      };
    }

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('Camera is unavailable. Choose a ticket photo instead.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (active) setCameraReady(true);
        }
      } catch (_error) {
        if (active) {
          setCameraReady(false);
          setCameraError('Camera could not start. Choose a ticket photo instead.');
        }
      }
    };

    void startCamera();
    return () => {
      active = false;
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      stopCamera();
    };
  }, [open]);

  const fallbackToNormalScanner = (message: string) => {
    setScanError(message || 'Gemini failed.');
    void playGeminiSound(false).catch((error: unknown) => {
      console.error('Could not play Gemini failure sound:', error);
    });
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
    }
    fallbackTimerRef.current = window.setTimeout(() => {
      fallbackTimerRef.current = null;
      onFallback();
    }, 1000);
  };

  const scanImage = async (image: string) => {
    if (reading) return;
    setReading(true);
    setScanError('');
    stopCamera();
    try {
      const result = await requestGemini(image);
      const values = makeTicketValues(result, operators);
      setForm(values);
      if (getMissingFields(values).length > 0) {
        void playGeminiSound(false).catch((error: unknown) => {
          console.error('Could not play Gemini missing-fields sound:', error);
        });
      }
    } catch (error) {
      const message = error instanceof TypeError
        ? 'No internet connection. Switched to Scan ticket.'
        : error instanceof Error
          ? error.message
          : 'Gemini could not read this ticket.';
      fallbackToNormalScanner(message);
    } finally {
      setReading(false);
    }
  };

  const capturePhoto = () => {
    if (!videoRef.current) return;
    try {
      void scanImage(compressImage(videoRef.current));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The ticket photo could not be prepared.';
      fallbackToNormalScanner(message);
    }
  };

  const choosePhoto = (file: File | undefined) => {
    if (!file || reading) return;
    if (!/^image\//i.test(file.type)) {
      fallbackToNormalScanner('The selected file is not an image.');
      return;
    }
    const image = new Image();
    image.onload = () => {
      try {
        void scanImage(compressImage(image));
      } catch (error) {
        const message = error instanceof Error ? error.message : 'The ticket photo could not be prepared.';
        fallbackToNormalScanner(message);
      }
    };
    image.onerror = () => fallbackToNormalScanner('The selected ticket photo could not be opened.');
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') image.src = reader.result;
      else fallbackToNormalScanner('The selected ticket photo could not be opened.');
    };
    reader.onerror = () => fallbackToNormalScanner('The selected ticket photo could not be opened.');
    reader.readAsDataURL(file);
    if (fileRef.current) fileRef.current.value = '';
  };

  const updateForm = (field: keyof TicketScanValues, value: string) => {
    setForm((current) => {
      if (!current) return current;
      const next = { ...current, [field]: value };
      if (field === 'phoneNumber') {
        next.phoneNumber = normalizeDigits(value).replace(/\D/g, '');
      } else if (field === 'travelDate') {
        const parsed = parseTicketDate(value);
        next.travelDate = parsed || value;
        next.dateNeedsConfirmation = !parsed;
      } else if (field === 'tickets') {
        next.tickets = normalizeNumber(value, true) || value;
      } else if (field === 'totalTaka') {
        next.totalTaka = normalizeNumber(value) || value;
        const total = Number(next.totalTaka);
        if (next.paymentMode === 'due' && next.due !== '' && Number.isFinite(total)) {
          next.cashReceived = String(Math.max(0, total - Number(next.due)));
        } else if (next.paymentMode === 'paid' && next.cashReceived !== '' && Number.isFinite(total)) {
          next.due = String(Math.max(0, total - Number(next.cashReceived)));
        }
      } else if (field === 'due') {
        const due = normalizeNumber(value);
        next.due = due || value;
        if (!due) {
          next.dueUnclear = true;
          next.cashReceived = '';
          next.paymentMode = '';
        } else {
          next.dueUnclear = false;
          next.paymentMode = 'due';
          if (next.totalTaka !== '') {
            next.cashReceived = String(Math.max(0, Number(next.totalTaka) - Number(due)));
          }
        }
      } else if (field === 'cashReceived') {
        const cash = normalizeNumber(value);
        next.cashReceived = cash || value;
        if (!cash) {
          next.dueUnclear = true;
          next.due = '';
          next.paymentMode = '';
        } else if (next.totalTaka !== '') {
          next.due = String(Math.max(0, Number(next.totalTaka) - Number(cash)));
          next.dueUnclear = false;
          next.paymentMode = 'paid';
        }
      }
      return next;
    });
  };

  const missingFields = form ? getMissingFields(form) : [];

  useEffect(() => {
    if (!open || !form || reading || missingFields.length > 0 || addStartedRef.current) return;
    addStartedRef.current = true;
    const values: TicketScanValues = {
      ...form,
      passengerName: form.passengerName.trim(),
      phoneNumber: normalizeDigits(form.phoneNumber).replace(/\D/g, ''),
      coachNumber: form.coachNumber.trim(),
      toPlace: form.toPlace.trim(),
      cashReceived: form.cashReceived.trim(),
      due: form.due.trim(),
    };
    void onAutoAdd(values).then(async () => {
      if (soundEnabled) {
        await playGeminiSound(true);
        if (
          typeof window.speechSynthesis !== 'undefined' &&
          typeof window.SpeechSynthesisUtterance === 'function'
        ) {
          window.speechSynthesis.speak(new window.SpeechSynthesisUtterance(
            `Entry done. ${values.passengerName}. ${values.totalTaka} taka.`,
          ));
        }
      }
      onClose();
    }).catch((error: unknown) => {
      addStartedRef.current = false;
      setScanError(error instanceof Error ? `Could not add this entry. ${error.message}` : 'Could not add this entry.');
    });
  }, [form, missingFields.length, onAutoAdd, onClose, open, reading, soundEnabled]);

  if (!open) return null;

  const fieldLabels: Partial<Record<keyof TicketScanValues, string>> = {
    operator: 'Operator',
    passengerName: 'Passenger name',
    phoneNumber: 'Phone number',
    coachNumber: 'Coach number',
    travelDate: 'Travel date (DD/MM/YYYY)',
    toPlace: 'Destination',
    tickets: 'Ticket count',
    totalTaka: 'Total taka',
    due: 'Due',
    cashReceived: 'Cash received',
  };

  const renderMissingField = (field: keyof TicketScanValues) => {
    const label = fieldLabels[field];
    if (!label || !form) return null;
    if (field === 'operator') {
      return (
        <label key={field} className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700">{label}</span>
          <select
            value={form.operator}
            onChange={(event) => updateForm(field, event.target.value)}
            className="w-full min-h-[44px] px-3 py-2 border border-red-400 rounded-lg bg-white"
          >
            <option value="">Select operator</option>
            {operators.map((operator) => (
              <option key={operator.id} value={operator.name}>{operator.name}</option>
            ))}
          </select>
        </label>
      );
    }
    const numeric = field === 'tickets' || field === 'totalTaka' || field === 'due' || field === 'cashReceived';
    const value = String(form[field] ?? '');
    return (
      <label key={field} className="block space-y-1">
        <span className="text-xs font-semibold text-slate-700">{label}</span>
        <input
          type="text"
          inputMode={numeric ? 'decimal' : 'text'}
          value={value}
          onChange={(event) => updateForm(field, event.target.value)}
          aria-invalid="true"
          placeholder={field === 'travelDate' ? 'DD/MM/YYYY' : ''}
          className="w-full min-h-[44px] px-3 py-2 border border-red-400 rounded-lg bg-white outline-none focus:ring-2 focus:ring-red-200"
        />
      </label>
    );
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/70 flex items-center justify-center p-3 md:p-6">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="gemini-ticket-scanner-title"
        className="w-full max-w-xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 py-3 bg-indigo-700 text-white">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5" />
            <h2 id="gemini-ticket-scanner-title" className="font-bold">Scan by Gemini</h2>
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setSoundEnabled(enabled);
                  window.localStorage.setItem('ticketScanSound', enabled ? 'on' : 'off');
                  if (enabled) primeGeminiScanAudio();
                }}
              />
              Sound
            </label>
            <button type="button" onClick={onClose} aria-label="Close Gemini scanner" className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-indigo-600">
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {!form ? (
          <div className="p-4 space-y-4">
            <p className="text-sm text-slate-600">Keep the whole ticket in view, then capture it for Gemini to read.</p>
            <div className="relative overflow-hidden rounded-xl bg-black aspect-[4/5] max-h-[58vh]">
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-contain" />
            </div>
            {cameraError && <p role="status" className="p-3 text-sm text-amber-900 bg-amber-100 rounded-lg">{cameraError}</p>}
            {scanError && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 rounded-lg">{scanError}</p>}
            {reading && <p role="status" className="text-center text-sm text-slate-700">Reading ticket with Gemini…</p>}
            <button
              type="button"
              onClick={capturePhoto}
              disabled={reading || !cameraReady}
              className="w-full min-h-[56px] flex items-center justify-center rounded-xl bg-indigo-700 text-white text-lg font-bold hover:bg-indigo-800 disabled:opacity-60"
            >
              {reading ? 'Reading…' : 'Capture & scan'}
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={reading}
              className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl border border-indigo-700 bg-white text-indigo-800 font-bold hover:bg-indigo-50 disabled:opacity-60"
            >
              <ImagePlus className="w-5 h-5" />
              Choose ticket photo
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={(event) => choosePhoto(event.target.files?.[0])}
              className="sr-only"
              aria-label="Choose ticket photo"
            />
            <button type="button" onClick={onClose} className="w-full min-h-[44px] text-sm font-semibold text-slate-700 border border-slate-300 rounded-lg">
              Close
            </button>
          </div>
        ) : (
          <div className="p-4 space-y-4">
            <p className="text-sm font-semibold text-slate-800">Fill only the details Gemini could not read.</p>
            {scanError && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 rounded-lg">{scanError}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {missingFields.map((field) => renderMissingField(field))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
