import type { QuestionType } from '../types/akili';

export interface CompressedImageResult {
  base64: string;
  mimeType: string;
  originalKb: number;
  compressedKb: number;
}

/**
 * Phase 3 Optimization: Shrink photos client-side before upload (max 1024px, JPEG 0.72)
 * to reduce payload size and AI vision token costs.
 */
export async function compressImageFile(file: File): Promise<CompressedImageResult> {
  const originalKb = Math.max(1, Math.round(file.size / 1024));

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode uploaded image.'));
      img.onload = () => {
        const maxDim = 1120;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.74);
        const approxBytes = Math.round(((dataUrl.length - 'data:image/jpeg;base64,'.length) * 3) / 4);
        const compressedKb = Math.max(1, Math.round(approxBytes / 1024));

        resolve({
          base64: dataUrl,
          mimeType: 'image/jpeg',
          originalKb,
          compressedKb,
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compute a safe alphanumeric Firestore document ID using SHA-256.
 */
export async function sha256Id(input: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(input.trim().toLowerCase());
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const bytes = Array.from(new Uint8Array(hashBuffer));
  return bytes
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

function parseNumericValue(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/,/g, '')
    .replace(/^x\s*=\s*/i, '')
    .replace(/%$/, '');

  // Fraction support (e.g. "3/4" or "-1/2")
  const fracMatch = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)$/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den !== 0) {
      return num / den;
    }
  }

  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);

  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      if (a[i - 1] === b[j - 1]) {
        dp[j] = prev;
      } else {
        dp[j] = 1 + Math.min(prev, dp[j], dp[j - 1]);
      }
      prev = temp;
    }
  }

  return dp[n];
}

export interface SpellingIssue {
  wrong: string;
  correct: string;
}

export function findSpellingIssues(expectedText: string, studentText: string): SpellingIssue[] {
  const expRawWords = expectedText.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || [];
  const stuRawWords = studentText.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || [];
  if (expRawWords.length === 0 || stuRawWords.length === 0) return [];

  const expLowerSet = new Set(expRawWords.map((w) => w.toLowerCase()));
  const issues: SpellingIssue[] = [];
  const seenWrong = new Set<string>();

  // Check split-word spelling error like "after noon" vs "afternoon"
  const expNoSpace = expectedText.toLowerCase().replace(/[^a-z]/g, '');
  const stuNoSpace = studentText.toLowerCase().replace(/[^a-z]/g, '');
  if (
    expNoSpace.length >= 5 &&
    expNoSpace === stuNoSpace &&
    normalizeShortText(expectedText) !== normalizeShortText(studentText)
  ) {
    return [{ wrong: studentText.trim(), correct: expectedText.trim() }];
  }

  for (const rawStu of stuRawWords) {
    const stu = rawStu.toLowerCase();
    if (stu.length < 4 || expLowerSet.has(stu) || seenWrong.has(stu)) continue;

    let bestMatch = '';
    let bestDist = Infinity;
    for (const rawExp of expRawWords) {
      const exp = rawExp.toLowerCase();
      if (exp.length < 4) continue;
      const dist = editDistance(stu, exp);
      const maxAllowed = Math.max(stu.length, exp.length) >= 6 ? 2 : 1;
      if (dist > 0 && dist <= maxAllowed && dist < bestDist) {
        bestDist = dist;
        bestMatch = rawExp;
      }
    }

    if (bestMatch) {
      seenWrong.add(stu);
      issues.push({ wrong: rawStu, correct: bestMatch });
    }
  }

  return issues;
}

function normalizeShortText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:'"`]+$/g, '')
    .replace(/\s+/g, ' ');
}

export interface CodeMarkResult {
  handledByCode: boolean;
  isCorrect: boolean;
  scoreFraction: number;
  feedback?: string;
}

/**
 * Phase 3 Optimization: Code-based deterministic marking.
 * Multiple choice, numbers (including fractions & decimals), and short exact answers
 * are marked instantly with zero AI calls. Only 'written' goes to AI.
 */
export function markObjectiveAnswer(
  questionType: QuestionType,
  expectedAnswer: string,
  studentAnswer: string
): CodeMarkResult {
  if (questionType === 'written') {
    return { handledByCode: false, isCorrect: false, scoreFraction: 0 };
  }

  const trimmedStudent = studentAnswer.trim();
  if (!trimmedStudent) {
    return {
      handledByCode: true,
      isCorrect: false,
      scoreFraction: 0,
      feedback: 'No answer entered yet.',
    };
  }

  if (questionType === 'mcq') {
    const isCorrect = normalizeShortText(trimmedStudent) === normalizeShortText(expectedAnswer);
    return {
      handledByCode: true,
      isCorrect,
      scoreFraction: isCorrect ? 1 : 0,
      feedback: isCorrect ? 'Correct choice!' : 'Not quite right — review the walkthrough below.',
    };
  }

  if (questionType === 'number') {
    const expectedNum = parseNumericValue(expectedAnswer);
    const studentNum = parseNumericValue(trimmedStudent);
    if (expectedNum !== null && studentNum !== null) {
      const isCorrect = Math.abs(expectedNum - studentNum) <= 0.005;
      return {
        handledByCode: true,
        isCorrect,
        scoreFraction: isCorrect ? 1 : 0,
        feedback: isCorrect ? 'Exact numerical match!' : 'Check your calculation steps below.',
      };
    }
    const fallbackMatch = normalizeShortText(trimmedStudent) === normalizeShortText(expectedAnswer);
    return {
      handledByCode: true,
      isCorrect: fallbackMatch,
      scoreFraction: fallbackMatch ? 1 : 0,
      feedback: fallbackMatch ? 'Correct!' : 'Check your answer using the walkthrough below.',
    };
  }

  // short_exact
  const normStudent = normalizeShortText(trimmedStudent);
  const normExpected = normalizeShortText(expectedAnswer);
  const isCorrect = normStudent === normExpected;
  if (isCorrect) {
    return {
      handledByCode: true,
      isCorrect: true,
      scoreFraction: 1,
      feedback: 'Spot on!',
    };
  }

  const spellingIssues = findSpellingIssues(expectedAnswer, trimmedStudent);
  if (spellingIssues.length > 0) {
    const spellingText = spellingIssues
      .map((issue) => `"${issue.wrong}" is spelled "${issue.correct}"`)
      .join('; ');

    let fixedStudent = trimmedStudent;
    for (const issue of spellingIssues) {
      const escaped = issue.wrong.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      fixedStudent = fixedStudent.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), issue.correct);
    }

    const onlySpellingWrong = normalizeShortText(fixedStudent) === normExpected;
    return {
      handledByCode: true,
      isCorrect: false,
      scoreFraction: 0,
      feedback: onlySpellingWrong
        ? `Spelling fix: ${spellingText}. Type the correct spelling on your second try!`
        : `Spelling fix: ${spellingText}. Also check the hints on the Corrections page.`,
    };
  }

  return {
    handledByCode: true,
    isCorrect: false,
    scoreFraction: 0,
    feedback: 'Review the method steps below and try again.',
  };
}
