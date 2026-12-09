import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Worker } from 'tesseract.js';
import { Camera, ImagePlus, ScanLine, X } from 'lucide-react';
import type { RouteFares, TicketSale } from '../types/ledger';
import {
  detectLogoOperator,
  extractTicketValues,
  SUPPORTED_OPERATORS,
  type TicketScanValues,
} from '../lib/ticketScan';

interface TicketScannerModalProps {
  open: boolean;
  sales: TicketSale[];
  routeFares: RouteFares;
  onClose: () => void;
  onConfirm: (values: TicketScanValues) => void;
}

const prepareCanvas = (source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): HTMLCanvasElement => {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  const scale = Math.min(2, 2200 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not prepare the ticket image.');
  context.drawImage(source, 0, 0, canvas.width, canvas.height);

  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const contrast = 1.35;
  for (let index = 0; index < image.data.length; index += 4) {
    const gray = image.data[index] * 0.299 + image.data[index + 1] * 0.587 + image.data[index + 2] * 0.114;
    const adjusted = Math.max(0, Math.min(255, (gray - 128) * contrast + 128));
    image.data[index] = adjusted;
    image.data[index + 1] = adjusted;
    image.data[index + 2] = adjusted;
  }
  context.putImageData(image, 0, 0);
  return canvas;
};

const cropLogoArea = (source: HTMLCanvasElement): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = Math.max(1, Math.round(source.height * 0.28));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not prepare the ticket logo area.');
  context.drawImage(source, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return canvas;
};

const playScanSound = async (audio: AudioContext, success: boolean): Promise<void> => {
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
    playTone(320, 0, 0.15);
    playTone(240, 0.2, 0.17);
  }
};

const vibrateAfterFailure = (): void => {
  navigator.vibrate?.([140, 70, 140]);
};

const cleanPhone = (value: string): string => value.replace(/\D/g, '');

export const TicketScannerModal: React.FC<TicketScannerModalProps> = ({
  open,
  sales,
  routeFares,
  onClose,
  onConfirm,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const englishWorkerRef = useRef<Worker | null>(null);
  const logoWorkerRef = useRef<Worker | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [scanError, setScanError] = useState('');
  const [reading, setReading] = useState(false);
  const [values, setValues] = useState<TicketScanValues | null>(null);
  const [form, setForm] = useState<TicketScanValues | null>(null);
  const [dueFromTicket, setDueFromTicket] = useState(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setCameraError('');
    setScanError('');
    setValues(null);
    setForm(null);

    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not available in this browser. Choose a ticket photo instead.');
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
        }
      } catch (error) {
        if (!active) return;
        stopCamera();
        const message = error instanceof Error ? error.message : 'Camera permission was denied.';
        setCameraError(`Could not open the camera (${message}). Choose a ticket photo instead.`);
      }
    };
    void startCamera();
    return () => {
      active = false;
      stopCamera();
      const english = englishWorkerRef.current;
      const logo = logoWorkerRef.current;
      const audio = audioContextRef.current;
      englishWorkerRef.current = null;
      logoWorkerRef.current = null;
      audioContextRef.current = null;
      if (english) void english.terminate().catch((error: unknown) => console.error('Could not stop English OCR worker:', error));
      if (logo) void logo.terminate().catch((error: unknown) => console.error('Could not stop logo OCR worker:', error));
      if (audio) void audio.close().catch((error: unknown) => console.error('Could not stop scan audio:', error));
    };
  }, [open, stopCamera]);

  const primeAudio = () => {
    if (typeof window.AudioContext !== 'function') return;
    if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
      audioContextRef.current = new AudioContext();
    }
    void audioContextRef.current.resume().catch((error: unknown) => console.error('Could not enable scan audio:', error));
  };

  const recognizeTicket = async (source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement) => {
    if (reading) return;
    setReading(true);
    setScanError('');
    try {
      const canvas = prepareCanvas(source);
      const { createWorker } = await import('tesseract.js');
      if (!englishWorkerRef.current) englishWorkerRef.current = await createWorker('eng');
      const ticketResult = await englishWorkerRef.current.recognize(canvas);
      const ticketText = ticketResult.data.text.trim();
      if (ticketText.length < 8) throw new Error('No readable ticket text was found.');

      const logoCanvas = cropLogoArea(canvas);
      const englishLogoResult = await englishWorkerRef.current.recognize(logoCanvas);
      let logoText = englishLogoResult.data.text;
      try {
        // Load Bangla OCR only when English cannot identify the logo.
        if (!detectLogoOperator(logoText) && !logoWorkerRef.current) {
          logoWorkerRef.current = await createWorker('ben');
        }
        if (logoWorkerRef.current) {
          const logoResult = await logoWorkerRef.current.recognize(logoCanvas);
          logoText = `${logoText}\n${logoResult.data.text}`;
        }
      } catch (error) {
        console.error('Could not read the ticket logo; continuing with ticket fields:', error);
      }
      const extracted = extractTicketValues(ticketText, logoText, routeFares);
      setValues(extracted);
      setForm(extracted);
      setDueFromTicket(extracted.paymentMode === 'due');
      if (audioContextRef.current) {
        void playScanSound(audioContextRef.current, true).catch((error: unknown) => console.error('Could not play scan success sound:', error));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not read this ticket.';
      setScanError(`Could not read the ticket. ${message} Scan again.`);
      vibrateAfterFailure();
      if (audioContextRef.current) {
        void playScanSound(audioContextRef.current, false).catch((soundError: unknown) => console.error('Could not play scan failure sound:', soundError));
      }
    } finally {
      setReading(false);
    }
  };

  const scanCurrentFrame = () => {
    primeAudio();
    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setScanError('The camera is not ready yet. Wait for the picture, then scan again.');
      vibrateAfterFailure();
      if (audioContextRef.current) {
        void playScanSound(audioContextRef.current, false).catch((error: unknown) => console.error('Could not play scan failure sound:', error));
      }
      return;
    }
    void recognizeTicket(video);
  };

  const scanGalleryImage = async (file: File | undefined) => {
    if (!file) return;
    primeAudio();
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      await recognizeTicket(image);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open the selected image.';
      setScanError(`Could not read the selected photo. ${message} Choose another photo or scan again.`);
      vibrateAfterFailure();
      if (audioContextRef.current) {
        void playScanSound(audioContextRef.current, false).catch((soundError: unknown) => console.error('Could not play scan failure sound:', soundError));
      }
    } finally {
      URL.revokeObjectURL(url);
      if (galleryRef.current) galleryRef.current.value = '';
    }
  };

  const updateForm = (key: keyof TicketScanValues, value: string) => {
    setForm((current) => {
      if (!current) return current;
      const next = { ...current, [key]: value };
      if (key === 'totalTaka') {
        const total = Number(value);
        if (Number.isFinite(total) && dueFromTicket && current.due !== '') {
          next.cashReceived = String(Math.max(0, total - Number(current.due)));
        } else if (Number.isFinite(total) && current.cashReceived !== '') {
          next.due = String(Math.max(0, total - Number(current.cashReceived)));
        }
      } else if (key === 'cashReceived') {
        const total = Number(current.totalTaka);
        if (value !== '' && Number.isFinite(total)) {
          next.due = String(Math.max(0, total - Number(value)));
        }
        setDueFromTicket(false);
        next.paymentMode = value === '' ? '' : 'paid';
      } else if (key === 'due') {
        const total = Number(current.totalTaka);
        if (value !== '' && Number.isFinite(total)) {
          next.cashReceived = String(Math.max(0, total - Number(value)));
        }
        setDueFromTicket(true);
        next.paymentMode = value === '' ? '' : 'due';
      } else if (key === 'phoneNumber') {
        next.phoneNumber = cleanPhone(value);
      } else if (key === 'travelDate') {
        next.dateNeedsConfirmation = false;
      }
      return next;
    });
  };

  if (!open) return null;

  const duplicatePnr = Boolean(form?.pnr && sales.some(
    (sale) => sale.pnr?.trim().toLowerCase() === form.pnr.trim().toLowerCase(),
  ));
  const totalMissing = !form?.totalTaka.trim() || !Number.isFinite(Number(form.totalTaka));
  const coachMissing = !form?.coachNumber.trim();
  const dateMissing = !form?.travelDate;
  const operatorMissing = !form?.operator;
  const canConfirm = Boolean(form && !totalMissing && !coachMissing && !dateMissing && !operatorMissing);
  const fieldsNotFound = form
    ? [
      ['Passenger name', form.passengerName],
      ['Phone number', form.phoneNumber],
      ['Coach number', form.coachNumber],
      ['Travel date', form.travelDate],
      ['To', form.toPlace],
      ['Tickets', form.tickets],
      ['Total taka', form.totalTaka],
      ['Cash received', form.paymentMode ? 'present' : ''],
    ].filter(([, value]) => !value).map(([label]) => label)
    : [];

  const confirmScan = () => {
    if (!form || !canConfirm) return;
    stopCamera();
    onConfirm({
      ...form,
      passengerName: form.passengerName.trim(),
      phoneNumber: cleanPhone(form.phoneNumber),
      coachNumber: form.coachNumber.trim(),
      toPlace: form.toPlace.trim(),
      pnr: form.pnr.trim(),
      cashReceived: form.cashReceived.trim(),
      due: form.due.trim(),
    });
    onClose();
  };

  const renderField = (
    key: keyof TicketScanValues,
    label: string,
    options: { required?: boolean; numeric?: boolean; invalid?: boolean; help?: string } = {},
  ) => {
    if (!form) return null;
    const value = String(form[key] ?? '');
    const invalid = options.invalid ?? (options.required && !value.trim());
    return (
      <label className="block space-y-1">
        <span className="text-xs font-semibold text-slate-700">{label}</span>
        <input
          type={options.numeric ? 'number' : 'text'}
          inputMode={options.numeric ? 'decimal' : 'text'}
          min={options.numeric ? 0 : undefined}
          value={value}
          onChange={(event) => updateForm(key, event.target.value)}
          aria-invalid={Boolean(invalid)}
          className={`w-full min-h-[44px] px-3 py-2 border rounded-lg bg-white outline-none focus:ring-2 ${
            invalid ? 'border-red-500 ring-red-200' : 'border-slate-300 focus:ring-blue-200'
          }`}
        />
        {invalid && <span className="block text-xs text-red-700">Required — fill this in to continue.</span>}
        {options.help && <span className="block text-xs text-amber-800">{options.help}</span>}
      </label>
    );
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-950/70 flex items-center justify-center p-3 md:p-6">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-scanner-title"
        className="w-full max-w-2xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-4 py-3 bg-blue-700 text-white">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5" />
            <h2 id="ticket-scanner-title" className="font-bold">Scan ticket</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close camera" className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-blue-600">
            <X className="w-5 h-5" />
            <span className="sr-only">Close camera</span>
          </button>
        </div>

        {!form ? (
          <div className="p-4 space-y-4">
            <p className="text-sm text-slate-600">Place the whole ticket inside the guide. It is read on this device only when you tap Scan.</p>
            <div className="relative overflow-hidden rounded-xl bg-black aspect-[4/5] max-h-[58vh]">
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
              <div aria-hidden="true" className="pointer-events-none absolute inset-[6%] border-4 border-white/90 rounded-md shadow-[0_0_0_999px_rgba(0,0,0,0.2)]" />
              {reading && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-white text-lg font-bold">
                  Reading...
                </div>
              )}
            </div>
            {cameraError && <p role="alert" className="p-3 text-sm text-amber-900 bg-amber-100 rounded-lg">{cameraError}</p>}
            {scanError && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 rounded-lg">{scanError}</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={scanCurrentFrame}
                disabled={reading}
                className="min-h-[58px] flex items-center justify-center gap-2 rounded-xl bg-blue-700 text-white text-lg font-bold hover:bg-blue-800 disabled:opacity-60"
              >
                <ScanLine className="w-6 h-6" />
                {reading ? 'Reading...' : scanError ? 'Scan again' : 'Scan'}
              </button>
              <button
                type="button"
                onClick={() => galleryRef.current?.click()}
                disabled={reading}
                className="min-h-[58px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-60"
              >
                <ImagePlus className="w-5 h-5" />
                Choose photo
              </button>
            </div>
            <input
              ref={galleryRef}
              type="file"
              accept="image/*"
              onChange={(event) => void scanGalleryImage(event.target.files?.[0])}
              className="sr-only"
              aria-label="Choose ticket photo"
            />
            <button type="button" onClick={onClose} className="w-full min-h-[44px] text-sm font-semibold text-slate-700 border border-slate-300 rounded-lg">
              Close camera
            </button>
          </div>
        ) : (
          <div className="p-4 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Confirm ticket details</h3>
            {form.operatorWarning && (
              <p role="alert" className="p-3 text-sm text-amber-950 bg-amber-100 border border-amber-300 rounded-lg">
                {form.operatorWarning}
              </p>
            )}
            {duplicatePnr && (
              <p role="alert" className="p-3 text-sm text-amber-950 bg-amber-100 border border-amber-300 rounded-lg">
                PNR {form.pnr} is already in this sheet. This ticket may be added again.
              </p>
            )}
            {form.dateNeedsConfirmation && (
              <p role="alert" className="p-3 text-sm text-amber-950 bg-amber-100 border border-amber-300 rounded-lg">
                The journey date is ambiguous. Select the correct journey date; issue date is ignored.
              </p>
            )}
            {fieldsNotFound.length > 0 && (
              <p className="p-3 text-sm text-slate-700 bg-slate-100 rounded-lg">
                Not found on the ticket (left blank): {fieldsNotFound.join(', ')}.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Operator</span>
                <select
                  value={form.operator}
                  onChange={(event) => updateForm('operator', event.target.value)}
                  aria-invalid={operatorMissing}
                  className={`w-full min-h-[44px] px-3 py-2 border rounded-lg bg-white ${
                    operatorMissing ? 'border-red-500' : 'border-slate-300'
                  }`}
                >
                  <option value="">Choose operator</option>
                  {SUPPORTED_OPERATORS.map((operator) => <option key={operator} value={operator}>{operator}</option>)}
                </select>
                {operatorMissing && <span className="block text-xs text-red-700">Choose one of the three operators.</span>}
              </label>
              {renderField('passengerName', 'Passenger name')}
              {renderField('phoneNumber', 'Phone number')}
              {renderField('coachNumber', 'Coach number', { required: true })}
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Travel date</span>
                <input
                  type="date"
                  value={form.travelDate}
                  onChange={(event) => updateForm('travelDate', event.target.value)}
                  aria-invalid={dateMissing}
                  className={`w-full min-h-[44px] px-3 py-2 border rounded-lg bg-white ${
                    dateMissing ? 'border-red-500' : 'border-slate-300'
                  }`}
                />
                {dateMissing && <span className="block text-xs text-red-700">Required — enter the journey date.</span>}
              </label>
              {renderField('toPlace', 'To')}
              {renderField('tickets', 'Tickets', { numeric: true })}
              {renderField('totalTaka', 'Total taka', { required: true, numeric: true, invalid: totalMissing })}
              {renderField('cashReceived', 'Cash received', { numeric: true })}
              {renderField('due', 'Due', { numeric: true })}
              {renderField('pnr', 'PNR (duplicate check only)')}
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <button type="button" onClick={() => { setForm(null); setValues(null); }} className="min-h-[48px] px-4 rounded-lg border border-slate-300 text-slate-800 font-semibold">
                Scan again
              </button>
              <button
                type="button"
                onClick={confirmScan}
                disabled={!canConfirm}
                className="min-h-[48px] px-5 rounded-lg bg-blue-700 text-white font-bold disabled:opacity-50"
              >
                OK — add to entry row
              </button>
            </div>
            {values && <p className="text-xs text-slate-500">Review every value before adding it. Commission is calculated by the existing sheet.</p>}
          </div>
        )}
      </section>
    </div>
  );
};
