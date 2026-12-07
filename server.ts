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

    const systemInstruction = `You are a fast, accurate bus ticket counter assistant for "Tuhin Enterprise Hisab Nikash" in Bangladesh.
The counter agent may speak in English, Bengali (বাংলা), Hindi (हिन्दी), or a mix (Banglish/Hinglish).
Extract a single ticket sale entry from the speech/audio.

Context:
- Today's business date: ${businessDate}
- Known operators & coaches: ${JSON.stringify(operators)}
- Known places: ${JSON.stringify(places)}

Rules:
1. Match operator names across languages (e.g., "লাল সবুজ" / "लाल सबुज" / "Lal Sabuj" -> "Lal Sabuj"; "এনা" / "एना" / "Ena" -> "Ena"; "ইম্পেরিয়াল" / "Imperial" -> "Imperial"). If another operator is spoken, capitalize cleanly.
2. Match coach numbers carefully (e.g., "205 CTG", "205 চট্রগ্রাম", "দুইশ পাঁচ চিটাগং" -> "205 CTG"; "792", "580", etc.).
3. Parse travelDate into YYYY-MM-DD relative to ${businessDate}. For example, if today is ${businessDate} and the user says "fifteenth" / "১৫ তারিখ" / "15 tarik", pick the 15th of the current month (or next month if that day has already passed in the current month, up to 30 days ahead). If "today" / "আজ" / "aaj", use ${businessDate}. If "tomorrow" / "কাল" / "kal", use tomorrow's date. If no date is spoken, default to ${businessDate}.
4. Parse fromPlace and toPlace if spoken (matching known places like Dhaka, Chattogram, Cox's Bazar, Sylhet, Feni, Comilla, etc., or transliterating cleanly to English). Leave empty string "" if not mentioned.
5. Parse tickets (integer count, default 1 if unspecified or unclear).
6. Parse totalTaka (total fare amount in Taka, numeric).
7. Parse cashReceived: if cash amount is mentioned, use it; otherwise if totalTaka > 0, set cashReceived equal to totalTaka.
8. Parse due: default to 0 unless the user explicitly speaks a due/baki amount. Never calculate due automatically from totalTaka minus cashReceived.
9. Return the exact transcribed text in "transcript" so the agent can verify what was heard.`;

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
