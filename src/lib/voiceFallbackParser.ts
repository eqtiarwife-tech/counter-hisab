import type {
  BusOperator,
  ExpenseEntryType,
  ParsedVoiceSale,
  VoiceEntryKind,
} from '../types/ledger';
import { addDays, formatYyyyMmDd } from './businessDay';

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, শূন্য: 0, জিরো: 0,
  one: 1, a: 1, single: 1, ek: 1, ekta: 1, এক: 1, একটা: 1, একটি: 1, একজন: 1, एक: 1,
  two: 2, couple: 2, dui: 2, duita: 2, duto: 2, do: 2, দুই: 2, দুইটা: 2, দুটো: 2, দুটি: 2, দুজন: 2, দুটা: 2, दो: 2,
  three: 3, tin: 3, tinta: 3, teen: 3, তিন: 3, তিনটা: 3, তিনটি: 3, তিনটে: 3, তিনজন: 3, तीन: 3,
  four: 4, char: 4, charta: 4, চার: 4, চারটা: 4, চারটি: 4, চারটে: 4, চারজন: 4, चार: 4,
  five: 5, pach: 5, pachta: 5, paanch: 5, পাঁচ: 5, পাচ: 5, পাঁচটা: 5, পাচটা: 5, পাঁচটি: 5, পাঁচজন: 5, पांच: 5,
  six: 6, choy: 6, chhe: 6, ছয়: 6, ছয়: 6, ছয়টা: 6, ছয়টা: 6, ছয়টি: 6, ছয়টি: 6, छह: 6,
  seven: 7, sat: 7, saat: 7, সাত: 7, সাতটা: 7, সাতটি: 7, সাতজন: 7, सात: 7,
  eight: 8, aat: 8, aath: 8, আট: 8, আটটা: 8, আটটি: 8, आठ: 8,
  nine: 9, noy: 9, nau: 9, নয়: 9, নয়: 9, নয়টা: 9, নয়টা: 9, नौ: 9,
  ten: 10, dosh: 10, das: 10, দশ: 10, দশটা: 10, দশটি: 10, दस: 10,
  eleven: 11, এগারো: 11, এগারোটা: 11,
  twelve: 12, বারো: 12, বারোটা: 12,
  fifteen: 15, পনেরো: 15,
  twenty: 20, বিশ: 20, কুড়ি: 20,
  তেরো: 13, তেরোটা: 13, চৌদ্দ: 14, চৌদ্দটা: 14, পনেরোটা: 15,
  ষোল: 16, ষোলো: 16, সতেরো: 17, আঠারো: 18, উনিশ: 19,
  ত্রিশ: 30, তিরিশ: 30, চল্লিশ: 40, পঞ্চাশ: 50, ষাট: 60, সত্তর: 70,
  আশি: 80, নব্বই: 90,
  একুশ: 21, বাইশ: 22, তেইশ: 23, চব্বিশ: 24, পঁচিশ: 25,
  ছাব্বিশ: 26, সাতাশ: 27, আটাশ: 28, ঊনত্রিশ: 29,
  একত্রিশ: 31, বত্রিশ: 32, তেত্রিশ: 33, চৌত্রিশ: 34, পঁয়ত্রিশ: 35,
  ছত্রিশ: 36, সাঁইত্রিশ: 37, আটত্রিশ: 38, ঊনচল্লিশ: 39,
  একচল্লিশ: 41, বিয়াল্লিশ: 42, তেতাল্লিশ: 43, চুয়াল্লিশ: 44,
  পঁয়তাল্লিশ: 45, ছেচল্লিশ: 46, সাতচল্লিশ: 47, আটচল্লিশ: 48, ঊনপঞ্চাশ: 49,
  একান্ন: 51, বাহান্ন: 52, তিপ্পান্ন: 53, চুয়ান্ন: 54, পঞ্চান্ন: 55,
  ছাপ্পান্ন: 56, সাতান্ন: 57, আটান্ন: 58, ঊনষাট: 59,
  একষট্টি: 61, বাষট্টি: 62, তেষট্টি: 63, চৌষট্টি: 64, পঁয়ষট্টি: 65,
  ছেষট্টি: 66, সাতষট্টি: 67, আটষট্টি: 68, ঊনসত্তর: 69,
  একাত্তর: 71, বাহাত্তর: 72, তিয়াত্তর: 73, চুয়াত্তর: 74,
  পঁচাত্তর: 75, ছিয়াত্তর: 76, সাতাত্তর: 77, আটাত্তর: 78, ঊনআশি: 79,
  একাশি: 81, বিরাশি: 82, তিরাশি: 83, চুরাশি: 84, পঁচাশি: 85,
  ছিয়াশি: 86, সাতাশি: 87, আটাশি: 88, ঊননব্বই: 89,
  একানব্বই: 91, বিরানব্বই: 92, তিরানব্বই: 93, চুরানব্বই: 94,
  পঁচানব্বই: 95, ছিয়ানব্বই: 96, সাতানব্বই: 97, আটানব্বই: 98, নিরানব্বই: 99,
  একশ: 100, একশো: 100, শত: 100, শো: 100,
  দুইশ: 200, দুশ: 200, দুইশো: 200, তিনশ: 300, তিনশো: 300,
  চারশ: 400, চারশো: 400, পাঁচশ: 500, পাঁচশো: 500, পাচশ: 500, পাচশো: 500,
  ছয়শ: 600, ছয়শ: 600, ছয়শো: 600, ছয়শো: 600, সাতশ: 700, সাতশো: 700,
  আটশ: 800, আটশো: 800, নয়শ: 900, নয়শ: 900, নয়শো: 900, নয়শো: 900,
  হাজার: 1000,
};

export function parseSpokenNumber(text: string): number | null {
  const normalized = normalizeDigits(text)
    .replace(/(?:taka|tk|টাকা|টাকার)$/i, '')
    .trim()
    .toLowerCase();
  const numeric = normalized.match(/^\s*\d+(?:\.\d+)?\s*$/);
  if (numeric) return Number(numeric[0]);

  const words = normalized
    .split(/[\s-]+/)
    .filter((word) => !/^(?:মোট|ভাড়া|ভাড়া|হবে|টাকা|টাকার|টিকিট|টিকেট|সিট|টি|টা)$/i.test(word));
  if (words.length === 0 || words.some((word) => NUMBER_WORDS[word] === undefined)) {
    return null;
  }

  let total = 0;
  let current = 0;
  for (const word of words) {
    const value = NUMBER_WORDS[word];
    if (value === 1000) {
      total += (current || 1) * value;
      current = 0;
    } else if (value === 100) {
      current = (current || 1) * value;
    } else {
      current += value;
    }
  }
  return total + current;
}

function findNumberSequence(text: string, fromEnd = false): number | null {
  for (const amount of SPOKEN_AMOUNTS) {
    if (amount.pattern.test(text)) return amount.value;
  }
  const tokens = normalizeDigits(text)
    .toLowerCase()
    .split(/[^\p{L}\p{M}\d.]+/u)
    .filter(Boolean);
  if (fromEnd) tokens.reverse();

  const sequence: string[] = [];
  for (const token of tokens) {
    if (/^(?:মোট|ভাড়া|ভাড়া|হবে|টাকা|টাকার|টিকিট|টিকেট|সিট|টি|টা)$/i.test(token)) {
      if (sequence.length && !/^(?:টাকা|টাকার|টি|টা)$/i.test(token)) break;
      continue;
    }
    if (NUMBER_WORDS[token] !== undefined || /^\d+(?:\.\d+)?$/.test(token)) {
      sequence.push(token);
    } else if (sequence.length) {
      break;
    }
  }
  if (fromEnd) sequence.reverse();
  return sequence.length ? parseSpokenNumber(sequence.join(' ')) : null;
}

const SPOKEN_AMOUNTS: Array<{ pattern: RegExp; value: number }> = [
  { pattern: /সাড়ে\s*তিন\s*হাজার|সাড়ে\s*তিন\s*হাজার/i, value: 3500 },
  { pattern: /আড়াই\s*হাজার|আড়াই\s*হাজার|arai\s*hajar/i, value: 2500 },
  { pattern: /পৌনে\s*দুই\s*হাজার|পৌনে\s*দু\s*হাজার/i, value: 1750 },
  { pattern: /দেড়\s*হাজার|দেড়\s*হাজার|der\s*hajar/i, value: 1500 },
  { pattern: /সোয়া\s*এক\s*হাজার|সোয়া\s*এক\s*হাজার|সোয়া\s*হাজার/i, value: 1250 },
  { pattern: /সাড়ে\s*নয়শ(?:ো)?|সাড়ে\s*নয়শ(?:ো)?/i, value: 950 },
  { pattern: /সাড়ে\s*আটশ(?:ো)?|সাড়ে\s*আটশ(?:ো)?/i, value: 850 },
  { pattern: /সাড়ে\s*সাতশ(?:ো)?|সাড়ে\s*সাতশ(?:ো)?/i, value: 750 },
  { pattern: /সাড়ে\s*ছয়শ(?:ো)?|সাড়ে\s*ছয়শ(?:ো)?/i, value: 650 },
  { pattern: /সাড়ে\s*পাঁচশ(?:ো)?|সাড়ে\s*পাচশ(?:ো)?/i, value: 550 },
  { pattern: /সাড়ে\s*চারশ(?:ো)?|সাড়ে\s*চারশ(?:ো)?/i, value: 450 },
  { pattern: /সাড়ে\s*তিনশ(?:ো)?|সাড়ে\s*তিনশ(?:ো)?/i, value: 350 },
  { pattern: /পাঁচ\s*হাজার|pach\s*hajar/i, value: 5000 },
  { pattern: /চার\s*হাজার|char\s*hajar/i, value: 4000 },
  { pattern: /তিন\s*হাজার|tin\s*hajar/i, value: 3000 },
  { pattern: /দুই\s*হাজার|দু\s*হাজার|dui\s*hajar/i, value: 2000 },
  { pattern: /এক\s*হাজার|হাজার|ek\s*hajar/i, value: 1000 },
  { pattern: /আঠারো\s*শ(?:ো|ত)?|আঠারোশো/i, value: 1800 },
  { pattern: /সতেরো\s*শ(?:ো|ত)?|সতেরোশো/i, value: 1700 },
  { pattern: /ষোল\s*শ(?:ো|ত)?|ষোলোশো/i, value: 1600 },
  { pattern: /পনেরো\s*শ(?:ো|ত)?|পনেরোশো/i, value: 1500 },
  { pattern: /চৌদ্দ\s*শ(?:ো|ত)?|চৌদ্দশো/i, value: 1400 },
  { pattern: /তেরো\s*শ(?:ো|ত)?|তেরোশো/i, value: 1300 },
  { pattern: /বারো\s*শ(?:ো|ত)?|বারোশো/i, value: 1200 },
  { pattern: /এগারো\s*শ(?:ো|ত)?|এগারোশো/i, value: 1100 },
  { pattern: /নয়\s*শ(?:ো|ত)?|নয়\s*শ(?:ো|ত)?|নয়শো|নয়শো/i, value: 900 },
  { pattern: /আট\s*শ(?:ো|ত)?|আটশো/i, value: 800 },
  { pattern: /সাত\s*শ(?:ো|ত)?|সাতশো/i, value: 700 },
  { pattern: /ছয়\s*শ(?:ো|ত)?|ছয়\s*শ(?:ো|ত)?|ছয়শো|ছয়শো/i, value: 600 },
  { pattern: /পাঁচ\s*শ(?:ো|ত)?|পাচ\s*শ(?:ো|ত)?|পাঁচশো|পাচশো/i, value: 500 },
  { pattern: /চার\s*শ(?:ো|ত)?|চারশো/i, value: 400 },
  { pattern: /তিন\s*শ(?:ো|ত)?|তিনশো/i, value: 300 },
  { pattern: /দুই\s*শ(?:ো|ত)?|দুইশো|দুশো/i, value: 200 },
  { pattern: /এক\s*শ(?:ো|ত)?|একশো/i, value: 100 },
  { pattern: /নব্বই/i, value: 90 },
  { pattern: /আশি/i, value: 80 },
  { pattern: /সত্তর/i, value: 70 },
  { pattern: /ষাট/i, value: 60 },
  { pattern: /পঞ্চাশ/i, value: 50 },
  { pattern: /চল্লিশ/i, value: 40 },
  { pattern: /ত্রিশ|তিরিশ/i, value: 30 },
  { pattern: /বিশ|কুড়ি/i, value: 20 },
];

const PLACE_ALIASES: Array<{ pattern: RegExp; canonical: string }> = [
  { pattern: /ঢাকা|ঢাকায়|ঢাকায়|ঢাকার|\bdhaka\b|\bdaka\b/i, canonical: 'Dhaka' },
  { pattern: /চট্টগ্রাম|চট্রগ্রাম|চিটাগং|চিটাগাং|চাঁটগাঁ|চাটগা|চিটাগংয়ের|\bchattogram\b|\bchittagong\b/i, canonical: 'Chattogram' },
  { pattern: /কক্সবাজার|কক্স\s*বাজার|কক্স|\bcox'?s\s*bazar\b|\bcoxsbazar\b/i, canonical: "Cox's Bazar" },
  { pattern: /ফেনী|ফেনি|ফেনীর|\bfeni\b/i, canonical: 'Feni' },
  { pattern: /কুমিল্লা|কুমিল্লার|\bcomilla\b|\bcumilla\b/i, canonical: 'Comilla' },
  { pattern: /সিলেট|সিলেটের|\bsylhet\b/i, canonical: 'Sylhet' },
  { pattern: /নোয়াখালী|নোয়াখালী|নোয়াখালি|\bnoakhali\b/i, canonical: 'Noakhali' },
  { pattern: /রাজশাহী|রাজশাহি|\brajshahi\b/i, canonical: 'Rajshahi' },
  { pattern: /খুলনা|\bkhulna\b/i, canonical: 'Khulna' },
  { pattern: /বরিশাল|\bbarishal\b|\bbarisal\b/i, canonical: 'Barishal' },
  { pattern: /রংপুর|\brangpur\b/i, canonical: 'Rangpur' },
  { pattern: /বগুড়া|বগুড়া|\bbogura\b|\bbogra\b/i, canonical: 'Bogura' },
  { pattern: /ময়মনসিংহ|ময়মনসিংহ|\bmymensingh\b/i, canonical: 'Mymensingh' },
  { pattern: /চাঁদপুর|\bchandpur\b/i, canonical: 'Chandpur' },
  { pattern: /লক্ষ্মীপুর|লক্ষীপুর|\blakshmipur\b/i, canonical: 'Lakshmipur' },
  { pattern: /ব্রাহ্মণবাড়িয়া|ব্রাহ্মণবাড়িয়া|\bbrahmanbaria\b/i, canonical: 'Brahmanbaria' },
  { pattern: /যশোর|\bjashore\b|\bjessore\b/i, canonical: 'Jashore' },
];

function normalizeDigits(text: string): string {
  const bn = '০১২৩৪৫৬৭৮৯';
  const hi = '०१२३४५६७८९';
  return text
    .replace(/[০-৯]/g, (d) => String(bn.indexOf(d)))
    .replace(/[०-९]/g, (d) => String(hi.indexOf(d)));
}

function handleSelfCorrections(text: string): string {
  // If user says "সরি" or "ভুল বলছি" and repeats a clause, keep context but prioritize corrected tail
  const markers = /(?:সরি|sorry|ভুল\s*বলছি|আসলে\s*হবে|না\s+না)/i;
  if (!markers.test(text)) return text;
  const parts = text.split(markers);
  const head = parts[0] || '';
  const tail = parts.slice(1).join(' ').trim();
  return tail ? `${head} ${tail}` : text;
}

export function fallbackParseVoiceTranscript(
  rawTranscript: string,
  businessDate: string,
  operators: BusOperator[],
  places: string[],
  hintKind: VoiceEntryKind = 'sale',
): ParsedVoiceSale {
  const transcript = rawTranscript.trim();
  const correctedText = handleSelfCorrections(transcript);
  const norm = normalizeDigits(correctedText).toLowerCase();

  // 1. Operator detection (including common Bengali ASR mishearings)
  let matchedOperator = '';
  const operatorAliases: Array<{ pattern: RegExp; name: string }> = [
    {
      pattern: /\b(lal\s*sabuj|lalsabuj|lal\s*sabuz|lal\s*shobuj|shobuj)\b|লাল\s*সবুজ|লালসবুজ|লাল\s*সাবুজ|লাল\s*সুবুজ|লাল\s*সাপুজ|সবুজ|लाल\s*सबुज/i,
      name: 'Lal Sabuj',
    },
    {
      pattern: /\b(ena|enna|hena|ina)\b|এনা|এনার|এনে|অ্যানা|ইনা|হেনা|एना/i,
      name: 'Ena',
    },
    {
      pattern: /\b(imperial|emperial|imperiyal)\b|ইম্পেরিয়াল|ইম্পেরিয়াল|ইম্পিরিয়াল|এম্পেরিয়াল|ইম্পি|इम्पीरियल/i,
      name: 'Imperial',
    },
  ];

  for (const op of operators) {
    if (norm.includes(op.name.toLowerCase())) {
      matchedOperator = op.name;
      break;
    }
  }
  if (!matchedOperator) {
    for (const alias of operatorAliases) {
      if (alias.pattern.test(correctedText)) {
        const customOp = operators.find(
          (o) => o.name.toLowerCase() === alias.name.toLowerCase(),
        );
        matchedOperator = customOp?.name || '';
        break;
      }
    }
  }

  // 2. Coach number detection
  let matchedCoach = '';
  const opObj = operators.find(
    (o) => o.name.toLowerCase() === matchedOperator.toLowerCase(),
  );
  const candidateCoaches = opObj
    ? opObj.coaches
    : operators.flatMap((o) => o.coaches);

  for (const coach of candidateCoaches) {
    const cLower = coach.toLowerCase();
    if (norm.includes(cLower)) {
      matchedCoach = coach;
      break;
    }
  }
  if (!matchedCoach) {
    const ctgMatch = norm.match(/\b(\d{2,4})\s*(?:ctg|সিটিজি|চিটাগং|চট্টগ্রাম)\b/i);
    if (ctgMatch?.[1]) {
      const candidate = `${ctgMatch[1]} CTG`;
      const exact = candidateCoaches.find((c) => c.toLowerCase() === candidate.toLowerCase());
      matchedCoach = exact || candidate;
    }
  }
  if (!matchedCoach) {
    const coachMatch = norm.match(
      /(?:coach|কোচ|কোস|গাড়ি|গাড়ি|বাস|নাম্বার|নম্বর|number|कोच)\s*#?\s*([a-z0-9-]+(?:\s*ctg)?)/i,
    );
    if (coachMatch?.[1]) {
      matchedCoach = coachMatch[1].toUpperCase();
    }
  }
  if (!matchedCoach) {
    const standaloneNums = Array.from(norm.matchAll(/\b(\d{2,4})\b/g)).map((m) => m[1]);
    for (const num of standaloneNums) {
      const foundCoach = candidateCoaches.find((c) => c.split(/\s+/)[0] === num);
      if (foundCoach) {
        matchedCoach = foundCoach;
        break;
      }
    }
  }

  // 3. Travel date detection
  let travelDate = businessDate;
  if (/পরশু|day after tomorrow/i.test(norm)) {
    travelDate = addDays(businessDate, 2);
  } else if (/tomorrow|আগামীকাল|কালকে|কাল\b|कल/i.test(norm)) {
    travelDate = addDays(businessDate, 1);
  } else {
    const ordinalMatch =
      norm.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b(?=\s*(?:tarik|তারিখ|তারিখে|तारीख|date|of|,|$))/i) ||
      norm.match(/(?:date|tarik|তারিখ|তারিখে|तारीख)\s*(\d{1,2})/i);
    if (ordinalMatch?.[1]) {
      const dayNum = Number(ordinalMatch[1]);
      if (dayNum >= 1 && dayNum <= 31) {
        const [y, m, d] = businessDate.split('-').map(Number);
        let candidate = new Date(y, m - 1, dayNum);
        const todayDt = new Date(y, m - 1, d);
        if (candidate < todayDt) {
          candidate = new Date(y, m, dayNum);
        }
        travelDate = formatYyyyMmDd(candidate);
      }
    }
  }

  // 4. Places
  const placeHits: Array<{ index: number; place: string }> = [];
  for (const p of places) {
    const idx = norm.indexOf(p.toLowerCase());
    if (idx >= 0) {
      placeHits.push({ index: idx, place: p });
    }
  }
  for (const alias of PLACE_ALIASES) {
    const m = alias.pattern.exec(norm);
    if (m && !placeHits.some((h) => h.place.toLowerCase() === alias.canonical.toLowerCase())) {
      const matchingUserPlace = places.find(
        (p) => p.toLowerCase() === alias.canonical.toLowerCase(),
      );
      placeHits.push({ index: m.index, place: matchingUserPlace || alias.canonical });
    }
  }
  placeHits.sort((a, b) => a.index - b.index);

  let fromPlace = '';
  let toPlace = '';
  if (placeHits.length >= 2) {
    fromPlace = placeHits[0].place;
    toPlace = placeHits[1].place;
  } else if (placeHits.length === 1) {
    if (/থেকে|from/i.test(norm.slice(placeHits[0].index, placeHits[0].index + 24))) {
      fromPlace = placeHits[0].place;
    } else {
      toPlace = placeHits[0].place;
    }
  }

  // 5. Tickets count (use last match if speaker corrected themselves)
  let tickets = 0;
  const ticketMatches = Array.from(
    norm.matchAll(/(\d+)\s*(?:ticket|tickets|seat|seats|টিকেট|টিকিট|সিট|(?:টা|টি)(?!কা)|জন|टिकट)/gi),
  );
  if (ticketMatches.length > 0) {
    const last = ticketMatches[ticketMatches.length - 1];
    tickets = Math.max(1, Number(last[1]) || 1);
  } else {
    for (const [word, val] of Object.entries(NUMBER_WORDS)) {
      const re = new RegExp(
        `(?:^|\\s)${word}(?:টা|টি|জন)?\\s*(?:ticket|tickets|seat|seats|টিকেট|টিকিট|সিট|टिकट)?(?=\\s|$|,)`,
        'i',
      );
      if (
        re.test(norm) &&
        !new RegExp(`${word}\\s*(?:শ|শো|হাজার|তারিখ)`, 'i').test(norm)
      ) {
        tickets = val;
      }
    }
  }

  // 6. Total taka & cash received
  const amountMatches: Array<{ index: number; end: number; value: number }> = [];
  for (const match of norm.matchAll(/(\d+(?:\.\d+)?)\s*(?:taka|tk|টাকা|টাকার|टका|रुपये)/gi)) {
    amountMatches.push({
      index: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      value: Number(match[1]) || 0,
    });
  }
  for (const match of norm.matchAll(
    /([\p{L}\p{M}]+(?:[\s-]+[\p{L}\p{M}]+){0,5})\s*(?:taka|tk|টাকা|টাকার)/giu,
  )) {
    const value = parseSpokenNumber(match[1]);
    if (value !== null) {
      amountMatches.push({
        index: match.index ?? 0,
        end: (match.index ?? 0) + match[0].length,
        value,
      });
    }
  }
  amountMatches.sort((a, b) => a.index - b.index);
  const cashMarker = /(?:cash|নগদ|ক্যাশ|দিছে|দিয়েছে|দিয়েছে|পেলাম)/i.exec(norm);
  let cashReceived = 0;
  let cashReceivedSpecified = false;
  let cashAmountMatch: (typeof amountMatches)[number] | undefined;
  if (cashMarker) {
    const markerEnd = (cashMarker.index ?? 0) + cashMarker[0].length;
    const afterMarker = findNumberSequence(norm.slice(markerEnd));
    const textBeforeMarker = norm.slice(0, cashMarker.index ?? 0);
    const beforeMarker = /মোট|total|ভাড়া|ভাড়া|fare/i.test(textBeforeMarker)
      ? null
      : findNumberSequence(textBeforeMarker, true);
    cashAmountMatch = amountMatches.find((match) => match.index >= markerEnd);
    if (!cashAmountMatch && afterMarker === null) {
      cashAmountMatch = amountMatches.filter((match) => match.end <= (cashMarker.index ?? 0)).at(-1);
    }
    cashReceived = afterMarker ?? beforeMarker ?? 0;
    cashReceivedSpecified = afterMarker !== null || beforeMarker !== null;
  }
  const totalCandidates = amountMatches.filter(
    (match) => match !== cashAmountMatch,
  );
  const amountHasLabel = (
    match: (typeof amountMatches)[number],
    label: RegExp,
    beforeOnly = false,
  ) => {
    const start = Math.max(0, match.index - 35);
    const before = norm.slice(start, match.index);
    const priorLabel = before.match(label);
    if (priorLabel?.[0]) {
      const labelEnd = before.lastIndexOf(priorLabel[0]) + priorLabel[0].length;
      if (!/\d+(?:\.\d+)?\s*(?:taka|tk|টাকা|টাকার)/i.test(before.slice(labelEnd))) {
        return true;
      }
    }
    if (beforeOnly) return false;
    const after = norm.slice(match.end, Math.min(norm.length, match.end + 30));
    const nextLabel = after.match(label);
    if (!nextLabel?.[0]) return false;
    const labelIndex = after.indexOf(nextLabel[0]);
    return !/\d+(?:\.\d+)?\s*(?:taka|tk|টাকা|টাকার)/i.test(after.slice(0, labelIndex));
  };
  const hasNonTotalLabel = (match: (typeof amountMatches)[number]) =>
    amountHasLabel(match, /বাকি|বাকী|due|ডিউ|কমিশন|commission/i);
  const labeledTotal = totalCandidates.filter((match) =>
    amountHasLabel(match, /মোট|total|fare|ভাড়া|ভাড়া/i, true) && !hasNonTotalLabel(match),
  );
  const unlabeledTotals = totalCandidates.filter(
    (match) =>
      !hasNonTotalLabel(match) &&
      !amountHasLabel(match, /মোট|total|fare|ভাড়া|ভাড়া/i, true),
  );
  let totalTaka =
    labeledTotal.at(-1)?.value ?? (unlabeledTotals.length === 1 ? unlabeledTotals[0].value : 0);
  if (totalTaka === 0 && !amountMatches.length) {
    const totalText = cashMarker ? norm.slice(0, cashMarker.index ?? 0) : norm;
    for (const item of SPOKEN_AMOUNTS) {
      if (item.pattern.test(totalText)) {
        totalTaka = item.value;
        break;
      }
    }
  }

  const dueMarker = /বাকি|বাকী|due|ডিউ/i.exec(norm);
  let due = 0;
  if (dueMarker) {
    const markerIndex = dueMarker.index ?? 0;
    const markerEnd = markerIndex + dueMarker[0].length;
    const followingDueAmount = amountMatches.find(
      (match) =>
        match !== cashAmountMatch &&
        match.index >= markerEnd &&
        match.index - markerEnd <= 20 &&
        !/(?:cash|নগদ|ক্যাশ)/i.test(norm.slice(markerEnd, match.index)),
    );
    const precedingDueAmount = amountMatches
      .filter(
        (match) =>
          match !== cashAmountMatch &&
          match.end <= markerIndex &&
          markerIndex - match.end <= 20 &&
          !amountMatches.some(
            (other) =>
              other !== match && other.index >= match.end && other.end <= markerIndex,
          ),
      )
      .at(-1);
    due = followingDueAmount?.value ?? precedingDueAmount?.value ?? 0;
  }
  const dueMatch = norm.match(
    /(\d+(?:\.\d+)?)\s*(?:taka\s*)?(?:due|baki|বাকি|বাকী|ডিউ)|(?:due|baki|বাকি|বাকী|ডিউ)\s*(\d+(?:\.\d+)?)/i,
  );
  if (!dueMarker && dueMatch) {
    due = Number(dueMatch[1] || dueMatch[2]) || 0;
  }

  // 7. Intent detection: Bikash vs Expense vs Ticket Sale
  const hasSaleSignals = Boolean(
    matchedOperator ||
      matchedCoach ||
      placeHits.length > 0 ||
      /(?:ticket|tickets|seat|টিকেট|টিকিট|সিট|কোচ|গাড়ি)/i.test(norm),
  );
  const mentionsBikash = /বিকাশ|বিকাশে|বিকাস|bikash|bkash/i.test(norm);
  const mentionsTaken = /নিলাম|নিয়েছি|নিয়েছি|পেয়েছি|পেয়েছি|জমা\s*দিছে|taken/i.test(norm);
  const mentionsGiven = /দিলাম|দিয়েছি|দিয়েছি|পাঠালাম|ধার|given/i.test(norm);
  const mentionsExpense = /খরচ|নাস্তা|চা|পানি|ভাড়া|ভাড়া|বিল|বেতন|কুলি|expense/i.test(norm);

  let entryKind: VoiceEntryKind = hintKind;
  if (mentionsBikash && !hasSaleSignals) {
    entryKind = 'bikash';
  } else if ((mentionsExpense || mentionsGiven || mentionsTaken) && !hasSaleSignals) {
    entryKind = 'expense';
  } else if (hasSaleSignals) {
    entryKind = 'sale';
  }

  let expenseType: ExpenseEntryType = 'expense';
  if (mentionsTaken) expenseType = 'taken';
  else if (mentionsGiven) expenseType = 'given';

  let personName = '';
  if (entryKind === 'expense' && (expenseType === 'given' || expenseType === 'taken')) {
    const personMatch = correctedText.match(/^([A-Za-z\u0980-\u09FF]+?)(?:কে|র)?(?:\s|$)/i);
    if (personMatch?.[1]) {
      personName = personMatch[1].trim();
    }
  }

  const cleanReason = normalizeDigits(transcript)
    .replace(/\d+(?:\.\d+)?\s*(?:taka|tk|টাকা|টাকার)?/gi, '')
    .replace(
      /(?:খরচ|expense|বিকাশে?|বিকাশ|বিকাস|bikash|bkash|নিলাম|নিয়েছি|নিয়েছি|পেয়েছি|পেয়েছি|দিলাম|দিয়েছি|দিয়েছি|পাঠালাম|ধার)/gi,
      '',
    )
    .trim();

  return {
    entryKind,
    transcript,
    operator: matchedOperator,
    coachNumber: matchedCoach,
    travelDate,
    fromPlace,
    toPlace,
    tickets,
    totalTaka,
    cashReceived,
    cashReceivedSpecified,
    due,
    expenseType,
    personName,
    reason: entryKind === 'expense' && expenseType === 'expense' ? cleanReason || transcript : '',
    bikashNote: entryKind === 'bikash' ? cleanReason || transcript : '',
    amount: totalTaka || due,
  };
}
