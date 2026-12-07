import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt === maxAttempts) break;
      await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
  throw lastErr;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.post('/api/parse-voice', async (req, res) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Invalid request body' });
      return;
    }

    const transcript = typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 1200) : '';
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.slice(0, 8_000_000) : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.slice(0, 100) : 'audio/webm';
    const hintKind =
      body.hintKind === 'expense' || body.hintKind === 'bikash' ? body.hintKind : 'sale';
    const businessDate =
      typeof body.businessDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.businessDate)
        ? body.businessDate
        : new Date().toISOString().slice(0, 10);

    const operators = Array.isArray(body.operators)
      ? body.operators
          .slice(0, 50)
          .map((op: unknown) => {
            if (!op || typeof op !== 'object') return null;
            const o = op as Record<string, unknown>;
            const name = typeof o.name === 'string' ? o.name.slice(0, 80) : '';
            const coaches = Array.isArray(o.coaches)
              ? o.coaches.filter((c): c is string => typeof c === 'string').slice(0, 100)
              : [];
            return name ? { name, coaches } : null;
          })
          .filter(Boolean)
      : [];

    const places = Array.isArray(body.places)
      ? body.places.filter((p: unknown): p is string => typeof p === 'string').slice(0, 100)
      : [];

    if (!transcript && !audioBase64) {
      res.status(400).json({ error: 'Please provide speech transcript or audio recording.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server.',
        code: 'NO_GEMINI_KEY',
      });
      return;
    }

    const systemInstruction = `You are an expert, error-correcting Bengali bus ticket counter AI assistant for "কাউন্টার হিসাব নিকাশ" in Bangladesh.
The user speaks in Bengali (বাংলা), Banglish, or mixed Bengali/English at a busy, noisy bus counter, often with speech-to-text typos, stutters, self-corrections ("না সরি..."), background chatter, or dropped words from network lag.

Context:
- Today's business date: ${businessDate}
- Active UI section hint (only use if speech is genuinely ambiguous): ${hintKind}
- Known operators & coaches: ${JSON.stringify(operators)}
- Known places: ${JSON.stringify(places)}

Your Job:
1. Listen carefully to the raw audio (when provided) AND/OR read the noisy ASR transcript. If raw audio is present and disagrees with noisy ASR text, ALWAYS trust what the speaker actually said in the audio.
2. Automatically fix Bengali spelling, phonetic ASR errors, and mid-sentence self-corrections (e.g., "দুইটা টিকিট সরি তিনটা" -> 3 tickets; "পাঁচশো না ছয়শো" -> 600).
3. Classify intent into "entryKind":
   - "sale": ticket sale (bus operator, coach, route, ticket count, fare, or default if general counter sale).
   - "expense": counter expense ("খরচ", "চা/নাস্তা", "বিল", "ভাড়া") OR person money given ("দিলাম", "ধার") OR person money taken ("নিলাম", "পেলাম", "জমা") when no ticket sale is being logged.
   - "bikash": money owed to Bikash ("বিকাশ", "বিকাশে পাবে", "বিকাশ বাকি") when no ticket sale is being logged.
4. For "sale":
   - Fix phonetic operator names ("এনা"/"হেনা"/"ইনা"/"অ্যানা" -> "Ena", "লাল সবুজ"/"লালসবুজ"/"সাবুজ" -> "Lal Sabuj", "ইম্পেরিয়াল"/"এম্পেরিয়াল" -> "Imperial", or closest Known operator).
   - Fix coach numbers ("২০৫ সিটিজি"/"দুইশো পাঁচ চিটাগং" -> "205 CTG", "৭৯২" -> "792", matching operator coaches).
   - Parse travelDate into YYYY-MM-DD relative to ${businessDate} ("আজ"=today, "কাল"/"আগামীকাল"=+1 day, "পরশু"=+2 days, "১৫ তারিখ"=15th). Default to ${businessDate}.
   - Translate/normalize Bangladeshi places into Known places ("ঢাকা"->"Dhaka", "চট্টগ্রাম"/"চিটাগং"->"Chattogram", "কক্সবাজার"->"Cox's Bazar", "ফেনী"->"Feni", "কুমিল্লা"->"Comilla", "সিলেট"->"Sylhet", "নোয়াখালী"->"Noakhali").
   - Parse Bengali spoken amounts accurately ("পাঁচশো"=500, "সাড়ে পাঁচশো"=550, "বারোশো"=1200, "দেড় হাজার"=1500, "পৌনে দুই হাজার"=1750, "আড়াই হাজার"=2500).
   - If cashReceived is not separately spoken and totalTaka > 0, set cashReceived = totalTaka.
   - NEVER auto-calculate due = totalTaka - cashReceived. Set due = 0 unless explicitly spoken ("বাকি"/"due").
5. For "expense": set expenseType ("expense" | "given" | "taken"), personName, reason, and amount.
6. For "bikash": set bikashNote (short clean summary) and amount.
7. Set "transcript" to the cleaned, corrected Bengali/English sentence of what the user meant, and "correctionNote" to a concise 1-line note of key corrections (or "" if none).`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (audioBase64) {
      const cleanMime = mimeType.split(';')[0] || 'audio/webm';
      parts.push({
        inlineData: {
          mimeType: cleanMime,
          data: audioBase64,
        },
      });
      parts.push({
        text: transcript
          ? `Listen to the voice audio (primary truth) and also check this live browser speech text: "${transcript}". Correct any errors and extract all ledger fields.`
          : 'Listen carefully to this noisy Bengali bus counter voice recording, ignore background chatter, correct errors, and extract all ledger fields.',
      });
    } else {
      parts.push({
        text: `Correct speech recognition errors and extract counter ledger fields from: "${transcript}"`,
      });
    }

    const response = await withRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              entryKind: {
                type: Type.STRING,
                enum: ['sale', 'expense', 'bikash'],
                description: 'Detected ledger section intent.',
              },
              transcript: {
                type: Type.STRING,
                description: 'Cleaned, error-corrected transcription of what the user meant.',
              },
              correctionNote: {
                type: Type.STRING,
                description: 'Brief summary of any auto-corrections applied, or empty string.',
              },
              operator: {
                type: Type.STRING,
                description: 'Matched bus operator name (e.g. Ena, Lal Sabuj, Imperial).',
              },
              coachNumber: {
                type: Type.STRING,
                description: 'Coach number (e.g. 205 CTG, 792, 580).',
              },
              travelDate: {
                type: Type.STRING,
                description: 'Travel date in YYYY-MM-DD format.',
              },
              fromPlace: {
                type: Type.STRING,
                description: 'Origin place name, or empty string.',
              },
              toPlace: {
                type: Type.STRING,
                description: 'Destination place name, or empty string.',
              },
              tickets: {
                type: Type.NUMBER,
                description: 'Number of tickets sold.',
              },
              totalTaka: {
                type: Type.NUMBER,
                description: 'Total ticket fare in Taka.',
              },
              cashReceived: {
                type: Type.NUMBER,
                description: 'Cash received in Taka.',
              },
              due: {
                type: Type.NUMBER,
                description: 'Manual due amount in Taka, defaulting to 0 unless explicitly spoken.',
              },
              expenseType: {
                type: Type.STRING,
                enum: ['expense', 'given', 'taken'],
                description: 'Expense type when entryKind is expense.',
              },
              personName: {
                type: Type.STRING,
                description: 'Person name when entryKind is expense.',
              },
              reason: {
                type: Type.STRING,
                description: 'Reason or note when entryKind is expense.',
              },
              bikashNote: {
                type: Type.STRING,
                description: 'Note when entryKind is bikash.',
              },
              amount: {
                type: Type.NUMBER,
                description: 'Amount in Taka when entryKind is expense or bikash.',
              },
            },
            required: [
              'entryKind',
              'transcript',
              'correctionNote',
              'operator',
              'coachNumber',
              'travelDate',
              'fromPlace',
              'toPlace',
              'tickets',
              'totalTaka',
              'cashReceived',
              'due',
              'expenseType',
              'personName',
              'reason',
              'bikashNote',
              'amount',
            ],
          },
        },
      }),
    );

    const jsonText = (response.text ?? '{}').trim();
    const parsed = JSON.parse(jsonText);
    res.json({ parsed });
  } catch (err) {
    console.error('Error parsing voice input:', err);
    const message = err instanceof Error ? err.message : 'Failed to parse voice input';
    res.status(500).json({ error: message });
  }
});

async function startServer() {
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: disableHmr
        ? [
            {
              name: 'disable-hmr-client-ws',
              enforce: 'post',
              transform(code, id) {
                if (
                  id.endsWith('client.mjs') &&
                  code.includes('transport.connect(createHMRHandler(handleMessage))')
                ) {
                  const patched = code
                    .replace(
                      'transport.connect(createHMRHandler(handleMessage))',
                      'void 0',
                    )
                    .replace(
                      'else throw new SendBeforeConnectError("send was called before connect");',
                      'else return;',
                    );
                  return {
                    code: patched,
                    map: null,
                  };
                }
                return null;
              },
            },
          ]
        : [],
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: disableHmr ? false : { server: httpServer },
        hmr: disableHmr ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
