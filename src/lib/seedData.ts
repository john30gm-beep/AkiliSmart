import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError } from './firebase';
import { OperationType } from '../types/akili';

export const STARTER_TUTOR_PREVIEW = [
  {
    id: 'tutor_amara_okafor',
    displayName: 'Amara Okafor',
    headline: 'Mathematics & Olympiad Problem Solving Specialist',
    bio: '8 years coaching Grade 5–12 learners across algebra, geometry, and exam technique using structured step-by-step methods.',
    subjects: ['Mathematics', 'Algebra', 'Geometry'],
    hourlyRate: 32,
    avatarUrl: '/src/assets/images/tutor_avatar_amara_1796134583891.jpg',
    meetingPlatform: 'Zoom' as const,
    rating: 4.9,
    reviewCount: 42,
    referralCode: 'AMARA-FAM',
  },
  {
    id: 'tutor_david_mensah',
    displayName: 'David Mensah',
    headline: 'Physics, Chemistry & Quantitative Reasoning Tutor',
    bio: 'Former secondary STEM department lead helping learners build strong intuition in mechanics, stoichiometry, and scientific writing.',
    subjects: ['Physics', 'Chemistry', 'Mathematics'],
    hourlyRate: 36,
    avatarUrl: '/src/assets/images/tutor_avatar_david_1796134583255.jpg',
    meetingPlatform: 'Google Meet' as const,
    rating: 4.8,
    reviewCount: 31,
    referralCode: 'DAVID-STEM',
  },
  {
    id: 'tutor_elena_vance',
    displayName: 'Elena Vance',
    headline: 'English Literature, Essay Structure & Reading Comprehension',
    bio: 'Guides learners from hesitant drafts to clear, persuasive analytical essays with structured rubric feedback inside AkiliSmart.',
    subjects: ['English', 'Literature', 'History'],
    hourlyRate: 28,
    avatarUrl: '/src/assets/images/tutor_avatar_elena_1796134582642.jpg',
    meetingPlatform: 'Zoom' as const,
    rating: 4.9,
    reviewCount: 27,
    referralCode: 'ELENA-WRT',
  },
];

const STARTER_PRACTICE_BANK = [
  {
    id: 'prac_math_add_1',
    subjectName: 'Mathematics',
    grade: 'Grade 5',
    topic: 'Addition',
    questionType: 'number',
    prompt: 'Add 487 + 365 using column addition with carrying.',
    options: [],
    correctAnswer: '852',
    explanation: '7 + 5 = 12 (write 2, carry 1); 8 + 6 + 1 = 15 (write 5, carry 1); 4 + 3 + 1 = 8 -> 852.',
  },
  {
    id: 'prac_math_add_2',
    subjectName: 'Mathematics',
    grade: 'Grade 5',
    topic: 'Addition',
    questionType: 'mcq',
    prompt: 'What is 1,294 + 809?',
    options: ['2,093', '2,103', '2,113', '1,993'],
    correctAnswer: '2,103',
    explanation: '1,294 + 800 = 2,094, and 2,094 + 9 = 2,103.',
  },
  {
    id: 'prac_math_add_3',
    subjectName: 'Mathematics',
    grade: 'Grade 5',
    topic: 'Addition',
    questionType: 'number',
    prompt: 'A school library had 648 books and received 279 new books. How many books does it have now?',
    options: [],
    correctAnswer: '927',
    explanation: '648 + 279 = 927 books.',
  },
  {
    id: 'prac_math_alg_1',
    subjectName: 'Mathematics',
    grade: 'Grade 8',
    topic: 'Linear Equations',
    questionType: 'number',
    prompt: 'Solve for x: 3x + 7 = 22',
    options: [],
    correctAnswer: '5',
    explanation: 'Subtract 7 from both sides to get 3x = 15, then divide by 3 to get x = 5.',
  },
  {
    id: 'prac_math_alg_2',
    subjectName: 'Mathematics',
    grade: 'Grade 8',
    topic: 'Linear Equations',
    questionType: 'mcq',
    prompt: 'Which value of x satisfies 2(x - 4) = 10?',
    options: ['x = 7', 'x = 9', 'x = 3', 'x = 11'],
    correctAnswer: 'x = 9',
    explanation: 'Divide both sides by 2: x - 4 = 5. Add 4: x = 9.',
  },
  {
    id: 'prac_math_frac_1',
    subjectName: 'Mathematics',
    grade: 'Grade 6',
    topic: 'Fractions',
    questionType: 'short_exact',
    prompt: 'Simplify 3/4 + 1/8 as a single fraction (e.g. 5/8).',
    options: [],
    correctAnswer: '7/8',
    explanation: 'Convert 3/4 to 6/8, then add 6/8 + 1/8 = 7/8.',
  },
];

export async function ensureUserProfile(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        email: user.email || `${user.uid}@akilismart.local`,
        displayName: user.displayName || 'AkiliSmart Member',
        photoURL: user.photoURL || '',
        referralCode: `AK-${user.uid.slice(0, 6).toUpperCase()}`,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function seedStarterCatalogIfEmpty(uid: string): Promise<void> {
  // Seed public tutors if none exist yet
  try {
    const tutorsQuery = query(collection(db, 'tutors'), where('isPublic', '==', true));
    const tutorsSnap = await getDocs(tutorsQuery);
    if (tutorsSnap.empty) {
      for (const t of STARTER_TUTOR_PREVIEW) {
        await setDoc(doc(db, 'tutors', t.id), {
          userId: uid,
          displayName: t.displayName,
          headline: t.headline,
          bio: t.bio,
          subjects: t.subjects,
          hourlyRate: t.hourlyRate,
          avatarUrl: t.avatarUrl,
          meetingPlatform: t.meetingPlatform,
          rating: t.rating,
          reviewCount: t.reviewCount,
          referralCode: t.referralCode,
          isPublic: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'tutors');
  }

  // Seed starter practice bank questions if empty
  try {
    const bankQuery = query(collection(db, 'practiceBank'), where('isPublic', '==', true));
    const bankSnap = await getDocs(bankQuery);
    if (bankSnap.empty) {
      for (const q of STARTER_PRACTICE_BANK) {
        await setDoc(doc(db, 'practiceBank', q.id), {
          subjectName: q.subjectName,
          grade: q.grade,
          topic: q.topic,
          questionType: q.questionType,
          prompt: q.prompt,
          options: q.options,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation,
          createdByUid: uid,
          isPublic: true,
          createdAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'practiceBank');
  }
}
