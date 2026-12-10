import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Line, Worker } from 'tesseract.js';
import { Camera, ImagePlus, X } from 'lucide-react';
import { CalendarDateField } from './CalendarDateField';
import type { RouteFares } from '../types/ledger';
import {
  extractTicketValues,
  detectTicketOperator,
  getMissingTicketFields,
  SUPPORTED_OPERATORS,
  TICKET_FIELD_LABELS,
  type TicketAmountReadings,
  type TicketColorProfile,
  type TicketScanValues,
} from '../lib/ticketScan';

interface TicketScannerModalProps {
  open: boolean;
  routeFares: RouteFares;
  onClose: () => void;
  onAutoAdd: (values: TicketScanValues) => Promise<void>;
}

const prepareCanvas = (source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement): HTMLCanvasElement => {
  const width = source instanceof HTMLVideoElement ? source.videoWidth : source.width;
  const height = source instanceof HTMLVideoElement ? source.videoHeight : source.height;
  if (!width || !height) throw new Error('The ticket image has no readable dimensions.');
  const cropX = width * 0.06;
  const cropY = height * 0.06;
  const cropWidth = width - cropX * 2;
  const cropHeight = height - cropY * 2;
  const scale = Math.min(1100 / cropWidth, 2500 / cropHeight);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cropWidth * scale));
  canvas.height = Math.max(1, Math.round(cropHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not prepare the ticket image.');
  context.drawImage(source, cropX, cropY, cropWidth, cropHeight, 0, 0, canvas.width, canvas.height);
  return canvas;
};

const prepareOcrCanvas = (source: HTMLCanvasElement): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not prepare the ticket image.');
  context.drawImage(source, 0, 0);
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

const measureTicketColors = (source: HTMLCanvasElement): TicketColorProfile => {
  const context = source.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not inspect ticket colors.');
  const image = context.getImageData(0, 0, source.width, source.height);
  let samples = 0;
  let blueBands = 0;
  let lightBlue = 0;
  let white = 0;
  let orangeTopSamples = 0;
  let orangeTop = 0;
  const pixelStep = Math.max(1, Math.floor((source.width * source.height) / 16000));
  for (let pixel = 0; pixel < source.width * source.height; pixel += pixelStep) {
    const index = pixel * 4;
    const y = Math.floor(pixel / source.width);
    const red = image.data[index];
    const green = image.data[index + 1];
    const blue = image.data[index + 2];
    const inBand = y < source.height * 0.15 || y > source.height * 0.85;
    samples += 1;
    if (inBand) {
      if (blue > 100 && blue > red * 1.25 && blue > green * 1.05) blueBands += 1;
      if (y < source.height * 0.25) {
        orangeTopSamples += 1;
        if (red > 160 && green > 70 && green < 190 && red > green * 1.2 && blue < 120) {
          orangeTop += 1;
        }
      }
    }
    if (
      red >= 95 && red <= 220 && green >= 150 && blue >= 185 &&
      blue >= green * 0.9 && blue - red >= 20
    ) lightBlue += 1;
    if (Math.min(red, green, blue) > 215 && Math.max(red, green, blue) - Math.min(red, green, blue) < 35) {
      white += 1;
    }
  }
  const bandSampleRatio = Math.max(
    1,
    Math.round(samples * 0.3),
  );
  return {
    blueBandRatio: blueBands / bandSampleRatio,
    lightBlueRatio: lightBlue / samples,
    whiteBackgroundRatio: white / samples,
    orangeTopRatio: orangeTop / Math.max(1, orangeTopSamples),
  };
};

type AmountField = keyof Omit<TicketAmountReadings, 'dueUnclear'>;

const AMOUNT_LABELS: Array<{ field: AmountField; labels: readonly string[] }> = [
  { field: 'totalFare', labels: TICKET_FIELD_LABELS.totalFare },
  { field: 'seatFare', labels: TICKET_FIELD_LABELS.seatFare },
  { field: 'due', labels: TICKET_FIELD_LABELS.due },
];

interface AmountLabelMatch {
  field: AmountField;
  start: number;
  end: number;
}

interface AmountCrop {
  field: AmountField;
  canvas: HTMLCanvasElement;
}

interface AmountRecognition {
  readings: Required<TicketAmountReadings>;
  doubtfulFields: string[];
}

const normalizeOcrWord = (word: string): string => word.replace(/[^A-Za-z]/g, '').toLowerCase();

const getOcrLines = (blocks: Array<{ paragraphs: Array<{ lines: Line[] }> }> | null): Line[] =>
  (blocks ?? [])
    .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines))
    .sort((left, right) => left.bbox.y0 - right.bbox.y0 || left.bbox.x0 - right.bbox.x0);

const findLabelMatches = (line: Line): AmountLabelMatch[] => {
  const words = line.words.map((word) => normalizeOcrWord(word.text));
  const allMatches: AmountLabelMatch[] = [];

  AMOUNT_LABELS.forEach(({ field, labels }) => {
    [...labels]
      .sort((left, right) => right.length - left.length)
      .forEach((label) => {
        const labelWords = label.split(/\s+/).map(normalizeOcrWord);
        for (let start = 0; start <= words.length - labelWords.length; start += 1) {
          if (labelWords.every((word, offset) => words[start + offset] === word)) {
            allMatches.push({ field, start, end: start + labelWords.length - 1 });
          }
        }
      });
  });

  return allMatches
    .sort((left, right) => left.start - right.start || right.end - left.end)
    .filter((match, index, matches) => !matches.slice(0, index).some(
      (previous) => match.start <= previous.end,
    ));
};

const hasAnyTicketLabel = (line: Line): boolean => {
  const words = line.words.map((word) => normalizeOcrWord(word.text));
  return Object.values(TICKET_FIELD_LABELS).flat().some((label) => {
    const labelWords = label.split(/\s+/).map(normalizeOcrWord);
    return words.some((_, start) => labelWords.every(
      (word, offset) => words[start + offset] === word,
    ));
  });
};

const FIELD_QUALITY_LABELS: Array<{ fields: string[]; labels: readonly string[] }> = [
  { fields: ['passengerName'], labels: TICKET_FIELD_LABELS.passengerName },
  { fields: ['phoneNumber'], labels: TICKET_FIELD_LABELS.phoneNumber },
  { fields: ['coachNumber', 'operator'], labels: TICKET_FIELD_LABELS.coachNumber },
  { fields: ['travelDate'], labels: TICKET_FIELD_LABELS.travelDate },
  { fields: ['toPlace'], labels: TICKET_FIELD_LABELS.toPlace },
  { fields: ['tickets'], labels: TICKET_FIELD_LABELS.seats },
  { fields: ['totalTaka'], labels: [...TICKET_FIELD_LABELS.totalFare, ...TICKET_FIELD_LABELS.seatFare] },
  { fields: ['cashReceived', 'due'], labels: TICKET_FIELD_LABELS.due },
];

const lineMatchesLabel = (line: Line, label: string): boolean => {
  const words = line.words.map((word) => normalizeOcrWord(word.text));
  const labelWords = label.split(/\s+/).map(normalizeOcrWord);
  return words.some((_, start) => labelWords.every(
    (word, offset) => words[start + offset] === word,
  ));
};

const getDoubtfulFields = (lines: Line[]): string[] => {
  const confidenceByField = new Map<string, number[]>();
  lines.forEach((line, index) => {
    FIELD_QUALITY_LABELS.forEach(({ fields, labels }) => {
      const matchedLabel = labels.find((label) => lineMatchesLabel(line, label));
      if (!matchedLabel) return;
      if (
        fields.includes('travelDate') &&
        /\b(?:issued\s+on|issue\s+date)\b/i.test(line.text)
      ) return;

      let confidence = line.confidence;
      const lineWords = line.words.map((word) => normalizeOcrWord(word.text)).filter(Boolean);
      const labelWords = matchedLabel.split(/\s+/).map(normalizeOcrWord);
      if (
        lineWords.length === labelWords.length &&
        labelWords.every((word, wordIndex) => lineWords[wordIndex] === word) &&
        lines[index + 1]
      ) {
        confidence = Math.min(confidence, lines[index + 1].confidence);
      }
      fields.forEach((field) => {
        confidenceByField.set(field, [...(confidenceByField.get(field) ?? []), confidence]);
      });
    });
  });
  return [...confidenceByField.entries()]
    .filter(([, confidences]) => Math.max(...confidences) < 60)
    .map(([field]) => field);
};

const cropAndEnlarge = (
  source: HTMLCanvasElement,
  bounds: { left: number; top: number; right: number; bottom: number },
): HTMLCanvasElement | null => {
  const left = Math.max(0, Math.floor(bounds.left) - 2);
  const top = Math.max(0, Math.floor(bounds.top) - 3);
  const right = Math.min(source.width, Math.ceil(bounds.right) + 2);
  const bottom = Math.min(source.height, Math.ceil(bounds.bottom) + 3);
  const width = right - left;
  const height = bottom - top;
  if (width < 2 || height < 2) return null;

  const scale = 2;
  const crop = document.createElement('canvas');
  crop.width = width * scale;
  crop.height = height * scale;
  const context = crop.getContext('2d');
  if (!context) throw new Error('This browser could not prepare amount fields.');
  context.drawImage(source, left, top, width, height, 0, 0, crop.width, crop.height);
  return crop;
};

const makeAmountCrops = (source: HTMLCanvasElement, lines: Line[]): AmountCrop[] => {
  const crops: AmountCrop[] = [];
  lines.forEach((line, lineIndex) => {
    const matches = findLabelMatches(line);
    if (!matches.length) return;
    const allLabels = Object.values(TICKET_FIELD_LABELS).flat();
    const allLabelStarts = line.words.flatMap((_, index) =>
      allLabels.some((label) => {
        const labelWords = label.split(/\s+/).map(normalizeOcrWord);
        return labelWords.every(
          (word, offset) => normalizeOcrWord(line.words[index + offset]?.text ?? '') === word,
        );
      }) ? [index] : [],
    );

    matches.forEach((match) => {
      const lastWord = line.words[match.end];
      const nextLabelStart = allLabelStarts.find((index) => index > match.end);
      const right = nextLabelStart === undefined
        ? line.bbox.x1
        : line.words[nextLabelStart].bbox.x0;
      const hasInlineDigits = line.words
        .slice(match.end + 1, nextLabelStart)
        .some((word) => /\d/.test(word.text));

      let bounds = {
        left: lastWord.bbox.x1,
        top: line.bbox.y0,
        right,
        bottom: line.bbox.y1,
      };
      if (!hasInlineDigits) {
        const nextLine = lines[lineIndex + 1];
        if (!nextLine || hasAnyTicketLabel(nextLine) || !/\d/.test(nextLine.text)) return;
        bounds = {
          left: nextLine.bbox.x0,
          top: nextLine.bbox.y0,
          right: nextLine.bbox.x1,
          bottom: nextLine.bbox.y1,
        };
      }

      const canvas = cropAndEnlarge(source, bounds);
      if (canvas) crops.push({ field: match.field, canvas });
    });
  });
  return crops;
};

const makeRedDueCrop = (source: HTMLCanvasElement): HTMLCanvasElement | null => {
  const context = source.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not inspect the handwritten due amount.');
  const image = context.getImageData(0, 0, source.width, source.height);
  const startY = Math.floor(source.height * 0.62);
  let left = source.width;
  let top = source.height;
  let right = 0;
  let bottom = 0;
  let redPixels = 0;
  for (let y = startY; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const index = (y * source.width + x) * 4;
      const red = image.data[index];
      if (red > 100 && red > image.data[index + 1] * 1.35 && red > image.data[index + 2] * 1.25) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
        redPixels += 1;
      }
    }
  }
  if (redPixels < 8) return null;

  const crop = cropAndEnlarge(source, { left, top, right, bottom });
  if (!crop) return null;
  const cropContext = crop.getContext('2d', { willReadFrequently: true });
  if (!cropContext) throw new Error('This browser could not prepare the handwritten due amount.');
  const cropImage = cropContext.getImageData(0, 0, crop.width, crop.height);
  for (let index = 0; index < cropImage.data.length; index += 4) {
    const red = cropImage.data[index];
    const isRed = red > 100 &&
      red > cropImage.data[index + 1] * 1.35 &&
      red > cropImage.data[index + 2] * 1.25;
    const value = isRed ? 0 : 255;
    cropImage.data[index] = value;
    cropImage.data[index + 1] = value;
    cropImage.data[index + 2] = value;
  }
  cropContext.putImageData(cropImage, 0, 0);
  return crop;
};

const readAmountFields = async (
  worker: Worker,
  source: HTMLCanvasElement,
  lines: Line[],
  colorSource: HTMLCanvasElement = source,
): Promise<AmountRecognition> => {
  const crops = makeAmountCrops(source, lines);
  const readings: Required<TicketAmountReadings> = {
    totalFare: [],
    seatFare: [],
    due: [],
    dueUnclear: false,
  };
  const dueLabelSeen = lines.some((line) =>
    findLabelMatches(line).some(({ field }) => field === 'due'),
  );

  const gap = 24;
  const confidenceByField = new Map<AmountField, number[]>();
  await worker.setParameters({ tessedit_char_whitelist: '0123456789,.' });
  try {
    if (crops.length) {
      const width = Math.max(...crops.map(({ canvas }) => canvas.width));
      const height = crops.reduce((total, { canvas }) => total + canvas.height + gap, gap);
      const composite = document.createElement('canvas');
      composite.width = width;
      composite.height = height;
      const context = composite.getContext('2d');
      if (!context) throw new Error('This browser could not prepare amount fields.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);

      const bands: Array<{ field: AmountField; top: number; bottom: number }> = [];
      let top = gap;
      crops.forEach(({ field, canvas }) => {
        context.drawImage(canvas, 0, top);
        bands.push({ field, top, bottom: top + canvas.height });
        top += canvas.height + gap;
      });

      const result = await worker.recognize(composite, {}, { text: true, blocks: true });
      const lines = getOcrLines(result.data.blocks);
      lines.forEach((line) => {
        const center = (line.bbox.y0 + line.bbox.y1) / 2;
        const band = bands.find(({ top: bandTop, bottom }) => center >= bandTop && center <= bottom);
        if (band) {
          readings[band.field].push(line.text);
          confidenceByField.set(band.field, [
            ...(confidenceByField.get(band.field) ?? []),
            line.confidence,
          ]);
        }
      });
    }

    const redDueCrop = makeRedDueCrop(colorSource);
    if (redDueCrop) {
      const redDueResult = await worker.recognize(redDueCrop, {}, { text: true });
      const amount = redDueResult.data.text.replace(/[^\d,.]/g, ' ');
      const recognizedAmount = amount.match(/\d+(?:[,.]\d+)*/)?.[0];
      if (recognizedAmount && redDueResult.data.confidence >= 60) {
        readings.due.push(recognizedAmount);
        confidenceByField.set('due', [
          ...(confidenceByField.get('due') ?? []),
          redDueResult.data.confidence,
        ]);
      } else {
        readings.dueUnclear = true;
      }
    }
    if (dueLabelSeen && readings.due.length === 0) readings.dueUnclear = true;
  } finally {
    await worker.setParameters({ tessedit_char_whitelist: '' });
  }
  const doubtfulFields = [...confidenceByField.entries()]
    .filter(([, confidences]) => Math.max(...confidences) < 60)
    .flatMap(([field]) => {
      if (field === 'totalFare' || field === 'seatFare') return ['totalTaka'];
      if (field === 'due') return ['cashReceived', 'due'];
      return [];
    });
  if (readings.dueUnclear) doubtfulFields.push('cashReceived', 'due');
  return { readings, doubtfulFields: [...new Set(doubtfulFields)] };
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
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, success ? 160 : 400);
  });
};

const getAudioContextConstructor = (): typeof AudioContext | undefined =>
  window.AudioContext ||
  (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

let sharedAudioContext: AudioContext | null = null;

const prepareTicketScanAudio = (): AudioContext | null => {
  if (window.localStorage.getItem('ticketScanSound') === 'off') return null;
  if (!sharedAudioContext) {
    const AudioContextConstructor = getAudioContextConstructor();
    if (!AudioContextConstructor) return null;
    sharedAudioContext = new AudioContextConstructor();
  }
  void sharedAudioContext.resume().catch((error: unknown) => {
    console.error('Could not enable scan audio:', error);
  });
  return sharedAudioContext;
};

export const primeTicketScanAudio = (): void => {
  prepareTicketScanAudio();
};

const releaseTicketScanAudio = (audio: AudioContext | null): void => {
  if (!audio) return;
  if (sharedAudioContext === audio) sharedAudioContext = null;
  void audio.close().catch((error: unknown) => {
    console.error('Could not stop scan audio:', error);
  });
};

const speakEntry = (values: TicketScanValues): void => {
  if (
    typeof window.speechSynthesis === 'undefined' ||
    typeof window.SpeechSynthesisUtterance !== 'function'
  ) return;
  const utterance = new window.SpeechSynthesisUtterance(
    `Entry done. ${values.passengerName}. ${values.totalTaka} taka.`,
  );
  window.speechSynthesis.speak(utterance);
};

const vibrateAfterFailure = (): void => {
  navigator.vibrate?.([140, 70, 140]);
};

const cleanPhone = (value: string): string => value.replace(/\D/g, '');

export const TicketScannerModal: React.FC<TicketScannerModalProps> = ({
  open,
  routeFares,
  onClose,
  onAutoAdd,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const englishWorkerRef = useRef<Worker | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const autoCaptureTimerRef = useRef<number | null>(null);
  const sweepFrameRef = useRef<number | null>(null);
  const captureInProgressRef = useRef(false);
  const captureAttemptedRef = useRef(false);
  const [cameraError, setCameraError] = useState('');
  const [scanError, setScanError] = useState('');
  const [reading, setReading] = useState(false);
  const [workerReady, setWorkerReady] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [workerError, setWorkerError] = useState('');
  const [scanStatus, setScanStatus] = useState<'scanning' | 'complete'>('scanning');
  const [scanLineProgress, setScanLineProgress] = useState(0);
  const [scanLineDuration, setScanLineDuration] = useState(2500);
  const [scanLineMoving, setScanLineMoving] = useState(false);
  const [form, setForm] = useState<TicketScanValues | null>(null);
  const [dueFromTicket, setDueFromTicket] = useState(false);
  const [adding, setAdding] = useState(false);
  const [amountEditing, setAmountEditing] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(
    () => window.localStorage.getItem('ticketScanSound') !== 'off',
  );
  const autoAddInProgressRef = useRef(false);
  const autoAddFailedRef = useRef(false);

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
    setWorkerReady(false);
    setCameraReady(false);
    setWorkerError('');
    setScanStatus('scanning');
    setScanLineProgress(0);
    setScanLineMoving(false);
    captureInProgressRef.current = false;
    captureAttemptedRef.current = false;
    autoAddInProgressRef.current = false;
    autoAddFailedRef.current = false;
    setAdding(false);
    setAmountEditing(false);
    setDueFromTicket(false);
    setForm(null);
    audioContextRef.current = prepareTicketScanAudio();

    const loadOcrWorker = async () => {
      try {
        const { createWorker } = await import('tesseract.js');
        const worker = await createWorker('eng');
        if (!active) {
          await worker.terminate();
          return;
        }
        englishWorkerRef.current = worker;
        setWorkerReady(true);
      } catch (error) {
        if (!active) return;
        setWorkerError(error instanceof Error ? error.message : 'English OCR could not be loaded.');
      }
    };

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
        setCameraReady(true);
      } catch (error) {
        if (!active) return;
        stopCamera();
        const message = error instanceof Error ? error.message : 'Camera permission was denied.';
        setCameraError(`Could not open the camera (${message}). Choose a ticket photo instead.`);
      }
    };
    void loadOcrWorker();
    void startCamera();
    return () => {
      active = false;
      stopCamera();
      const english = englishWorkerRef.current;
      const audio = audioContextRef.current;
      englishWorkerRef.current = null;
      audioContextRef.current = null;
      if (autoCaptureTimerRef.current !== null) {
        window.clearTimeout(autoCaptureTimerRef.current);
        autoCaptureTimerRef.current = null;
      }
      if (sweepFrameRef.current !== null) {
        window.cancelAnimationFrame(sweepFrameRef.current);
        sweepFrameRef.current = null;
      }
      captureInProgressRef.current = false;
      if (english) void english.terminate().catch((error: unknown) => console.error('Could not stop English OCR worker:', error));
      releaseTicketScanAudio(audio);
    };
  }, [open, stopCamera]);

  const enableAudioForGesture = () => {
    if (!soundEnabled) return;
    audioContextRef.current = prepareTicketScanAudio();
  };

  const playFeedback = async (success: boolean): Promise<void> => {
    if (!soundEnabled || !audioContextRef.current) return;
    try {
      await playScanSound(audioContextRef.current, success);
    } catch (error) {
      console.error('Could not play scan feedback:', error);
    }
  };

  const recognizeTicket = useCallback(async (
    source: HTMLCanvasElement | HTMLVideoElement | HTMLImageElement,
  ): Promise<TicketScanValues> => {
      const colorCanvas = prepareCanvas(source);
      const canvas = prepareOcrCanvas(colorCanvas);
      const worker = englishWorkerRef.current;
      if (!worker) throw new Error('The English scanner is still preparing. Try again shortly.');
      const ticketResult = await worker.recognize(canvas, {}, { text: true, blocks: true });
      const ticketText = ticketResult.data.text.trim();
      if (ticketText.length < 8) throw new Error('No readable ticket text was found.');

      const ticketLines = getOcrLines(ticketResult.data.blocks);
      const amountRecognition = await readAmountFields(
        worker,
        canvas,
        ticketLines,
        colorCanvas,
      );
      const detectedOperator = detectTicketOperator(
        ticketText,
        measureTicketColors(colorCanvas),
      );
      const values = extractTicketValues(
        ticketText,
        routeFares,
        amountRecognition.readings,
        detectedOperator,
      );
      const doubtfulFields = [...new Set([
        ...getDoubtfulFields(ticketLines),
        ...amountRecognition.doubtfulFields,
      ])];
      const dueUnclear = values.dueUnclear ||
        doubtfulFields.includes('due') ||
        doubtfulFields.includes('cashReceived');
      return {
        ...values,
        dueUnclear,
        due: dueUnclear ? '' : values.due,
        cashReceived: dueUnclear ? '' : values.cashReceived,
        paymentMode: dueUnclear ? '' : values.paymentMode,
        doubtfulFields,
      };
  }, [routeFares]);

  const captureFrame = useCallback(async () => {
    if (captureInProgressRef.current) return;
    enableAudioForGesture();
    const video = videoRef.current;
    if (!video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setScanError('The camera is not ready yet. Wait for the picture, then tap Scan.');
      return;
    }

    captureInProgressRef.current = true;
    captureAttemptedRef.current = true;
    setReading(true);
    setScanError('');
    setScanLineMoving(false);
    if (autoCaptureTimerRef.current !== null) {
      window.clearTimeout(autoCaptureTimerRef.current);
      autoCaptureTimerRef.current = null;
    }
    if (sweepFrameRef.current !== null) {
      window.cancelAnimationFrame(sweepFrameRef.current);
      sweepFrameRef.current = null;
    }

    try {
      const values = await recognizeTicket(video);
      const isComplete = getMissingTicketFields(values).length === 0;
      setScanStatus(isComplete ? 'complete' : 'scanning');
      setDueFromTicket(values.paymentMode === 'due' || values.dueUnclear);
      stopCamera();
      setForm(values);
      if (!isComplete) {
        vibrateAfterFailure();
        void playFeedback(false);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'OCR could not read this frame.';
      setScanError(`Could not read the ticket. ${message} Tap Scan to try again.`);
      vibrateAfterFailure();
      void playFeedback(false);
    } finally {
      captureInProgressRef.current = false;
      setReading(false);
    }
  }, [recognizeTicket, stopCamera, soundEnabled]);

  useEffect(() => {
    if (!open || !cameraReady || !workerReady) return undefined;
    let active = true;
    let remaining = 2500;
    let segmentStartedAt = 0;

    const beginSweep = () => {
      if (
        !active ||
        captureInProgressRef.current ||
        captureAttemptedRef.current ||
        autoCaptureTimerRef.current !== null ||
        document.hidden
      ) return;
      segmentStartedAt = Date.now();
      setScanLineDuration(remaining);
      setScanLineMoving(true);
      sweepFrameRef.current = window.requestAnimationFrame(() => {
        sweepFrameRef.current = null;
        setScanLineProgress(100);
      });
      autoCaptureTimerRef.current = window.setTimeout(() => {
        autoCaptureTimerRef.current = null;
        void captureFrame();
      }, remaining);
    };

    const handleVisibilityChange = () => {
      const tracks = streamRef.current?.getVideoTracks() ?? [];
      tracks.forEach((track) => { track.enabled = !document.hidden; });
      if (document.hidden) {
        if (autoCaptureTimerRef.current !== null) {
          remaining = Math.max(0, remaining - (Date.now() - segmentStartedAt));
          window.clearTimeout(autoCaptureTimerRef.current);
          autoCaptureTimerRef.current = null;
          setScanLineProgress(100 * (1 - remaining / 2500));
          setScanLineMoving(false);
        }
        if (sweepFrameRef.current !== null) {
          window.cancelAnimationFrame(sweepFrameRef.current);
          sweepFrameRef.current = null;
        }
      } else {
        beginSweep();
      }
    };

    setScanLineProgress(0);
    setScanLineMoving(false);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    handleVisibilityChange();
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (autoCaptureTimerRef.current !== null) {
        window.clearTimeout(autoCaptureTimerRef.current);
        autoCaptureTimerRef.current = null;
      }
      if (sweepFrameRef.current !== null) {
        window.cancelAnimationFrame(sweepFrameRef.current);
        sweepFrameRef.current = null;
      }
    };
  }, [cameraReady, captureFrame, open, workerReady]);

  const scanGalleryImage = async (file: File | undefined) => {
    if (!file || captureInProgressRef.current) return;
    enableAudioForGesture();
    captureInProgressRef.current = true;
    captureAttemptedRef.current = true;
    setReading(true);
    setScanError('');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const values = await recognizeTicket(image);
      const isComplete = getMissingTicketFields(values).length === 0;
      setScanStatus(isComplete ? 'complete' : 'scanning');
      setDueFromTicket(values.paymentMode === 'due' || values.dueUnclear);
      setForm(values);
      if (!isComplete) {
        vibrateAfterFailure();
        void playFeedback(false);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not open the selected image.';
      setScanError(`Could not read the selected photo. ${message} Choose another photo or scan again.`);
      vibrateAfterFailure();
      void playFeedback(false);
    } finally {
      captureInProgressRef.current = false;
      setReading(false);
      URL.revokeObjectURL(url);
      if (galleryRef.current) galleryRef.current.value = '';
    }
  };

  const updateForm = (key: keyof TicketScanValues, value: string) => {
    setForm((current) => {
      if (!current) return current;
      autoAddFailedRef.current = false;
      const next = {
        ...current,
        [key]: value,
        doubtfulFields: current.doubtfulFields.filter((field) => field !== key),
      };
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
        next.dueUnclear = false;
        next.doubtfulFields = next.doubtfulFields.filter(
          (field) => field !== 'due' && field !== 'cashReceived',
        );
        setDueFromTicket(false);
        next.paymentMode = value === '' ? '' : 'paid';
      } else if (key === 'due') {
        const total = Number(current.totalTaka);
        if (value !== '' && Number.isFinite(total)) {
          next.cashReceived = String(Math.max(0, total - Number(value)));
        }
        next.dueUnclear = false;
        next.doubtfulFields = next.doubtfulFields.filter(
          (field) => field !== 'due' && field !== 'cashReceived',
        );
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

  useEffect(() => {
    if (!open || !form || reading || amountEditing || adding) return;
    if (
      getMissingTicketFields(form).length > 0 ||
      autoAddInProgressRef.current ||
      autoAddFailedRef.current
    ) return;

    autoAddInProgressRef.current = true;
    setAdding(true);
    setScanError('');
    const values: TicketScanValues = {
      ...form,
      passengerName: form.passengerName.trim(),
      phoneNumber: cleanPhone(form.phoneNumber),
      coachNumber: form.coachNumber.trim(),
      toPlace: form.toPlace.trim(),
      cashReceived: form.cashReceived.trim(),
      due: form.due.trim(),
    };
    void onAutoAdd(values).then(async () => {
      navigator.vibrate?.(70);
      await playFeedback(true);
      if (soundEnabled) speakEntry(values);
      setForm(null);
      onClose();
    }).catch((error: unknown) => {
      autoAddInProgressRef.current = false;
      autoAddFailedRef.current = true;
      setAdding(false);
      setScanError(error instanceof Error ? `Could not add this entry. ${error.message}` : 'Could not add this entry.');
      void playFeedback(false);
    });
  }, [adding, amountEditing, form, onAutoAdd, onClose, open, reading, soundEnabled]);

  if (!open) return null;

  const totalMissing = !form?.totalTaka.trim() || !Number.isFinite(Number(form.totalTaka));
  const missingFields = form ? getMissingTicketFields(form) : [];
  const isMissing = (key: keyof TicketScanValues): boolean => missingFields.includes(key);

  const renderField = (
    key: keyof TicketScanValues,
    label: string,
    options: {
      required?: boolean;
      numeric?: boolean;
      invalid?: boolean;
      amount?: boolean;
    } = {},
  ) => {
    if (!form) return null;
    const value = String(form[key] ?? '');
    const invalid = options.invalid ?? Boolean(options.required);
    return (
      <label className="block space-y-1">
        <span className="text-xs font-semibold text-slate-700">{label}</span>
        <input
          type={options.numeric ? 'number' : 'text'}
          inputMode={options.numeric ? 'decimal' : 'text'}
          min={options.numeric ? 0 : undefined}
          value={value}
          onFocus={options.amount ? () => setAmountEditing(true) : undefined}
          onBlur={options.amount ? () => setAmountEditing(false) : undefined}
          onChange={(event) => updateForm(key, event.target.value)}
          aria-invalid={Boolean(invalid)}
          className={`w-full min-h-[44px] px-3 py-2 border rounded-lg bg-white outline-none focus:ring-2 ${
            invalid
              ? 'border-red-500 ring-red-200'
              : 'border-slate-300 focus:ring-blue-200'
          }`}
        />
        {invalid && <span className="block text-xs text-red-700">Required — fill this in to continue.</span>}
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
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setSoundEnabled(enabled);
                  window.localStorage.setItem('ticketScanSound', enabled ? 'on' : 'off');
                  if (enabled) primeTicketScanAudio();
                }}
              />
              Sound
            </label>
            <button type="button" onClick={onClose} aria-label="Close camera" className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full hover:bg-blue-600">
              <X className="w-5 h-5" />
              <span className="sr-only">Close camera</span>
            </button>
          </div>
        </div>

        {!form ? (
          <div className="p-4 space-y-4">
            <p className="text-sm text-slate-600">Hold the whole ticket inside the guide. It is scanned automatically on this device.</p>
            <div className="relative overflow-hidden rounded-xl bg-black aspect-[4/5] max-h-[58vh]">
              <video ref={videoRef} autoPlay muted playsInline className="w-full h-full object-cover" />
              <div aria-hidden="true" className="pointer-events-none absolute inset-[6%] border-4 border-white/90 rounded-md shadow-[0_0_0_999px_rgba(0,0,0,0.2)]">
                {cameraReady && workerReady && (
                  <div
                    className="absolute inset-x-0 h-1 bg-cyan-300 shadow-[0_0_10px_3px_rgba(103,232,249,0.75)]"
                    style={{
                      top: `${scanLineProgress}%`,
                      transform: 'translateY(-50%)',
                      transition: scanLineMoving ? `top ${scanLineDuration}ms linear` : 'none',
                    }}
                  />
                )}
              </div>
              <div
                role="status"
                aria-label={scanStatus === 'complete' ? 'Ticket found' : 'Scanning ticket'}
                className={`absolute top-3 right-3 w-16 h-16 rounded-full border-4 border-white shadow-lg ${
                  scanStatus === 'complete'
                    ? 'bg-green-500'
                    : reading
                      ? 'bg-yellow-400'
                      : 'bg-white'
                }`}
              />
            </div>
            {!workerReady && !workerError && <p className="p-3 text-sm text-slate-700 bg-slate-100 rounded-lg">Preparing English scanner...</p>}
            {!cameraReady && !cameraError && <p className="p-3 text-sm text-slate-700 bg-slate-100 rounded-lg">Opening rear camera...</p>}
            {workerError && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 rounded-lg">Could not prepare the scanner: {workerError}. Close and reopen Scan ticket to try again.</p>}
            {cameraError && <p role="alert" className="p-3 text-sm text-amber-900 bg-amber-100 rounded-lg">{cameraError}</p>}
            {scanError && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 rounded-lg">{scanError}</p>}
            <p className="text-center text-xs text-slate-500" aria-live="polite">
              {reading
                ? 'Reading ticket…'
                : cameraReady && workerReady
                  ? 'Hold steady while the scan line moves.'
                  : 'Preparing camera and English scanner…'}
            </p>
            <button
              type="button"
              onClick={() => void captureFrame()}
              disabled={reading || !cameraReady || !workerReady}
              className="w-full min-h-[64px] flex items-center justify-center rounded-xl bg-blue-700 text-white text-xl font-bold hover:bg-blue-800 disabled:opacity-60"
            >
              {reading ? 'Reading…' : 'Scan'}
            </button>
            <button
              type="button"
              onClick={() => void captureFrame()}
              disabled={reading || !cameraReady || !workerReady}
              className="w-full min-h-[48px] flex items-center justify-center rounded-xl border border-blue-700 bg-white text-blue-800 font-bold hover:bg-blue-50 disabled:opacity-60"
            >
              Capture
            </button>
            {cameraError && <div className="grid grid-cols-1 gap-3">
              <button
                type="button"
                onClick={() => galleryRef.current?.click()}
                disabled={reading || !workerReady}
                className="min-h-[58px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white text-slate-800 font-semibold hover:bg-slate-50 disabled:opacity-60"
              >
                <ImagePlus className="w-5 h-5" />
                Choose photo
              </button>
            </div>}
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
            <h3 className="text-base font-bold text-slate-900">
              {adding ? 'Adding ticket entry…' : 'Complete the missing ticket details'}
            </h3>
            {scanError && <p role="alert" className="p-3 text-sm text-red-800 bg-red-50 rounded-lg">{scanError}</p>}
            {reading && <p className="p-3 text-sm text-slate-700 bg-slate-100 rounded-lg">Checking printed amounts...</p>}
            {form.fareWarning && (
              <p role="alert" className="p-3 text-sm text-amber-950 bg-amber-100 border border-amber-300 rounded-lg">
                {form.fareWarning}
              </p>
            )}
            {missingFields.length > 0 && (
              <p className="p-3 text-sm text-slate-700 bg-slate-100 rounded-lg">
                Fill in the highlighted fields. The entry will be added automatically when complete.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {isMissing('operator') && <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Operator</span>
                <select
                  value={form.operator}
                  onChange={(event) => updateForm('operator', event.target.value)}
                  aria-invalid="true"
                  className="w-full min-h-[44px] px-3 py-2 border border-red-500 rounded-lg bg-white"
                >
                  <option value="">Choose operator</option>
                  {SUPPORTED_OPERATORS.map((operator) => <option key={operator} value={operator}>{operator}</option>)}
                </select>
                <span className="block text-xs text-red-700">Choose one of the three operators.</span>
              </label>}
              {isMissing('passengerName') && renderField('passengerName', 'Passenger name', { required: true })}
              {isMissing('phoneNumber') && renderField('phoneNumber', 'Phone number', { required: true })}
              {isMissing('coachNumber') && renderField('coachNumber', 'Coach number', { required: true })}
              {isMissing('travelDate') && <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Travel date</span>
                <CalendarDateField
                  value={form.travelDate}
                  onChange={(value) => updateForm('travelDate', value)}
                  showHint
                  ariaInvalid
                  inputClassName="w-full min-h-[44px] px-3 py-2 border border-red-500 rounded-lg bg-white"
                />
                <span className="block text-xs text-red-700">Required — enter the journey date in DD/MM/YYYY.</span>
              </label>}
              {isMissing('toPlace') && renderField('toPlace', 'To', { required: true })}
              {isMissing('tickets') && renderField('tickets', 'Tickets', { required: true, numeric: true })}
              {isMissing('totalTaka') && renderField('totalTaka', 'Total taka', { required: true, numeric: true, invalid: totalMissing })}
              {isMissing('cashReceived') && renderField('cashReceived', 'Cash received', { required: true, numeric: true, amount: true })}
              {isMissing('due') && renderField('due', 'Due', { required: true, numeric: true, amount: true })}
            </div>
            {autoAddFailedRef.current && (
              <button
                type="button"
                onClick={() => {
                  autoAddFailedRef.current = false;
                  setAdding(false);
                  setForm((current) => current ? { ...current } : current);
                }}
                className="min-h-[44px] px-4 rounded-lg bg-blue-700 text-white font-bold"
              >
                Retry adding entry
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
