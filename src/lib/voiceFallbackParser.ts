import type { BusOperator, ParsedVoiceSale } from '../types/ledger';
import { addDays, formatYyyyMmDd } from './businessDay';

const NUMBER_WORDS: Record<string, number> = {
  one: 1, a: 1, single: 1, ek: 1, ekta: 1, এক: 1, একটা: 1, একটি: 1, एक: 1,
  two: 2, couple: 2, dui: 2, duita: 2, do: 2, দুই: 2, দুইটা: 2, দুটো: 2, দুটি: 2, दो: 2,
  three: 3, tin: 3, tinta: 3, teen: 3, তিন: 3, তিনটা: 3, তিনটি: 3, तीन: 3,
  four: 4, char: 4, charta: 4, চার: 4, চারটা: 4, চারটি: 4, चार: 4,
  five: 5, pach: 5, pachta: 5, paanch: 5, পাঁচ: 5, পাঁচটা: 5, পাঁচটি: 5, पांच: 5,
  six: 6, choy: 6, chhe: 6, ছয়: 6, ছয়: 6, ছয়টা: 6, छह: 6,
  seven: 7, sat: 7, saat: 7, সাত: 7, সাতটা: 7, सात: 7,
  eight: 8, aat: 8, aath: 8, আট: 8, আটটা: 8, आठ: 8,
  nine: 9, noy: 9, nau: 9, নয়: 9, নয়: 9, नौ: 9,
  ten: 10, dosh: 10, das: 10, দশ: 10, দশটা: 10, दस: 10,
};

function normalizeDigits(text: string): string {
  const bn = '০১২৩৪৫৬৭৮৯';
  const hi = '०१२३४५६७८९';
  return text
    .replace(/[০-৯]/g, (d) => String(bn.indexOf(d)))
    .replace(/[०-৯]/g, (d) => String(hi.indexOf(d)));
}

export function fallbackParseVoiceTranscript(
  rawTranscript: string,
  businessDate: string,
  operators: BusOperator[],
  places: string[],
): ParsedVoiceSale {
  const transcript = rawTranscript.trim();
  const norm = normalizeDigits(transcript).toLowerCase();

  // 1. Operator detection
  let matchedOperator = '';
  const operatorAliases: Array<{ pattern: RegExp; name: string }> = [
    { pattern: /\b(lal\s*sabuj|lalsabuj)\b|লাল\s*সবুজ|लाल\s*सबुज/i, name: 'Lal Sabuj' },
    { pattern: /\b(ena)\b|এনা|एना/i, name: 'Ena' },
    { pattern: /\b(imperial)\b|ইম্পেরিয়াল|ইম্পেরিয়াল|इम्पीरियल/i, name: 'Imperial' },
  ];

  for (const op of operators) {
    if (norm.includes(op.name.toLowerCase())) {
      matchedOperator = op.name;
      break;
    }
  }
  if (!matchedOperator) {
    for (const alias of operatorAliases) {
      if (alias.pattern.test(transcript)) {
        matchedOperator = alias.name;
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
    const coachMatch = norm.match(/(?:coach|গাড়ি|গাড়ি|কোস|कोच)\s*#?\s*([a-z0-9-]+(?:\s*ctg)?)/i);
    if (coachMatch?.[1]) {
      matchedCoach = coachMatch[1].toUpperCase();
    }
  }

  // 3. Travel date detection
  let travelDate = businessDate;
  if (/tomorrow|কাল|আগামীকাল|कल/i.test(norm)) {
    travelDate = addDays(businessDate, 1);
  } else {
    const ordinalMatch = norm.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b(?=\s*(?:tarik|তারিখ|तारीख|date|of|,|$))/i)
      || norm.match(/(?:date|tarik|তারিখ|तारीख)\s*(\d{1,2})/i);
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
  let fromPlace = '';
  let toPlace = '';
  const foundPlaces = places.filter((p) => norm.includes(p.toLowerCase()));
  if (foundPlaces.length >= 2) {
    fromPlace = foundPlaces[0];
    toPlace = foundPlaces[1];
  } else if (foundPlaces.length === 1) {
    toPlace = foundPlaces[0];
  }

  // 5. Tickets count
  let tickets = 1;
  const ticketNumMatch = norm.match(/(\d+)\s*(?:ticket|tickets|seat|seats|টিকেট|টিকিট|সিট|टिकट)/i);
  if (ticketNumMatch?.[1]) {
    tickets = Math.max(1, Number(ticketNumMatch[1]));
  } else {
    for (const [word, val] of Object.entries(NUMBER_WORDS)) {
      const re = new RegExp(`(?:^|\\s)${word}\\s*(?:ticket|tickets|seat|seats|টিকেট|টিকিট|সিট|टिकट)`, 'i');
      if (re.test(norm)) {
        tickets = val;
        break;
      }
    }
  }

  // 6. Total taka & cash received
  let totalTaka = 0;
  const takaMatch = norm.match(/(\d+(?:\.\d+)?)\s*(?:taka|tk|টাকা|रुपये|टका)/i);
  if (takaMatch?.[1]) {
    totalTaka = Number(takaMatch[1]);
  } else {
    // Look for largest standalone number >= 50 that isn't the coach number
    const nums = Array.from(norm.matchAll(/\b(\d+)\b/g))
      .map((m) => Number(m[1]))
      .filter((n) => n >= 50 && String(n) !== matchedCoach.replace(/\D/g, ''));
    if (nums.length > 0) {
      totalTaka = Math.max(...nums);
    }
  }

  const cashReceived = totalTaka;
  let due = 0;
  const dueMatch = norm.match(/(\d+(?:\.\d+)?)\s*(?:due|baki|বাকি|बाकी)/i);
  if (dueMatch?.[1]) {
    due = Number(dueMatch[1]) || 0;
  }

  return {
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
  };
}
