import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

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

    const transcript = typeof body.transcript === 'string' ? body.transcript.trim().slice(0, 1000) : '';
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.slice(0, 8_000_000) : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.slice(0, 100) : 'audio/webm';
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

    const systemInstruction = `You are a smart, error-correcting bus ticket counter assistant for "Counter Hisab Nikash (Tuhin Enterprise)" in Bangladesh.
The counter agent speaks mostly in Bengali (বাংলা), or a mix of Bengali, Banglish, English, and Hindi.
Speech recognition or audio may contain background noise, accent variations, homophone typos, or cut-off words from network lag.
Your job is to intelligently correct mistakes, infer what the agent meant using the counter context, and return clean structured fields.

Context:
- Today's business date: ${businessDate}
- Known operators & coaches: ${JSON.stringify(operators)}
- Known places: ${JSON.stringify(places)}

Smart Correction & Extraction Rules:
1. Operator correction: Fix phonetic/ASR mistakes across Bengali & English:
   - "এনা", "এনে", "অ্যানা", "ইনা", "হেনা", "ena" -> "Ena"
   - "লাল সবুজ", "লালসবুজ", "লাল সাবুজ", "লাল সুবুজ", "লাল সাপুজ", "lal sabuj" -> "Lal Sabuj"
   - "ইম্পেরিয়াল", "ইম্পেরিয়াল", "ইম্পিরিয়াল", "এম্পেরিয়াল", "imperial" -> "Imperial"
   - Or best fuzzy match against Known operators.
2. Coach number correction: Match coach numbers accurately (e.g., "২০৫ সিটিজি", "দুইশো পাঁচ চিটাগং", "205 chittagong" -> "205 CTG"; "৭৯২" -> "792"; "৫৮০" -> "580"). Prefer exact/closest match in the matched operator's coaches list.
3. Travel date: Parse travelDate into YYYY-MM-DD relative to ${businessDate}:
   - "আজ" / "আজকে" / "today" -> ${businessDate}
   - "কাল" / "কালকে" / "আগামীকাল" / "tomorrow" -> +1 day from ${businessDate}
   - "পরশু" / "আগামী পরশু" -> +2 days from ${businessDate}
   - "১৫ তারিখ" / "পনেরো তারিখ" / "fifteenth" -> 15th of current month (or next month if passed, within 30 days). Default to ${businessDate} if not mentioned.
4. From & To places: Translate/correct Bengali place names to standard English names matching Known places where possible:
   - "ঢাকা" -> "Dhaka", "চট্টগ্রাম"/"চিটাগং"/"চিটাগাং" -> "Chattogram", "কক্সবাজার"/"কক্স" -> "Cox's Bazar", "ফেনী"/"ফেনি" -> "Feni", "কুমিল্লা" -> "Comilla", "সিলেট" -> "Sylhet", "নোয়াখালী" -> "Noakhali", "রাজশাহী" -> "Rajshahi", "খুলনা" -> "Khulna", "বরিশাল" -> "Barishal", "রংপুর" -> "Rangpur", "বগুড়া" -> "Bogura", "ময়মনসিংহ" -> "Mymensingh", "চাঁদপুর" -> "Chandpur", "লক্ষ্মীপুর" -> "Lakshmipur", "ব্রাহ্মণবাড়িয়া" -> "Brahmanbaria".
   - Watch for "X থেকে Y" / "X টু Y" / "from X to Y". Leave "" if not mentioned.
5. Tickets count: Parse spoken Bengali/English counts ("একটা"/"একটি" = 1, "দুটো"/"দুইটা" = 2, "তিনটা" = 3, etc.). Default to 1 if unspecified.
6. Total taka: Understand Bengali spoken amounts ("পাঁচশো" = 500, "সাড়ে পাঁচশো" = 550, "বারোশো" = 1200, "পনেরোশো" = 1500, "দেড় হাজার" = 1500, "দুই হাজার" = 2000, "আড়াই হাজার" = 2500).
7. Cash received: If cash/নগদ/পেলাম/দিছে amount is spoken, use it; otherwise if totalTaka > 0, set cashReceived equal to totalTaka.
8. Due: Default to 0 unless explicitly spoken ("বাকি"/"বাকী"/"due"). NEVER auto-calculate due as totalTaka minus cashReceived.
9. Corrected transcript: Return the clean, corrected, natural transcription of what the agent meant in "transcript".`;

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
          ? `Listen to the audio and also consider this speech text: "${transcript}". Extract the bus ticket sale fields.`
          : 'Listen to this bus ticket counter voice entry (Bengali, Hindi, or English) and extract the ticket sale fields.',
      });
    } else {
      parts.push({
        text: `Parse this bus ticket counter voice entry into structured fields: "${transcript}"`,
      });
    }

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: { parts },
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: {
              type: Type.STRING,
              description: 'Exact text understood from the speech or audio.',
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
              description: 'Origin place name, or empty string if not mentioned.',
            },
            toPlace: {
              type: Type.STRING,
              description: 'Destination place name, or empty string if not mentioned.',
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
          },
          required: [
            'transcript',
            'operator',
            'coachNumber',
            'travelDate',
            'fromPlace',
            'toPlace',
            'tickets',
            'totalTaka',
            'cashReceived',
            'due',
          ],
        },
      },
    });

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
