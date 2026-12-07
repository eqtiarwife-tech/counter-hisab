import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';
import { GoogleGenAI, Modality, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

function getApiKey(): string | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return apiKey;
}

const apiKey = getApiKey();

const sharedAi = apiKey
  ? new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

const liveAi = apiKey
  ? new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

function getGeminiClient(): GoogleGenAI | null {
  if (sharedAi) return sharedAi;
  const freshKey = getApiKey();
  if (!freshKey) return null;
  return new GoogleGenAI({
    apiKey: freshKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getLiveGeminiClient(): GoogleGenAI | null {
  if (liveAi) return liveAi;
  const freshKey = getApiKey();
  if (!freshKey) return null;
  return new GoogleGenAI({
    apiKey: freshKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withModelFallback<T>(
  models: string[],
  fn: (model: string) => Promise<T>,
): Promise<T> {
  let lastErr: unknown;
  for (const model of models) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        return await fn(model);
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        // Immediately switch model on 503/404/429 instead of sleeping long
        if (msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('404')) {
          break;
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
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
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.slice(0, 100) : 'audio/wav';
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
The user speaks quickly in Bengali (বাংলা), Banglish, or mixed Bengali/English at a noisy bus counter. Pronunciation may be unclear, words may be slurred, background chatter may exist, or network lag may clip words.

Context:
- Today's business date: ${businessDate}
- Active UI section hint (use if speech is ambiguous): ${hintKind}
- Known operators & coaches: ${JSON.stringify(operators)}
- Known places: ${JSON.stringify(places)}

CRITICAL RULES (Context Guessing & Auto-Correction):
1. Listen carefully to the raw audio (when provided) AND inspect the live speech transcript (when provided). If audio and noisy speech text disagree, trust the clearest meaning from BOTH combined.
2. NEVER give up or fail if a word is muffled, misspelled, or incomplete. ALWAYS guess the most likely intended Bengali/English word and ledger value from bus counter context, known operators, coaches, and routes!
3. Fix Bengali/Banglish speech recognition mistakes, phonetic errors, and mid-sentence self-corrections (e.g. "দুইটা সরি তিনটা" -> 3; "পাঁচশো না ছয়শো" -> 600).
4. Classify "entryKind" accurately:
   - "sale": ticket sale (bus operator, coach, route, ticket count, fare, or general sale).
   - "expense": counter expense ("খরচ", "চা", "নাস্তা", "বিল", "ভাড়া", "পানি", "কুলি") OR money given to person ("দিলাম", "ধার") OR money taken from person ("নিলাম", "পেলাম", "জমা") when NOT selling a ticket.
   - "bikash": money owed to Bikash ("বিকাশ", "বিকাশে", "বিকাশে পাবে", "বিকাশ বাকি") when NOT selling a ticket.
5. For "sale":
   - Match phonetic operator names to Known operators ("এনা"/"হেনা"/"ইনা"/"অ্যানা"/"আনা" -> "Ena", "লাল সবুজ"/"সাবুজ"/"সবুজ" -> "Lal Sabuj", "ইম্পেরিয়াল"/"এম্পেরিয়াল"/"ইম্পি" -> "Imperial"). If a route/coach/ticket sale is mentioned without a clear operator, pick the closest or first Known operator.
   - Match coach numbers ("২০৫ সিটিজি"/"দুইশো পাঁচ চিটাগং" -> "205 CTG", "৭৯২" -> "792").
   - Parse travelDate into YYYY-MM-DD relative to ${businessDate} ("আজ"=today, "কাল"/"আগামীকাল"=+1 day, "পরশু"=+2 days, "১৫ তারিখ"=15th). Default to ${businessDate}.
   - Normalize places into Known places ("ঢাকা"->"Dhaka", "চট্টগ্রাম"/"চিটাগং"/"চাটগা"->"Chattogram", "কক্সবাজার"/"কক্স"->"Cox's Bazar", "ফেনী"->"Feni", "কুমিল্লা"->"Comilla", "সিলেট"->"Sylhet", "নোয়াখালী"->"Noakhali").
   - Parse Bengali spoken amounts accurately ("পাঁচশো"=500, "সাড়ে পাঁচশো"=550, "বারোশো"=1200, "দেড় হাজার"=1500, "পৌনে দুই হাজার"=1750, "আড়াই হাজার"=2500).
   - Default tickets = 1 if a ticket sale is implied without a spoken ticket count.
   - If cashReceived is not separately spoken and totalTaka > 0, set cashReceived = totalTaka.
   - NEVER auto-calculate due = totalTaka - cashReceived. Set due = 0 unless explicitly spoken ("বাকি"/"due").
6. For "expense": set expenseType ("expense" | "given" | "taken"), personName, reason, and amount.
7. For "bikash": set bikashNote (short clean summary) and amount.
8. Set "transcript" to the cleaned, corrected sentence of what the user meant (never empty if anything was spoken), and "correctionNote" to a concise 1-line note of key corrections or guessed words (or "" if none).`;

    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (audioBase64) {
      const cleanMime = mimeType.split(';')[0] || 'audio/wav';
      parts.push({
        inlineData: {
          mimeType: cleanMime,
          data: audioBase64,
        },
      });
      parts.push({
        text: transcript
          ? `Listen to the voice audio AND check this live recognized text: "${transcript}". Fix unclear words using context, guess the most likely meaning if uncertain, and extract all ledger fields.`
          : 'Listen carefully to this Bengali bus counter voice recording. Even if pronunciation is unclear or noisy, guess the most likely meaning from counter context and extract all ledger fields.',
      });
    } else {
      parts.push({
        text: `Correct speech recognition errors, guess any unclear words from bus counter context, and extract counter ledger fields from: "${transcript}"`,
      });
    }

    const response = await withModelFallback(
      ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
      (model) =>
        ai.models.generateContent({
          model,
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
                  description: 'Brief summary of auto-corrections or context guesses, or empty string.',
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
  const liveWss = new WebSocketServer({ noServer: true });

  liveWss.on('connection', (clientWs) => {
    const live = getLiveGeminiClient();
    if (!live) {
      clientWs.send(JSON.stringify({ type: 'error', error: 'NO_GEMINI_KEY' }));
      clientWs.close();
      return;
    }

    let closed = false;
    const pendingAudio: string[] = [];
    let activeSession: Awaited<ReturnType<typeof live.live.connect>> | null = null;

    const sessionPromise = live.live
      .connect({
        model: 'gemini-3.5-transcribe-live',
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: [],
          },
        },
        callbacks: {
          onopen: () => {
            if (!closed && clientWs.readyState === clientWs.OPEN) {
              clientWs.send(JSON.stringify({ type: 'ready' }));
            }
          },
          onmessage: (message) => {
            if (closed || clientWs.readyState !== clientWs.OPEN) return;
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: 'interim',
                  text: content.interimInputTranscription.text,
                }),
              );
            }
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: 'final',
                  text: content.inputTranscription.text,
                }),
              );
            }
          },
          onerror: (err) => {
            if (!closed && clientWs.readyState === clientWs.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  error: err instanceof Error ? err.message : 'Live transcription error',
                }),
              );
            }
          },
        },
      })
      .then((session) => {
        activeSession = session;
        if (closed) {
          session.close();
          return null;
        }
        while (pendingAudio.length > 0) {
          const chunk = pendingAudio.shift();
          if (chunk) {
            session.sendRealtimeInput({
              audio: { data: chunk, mimeType: 'audio/pcm;rate=16000' },
            });
          }
        }
        return session;
      })
      .catch((err) => {
        if (!closed && clientWs.readyState === clientWs.OPEN) {
          clientWs.send(
            JSON.stringify({
              type: 'error',
              error: err instanceof Error ? err.message : 'Failed to connect live transcription',
            }),
          );
        }
        return null;
      });

    clientWs.on('message', (raw) => {
      if (closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as { audio?: string };
        if (!msg.audio) return;
        if (activeSession) {
          activeSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (pendingAudio.length < 40) {
          pendingAudio.push(msg.audio);
          void sessionPromise;
        }
      } catch {
        // ignore malformed frames
      }
    });

    clientWs.on('close', () => {
      closed = true;
      if (activeSession) {
        try {
          activeSession.close();
        } catch {
          // ignore
        }
        activeSession = null;
      }
    });
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/api/live-transcribe') {
      liveWss.handleUpgrade(req, socket, head, (ws) => {
        liveWss.emit('connection', ws, req);
      });
    }
  });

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
