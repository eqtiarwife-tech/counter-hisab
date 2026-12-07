import type {
  BusOperator,
  ExpenseEntryType,
  ParsedVoiceSale,
  VoiceEntryKind,
} from '../types/ledger';
import { addDays, formatYyyyMmDd } from './businessDay';

const NUMBER_WORDS: Record<string, number> = {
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
};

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
        matchedOperator = customOp ? customOp.name : alias.name;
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
  let tickets = 1;
  const ticketMatches = Array.from(
    norm.matchAll(/(\d+)\s*(?:ticket|tickets|seat|seats|টিকেট|টিকিট|সিট|টা\s*টিকিট|টি\s*টিকিট|টা|টি|জন|टिकट)/gi),
  );
  if (ticketMatches.length > 0) {
    const last = ticketMatches[ticketMatches.length - 1];
    tickets = Math.max(1, Number(last[1]) || 1);
  } else {
    for (const [word, val] of Object.entries(NUMBER_WORDS)) {
      const re = new RegExp(
        `(?:^|\\s)${word}\\s*(?:ticket|tickets|seat|seats|টিকেট|টিকিট|সিট|টা\\s*টিকিট|টি\\s*টিকিট|टिकट)?(?=\\s|$|,)`,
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
  let totalTaka = 0;
  const takaMatches = Array.from(norm.matchAll(/(\d+(?:\.\d+)?)\s*(?:taka|tk|টাকা|টাকার|टका|रुपये)/gi));
  if (takaMatches.length > 0) {
    totalTaka = Number(takaMatches[takaMatches.length - 1][1]) || 0;
  } else {
    for (const item of SPOKEN_AMOUNTS) {
      if (item.pattern.test(norm)) {
        totalTaka = item.value;
        break;
      }
    }
  }
  if (totalTaka === 0) {
    const coachDigits = matchedCoach.replace(/\D/g, '');
    const nums = Array.from(norm.matchAll(/\b(\d+)\b/g))
      .map((m) => Number(m[1]))
      .filter((n) => n >= 10 && String(n) !== coachDigits);
    if (nums.length > 0) {
      totalTaka = nums[nums.length - 1];
    }
  }

  let cashReceived = totalTaka;
  const cashMatch = norm.match(
    /(?:cash|নগদ|ক্যাশ|দিছে|দিয়েছে|দিয়েছে|পেলাম)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:নগদ|ক্যাশ|দিছে|দিয়েছে|দিয়েছে|পেলাম)/i,
  );
  if (cashMatch) {
    const cVal = Number(cashMatch[1] || cashMatch[2]);
    if (cVal > 0) cashReceived = cVal;
  }

  let due = 0;
  const dueMatch = norm.match(
    /(\d+(?:\.\d+)?)\s*(?:taka\s*)?(?:due|baki|বাকি|বাকী|ডিউ)|(?:due|baki|বাকি|বাকী|ডিউ)\s*(\d+(?:\.\d+)?)/i,
  );
  if (dueMatch) {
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
    const personMatch = correctedText.match(
      /^([A-Za-z\u0980-\u09FF]+)(?:কে|ের|ের\s+কাছ)?\s+(?:থেকে\s+)?(?:দিলাম|দিয়েছি|দিয়েছি|নিলাম|নিয়েছি|নিয়েছি|পেয়েছি|পেয়েছি|ধার)/i,
    );
    if (personMatch?.[1]) {
      personName = personMatch[1].trim();
    }
  }

  const cleanReason = transcript
    .replace(/\d+(?:\.\d+)?\s*(?:taka|tk|টাকা|টাকার)?/gi, '')
    .trim();

  return {
    entryKind,
    transcript,
    operator: matchedOperator || operators[0]?.name || 'Ena',
    coachNumber: matchedCoach,
    travelDate,
    fromPlace,
    toPlace,
    tickets,
    totalTaka,
    cashReceived,
    due,
    expenseType,
    personName,
    reason: entryKind === 'expense' ? cleanReason || transcript : '',
    bikashNote: entryKind === 'bikash' ? cleanReason || transcript : '',
    amount: totalTaka || due,
  };
}
