import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FAST_LITE_MODEL = 'gemini-3.1-flash-lite';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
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

function extractReadableError(err: unknown, fallbackMsg: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.error?.message) {
      return String(parsed.error.message);
    }
  } catch {
    // Plain error string
  }
  return raw || fallbackMsg;
}

function isBillingOrAuthError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('prepayment') ||
    lower.includes('credits are depleted') ||
    lower.includes('billing') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied')
  );
}

async function generateWithRetry(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
): Promise<GenerateContentResponse> {
  // Prioritize gemini-3.1-flash-lite to keep per-assignment API costs minimal;
  // fall back to gemini-4-hydrogen only on transient overload errors.
  const models = [FAST_LITE_MODEL, PRIMARY_MODEL];
  let lastErr: unknown;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const config =
      model === PRIMARY_MODEL
        ? {
            ...(params.config || {}),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          }
        : params.config;

    try {
      return await ai.models.generateContent({
        model,
        ...params,
        config,
      });
    } catch (err) {
      lastErr = err;
      const msg = extractReadableError(err, '');
      if (isBillingOrAuthError(msg)) {
        throw err;
      }
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('429') ||
        msg.includes('high demand');
      if (!isTransient || i === models.length - 1) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }

  throw lastErr;
}

async function generateFastStructured(
  ai: GoogleGenAI,
  params: Omit<GenerateContentParameters, 'model'>
): Promise<GenerateContentResponse> {
  const models = [FAST_LITE_MODEL, PRIMARY_MODEL];
  let lastErr: unknown;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const config =
      model === PRIMARY_MODEL
        ? {
            ...(params.config || {}),
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          }
        : params.config;

    try {
      return await ai.models.generateContent({
        model,
        ...params,
        config,
      });
    } catch (err) {
      lastErr = err;
      const msg = extractReadableError(err, '');
      if (isBillingOrAuthError(msg) || i === models.length - 1) {
        throw err;
      }
    }
  }

  throw lastErr;
}

function handleAiError(res: express.Response, err: unknown, fallbackMsg: string): void {
  const message = extractReadableError(err, fallbackMsg);
  console.error('[AkiliSmart AI Error]', message);
  // Use HTTP 500/429 (never 502/503/504/403) so the reverse proxy passes through JSON directly.
  const status =
    message.includes('429') ||
    message.includes('RESOURCE_EXHAUSTED') ||
    message.toLowerCase().includes('prepayment')
      ? 429
      : 500;
  res.status(status).json({ error: message || fallbackMsg });
}

const app = express();
app.use(express.json({ limit: '50mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'AkiliSmart' });
});

// Public marketing inquiry endpoint (works pre-login; signed-in users also persist to Firestore)
app.post('/api/inquiries', (req, res) => {
  const { orgName, orgType, contactName, contactEmail, schoolCount, learnerCount } = req.body ?? {};
  if (
    typeof orgName !== 'string' || !orgName.trim() ||
    (orgType !== 'school' && orgType !== 'government') ||
    typeof contactName !== 'string' || !contactName.trim() ||
    typeof contactEmail !== 'string' || !contactEmail.includes('@')
  ) {
    res.status(400).json({ error: 'Please provide valid organization, contact name, and email details.' });
    return;
  }
  const schools = Math.max(1, Number(schoolCount) || 1);
  const learners = Math.max(1, Number(learnerCount) || 100);
  const estimatedAnnualTotal = orgType === 'school'
    ? Math.ceil(learners / 500) * 10000
    : schools * 10000;

  res.json({
    ok: true,
    receiptId: `INQ-${Date.now().toString(36).toUpperCase()}`,
    estimatedAnnualTotal,
    message: 'Your inquiry has been received by the AkiliSmart Institutional Partnerships team.',
  });
});

// Public Become a Tutor application endpoint
app.post('/api/tutor-applications', (req, res) => {
  const { fullName, email, subjects, hourlyRate, meetingPlatform } = req.body ?? {};
  if (
    typeof fullName !== 'string' || !fullName.trim() ||
    typeof email !== 'string' || !email.includes('@') ||
    !Array.isArray(subjects) || subjects.length === 0
  ) {
    res.status(400).json({ error: 'Please complete your name, email, and at least one subject.' });
    return;
  }
  res.json({
    ok: true,
    applicationId: `TUT-${Date.now().toString(36).toUpperCase()}`,
    hourlyRate: Number(hourlyRate) || 30,
    meetingPlatform: meetingPlatform === 'Google Meet' ? 'Google Meet' : 'Zoom',
    message: 'Application submitted! Sign in with Google to publish your live Tutor Marketplace profile.',
  });
});

// 1. Quick Homework Help Chat
app.post('/api/ai/chat', async (req, res) => {
  try {
    const { subjectName, grade, message, history } = req.body ?? {};
    if (typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    const ai = getAiClient();
    const recentHistory = Array.isArray(history)
      ? history.slice(-6).map((h: { role?: string; text?: string }) =>
          `${h.role === 'user' ? 'Learner' : 'Akili'}: ${String(h.text ?? '').slice(0, 600)}`
        ).join('\n')
      : '';

    const prompt = recentHistory
      ? `Recent conversation:\n${recentHistory}\n\nLearner's new question:\n${message.slice(0, 2000)}`
      : message.slice(0, 2000);

    const response = await generateWithRetry(ai, {
      contents: prompt,
      config: {
        systemInstruction:
          `You are Akili, a warm, encouraging, crystal-clear tutor on AkiliSmart helping a ${String(grade || 'Grade 7')} learner with ${String(subjectName || 'General Studies')}. ` +
          `Guide the learner step-by-step instead of just dumping answers. Keep explanations concise, structured, and easy to follow.`,
      },
    });

    res.json({ reply: response.text ?? 'Let us work through that together. Could you share a bit more detail?' });
  } catch (err) {
    handleAiError(res, err, 'Unable to reach Akili right now.');
  }
});

// 2. Parse Worksheet (Multi-Image/PDF or Text + Optional Reading Material Files + Section Focus)
app.post('/api/ai/parse-worksheet', async (req, res) => {
  try {
    const {
      subjectName,
      grade,
      worksheetText,
      readingMaterial,
      imageBase64,
      imageMimeType,
      images,
      readingImageBase64,
      readingImageMimeType,
      readingImages,
      focusInstructions,
      samePageHasReading,
    } = req.body ?? {};

    type IncomingFile = { base64: string; mimeType?: string; fileName?: string };
    const assignmentFiles: IncomingFile[] = [];
    if (Array.isArray(images)) {
      for (const item of images.slice(0, 25)) {
        if (item && typeof item.base64 === 'string' && item.base64.length > 0) {
          assignmentFiles.push(item);
        }
      }
    }
    if (assignmentFiles.length === 0 && typeof imageBase64 === 'string' && imageBase64.length > 0) {
      assignmentFiles.push({
        base64: imageBase64,
        mimeType: typeof imageMimeType === 'string' ? imageMimeType : 'image/jpeg',
      });
    }

    const readingFiles: IncomingFile[] = [];
    if (Array.isArray(readingImages)) {
      for (const item of readingImages.slice(0, 25)) {
        if (item && typeof item.base64 === 'string' && item.base64.length > 0) {
          readingFiles.push(item);
        }
      }
    }
    if (
      readingFiles.length === 0 &&
      typeof readingImageBase64 === 'string' &&
      readingImageBase64.length > 0
    ) {
      readingFiles.push({
        base64: readingImageBase64,
        mimeType: typeof readingImageMimeType === 'string' ? readingImageMimeType : 'image/jpeg',
      });
    }

    if (!worksheetText && assignmentFiles.length === 0) {
      res.status(400).json({ error: 'Please upload at least one worksheet photo/PDF or paste worksheet questions.' });
      return;
    }

    const ai = getAiClient();
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

    assignmentFiles.forEach((file, idx) => {
      const cleanBase64 = file.base64.includes(',') ? file.base64.split(',')[1] : file.base64;
      const label = file.fileName ? ` (${String(file.fileName).slice(0, 80)})` : '';
      parts.push({
        text: `ASSIGNMENT PAGE ${idx + 1} of ${assignmentFiles.length}${label} — examine for homework exercises AND transcribe any reading passages, textbook activities, rule boxes, or worked examples on the page:`,
      });
      parts.push({
        inlineData: {
          mimeType: typeof file.mimeType === 'string' && file.mimeType ? file.mimeType : 'image/jpeg',
          data: cleanBase64,
        },
      });
    });

    readingFiles.forEach((file, idx) => {
      const cleanReadingBase64 = file.base64.includes(',')
        ? file.base64.split(',')[1]
        : file.base64;
      const label = file.fileName ? ` (${String(file.fileName).slice(0, 80)})` : '';
      parts.push({
        text: `READING MATERIAL / NOTES PAGE ${idx + 1} of ${readingFiles.length}${label} — reference-only material (NEVER turn these into graded questions). Transcribe ALL passages, activities, rules, vocabulary, charts, and worked examples verbatim in full:`,
      });
      parts.push({
        inlineData: {
          mimeType:
            typeof file.mimeType === 'string' && file.mimeType ? file.mimeType : 'image/jpeg',
          data: cleanReadingBase64,
        },
      });
    });

    const cleanFocus = typeof focusInstructions === 'string' ? focusInstructions.trim().slice(0, 500) : '';

    parts.push({
      text:
        `Transcribe and structure this ${String(subjectName || 'Mathematics')} worksheet (${assignmentFiles.length || 1} page(s)) for a ${String(grade || 'Grade 7')} learner.\n` +
        (worksheetText ? `Worksheet text:\n${String(worksheetText).slice(0, 6000)}\n` : '') +
        (readingMaterial ? `Reading material notes:\n${String(readingMaterial).slice(0, 4000)}\n` : '') +
        `Write question prompts in simple, clear, kid-friendly language appropriate for ${String(grade || 'Grade 7')}, while transcribing uploaded reading materials and worked examples faithfully.\n` +
        `CRITICAL SAME-PAGE SEPARATION RULE:\n` +
        (samePageHasReading
          ? `- The learner indicated that READING MATERIAL / WORKED EXAMPLES and ASSIGNMENT QUESTIONS appear on the SAME page! Carefully separate them:\n`
          : `- Textbook/worksheet pages often contain BOTH reading material (story passages, grammar/math rule boxes, "Activity" walkthroughs, or solved "Example" problems) AND student exercises on the same page:\n`) +
        `  * NEVER turn a reading passage, textbook explanation, guided "Activity" walkthrough, or already-solved "Example" into a graded student question (unless the learner's focus filter explicitly asks for that section).\n` +
        `  * NEVER turn anything from READING MATERIAL / NOTES PAGES into graded questions.\n` +
        `  * Transcribe ALL reading passages, activities, rules, definitions, formulas, and worked examples completely into 'readingMaterial' and 'readingExamples' (and capture the solving layout in 'methodSummary').\n` +
        `  * Turn ONLY the actual unsolved student exercises/questions into 'questions'.\n` +
        (cleanFocus
          ? `CRITICAL FOCUS / SECTION FILTER FROM LEARNER:\n` +
            `- The learner ONLY wants to work on: "${cleanFocus}".\n` +
            `- STRICTLY transcribe and include ONLY the questions/exercises matching "${cleanFocus}". Skip all other sections, activities, or question numbers outside this requested focus (while still transcribing relevant reading stories, activities, rules, and examples in 'readingMaterial' and 'readingExamples').\n`
          : '') +
        `Skip pure read-aloud/phonics warmup headers (like "Say the sounds" or "Read the words") when there are actual exercises to answer.\n` +
        `CRITICAL QUESTION FORMATTING RULES:\n` +
        `1. MATCHING TABLES / COLUMN A & B (e.g. "Match each person in A with the work they do in B"): Create ONE question per item in Column A. Set questionType to 'mcq'. Write the prompt clearly with the instruction and item (e.g. "Match each person in A with the work they do in B: A doctor"). Set options to ALL items from Column B (e.g. ["repairs cars.", "teaches children.", "treats sick people.", "makes clothes."]) and set correctAnswer to the exact matching option from Column B.\n` +
        `2. CHOOSE FROM BRACKETS / WORD BANK (e.g. "The ___ are playing. (child, children)"): Set questionType to 'mcq', include the sentence with the blank in prompt, put ONLY the bracket choices in options (e.g. ["child", "children"]), and set correctAnswer to the exact winning word.\n` +
        `3. NUMBER / CALCULATION questions with a single numeric answer: Set questionType to 'number' and correctAnswer to the numeric value (e.g. "12" or "3.5").\n` +
        `4. SHORT EXACT questions (only when there are NO choices on the page and the answer is 1-3 exact words): Set questionType to 'short_exact'.\n` +
        `5. WRITTEN / STORY / EXPLANATION questions: Set questionType to 'written'.\n` +
        `SUBJECT VERIFICATION RULE:\n` +
        `- The learner chose the subject "${String(subjectName || 'Mathematics')}".\n` +
        `- Inspect the worksheet content and set 'detectedSubject' to the TRUE school subject of this worksheet (e.g. "Mathematics", "English", "Science", "Social Studies", "Kiswahili", "History", "Geography").\n` +
        `- If this worksheet clearly belongs to a DIFFERENT subject than "${String(subjectName || 'Mathematics')}" (for example, arithmetic/math problems uploaded under English, or English grammar/reading comprehension uploaded under Mathematics), set 'subjectMismatchReason' to a helpful 1-sentence explanation (e.g. "These questions are subtraction and money calculations, which belong under Mathematics instead of English."). Otherwise set 'subjectMismatchReason' to "".\n` +
        `In methodSummary, briefly describe the exact solving layout shown in the worksheet or notes (1-2 sentences).\n` +
        `CRITICAL VERBATIM TRANSCRIPTION RULE FOR readingMaterial:\n` +
        `- If ANY uploaded page (Reading Material pages OR Assignment pages) or typed notes contain reading material—such as comprehension stories/passages, textbook lesson explanations, "Activity" blocks with numbered steps, grammar/math rule boxes, vocabulary, definitions, or formulas—you MUST transcribe them COMPLETELY and VERBATIM with clear headings and line breaks.\n` +
        `- Do NOT summarize, shorten, paraphrase, or skip paragraphs or numbered steps! Preserve every sentence and step (for example, if an Activity has steps 1 through 7, transcribe all 7 steps in full).\n` +
        `- Preserve any typed reading notes provided by the learner as well.\n` +
        `CRITICAL VERBATIM TRANSCRIPTION RULE FOR readingExamples:\n` +
        `- If ANY uploaded page shows one or more worked "Example" problems (up to 4 examples), transcribe EVERY worked example faithfully and completely:\n` +
        `  * problem: The exact example problem/heading from the page (e.g., "Subtract: 392 - 34").\n` +
        `  * visualLayout: An accurate, aligned plain-text/ASCII representation of any table, place-value chart (e.g., Hundreds | Tens | Ones with regrouping numbers), stacked arithmetic, or arrow rule shown in the example.\n` +
        `  * solutionSteps: Transcribe ALL numbered or written steps shown in the example verbatim in full (do NOT merge or condense a 6-step example into 1-2 short steps!).\n` +
        `  * finalAnswer: The exact final answer and concluding statement/equation shown (e.g., "358 (392 - 34 = 358)").\n` +
        `- Only generate 1 brief model example showing the worksheet's solving layout if NO worked example exists anywhere in the uploaded pages or typed notes.`,
    });

    const response = await generateFastStructured(ai, {
      contents: { parts },
      config: {
        systemInstruction:
          'You are an expert curriculum designer. Accurately transcribe multi-page textbook photos into clean, kid-friendly interactive questions. Always transcribe uploaded reading passages, textbook activities, rules, and all worked example steps and charts verbatim in full without summarizing or omitting steps. Separate reading passages or solved examples from unsolved exercises, detect the true school subject, strictly obey any focus/section filter, and make matching/bracket exercises clickable MCQs.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            detectedSubject: { type: Type.STRING },
            subjectMismatchReason: { type: Type.STRING },
            methodSummary: { type: Type.STRING },
            readingMaterial: { type: Type.STRING },
            readingExamples: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  problem: { type: Type.STRING },
                  visualLayout: { type: Type.STRING },
                  solutionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  finalAnswer: { type: Type.STRING },
                },
                required: ['problem', 'visualLayout', 'solutionSteps', 'finalAnswer'],
              },
            },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  prompt: { type: Type.STRING },
                  questionType: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctAnswer: { type: Type.STRING },
                  topic: { type: Type.STRING },
                  points: { type: Type.NUMBER },
                },
                required: ['id', 'prompt', 'questionType', 'correctAnswer', 'topic', 'points'],
              },
            },
          },
          required: [
            'title',
            'detectedSubject',
            'subjectMismatchReason',
            'methodSummary',
            'readingMaterial',
            'readingExamples',
            'questions',
          ],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err) {
    handleAiError(res, err, 'Failed to parse worksheet.');
  }
});

// 3. Scoped Step-by-Step Walkthrough + 2 Worked Examples (receives ONLY the single wrong question)
app.post('/api/ai/walkthrough', async (req, res) => {
  try {
    const { subjectName, grade, questionPrompt, studentAnswer, correctAnswer, methodSummary } = req.body ?? {};
    if (typeof questionPrompt !== 'string' || !questionPrompt.trim()) {
      res.status(400).json({ error: 'Question prompt is required.' });
      return;
    }

    const gradeLabel = String(grade || 'Grade 7');
    const ai = getAiClient();
    const response = await generateWithRetry(ai, {
      contents:
        `Learner Grade: ${gradeLabel}\n` +
        `Subject: ${String(subjectName || 'Mathematics')}\n` +
        `Worksheet Method / Layout: ${String(methodSummary || 'Simple step-by-step method')}\n` +
        `Question: ${questionPrompt.slice(0, 900)}\n` +
        `Student's wrong answer: ${String(studentAnswer || '(blank)').slice(0, 300)}\n` +
        `Reference correct answer (DO NOT reveal non-spelling answers directly in the steps): ${String(correctAnswer || '').slice(0, 300)}\n\n` +
        `Write for a ${gradeLabel} kid using very simple, everyday words and short sentences.\n` +
        `SPELLING CHECK & DIRECT SPELLING FIX RULE:\n` +
        `- Check every word in the student's wrong answer for spelling mistakes (for example, writing "afthernoon" instead of "afternoon").\n` +
        `- Unlike math calculations or grammar words where you give hints without revealing the final answer, FOR SPELLING MISTAKES YOU MUST GIVE THE DIRECT CORRECT SPELLING OF THAT WORD right in Step 1 (for example: 'Spelling check: "afthernoon" is spelled "afternoon".').\n` +
        `- If another part of the answer is also wrong (for example "At the afthernoon" when the correct preposition is "In the..."), still give the direct spelling fix for the misspelled word AND guide the grammar/math part gently without giving away the non-spelling answer.\n` +
        `CRITICAL VISUAL METHOD RULE:\n` +
        `- Follow the EXACT layout of the worksheet's example! If the worksheet solves problems by stacking numbers vertically (e.g. putting one number on top of the other with units like Sh., a minus/plus sign, a line underneath, and borrow/carry marks), you MUST actually draw that exact vertical column layout using aligned spaces in setupVisual and visualLayout—do NOT only describe it in words!\n` +
        `Create:\n` +
        `1) setupVisual: Draw how to set up THIS student's question in the worksheet's layout WITHOUT showing the final answer (use ?? for the answer line, e.g.:\n  Sh. 52\n- Sh. 19\n--------\n  Sh. ??\n). If no stacked/diagram layout applies (e.g. a pure grammar sentence), set setupVisual to "".\n` +
        `2) steps: 3 short, friendly hint steps explaining how to work through the setup above (put any direct spelling fix first in Step 1, and do not give away non-spelling final answers).\n` +
        `3) workedExamples: Exactly TWO similar worked examples with different numbers/words. For EACH example, set visualLayout to the full worked layout (e.g.:\n    3 15\n  Sh. 45\n- Sh. 28\n--------\n  Sh. 17\nshowing borrowed/carried digits cleanly on top when needed, or a simple visual pair like "Baker -> bakes bread" for matching/grammar) AND explain each step clearly in solutionSteps.`,
      config: {
        systemInstruction: `You are Akili, a warm, gentle tutor for ${gradeLabel} kids. Always check spelling and give the direct correct spelling for any misspelled word. Always SHOW the visual vertical/column working exactly the way the worksheet example does (numbers stacked cleanly on top of each other, aligned columns, borrow/carry marks) alongside simple child-friendly explanations. Never reveal non-spelling final answers to the student's own question.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            setupVisual: { type: Type.STRING },
            steps: { type: Type.ARRAY, items: { type: Type.STRING } },
            workedExamples: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  problem: { type: Type.STRING },
                  visualLayout: { type: Type.STRING },
                  solutionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  finalAnswer: { type: Type.STRING },
                },
                required: ['problem', 'visualLayout', 'solutionSteps', 'finalAnswer'],
              },
            },
          },
          required: ['setupVisual', 'steps', 'workedExamples'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err) {
    handleAiError(res, err, 'Failed to build walkthrough.');
  }
});

// 4. Mark ONLY written open-ended answers (objective questions are code-marked)
app.post('/api/ai/mark-written', async (req, res) => {
  try {
    const { grade, questionPrompt, expectedAnswer, studentAnswer, methodSummary } = req.body ?? {};
    if (typeof questionPrompt !== 'string' || typeof studentAnswer !== 'string') {
      res.status(400).json({ error: 'Question and student answer are required.' });
      return;
    }

    const gradeLabel = String(grade || 'Grade 7');
    const ai = getAiClient();
    const response = await generateWithRetry(ai, {
      contents:
        `Learner Grade: ${gradeLabel}\n` +
        `Question: ${questionPrompt.slice(0, 900)}\n` +
        `Expected key points: ${String(expectedAnswer || '').slice(0, 600)}\n` +
        `Method: ${String(methodSummary || 'Clear reasoning')}\n` +
        `Student answer: ${studentAnswer.slice(0, 1200)}\n\n` +
        `Evaluate the written answer fairly for a ${gradeLabel} child, checking BOTH meaning/content AND spelling:\n` +
        `- Check every word in the student's answer for spelling errors (e.g., "afthernoon" instead of "afternoon").\n` +
        `- If ANY word is misspelled, set isCorrect to false, list each misspelled word with its exact correct spelling in spellingFixes, AND explicitly write the direct correct spelling in feedback (e.g., 'Spelling fix: "afthernoon" is spelled "afternoon".').\n` +
        `- Write warm, short, easy-to-read feedback (1-2 simple sentences). For spelling mistakes, ALWAYS give the direct correct spelling of the word; only avoid giving away non-spelling answers (like missing grammar phrases or math numbers) if the student got them wrong.`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isCorrect: { type: Type.BOOLEAN },
            scoreFraction: { type: Type.NUMBER },
            feedback: { type: Type.STRING },
            spellingFixes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  wrong: { type: Type.STRING },
                  correct: { type: Type.STRING },
                },
                required: ['wrong', 'correct'],
              },
            },
          },
          required: ['isCorrect', 'scoreFraction', 'feedback'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      isCorrect?: boolean;
      scoreFraction?: number;
      feedback?: string;
      spellingFixes?: Array<{ wrong?: string; correct?: string }>;
    };

    const fixes = Array.isArray(parsed.spellingFixes)
      ? parsed.spellingFixes.filter((f) => f && f.wrong && f.correct)
      : [];
    let feedback = String(parsed.feedback || '').trim();
    if (fixes.length > 0) {
      parsed.isCorrect = false;
      const missingFromFeedback = fixes.filter(
        (f) => !feedback.toLowerCase().includes(String(f.correct).toLowerCase())
      );
      if (missingFromFeedback.length > 0) {
        const fixStr = missingFromFeedback
          .map((f) => `"${f.wrong}" is spelled "${f.correct}"`)
          .join('; ');
        feedback = feedback ? `${feedback} Spelling fix: ${fixStr}.` : `Spelling fix: ${fixStr}.`;
      }
    }

    res.json({
      isCorrect: Boolean(parsed.isCorrect),
      scoreFraction: typeof parsed.scoreFraction === 'number' ? parsed.scoreFraction : 0,
      feedback,
      spellingFixes: fixes,
    });
  } catch (err) {
    handleAiError(res, err, 'Failed to mark written answer.');
  }
});

// 4b. Fast Multiple-Choice Rescue Options (shown when learner misses a question on their 2nd try)
app.post('/api/ai/rescue-options', async (req, res) => {
  try {
    const { subjectName, grade, questionPrompt, correctAnswer, readingMaterial, wrongAnswer } =
      req.body ?? {};
    if (typeof questionPrompt !== 'string' || !questionPrompt.trim()) {
      res.status(400).json({ error: 'Question prompt is required.' });
      return;
    }

    const gradeLabel = String(grade || 'Grade 7');
    const cleanSubject = String(subjectName || 'School Subject');
    const cleanCorrect = String(correctAnswer || '').trim().slice(0, 400);
    const readingSnippet =
      typeof readingMaterial === 'string' && readingMaterial.trim()
        ? `Story / Reading notes context:\n${readingMaterial.trim().slice(0, 2000)}\n\n`
        : '';

    const ai = getAiClient();
    const response = await generateFastStructured(ai, {
      contents:
        `Subject: ${cleanSubject} (${gradeLabel})\n` +
        readingSnippet +
        `Question: ${questionPrompt.slice(0, 800)}\n` +
        `Reference correct answer: ${cleanCorrect}\n` +
        `Learner's recent wrong try: ${String(wrongAnswer || '').slice(0, 300)}\n\n` +
        `Create 4 clear, child-friendly multiple-choice options for this question so the learner can pick the right answer:\n` +
        `- Set correctOption to ONE clear, accurate, concise answer matching the reference answer (and story/reading context if given).\n` +
        `- Set distractors to 3 plausible but clearly incorrect options of similar length and style.\n` +
        `- Keep every option short, natural, and spelled 100% accurately.`,
      config: {
        systemInstruction: `You are Akili, creating 4 clear multiple-choice options for a ${gradeLabel} learner who needs a helpful multiple-choice retry on a single question.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            correctOption: { type: Type.STRING },
            distractors: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['correctOption', 'distractors'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      correctOption?: string;
      distractors?: unknown[];
    };

    const correctOpt = String(parsed.correctOption || cleanCorrect).trim();
    const seen = new Set<string>([correctOpt.toLowerCase()]);
    const uniqueDistractors: string[] = [];
    for (const d of Array.isArray(parsed.distractors) ? parsed.distractors : []) {
      const clean = String(d || '').trim();
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      uniqueDistractors.push(clean);
      if (uniqueDistractors.length === 3) break;
    }

    const options = [correctOpt, ...uniqueDistractors];
    // Deterministic-safe Fisher-Yates shuffle so correct option is in a random slot
    for (let i = options.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }

    res.json({ options, correctOption: correctOpt });
  } catch (err) {
    handleAiError(res, err, 'Failed to build multiple-choice options.');
  }
});

// 5. Analyze Past Marked Work for Subject Insights
app.post('/api/ai/analyze-past-work', async (req, res) => {
  try {
    const { subjectName, grade, title, notes, imageBase64, imageMimeType } = req.body ?? {};
    if (!notes && !imageBase64) {
      res.status(400).json({ error: 'Please upload an image or paste details of the marked work.' });
      return;
    }

    const ai = getAiClient();
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
    if (typeof imageBase64 === 'string' && imageBase64.length > 0) {
      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      parts.push({
        inlineData: {
          mimeType: typeof imageMimeType === 'string' && imageMimeType ? imageMimeType : 'image/jpeg',
          data: cleanBase64,
        },
      });
    }
    parts.push({
      text:
        `Analyze this marked ${String(subjectName || 'School')} assignment/exam for ${String(grade || 'Grade 7')}.\n` +
        (title ? `Title: ${String(title).slice(0, 140)}\n` : '') +
        (notes ? `Details / teacher marks:\n${String(notes).slice(0, 3000)}\n` : '') +
        `Extract the score, maxScore, 2-4 specific strengths, 2-4 specific areas to improve, and 2-3 short practice topic names (e.g. "Addition", "Fractions", "Linear Equations").`,
    });

    const response = await generateWithRetry(ai, {
      contents: { parts },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            score: { type: Type.NUMBER },
            maxScore: { type: Type.NUMBER },
            strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestedTopics: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['title', 'score', 'maxScore', 'strengths', 'weaknesses', 'suggestedTopics'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err) {
    handleAiError(res, err, 'Failed to analyze uploaded work.');
  }
});

// 6. Generate Learning Guide + Practice Questions (mirrors learner's actual assignment format, reading materials & memory)
app.post('/api/ai/generate-practice', async (req, res) => {
  try {
    const {
      subjectName,
      grade,
      topic,
      count,
      readingMaterial,
      methodSummary,
      sampleQuestions,
      strengths,
      areasToImprove,
    } = req.body ?? {};
    const numQuestions = Math.min(8, Math.max(3, Number(count) || 5));
    const gradeLabel = String(grade || 'Grade 7');
    const cleanSubject = String(subjectName || 'Mathematics').trim();
    const topicLabel = String(topic || 'Core Skills');
    const readingText = typeof readingMaterial === 'string' ? readingMaterial.trim().slice(0, 3500) : '';
    const methodText = typeof methodSummary === 'string' ? methodSummary.trim().slice(0, 600) : '';
    const sampleLines = Array.isArray(sampleQuestions)
      ? sampleQuestions
          .slice(0, 8)
          .map((sq: { prompt?: unknown; questionType?: unknown; options?: unknown; topic?: unknown }, i: number) => {
            const p = String(sq?.prompt || '').trim().slice(0, 220);
            if (!p) return '';
            const t = String(sq?.questionType || '').trim();
            const opts = Array.isArray(sq?.options) && sq.options.length > 0
              ? ` [choices: ${sq.options.slice(0, 4).map(String).join(' | ')}]`
              : '';
            return `${i + 1}. (${t || 'exercise'}) ${p}${opts}`;
          })
          .filter(Boolean)
          .join('\n')
      : '';
    const strengthList = Array.isArray(strengths) ? strengths.slice(0, 5).map(String).join(', ') : '';
    const weakList = Array.isArray(areasToImprove) ? areasToImprove.slice(0, 5).map(String).join(', ') : '';
    const ai = getAiClient();

    const response = await generateWithRetry(ai, {
      contents:
        `Help a ${gradeLabel} learner LEARN and practice "${topicLabel}" in ${cleanSubject}.\n` +
        (methodText ? `SOLVING METHOD / FORMAT USED IN CLASS: ${methodText}\n` : '') +
        (sampleLines
          ? `EXACT SAMPLE QUESTIONS THE LEARNER WAS JUST DOING (CRITICAL — MATCH THIS ALMOST EQUAL FORMAT!):\n${sampleLines}\n\n`
          : '') +
        (readingText
          ? `SAVED READING MATERIAL / CLASSROOM NOTES (MIRROR THIS METHOD, UNITS, WORDING & STYLE):\n${readingText}\n\n`
          : '') +
        (strengthList ? `What the learner is already good at: ${strengthList}\n` : '') +
        (weakList ? `What the learner needs to improve on: ${weakList}\n` : '') +
        `\nReturn a JSON object with:\n` +
        `1) lessonNote: 2-4 clear, encouraging sentences teaching the learner HOW "${topicLabel}" works step by step (mirroring the sample questions / reading material's method if given, using simple ${gradeLabel} words).\n` +
        `2) exampleVisual: One clean worked example showing the exact method/layout (if math stacks numbers vertically, stack them cleanly with aligned spaces and show the answer; if language/science, show "Example -> Why -> Answer").\n` +
        `3) questions: ${numQuestions} brand-new, crystal-clear, kid-friendly practice questions on "${topicLabel}".\n` +
        `CRITICAL FORMAT-MIRRORING RULES:\n` +
        (sampleLines
          ? `- MATCH THE LEARNER'S EXACT ASSIGNMENT FORMAT: Copy the phrasing style, units (e.g. "Sh.", "cm", "kg"), number digit size/range, and questionType of the sample questions above, using fresh numbers or words (never copy the exact same question verbatim).\n` +
            `- For example, if the sample questions are "Subtract: Sh. 935 - Sh. 204" (questionType 'number'), ALL practice questions MUST use that same clean style (e.g. "Subtract: Sh. 842 - Sh. 317" with questionType 'number' and correctAnswer "525") — do NOT randomly switch to unrelated word problems or essays!\n` +
            `- If the sample questions are bracket fill-in-the-blanks, matching pairs, or short comprehension questions, keep that exact same format!\n`
          : '') +
        `- Every question MUST be 100% self-contained. NEVER write phrases like "Which of these...", "Which of the following...", or "Pick one" unless questionType is 'mcq' AND options contains 3-4 complete choices.\n` +
        `- When questionType is 'mcq', set options to 3 or 4 clear choices and set correctAnswer to the EXACT text of the winning choice.\n` +
        `- When questionType is 'number' or 'short_exact', set options to [] and make the prompt unmistakably direct.\n` +
        `- STRICT SUBJECT RULE: Every single question MUST belong strictly to ${cleanSubject}. Only use questionType 'number' if the subject/topic genuinely involves numeric answers (like Mathematics or numeric Science problems); for English, languages, or humanities, use 'mcq' and 'short_exact' only.\n` +
        `- Keep explanation to 1 short, friendly teaching sentence.`,
      config: {
        systemInstruction: `You are Akili, a patient tutor teaching ${gradeLabel} kids ${cleanSubject}. Stay 100% within ${cleanSubject}. When sample questions from the learner's worksheet are provided, faithfully mirror their exact format, wording pattern, units, difficulty, and questionType with fresh numbers or words.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            lessonNote: { type: Type.STRING },
            exampleVisual: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionType: {
                    type: Type.STRING,
                    enum: ['mcq', 'number', 'short_exact', 'written'],
                  },
                  prompt: { type: Type.STRING },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctAnswer: { type: Type.STRING },
                  explanation: { type: Type.STRING },
                },
                required: ['questionType', 'prompt', 'options', 'correctAnswer', 'explanation'],
              },
            },
          },
          required: ['lessonNote', 'exampleVisual', 'questions'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json({
      lessonNote: typeof parsed.lessonNote === 'string' ? parsed.lessonNote : '',
      exampleVisual: typeof parsed.exampleVisual === 'string' ? parsed.exampleVisual : '',
      questions: Array.isArray(parsed.questions) ? parsed.questions : [],
    });
  } catch (err) {
    handleAiError(res, err, 'Failed to generate practice questions.');
  }
});

// 7. Generate Combined Exam (combines learned topics, weak areas, strengths, reading material & learner's worksheet format)
app.post('/api/ai/generate-exam', async (req, res) => {
  try {
    const {
      subjectName,
      grade,
      topics,
      questionCount,
      learnedTopics,
      strengths,
      areasToImprove,
      readingMaterial,
      methodSummary,
      sampleQuestions,
    } = req.body ?? {};
    const count = Math.min(15, Math.max(4, Number(questionCount) || 6));
    const gradeLabel = String(grade || 'Grade 7');
    const learnedList = Array.isArray(learnedTopics) && learnedTopics.length > 0
      ? learnedTopics.slice(0, 12).map(String).join(', ')
      : '';
    const combinedTopics = [String(topics || '').trim(), learnedList].filter(Boolean).join(', ') || 'Core curriculum topics';
    const strengthList = Array.isArray(strengths) && strengths.length > 0 ? strengths.slice(0, 6).map(String).join(', ') : '';
    const weakList = Array.isArray(areasToImprove) && areasToImprove.length > 0 ? areasToImprove.slice(0, 6).map(String).join(', ') : '';
    const readingText = typeof readingMaterial === 'string' ? readingMaterial.trim().slice(0, 3000) : '';
    const methodText = typeof methodSummary === 'string' ? methodSummary.trim().slice(0, 600) : '';
    const sampleLines = Array.isArray(sampleQuestions)
      ? sampleQuestions
          .slice(0, 10)
          .map((sq: { prompt?: unknown; questionType?: unknown; options?: unknown; topic?: unknown }, i: number) => {
            const p = String(sq?.prompt || '').trim().slice(0, 220);
            if (!p) return '';
            const t = String(sq?.questionType || '').trim();
            const top = String(sq?.topic || '').trim();
            const opts = Array.isArray(sq?.options) && sq.options.length > 0
              ? ` [choices: ${sq.options.slice(0, 4).map(String).join(' | ')}]`
              : '';
            return `${i + 1}. [${top || 'topic'} | ${t || 'exercise'}] ${p}${opts}`;
          })
          .filter(Boolean)
          .join('\n')
      : '';
    const ai = getAiClient();

    const cleanSubject = String(subjectName || 'Mathematics').trim();
    const isNumericSubject = /\b(math|maths|mathematics|arithmetic|algebra|geometry|calculus|physics|chemistry|accounting|economics|statistics)\b/i.test(
      cleanSubject
    );
    const questionTypeRule = sampleLines
      ? `Closely match the exact questionTypes, phrasing, units, and difficulty seen in the learner's recent ${cleanSubject} sample questions above (using fresh numbers/words so no question is repeated verbatim).` +
        (isNumericSubject
          ? ''
          : ` Do NOT use questionType 'number' and NEVER insert arithmetic, division, multiplication, or math word problems into a ${cleanSubject} exam.`)
      : isNumericSubject
      ? `Include a mix of 'mcq', 'number', 'short_exact', and 1 'written' question.`
      : `Include a mix of 'mcq', 'short_exact', and 1 'written' question. Do NOT use questionType 'number' and NEVER insert arithmetic, division, multiplication, or math word problems into a ${cleanSubject} exam.`;

    const response = await generateWithRetry(ai, {
      contents:
        `Generate a clear, kid-friendly ${count}-question COMBINED exam strictly for the subject "${cleanSubject}" (${gradeLabel}).\n` +
        `STRICT SINGLE-SUBJECT RULE (NON-NEGOTIABLE):\n` +
        `- EVERY SINGLE QUESTION (1 through ${count}) MUST belong 100% to "${cleanSubject}" and NO other school subject.\n` +
        `- If any topic, strength, weakness, sample question, or reading note listed below belongs to a DIFFERENT subject (for example, math/division/subtraction/word problems appearing under English, or English grammar appearing under Mathematics), COMPLETELY IGNORE that off-subject item and ONLY test genuine "${cleanSubject}" topics for ${gradeLabel}.\n` +
        (methodText ? `Recent solving method/layout in ${cleanSubject}: ${methodText}\n` : '') +
        (sampleLines
          ? `RECENT ${cleanSubject.toUpperCase()} ASSIGNMENT QUESTIONS THIS LEARNER JUST PRACTICED (MIRROR THIS ALMOST EQUAL FORMAT, STYLE, UNITS & QUESTION TYPES):\n${sampleLines}\n\n`
          : '') +
        `Candidate topics from this subject: ${combinedTopics}.\n` +
        (strengthList ? `Learner strengths in ${cleanSubject} (ignore any off-subject items): ${strengthList}\n` : '') +
        (weakList ? `Learner areas to improve in ${cleanSubject} (ignore any off-subject items): ${weakList}\n` : '') +
        (readingText ? `Reading material / classroom notes for ${cleanSubject} (mirror only parts that belong to ${cleanSubject}):\n${readingText}\n` : '') +
        `FORMAT-MATCHING RULE:\n` +
        `- Design the exam so it feels like a real school test built directly from what the learner has been practicing: mirror the wording structure, units (e.g. "Sh.", "cm", "kg"), number sizes, and question types of the learner's recent ${cleanSubject} exercises, with fresh numbers/sentences.\n` +
        `- Spread questions across the learned ${cleanSubject} topics for ${gradeLabel} to test combined understanding. Use simple language suitable for ${gradeLabel}. Every 'mcq' question MUST include 4 clear options with correctAnswer matching one option verbatim. Never ask "Which of these..." without full options. ${questionTypeRule}`,
      config: {
        systemInstruction: `You are Akili, a strict ${cleanSubject} exam author for ${gradeLabel}. Every question in the exam MUST be 100% about ${cleanSubject} and closely match the format, units, wording style, and difficulty of the learner's recent ${cleanSubject} assignments. Never mix Mathematics questions into English exams or English questions into Mathematics exams.`,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            questions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  prompt: { type: Type.STRING },
                  questionType: {
                    type: Type.STRING,
                    enum: ['mcq', 'number', 'short_exact', 'written'],
                  },
                  options: { type: Type.ARRAY, items: { type: Type.STRING } },
                  correctAnswer: { type: Type.STRING },
                  topic: { type: Type.STRING },
                  points: { type: Type.NUMBER },
                },
                required: ['id', 'prompt', 'questionType', 'correctAnswer', 'topic', 'points'],
              },
            },
          },
          required: ['title', 'questions'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err) {
    handleAiError(res, err, 'Failed to generate exam.');
  }
});

// 8. Generate Exam Insights Summary
app.post('/api/ai/exam-insights', async (req, res) => {
  try {
    const { subjectName, results } = req.body ?? {};
    const ai = getAiClient();

    const response = await generateWithRetry(ai, {
      contents:
        `Summarize strengths and areas to improve for a ${String(subjectName || 'Subject')} exam based on these per-topic results:\n` +
        JSON.stringify(results ?? []).slice(0, 2500),
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            areasToImprove: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['strengths', 'areasToImprove'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim());
    res.json(parsed);
  } catch (err) {
    handleAiError(res, err, 'Failed to summarize exam insights.');
  }
});

// Ensure unknown /api/* routes always return JSON, never HTML
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// Ensure Express body-parser / API errors always return JSON, never HTML
app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const message = err instanceof Error ? err.message : 'Server error while processing request.';
  res.status(400).json({ error: message });
});

async function startServer() {
  const isProd =
    (process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start') &&
    fs.existsSync(path.resolve('dist/index.html'));

  if (!isProd) {
    app.use(express.static(path.resolve('public')));
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve('dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve('dist/index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AkiliSmart server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AkiliSmart server:', err);
  process.exit(1);
});
