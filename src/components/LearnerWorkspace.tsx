import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  FileText,
  GraduationCap,
  HelpCircle,
  Lightbulb,
  LogOut,
  Menu,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Send,
  Star,
  Trash2,
  TrendingUp,
  Upload,
  Video,
  X,
} from 'lucide-react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError } from '../lib/firebase';
import { safeFetchJson } from '../lib/apiClient';
import { compressImageFile, markObjectiveAnswer, sha256Id } from '../lib/markingEngine';
import { downloadTeacherMarkedPdf, getTeacherRemark } from '../lib/pdfReport';
import {
  Exam,
  HomeworkSession,
  LearnerProfile,
  MistakeGuide,
  OperationType,
  PastWork,
  PracticeQuestion,
  Subject,
  TutorBooking,
  TutorProfile,
  TutorReview,
  WorkedExample,
  WorksheetQuestion,
} from '../types/akili';

type SidebarSection = 'homework' | 'subjects' | 'insights' | 'exam' | 'tutors';
type HomeworkTab = 'guided' | 'quick';

interface LearnerWorkspaceProps {
  user: User;
  learner: LearnerProfile;
  onBackToSwitcher: () => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

function normalizeSubjectAlias(name: string): string {
  const s = name.trim().toLowerCase();
  if (!s) return '';
  if (s === 'math' || s === 'maths' || s === 'mathematics' || s === 'arithmetic') {
    return 'mathematics';
  }
  if (
    s === 'eng' ||
    s === 'english' ||
    s === 'english language' ||
    s === 'grammar' ||
    s === 'reading' ||
    s === 'literacy' ||
    s === 'composition'
  ) {
    return 'english';
  }
  if (s === 'sci' || s === 'science' || s === 'integrated science' || s === 'biology' || s === 'chemistry' || s === 'physics') {
    return 'science';
  }
  if (s === 'sst' || s === 'social studies' || s === 'social study') {
    return 'social studies';
  }
  if (s === 'swahili' || s === 'kiswahili') {
    return 'kiswahili';
  }
  return s;
}

function subjectsMatch(selectedName: string, detectedName: string): boolean {
  const a = normalizeSubjectAlias(selectedName);
  const b = normalizeSubjectAlias(detectedName);
  if (!a || !b || b === 'general' || b === 'general studies') return true;
  return a === b || a.includes(b) || b.includes(a);
}

function inferFallbackMismatch(
  selectedName: string,
  questions: WorksheetQuestion[]
): { detectedSubject: string; reason: string } | null {
  if (questions.length === 0) return null;
  const sel = normalizeSubjectAlias(selectedName);
  const mathLikeCount = questions.filter(
    (q) =>
      q.questionType === 'number' ||
      /\d+\s*[+\-x*÷/=]\s*\d+/i.test(q.prompt) ||
      /\b(subtract|multiply|divide|sum|fraction|sh\.|perimeter|area|equation|solve for)\b/i.test(
        q.prompt
      )
  ).length;

  if (sel === 'english' && mathLikeCount >= Math.ceil(questions.length * 0.6)) {
    return {
      detectedSubject: 'Mathematics',
      reason: 'These questions involve numbers and calculations, which fit Mathematics instead of English.',
    };
  }
  if (sel === 'mathematics' && mathLikeCount === 0) {
    const englishLikeCount = questions.filter((q) =>
      /\b(noun|verb|pronoun|adjective|tense|sentence|match each|plural|grammar|spelling|passage)\b/i.test(
        q.prompt
      )
    ).length;
    if (englishLikeCount >= Math.ceil(questions.length * 0.5)) {
      return {
        detectedSubject: 'English',
        reason: 'These questions are grammar or reading exercises, which fit English instead of Mathematics.',
      };
    }
  }
  return null;
}

export const LearnerWorkspace: React.FC<LearnerWorkspaceProps> = ({
  user,
  learner,
  onBackToSwitcher,
}) => {
  const [section, setSection] = useState<SidebarSection>('homework');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Firestore synced collections
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [pastWorks, setPastWorks] = useState<PastWork[]>([]);
  const [sessions, setSessions] = useState<HomeworkSession[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [tutors, setTutors] = useState<TutorProfile[]>([]);
  const [bookings, setBookings] = useState<TutorBooking[]>([]);
  const [reviews, setReviews] = useState<TutorReview[]>([]);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('');

  // Quick Chat State
  const [homeworkTab, setHomeworkTab] = useState<HomeworkTab>('guided');
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: `Hi ${learner.name}! Ask me any quick homework question or switch to Guided Worksheet Session to upload a worksheet and work through it step-by-step.`,
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);

  // Subject selection for homework upload & Subject Hub
  const [uploadSubjectId, setUploadSubjectId] = useState<string>('');
  const [activeSubjectHubId, setActiveSubjectHubId] = useState<string | null>(null);
  const [showInlineAddSubject, setShowInlineAddSubject] = useState(false);
  const [subjectNoteDrafts, setSubjectNoteDrafts] = useState<Record<string, string>>({});
  const [editingNoteSubjectId, setEditingNoteSubjectId] = useState<string | null>(null);
  const [savingSubjectNoteId, setSavingSubjectNoteId] = useState<string | null>(null);
  const [customPracticeTopic, setCustomPracticeTopic] = useState<Record<string, string>>({});

  // Guided Homework Session State
  type UploadedDocItem = {
    id: string;
    base64: string;
    mimeType: string;
    originalKb: number;
    compressedKb: number;
    fileName?: string;
  };
  const [worksheetText, setWorksheetText] = useState('');
  const [readingMaterial, setReadingMaterial] = useState('');
  const [showTextWorksheetInput, setShowTextWorksheetInput] = useState(false);
  const [showReadingNotesInput, setShowReadingNotesInput] = useState(false);
  const [worksheetFiles, setWorksheetFiles] = useState<UploadedDocItem[]>([]);
  const [readingFiles, setReadingFiles] = useState<UploadedDocItem[]>([]);
  const [samePageHasReading, setSamePageHasReading] = useState(false);
  const [focusInstructions, setFocusInstructions] = useState('');
  const [forceFreshParse, setForceFreshParse] = useState(false);
  const [parsingWorksheet, setParsingWorksheet] = useState(false);
  const [activeSession, setActiveSession] = useState<HomeworkSession | null>(null);
  const [guidedStep, setGuidedStep] = useState<'results' | 'corrections'>('results');
  const [showSessionReading, setShowSessionReading] = useState(true);
  const [editingSessionReading, setEditingSessionReading] = useState(false);
  const [sessionReadingDraft, setSessionReadingDraft] = useState('');
  const [savingSessionReading, setSavingSessionReading] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [markingSession, setMarkingSession] = useState(false);
  const [loadingRescueIds, setLoadingRescueIds] = useState<Record<string, boolean>>({});
  const [dismissedExtraPracticePrompt, setDismissedExtraPracticePrompt] = useState(false);
  const [loadingSessionExtraPractice, setLoadingSessionExtraPractice] = useState(false);
  const [removingQuestionId, setRemovingQuestionId] = useState<string | null>(null);
  const [confirmDeleteAssignment, setConfirmDeleteAssignment] = useState(false);
  const [deletingAssignment, setDeletingAssignment] = useState(false);
  const [lastRemovedQuestion, setLastRemovedQuestion] = useState<{
    sessionId: string;
    question: WorksheetQuestion;
    index: number;
  } | null>(null);
  const [pendingMismatch, setPendingMismatch] = useState<{
    selectedSubject: Subject;
    detectedSubject: string;
    reason: string;
    overrideSubjectId: string;
    parsedData: {
      worksheetHash: string;
      title: string;
      methodSummary: string;
      savedReadingSummary: string;
      readingExamples: WorkedExample[];
      parsedQuestions: WorksheetQuestion[];
      aiCallsSaved: number;
      hasExtractedReading: boolean;
      cacheNotice: string | null;
    };
  } | null>(null);
  const [extraPractice, setExtraPractice] = useState<{
    subjectId?: string;
    subjectName: string;
    topic: string;
    lessonNote?: string;
    exampleVisual?: string;
    sourceLocation?: 'embedded' | 'hub' | 'insights';
    questions: PracticeQuestion[];
    answers: Record<string, string>;
    correctionAnswers: Record<string, string>;
    initialResults: Record<string, boolean>;
    finalResults: Record<string, boolean>;
    guides: Record<string, MistakeGuide>;
    guideFromCache: Record<string, boolean>;
    phase: 'answer' | 'results' | 'corrections' | 'final';
    marking: boolean;
    error: string | null;
    initialScore: number;
    finalScore: number;
    fromBankCount: number;
  } | null>(null);

  // Subjects & Past Works Upload State
  const [newSubjectName, setNewSubjectName] = useState('');
  const [addingSubject, setAddingSubject] = useState(false);
  const [pastWorkTitle, setPastWorkTitle] = useState('');
  const [pastWorkType, setPastWorkType] = useState<'homework' | 'exam' | 'assignment'>('homework');
  const [pastWorkNotes, setPastWorkNotes] = useState('');
  const [pastWorkImage, setPastWorkImage] = useState<{
    base64: string;
    mimeType: string;
    originalKb: number;
    compressedKb: number;
    fileName?: string;
  } | null>(null);
  const [analyzingPastWork, setAnalyzingPastWork] = useState(false);
  const [pastWorkError, setPastWorkError] = useState<string | null>(null);

  // Practice Drill State inside Insights & Subject Hub
  const [practiceLoadingTopic, setPracticeLoadingTopic] = useState<string | null>(null);

  // Exam Generator State
  const [examTopics, setExamTopics] = useState('');
  const [examCount, setExamCount] = useState(6);
  const [generatingExam, setGeneratingExam] = useState(false);
  const [activeExam, setActiveExam] = useState<Exam | null>(null);
  const [examGuidedStep, setExamGuidedStep] = useState<'results' | 'corrections'>('results');
  const [loadingExamRescueIds, setLoadingExamRescueIds] = useState<Record<string, boolean>>({});
  const [markingExam, setMarkingExam] = useState(false);
  const [examError, setExamError] = useState<string | null>(null);

  // Tutor Marketplace State
  const [tutorFilter, setTutorFilter] = useState('All');
  const [bookingHours, setBookingHours] = useState<Record<string, number>>({});
  const [bookingBusyId, setBookingBusyId] = useState<string | null>(null);
  const [tutorNotice, setTutorNotice] = useState<string | null>(null);
  const [submissionDrafts, setSubmissionDrafts] = useState<Record<string, string>>({});
  const [reviewForm, setReviewForm] = useState<{ tutorId: string; rating: number; comment: string }>({
    tutorId: '',
    rating: 5,
    comment: '',
  });

  // Subscribe to Subjects
  useEffect(() => {
    const q = query(
      collection(db, 'subjects'),
      where('ownerUid', '==', user.uid),
      where('learnerId', '==', learner.id)
    );
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Subject));
        setSubjects(list);
        if (list.length > 0 && !selectedSubjectId) {
          setSelectedSubjectId(list[0].id);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'subjects')
    );
  }, [user.uid, learner.id]);

  // Subscribe to Past Works
  useEffect(() => {
    const q = query(
      collection(db, 'pastWorks'),
      where('ownerUid', '==', user.uid),
      where('learnerId', '==', learner.id)
    );
    return onSnapshot(
      q,
      (snap) => {
        setPastWorks(snap.docs.map((d) => ({ id: d.id, ...d.data() } as PastWork)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'pastWorks')
    );
  }, [user.uid, learner.id]);

  // Subscribe to Homework Sessions
  useEffect(() => {
    const q = query(
      collection(db, 'homeworkSessions'),
      where('ownerUid', '==', user.uid),
      where('learnerId', '==', learner.id)
    );
    return onSnapshot(
      q,
      (snap) => {
        setSessions(snap.docs.map((d) => ({ id: d.id, ...d.data() } as HomeworkSession)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'homeworkSessions')
    );
  }, [user.uid, learner.id]);

  // Subscribe to Exams
  useEffect(() => {
    const q = query(
      collection(db, 'exams'),
      where('ownerUid', '==', user.uid),
      where('learnerId', '==', learner.id)
    );
    return onSnapshot(
      q,
      (snap) => {
        setExams(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Exam)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'exams')
    );
  }, [user.uid, learner.id]);

  // Subscribe to Tutors, Bookings, Reviews
  useEffect(() => {
    const u1 = onSnapshot(
      query(collection(db, 'tutors'), where('isPublic', '==', true)),
      (snap) => setTutors(snap.docs.map((d) => ({ id: d.id, ...d.data() } as TutorProfile))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'tutors')
    );
    const u2 = onSnapshot(
      query(collection(db, 'tutorBookings'), where('parentUid', '==', user.uid)),
      (snap) =>
        setBookings(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() } as TutorBooking))
            .filter((b) => b.learnerId === learner.id)
        ),
      (err) => handleFirestoreError(err, OperationType.LIST, 'tutorBookings')
    );
    const u3 = onSnapshot(
      query(collection(db, 'tutorReviews'), where('isPublic', '==', true)),
      (snap) => setReviews(snap.docs.map((d) => ({ id: d.id, ...d.data() } as TutorReview))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'tutorReviews')
    );
    return () => {
      u1();
      u2();
      u3();
    };
  }, [user.uid, learner.id]);

  const activeSubject = useMemo(
    () => subjects.find((s) => s.id === selectedSubjectId) || subjects[0] || null,
    [subjects, selectedSubjectId]
  );

  // Ensure a default Mathematics subject exists on first visit if learner has 0 subjects
  async function handleQuickCreateDefaultSubject() {
    await addSubjectByName('Mathematics');
  }

  async function addSubjectByName(name: string): Promise<Subject | null> {
    if (!name.trim()) return null;
    setAddingSubject(true);
    try {
      const cleanName = name.trim();
      const ref = await addDoc(collection(db, 'subjects'), {
        ownerUid: user.uid,
        learnerId: learner.id,
        name: cleanName,
        grade: learner.grade,
        learnedTopics: [],
        strengths: [],
        areasToImprove: [],
        readingNotes: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedSubjectId(ref.id);
      setUploadSubjectId(ref.id);
      setActiveSubjectHubId(ref.id);
      setNewSubjectName('');
      setShowInlineAddSubject(false);
      return {
        id: ref.id,
        ownerUid: user.uid,
        learnerId: learner.id,
        name: cleanName,
        grade: learner.grade,
        learnedTopics: [],
        strengths: [],
        areasToImprove: [],
        readingNotes: '',
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'subjects');
      return null;
    } finally {
      setAddingSubject(false);
    }
  }

  // Persistent per-subject learning memory sync (strengths, areasToImprove, learnedTopics, readingNotes)
  async function syncSubjectMemory(
    subjectId: string,
    updates: {
      readingNotesAppend?: string;
      readingNotesReplace?: string;
      addTopics?: string[];
      addStrengths?: string[];
      removeStrengths?: string[];
      addAreasToImprove?: string[];
      removeAreasToImprove?: string[];
    }
  ) {
    if (!subjectId) return;
    try {
      const existing = subjects.find((s) => s.id === subjectId);
      const mergeList = (
        base: string[] | undefined,
        toAdd: string[] | undefined,
        toRemove: string[] | undefined,
        maxItems: number,
        maxLen: number
      ) => {
        const removeSet = new Set((toRemove || []).map((x) => x.trim().toLowerCase()));
        const seen = new Set<string>();
        const out: string[] = [];
        for (const item of [...(base || []), ...(toAdd || [])]) {
          const clean = String(item || '').trim().slice(0, maxLen);
          const key = clean.toLowerCase();
          if (!clean || removeSet.has(key) || seen.has(key)) continue;
          seen.add(key);
          out.push(clean);
          if (out.length >= maxItems) break;
        }
        return out;
      };

      const nextTopics = mergeList(existing?.learnedTopics, updates.addTopics, undefined, 20, 95);
      const nextStrengths = mergeList(
        existing?.strengths,
        updates.addStrengths,
        updates.removeStrengths,
        12,
        115
      );
      const nextAreas = mergeList(
        existing?.areasToImprove,
        updates.addAreasToImprove,
        updates.removeAreasToImprove,
        12,
        115
      );

      let nextReading = existing?.readingNotes || '';
      if (typeof updates.readingNotesReplace === 'string') {
        nextReading = updates.readingNotesReplace.trim().slice(0, 3900);
      } else if (updates.readingNotesAppend && updates.readingNotesAppend.trim()) {
        const chunk = updates.readingNotesAppend.trim();
        if (!nextReading.toLowerCase().includes(chunk.toLowerCase().slice(0, 60))) {
          nextReading = (nextReading ? `${nextReading}\n\n${chunk}` : chunk).slice(-3900);
        }
      }

      await updateDoc(doc(db, 'subjects', subjectId), {
        readingNotes: nextReading,
        learnedTopics: nextTopics,
        strengths: nextStrengths,
        areasToImprove: nextAreas,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `subjects/${subjectId}`);
    }
  }

  async function handleSaveSubjectReadingNotes(subjectId: string) {
    setSavingSubjectNoteId(subjectId);
    try {
      await syncSubjectMemory(subjectId, {
        readingNotesReplace: subjectNoteDrafts[subjectId] ?? '',
      });
      setEditingNoteSubjectId(null);
    } finally {
      setSavingSubjectNoteId(null);
    }
  }

  async function handleSaveSessionReadingNotes() {
    if (!activeSession) return;
    const cleanSessionNotes = sessionReadingDraft.trim().slice(0, 11800);
    const cleanSubjectNotes = sessionReadingDraft.trim().slice(0, 3900);
    setSavingSessionReading(true);
    setSessionError(null);
    try {
      if (activeSession.status !== 'completed') {
        await updateDoc(doc(db, 'homeworkSessions', activeSession.id), {
          readingMaterial: cleanSessionNotes,
          updatedAt: serverTimestamp(),
        });
        setActiveSession((prev) =>
          prev ? { ...prev, readingMaterial: cleanSessionNotes } : prev
        );
      }
      await syncSubjectMemory(activeSession.subjectId, {
        readingNotesReplace: cleanSubjectNotes,
      });
      setEditingSessionReading(false);
      setShowSessionReading(true);
      setSessionNotice('Reading notes updated.');
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not update reading notes.');
      handleFirestoreError(err, OperationType.UPDATE, `homeworkSessions/${activeSession.id}`);
    } finally {
      setSavingSessionReading(false);
    }
  }

  // Multi-file upload handler (supports 10+ compressed images, PDFs & TXT)
  async function handleFilesSelect(
    files: File[],
    target: 'worksheet' | 'reading' | 'pastWork'
  ) {
    if (!files || files.length === 0) return;
    if (target === 'worksheet' || target === 'reading') {
      setSessionError(null);
      setSessionNotice(null);
    } else {
      setPastWorkError(null);
    }

    try {
      const processedItems: Array<{
        id: string;
        base64: string;
        mimeType: string;
        originalKb: number;
        compressedKb: number;
        fileName?: string;
      }> = [];

      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        const lower = file.name.toLowerCase();

        if (file.type === 'text/plain' || lower.endsWith('.txt')) {
          const txt = await file.text();
          if (target === 'worksheet') {
            setWorksheetText((prev) => (prev ? `${prev}\n\n${txt}` : txt));
            setShowTextWorksheetInput(true);
          } else if (target === 'reading') {
            setReadingMaterial((prev) => (prev ? `${prev}\n\n${txt}` : txt));
            setShowReadingNotesInput(true);
          } else {
            setPastWorkNotes(txt);
            setPastWorkImage(null);
          }
          continue;
        }

        if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
          const sizeKb = Math.max(1, Math.round(file.size / 1024));
          if (sizeKb > 6144) {
            throw new Error(
              `${file.name} exceeds 6 MB. Please upload a smaller PDF or paste the text.`
            );
          }
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
            reader.onload = () => resolve(String(reader.result));
            reader.readAsDataURL(file);
          });
          processedItems.push({
            id: `f_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
            base64: dataUrl,
            mimeType: 'application/pdf',
            originalKb: sizeKb,
            compressedKb: sizeKb,
            fileName: file.name,
          });
          continue;
        }

        const compressed = await compressImageFile(file);
        processedItems.push({
          id: `f_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          ...compressed,
          fileName: file.name,
        });
      }

      if (processedItems.length === 0) return;

      if (target === 'worksheet') {
        setWorksheetFiles((prev) => {
          const combined = [...prev, ...processedItems];
          if (combined.length > 25) {
            setSessionError('You can attach up to 25 files per assignment.');
            return combined.slice(0, 25);
          }
          return combined;
        });
      } else if (target === 'reading') {
        setReadingFiles((prev) => {
          const combined = [...prev, ...processedItems];
          if (combined.length > 25) {
            setSessionError('You can attach up to 25 files for reading material.');
            return combined.slice(0, 25);
          }
          return combined;
        });
      } else {
        setPastWorkImage(processedItems[0]);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'File upload failed.';
      if (target === 'worksheet' || target === 'reading') setSessionError(msg);
      else setPastWorkError(msg);
    }
  }

  // Quick Chat Submit
  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatInput.trim() || chatLoading) return;
    const text = chatInput.trim();
    const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text };
    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput('');
    setChatLoading(true);
    try {
      const data = await safeFetchJson<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectName: activeSubject?.name || 'General Studies',
          grade: learner.grade,
          message: text,
          history: chatMessages.slice(-6),
        }),
      });
      setChatMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', text: data.reply },
      ]);
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Unable to reach Akili right now.',
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  }

  // Save a parsed worksheet into Firestore under the confirmed subject and open the session
  async function finalizeAndOpenParsedSession(
    targetSubject: Subject,
    parsedData: {
      worksheetHash: string;
      title: string;
      methodSummary: string;
      savedReadingSummary: string;
      readingExamples: WorkedExample[];
      parsedQuestions: WorksheetQuestion[];
      aiCallsSaved: number;
      hasExtractedReading: boolean;
      cacheNotice: string | null;
    },
    switchedFromName?: string
  ) {
    const maxScore = parsedData.parsedQuestions.reduce((acc, q) => acc + (q.points || 1), 0);
    const initialSessionReading = (
      parsedData.savedReadingSummary ||
      targetSubject.readingNotes ||
      ''
    )
      .trim()
      .slice(0, 11800);

    const newSessionData = {
      ownerUid: user.uid,
      learnerId: learner.id,
      subjectId: targetSubject.id,
      subjectName: targetSubject.name,
      worksheetHash: parsedData.worksheetHash,
      title: parsedData.title,
      methodSummary: parsedData.methodSummary,
      readingMaterial: initialSessionReading,
      readingExamples: parsedData.readingExamples.slice(0, 4),
      status: 'in_progress' as const,
      questions: parsedData.parsedQuestions,
      maxScore,
      aiCallsSaved: parsedData.aiCallsSaved,
      codeMarkedCount: 0,
      aiMarkedCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const docRef = await addDoc(collection(db, 'homeworkSessions'), newSessionData);

    const questionTopics = parsedData.parsedQuestions.map((q) => q.topic).filter(Boolean);
    // Keep subject-level memory focused on compact rules/methods so long comprehension stories stay only on the session
    const compactSubjectRule = parsedData.hasExtractedReading
      ? parsedData.savedReadingSummary.length > 900
        ? `${parsedData.title}: ${parsedData.methodSummary}`.slice(0, 1000)
        : parsedData.savedReadingSummary
      : undefined;
    void syncSubjectMemory(targetSubject.id, {
      readingNotesAppend: compactSubjectRule,
      addTopics: questionTopics,
    });

    setSelectedSubjectId(targetSubject.id);
    setUploadSubjectId(targetSubject.id);
    setActiveSubjectHubId(targetSubject.id);
    setActiveSession({ id: docRef.id, ...newSessionData });
    setGuidedStep('results');
    setShowSessionReading(true);
    setEditingSessionReading(false);
    setSessionReadingDraft('');
    setExtraPractice(null);
    setDismissedExtraPracticePrompt(false);
    setPendingMismatch(null);
    setWorksheetText('');
    setReadingMaterial('');
    setWorksheetFiles([]);
    setReadingFiles([]);
    setSamePageHasReading(false);
    setFocusInstructions('');
    setShowTextWorksheetInput(false);
    setShowReadingNotesInput(false);
    setForceFreshParse(false);
    if (switchedFromName) {
      setSessionNotice(`Moved assignment from ${switchedFromName} to ${targetSubject.name}.`);
    } else if (parsedData.cacheNotice) {
      setSessionNotice(parsedData.cacheNotice);
    }
  }

  // Guided Session Step 1: Parse or Reuse Cached Worksheet (Requires explicit Subject selection + checks mismatch)
  async function handleStartGuidedSession(e: React.FormEvent) {
    e.preventDefault();
    setSessionError(null);
    setSessionNotice(null);
    setPendingMismatch(null);

    const chosenSubject = subjects.find((s) => s.id === uploadSubjectId) || null;
    if (!chosenSubject) {
      setSessionError('Please choose a subject for this homework (or click + Add subject below).');
      return;
    }
    if (!worksheetText.trim() && worksheetFiles.length === 0) {
      setSessionError('Upload worksheet photos/PDF or type/paste worksheet questions to begin.');
      return;
    }

    const normalizeExamples = (raw: unknown): WorkedExample[] =>
      (Array.isArray(raw) ? raw : [])
        .slice(0, 4)
        .map((ex: Partial<WorkedExample>) => ({
          problem: String(ex?.problem || '').slice(0, 400),
          visualLayout: String(ex?.visualLayout || '').slice(0, 1200),
          solutionSteps: Array.isArray(ex?.solutionSteps)
            ? ex.solutionSteps.slice(0, 12).map((s) => String(s || '').slice(0, 450))
            : [],
          finalAnswer: String(ex?.finalAnswer || '').slice(0, 250),
        }))
        .filter((ex) => Boolean(ex.problem || ex.visualLayout || ex.finalAnswer));

    setSelectedSubjectId(chosenSubject.id);
    setParsingWorksheet(true);
    try {
      const worksheetSig = worksheetFiles.map((f) => f.base64).join('|');
      const readingSig = readingFiles.map((f) => f.base64).join('|');
      const cleanFocus = focusInstructions.trim();
      const rawSignature = `v9|${chosenSubject.name}|${learner.grade}|${
        samePageHasReading ? 'same' : 'sep'
      }|${cleanFocus}|${worksheetText.trim()}|${readingMaterial.trim()}|${worksheetSig}|${readingSig}`;
      const worksheetHash = await sha256Id(rawSignature);

      // Phase 3: Check cachedWorksheets before calling AI
      const cacheRef = doc(db, 'cachedWorksheets', worksheetHash);
      const cacheSnap = forceFreshParse ? null : await getDoc(cacheRef);

      let title = '';
      let methodSummary = '';
      let savedReadingSummary = readingMaterial.trim();
      let readingExamples: WorkedExample[] = [];
      let parsedQuestions: WorksheetQuestion[] = [];
      let detectedSubject = '';
      let subjectMismatchReason = '';
      let aiCallsSaved = 0;
      let cacheNotice: string | null = null;

      if (cacheSnap && cacheSnap.exists()) {
        const cached = cacheSnap.data();
        title = cached.title;
        methodSummary = cached.methodSummary;
        detectedSubject = String(cached.detectedSubject || '');
        subjectMismatchReason = String(cached.subjectMismatchReason || '');
        savedReadingSummary = String(cached.readingMaterial || readingMaterial || '').trim();
        readingExamples = normalizeExamples(cached.readingExamples);
        parsedQuestions = (cached.questions || []).map((q: WorksheetQuestion) => ({
          ...q,
          studentAnswer: '',
          correctionAnswer: '',
        }));
        aiCallsSaved = 1;
        cacheNotice = 'Reused parsed worksheet from AkiliSmart cache — 0 AI parsing calls used.';
      } else {
        const data = await safeFetchJson<{
          title?: string;
          detectedSubject?: string;
          subjectMismatchReason?: string;
          methodSummary?: string;
          readingMaterial?: string;
          readingExamples?: Partial<WorkedExample>[];
          questions?: Partial<WorksheetQuestion>[];
        }>('/api/ai/parse-worksheet', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subjectName: chosenSubject.name,
            grade: learner.grade,
            worksheetText: worksheetText.trim(),
            readingMaterial: readingMaterial.trim(),
            images: worksheetFiles.map((f) => ({
              base64: f.base64,
              mimeType: f.mimeType,
              fileName: f.fileName,
            })),
            readingImages: readingFiles.map((f) => ({
              base64: f.base64,
              mimeType: f.mimeType,
              fileName: f.fileName,
            })),
            focusInstructions: cleanFocus,
            samePageHasReading,
          }),
        });

        title = String(data.title || `${chosenSubject.name} Worksheet`).slice(0, 140);
        detectedSubject = String(data.detectedSubject || '').slice(0, 80).trim();
        subjectMismatchReason = String(data.subjectMismatchReason || '').slice(0, 390).trim();
        methodSummary = String(data.methodSummary || 'Show clear step-by-step working.').slice(0, 950);
        savedReadingSummary = String(data.readingMaterial || readingMaterial || '').trim();
        readingExamples = normalizeExamples(data.readingExamples);
        parsedQuestions = (Array.isArray(data.questions) ? data.questions : [])
          .slice(0, 50)
          .map((q: Partial<WorksheetQuestion>, idx: number) => ({
            id: String(q.id || `q_${idx + 1}`),
            prompt: String(q.prompt || '').slice(0, 900),
            questionType:
              q.questionType === 'mcq' ||
              q.questionType === 'number' ||
              q.questionType === 'short_exact' ||
              q.questionType === 'written'
                ? q.questionType
                : 'short_exact',
            options: Array.isArray(q.options) ? q.options.slice(0, 6).map(String) : [],
            correctAnswer: String(q.correctAnswer || ''),
            topic: String(q.topic || chosenSubject.name).slice(0, 80),
            points: Number(q.points) > 0 ? Number(q.points) : 1,
            studentAnswer: '',
          }));

        if (parsedQuestions.length === 0) {
          throw new Error(
            'No matching questions were detected. Check your section filter or try clearer photos.'
          );
        }

        // Write shared cache in the background so the learner opens the worksheet immediately
        void setDoc(cacheRef, {
          hash: worksheetHash,
          subjectName: chosenSubject.name,
          grade: learner.grade,
          title,
          detectedSubject,
          subjectMismatchReason,
          readingMaterial: savedReadingSummary.slice(0, 11800),
          readingExamples,
          methodSummary,
          questions: parsedQuestions,
          createdByUid: user.uid,
          isPublic: true,
          createdAt: serverTimestamp(),
        }).catch((err) => {
          console.warn('Worksheet cache write skipped:', err);
        });
      }

      const hasExtractedReading =
        Boolean(readingMaterial.trim()) ||
        readingFiles.length > 0 ||
        Boolean(savedReadingSummary) ||
        readingExamples.length > 0;

      const parsedData = {
        worksheetHash,
        title,
        methodSummary,
        savedReadingSummary: savedReadingSummary || readingMaterial.trim(),
        readingExamples,
        parsedQuestions,
        aiCallsSaved,
        hasExtractedReading,
        cacheNotice,
      };

      // Check AI subject detection + local heuristic fallback for subject mismatch
      const fallbackCheck = !detectedSubject
        ? inferFallbackMismatch(chosenSubject.name, parsedQuestions)
        : null;
      const effectiveDetected = detectedSubject || fallbackCheck?.detectedSubject || '';
      const effectiveReason =
        subjectMismatchReason ||
        fallbackCheck?.reason ||
        `This uploaded assignment appears to be ${effectiveDetected}, not ${chosenSubject.name}.`;

      if (effectiveDetected && !subjectsMatch(chosenSubject.name, effectiveDetected)) {
        const matchedExisting = subjects.find((s) => subjectsMatch(s.name, effectiveDetected));
        setPendingMismatch({
          selectedSubject: chosenSubject,
          detectedSubject: effectiveDetected,
          reason: effectiveReason,
          overrideSubjectId: matchedExisting?.id || '',
          parsedData,
        });
        return;
      }

      await finalizeAndOpenParsedSession(chosenSubject, parsedData);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Unable to start session.');
    } finally {
      setParsingWorksheet(false);
    }
  }

  // Delete an entire uploaded assignment session (when not due today or all questions removed)
  async function handleDeleteAssignmentSession(sessionId: string, reason?: string) {
    setDeletingAssignment(true);
    setSessionError(null);
    try {
      await deleteDoc(doc(db, 'homeworkSessions', sessionId));
      if (activeSession?.id === sessionId) {
        setActiveSession(null);
        setGuidedStep('results');
        setExtraPractice(null);
        setConfirmDeleteAssignment(false);
        setLastRemovedQuestion(null);
      }
      setSessionNotice(reason || 'Assignment cancelled and removed.');
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not remove assignment.');
      handleFirestoreError(err, OperationType.DELETE, `homeworkSessions/${sessionId}`);
    } finally {
      setDeletingAssignment(false);
    }
  }

  // Remove a single question from an active assignment session (e.g. not assigned for today)
  async function handleRemoveQuestionFromSession(questionId: string) {
    if (!activeSession || activeSession.status === 'completed') return;
    const removeIndex = activeSession.questions.findIndex((q) => q.id === questionId);
    if (removeIndex < 0) return;

    const removedQuestion = activeSession.questions[removeIndex];
    const remainingQuestions = activeSession.questions.filter((q) => q.id !== questionId);

    if (remainingQuestions.length === 0) {
      await handleDeleteAssignmentSession(
        activeSession.id,
        'Removed the last question — assignment cancelled.'
      );
      return;
    }

    setRemovingQuestionId(questionId);
    setSessionError(null);
    try {
      const nextMaxScore = remainingQuestions.reduce((acc, q) => acc + (q.points || 1), 0);
      const updatePayload: Record<string, unknown> = {
        questions: remainingQuestions,
        maxScore: nextMaxScore,
        updatedAt: serverTimestamp(),
      };

      let nextInitialScore = activeSession.initialScore;
      let nextFinalScore = activeSession.finalScore;
      let nextStatus: HomeworkSession['status'] = activeSession.status;

      if (activeSession.status === 'marked') {
        nextInitialScore = remainingQuestions.reduce(
          (acc, q) => acc + (q.isCorrectInitial ? q.points || 1 : 0),
          0
        );
        nextFinalScore = remainingQuestions.reduce(
          (acc, q) => acc + (q.isCorrectFinal ? q.points || 1 : 0),
          0
        );
        if (remainingQuestions.every((q) => q.isCorrectInitial)) {
          nextStatus = 'completed';
        }
        updatePayload.initialScore = nextInitialScore;
        updatePayload.finalScore = nextFinalScore;
        updatePayload.status = nextStatus;
      }

      await updateDoc(doc(db, 'homeworkSessions', activeSession.id), updatePayload);

      setActiveSession({
        ...activeSession,
        questions: remainingQuestions,
        maxScore: nextMaxScore,
        initialScore: nextInitialScore,
        finalScore: nextFinalScore,
        status: nextStatus,
      });
      setLastRemovedQuestion({
        sessionId: activeSession.id,
        question: removedQuestion,
        index: removeIndex,
      });
      setSessionNotice(`Removed Question ${removeIndex + 1} from today's assignment.`);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not remove question.');
      handleFirestoreError(err, OperationType.UPDATE, `homeworkSessions/${activeSession.id}`);
    } finally {
      setRemovingQuestionId(null);
    }
  }

  // Restore the most recently removed question back into the active assignment
  async function handleUndoRemovedQuestion() {
    if (!activeSession || !lastRemovedQuestion || lastRemovedQuestion.sessionId !== activeSession.id) {
      return;
    }
    setRemovingQuestionId(lastRemovedQuestion.question.id);
    setSessionError(null);
    try {
      const restored = [...activeSession.questions];
      const insertAt = Math.min(Math.max(0, lastRemovedQuestion.index), restored.length);
      restored.splice(insertAt, 0, lastRemovedQuestion.question);
      const nextMaxScore = restored.reduce((acc, q) => acc + (q.points || 1), 0);

      const updatePayload: Record<string, unknown> = {
        questions: restored,
        maxScore: nextMaxScore,
        updatedAt: serverTimestamp(),
      };

      let nextInitialScore = activeSession.initialScore;
      let nextFinalScore = activeSession.finalScore;
      let nextStatus = activeSession.status;
      if (activeSession.status === 'marked') {
        nextInitialScore = restored.reduce(
          (acc, q) => acc + (q.isCorrectInitial ? q.points || 1 : 0),
          0
        );
        nextFinalScore = restored.reduce(
          (acc, q) => acc + (q.isCorrectFinal ? q.points || 1 : 0),
          0
        );
        updatePayload.initialScore = nextInitialScore;
        updatePayload.finalScore = nextFinalScore;
        updatePayload.status = nextStatus;
      }

      await updateDoc(doc(db, 'homeworkSessions', activeSession.id), updatePayload);
      setActiveSession({
        ...activeSession,
        questions: restored,
        maxScore: nextMaxScore,
        initialScore: nextInitialScore,
        finalScore: nextFinalScore,
        status: nextStatus,
      });
      setLastRemovedQuestion(null);
      setSessionNotice('Question restored to today’s assignment.');
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not restore question.');
      handleFirestoreError(err, OperationType.UPDATE, `homeworkSessions/${activeSession.id}`);
    } finally {
      setRemovingQuestionId(null);
    }
  }

  // Guided Session Step 2: Mark all answers (code-based for objective, AI only for written; keep answers hidden; fetch/cache guides)
  async function handleMarkGuidedSession() {
    if (!activeSession) return;
    setMarkingSession(true);
    setSessionError(null);

    try {
      let codeMarkedCount = 0;
      let aiMarkedCount = 0;
      let aiCallsSaved = activeSession.aiCallsSaved || 0;
      let initialScore = 0;

      const results = await Promise.all(
        activeSession.questions.map(async (q) => {
          const studentAnswer = String(q.studentAnswer || '').trim();
          const codeResult = markObjectiveAnswer(q.questionType, q.correctAnswer, studentAnswer);

          let isCorrect = false;
          let feedback = '';
          let markedBy: 'code' | 'ai' = 'code';
          let qCodeMarked = 0;
          let qAiMarked = 0;
          let qAiSaved = 0;

          if (codeResult.handledByCode) {
            qCodeMarked = 1;
            qAiSaved = 1;
            isCorrect = codeResult.isCorrect;
            feedback = codeResult.feedback || '';
          } else {
            markedBy = 'ai';
            qAiMarked = 1;
            const data = await safeFetchJson<{ isCorrect?: boolean; feedback?: string }>(
              '/api/ai/mark-written',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  grade: learner.grade,
                  questionPrompt: q.prompt,
                  expectedAnswer: q.correctAnswer,
                  studentAnswer,
                  methodSummary: activeSession.methodSummary,
                }),
              }
            );
            isCorrect = Boolean(data.isCorrect);
            feedback = String(data.feedback || '');
          }

          if (isCorrect) {
            return {
              question: {
                ...q,
                isCorrectInitial: true,
                isCorrectFinal: true,
                markedBy,
                feedback,
              } as WorksheetQuestion,
              scoreDelta: q.points || 1,
              qCodeMarked,
              qAiMarked,
              qAiSaved,
            };
          }

          // Phase 3: Check cachedGuides for this mistake before calling AI
          const guideKey = await sha256Id(
            `v4|${learner.grade}|${q.prompt}|${studentAnswer.toLowerCase()}|${activeSession.methodSummary || ''}`
          );
          const guideRef = doc(db, 'cachedGuides', guideKey);
          const guideSnap = await getDoc(guideRef);

          let guideData;
          let guideFromCache = false;

          if (guideSnap.exists()) {
            const g = guideSnap.data();
            const rawSteps: string[] = Array.isArray(g.steps) ? g.steps.map(String) : [];
            const boardEntry = rawSteps.find((s) => s.startsWith('BOARD:'));
            const setupVisual = boardEntry ? boardEntry.slice(6).replace(/^\n+|\s+$/g, '') : '';
            guideData = {
              setupVisual,
              steps: rawSteps.filter((s) => !s.startsWith('BOARD:')),
              workedExamples: Array.isArray(g.workedExamples) ? g.workedExamples : [],
            };
            guideFromCache = true;
            qAiSaved += 1;
          } else {
            // Scoped prompt: send ONLY this single question & method
            const wData = await safeFetchJson<{
              setupVisual?: unknown;
              steps?: unknown[];
              workedExamples?: unknown[];
            }>(
              '/api/ai/walkthrough',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  subjectName: activeSession.subjectName,
                  grade: learner.grade,
                  questionPrompt: q.prompt,
                  studentAnswer,
                  correctAnswer: q.correctAnswer,
                  methodSummary: activeSession.methodSummary,
                }),
              }
            );

            const setupVisual =
              typeof wData.setupVisual === 'string'
                ? wData.setupVisual.replace(/^\n+|\s+$/g, '')
                : '';
            const cleanSteps = Array.isArray(wData.steps) ? wData.steps.slice(0, 8).map(String) : [];
            const cleanExamples = Array.isArray(wData.workedExamples)
              ? wData.workedExamples.slice(0, 2).map((ex: unknown) => {
                  const e = (ex || {}) as Record<string, unknown>;
                  return {
                    problem: String(e.problem || ''),
                    visualLayout:
                      typeof e.visualLayout === 'string'
                        ? e.visualLayout.replace(/^\n+|\s+$/g, '')
                        : '',
                    solutionSteps: Array.isArray(e.solutionSteps) ? e.solutionSteps.map(String) : [],
                    finalAnswer: String(e.finalAnswer || ''),
                  };
                })
              : [];

            guideData = {
              setupVisual,
              steps: cleanSteps,
              workedExamples: cleanExamples,
            };

            const cachedSteps = setupVisual
              ? [`BOARD:${setupVisual}`, ...cleanSteps].slice(0, 10)
              : cleanSteps;

            try {
              await setDoc(guideRef, {
                guideKey,
                subjectName: activeSession.subjectName,
                questionPrompt: q.prompt.slice(0, 950),
                wrongAnswerNormalized: studentAnswer.toLowerCase().slice(0, 280),
                methodUsed: String(activeSession.methodSummary || '').slice(0, 480),
                steps: cachedSteps,
                workedExamples: cleanExamples,
                createdByUid: user.uid,
                isPublic: true,
                createdAt: serverTimestamp(),
              });
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, `cachedGuides/${guideKey}`);
            }
          }

          return {
            question: {
              ...q,
              isCorrectInitial: false,
              isCorrectFinal: false,
              markedBy,
              feedback,
              guideKey,
              guideFromCache,
              guide: guideData,
              correctionAnswer: '',
            } as WorksheetQuestion,
            scoreDelta: 0,
            qCodeMarked,
            qAiMarked,
            qAiSaved,
          };
        })
      );

      const updatedQuestions = results.map((r) => r.question);
      for (const r of results) {
        initialScore += r.scoreDelta;
        codeMarkedCount += r.qCodeMarked;
        aiMarkedCount += r.qAiMarked;
        aiCallsSaved += r.qAiSaved;
      }

      const allRight = updatedQuestions.every((q) => q.isCorrectInitial);
      const nextStatus = allRight ? 'completed' : 'marked';

      await updateDoc(doc(db, 'homeworkSessions', activeSession.id), {
        questions: updatedQuestions,
        status: nextStatus,
        initialScore,
        finalScore: allRight ? initialScore : initialScore,
        aiCallsSaved,
        codeMarkedCount,
        aiMarkedCount,
        updatedAt: serverTimestamp(),
      });

      const rightTopics = Array.from(
        new Set(updatedQuestions.filter((q) => q.isCorrectInitial).map((q) => q.topic).filter(Boolean))
      );
      const missedTopics = Array.from(
        new Set(updatedQuestions.filter((q) => !q.isCorrectInitial).map((q) => q.topic).filter(Boolean))
      );
      const allSessionTopics = Array.from(
        new Set(updatedQuestions.map((q) => q.topic).filter(Boolean))
      );
      void syncSubjectMemory(activeSession.subjectId, {
        addTopics: allSessionTopics,
        addStrengths: rightTopics,
        addAreasToImprove: missedTopics,
      });

      setActiveSession({
        ...activeSession,
        questions: updatedQuestions,
        status: nextStatus,
        initialScore,
        finalScore: initialScore,
        aiCallsSaved,
        codeMarkedCount,
        aiMarkedCount,
      });
      setGuidedStep('results');
      setDismissedExtraPracticePrompt(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Marking failed.');
    } finally {
      setMarkingSession(false);
    }
  }

  // Guided Session Step 3: Mark Corrections & Offer Extra Practice
  async function handleMarkCorrections() {
    if (!activeSession) return;
    setMarkingSession(true);
    setSessionError(null);

    try {
      let finalScore = 0;
      let codeMarkedCount = activeSession.codeMarkedCount || 0;
      let aiMarkedCount = activeSession.aiMarkedCount || 0;
      let aiCallsSaved = activeSession.aiCallsSaved || 0;

      let missedTopic = activeSession.questions[0]?.topic || activeSession.subjectName;

      const correctionResults = await Promise.all(
        activeSession.questions.map(async (q) => {
          if (q.isCorrectInitial) {
            return {
              question: q,
              scoreDelta: q.points || 1,
              qCodeMarked: 0,
              qAiMarked: 0,
              qAiSaved: 0,
              topic: undefined as string | undefined,
            };
          }

          const correction = String(q.correctionAnswer || '').trim();
          const codeResult = markObjectiveAnswer(q.questionType, q.correctAnswer, correction);

          let isCorrectNow = false;
          let feedback = q.feedback || '';
          let qCodeMarked = 0;
          let qAiMarked = 0;
          let qAiSaved = 0;

          if (codeResult.handledByCode) {
            qCodeMarked = 1;
            qAiSaved = 1;
            isCorrectNow = codeResult.isCorrect;
            feedback = isCorrectNow
              ? 'Correction verified! Well done applying the method.'
              : codeResult.feedback && codeResult.feedback.includes('Spelling')
              ? codeResult.feedback
              : 'Still off — review the worked examples and try a practice drill.';
          } else {
            qAiMarked = 1;
            const data = await safeFetchJson<{ isCorrect?: boolean; feedback?: string }>(
              '/api/ai/mark-written',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  grade: learner.grade,
                  questionPrompt: q.prompt,
                  expectedAnswer: q.correctAnswer,
                  studentAnswer: correction,
                  methodSummary: activeSession.methodSummary,
                }),
              }
            );
            isCorrectNow = Boolean(data.isCorrect);
            feedback = String(data.feedback || '');
          }

          let rescueOptions: string[] | undefined = q.rescueOptions;
          let rescueCorrectOption: string | undefined = q.rescueCorrectOption;

          if (!isCorrectNow) {
            if (Array.isArray(q.options) && q.options.length >= 2) {
              rescueOptions = q.options.slice(0, 6);
              rescueCorrectOption = q.correctAnswer;
            } else {
              try {
                const rData = await safeFetchJson<{ options?: unknown[]; correctOption?: string }>(
                  '/api/ai/rescue-options',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      subjectName: activeSession.subjectName,
                      grade: learner.grade,
                      questionPrompt: q.prompt,
                      correctAnswer: q.correctAnswer,
                      readingMaterial: activeSession.readingMaterial || '',
                      wrongAnswer: correction || q.studentAnswer || '',
                    }),
                  }
                );
                if (Array.isArray(rData.options) && rData.options.length >= 2) {
                  rescueOptions = rData.options.slice(0, 6).map(String);
                  rescueCorrectOption = String(rData.correctOption || q.correctAnswer);
                }
              } catch {
                // Non-fatal: learner can still click "Show multiple-choice answers" on demand
              }
            }
          }

          return {
            question: {
              ...q,
              isCorrectFinal: isCorrectNow,
              feedback,
              ...(rescueOptions ? { rescueOptions } : {}),
              ...(rescueCorrectOption ? { rescueCorrectOption } : {}),
              rescueMarked: false,
            } as WorksheetQuestion,
            scoreDelta: isCorrectNow ? q.points || 1 : 0,
            qCodeMarked,
            qAiMarked,
            qAiSaved,
            topic: q.topic,
          };
        })
      );

      const finalQuestions = correctionResults.map((r) => r.question);
      for (const r of correctionResults) {
        finalScore += r.scoreDelta;
        codeMarkedCount += r.qCodeMarked;
        aiMarkedCount += r.qAiMarked;
        aiCallsSaved += r.qAiSaved;
        if (r.topic) missedTopic = r.topic;
      }

      await updateDoc(doc(db, 'homeworkSessions', activeSession.id), {
        questions: finalQuestions,
        status: 'completed',
        finalScore,
        aiCallsSaved,
        codeMarkedCount,
        aiMarkedCount,
        updatedAt: serverTimestamp(),
      });

      const fixedTopics = Array.from(
        new Set(
          finalQuestions
            .filter((q) => !q.isCorrectInitial && q.isCorrectFinal)
            .map((q) => q.topic)
            .filter(Boolean)
        )
      );
      const stillMissedTopics = Array.from(
        new Set(finalQuestions.filter((q) => !q.isCorrectFinal).map((q) => q.topic).filter(Boolean))
      );
      void syncSubjectMemory(activeSession.subjectId, {
        addStrengths: fixedTopics,
        removeAreasToImprove: fixedTopics.filter((t) => !stillMissedTopics.includes(t)),
        addAreasToImprove: stillMissedTopics,
      });

      setActiveSession({
        ...activeSession,
        questions: finalQuestions,
        status: 'completed',
        finalScore,
        aiCallsSaved,
        codeMarkedCount,
        aiMarkedCount,
      });
      setDismissedExtraPracticePrompt(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not check corrections.');
    } finally {
      setMarkingSession(false);
    }
  }

  // On-demand multiple-choice rescue loader (for sessions without cached rescue choices)
  async function handleFetchRescueOptions(questionId: string) {
    if (!activeSession) return;
    const targetQ = activeSession.questions.find((item) => item.id === questionId);
    if (!targetQ) return;

    setLoadingRescueIds((prev) => ({ ...prev, [questionId]: true }));
    setSessionError(null);
    try {
      let options: string[] = [];
      let correctOption = targetQ.correctAnswer;

      if (Array.isArray(targetQ.options) && targetQ.options.length >= 2) {
        options = targetQ.options.slice(0, 6);
      } else {
        const rData = await safeFetchJson<{ options?: unknown[]; correctOption?: string }>(
          '/api/ai/rescue-options',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subjectName: activeSession.subjectName,
              grade: learner.grade,
              questionPrompt: targetQ.prompt,
              correctAnswer: targetQ.correctAnswer,
              readingMaterial: activeSession.readingMaterial || '',
              wrongAnswer: targetQ.correctionAnswer || targetQ.studentAnswer || '',
            }),
          }
        );
        if (Array.isArray(rData.options) && rData.options.length >= 2) {
          options = rData.options.slice(0, 6).map(String);
          correctOption = String(rData.correctOption || targetQ.correctAnswer);
        }
      }

      if (options.length < 2) {
        throw new Error('Could not generate multiple-choice answers right now.');
      }

      const nextQuestions = activeSession.questions.map((item) =>
        item.id === questionId
          ? { ...item, rescueOptions: options, rescueCorrectOption: correctOption }
          : item
      );

      setActiveSession({ ...activeSession, questions: nextQuestions });
      try {
        await updateDoc(doc(db, 'homeworkSessions', activeSession.id), {
          questions: nextQuestions,
          finalScore: activeSession.finalScore ?? 0,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `homeworkSessions/${activeSession.id}`);
      }
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : 'Unable to load multiple-choice options.'
      );
    } finally {
      setLoadingRescueIds((prev) => ({ ...prev, [questionId]: false }));
    }
  }

  // On-the-spot marking when learner chooses one of the multiple-choice rescue answers
  async function handleSelectRescueOption(questionId: string, chosenOption: string) {
    if (!activeSession) return;
    const targetQ = activeSession.questions.find((item) => item.id === questionId);
    if (!targetQ || targetQ.rescueMarked) return;

    const expectedOpt = (targetQ.rescueCorrectOption || targetQ.correctAnswer || '').trim();
    const isCorrectNow =
      chosenOption.trim().toLowerCase() === expectedOpt.toLowerCase();

    const nextQuestions = activeSession.questions.map((item) => {
      if (item.id !== questionId) return item;
      return {
        ...item,
        rescueAnswer: chosenOption,
        rescueMarked: true,
        isCorrectFinal: isCorrectNow,
        feedback: isCorrectNow
          ? 'Spot on! You picked the right answer on the spot.'
          : `Not quite — the best answer is "${expectedOpt}".`,
      };
    });

    const nextFinalScore = nextQuestions.reduce(
      (acc, q) => acc + (q.isCorrectFinal ? q.points || 1 : 0),
      0
    );

    setActiveSession({
      ...activeSession,
      questions: nextQuestions,
      finalScore: nextFinalScore,
    });

    try {
      await updateDoc(doc(db, 'homeworkSessions', activeSession.id), {
        questions: nextQuestions,
        finalScore: nextFinalScore,
        updatedAt: serverTimestamp(),
      });
      if (isCorrectNow && targetQ.topic) {
        const stillMissedSameTopic = nextQuestions.some(
          (q) => !q.isCorrectFinal && q.topic === targetQ.topic
        );
        void syncSubjectMemory(activeSession.subjectId, {
          addStrengths: [targetQ.topic],
          removeAreasToImprove: stillMissedSameTopic ? undefined : [targetQ.topic],
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `homeworkSessions/${activeSession.id}`);
    }
  }

  // Gather recent assignment format samples for a subject so extra practice & exams match what the learner did
  function getRecentSubjectFormatContext(
    subjectId?: string,
    preferredSession?: HomeworkSession | null
  ): {
    sampleQuestions: Array<{
      prompt: string;
      questionType: string;
      options?: string[];
      topic?: string;
    }>;
    methodSummary: string;
    readingMaterial: string;
  } {
    const orderedSessions: HomeworkSession[] = [];
    if (preferredSession) {
      orderedSessions.push(preferredSession);
    }
    if (subjectId) {
      for (const s of sessions) {
        if (s.subjectId === subjectId && s.id !== preferredSession?.id) {
          orderedSessions.push(s);
        }
      }
    }

    const sampleQuestions: Array<{
      prompt: string;
      questionType: string;
      options?: string[];
      topic?: string;
    }> = [];
    const seenPrompts = new Set<string>();

    for (const sess of orderedSessions) {
      for (const q of sess.questions || []) {
        const cleanPrompt = String(q.prompt || '').trim();
        if (!cleanPrompt || seenPrompts.has(cleanPrompt.toLowerCase())) continue;
        seenPrompts.add(cleanPrompt.toLowerCase());
        sampleQuestions.push({
          prompt: cleanPrompt.slice(0, 220),
          questionType: q.questionType || 'short_exact',
          ...(Array.isArray(q.options) && q.options.length > 0
            ? { options: q.options.slice(0, 4) }
            : {}),
          topic: q.topic || '',
        });
        if (sampleQuestions.length >= 10) break;
      }
      if (sampleQuestions.length >= 10) break;
    }

    const methodSummary =
      orderedSessions.find((s) => String(s.methodSummary || '').trim())?.methodSummary || '';
    const sessionReading =
      orderedSessions.find((s) => String(s.readingMaterial || '').trim())?.readingMaterial || '';

    return {
      sampleQuestions,
      methodSummary: String(methodSummary).trim(),
      readingMaterial: String(sessionReading).trim(),
    };
  }

  // Opt-in Extra Learning Questions after assignment submission
  async function handleGenerateSessionExtraPractice() {
    if (!activeSession) return;
    setLoadingSessionExtraPractice(true);
    setSessionError(null);
    try {
      const targetTopic =
        activeSession.questions.find((q) => !q.isCorrectFinal)?.topic ||
        activeSession.questions.find((q) => !q.isCorrectInitial)?.topic ||
        activeSession.questions[0]?.topic ||
        activeSession.subjectName;
      const subjMem = subjects.find((s) => s.id === activeSession.subjectId);
      const formatCtx = getRecentSubjectFormatContext(activeSession.subjectId, activeSession);
      await loadPracticeForTopic(activeSession.subjectName, learner.grade, targetTopic, {
        subjectId: activeSession.subjectId,
        readingMaterial: activeSession.readingMaterial || subjMem?.readingNotes || formatCtx.readingMaterial,
        methodSummary: activeSession.methodSummary || formatCtx.methodSummary,
        sampleQuestions: formatCtx.sampleQuestions,
        strengths: subjMem?.strengths,
        areasToImprove: subjMem?.areasToImprove,
        sourceLocation: 'embedded',
      });
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : 'Unable to generate extra practice questions.'
      );
    } finally {
      setLoadingSessionExtraPractice(false);
    }
  }

  // Learn + Practice Loader: mirrors learner's actual worksheet format & reading material when present, or reuses Practice Bank
  async function loadPracticeForTopic(
    subjectName: string,
    grade: string,
    topic: string,
    opts?: {
      subjectId?: string;
      readingMaterial?: string;
      methodSummary?: string;
      sampleQuestions?: Array<{
        prompt: string;
        questionType: string;
        options?: string[];
        topic?: string;
      }>;
      strengths?: string[];
      areasToImprove?: string[];
      sourceLocation?: 'embedded' | 'hub' | 'insights';
    }
  ) {
    setPracticeLoadingTopic(topic);
    try {
      const fallbackCtx =
        opts?.subjectId && (!opts.sampleQuestions || opts.sampleQuestions.length === 0)
          ? getRecentSubjectFormatContext(opts.subjectId)
          : null;
      const sampleQuestions =
        opts?.sampleQuestions && opts.sampleQuestions.length > 0
          ? opts.sampleQuestions
          : fallbackCtx?.sampleQuestions || [];
      const methodSummary = String(opts?.methodSummary || fallbackCtx?.methodSummary || '').trim();
      const readingText = String(opts?.readingMaterial || fallbackCtx?.readingMaterial || '').trim();
      const hasFormatContext = sampleQuestions.length > 0 || Boolean(readingText);
      let finalList: PracticeQuestion[] = [];
      let fromBankCount = 0;
      let lessonNote = '';
      let exampleVisual = '';

      const isValidPracticeQuestion = (q: {
        prompt?: string;
        questionType?: string;
        options?: string[];
      }) => {
        const promptLower = String(q.prompt || '').toLowerCase();
        const optionCount = Array.isArray(q.options) ? q.options.filter(Boolean).length : 0;
        const needsOptions =
          q.questionType === 'mcq' ||
          promptLower.includes('which of these') ||
          promptLower.includes('which of the following');
        if (needsOptions && optionCount < 2) return false;
        return promptLower.trim().length > 0;
      };

      // Only pull from generic bank when there are no learner worksheet samples or reading notes to mirror
      if (!hasFormatContext) {
        const bankSnap = await getDocs(
          query(collection(db, 'practiceBank'), where('isPublic', '==', true))
        );
        const allBank = bankSnap.docs.map(
          (d) => ({ id: d.id, ...d.data() } as PracticeQuestion)
        );
        const normalizedTopic = topic.toLowerCase();
        const matching = allBank.filter(
          (q) =>
            isValidPracticeQuestion(q) &&
            q.subjectName.toLowerCase() === subjectName.toLowerCase() &&
            (!q.grade || q.grade.toLowerCase() === grade.toLowerCase()) &&
            (q.topic.toLowerCase().includes(normalizedTopic) ||
              normalizedTopic.includes(q.topic.toLowerCase()))
        );
        finalList = matching.slice(0, 4);
        fromBankCount = finalList.length;
      }

      if (hasFormatContext || finalList.length < 3) {
        const data = await safeFetchJson<{
          lessonNote?: string;
          exampleVisual?: string;
          questions?: Partial<PracticeQuestion>[];
        }>('/api/ai/generate-practice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subjectName,
            grade,
            topic,
            count: 4,
            readingMaterial: readingText,
            methodSummary,
            sampleQuestions,
            strengths: opts?.strengths,
            areasToImprove: opts?.areasToImprove,
          }),
        });
        lessonNote = typeof data.lessonNote === 'string' ? data.lessonNote : '';
        exampleVisual = typeof data.exampleVisual === 'string' ? data.exampleVisual : '';

        if (Array.isArray(data.questions)) {
          for (const item of data.questions) {
            if (!isValidPracticeQuestion(item)) continue;
            const newDoc = {
              subjectName,
              grade,
              topic,
              questionType:
                item.questionType === 'mcq' ||
                item.questionType === 'number' ||
                item.questionType === 'short_exact' ||
                item.questionType === 'written'
                  ? item.questionType
                  : Array.isArray(item.options) && item.options.length >= 2
                  ? 'mcq'
                  : 'short_exact',
              prompt: String(item.prompt || '').slice(0, 950),
              options: Array.isArray(item.options) ? item.options.slice(0, 6).map(String) : [],
              correctAnswer: String(item.correctAnswer || '').slice(0, 480),
              explanation: String(item.explanation || '').slice(0, 950),
              createdByUid: user.uid,
              isPublic: true,
              createdAt: serverTimestamp(),
            };
            const ref = await addDoc(collection(db, 'practiceBank'), newDoc);
            finalList.push({ id: ref.id, ...newDoc } as PracticeQuestion);
          }
          finalList = finalList.slice(0, 5);
        }
      }

      if (!lessonNote && finalList[0]?.explanation) {
        lessonNote = `Quick tip on ${topic}: ${finalList[0].explanation}`;
      }

      if (opts?.subjectId) {
        void syncSubjectMemory(opts.subjectId, { addTopics: [topic] });
      }

      setExtraPractice({
        subjectId: opts?.subjectId,
        subjectName,
        topic,
        lessonNote,
        exampleVisual,
        sourceLocation: opts?.sourceLocation || 'insights',
        questions: finalList,
        answers: {},
        correctionAnswers: {},
        initialResults: {},
        finalResults: {},
        guides: {},
        guideFromCache: {},
        phase: 'answer',
        marking: false,
        error: null,
        initialScore: 0,
        finalScore: 0,
        fromBankCount,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'practiceBank');
    } finally {
      setPracticeLoadingTopic(null);
    }
  }

  // Shared Mistake Guide loader/cacher for both worksheets and practice sessions
  async function fetchOrGenerateGuide(params: {
    subjectName: string;
    questionPrompt: string;
    studentAnswer: string;
    correctAnswer: string;
    methodSummary: string;
  }): Promise<{ guideKey: string; guide: MistakeGuide; fromCache: boolean }> {
    const guideKey = await sha256Id(
      `v4|${learner.grade}|${params.questionPrompt}|${params.studentAnswer.toLowerCase()}|${params.methodSummary || ''}`
    );
    const guideRef = doc(db, 'cachedGuides', guideKey);
    const guideSnap = await getDoc(guideRef);

    if (guideSnap.exists()) {
      const g = guideSnap.data();
      const rawSteps: string[] = Array.isArray(g.steps) ? g.steps.map(String) : [];
      const boardEntry = rawSteps.find((s) => s.startsWith('BOARD:'));
      const setupVisual = boardEntry ? boardEntry.slice(6).replace(/^\n+|\s+$/g, '') : '';
      return {
        guideKey,
        guide: {
          setupVisual,
          steps: rawSteps.filter((s) => !s.startsWith('BOARD:')),
          workedExamples: Array.isArray(g.workedExamples) ? g.workedExamples : [],
        },
        fromCache: true,
      };
    }

    const wData = await safeFetchJson<{
      setupVisual?: unknown;
      steps?: unknown[];
      workedExamples?: unknown[];
    }>('/api/ai/walkthrough', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectName: params.subjectName,
        grade: learner.grade,
        questionPrompt: params.questionPrompt,
        studentAnswer: params.studentAnswer,
        correctAnswer: params.correctAnswer,
        methodSummary: params.methodSummary,
      }),
    });

    const setupVisual =
      typeof wData.setupVisual === 'string'
        ? wData.setupVisual.replace(/^\n+|\s+$/g, '')
        : '';
    const cleanSteps = Array.isArray(wData.steps) ? wData.steps.slice(0, 8).map(String) : [];
    const cleanExamples = Array.isArray(wData.workedExamples)
      ? wData.workedExamples.slice(0, 2).map((ex: unknown) => {
          const e = (ex || {}) as Record<string, unknown>;
          return {
            problem: String(e.problem || ''),
            visualLayout:
              typeof e.visualLayout === 'string'
                ? e.visualLayout.replace(/^\n+|\s+$/g, '')
                : '',
            solutionSteps: Array.isArray(e.solutionSteps) ? e.solutionSteps.map(String) : [],
            finalAnswer: String(e.finalAnswer || ''),
          };
        })
      : [];

    const guide: MistakeGuide = {
      setupVisual,
      steps: cleanSteps,
      workedExamples: cleanExamples,
    };

    const cachedSteps = setupVisual
      ? [`BOARD:${setupVisual}`, ...cleanSteps].slice(0, 10)
      : cleanSteps;

    try {
      await setDoc(guideRef, {
        guideKey,
        subjectName: params.subjectName,
        questionPrompt: params.questionPrompt.slice(0, 950),
        wrongAnswerNormalized: params.studentAnswer.toLowerCase().slice(0, 280),
        methodUsed: String(params.methodSummary || '').slice(0, 480),
        steps: cachedSteps,
        workedExamples: cleanExamples,
        createdByUid: user.uid,
        isPublic: true,
        createdAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `cachedGuides/${guideKey}`);
    }

    return { guideKey, guide, fromCache: false };
  }

  // Practice Session Step 1 -> Step 2 (or Step 4 if 100%): Mark & Build Guided Corrections
  async function handleMarkPractice() {
    if (!extraPractice) return;
    const snapshot = extraPractice;
    setExtraPractice((prev) => (prev ? { ...prev, marking: true, error: null } : null));

    try {
      const results = await Promise.all(
        snapshot.questions.map(async (pq) => {
          const studentAnswer = String(snapshot.answers[pq.id] || '').trim();
          const hasOptions = Array.isArray(pq.options) && pq.options.length >= 2;
          const qType = hasOptions ? 'mcq' : pq.questionType;
          const codeResult = markObjectiveAnswer(qType, pq.correctAnswer, studentAnswer);

          let isCorrect = false;
          if (codeResult.handledByCode) {
            isCorrect = codeResult.isCorrect;
          } else {
            const data = await safeFetchJson<{ isCorrect?: boolean }>('/api/ai/mark-written', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                grade: learner.grade,
                questionPrompt: pq.prompt,
                expectedAnswer: pq.correctAnswer,
                studentAnswer,
                methodSummary: `${snapshot.topic}: ${pq.explanation || 'Step-by-step method'}`,
              }),
            });
            isCorrect = Boolean(data.isCorrect);
          }

          if (isCorrect) {
            return { id: pq.id, isCorrect: true, guide: undefined, fromCache: false };
          }

          const gRes = await fetchOrGenerateGuide({
            subjectName: snapshot.subjectName,
            questionPrompt: pq.prompt,
            studentAnswer,
            correctAnswer: pq.correctAnswer,
            methodSummary: `${snapshot.topic}: ${pq.explanation || 'Explain clearly step-by-step for this grade level.'}`,
          });

          return {
            id: pq.id,
            isCorrect: false,
            guide: gRes.guide,
            fromCache: gRes.fromCache,
          };
        })
      );

      const initialResults: Record<string, boolean> = {};
      const guides: Record<string, MistakeGuide> = {};
      const guideFromCache: Record<string, boolean> = {};
      let initialScore = 0;

      for (const r of results) {
        initialResults[r.id] = r.isCorrect;
        if (r.isCorrect) {
          initialScore += 1;
        } else if (r.guide) {
          guides[r.id] = r.guide;
          guideFromCache[r.id] = r.fromCache;
        }
      }

      const allRight = initialScore === snapshot.questions.length;
      if (allRight && snapshot.subjectId) {
        void syncSubjectMemory(snapshot.subjectId, {
          addTopics: [snapshot.topic],
          addStrengths: [snapshot.topic],
          removeAreasToImprove: [snapshot.topic],
        });
      }
      setExtraPractice((prev) =>
        prev
          ? {
              ...prev,
              initialResults,
              finalResults: allRight ? initialResults : {},
              guides,
              guideFromCache,
              initialScore,
              finalScore: allRight ? initialScore : initialScore,
              phase: allRight ? 'final' : 'results',
              marking: false,
              error: null,
            }
          : null
      );
    } catch (err) {
      setExtraPractice((prev) =>
        prev
          ? {
              ...prev,
              marking: false,
              error: err instanceof Error ? err.message : 'Unable to mark practice answers.',
            }
          : null
      );
    }
  }

  // Practice Session Step 3 -> Step 4: Mark Corrections & Show Final Score
  async function handleMarkPracticeCorrections() {
    if (!extraPractice) return;
    const snapshot = extraPractice;
    setExtraPractice((prev) => (prev ? { ...prev, marking: true, error: null } : null));

    try {
      const results = await Promise.all(
        snapshot.questions.map(async (pq) => {
          if (snapshot.initialResults[pq.id]) {
            return { id: pq.id, isCorrectFinal: true };
          }
          const corrAns = String(snapshot.correctionAnswers[pq.id] || '').trim();
          const hasOptions = Array.isArray(pq.options) && pq.options.length >= 2;
          const qType = hasOptions ? 'mcq' : pq.questionType;
          const codeResult = markObjectiveAnswer(qType, pq.correctAnswer, corrAns);

          let isCorrectFinal = false;
          if (codeResult.handledByCode) {
            isCorrectFinal = codeResult.isCorrect;
          } else {
            const data = await safeFetchJson<{ isCorrect?: boolean }>('/api/ai/mark-written', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                grade: learner.grade,
                questionPrompt: pq.prompt,
                expectedAnswer: pq.correctAnswer,
                studentAnswer: corrAns,
                methodSummary: `${snapshot.topic}: ${pq.explanation || 'Step-by-step method'}`,
              }),
            });
            isCorrectFinal = Boolean(data.isCorrect);
          }
          return { id: pq.id, isCorrectFinal };
        })
      );

      const finalResults: Record<string, boolean> = {};
      let finalScore = 0;
      for (const r of results) {
        finalResults[r.id] = r.isCorrectFinal;
        if (r.isCorrectFinal) finalScore += 1;
      }

      if (snapshot.subjectId && snapshot.questions.length > 0) {
        const ratio = finalScore / snapshot.questions.length;
        void syncSubjectMemory(snapshot.subjectId, {
          addTopics: [snapshot.topic],
          addStrengths: ratio >= 0.75 ? [snapshot.topic] : undefined,
          removeAreasToImprove: ratio >= 0.75 ? [snapshot.topic] : undefined,
          addAreasToImprove: ratio < 0.75 ? [snapshot.topic] : undefined,
        });
      }

      setExtraPractice((prev) =>
        prev
          ? {
              ...prev,
              finalResults,
              finalScore,
              phase: 'final',
              marking: false,
              error: null,
            }
          : null
      );
    } catch (err) {
      setExtraPractice((prev) =>
        prev
          ? {
              ...prev,
              marking: false,
              error: err instanceof Error ? err.message : 'Unable to check practice corrections.',
            }
          : null
      );
    }
  }

  // Upload & Analyze Past Marked Work
  async function handleUploadPastWork(e: React.FormEvent) {
    e.preventDefault();
    setPastWorkError(null);
    if (!activeSubject) {
      setPastWorkError('Add or select a subject first.');
      return;
    }
    if (!pastWorkNotes.trim() && !pastWorkImage) {
      setPastWorkError('Upload a photo or describe the marked work and score.');
      return;
    }

    setAnalyzingPastWork(true);
    try {
      const data = await safeFetchJson<{
        title?: string;
        score?: number;
        maxScore?: number;
        strengths?: unknown[];
        weaknesses?: unknown[];
        suggestedTopics?: unknown[];
      }>('/api/ai/analyze-past-work', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectName: activeSubject.name,
          grade: learner.grade,
          title: pastWorkTitle.trim(),
          notes: pastWorkNotes.trim(),
          imageBase64: pastWorkImage?.base64,
          imageMimeType: pastWorkImage?.mimeType,
        }),
      });

      const extractedStrengths = Array.isArray(data.strengths)
        ? data.strengths.slice(0, 10).map(String)
        : [];
      const extractedWeaknesses = Array.isArray(data.weaknesses)
        ? data.weaknesses.slice(0, 10).map(String)
        : [];
      const extractedTopics = Array.isArray(data.suggestedTopics)
        ? data.suggestedTopics.slice(0, 10).map(String)
        : [];

      await addDoc(collection(db, 'pastWorks'), {
        ownerUid: user.uid,
        learnerId: learner.id,
        subjectId: activeSubject.id,
        subjectName: activeSubject.name,
        title: String(data.title || pastWorkTitle || `${activeSubject.name} ${pastWorkType}`).slice(0, 140),
        workType: pastWorkType,
        score: Number(data.score) || 0,
        maxScore: Math.max(1, Number(data.maxScore) || 100),
        strengths: extractedStrengths,
        weaknesses: extractedWeaknesses,
        suggestedTopics: extractedTopics,
        originalKb: pastWorkImage?.originalKb || 0,
        compressedKb: pastWorkImage?.compressedKb || 0,
        createdAt: serverTimestamp(),
      });

      void syncSubjectMemory(activeSubject.id, {
        addTopics: extractedTopics,
        addStrengths: extractedStrengths,
        addAreasToImprove: extractedWeaknesses,
      });

      setPastWorkTitle('');
      setPastWorkNotes('');
      setPastWorkImage(null);
    } catch (err) {
      setPastWorkError(err instanceof Error ? err.message : 'Could not save past work.');
    } finally {
      setAnalyzingPastWork(false);
    }
  }

  // Generate Combined Exam from everything learned in a subject (mirroring recent assignment formats)
  async function generateExamForSubject(
    targetSubject: Subject,
    customTopics?: string,
    countOverride?: number
  ) {
    setExamError(null);
    setGeneratingExam(true);
    try {
      const subjInsight = subjectInsights.find((i) => i.subject.id === targetSubject.id);
      const learnedList = Array.from(
        new Set([
          ...(targetSubject.learnedTopics || []),
          ...(subjInsight?.learnedTopics || []),
        ])
      ).filter(Boolean);
      const topicsToUse =
        customTopics?.trim() ||
        learnedList.join(', ') ||
        `Core ${targetSubject.name} topics`;
      const formatCtx = getRecentSubjectFormatContext(targetSubject.id);
      const combinedReading = [targetSubject.readingNotes || '', formatCtx.readingMaterial]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 3000);

      const data = await safeFetchJson<{ title?: string; questions?: Partial<WorksheetQuestion>[] }>(
        '/api/ai/generate-exam',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            subjectName: targetSubject.name,
            grade: targetSubject.grade || learner.grade,
            topics: topicsToUse,
            questionCount: countOverride || examCount,
            learnedTopics: learnedList,
            strengths: subjInsight?.strengths || targetSubject.strengths || [],
            areasToImprove: subjInsight?.weaknesses || targetSubject.areasToImprove || [],
            readingMaterial: combinedReading,
            methodSummary: formatCtx.methodSummary,
            sampleQuestions: formatCtx.sampleQuestions,
          }),
        }
      );

      const questions: WorksheetQuestion[] = (Array.isArray(data.questions) ? data.questions : [])
        .slice(0, 30)
        .map((q: Partial<WorksheetQuestion>, idx: number) => ({
          id: String(q.id || `ex_${idx + 1}`),
          prompt: String(q.prompt || ''),
          questionType:
            q.questionType === 'mcq' ||
            q.questionType === 'number' ||
            q.questionType === 'short_exact' ||
            q.questionType === 'written'
              ? q.questionType
              : Array.isArray(q.options) && q.options.length >= 2
              ? 'mcq'
              : /^\s*(?:sh\.?\s*)?-?\d+(?:[.,]\d+)?\s*$/i.test(String(q.correctAnswer || ''))
              ? 'number'
              : 'short_exact',
          options: Array.isArray(q.options) ? q.options.slice(0, 6).map(String) : [],
          correctAnswer: String(q.correctAnswer || ''),
          topic: String(q.topic || targetSubject.name),
          points: Number(q.points) > 0 ? Number(q.points) : 1,
          studentAnswer: '',
        }));

      const maxScore = questions.reduce((acc, q) => acc + (q.points || 1), 0);
      const examDoc = {
        ownerUid: user.uid,
        learnerId: learner.id,
        subjectId: targetSubject.id,
        subjectName: targetSubject.name,
        grade: targetSubject.grade || learner.grade,
        title: String(data.title || `${targetSubject.name} Combined Exam`).slice(0, 140),
        status: 'in_progress' as const,
        questions,
        maxScore,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      const ref = await addDoc(collection(db, 'exams'), examDoc);
      setSelectedSubjectId(targetSubject.id);
      setExamGuidedStep('results');
      setActiveExam({ id: ref.id, ...examDoc });
      setSection('exam');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Exam generation failed.';
      setExamError(msg);
      setSessionError(msg);
    } finally {
      setGeneratingExam(false);
    }
  }

  // Generate Custom Exam from Exam tab form
  async function handleGenerateExam(e: React.FormEvent) {
    e.preventDefault();
    if (!activeSubject) {
      setExamError('Add or select a subject first.');
      return;
    }
    await generateExamForSubject(activeSubject, examTopics, examCount);
  }

  // Exam Step 1 -> Step 2 (First Score + Guided Walkthroughs for missed questions, or Final Score if 100%)
  async function handleSubmitExam() {
    if (!activeExam) return;
    setMarkingExam(true);
    setExamError(null);
    try {
      const formatCtx = getRecentSubjectFormatContext(activeExam.subjectId);
      const examMethod = formatCtx.methodSummary || `${activeExam.subjectName} step-by-step method`;

      const markedResults = await Promise.all(
        activeExam.questions.map(async (q) => {
          const studentAnswer = String(q.studentAnswer || '').trim();
          const codeResult = markObjectiveAnswer(q.questionType, q.correctAnswer, studentAnswer);
          let isCorrect = false;
          let feedback = '';
          let markedBy: 'code' | 'ai' = 'code';

          if (codeResult.handledByCode) {
            isCorrect = codeResult.isCorrect;
            feedback = codeResult.feedback || '';
          } else {
            markedBy = 'ai';
            const data = await safeFetchJson<{ isCorrect?: boolean; feedback?: string }>(
              '/api/ai/mark-written',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  grade: activeExam.grade,
                  questionPrompt: q.prompt,
                  expectedAnswer: q.correctAnswer,
                  studentAnswer,
                  methodSummary: examMethod,
                }),
              }
            );
            isCorrect = Boolean(data.isCorrect);
            feedback = String(data.feedback || '');
          }

          if (isCorrect) {
            return {
              question: {
                ...q,
                isCorrectInitial: true,
                isCorrectFinal: true,
                markedBy,
                feedback,
              } as WorksheetQuestion,
              scoreDelta: q.points || 1,
            };
          }

          let guideRes: { guideKey: string; guide: MistakeGuide; fromCache: boolean } | null = null;
          try {
            guideRes = await fetchOrGenerateGuide({
              subjectName: activeExam.subjectName,
              questionPrompt: q.prompt,
              studentAnswer,
              correctAnswer: q.correctAnswer,
              methodSummary: examMethod,
            });
          } catch {
            // Non-fatal: learner can still do corrections even if hint generation fails
          }

          return {
            question: {
              ...q,
              isCorrectInitial: false,
              isCorrectFinal: false,
              markedBy,
              feedback,
              ...(guideRes
                ? {
                    guideKey: guideRes.guideKey,
                    guideFromCache: guideRes.fromCache,
                    guide: guideRes.guide,
                  }
                : {}),
              correctionAnswer: '',
            } as WorksheetQuestion,
            scoreDelta: 0,
          };
        })
      );

      const markedQuestions = markedResults.map((r) => r.question);
      const initialScore = markedResults.reduce((acc, r) => acc + r.scoreDelta, 0);
      const allRight = markedQuestions.every((q) => q.isCorrectInitial);

      let strengths: string[] = [];
      let areasToImprove: string[] = [];

      if (allRight) {
        try {
          const insightData = await safeFetchJson<{ strengths?: unknown[]; areasToImprove?: unknown[] }>(
            '/api/ai/exam-insights',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                subjectName: activeExam.subjectName,
                results: markedQuestions.map((q) => ({
                  topic: q.topic,
                  correct: q.isCorrectFinal,
                })),
              }),
            }
          );
          strengths = Array.isArray(insightData.strengths)
            ? insightData.strengths.slice(0, 8).map(String)
            : [];
          areasToImprove = Array.isArray(insightData.areasToImprove)
            ? insightData.areasToImprove.slice(0, 8).map(String)
            : [];
        } catch {
          strengths = Array.from(new Set(markedQuestions.map((q) => q.topic).filter(Boolean))).slice(0, 6);
        }
      }

      const nextStatus: Exam['status'] = allRight ? 'completed' : 'marked';

      await updateDoc(doc(db, 'exams', activeExam.id), {
        questions: markedQuestions,
        status: nextStatus,
        initialScore,
        score: initialScore,
        ...(allRight ? { strengths, areasToImprove } : {}),
        updatedAt: serverTimestamp(),
      });

      const rightTopics = Array.from(
        new Set(markedQuestions.filter((q) => q.isCorrectInitial).map((q) => q.topic).filter(Boolean))
      );
      const missedTopics = Array.from(
        new Set(markedQuestions.filter((q) => !q.isCorrectInitial).map((q) => q.topic).filter(Boolean))
      );
      void syncSubjectMemory(activeExam.subjectId, {
        addTopics: markedQuestions.map((q) => q.topic).filter(Boolean),
        addStrengths: allRight && strengths.length > 0 ? strengths : rightTopics,
        addAreasToImprove: allRight ? areasToImprove : missedTopics,
      });

      setActiveExam({
        ...activeExam,
        questions: markedQuestions,
        status: nextStatus,
        initialScore,
        score: initialScore,
        ...(allRight ? { strengths, areasToImprove } : {}),
      });
      setExamGuidedStep('results');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setExamError(err instanceof Error ? err.message : 'Exam marking failed.');
    } finally {
      setMarkingExam(false);
    }
  }

  // Exam Step 3 -> Step 4: Mark Exam Corrections & Build Multiple-Choice Rescue for any still missed
  async function handleMarkExamCorrections() {
    if (!activeExam) return;
    setMarkingExam(true);
    setExamError(null);
    try {
      const formatCtx = getRecentSubjectFormatContext(activeExam.subjectId);
      const examMethod = formatCtx.methodSummary || `${activeExam.subjectName} step-by-step method`;
      const examSubject = subjects.find((s) => s.id === activeExam.subjectId);
      const examReadingContext = examSubject?.readingNotes || formatCtx.readingMaterial || '';

      const correctionResults = await Promise.all(
        activeExam.questions.map(async (q) => {
          if (q.isCorrectInitial) {
            return {
              question: q,
              scoreDelta: q.points || 1,
            };
          }

          const correction = String(q.correctionAnswer || '').trim();
          const codeResult = markObjectiveAnswer(q.questionType, q.correctAnswer, correction);

          let isCorrectNow = false;
          let feedback = q.feedback || '';

          if (codeResult.handledByCode) {
            isCorrectNow = codeResult.isCorrect;
            feedback = isCorrectNow
              ? 'Correction verified! Well done applying the method.'
              : codeResult.feedback && codeResult.feedback.includes('Spelling')
              ? codeResult.feedback
              : 'Still off — pick the best answer below to see it marked on the spot!';
          } else {
            const data = await safeFetchJson<{ isCorrect?: boolean; feedback?: string }>(
              '/api/ai/mark-written',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  grade: activeExam.grade,
                  questionPrompt: q.prompt,
                  expectedAnswer: q.correctAnswer,
                  studentAnswer: correction,
                  methodSummary: examMethod,
                }),
              }
            );
            isCorrectNow = Boolean(data.isCorrect);
            feedback = String(data.feedback || '');
          }

          let rescueOptions: string[] | undefined = q.rescueOptions;
          let rescueCorrectOption: string | undefined = q.rescueCorrectOption;

          if (!isCorrectNow) {
            if (Array.isArray(q.options) && q.options.length >= 2) {
              rescueOptions = q.options.slice(0, 6);
              rescueCorrectOption = q.correctAnswer;
            } else {
              try {
                const rData = await safeFetchJson<{ options?: unknown[]; correctOption?: string }>(
                  '/api/ai/rescue-options',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      subjectName: activeExam.subjectName,
                      grade: activeExam.grade,
                      questionPrompt: q.prompt,
                      correctAnswer: q.correctAnswer,
                      readingMaterial: examReadingContext,
                      wrongAnswer: correction || q.studentAnswer || '',
                    }),
                  }
                );
                if (Array.isArray(rData.options) && rData.options.length >= 2) {
                  rescueOptions = rData.options.slice(0, 6).map(String);
                  rescueCorrectOption = String(rData.correctOption || q.correctAnswer);
                }
              } catch {
                // Non-fatal: learner can click "Show multiple-choice answers" on demand
              }
            }
          }

          return {
            question: {
              ...q,
              isCorrectFinal: isCorrectNow,
              feedback,
              ...(rescueOptions ? { rescueOptions } : {}),
              ...(rescueCorrectOption ? { rescueCorrectOption } : {}),
              rescueMarked: false,
            } as WorksheetQuestion,
            scoreDelta: isCorrectNow ? q.points || 1 : 0,
          };
        })
      );

      const finalQuestions = correctionResults.map((r) => r.question);
      const finalScore = correctionResults.reduce((acc, r) => acc + r.scoreDelta, 0);

      let strengths: string[] = [];
      let areasToImprove: string[] = [];
      try {
        const insightData = await safeFetchJson<{ strengths?: unknown[]; areasToImprove?: unknown[] }>(
          '/api/ai/exam-insights',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subjectName: activeExam.subjectName,
              results: finalQuestions.map((q) => ({
                topic: q.topic,
                correct: q.isCorrectFinal,
              })),
            }),
          }
        );
        strengths = Array.isArray(insightData.strengths)
          ? insightData.strengths.slice(0, 8).map(String)
          : [];
        areasToImprove = Array.isArray(insightData.areasToImprove)
          ? insightData.areasToImprove.slice(0, 8).map(String)
          : [];
      } catch {
        strengths = Array.from(
          new Set(finalQuestions.filter((q) => q.isCorrectFinal).map((q) => q.topic).filter(Boolean))
        ).slice(0, 6);
        areasToImprove = Array.from(
          new Set(finalQuestions.filter((q) => !q.isCorrectFinal).map((q) => q.topic).filter(Boolean))
        ).slice(0, 6);
      }

      await updateDoc(doc(db, 'exams', activeExam.id), {
        questions: finalQuestions,
        status: 'completed',
        score: finalScore,
        strengths,
        areasToImprove,
        updatedAt: serverTimestamp(),
      });

      const masteredTopics = Array.from(
        new Set(finalQuestions.filter((q) => q.isCorrectFinal).map((q) => q.topic).filter(Boolean))
      );
      const stillMissedTopics = Array.from(
        new Set(finalQuestions.filter((q) => !q.isCorrectFinal).map((q) => q.topic).filter(Boolean))
      );
      void syncSubjectMemory(activeExam.subjectId, {
        addTopics: finalQuestions.map((q) => q.topic).filter(Boolean),
        addStrengths: strengths.length > 0 ? strengths : masteredTopics,
        addAreasToImprove: areasToImprove.length > 0 ? areasToImprove : stillMissedTopics,
        removeAreasToImprove: masteredTopics.filter((t) => !stillMissedTopics.includes(t)),
      });

      setActiveExam({
        ...activeExam,
        questions: finalQuestions,
        status: 'completed',
        score: finalScore,
        strengths,
        areasToImprove,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setExamError(err instanceof Error ? err.message : 'Exam correction marking failed.');
    } finally {
      setMarkingExam(false);
    }
  }

  // On-demand multiple-choice rescue loader for a missed exam question
  async function handleFetchExamRescueOptions(questionId: string) {
    if (!activeExam) return;
    const targetQ = activeExam.questions.find((q) => q.id === questionId);
    if (!targetQ) return;
    setLoadingExamRescueIds((prev) => ({ ...prev, [questionId]: true }));
    setExamError(null);
    try {
      const examSubject = subjects.find((s) => s.id === activeExam.subjectId);
      let rescueOptions: string[] = [];
      let rescueCorrectOption = targetQ.correctAnswer;

      if (Array.isArray(targetQ.options) && targetQ.options.length >= 2) {
        rescueOptions = targetQ.options.slice(0, 6);
      } else {
        const rData = await safeFetchJson<{ options?: unknown[]; correctOption?: string }>(
          '/api/ai/rescue-options',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              subjectName: activeExam.subjectName,
              grade: activeExam.grade,
              questionPrompt: targetQ.prompt,
              correctAnswer: targetQ.correctAnswer,
              readingMaterial: examSubject?.readingNotes || '',
              wrongAnswer: targetQ.correctionAnswer || targetQ.studentAnswer || '',
            }),
          }
        );
        if (Array.isArray(rData.options) && rData.options.length >= 2) {
          rescueOptions = rData.options.slice(0, 6).map(String);
          rescueCorrectOption = String(rData.correctOption || targetQ.correctAnswer);
        }
      }

      if (rescueOptions.length >= 2) {
        const nextQuestions = activeExam.questions.map((q) =>
          q.id === questionId
            ? { ...q, rescueOptions, rescueCorrectOption, rescueMarked: false }
            : q
        );
        setActiveExam({ ...activeExam, questions: nextQuestions });
        try {
          await updateDoc(doc(db, 'exams', activeExam.id), {
            questions: nextQuestions,
            score: activeExam.score ?? 0,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `exams/${activeExam.id}`);
        }
      }
    } catch (err) {
      setExamError(err instanceof Error ? err.message : 'Unable to load multiple-choice options.');
    } finally {
      setLoadingExamRescueIds((prev) => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    }
  }

  // On-the-spot multiple-choice marking on the Exam Final Score page
  async function handleSelectExamRescueOption(questionId: string, chosenOption: string) {
    if (!activeExam) return;
    const targetQ = activeExam.questions.find((q) => q.id === questionId);
    if (!targetQ || targetQ.rescueMarked) return;

    const expected = (targetQ.rescueCorrectOption || targetQ.correctAnswer || '').trim();
    const isCorrectNow =
      chosenOption.trim().toLowerCase() === expected.toLowerCase() ||
      markObjectiveAnswer('mcq', expected, chosenOption).isCorrect;

    const nextQuestions = activeExam.questions.map((q) =>
      q.id === questionId
        ? {
            ...q,
            rescueAnswer: chosenOption,
            rescueMarked: true,
            isCorrectFinal: isCorrectNow,
            feedback: isCorrectNow
              ? 'Spot on! You picked the right answer — marked on the spot!'
              : `Not quite — the correct answer is "${expected}".`,
          }
        : q
    );

    const nextFinalScore = nextQuestions.reduce(
      (acc, q) => acc + (q.isCorrectFinal ? q.points || 1 : 0),
      0
    );

    setActiveExam({
      ...activeExam,
      questions: nextQuestions,
      score: nextFinalScore,
    });

    try {
      await updateDoc(doc(db, 'exams', activeExam.id), {
        questions: nextQuestions,
        score: nextFinalScore,
        updatedAt: serverTimestamp(),
      });
      if (isCorrectNow && targetQ.topic) {
        const stillMissedSameTopic = nextQuestions.some(
          (q) => !q.isCorrectFinal && q.topic === targetQ.topic
        );
        void syncSubjectMemory(activeExam.subjectId, {
          addStrengths: [targetQ.topic],
          removeAreasToImprove: stillMissedSameTopic ? undefined : [targetQ.topic],
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `exams/${activeExam.id}`);
    }
  }

  // Hire a Tutor
  async function handleHireTutor(tutor: TutorProfile) {
    setBookingBusyId(tutor.id);
    setTutorNotice(null);
    const hours = bookingHours[tutor.id] || 2;
    const totalAmount = Number((tutor.hourlyRate * hours).toFixed(2));
    const commissionAmount = Number((totalAmount * 0.15).toFixed(2));
    const meetingUrl =
      tutor.meetingPlatform === 'Zoom'
        ? `https://zoom.us/j/${Math.floor(100000000 + Math.random() * 899999999)}`
        : `https://meet.google.com/aki-${tutor.id.slice(0, 4)}-smt`;

    try {
      await addDoc(collection(db, 'tutorBookings'), {
        parentUid: user.uid,
        learnerId: learner.id,
        learnerName: learner.name,
        tutorId: tutor.id,
        tutorOwnerUid: tutor.userId,
        tutorName: tutor.displayName,
        subjectName: activeSubject?.name || tutor.subjects[0] || 'Mathematics',
        hourlyRate: tutor.hourlyRate,
        hoursBooked: hours,
        totalAmount,
        commissionAmount,
        meetingPlatform: tutor.meetingPlatform,
        meetingUrl,
        status: 'active',
        assignments: [
          {
            id: `asg_${Date.now()}`,
            title: `${activeSubject?.name || tutor.subjects[0]} Diagnostic Warmup`,
            instructions: 'Complete 3 practice problems on your current weak topic before our live session.',
            dueDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
            status: 'assigned',
          },
        ],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await addDoc(collection(db, 'commissions'), {
        tutorOwnerUid: tutor.userId,
        tutorName: tutor.displayName,
        sourceType: 'lesson',
        description: `${hours}h tutoring booked by ${learner.name}`,
        grossAmount: totalAmount,
        commissionAmount,
        status: 'pending',
        createdAt: serverTimestamp(),
      });

      setTutorNotice(
        `Booked ${hours}h with ${tutor.displayName} via ${tutor.meetingPlatform}. Your meeting link and assignments are ready below.`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'tutorBookings');
    } finally {
      setBookingBusyId(null);
    }
  }

  async function handleSubmitTutorAssignment(booking: TutorBooking, assignmentId: string) {
    const key = `${booking.id}_${assignmentId}`;
    const note = (submissionDrafts[key] || '').trim();
    if (!note) return;

    const updatedAssignments = booking.assignments.map((a) =>
      a.id === assignmentId
        ? { ...a, status: 'submitted' as const, submissionNote: note }
        : a
    );
    try {
      await updateDoc(doc(db, 'tutorBookings', booking.id), {
        assignments: updatedAssignments,
        updatedAt: serverTimestamp(),
      });
      setSubmissionDrafts((prev) => ({ ...prev, [key]: '' }));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tutorBookings/${booking.id}`);
    }
  }

  async function handleSubmitTutorReview(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewForm.tutorId || !reviewForm.comment.trim()) return;
    try {
      await addDoc(collection(db, 'tutorReviews'), {
        tutorId: reviewForm.tutorId,
        authorUid: user.uid,
        authorName: learner.name,
        rating: reviewForm.rating,
        comment: reviewForm.comment.trim(),
        isPublic: true,
        createdAt: serverTimestamp(),
      });

      const targetTutor = tutors.find((t) => t.id === reviewForm.tutorId);
      if (targetTutor) {
        const nextCount = targetTutor.reviewCount + 1;
        const nextRating = Number(
          (
            (targetTutor.rating * targetTutor.reviewCount + reviewForm.rating) /
            nextCount
          ).toFixed(1)
        );
        await updateDoc(doc(db, 'tutors', targetTutor.id), {
          rating: nextRating,
          reviewCount: nextCount,
          updatedAt: serverTimestamp(),
        });
      }

      setReviewForm({ tutorId: '', rating: 5, comment: '' });
      setTutorNotice('Thank you! Your review has been published.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'tutorReviews');
    }
  }

  // Computed per-subject insights & persistent memory across pastWorks, sessions, exams, and Subject doc
  const subjectInsights = useMemo(() => {
    return subjects.map((subj) => {
      const works = pastWorks.filter((w) => w.subjectId === subj.id);
      const subjExams = exams.filter((ex) => ex.subjectId === subj.id && ex.status === 'completed');
      const subjSessions = sessions.filter((s) => s.subjectId === subj.id);

      const strengths = Array.from(
        new Set([
          ...(subj.strengths || []),
          ...works.flatMap((w) => w.strengths || []),
          ...subjExams.flatMap((ex) => ex.strengths || []),
        ])
      ).slice(0, 8);

      const weaknesses = Array.from(
        new Set([
          ...(subj.areasToImprove || []),
          ...works.flatMap((w) => w.weaknesses || []),
          ...subjExams.flatMap((ex) => ex.areasToImprove || []),
        ])
      ).slice(0, 8);

      const learnedTopics = Array.from(
        new Set([
          ...(subj.learnedTopics || []),
          ...works.flatMap((w) => w.suggestedTopics || []),
          ...subjSessions.flatMap((s) => (s.questions || []).map((q) => q.topic)),
          ...subjExams.flatMap((ex) => (ex.questions || []).map((q) => q.topic)),
        ])
      )
        .filter(Boolean)
        .slice(0, 12);

      const suggestedTopics = Array.from(
        new Set([
          ...works.flatMap((w) => w.suggestedTopics || []),
          ...(subj.areasToImprove || []),
          ...subjSessions.flatMap((s) =>
            (s.questions || []).filter((q) => !q.isCorrectInitial).map((q) => q.topic)
          ),
          ...(subj.learnedTopics || []),
        ])
      )
        .filter(Boolean)
        .slice(0, 6);

      const scoreRatios = [
        ...works.map((w) => (w.score / Math.max(1, w.maxScore)) * 100),
        ...subjExams.map((ex) => ((ex.score || 0) / Math.max(1, ex.maxScore)) * 100),
        ...subjSessions
          .filter((s) => typeof s.finalScore === 'number')
          .map((s) => ((s.finalScore || 0) / Math.max(1, s.maxScore)) * 100),
      ];
      const avgPercent =
        scoreRatios.length > 0
          ? Math.round(scoreRatios.reduce((a, b) => a + b, 0) / scoreRatios.length)
          : null;

      return {
        subject: subj,
        avgPercent,
        workCount: works.length + subjExams.length + subjSessions.length,
        strengths,
        weaknesses,
        learnedTopics,
        suggestedTopics,
        readingNotes: subj.readingNotes || '',
      };
    });
  }, [subjects, pastWorks, exams, sessions]);

  const filteredTutors = useMemo(() => {
    if (tutorFilter === 'All') return tutors;
    const f = tutorFilter.toLowerCase();
    return tutors.filter((t) =>
      t.subjects.some((s) => {
        const sl = s.toLowerCase();
        return sl === f || sl.includes(f) || f.includes(sl);
      })
    );
  }, [tutors, tutorFilter]);

  function renderPracticeSession(variant: 'embedded' | 'standalone' | 'hub') {
    if (!extraPractice) return null;
    const total = extraPractice.questions.length;
    const missedList = extraPractice.questions.filter((pq) => !extraPractice.initialResults[pq.id]);
    const initialPct = total > 0 ? Math.round((extraPractice.initialScore / total) * 100) : 0;
    const finalPct = total > 0 ? Math.round((extraPractice.finalScore / total) * 100) : 0;
    const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

    const wrapperClass =
      variant === 'embedded' || variant === 'hub'
        ? 'border-t border-slate-200 pt-6 space-y-5'
        : 'bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-6';

    const closePractice = () => setExtraPractice(null);

    return (
      <div className={wrapperClass}>
        {/* Header + Step Progress */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="font-display text-lg sm:text-xl font-bold text-[#0F172A]">
                {variant === 'embedded'
                  ? 'Extra Practice'
                  : variant === 'hub'
                  ? 'Learn & Practice'
                  : 'Targeted Practice'}{' '}
                · {extraPractice.topic}
              </h3>
              <span className="text-xs font-mono text-[#059669]">
                {extraPractice.fromBankCount > 0
                  ? `${extraPractice.fromBankCount} from Practice Bank`
                  : 'Tailored to your reading notes'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 mt-3 text-xs font-semibold">
              {[
                { id: 'answer', label: '1. Answer' },
                { id: 'results', label: '2. First Score' },
                { id: 'corrections', label: '3. Corrections' },
                { id: 'final', label: '4. Final Score' },
              ].map((st) => (
                <span
                  key={st.id}
                  className={`px-2.5 py-1 rounded-md border ${
                    extraPractice.phase === st.id
                      ? 'bg-[#0F172A] text-white border-[#0F172A]'
                      : 'bg-slate-50 text-slate-500 border-slate-200'
                  }`}
                >
                  {st.label}
                </span>
              ))}
            </div>
          </div>

          {variant === 'standalone' || variant === 'hub' ? (
            <button
              type="button"
              onClick={closePractice}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
              <span>End session</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={closePractice}
              className="px-3.5 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0"
            >
              Close Practice
            </button>
          )}
        </div>

        {/* PAGE 1: LEARN GUIDE + ANSWER PRACTICE QUESTIONS */}
        {extraPractice.phase === 'answer' && (
          <div className="space-y-4">
            {(extraPractice.lessonNote || extraPractice.exampleVisual) && (
              <div className="p-5 rounded-xl bg-[#FAF9F5] border border-amber-200 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wide text-amber-900 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-[#059669]" />
                  Learn First · {extraPractice.topic}
                </p>
                {extraPractice.lessonNote && (
                  <p className="text-base text-[#0F172A] leading-relaxed font-medium">
                    {extraPractice.lessonNote}
                  </p>
                )}
                {extraPractice.exampleVisual && (
                  <pre className="bg-white border border-slate-300 rounded-lg px-4 py-3 font-mono text-sm sm:text-base leading-relaxed text-[#0F172A] whitespace-pre-wrap overflow-x-auto">
                    {extraPractice.exampleVisual}
                  </pre>
                )}
              </div>
            )}

            {extraPractice.questions.map((pq, pIdx) => {
              const userAns = extraPractice.answers[pq.id] || '';
              const hasOptions = Array.isArray(pq.options) && pq.options.length >= 2;

              return (
                <div
                  key={pq.id}
                  className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                        Practice {pIdx + 1}
                      </span>
                      <p className="text-base font-semibold text-[#0F172A]">{pq.prompt}</p>
                    </div>
                    <span className="text-xs font-medium text-slate-500 shrink-0">1 mark</span>
                  </div>

                  {hasOptions ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {pq.options!.map((opt, optIdx) => {
                        const picked = userAns === opt;
                        return (
                          <button
                            key={`${opt}_${optIdx}`}
                            type="button"
                            onClick={() =>
                              setExtraPractice((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      answers: { ...prev.answers, [pq.id]: opt },
                                    }
                                  : null
                              )
                            }
                            className={`flex items-center gap-2.5 text-left px-3.5 py-2.5 text-sm rounded-xl border transition-colors cursor-pointer ${
                              picked
                                ? 'border-[#059669] bg-emerald-50 text-[#065F46] font-semibold'
                                : 'border-slate-200 bg-white text-[#0F172A] hover:border-slate-300'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-md flex items-center justify-center text-xs font-bold shrink-0 ${
                                picked
                                  ? 'bg-[#059669] text-white'
                                  : 'bg-amber-100/80 text-amber-900'
                              }`}
                            >
                              {letters[optIdx] || optIdx + 1}
                            </span>
                            <span>{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={userAns}
                      onChange={(e) =>
                        setExtraPractice((prev) =>
                          prev
                            ? {
                                ...prev,
                                answers: { ...prev.answers, [pq.id]: e.target.value },
                              }
                            : null
                        )
                      }
                      placeholder="Type your answer..."
                      className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#059669]"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* PAGE 2: PRACTICE FIRST SCORE */}
        {extraPractice.phase === 'results' && (
          <div className="space-y-5">
            <div className="p-5 sm:p-6 rounded-xl bg-[#F8FAFC] border border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Practice First Try Score
                </p>
                <div className="flex items-baseline gap-3 mt-1">
                  <span className="font-display text-3xl sm:text-4xl font-bold text-[#0F172A] tabular-nums">
                    {extraPractice.initialScore} / {total}
                  </span>
                  <span className="text-lg font-bold text-blue-700 tabular-nums">
                    ({initialPct}%)
                  </span>
                </div>
                <p className="text-sm text-slate-600 mt-1">
                  You got {extraPractice.initialScore} right and have {missedList.length} to fix on
                  the Corrections page.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setExtraPractice((prev) => (prev ? { ...prev, phase: 'corrections' } : null))
                }
                className="px-5 py-3 bg-[#0F172A] text-white text-sm font-semibold rounded-xl hover:bg-slate-800 cursor-pointer"
              >
                Go to Corrections Page ({missedList.length}) →
              </button>
            </div>

            <div className="space-y-3">
              {extraPractice.questions.map((pq, pIdx) => {
                const ok = Boolean(extraPractice.initialResults[pq.id]);
                const userAns = extraPractice.answers[pq.id] || '';
                return (
                  <div
                    key={pq.id}
                    className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                          Practice {pIdx + 1}
                        </span>
                        <p className="text-base font-medium text-[#0F172A]">{pq.prompt}</p>
                      </div>
                      <span className="text-xs font-medium text-slate-500 shrink-0 tabular-nums">
                        {ok ? '1/1' : '0/1'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600">
                      Your answer:{' '}
                      <span className="font-semibold text-[#0F172A]">{userAns || '(blank)'}</span>
                    </p>
                    {ok ? (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-800">
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                        <span>Well done! Correct choice!</span>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-800">
                        <span>Needs a second try — helpful hints are ready on the Corrections page!</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* PAGE 3: PRACTICE CORRECTIONS PAGE (ONLY MISSED QUESTIONS + HINTS + EXAMPLES) */}
        {extraPractice.phase === 'corrections' && (
          <div className="space-y-5">
            <div className="p-5 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h4 className="font-display text-lg font-bold text-[#0F172A]">
                  Practice Corrections Page ({missedList.length} to fix)
                </h4>
                <p className="text-sm text-slate-700 mt-0.5">
                  Read the easy hints and examples, then pick or type your second try!
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setExtraPractice((prev) => (prev ? { ...prev, phase: 'results' } : null))
                }
                className="px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                ← Back to Score
              </button>
            </div>

            <div className="space-y-5">
              {extraPractice.questions.map((pq, pIdx) => {
                if (extraPractice.initialResults[pq.id]) return null;
                const guide = extraPractice.guides[pq.id];
                const fromCache = extraPractice.guideFromCache[pq.id];
                const userAns = extraPractice.answers[pq.id] || '';
                const corrAns = extraPractice.correctionAnswers[pq.id] || '';
                const hasOptions = Array.isArray(pq.options) && pq.options.length >= 2;

                const setupBoard = guide
                  ? (
                      guide.setupVisual ||
                      guide.steps.find((s) => s.startsWith('BOARD:'))?.slice(6) ||
                      ''
                    ).replace(/^\n+|\s+$/g, '')
                  : '';
                const hintSteps = guide ? guide.steps.filter((s) => !s.startsWith('BOARD:')) : [];

                return (
                  <div
                    key={pq.id}
                    className="p-5 sm:p-6 rounded-xl border border-slate-200 bg-white space-y-5"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 shrink-0">
                          Practice {pIdx + 1}
                        </span>
                        <p className="text-lg font-semibold text-[#0F172A] leading-snug">
                          {pq.prompt}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-slate-500 shrink-0 pt-1">
                        1 mark
                      </span>
                    </div>

                    <p className="text-sm text-slate-600">
                      Your first try:{' '}
                      <span className="font-semibold text-rose-700">
                        {userAns || '(no answer)'}
                      </span>
                    </p>

                    {guide && (
                      <div className="bg-[#FAF9F5] border border-amber-200 rounded-xl p-5 sm:p-6 space-y-5">
                        <div className="flex items-center justify-between">
                          <h5 className="font-display text-lg sm:text-xl font-bold text-[#0F172A]">
                            Helpful Hints Step-by-Step
                          </h5>
                          {fromCache && (
                            <span className="text-xs font-medium text-[#059669]">Saved guide</span>
                          )}
                        </div>

                        {setupBoard && (
                          <div className="space-y-1.5">
                            <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-slate-600">
                              Line it up like this:
                            </p>
                            <pre className="bg-white border-2 border-slate-300 rounded-xl px-5 py-3.5 font-mono text-base sm:text-lg leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto inline-block max-w-full">
                              {setupBoard}
                            </pre>
                          </div>
                        )}

                        <ol className="list-decimal list-inside space-y-3 text-lg sm:text-xl leading-relaxed font-medium text-[#0F172A]">
                          {hintSteps.map((step, sIdx) => (
                            <li key={sIdx}>{step}</li>
                          ))}
                        </ol>

                        <div className="border-t border-amber-200/80 pt-5">
                          <p className="text-sm sm:text-base font-bold text-slate-700 mb-3">
                            Two Easy Examples
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {guide.workedExamples.slice(0, 2).map((ex, eIdx) => {
                              const exVisual = (ex.visualLayout || '').replace(/^\n+|\s+$/g, '');
                              return (
                                <div
                                  key={eIdx}
                                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
                                >
                                  <p className="text-sm sm:text-base font-bold text-[#0F172A]">
                                    Example {eIdx + 1}: {ex.problem}
                                  </p>
                                  {exVisual && (
                                    <pre className="bg-[#F8FAFC] border border-slate-300 rounded-lg px-4 py-3 font-mono text-base sm:text-lg leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto">
                                      {exVisual}
                                    </pre>
                                  )}
                                  {ex.solutionSteps.map((st, stIdx) => (
                                    <p
                                      key={stIdx}
                                      className="text-sm sm:text-base text-slate-700 leading-relaxed"
                                    >
                                      {st}
                                    </p>
                                  ))}
                                  <p className="text-sm sm:text-base font-bold text-blue-700 pt-1">
                                    Answer: {ex.finalAnswer}
                                  </p>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="pt-1 space-y-2.5">
                      <label className="block text-sm sm:text-base font-bold text-[#0F172A]">
                        Your second try for Practice {pIdx + 1}:
                      </label>
                      {hasOptions ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {pq.options!.map((opt, optIdx) => {
                            const picked = corrAns === opt;
                            return (
                              <button
                                key={`pcorr_${opt}_${optIdx}`}
                                type="button"
                                onClick={() =>
                                  setExtraPractice((prev) =>
                                    prev
                                      ? {
                                          ...prev,
                                          correctionAnswers: {
                                            ...prev.correctionAnswers,
                                            [pq.id]: opt,
                                          },
                                        }
                                      : null
                                  )
                                }
                                className={`flex items-center gap-3 text-left px-4 py-3 text-sm sm:text-base rounded-xl border transition-colors cursor-pointer ${
                                  picked
                                    ? 'border-[#059669] bg-emerald-50 text-[#065F46] font-semibold'
                                    : 'border-slate-200 bg-[#FAF9F5] text-[#0F172A] hover:border-slate-300'
                                }`}
                              >
                                <span
                                  className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                                    picked
                                      ? 'bg-[#059669] text-white'
                                      : 'bg-amber-100/80 text-amber-900'
                                  }`}
                                >
                                  {letters[optIdx] || optIdx + 1}
                                </span>
                                <span>{opt}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={corrAns}
                          onChange={(e) =>
                            setExtraPractice((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    correctionAnswers: {
                                      ...prev.correctionAnswers,
                                      [pq.id]: e.target.value,
                                    },
                                  }
                                : null
                            )
                          }
                          placeholder="Type your second try..."
                          className="w-full px-4 py-3 text-base bg-[#FAF9F5] border border-slate-300 rounded-xl focus:outline-none focus:border-[#059669]"
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* PAGE 4: PRACTICE FINAL SCORE */}
        {extraPractice.phase === 'final' && (
          <div className="space-y-5">
            <div className="p-5 sm:p-6 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-wide text-blue-800">
                  Final Practice Score
                </p>
                <div className="flex flex-wrap items-baseline gap-3 mt-1">
                  <span className="font-display text-3xl sm:text-4xl font-bold text-[#0F172A] tabular-nums">
                    {extraPractice.finalScore} / {total}
                  </span>
                  <span className="text-lg font-bold text-blue-700 tabular-nums">
                    ({finalPct}%)
                  </span>
                </div>
                <p className="text-sm text-slate-700 mt-1">
                  First try: {extraPractice.initialScore}/{total} → Final score:{' '}
                  {extraPractice.finalScore}/{total}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setExtraPractice((prev) =>
                    prev
                      ? {
                          ...prev,
                          answers: {},
                          correctionAnswers: {},
                          initialResults: {},
                          finalResults: {},
                          guides: {},
                          guideFromCache: {},
                          initialScore: 0,
                          finalScore: 0,
                          phase: 'answer',
                          error: null,
                        }
                      : null
                  )
                }
                className="px-4 py-2 bg-white border border-blue-200 text-blue-800 text-xs font-semibold rounded-lg hover:bg-blue-50 cursor-pointer"
              >
                Try Practice Again
              </button>
            </div>

            <div className="space-y-3">
              {extraPractice.questions.map((pq, pIdx) => {
                const okInitial = Boolean(extraPractice.initialResults[pq.id]);
                const okFinal = Boolean(extraPractice.finalResults[pq.id]);
                return (
                  <div
                    key={pq.id}
                    className="p-4 sm:p-5 rounded-xl border border-slate-200 bg-white space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                          Practice {pIdx + 1}
                        </span>
                        <p className="text-base font-medium text-[#0F172A]">{pq.prompt}</p>
                      </div>
                      <span className="text-xs font-semibold text-slate-600 shrink-0 tabular-nums">
                        {okFinal ? '1/1' : '0/1'}
                      </span>
                    </div>

                    {okInitial ? (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-800">
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                        <span>Well done! {pq.explanation || 'Correct choice!'}</span>
                      </div>
                    ) : okFinal ? (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-sm font-semibold text-emerald-800">
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                        <span>Fixed on your second try! {pq.explanation}</span>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-sm font-semibold text-amber-900">
                        <span>Keep practicing! Tip: {pq.explanation}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {extraPractice.error && (
          <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {extraPractice.error}
          </p>
        )}

        {/* Bottom Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {variant === 'standalone' || variant === 'hub' ? (
            <button
              type="button"
              onClick={closePractice}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>End session</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setActiveSession(null);
                setGuidedStep('results');
                setExtraPractice(null);
                setSessionError(null);
                setSessionNotice(null);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>End session</span>
            </button>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {extraPractice.phase === 'answer' && (
              <button
                type="button"
                disabled={extraPractice.marking}
                onClick={handleMarkPractice}
                className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
              >
                {extraPractice.marking ? 'Marking Practice...' : 'Submit Practice for Marking'}
              </button>
            )}
            {extraPractice.phase === 'results' && (
              <button
                type="button"
                onClick={() =>
                  setExtraPractice((prev) => (prev ? { ...prev, phase: 'corrections' } : null))
                }
                className="px-5 py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                Continue to Corrections Page ({missedList.length}) →
              </button>
            )}
            {extraPractice.phase === 'corrections' && (
              <button
                type="button"
                disabled={extraPractice.marking}
                onClick={handleMarkPracticeCorrections}
                className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
              >
                {extraPractice.marking
                  ? 'Checking Corrections...'
                  : 'Submit Corrections & See Final Score →'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-72 shrink-0 bg-white border-r border-slate-200 flex-col justify-between p-6">
        <div>
          <div className="flex items-center justify-between mb-6">
            <span className="font-display text-lg font-bold tracking-tight text-[#0F172A]">
              AkiliSmart
            </span>
            <button
              type="button"
              onClick={onBackToSwitcher}
              className="text-xs font-medium text-slate-500 hover:text-[#0F172A] cursor-pointer whitespace-nowrap"
            >
              Switch
            </button>
          </div>

          {/* Active Learner Summary */}
          <div className="pb-5 mb-5 border-b border-slate-200 flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center text-white font-display font-bold text-sm shrink-0"
              style={{ backgroundColor: learner.avatarHue || '#059669' }}
            >
              {learner.name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold text-[#0F172A] truncate">
                {learner.name}
              </p>
              <p className="text-xs text-slate-500 truncate">{learner.grade}</p>
            </div>
          </div>

          {/* Primary Center Action */}
          <button
            type="button"
            onClick={() => setSection('homework')}
            className={`w-full mb-4 px-3.5 py-2.5 rounded-lg text-sm font-semibold flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap ${
              section === 'homework'
                ? 'bg-[#059669] text-white'
                : 'bg-emerald-50 text-[#065F46] hover:bg-emerald-100'
            }`}
          >
            <HelpCircle className="w-4 h-4 shrink-0" />
            Get homework help
          </button>

          {/* Required 4 Sidebar Items */}
          <nav className="space-y-1">
            {[
              { id: 'subjects', label: 'Subjects', icon: BookOpen },
              { id: 'insights', label: 'Insights', icon: TrendingUp },
              { id: 'exam', label: 'Generate Exam', icon: ClipboardCheck },
              { id: 'tutors', label: 'Hire a Tutor', icon: GraduationCap },
            ].map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id as SidebarSection)}
                  className={`w-full px-3.5 py-2.5 rounded-lg text-sm font-medium flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-slate-100 text-[#0F172A] font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-[#0F172A]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Subject Quick Selector */}
          <div className="mt-8 pt-5 border-t border-slate-200">
            <p className="text-xs font-semibold text-slate-500 mb-2.5">Active Subject</p>
            {subjects.length === 0 ? (
              <button
                type="button"
                onClick={handleQuickCreateDefaultSubject}
                className="w-full px-3 py-2 border border-dashed border-slate-300 rounded-lg text-xs font-medium text-slate-600 hover:border-[#059669] hover:text-[#059669] cursor-pointer"
              >
                + Add Mathematics
              </button>
            ) : (
              <select
                value={activeSubject?.id || ''}
                onChange={(e) => setSelectedSubjectId(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-[#F8FAFC] border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.grade})
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onBackToSwitcher}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-500 hover:text-[#0F172A] cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Who’s learning today?
        </button>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 bg-white h-full p-6 flex flex-col justify-between z-50">
            <div>
              <div className="flex items-center justify-between mb-6">
                <span className="font-display text-lg font-bold">AkiliSmart</span>
                <button type="button" onClick={() => setMobileMenuOpen(false)}>
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-1.5">
                {[
                  { id: 'homework', label: 'Get homework help' },
                  { id: 'subjects', label: 'Subjects' },
                  { id: 'insights', label: 'Insights' },
                  { id: 'exam', label: 'Generate Exam' },
                  { id: 'tutors', label: 'Hire a Tutor' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSection(item.id as SidebarSection);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium ${
                      section === item.id ? 'bg-emerald-50 text-[#065F46]' : 'text-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={onBackToSwitcher}
              className="text-xs font-medium text-slate-500 flex items-center gap-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Who’s learning today?
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="min-h-16 py-2 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-[#0F172A]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <p className="text-xs text-slate-500 truncate">
              {learner.name} · {activeSubject ? activeSubject.name : 'No subject selected'} ·{' '}
              <span className="font-semibold text-[#0F172A]">
                {section === 'homework' && 'Get homework help'}
                {section === 'subjects' && 'Subjects & Past Work'}
                {section === 'insights' && 'Subject Insights & Practice'}
                {section === 'exam' && 'Generate Exam'}
                {section === 'tutors' && 'Tutor Marketplace'}
              </span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSection('homework')}
            className="px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Get homework help
          </button>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {/* SECTION 1: GET HOMEWORK HELP (Centerpiece) */}
          {section === 'homework' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                    Get homework help
                  </h1>
                  <p className="text-sm text-slate-600">
                    Work through an uploaded worksheet step-by-step or ask Akili a quick question.
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg self-start">
                  <button
                    type="button"
                    onClick={() => setHomeworkTab('guided')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      homeworkTab === 'guided'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    Guided Worksheet Session
                  </button>
                  <button
                    type="button"
                    onClick={() => setHomeworkTab('quick')}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      homeworkTab === 'quick'
                        ? 'bg-white text-[#0F172A] shadow-sm'
                        : 'text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    Quick Help Chat
                  </button>
                </div>
              </div>

              {subjects.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold text-[#0F172A]">
                      Add your first subject to save homework sessions
                    </p>
                    <p className="text-xs text-slate-600">
                      For example Mathematics, Physics, or English.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleQuickCreateDefaultSubject}
                    className="px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    + Add Mathematics
                  </button>
                </div>
              )}

              {homeworkTab === 'quick' && (
                <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-[560px]">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-600">
                      Akili Quick Tutor · {activeSubject?.name || 'General'} ({learner.grade})
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {chatMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[80%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                            msg.role === 'user'
                              ? 'bg-[#0F172A] text-white'
                              : 'bg-[#F8FAFC] border border-slate-200 text-[#0F172A]'
                          }`}
                        >
                          {msg.text}
                        </div>
                      </div>
                    ))}
                    {chatLoading && (
                      <div className="text-xs text-slate-500">Akili is writing a step-by-step reply...</div>
                    )}
                  </div>
                  <form
                    onSubmit={handleSendChat}
                    className="p-4 border-t border-slate-200 flex items-center gap-3"
                  >
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Ask Akili a quick homework question..."
                      className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                    />
                    <button
                      type="submit"
                      disabled={chatLoading || !chatInput.trim()}
                      className="px-4 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      Ask
                    </button>
                  </form>
                </div>
              )}

              {homeworkTab === 'guided' && (
                <div className="space-y-6">
                  {!activeSession ? (
                    <div className="space-y-8">
                      {sessionNotice && (
                        <div className="flex items-center justify-between gap-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900">
                          <span>{sessionNotice}</span>
                          <button
                            type="button"
                            onClick={() => setSessionNotice(null)}
                            aria-label="Dismiss notice"
                            className="p-1 rounded-md text-emerald-800 hover:bg-emerald-100 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                      {pendingMismatch && (() => {
                        const matchedExisting = subjects.find((s) =>
                          subjectsMatch(s.name, pendingMismatch.detectedSubject)
                        );
                        const chosenTarget =
                          subjects.find((s) => s.id === pendingMismatch.overrideSubjectId) || null;

                        return (
                          <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-6 space-y-4">
                            <div className="flex items-start gap-3">
                              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                                <AlertTriangle className="w-5 h-5" />
                              </div>
                              <div className="space-y-1">
                                <h3 className="font-display text-base font-bold text-[#0F172A]">
                                  Subject check: This looks like {pendingMismatch.detectedSubject}, not{' '}
                                  {pendingMismatch.selectedSubject.name}
                                </h3>
                                <p className="text-sm text-slate-700 leading-relaxed">
                                  {pendingMismatch.reason} Switch subjects now so your progress and
                                  insights stay in the right place.
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-3 pt-1">
                              {matchedExisting ? (
                                <button
                                  type="button"
                                  disabled={parsingWorksheet || addingSubject}
                                  onClick={() =>
                                    void finalizeAndOpenParsedSession(
                                      matchedExisting,
                                      pendingMismatch.parsedData,
                                      pendingMismatch.selectedSubject.name
                                    )
                                  }
                                  className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-full hover:bg-[#047857] cursor-pointer whitespace-nowrap"
                                >
                                  Switch to {matchedExisting.name} &amp; Open Assignment
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={parsingWorksheet || addingSubject}
                                  onClick={async () => {
                                    const created = await addSubjectByName(
                                      pendingMismatch.detectedSubject
                                    );
                                    if (created) {
                                      await finalizeAndOpenParsedSession(
                                        created,
                                        pendingMismatch.parsedData,
                                        pendingMismatch.selectedSubject.name
                                      );
                                    }
                                  }}
                                  className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-full hover:bg-[#047857] cursor-pointer whitespace-nowrap disabled:opacity-60"
                                >
                                  Add &ldquo;{pendingMismatch.detectedSubject}&rdquo; &amp; Open Assignment
                                </button>
                              )}

                              {subjects.length > 1 && (
                                <div className="inline-flex items-center gap-2 bg-white border border-slate-300 rounded-full px-3 py-1.5">
                                  <select
                                    value={pendingMismatch.overrideSubjectId}
                                    onChange={(e) =>
                                      setPendingMismatch((prev) =>
                                        prev ? { ...prev, overrideSubjectId: e.target.value } : null
                                      )
                                    }
                                    className="text-xs font-medium text-[#0F172A] bg-transparent focus:outline-none cursor-pointer"
                                  >
                                    <option value="">Pick another subject...</option>
                                    {subjects
                                      .filter((s) => s.id !== pendingMismatch.selectedSubject.id)
                                      .map((s) => (
                                        <option key={s.id} value={s.id}>
                                          {s.name}
                                        </option>
                                      ))}
                                  </select>
                                  {chosenTarget && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void finalizeAndOpenParsedSession(
                                          chosenTarget,
                                          pendingMismatch.parsedData,
                                          pendingMismatch.selectedSubject.name
                                        )
                                      }
                                      className="px-3 py-1 bg-[#0F172A] text-white text-xs font-semibold rounded-full hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                                    >
                                      Move &amp; Open
                                    </button>
                                  )}
                                </div>
                              )}

                              <button
                                type="button"
                                onClick={() =>
                                  void finalizeAndOpenParsedSession(
                                    pendingMismatch.selectedSubject,
                                    pendingMismatch.parsedData
                                  )
                                }
                                className="px-4 py-2 bg-white border border-slate-300 text-slate-700 text-xs font-semibold rounded-full hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                              >
                                Keep under {pendingMismatch.selectedSubject.name}
                              </button>

                              <button
                                type="button"
                                onClick={() => setPendingMismatch(null)}
                                className="px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        );
                      })()}

                      {/* Clean Two-Dropzone Upload Worksheet Card */}
                      <form
                        onSubmit={handleStartGuidedSession}
                        className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5"
                      >
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {/* Left Dropzone: Assignment (supports 10+ images) */}
                          <div className="space-y-2.5">
                            <div className="flex items-stretch gap-2">
                              <label className="flex-1 flex items-center gap-4 px-5 py-5 border-2 border-dashed border-emerald-700/40 rounded-2xl bg-[#F8FAF7] hover:border-[#059669] cursor-pointer transition-colors">
                                <div className="w-11 h-11 rounded-full bg-[#26694C] text-white flex items-center justify-center shrink-0">
                                  <FileText className="w-5 h-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="font-display text-sm font-bold text-[#0F172A]">
                                    Assignment
                                  </p>
                                  <p className="text-xs text-slate-600 truncate mt-0.5">
                                    {worksheetFiles.length > 0
                                      ? `${worksheetFiles.length} ${
                                          worksheetFiles.length === 1 ? 'file' : 'files'
                                        } attached · click to add more`
                                      : 'Add photos or PDF (up to 25 pages)'}
                                  </p>
                                </div>
                                <input
                                  type="file"
                                  multiple
                                  accept="image/*,.pdf,.txt"
                                  className="hidden"
                                  onChange={(e) => {
                                    const picked = Array.from(e.target.files || []);
                                    e.target.value = '';
                                    void handleFilesSelect(picked, 'worksheet');
                                  }}
                                />
                              </label>
                              {worksheetFiles.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setWorksheetFiles([])}
                                  className="px-3.5 text-xs font-semibold text-rose-700 border border-rose-200 bg-rose-50/70 rounded-xl hover:bg-rose-100 cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  Clear all
                                </button>
                              )}
                            </div>

                            {/* Individual Uploaded Assignment Pages with Cancel/Delete button */}
                            {worksheetFiles.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                                {worksheetFiles.map((file, idx) => (
                                  <div
                                    key={file.id}
                                    className="flex items-center gap-2.5 p-2 rounded-xl border border-slate-200 bg-[#F8FAF7]"
                                  >
                                    {file.mimeType.startsWith('image/') ? (
                                      <img
                                        src={file.base64}
                                        alt={file.fileName || `Assignment page ${idx + 1}`}
                                        className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0"
                                      />
                                    ) : (
                                      <div className="w-11 h-11 rounded-lg bg-emerald-100 text-[#065F46] flex items-center justify-center shrink-0">
                                        <FileText className="w-5 h-5" />
                                      </div>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-semibold text-[#0F172A] truncate">
                                        Page {idx + 1} · {file.fileName || 'Upload'}
                                      </p>
                                      <p className="text-xs text-slate-500 tabular-nums">
                                        {file.compressedKb} KB
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setWorksheetFiles((prev) =>
                                          prev.filter((item) => item.id !== file.id)
                                        )
                                      }
                                      aria-label={`Remove ${file.fileName || `Page ${idx + 1}`}`}
                                      title="Remove this file"
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0"
                                    >
                                      <X className="w-4 h-4" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => setShowTextWorksheetInput((v) => !v)}
                              className="text-xs font-medium text-[#059669] hover:underline cursor-pointer pl-1"
                            >
                              {showTextWorksheetInput || worksheetText.trim()
                                ? 'Hide typed worksheet box'
                                : 'Or type / paste worksheet questions'}
                            </button>
                          </div>

                          {/* Right Dropzone: Reading Material (supports 10+ images) */}
                          <div className="space-y-2.5">
                            <div className="flex items-stretch gap-2">
                              <label className="flex-1 flex items-center gap-4 px-5 py-5 border-2 border-dashed border-slate-300 rounded-2xl bg-[#FCFBF8] hover:border-amber-500 cursor-pointer transition-colors">
                                <div className="w-11 h-11 rounded-full bg-[#F5EBD0] text-[#15332A] flex items-center justify-center shrink-0">
                                  <BookOpen className="w-5 h-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="font-display text-sm font-bold text-[#0F172A]">
                                    Reading material
                                  </p>
                                  <p className="text-xs text-slate-600 truncate mt-0.5">
                                    {readingFiles.length > 0
                                      ? `${readingFiles.length} ${
                                          readingFiles.length === 1 ? 'file' : 'files'
                                        } attached · click to add more`
                                      : 'Optional: notes, textbook pages'}
                                  </p>
                                </div>
                                <input
                                  type="file"
                                  multiple
                                  accept="image/*,.pdf,.txt"
                                  className="hidden"
                                  onChange={(e) => {
                                    const picked = Array.from(e.target.files || []);
                                    e.target.value = '';
                                    void handleFilesSelect(picked, 'reading');
                                  }}
                                />
                              </label>
                              {readingFiles.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setReadingFiles([])}
                                  className="px-3.5 text-xs font-semibold text-rose-700 border border-rose-200 bg-rose-50/70 rounded-xl hover:bg-rose-100 cursor-pointer shrink-0 whitespace-nowrap"
                                >
                                  Clear all
                                </button>
                              )}
                            </div>

                            {/* Individual Uploaded Reading Material Pages with Cancel/Delete button */}
                            {readingFiles.length > 0 && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                                {readingFiles.map((file, idx) => (
                                  <div
                                    key={file.id}
                                    className="flex items-center gap-2.5 p-2 rounded-xl border border-slate-200 bg-[#FCFBF8]"
                                  >
                                    {file.mimeType.startsWith('image/') ? (
                                      <img
                                        src={file.base64}
                                        alt={file.fileName || `Reading page ${idx + 1}`}
                                        className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0"
                                      />
                                    ) : (
                                      <div className="w-11 h-11 rounded-lg bg-[#F5EBD0] text-[#15332A] flex items-center justify-center shrink-0">
                                        <BookOpen className="w-5 h-5" />
                                      </div>
                                    )}
                                    <div className="min-w-0 flex-1">
                                      <p className="text-xs font-semibold text-[#0F172A] truncate">
                                        Note {idx + 1} · {file.fileName || 'Upload'}
                                      </p>
                                      <p className="text-xs text-slate-500 tabular-nums">
                                        {file.compressedKb} KB
                                      </p>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setReadingFiles((prev) =>
                                          prev.filter((item) => item.id !== file.id)
                                        )
                                      }
                                      aria-label={`Remove ${file.fileName || `Note ${idx + 1}`}`}
                                      title="Remove this file"
                                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0"
                                    >
                                      <X className="w-4 h-4" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            <button
                              type="button"
                              onClick={() => setShowReadingNotesInput((v) => !v)}
                              className="text-xs font-medium text-slate-600 hover:text-[#0F172A] hover:underline cursor-pointer pl-1"
                            >
                              {showReadingNotesInput || readingMaterial.trim()
                                ? 'Hide reading notes box'
                                : 'Or paste reading notes'}
                            </button>
                          </div>
                        </div>

                        {(showTextWorksheetInput || worksheetText.trim().length > 0) && (
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Type or Paste Worksheet Questions
                            </label>
                            <textarea
                              rows={4}
                              value={worksheetText}
                              onChange={(e) => setWorksheetText(e.target.value)}
                              placeholder="1. Solve 3(x + 4) = 7x - 2&#10;2. What is 45 - 28?"
                              className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#059669]"
                            />
                          </div>
                        )}

                        {(showReadingNotesInput || readingMaterial.trim().length > 0) && (
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Reading Material / Classroom Method Notes
                            </label>
                            <textarea
                              rows={2}
                              value={readingMaterial}
                              onChange={(e) => setReadingMaterial(e.target.value)}
                              placeholder="Paste textbook rules, worked example method, or notes so Akili mirrors them in practice..."
                              className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl focus:outline-none focus:border-[#059669]"
                            />
                          </div>
                        )}

                        {/* Same-Page Separation & Section / Question Focus Bar */}
                        <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-[#0F172A] cursor-pointer">
                              <input
                                type="checkbox"
                                checked={samePageHasReading}
                                onChange={(e) => setSamePageHasReading(e.target.checked)}
                                className="w-4 h-4 rounded border-slate-300 text-[#059669] focus:ring-[#059669]"
                              />
                              <span>
                                Reading material &amp; assignment are on the same page
                              </span>
                            </label>
                            <span className="text-xs text-slate-500">
                              Akili separates notes/examples from exercises automatically
                            </span>
                          </div>

                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="block text-xs font-semibold text-slate-700">
                                Which section or questions should Akili focus on? (Optional)
                              </label>
                              {focusInstructions.trim() && (
                                <button
                                  type="button"
                                  onClick={() => setFocusInstructions('')}
                                  className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer"
                                >
                                  Clear filter
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              value={focusInstructions}
                              onChange={(e) => setFocusInstructions(e.target.value)}
                              placeholder='e.g. "Only Section B", "Questions 1 to 5 only", "Skip Activity 1, do Exercise 2"'
                              className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#059669]"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              {[
                                'Only Questions 1 to 5',
                                'Only Section A',
                                'Only Section B',
                                'Only Exercise 2',
                              ].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setFocusInstructions(preset)}
                                  className={`px-3 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                                    focusInstructions === preset
                                      ? 'bg-[#059669] text-white border-[#059669]'
                                      : 'bg-white text-slate-600 border-slate-200 hover:border-[#059669]'
                                  }`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {sessionError && (
                          <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                            {sessionError}
                          </p>
                        )}

                        {/* Required Subject Selector + Primary Action */}
                        <div className="flex flex-wrap items-center justify-between gap-4">
                          <div className="flex flex-wrap items-center gap-3">
                            <div className="inline-flex items-center gap-2 px-3 py-2 border border-slate-200 rounded-xl bg-white">
                              <BookOpen className="w-4 h-4 text-slate-500 shrink-0" />
                              <select
                                value={uploadSubjectId}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val === '__add_new__') {
                                    setShowInlineAddSubject(true);
                                    return;
                                  }
                                  setUploadSubjectId(val);
                                  setSelectedSubjectId(val);
                                  if (val) setActiveSubjectHubId(val);
                                  setSessionError(null);
                                }}
                                className="text-sm font-medium text-[#0F172A] bg-transparent focus:outline-none pr-2 cursor-pointer"
                              >
                                <option value="">Choose subject...</option>
                                {subjects.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                  </option>
                                ))}
                                <option value="__add_new__">+ Add new subject</option>
                              </select>
                            </div>

                            <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={forceFreshParse}
                                onChange={(e) => setForceFreshParse(e.target.checked)}
                                className="rounded border-slate-300 text-[#059669] focus:ring-[#059669]"
                              />
                              Re-analyze fresh
                            </label>
                          </div>

                          <button
                            type="submit"
                            disabled={parsingWorksheet}
                            className="px-6 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-full hover:bg-[#047857] disabled:opacity-60 cursor-pointer whitespace-nowrap"
                          >
                            {parsingWorksheet ? 'Typing out questions...' : 'Type Out Worksheet'}
                          </button>
                        </div>

                        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center gap-6 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-full bg-[#F5EBD0] text-[#15332A] font-bold flex items-center justify-center text-xs shrink-0">
                              1
                            </span>
                            Akili types it out
                          </span>
                          <span className="inline-flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-full bg-[#F5EBD0] text-[#15332A] font-bold flex items-center justify-center text-xs shrink-0">
                              2
                            </span>
                            You answer
                          </span>
                          <span className="inline-flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-full bg-[#F5EBD0] text-[#15332A] font-bold flex items-center justify-center text-xs shrink-0">
                              3
                            </span>
                            Marked + guided fixes
                          </span>
                        </div>
                      </form>

                      {/* MY SUBJECTS SECTION DIRECTLY UNDER WORKSHEET UPLOADER */}
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h2 className="font-display text-lg font-bold text-[#0F172A]">
                              My subjects
                            </h2>
                            <p className="text-xs text-slate-500">
                              Click a subject to view insights, learn &amp; practice with your reading notes, generate a combined exam, or hire a tutor.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowInlineAddSubject((v) => !v)}
                            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#059669] hover:text-[#047857] cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-4 h-4" />
                            <span>Add subject</span>
                          </button>
                        </div>

                        {showInlineAddSubject && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void addSubjectByName(newSubjectName);
                            }}
                            className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center gap-3"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={newSubjectName}
                              onChange={(e) => setNewSubjectName(e.target.value)}
                              placeholder="Subject name (e.g. Mathematics, English, Science)..."
                              className="flex-1 min-w-[200px] px-3.5 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                            />
                            <button
                              type="submit"
                              disabled={addingSubject || !newSubjectName.trim()}
                              className="px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              {addingSubject ? 'Adding...' : 'Save Subject'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowInlineAddSubject(false)}
                              className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-[#0F172A] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </form>
                        )}

                        {subjects.length === 0 ? (
                          <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-6 text-center space-y-2">
                            <p className="text-sm font-semibold text-[#0F172A]">
                              No subjects added yet
                            </p>
                            <p className="text-xs text-slate-500">
                              Click &ldquo;+ Add subject&rdquo; above to add Mathematics, English, Science, or any subject before uploading homework.
                            </p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                            {subjectInsights.map((item) => {
                              const isHubOpen = activeSubjectHubId === item.subject.id;
                              const isUploadSelected = uploadSubjectId === item.subject.id;
                              return (
                                <button
                                  key={item.subject.id}
                                  type="button"
                                  onClick={() => {
                                    setUploadSubjectId(item.subject.id);
                                    setSelectedSubjectId(item.subject.id);
                                    setActiveSubjectHubId((prev) =>
                                      prev === item.subject.id ? null : item.subject.id
                                    );
                                    setSessionError(null);
                                  }}
                                  className={`text-left bg-white rounded-2xl p-5 border transition-all cursor-pointer space-y-3 ${
                                    isHubOpen || isUploadSelected
                                      ? 'border-[#059669] ring-2 ring-[#059669]/15'
                                      : 'border-slate-200 hover:border-slate-300'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="w-10 h-10 rounded-full bg-[#F5EBD0] text-[#15332A] flex items-center justify-center shrink-0">
                                      <BookOpen className="w-5 h-5" />
                                    </div>
                                    {item.avgPercent !== null && (
                                      <span className="font-mono text-xs font-bold text-[#059669] tabular-nums">
                                        {item.avgPercent}% avg
                                      </span>
                                    )}
                                  </div>
                                  <div>
                                    <h3 className="font-display text-base font-bold text-[#0F172A]">
                                      {item.subject.name}
                                    </h3>
                                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                      {item.workCount === 0
                                        ? 'No uploads yet'
                                        : item.workCount === 1
                                        ? '1 upload'
                                        : `${item.workCount} uploads`}
                                      {item.readingNotes ? ' · Notes saved' : ''}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* EXPANDED SUBJECT HUB CARD */}
                        {activeSubjectHubId && (() => {
                          const hubItem = subjectInsights.find(
                            (i) => i.subject.id === activeSubjectHubId
                          );
                          if (!hubItem) return null;
                          const subj = hubItem.subject;
                          const isMath = subj.name.toLowerCase().includes('math');
                          const defaultPracticeTopics = isMath
                            ? ['Division', 'Multiplication', 'Fractions']
                            : ['Comprehension', 'Vocabulary', 'Core Concepts'];
                          const practiceTopics = Array.from(
                            new Set([
                              ...hubItem.suggestedTopics,
                              ...hubItem.learnedTopics,
                              ...defaultPracticeTopics,
                            ])
                          ).slice(0, 6);
                          const isEditingNotes = editingNoteSubjectId === subj.id;
                          const draftTopic = customPracticeTopic[subj.id] || '';

                          return (
                            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
                              <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
                                <div>
                                  <p className="text-xs font-semibold text-[#059669]">
                                    Subject Hub · {subj.grade}
                                  </p>
                                  <h3 className="font-display text-xl font-bold text-[#0F172A]">
                                    {subj.name}
                                  </h3>
                                  <p className="text-xs text-slate-500 mt-0.5">
                                    {hubItem.avgPercent !== null
                                      ? `Average score ${hubItem.avgPercent}% across ${hubItem.workCount} items`
                                      : 'Upload homework or start a practice session to build insights'}
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={generatingExam}
                                    onClick={() => void generateExamForSubject(subj)}
                                    className="px-3.5 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                                  >
                                    {generatingExam ? 'Building Exam...' : 'Generate Combined Exam'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTutorFilter(subj.name);
                                      setSection('tutors');
                                    }}
                                    className="px-3.5 py-2 border border-slate-200 text-[#0F172A] text-xs font-semibold rounded-lg hover:border-[#059669] hover:text-[#059669] cursor-pointer whitespace-nowrap"
                                  >
                                    Hire a {subj.name} Tutor
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setActiveSubjectHubId(null)}
                                    className="p-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                    aria-label="Close subject hub"
                                  >
                                    <X className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              {/* Persistent Insights Grid (Learner, Parent & Teacher memory) */}
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                                  <p className="text-xs font-bold text-[#059669] uppercase tracking-wide">
                                    Good At
                                  </p>
                                  {hubItem.strengths.length === 0 ? (
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                      Saved automatically as {learner.name} gets questions right.
                                    </p>
                                  ) : (
                                    <ul className="space-y-1 text-xs text-slate-700">
                                      {hubItem.strengths.map((st) => (
                                        <li key={st} className="flex items-start gap-1.5">
                                          <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0 mt-0.5" />
                                          <span>{st}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                                  <p className="text-xs font-bold text-amber-800 uppercase tracking-wide">
                                    Needs to Improve On
                                  </p>
                                  {hubItem.weaknesses.length === 0 ? (
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                      No weak areas flagged yet.
                                    </p>
                                  ) : (
                                    <ul className="space-y-1 text-xs text-slate-700">
                                      {hubItem.weaknesses.map((wk) => (
                                        <li key={wk}>• {wk}</li>
                                      ))}
                                    </ul>
                                  )}
                                </div>

                                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                                  <p className="text-xs font-bold text-slate-600 uppercase tracking-wide">
                                    Topics Learned
                                  </p>
                                  {hubItem.learnedTopics.length === 0 ? (
                                    <p className="text-xs text-slate-500 leading-relaxed">
                                      Topics from worksheets and practice combine here for exams.
                                    </p>
                                  ) : (
                                    <p className="text-xs text-slate-700 leading-relaxed">
                                      {hubItem.learnedTopics.join(' · ')}
                                    </p>
                                  )}
                                </div>
                              </div>

                              {/* Saved Reading Material Box */}
                              <div className="p-4 rounded-xl bg-[#FCFBF8] border border-amber-200/80 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-xs font-bold text-[#15332A] flex items-center gap-1.5">
                                    <BookOpen className="w-3.5 h-3.5 text-[#059669]" />
                                    Saved Reading Materials &amp; Classroom Notes
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isEditingNotes) {
                                        setEditingNoteSubjectId(null);
                                      } else {
                                        setSubjectNoteDrafts((prev) => ({
                                          ...prev,
                                          [subj.id]: hubItem.readingNotes,
                                        }));
                                        setEditingNoteSubjectId(subj.id);
                                      }
                                    }}
                                    className="text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
                                  >
                                    {isEditingNotes
                                      ? 'Cancel'
                                      : hubItem.readingNotes
                                      ? 'Edit reading notes'
                                      : '+ Add reading notes'}
                                  </button>
                                </div>

                                {isEditingNotes ? (
                                  <div className="space-y-2.5">
                                    <textarea
                                      rows={3}
                                      value={subjectNoteDrafts[subj.id] ?? ''}
                                      onChange={(e) =>
                                        setSubjectNoteDrafts((prev) => ({
                                          ...prev,
                                          [subj.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="Paste rules, examples, or textbook notes for this subject so practice mirrors them..."
                                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                                    />
                                    <button
                                      type="button"
                                      disabled={savingSubjectNoteId === subj.id}
                                      onClick={() => void handleSaveSubjectReadingNotes(subj.id)}
                                      className="px-4 py-1.5 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] cursor-pointer"
                                    >
                                      {savingSubjectNoteId === subj.id ? 'Saving...' : 'Save Reading Notes'}
                                    </button>
                                  </div>
                                ) : (
                                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                                    {hubItem.readingNotes
                                      ? hubItem.readingNotes
                                      : 'No reading material saved yet. Upload reading material with homework or click "+ Add reading notes" so practice questions mirror your class material.'}
                                  </p>
                                )}
                              </div>

                              {/* Learn & Practice Section (Mirrors Reading Material) */}
                              <div className="space-y-3">
                                <div>
                                  <h4 className="font-display text-sm font-bold text-[#0F172A]">
                                    Learn &amp; Practice in {subj.name}
                                  </h4>
                                  <p className="text-xs text-slate-500">
                                    Get a step-by-step teaching guide plus practice questions mirroring your reading materials.
                                  </p>
                                </div>

                                <div className="flex flex-wrap gap-2">
                                  {practiceTopics.map((topic) => (
                                    <button
                                      key={topic}
                                      type="button"
                                      disabled={practiceLoadingTopic === topic}
                                      onClick={() =>
                                        void loadPracticeForTopic(subj.name, subj.grade, topic, {
                                          subjectId: subj.id,
                                          readingMaterial: hubItem.readingNotes,
                                          strengths: hubItem.strengths,
                                          areasToImprove: hubItem.weaknesses,
                                          sourceLocation: 'hub',
                                        })
                                      }
                                      className="px-3.5 py-2 bg-[#F8FAFC] border border-slate-200 hover:border-[#059669] rounded-lg text-xs font-semibold text-[#0F172A] cursor-pointer whitespace-nowrap"
                                    >
                                      {practiceLoadingTopic === topic
                                        ? `Preparing ${topic}...`
                                        : `Learn & Practice ${topic}`}
                                    </button>
                                  ))}
                                </div>

                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    if (!draftTopic.trim()) return;
                                    void loadPracticeForTopic(
                                      subj.name,
                                      subj.grade,
                                      draftTopic.trim(),
                                      {
                                        subjectId: subj.id,
                                        readingMaterial: hubItem.readingNotes,
                                        strengths: hubItem.strengths,
                                        areasToImprove: hubItem.weaknesses,
                                        sourceLocation: 'hub',
                                      }
                                    );
                                  }}
                                  className="flex flex-wrap gap-2 pt-1"
                                >
                                  <input
                                    type="text"
                                    value={draftTopic}
                                    onChange={(e) =>
                                      setCustomPracticeTopic((prev) => ({
                                        ...prev,
                                        [subj.id]: e.target.value,
                                      }))
                                    }
                                    placeholder={`Any ${subj.name} topic (e.g. Division, Multiplication)...`}
                                    className="flex-1 min-w-[220px] px-3.5 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!draftTopic.trim() || Boolean(practiceLoadingTopic)}
                                    className="px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                                  >
                                    {practiceLoadingTopic === draftTopic.trim()
                                      ? 'Preparing...'
                                      : 'Start Lesson & Practice'}
                                  </button>
                                </form>
                              </div>

                              {extraPractice &&
                                extraPractice.sourceLocation === 'hub' &&
                                extraPractice.subjectId === subj.id &&
                                renderPracticeSession('hub')}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Recent Guided Sessions List */}
                      {sessions.length > 0 && (
                        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
                          <h3 className="font-display text-sm font-bold text-[#0F172A]">
                            Recent Worksheet Sessions
                          </h3>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            {sessions.slice(0, 6).map((s) => (
                              <div
                                key={s.id}
                                className="flex items-start justify-between gap-2 p-3.5 rounded-xl border border-slate-200 hover:border-[#059669] transition-colors bg-white"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveSession(s);
                                    setGuidedStep('results');
                                    setShowSessionReading(true);
                                    setEditingSessionReading(false);
                                    setExtraPractice(null);
                                    setDismissedExtraPracticePrompt(false);
                                    setConfirmDeleteAssignment(false);
                                    setLastRemovedQuestion(null);
                                    setSessionNotice(null);
                                  }}
                                  className="flex-1 min-w-0 text-left cursor-pointer"
                                >
                                  <p className="text-xs font-semibold text-[#0F172A] truncate">
                                    {s.title}
                                  </p>
                                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                    {s.subjectName} · {s.status} · {s.finalScore ?? s.initialScore ?? 0}/
                                    {s.maxScore}
                                  </p>
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingAssignment}
                                  onClick={() => void handleDeleteAssignmentSession(s.id)}
                                  title="Cancel and remove this assignment"
                                  aria-label={`Remove ${s.title}`}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (() => {
                    const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
                    const missedQuestions = activeSession.questions.filter((q) => !q.isCorrectInitial);
                    const currentView: 'answer' | 'results' | 'corrections' | 'final' =
                      activeSession.status === 'in_progress'
                        ? 'answer'
                        : activeSession.status === 'completed'
                        ? 'final'
                        : guidedStep === 'corrections'
                        ? 'corrections'
                        : 'results';

                    const initialPct = activeSession.maxScore
                      ? Math.round(((activeSession.initialScore || 0) / activeSession.maxScore) * 100)
                      : 0;
                    const finalPct = activeSession.maxScore
                      ? Math.round(((activeSession.finalScore || 0) / activeSession.maxScore) * 100)
                      : 0;

                    const sessionSubject = subjects.find((s) => s.id === activeSession.subjectId);
                    const effectiveReadingNotes = (
                      typeof activeSession.readingMaterial === 'string'
                        ? activeSession.readingMaterial
                        : sessionSubject?.readingNotes || ''
                    ).trim();
                    const effectiveExamples = Array.isArray(activeSession.readingExamples)
                      ? activeSession.readingExamples
                      : [];
                    const showReadingCard =
                      currentView === 'answer' ||
                      ((currentView === 'corrections' || currentView === 'final') &&
                        (Boolean(effectiveReadingNotes) || effectiveExamples.length > 0));

                    return (
                    /* Active Guided Worksheet Runner */
                    <div className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-6">
                      {/* Header + Step Progress */}
                      <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-1">
                            {activeSession.subjectName} · {activeSession.methodSummary}
                          </p>
                          <h2 className="font-display text-xl font-bold text-[#0F172A]">
                            {activeSession.title}
                          </h2>
                          <div className="flex flex-wrap items-center gap-2 mt-3 text-xs font-semibold">
                            {[
                              { id: 'answer', label: '1. Answer' },
                              { id: 'results', label: '2. First Score' },
                              { id: 'corrections', label: '3. Corrections' },
                              { id: 'final', label: '4. Final Score' },
                            ].map((st) => (
                              <span
                                key={st.id}
                                className={`px-2.5 py-1 rounded-md border ${
                                  currentView === st.id
                                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                    : 'bg-slate-50 text-slate-500 border-slate-200'
                                }`}
                              >
                                {st.label}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {confirmDeleteAssignment ? (
                            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200">
                              <span className="text-xs font-semibold text-rose-900 whitespace-nowrap">
                                Remove whole assignment?
                              </span>
                              <button
                                type="button"
                                disabled={deletingAssignment}
                                onClick={() => void handleDeleteAssignmentSession(activeSession.id)}
                                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                {deletingAssignment ? 'Removing...' : 'Yes, remove'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingAssignment}
                                onClick={() => setConfirmDeleteAssignment(false)}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium cursor-pointer whitespace-nowrap"
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteAssignment(true)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border border-rose-200 bg-rose-50/70 hover:bg-rose-100 text-rose-800 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="w-4 h-4" />
                              <span>Cancel assignment</span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setActiveSession(null);
                              setGuidedStep('results');
                              setShowSessionReading(true);
                              setEditingSessionReading(false);
                              setExtraPractice(null);
                              setSessionError(null);
                              setSessionNotice(null);
                              setConfirmDeleteAssignment(false);
                              setLastRemovedQuestion(null);
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <LogOut className="w-4 h-4" />
                            <span>End session</span>
                          </button>
                        </div>
                      </div>

                      {sessionNotice && (
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-medium text-emerald-900">
                          <span>{sessionNotice}</span>
                          {lastRemovedQuestion && lastRemovedQuestion.sessionId === activeSession.id && (
                            <button
                              type="button"
                              disabled={Boolean(removingQuestionId)}
                              onClick={() => void handleUndoRemovedQuestion()}
                              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-white border border-emerald-300 text-emerald-900 font-semibold hover:bg-emerald-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Undo remove</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Reading Notes & Worked Examples kept visible at top during Answer, Corrections, and Final Score */}
                      {showReadingCard && (
                        <div className="rounded-xl border border-amber-200 bg-[#FCFBF8] p-5 sm:p-6 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5">
                              <div className="w-8 h-8 rounded-lg bg-[#F5EBD0] text-[#15332A] flex items-center justify-center shrink-0 mt-0.5">
                                <BookOpen className="w-4 h-4" />
                              </div>
                              <div>
                                <h3 className="font-display text-base font-bold text-[#0F172A]">
                                  Reading Notes &amp; Examples
                                </h3>
                                <p className="text-xs text-slate-600">
                                  {currentView === 'corrections'
                                    ? 'Refer back to the passage, rules, or examples here while doing your corrections.'
                                    : currentView === 'final'
                                    ? 'Refer back to the passage, rules, or examples here while reviewing or retrying questions.'
                                    : 'Confirm rules, formulas, or examples here before answering below.'}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {currentView === 'answer' && !editingSessionReading && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSessionReadingDraft(effectiveReadingNotes);
                                    setEditingSessionReading(true);
                                    setShowSessionReading(true);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#059669] text-xs font-semibold text-[#0F172A] cursor-pointer whitespace-nowrap"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-[#059669]" />
                                  <span>
                                    {effectiveReadingNotes ? 'Edit reading notes' : 'Add reading notes'}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setShowSessionReading((v) => !v)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                              >
                                {showSessionReading ? (
                                  <>
                                    <ChevronUp className="w-3.5 h-3.5" />
                                    <span>Hide</span>
                                  </>
                                ) : (
                                  <>
                                    <ChevronDown className="w-3.5 h-3.5" />
                                    <span>Show</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </div>

                          {(showSessionReading || (currentView === 'answer' && editingSessionReading)) && (
                            <div className="space-y-4 pt-1 border-t border-amber-200/70">
                              {currentView === 'answer' && editingSessionReading ? (
                                <div className="space-y-3 pt-2">
                                  <textarea
                                    rows={4}
                                    value={sessionReadingDraft}
                                    onChange={(e) => setSessionReadingDraft(e.target.value)}
                                    placeholder="Type or edit the rules, vocabulary, or examples from your textbook..."
                                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-[#059669]"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={savingSessionReading}
                                      onClick={() => void handleSaveSessionReadingNotes()}
                                      className="px-4 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      {savingSessionReading ? 'Saving...' : 'Save Notes'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingSessionReading}
                                      onClick={() => setEditingSessionReading(false)}
                                      className="px-3.5 py-2 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : effectiveReadingNotes ? (
                                <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 max-h-[420px] overflow-y-auto">
                                  <p className="text-sm sm:text-base text-[#0F172A] leading-relaxed whitespace-pre-wrap">
                                    {effectiveReadingNotes}
                                  </p>
                                </div>
                              ) : (
                                <p className="text-xs text-slate-600 pt-1">
                                  No reading notes attached yet. Click &ldquo;Add reading notes&rdquo; above to keep class rules or notes handy while you work.
                                </p>
                              )}

                              {effectiveExamples.length > 0 && (
                                <div className="space-y-2.5">
                                  <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
                                    Worked Examples
                                  </p>
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                                    {effectiveExamples.slice(0, 4).map((ex, eIdx) => {
                                      const exVisual = (ex.visualLayout || '').replace(/^\n+|\s+$/g, '');
                                      return (
                                        <div
                                          key={eIdx}
                                          className="bg-white border border-slate-200 rounded-xl p-4 space-y-2"
                                        >
                                          <p className="text-sm sm:text-base font-bold text-[#0F172A]">
                                            Example {eIdx + 1}: {ex.problem}
                                          </p>
                                          {exVisual && (
                                            <pre className="bg-[#F8FAFC] border border-slate-300 rounded-lg px-3.5 py-2.5 font-mono text-sm sm:text-base leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto">
                                              {exVisual}
                                            </pre>
                                          )}
                                          {Array.isArray(ex.solutionSteps) &&
                                            ex.solutionSteps.map((st, stIdx) => (
                                              <p
                                                key={stIdx}
                                                className="text-sm text-slate-700 leading-relaxed"
                                              >
                                                {st}
                                              </p>
                                            ))}
                                          {ex.finalAnswer && (
                                            <p className="text-sm font-bold text-blue-700 pt-0.5">
                                              Answer: {ex.finalAnswer}
                                            </p>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* PAGE 1: ANSWER QUESTIONS */}
                      {currentView === 'answer' && (
                        <div className="space-y-5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                            <span>
                              Showing {activeSession.questions.length}{' '}
                              {activeSession.questions.length === 1 ? 'question' : 'questions'} ·{' '}
                              {activeSession.maxScore}{' '}
                              {activeSession.maxScore === 1 ? 'mark' : 'marks'} total
                            </span>
                            <span>
                              Not for today? Click <strong>Remove</strong> on any question to skip it.
                            </span>
                          </div>
                          {activeSession.questions.map((q, idx) => {
                            const isMatchQuestion = q.prompt.toLowerCase().includes('match');
                            const badgeLabel = isMatchQuestion ? `Match ${idx + 1}` : `Question ${idx + 1}`;

                            return (
                              <div
                                key={q.id}
                                className="p-5 sm:p-6 rounded-xl border border-slate-200 bg-white space-y-4"
                              >
                                <div className="flex items-start justify-between gap-4">
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                                      {badgeLabel}
                                    </span>
                                    <p className="text-base font-medium text-[#0F172A] leading-snug">
                                      {q.prompt}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2.5 shrink-0">
                                    <span className="text-xs font-medium text-slate-500 tabular-nums">
                                      {q.points === 1 ? '1 mark' : `${q.points} marks`}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={removingQuestionId === q.id || markingSession}
                                      onClick={() => void handleRemoveQuestionFromSession(q.id)}
                                      title="Not due today — remove this question"
                                      aria-label={`Remove ${badgeLabel}`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      <span>{removingQuestionId === q.id ? 'Removing...' : 'Remove'}</span>
                                    </button>
                                  </div>
                                </div>

                                {q.questionType === 'mcq' && q.options && q.options.length > 0 ? (
                                  <div className="space-y-2.5">
                                    <p className="text-xs font-medium text-slate-500">Your answer</p>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                      {q.options.map((opt, optIdx) => {
                                        const selected = q.studentAnswer === opt;
                                        return (
                                          <button
                                            key={`${opt}_${optIdx}`}
                                            type="button"
                                            onClick={() => {
                                              const nextQs = activeSession.questions.map((item) =>
                                                item.id === q.id ? { ...item, studentAnswer: opt } : item
                                              );
                                              setActiveSession({ ...activeSession, questions: nextQs });
                                            }}
                                            className={`flex items-center gap-3 text-left px-4 py-3 text-sm rounded-xl border transition-colors cursor-pointer ${
                                              selected
                                                ? 'border-[#059669] bg-emerald-50 text-[#065F46] font-semibold'
                                                : 'border-slate-200 bg-[#FAF9F5] text-[#0F172A] hover:border-slate-300'
                                            }`}
                                          >
                                            <span
                                              className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                                                selected
                                                  ? 'bg-[#059669] text-white'
                                                  : 'bg-amber-100/80 text-amber-900'
                                              }`}
                                            >
                                              {optionLetters[optIdx] || optIdx + 1}
                                            </span>
                                            <span>{opt}</span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-1.5">
                                    <p className="text-xs font-medium text-slate-500">Your answer</p>
                                    <input
                                      type="text"
                                      value={q.studentAnswer || ''}
                                      onChange={(e) => {
                                        const nextQs = activeSession.questions.map((item) =>
                                          item.id === q.id
                                            ? { ...item, studentAnswer: e.target.value }
                                            : item
                                        );
                                        setActiveSession({ ...activeSession, questions: nextQs });
                                      }}
                                      placeholder="Type your answer..."
                                      className="w-full px-4 py-3 text-sm bg-[#FAF9F5] border border-slate-200 rounded-xl focus:outline-none focus:border-[#059669]"
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* PAGE 2: FIRST SCORE SUMMARY PAGE */}
                      {currentView === 'results' && (
                        <div className="space-y-6">
                          <div className="p-6 rounded-xl bg-[#F8FAFC] border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                            <div>
                              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                Your First Try Score
                              </p>
                              <div className="flex items-baseline gap-3 mt-1">
                                <span className="font-display text-3xl sm:text-4xl font-bold text-[#0F172A] tabular-nums">
                                  {activeSession.initialScore ?? 0} / {activeSession.maxScore}
                                </span>
                                <span className="text-lg font-bold text-blue-700 tabular-nums">
                                  ({initialPct}%)
                                </span>
                              </div>
                              <p className="text-sm text-slate-600 mt-1">
                                You got {activeSession.questions.length - missedQuestions.length} right and have{' '}
                                {missedQuestions.length} to fix on the Corrections page.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setShowSessionReading(true);
                                setGuidedStep('corrections');
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="px-5 py-3 bg-[#0F172A] text-white text-sm font-semibold rounded-xl hover:bg-slate-800 cursor-pointer"
                            >
                              Go to Corrections Page ({missedQuestions.length}) →
                            </button>
                          </div>

                          <div className="space-y-3">
                            {activeSession.questions.map((q, idx) => {
                              const isMatchQuestion = q.prompt.toLowerCase().includes('match');
                              const badgeLabel = isMatchQuestion ? `Match ${idx + 1}` : `Question ${idx + 1}`;

                              return (
                                <div
                                  key={q.id}
                                  className="p-5 rounded-xl border border-slate-200 bg-white space-y-3"
                                >
                                  <div className="flex items-start justify-between gap-4">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                      <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                                        {badgeLabel}
                                      </span>
                                      <p className="text-base font-medium text-[#0F172A] leading-snug">
                                        {q.prompt}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-2.5 shrink-0">
                                      <span className="text-xs font-medium text-slate-500 tabular-nums">
                                        {q.isCorrectInitial ? `${q.points}/${q.points}` : `0/${q.points}`}
                                      </span>
                                      {activeSession.status !== 'completed' && (
                                        <button
                                          type="button"
                                          disabled={removingQuestionId === q.id || markingSession}
                                          onClick={() => void handleRemoveQuestionFromSession(q.id)}
                                          title="Not due today — remove this question"
                                          aria-label={`Remove ${badgeLabel}`}
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                          <span>{removingQuestionId === q.id ? 'Removing...' : 'Remove'}</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <p className="text-sm text-slate-600">
                                    Your answer:{' '}
                                    <span className="font-semibold text-[#0F172A]">
                                      {q.studentAnswer || '(blank)'}
                                    </span>
                                  </p>

                                  {q.isCorrectInitial ? (
                                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-800">
                                      <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                                      <span>Well done! {q.feedback || 'Correct choice!'}</span>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-800">
                                      <span>
                                        {q.feedback &&
                                        q.feedback !== 'Not quite right — review the walkthrough below.' &&
                                        q.feedback !== 'Check your calculation steps below.' &&
                                        q.feedback !== 'Check your answer using the walkthrough below.' &&
                                        q.feedback !== 'Review the method steps below and try again.'
                                          ? q.feedback
                                          : 'Needs a second try — helpful hints are ready on the Corrections page!'}
                                      </span>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* PAGE 3: DEDICATED CORRECTIONS PAGE (ONLY MISSED QUESTIONS + BIGGER HINT FONT) */}
                      {currentView === 'corrections' && (
                        <div className="space-y-6">
                          <div className="p-5 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-4">
                            <div>
                              <h3 className="font-display text-lg font-bold text-[#0F172A]">
                                Corrections Page ({missedQuestions.length} to fix)
                              </h3>
                              <p className="text-sm text-slate-700 mt-0.5">
                                Read the easy hints and examples, then pick or type your second try!
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setGuidedStep('results');
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              ← Back to Score
                            </button>
                          </div>

                          <div className="space-y-6">
                            {activeSession.questions.map((q, idx) => {
                              if (q.isCorrectInitial) return null;
                              const isMatchQuestion = q.prompt.toLowerCase().includes('match');
                              const badgeLabel = isMatchQuestion ? `Match ${idx + 1}` : `Question ${idx + 1}`;

                              return (
                                <div
                                  key={q.id}
                                  className="p-6 rounded-xl border border-slate-200 bg-white space-y-5"
                                >
                                  <div className="flex items-start justify-between gap-4">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                      <span className="px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 shrink-0">
                                        {badgeLabel}
                                      </span>
                                      <p className="text-lg font-semibold text-[#0F172A] leading-snug">
                                        {q.prompt}
                                      </p>
                                    </div>
                                    <span className="text-xs font-medium text-slate-500 shrink-0 tabular-nums pt-1">
                                      {q.points === 1 ? '1 mark' : `${q.points} marks`}
                                    </span>
                                  </div>

                                  <p className="text-sm text-slate-600">
                                    Your first try:{' '}
                                    <span className="font-semibold text-rose-700">
                                      {q.studentAnswer || '(no answer)'}
                                    </span>
                                  </p>

                                  {q.feedback &&
                                    q.feedback !== 'Not quite right — review the walkthrough below.' &&
                                    q.feedback !== 'Check your calculation steps below.' &&
                                    q.feedback !== 'Check your answer using the walkthrough below.' &&
                                    q.feedback !== 'Review the method steps below and try again.' &&
                                    q.feedback !== 'No answer entered yet.' && (
                                      <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-sm sm:text-base font-semibold text-rose-900">
                                        {q.feedback}
                                      </div>
                                    )}

                                  {q.guide && (() => {
                                    const setupBoard = (
                                      q.guide.setupVisual ||
                                      q.guide.steps.find((s) => s.startsWith('BOARD:'))?.slice(6) ||
                                      ''
                                    ).replace(/^\n+|\s+$/g, '');
                                    const hintSteps = q.guide.steps.filter((s) => !s.startsWith('BOARD:'));

                                    return (
                                      <div className="bg-[#FAF9F5] border border-amber-200 rounded-xl p-5 sm:p-6 space-y-5">
                                        <div className="flex items-center justify-between">
                                          <h4 className="font-display text-lg sm:text-xl font-bold text-[#0F172A]">
                                            Helpful Hints Step-by-Step
                                          </h4>
                                          {q.guideFromCache && (
                                            <span className="text-xs font-medium text-[#059669]">
                                              Saved guide
                                            </span>
                                          )}
                                        </div>

                                        {setupBoard && (
                                          <div className="space-y-1.5">
                                            <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-slate-600">
                                              Line it up like this:
                                            </p>
                                            <pre className="bg-white border-2 border-slate-300 rounded-xl px-5 py-3.5 font-mono text-base sm:text-lg leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto inline-block max-w-full">
                                              {setupBoard}
                                            </pre>
                                          </div>
                                        )}

                                        <ol className="list-decimal list-inside space-y-3 text-lg sm:text-xl leading-relaxed font-medium text-[#0F172A]">
                                          {hintSteps.map((step, sIdx) => (
                                            <li key={sIdx}>{step}</li>
                                          ))}
                                        </ol>

                                        <div className="border-t border-amber-200/80 pt-5">
                                          <p className="text-sm sm:text-base font-bold text-slate-700 mb-3">
                                            Two Easy Examples
                                          </p>
                                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                            {q.guide.workedExamples.slice(0, 2).map((ex, eIdx) => {
                                              const exVisual = (ex.visualLayout || '').replace(/^\n+|\s+$/g, '');
                                              return (
                                                <div
                                                  key={eIdx}
                                                  className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
                                                >
                                                  <p className="text-sm sm:text-base font-bold text-[#0F172A]">
                                                    Example {eIdx + 1}: {ex.problem}
                                                  </p>
                                                  {exVisual && (
                                                    <pre className="bg-[#F8FAFC] border border-slate-300 rounded-lg px-4 py-3 font-mono text-base sm:text-lg leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto">
                                                      {exVisual}
                                                    </pre>
                                                  )}
                                                  {ex.solutionSteps.map((st, stIdx) => (
                                                    <p key={stIdx} className="text-sm sm:text-base text-slate-700 leading-relaxed">
                                                      {st}
                                                    </p>
                                                  ))}
                                                  <p className="text-sm sm:text-base font-bold text-blue-700 pt-1">
                                                    Answer: {ex.finalAnswer}
                                                  </p>
                                                </div>
                                              );
                                            })}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })()}

                                  {/* Repeat the question below the examples so the learner doesn't have to scroll back up */}
                                  <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                                        {badgeLabel} — Read again before answering
                                      </span>
                                      <span className="text-xs text-slate-500">
                                        1st try:{' '}
                                        <span className="font-semibold text-rose-700">
                                          {q.studentAnswer || '(no answer)'}
                                        </span>
                                      </span>
                                    </div>
                                    <p className="text-lg sm:text-xl font-semibold text-[#0F172A] leading-snug">
                                      {q.prompt}
                                    </p>
                                  </div>

                                  {/* Correction Answer Selection */}
                                  <div className="pt-1 space-y-2.5">
                                    <label className="block text-sm sm:text-base font-bold text-[#0F172A]">
                                      Your second try for {badgeLabel}:
                                    </label>
                                    {q.questionType === 'mcq' && q.options && q.options.length > 0 ? (
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        {q.options.map((opt, optIdx) => {
                                          const picked = q.correctionAnswer === opt;
                                          return (
                                            <button
                                              key={`corr_${opt}_${optIdx}`}
                                              type="button"
                                              onClick={() => {
                                                const nextQs = activeSession.questions.map((item) =>
                                                  item.id === q.id
                                                    ? { ...item, correctionAnswer: opt }
                                                    : item
                                                );
                                                setActiveSession({
                                                  ...activeSession,
                                                  questions: nextQs,
                                                });
                                              }}
                                              className={`flex items-center gap-3 text-left px-4 py-3 text-sm sm:text-base rounded-xl border transition-colors cursor-pointer ${
                                                picked
                                                  ? 'border-[#059669] bg-emerald-50 text-[#065F46] font-semibold'
                                                  : 'border-slate-200 bg-[#FAF9F5] text-[#0F172A] hover:border-slate-300'
                                              }`}
                                            >
                                              <span
                                                className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                                                  picked
                                                    ? 'bg-[#059669] text-white'
                                                    : 'bg-amber-100/80 text-amber-900'
                                                }`}
                                              >
                                                {optionLetters[optIdx] || optIdx + 1}
                                              </span>
                                              <span>{opt}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    ) : (
                                      <input
                                        type="text"
                                        value={q.correctionAnswer || ''}
                                        onChange={(e) => {
                                          const nextQs = activeSession.questions.map((item) =>
                                            item.id === q.id
                                              ? { ...item, correctionAnswer: e.target.value }
                                              : item
                                          );
                                          setActiveSession({
                                            ...activeSession,
                                            questions: nextQs,
                                          });
                                        }}
                                        placeholder="Type your second try..."
                                        className="w-full px-4 py-3 text-base bg-[#FAF9F5] border border-slate-300 rounded-xl focus:outline-none focus:border-[#059669]"
                                      />
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* PAGE 4: FINAL SCORE PAGE */}
                      {currentView === 'final' && (() => {
                        const firstTryRightCount = activeSession.questions.filter(
                          (q) => q.isCorrectInitial
                        ).length;
                        const fixedInCorrectionsCount = activeSession.questions.filter(
                          (q) => !q.isCorrectInitial && q.isCorrectFinal
                        ).length;
                        const teacherRemark = getTeacherRemark(finalPct, fixedInCorrectionsCount);

                        return (
                        <div className="space-y-6">
                          <div className="p-6 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center justify-between gap-5">
                            <div className="space-y-1.5">
                              <p className="text-xs font-bold uppercase tracking-wide text-blue-800">
                                Whole Assignment Final Score
                              </p>
                              <div className="flex flex-wrap items-baseline gap-3">
                                <span className="font-display text-3xl sm:text-4xl font-bold text-[#0F172A] tabular-nums">
                                  {activeSession.finalScore ?? 0} / {activeSession.maxScore}
                                </span>
                                <span className="text-lg font-bold text-blue-700 tabular-nums">
                                  ({finalPct}%)
                                </span>
                              </div>
                              <p className="text-sm text-slate-700">
                                1st try: {activeSession.initialScore ?? 0}/{activeSession.maxScore} (
                                {initialPct}%) · {firstTryRightCount} right first time ·{' '}
                                {fixedInCorrectionsCount} fixed in corrections
                              </p>
                              <p className="text-sm font-semibold text-rose-800 pt-0.5">
                                Teacher Remark: {teacherRemark}
                              </p>
                            </div>

                            <div className="flex flex-col items-start sm:items-end gap-2">
                              <button
                                type="button"
                                onClick={() => downloadTeacherMarkedPdf(activeSession, learner)}
                                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#0F172A] hover:bg-slate-800 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
                              >
                                <Download className="w-4 h-4" />
                                <span>Download Marked PDF</span>
                              </button>
                              <span className="text-xs font-medium text-slate-600">
                                Includes ticks, crosses, corrections &amp; teacher score stamp
                              </span>
                            </div>
                          </div>

                          <div className="space-y-3">
                            {activeSession.questions.map((q, idx) => {
                              const isMatchQuestion = q.prompt.toLowerCase().includes('match');
                              const badgeLabel = isMatchQuestion ? `Match ${idx + 1}` : `Question ${idx + 1}`;

                              return (
                                <div
                                  key={q.id}
                                  className="p-5 rounded-xl border border-slate-200 bg-white space-y-2.5"
                                >
                                  <div className="flex items-start justify-between gap-4">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                      <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                                        {badgeLabel}
                                      </span>
                                      <p className="text-base font-medium text-[#0F172A] leading-snug">
                                        {q.prompt}
                                      </p>
                                    </div>
                                    <span
                                      className={`text-sm font-bold shrink-0 tabular-nums ${
                                        q.isCorrectFinal ? 'text-emerald-700' : 'text-rose-700'
                                      }`}
                                    >
                                      {q.isCorrectFinal ? `✓ ${q.points}/${q.points}` : `✗ 0/${q.points}`}
                                    </span>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600">
                                    <span>
                                      1st try:{' '}
                                      <span className="font-semibold text-[#0F172A]">
                                        {q.studentAnswer || '(blank)'}
                                      </span>
                                    </span>
                                    {!q.isCorrectInitial && (
                                      <span>
                                        Correction:{' '}
                                        <span className="font-semibold text-[#0F172A]">
                                          {q.correctionAnswer || '(blank)'}
                                        </span>
                                      </span>
                                    )}
                                    {q.rescueAnswer && (
                                      <span>
                                        Choice pick:{' '}
                                        <span
                                          className={`font-semibold ${
                                            q.isCorrectFinal ? 'text-emerald-700' : 'text-rose-700'
                                          }`}
                                        >
                                          {q.rescueAnswer}
                                        </span>
                                      </span>
                                    )}
                                  </div>

                                  {q.isCorrectInitial ? (
                                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-800">
                                      <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                                      <span>Well done! {q.feedback || 'Correct choice!'}</span>
                                    </div>
                                  ) : q.isCorrectFinal ? (
                                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-sm font-semibold text-emerald-800">
                                      <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                                      <span>
                                        {q.rescueMarked
                                          ? q.feedback || 'Spot on! Marked right on the spot.'
                                          : `Fixed on your second try! ${q.feedback || ''}`}
                                      </span>
                                    </div>
                                  ) : (
                                    <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-800">
                                      <span>
                                        {q.feedback &&
                                        q.feedback !== 'Not quite right — review the walkthrough below.' &&
                                        q.feedback !== 'Check your calculation steps below.' &&
                                        q.feedback !== 'Check your answer using the walkthrough below.' &&
                                        q.feedback !== 'Review the method steps below and try again.' &&
                                        q.feedback !== 'Still off — review the worked examples and try a practice drill.'
                                          ? q.feedback
                                          : 'Choose the best answer below — it will be marked on the spot!'}
                                      </span>
                                    </div>
                                  )}

                                  {/* Multiple-Choice Rescue & On-the-Spot Marking when missed on 2nd try */}
                                  {!q.isCorrectInitial && (!q.isCorrectFinal || q.rescueMarked) && (
                                    <div className="mt-2 p-4 rounded-xl bg-[#FCFBF8] border border-amber-200 space-y-3">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-xs sm:text-sm font-bold text-[#0F172A]">
                                          {q.rescueMarked
                                            ? q.isCorrectFinal
                                              ? 'Marked on the spot — great pick!'
                                              : 'Marked on the spot — review the highlighted right answer:'
                                            : 'Pick the best answer below (marked on the spot):'}
                                        </p>
                                      </div>

                                      {Array.isArray(q.rescueOptions) && q.rescueOptions.length >= 2 ? (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                          {q.rescueOptions.map((opt, optIdx) => {
                                            const expectedOpt = (
                                              q.rescueCorrectOption ||
                                              q.correctAnswer ||
                                              ''
                                            ).trim();
                                            const isChosen = q.rescueAnswer === opt;
                                            const isRightOption =
                                              opt.trim().toLowerCase() ===
                                              expectedOpt.toLowerCase();

                                            let btnStyle =
                                              'border-slate-200 bg-white text-[#0F172A] hover:border-[#059669] hover:bg-emerald-50/40 cursor-pointer';
                                            let badgeStyle = 'bg-amber-100/80 text-amber-900';

                                            if (q.rescueMarked) {
                                              if (isRightOption) {
                                                btnStyle =
                                                  'border-emerald-500 bg-emerald-50 text-emerald-900 font-semibold cursor-default';
                                                badgeStyle = 'bg-emerald-600 text-white';
                                              } else if (isChosen) {
                                                btnStyle =
                                                  'border-rose-400 bg-rose-50 text-rose-900 font-semibold cursor-default';
                                                badgeStyle = 'bg-rose-600 text-white';
                                              } else {
                                                btnStyle =
                                                  'border-slate-200 bg-slate-50 text-slate-400 cursor-default';
                                                badgeStyle = 'bg-slate-200 text-slate-500';
                                              }
                                            }

                                            return (
                                              <button
                                                key={`rescue_${q.id}_${optIdx}`}
                                                type="button"
                                                disabled={Boolean(q.rescueMarked)}
                                                onClick={() =>
                                                  void handleSelectRescueOption(q.id, opt)
                                                }
                                                className={`flex items-center justify-between gap-3 text-left px-3.5 py-3 text-sm sm:text-base rounded-xl border transition-colors ${btnStyle}`}
                                              >
                                                <span className="flex items-center gap-3 min-w-0">
                                                  <span
                                                    className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${badgeStyle}`}
                                                  >
                                                    {optionLetters[optIdx] || optIdx + 1}
                                                  </span>
                                                  <span className="leading-snug">{opt}</span>
                                                </span>
                                                {q.rescueMarked && isRightOption && (
                                                  <span className="text-xs font-bold text-emerald-700 shrink-0 whitespace-nowrap">
                                                    ✓ Correct
                                                  </span>
                                                )}
                                                {q.rescueMarked && isChosen && !isRightOption && (
                                                  <span className="text-xs font-bold text-rose-700 shrink-0 whitespace-nowrap">
                                                    ✗ Your pick
                                                  </span>
                                                )}
                                              </button>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={Boolean(loadingRescueIds[q.id])}
                                          onClick={() => void handleFetchRescueOptions(q.id)}
                                          className="px-4 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-60"
                                        >
                                          {loadingRescueIds[q.id]
                                            ? 'Loading multiple choices...'
                                            : 'Show multiple-choice answers'}
                                        </button>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                        );
                      })()}

                      {sessionError && (
                        <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {sessionError}
                        </p>
                      )}

                      {(currentView !== 'final' || !extraPractice) && (
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSession(null);
                              setGuidedStep('results');
                              setExtraPractice(null);
                              setSessionError(null);
                              setSessionNotice(null);
                              setConfirmDeleteAssignment(false);
                              setLastRemovedQuestion(null);
                            }}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer"
                          >
                            <LogOut className="w-4 h-4" />
                            <span>End session</span>
                          </button>

                          <div className="flex flex-wrap items-center gap-3">
                            {currentView === 'answer' && (
                              <button
                                type="button"
                                disabled={markingSession}
                                onClick={handleMarkGuidedSession}
                                className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                              >
                                {markingSession ? 'Marking Worksheet...' : 'Submit Answers for Marking'}
                              </button>
                            )}
                            {currentView === 'results' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setShowSessionReading(true);
                                  setGuidedStep('corrections');
                                  window.scrollTo({ top: 0, behavior: 'smooth' });
                                }}
                                className="px-5 py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
                              >
                                Continue to Corrections Page ({missedQuestions.length}) →
                              </button>
                            )}
                            {currentView === 'corrections' && (
                              <button
                                type="button"
                                disabled={markingSession}
                                onClick={handleMarkCorrections}
                                className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                              >
                                {markingSession ? 'Checking Corrections...' : 'Submit Corrections & See Final Score →'}
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Ask Learner Before Generating Extra Learning Questions */}
                      {activeSession.status === 'completed' && !extraPractice && (
                        !dismissedExtraPracticePrompt ? (
                          <div className="p-5 sm:p-6 rounded-xl bg-[#FCFBF8] border border-emerald-200 flex flex-wrap items-center justify-between gap-4">
                            <div className="space-y-1">
                              <h3 className="font-display text-base sm:text-lg font-bold text-[#0F172A]">
                                Would you like extra learning questions?
                              </h3>
                              <p className="text-sm text-slate-600">
                                Practice{' '}
                                <span className="font-semibold text-[#0F172A]">
                                  {activeSession.questions.find((q) => !q.isCorrectFinal)?.topic ||
                                    activeSession.questions.find((q) => !q.isCorrectInitial)?.topic ||
                                    activeSession.questions[0]?.topic ||
                                    activeSession.subjectName}
                                </span>{' '}
                                with a quick set of extra questions tailored to your lesson.
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                              <button
                                type="button"
                                disabled={loadingSessionExtraPractice}
                                onClick={() => void handleGenerateSessionExtraPractice()}
                                className="px-5 py-2.5 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-sm font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                              >
                                {loadingSessionExtraPractice
                                  ? 'Generating Extra Questions...'
                                  : 'Yes, Generate Extra Questions'}
                              </button>
                              <button
                                type="button"
                                disabled={loadingSessionExtraPractice}
                                onClick={() => setDismissedExtraPracticePrompt(true)}
                                className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm font-medium cursor-pointer whitespace-nowrap"
                              >
                                No thanks
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-600">
                            <span>Finished for now! Want extra practice questions later?</span>
                            <button
                              type="button"
                              disabled={loadingSessionExtraPractice}
                              onClick={() => {
                                setDismissedExtraPracticePrompt(false);
                                void handleGenerateSessionExtraPractice();
                              }}
                              className="font-semibold text-[#059669] hover:underline cursor-pointer whitespace-nowrap"
                            >
                              {loadingSessionExtraPractice
                                ? 'Generating...'
                                : 'Generate extra questions'}
                            </button>
                          </div>
                        )
                      )}

                      {/* Extra Practice Shown Only When Learner Opts In */}
                      {activeSession.status === 'completed' &&
                        extraPractice &&
                        renderPracticeSession('embedded')}
                    </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {/* SECTION 2: SUBJECTS & PAST MARKED UPLOADS */}
          {section === 'subjects' && (
            <div className="space-y-8">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                  Subjects &amp; Past Marked Work
                </h1>
                <p className="text-sm text-slate-600">
                  Add subjects and upload past marked homework, exams, and assignments to build
                  personalized insights.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Add Subject */}
                <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">Your Subjects</h2>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void addSubjectByName(newSubjectName);
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="text"
                      value={newSubjectName}
                      onChange={(e) => setNewSubjectName(e.target.value)}
                      placeholder="e.g. Mathematics"
                      className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                    />
                    <button
                      type="submit"
                      disabled={addingSubject || !newSubjectName.trim()}
                      className="px-3.5 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </form>

                  <div className="space-y-2 pt-2">
                    {subjects.length === 0 ? (
                      <p className="text-xs text-slate-500">No subjects added yet.</p>
                    ) : (
                      subjects.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setSelectedSubjectId(s.id)}
                          className={`w-full text-left px-3.5 py-2.5 rounded-lg border text-sm font-medium flex items-center justify-between cursor-pointer ${
                            activeSubject?.id === s.id
                              ? 'border-[#059669] bg-emerald-50 text-[#065F46]'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span>{s.name}</span>
                          <span className="text-xs text-slate-500">{s.grade}</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {/* Upload Marked Past Work */}
                <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    Upload Marked Homework, Exam, or Assignment
                  </h2>
                  <form onSubmit={handleUploadPastWork} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Title
                        </label>
                        <input
                          type="text"
                          value={pastWorkTitle}
                          onChange={(e) => setPastWorkTitle(e.target.value)}
                          placeholder="Term 1 Fractions Quiz"
                          className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Work Type
                        </label>
                        <select
                          value={pastWorkType}
                          onChange={(e) =>
                            setPastWorkType(
                              e.target.value as 'homework' | 'exam' | 'assignment'
                            )
                          }
                          className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                        >
                          <option value="homework">Marked Homework</option>
                          <option value="exam">Marked Exam</option>
                          <option value="assignment">Marked Assignment</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex-1 flex items-center justify-between px-4 py-3 border border-dashed border-slate-300 rounded-lg bg-[#F8FAFC] hover:border-[#059669] cursor-pointer">
                        <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 truncate">
                          <Upload className="w-4 h-4 text-[#059669] shrink-0" />
                          {pastWorkImage
                            ? pastWorkImage.mimeType === 'application/pdf'
                              ? `${pastWorkImage.fileName || 'PDF'} ready (${pastWorkImage.originalKb} KB)`
                              : `${pastWorkImage.fileName || 'Photo'} compressed (${pastWorkImage.originalKb} KB -> ${pastWorkImage.compressedKb} KB)`
                            : 'Upload photo or PDF of marked paper (optional)'}
                        </span>
                        <input
                          type="file"
                          accept="image/*,.pdf,.txt"
                          className="hidden"
                          onChange={(e) => {
                            const picked = Array.from(e.target.files || []);
                            e.target.value = '';
                            void handleFilesSelect(picked, 'pastWork');
                          }}
                        />
                      </label>
                      {pastWorkImage && (
                        <button
                          type="button"
                          onClick={() => setPastWorkImage(null)}
                          className="px-3 py-3 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
                        >
                          Clear
                        </button>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Teacher Score &amp; Marked Notes
                      </label>
                      <textarea
                        rows={3}
                        value={pastWorkNotes}
                        onChange={(e) => setPastWorkNotes(e.target.value)}
                        placeholder="e.g. Scored 14/20. Got all multiplication right, missed carrying in 3-digit addition and word problems."
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>

                    {pastWorkError && (
                      <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                        {pastWorkError}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={analyzingPastWork}
                      className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                    >
                      {analyzingPastWork ? 'Extracting Insights...' : 'Upload & Extract Insights'}
                    </button>
                  </form>

                  {/* Uploaded Past Works List */}
                  <div className="border-t border-slate-200 pt-5 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-500">Uploaded Records</h3>
                    {pastWorks.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No marked papers uploaded yet for {learner.name}.
                      </p>
                    ) : (
                      pastWorks.map((w) => (
                        <div
                          key={w.id}
                          className="p-4 rounded-lg border border-slate-200 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-[#0F172A]">
                              {w.title} · {w.subjectName}
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5">
                              Strengths: {(w.strengths || []).join(', ') || 'Analyzed'}
                            </p>
                          </div>
                          <span className="font-mono text-sm font-bold text-[#059669] tabular-nums shrink-0">
                            {w.score} / {w.maxScore}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION 3: INSIGHTS & PRACTICE TASKS */}
          {section === 'insights' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                  Subject Insights &amp; Practice Tasks
                </h1>
                <p className="text-sm text-slate-600">
                  Strengths and areas to improve calculated from uploaded marked work, homework
                  sessions, and exams. Shared with parents, tutors, and teachers.
                </p>
              </div>

              {subjectInsights.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                  <Lightbulb className="w-8 h-8 text-[#059669] mx-auto mb-3" />
                  <p className="text-sm font-semibold text-[#0F172A] mb-1">
                    Add a subject and upload past work to unlock insights
                  </p>
                  <button
                    type="button"
                    onClick={() => setSection('subjects')}
                    className="mt-3 px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Go to Subjects
                  </button>
                </div>
              ) : (
                <div className="space-y-5">
                  {subjectInsights.map((item) => (
                    <div
                      key={item.subject.id}
                      className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                        <div>
                          <h2 className="font-display text-lg font-bold text-[#0F172A]">
                            {item.subject.name}
                          </h2>
                          <p className="text-xs text-slate-500">
                            {item.subject.grade} · {item.workCount} evaluated items
                          </p>
                        </div>
                        <span className="font-mono text-lg font-bold text-[#059669] tabular-nums">
                          {item.avgPercent !== null ? `${item.avgPercent}% avg` : 'No scores yet'}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                          <p className="text-xs font-semibold text-slate-500 mb-2">Strengths</p>
                          {item.strengths.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              Upload marked work or take an exam to identify strengths.
                            </p>
                          ) : (
                            <ul className="space-y-1.5 text-sm text-slate-700">
                              {item.strengths.map((s) => (
                                <li key={s} className="flex items-start gap-2">
                                  <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                                  <span>{s}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>

                        <div>
                          <p className="text-xs font-semibold text-slate-500 mb-2">
                            Areas to Improve
                          </p>
                          {item.weaknesses.length === 0 ? (
                            <p className="text-xs text-slate-500">
                              No weak areas flagged yet.
                            </p>
                          ) : (
                            <ul className="space-y-1.5 text-sm text-slate-700">
                              {item.weaknesses.map((w) => (
                                <li key={w}>• {w}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>

                      {/* Suggested Practice Tasks & Subject Actions */}
                      <div className="pt-4 border-t border-slate-200 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-500">
                            Learn &amp; Practice (Mirrors saved reading materials)
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={generatingExam}
                              onClick={() => void generateExamForSubject(item.subject)}
                              className="text-xs font-semibold text-[#0F172A] hover:underline cursor-pointer"
                            >
                              Generate Combined Exam
                            </button>
                            <span className="text-slate-300">·</span>
                            <button
                              type="button"
                              onClick={() => {
                                setTutorFilter(item.subject.name);
                                setSection('tutors');
                              }}
                              className="text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
                            >
                              Hire {item.subject.name} Tutor
                            </button>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(item.suggestedTopics.length > 0
                            ? item.suggestedTopics
                            : item.subject.name.toLowerCase().includes('math')
                            ? ['Division', 'Multiplication', 'Fractions']
                            : ['Comprehension', 'Vocabulary', 'Core Concepts']
                          ).map((topic) => (
                            <button
                              key={topic}
                              type="button"
                              disabled={practiceLoadingTopic === topic}
                              onClick={() =>
                                loadPracticeForTopic(
                                  item.subject.name,
                                  item.subject.grade,
                                  topic,
                                  {
                                    subjectId: item.subject.id,
                                    readingMaterial: item.readingNotes,
                                    strengths: item.strengths,
                                    areasToImprove: item.weaknesses,
                                    sourceLocation: 'insights',
                                  }
                                )
                              }
                              className="px-3.5 py-2 bg-[#F8FAFC] border border-slate-200 hover:border-[#059669] rounded-lg text-xs font-semibold text-[#0F172A] cursor-pointer"
                            >
                              {practiceLoadingTopic === topic
                                ? `Loading ${topic}...`
                                : `Learn & Practice ${topic}`}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Active Practice Drill Modal/Card */}
              {extraPractice && renderPracticeSession('standalone')}
            </div>
          )}

          {/* SECTION 4: EXAM GENERATOR */}
          {section === 'exam' && (
            <div className="space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A]">Exam Generator</h1>
                <p className="text-sm text-slate-600">
                  Akili combines topics you have been learning, mirrors your reading materials, marks your exam, and saves insights.
                </p>
              </div>

              {!activeExam ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <form
                    onSubmit={handleGenerateExam}
                    className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                  >
                    <h2 className="font-display text-base font-bold text-[#0F172A]">
                      Configure Combined Exam
                    </h2>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Subject
                      </label>
                      <select
                        value={activeSubject?.id || ''}
                        onChange={(e) => {
                          const sid = e.target.value;
                          setSelectedSubjectId(sid);
                          const chosen = subjects.find((s) => s.id === sid);
                          const ins = subjectInsights.find((i) => i.subject.id === sid);
                          if (ins && ins.learnedTopics.length > 0) {
                            setExamTopics(ins.learnedTopics.join(', '));
                          } else {
                            setExamTopics(chosen ? `Core ${chosen.name} topics` : '');
                          }
                        }}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg bg-white"
                      >
                        {subjects.length === 0 && <option value="">No subjects yet</option>}
                        {subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({s.grade})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Topics to Combine
                        </label>
                        {activeSubject && (
                          <button
                            type="button"
                            onClick={() => {
                              const ins = subjectInsights.find(
                                (i) => i.subject.id === activeSubject.id
                              );
                              const list = ins?.learnedTopics || activeSubject.learnedTopics || [];
                              if (list.length > 0) {
                                setExamTopics(list.join(', '));
                              }
                            }}
                            className="text-xs font-semibold text-[#059669] hover:underline cursor-pointer"
                          >
                            Use all learned topics
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        value={examTopics}
                        onChange={(e) => setExamTopics(e.target.value)}
                        placeholder={
                          activeSubject
                            ? `Leave blank to combine all ${activeSubject.name} topics`
                            : 'Select a subject first'
                        }
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Number of Questions
                      </label>
                      <input
                        type="number"
                        min={4}
                        max={12}
                        value={examCount}
                        onChange={(e) => setExamCount(Number(e.target.value) || 6)}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                      />
                    </div>
                    {examError && (
                      <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                        {examError}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={generatingExam}
                      className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                    >
                      {generatingExam ? 'Generating Combined Exam...' : 'Create Combined Exam'}
                    </button>
                  </form>

                  <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
                    <h3 className="font-display text-sm font-bold text-[#0F172A] mb-3">
                      Your Exams
                    </h3>
                    {exams.length === 0 ? (
                      <p className="text-xs text-slate-500">No exams generated yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {exams.map((ex) => {
                          const statusLabel =
                            ex.status === 'marked'
                              ? 'Corrections Pending'
                              : ex.status === 'completed'
                              ? 'Completed'
                              : 'In Progress';
                          return (
                            <button
                              key={ex.id}
                              type="button"
                              onClick={() => {
                                setExamGuidedStep('results');
                                setExamError(null);
                                setActiveExam(ex);
                                window.scrollTo({ top: 0, behavior: 'smooth' });
                              }}
                              className="w-full text-left p-3 rounded-lg border border-slate-200 hover:border-[#059669] cursor-pointer"
                            >
                              <p className="text-xs font-semibold text-[#0F172A]">{ex.title}</p>
                              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                {ex.subjectName} · {statusLabel} · {ex.score ?? 0}/{ex.maxScore}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (() => {
                const examMissedQuestions = activeExam.questions.filter((q) => !q.isCorrectInitial);
                const examView: 'answer' | 'results' | 'corrections' | 'final' =
                  activeExam.status === 'in_progress'
                    ? 'answer'
                    : activeExam.status === 'completed'
                    ? 'final'
                    : examGuidedStep === 'corrections'
                    ? 'corrections'
                    : 'results';

                const examInitialScore = activeExam.initialScore ?? activeExam.score ?? 0;
                const examInitialPct = activeExam.maxScore
                  ? Math.round((examInitialScore / activeExam.maxScore) * 100)
                  : 0;
                const examFinalScore = activeExam.score ?? 0;
                const examFinalPct = activeExam.maxScore
                  ? Math.round((examFinalScore / activeExam.maxScore) * 100)
                  : 0;
                const optionLetters = ['A', 'B', 'C', 'D', 'E', 'F'];

                return (
                <div className="bg-white border border-slate-200 rounded-xl p-6 lg:p-8 space-y-6">
                  {/* Exam Header + 4-Step Guided Progress */}
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
                    <div>
                      <p className="text-xs font-medium text-slate-500 mb-1">
                        {activeExam.subjectName} · {activeExam.grade}
                      </p>
                      <h2 className="font-display text-xl font-bold text-[#0F172A]">
                        {activeExam.title}
                      </h2>
                      <div className="flex flex-wrap items-center gap-2 mt-3 text-xs font-semibold">
                        {[
                          { id: 'answer', label: '1. Answer' },
                          { id: 'results', label: '2. First Score' },
                          { id: 'corrections', label: '3. Corrections' },
                          { id: 'final', label: '4. Final Score' },
                        ].map((st) => (
                          <span
                            key={st.id}
                            className={`px-2.5 py-1 rounded-md border ${
                              examView === st.id
                                ? 'bg-[#0F172A] text-white border-[#0F172A]'
                                : 'bg-slate-50 text-slate-500 border-slate-200'
                            }`}
                          >
                            {st.label}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveExam(null);
                        setExamGuidedStep('results');
                        setExamError(null);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer shrink-0"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>End session</span>
                    </button>
                  </div>

                  {examError && (
                    <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                      {examError}
                    </p>
                  )}

                  {/* EXAM PAGE 1: ANSWER QUESTIONS */}
                  {examView === 'answer' && (
                    <div className="space-y-5">
                      <div className="text-xs text-slate-600">
                        Showing {activeExam.questions.length}{' '}
                        {activeExam.questions.length === 1 ? 'question' : 'questions'} ·{' '}
                        {activeExam.maxScore} {activeExam.maxScore === 1 ? 'mark' : 'marks'} total
                      </div>

                      {activeExam.questions.map((q, idx) => (
                        <div
                          key={q.id}
                          className="p-5 sm:p-6 rounded-xl border border-slate-200 bg-white space-y-4"
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                                Question {idx + 1}
                              </span>
                              <p className="text-base font-medium text-[#0F172A] leading-snug">
                                {q.prompt}
                              </p>
                            </div>
                            <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                              {q.points === 1 ? '1 mark' : `${q.points} marks`}
                            </span>
                          </div>

                          {q.questionType === 'mcq' && q.options && q.options.length > 0 ? (
                            <div className="space-y-2.5">
                              <p className="text-xs font-medium text-slate-500">Your answer</p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {q.options.map((opt, optIdx) => {
                                  const selected = q.studentAnswer === opt;
                                  return (
                                    <button
                                      key={`${opt}_${optIdx}`}
                                      type="button"
                                      onClick={() => {
                                        const nextQs = activeExam.questions.map((item) =>
                                          item.id === q.id ? { ...item, studentAnswer: opt } : item
                                        );
                                        setActiveExam({ ...activeExam, questions: nextQs });
                                      }}
                                      className={`flex items-center gap-3 text-left px-4 py-3 text-sm rounded-xl border transition-colors cursor-pointer ${
                                        selected
                                          ? 'border-[#059669] bg-emerald-50 text-[#065F46] font-semibold'
                                          : 'border-slate-200 bg-[#FAF9F5] text-[#0F172A] hover:border-slate-300'
                                      }`}
                                    >
                                      <span
                                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                                          selected
                                            ? 'bg-[#059669] text-white'
                                            : 'bg-amber-100/80 text-amber-900'
                                        }`}
                                      >
                                        {optionLetters[optIdx] || optIdx + 1}
                                      </span>
                                      <span>{opt}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              <p className="text-xs font-medium text-slate-500">Your answer</p>
                              <input
                                type="text"
                                value={q.studentAnswer || ''}
                                onChange={(e) => {
                                  const nextQs = activeExam.questions.map((item) =>
                                    item.id === q.id ? { ...item, studentAnswer: e.target.value } : item
                                  );
                                  setActiveExam({ ...activeExam, questions: nextQs });
                                }}
                                placeholder="Type your exam answer..."
                                className="w-full px-4 py-3 text-sm bg-[#FAF9F5] border border-slate-200 rounded-xl focus:outline-none focus:border-[#059669]"
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* EXAM PAGE 2: FIRST SCORE SUMMARY */}
                  {examView === 'results' && (
                    <div className="space-y-6">
                      <div className="p-6 rounded-xl bg-[#F8FAFC] border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Your First Try Exam Score
                          </p>
                          <div className="flex items-baseline gap-3 mt-1">
                            <span className="font-display text-3xl sm:text-4xl font-bold text-[#0F172A] tabular-nums">
                              {examInitialScore} / {activeExam.maxScore}
                            </span>
                            <span className="text-lg font-bold text-blue-700 tabular-nums">
                              ({examInitialPct}%)
                            </span>
                          </div>
                          <p className="text-sm text-slate-600 mt-1">
                            You got {activeExam.questions.length - examMissedQuestions.length} right and have{' '}
                            {examMissedQuestions.length} to fix on the Corrections page.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setExamGuidedStep('corrections');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-5 py-3 bg-[#0F172A] text-white text-sm font-semibold rounded-xl hover:bg-slate-800 cursor-pointer"
                        >
                          Go to Corrections Page ({examMissedQuestions.length}) →
                        </button>
                      </div>

                      <div className="space-y-3">
                        {activeExam.questions.map((q, idx) => (
                          <div
                            key={q.id}
                            className="p-5 rounded-xl border border-slate-200 bg-white space-y-3"
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                                  Question {idx + 1}
                                </span>
                                <p className="text-base font-medium text-[#0F172A] leading-snug">
                                  {q.prompt}
                                </p>
                              </div>
                              <span className="text-xs font-medium text-slate-500 tabular-nums shrink-0">
                                {q.isCorrectInitial ? `${q.points}/${q.points}` : `0/${q.points}`}
                              </span>
                            </div>

                            <p className="text-sm text-slate-600">
                              Your answer:{' '}
                              <span className="font-semibold text-[#0F172A]">
                                {q.studentAnswer || '(blank)'}
                              </span>
                            </p>

                            {q.isCorrectInitial ? (
                              <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-800">
                                <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                                <span>Well done! {q.feedback || 'Correct choice!'}</span>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-800">
                                <span>
                                  {q.feedback &&
                                  q.feedback !== 'Not quite right — review the walkthrough below.' &&
                                  q.feedback !== 'Check your calculation steps below.' &&
                                  q.feedback !== 'Check your answer using the walkthrough below.' &&
                                  q.feedback !== 'Review the method steps below and try again.'
                                    ? q.feedback
                                    : 'Needs a second try — helpful hints are ready on the Corrections page!'}
                                </span>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* EXAM PAGE 3: DEDICATED CORRECTIONS PAGE */}
                  {examView === 'corrections' && (
                    <div className="space-y-6">
                      <div className="p-5 rounded-xl bg-amber-50/70 border border-amber-200 flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <h3 className="font-display text-lg font-bold text-[#0F172A]">
                            Exam Corrections ({examMissedQuestions.length} to fix)
                          </h3>
                          <p className="text-sm text-slate-700 mt-0.5">
                            Read the easy hints and examples, then pick or type your second try!
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setExamGuidedStep('results');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                        >
                          ← Back to First Score
                        </button>
                      </div>

                      <div className="space-y-6">
                        {activeExam.questions.map((q, idx) => {
                          if (q.isCorrectInitial) return null;
                          const badgeLabel = `Question ${idx + 1}`;

                          return (
                            <div
                              key={q.id}
                              className="p-6 rounded-xl border border-slate-200 bg-white space-y-5"
                            >
                              <div className="flex items-start justify-between gap-4">
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <span className="px-2.5 py-1 rounded-md bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 shrink-0">
                                    {badgeLabel}
                                  </span>
                                  <p className="text-lg font-semibold text-[#0F172A] leading-snug">
                                    {q.prompt}
                                  </p>
                                </div>
                                <span className="text-xs font-medium text-slate-500 shrink-0 tabular-nums pt-1">
                                  {q.points === 1 ? '1 mark' : `${q.points} marks`}
                                </span>
                              </div>

                              <p className="text-sm text-slate-600">
                                Your first try:{' '}
                                <span className="font-semibold text-rose-700">
                                  {q.studentAnswer || '(no answer)'}
                                </span>
                              </p>

                              {q.feedback &&
                                q.feedback !== 'Not quite right — review the walkthrough below.' &&
                                q.feedback !== 'Check your calculation steps below.' &&
                                q.feedback !== 'Check your answer using the walkthrough below.' &&
                                q.feedback !== 'Review the method steps below and try again.' &&
                                q.feedback !== 'No answer entered yet.' && (
                                  <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-sm sm:text-base font-semibold text-rose-900">
                                    {q.feedback}
                                  </div>
                                )}

                              {q.guide && (() => {
                                const setupBoard = (
                                  q.guide.setupVisual ||
                                  q.guide.steps.find((s) => s.startsWith('BOARD:'))?.slice(6) ||
                                  ''
                                ).replace(/^\n+|\s+$/g, '');
                                const hintSteps = q.guide.steps.filter((s) => !s.startsWith('BOARD:'));

                                return (
                                  <div className="bg-[#FAF9F5] border border-amber-200 rounded-xl p-5 sm:p-6 space-y-5">
                                    <div className="flex items-center justify-between">
                                      <h4 className="font-display text-lg sm:text-xl font-bold text-[#0F172A]">
                                        Helpful Hints Step-by-Step
                                      </h4>
                                      {q.guideFromCache && (
                                        <span className="text-xs font-medium text-[#059669]">
                                          Saved guide
                                        </span>
                                      )}
                                    </div>

                                    {setupBoard && (
                                      <div className="space-y-1.5">
                                        <p className="text-xs sm:text-sm font-bold uppercase tracking-wide text-slate-600">
                                          Line it up like this:
                                        </p>
                                        <pre className="bg-white border-2 border-slate-300 rounded-xl px-5 py-3.5 font-mono text-base sm:text-lg leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto inline-block max-w-full">
                                          {setupBoard}
                                        </pre>
                                      </div>
                                    )}

                                    <ol className="list-decimal list-inside space-y-3 text-lg sm:text-xl leading-relaxed font-medium text-[#0F172A]">
                                      {hintSteps.map((step, sIdx) => (
                                        <li key={sIdx}>{step}</li>
                                      ))}
                                    </ol>

                                    <div className="border-t border-amber-200/80 pt-5">
                                      <p className="text-sm sm:text-base font-bold text-slate-700 mb-3">
                                        Two Easy Examples
                                      </p>
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {q.guide.workedExamples.slice(0, 2).map((ex, eIdx) => {
                                          const exVisual = (ex.visualLayout || '').replace(/^\n+|\s+$/g, '');
                                          return (
                                            <div
                                              key={eIdx}
                                              className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5"
                                            >
                                              <p className="text-sm sm:text-base font-bold text-[#0F172A]">
                                                Example {eIdx + 1}: {ex.problem}
                                              </p>
                                              {exVisual && (
                                                <pre className="bg-[#F8FAFC] border border-slate-300 rounded-lg px-4 py-3 font-mono text-base sm:text-lg leading-relaxed text-[#0F172A] whitespace-pre overflow-x-auto">
                                                  {exVisual}
                                                </pre>
                                              )}
                                              {ex.solutionSteps.map((st, stIdx) => (
                                                <p key={stIdx} className="text-sm sm:text-base text-slate-700 leading-relaxed">
                                                  {st}
                                                </p>
                                              ))}
                                              <p className="text-sm sm:text-base font-bold text-blue-700 pt-1">
                                                Answer: {ex.finalAnswer}
                                              </p>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })()}

                              {/* Repeat question below examples */}
                              <div className="p-4 sm:p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                                    {badgeLabel} — Read again before answering
                                  </span>
                                  <span className="text-xs text-slate-500">
                                    1st try:{' '}
                                    <span className="font-semibold text-rose-700">
                                      {q.studentAnswer || '(no answer)'}
                                    </span>
                                  </span>
                                </div>
                                <p className="text-lg sm:text-xl font-semibold text-[#0F172A] leading-snug">
                                  {q.prompt}
                                </p>
                              </div>

                              {/* Second Try Answer */}
                              <div className="pt-1 space-y-2.5">
                                <label className="block text-sm sm:text-base font-bold text-[#0F172A]">
                                  Your second try for {badgeLabel}:
                                </label>
                                {q.questionType === 'mcq' && q.options && q.options.length > 0 ? (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {q.options.map((opt, optIdx) => {
                                      const picked = q.correctionAnswer === opt;
                                      return (
                                        <button
                                          key={`exam_corr_${opt}_${optIdx}`}
                                          type="button"
                                          onClick={() => {
                                            const nextQs = activeExam.questions.map((item) =>
                                              item.id === q.id
                                                ? { ...item, correctionAnswer: opt }
                                                : item
                                            );
                                            setActiveExam({ ...activeExam, questions: nextQs });
                                          }}
                                          className={`flex items-center gap-3 text-left px-4 py-3 text-sm sm:text-base rounded-xl border transition-colors cursor-pointer ${
                                            picked
                                              ? 'border-[#059669] bg-emerald-50 text-[#065F46] font-semibold'
                                              : 'border-slate-200 bg-[#FAF9F5] text-[#0F172A] hover:border-slate-300'
                                          }`}
                                        >
                                          <span
                                            className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${
                                              picked
                                                ? 'bg-[#059669] text-white'
                                                : 'bg-amber-100/80 text-amber-900'
                                            }`}
                                          >
                                            {optionLetters[optIdx] || optIdx + 1}
                                          </span>
                                          <span>{opt}</span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <input
                                    type="text"
                                    value={q.correctionAnswer || ''}
                                    onChange={(e) => {
                                      const nextQs = activeExam.questions.map((item) =>
                                        item.id === q.id
                                          ? { ...item, correctionAnswer: e.target.value }
                                          : item
                                      );
                                      setActiveExam({ ...activeExam, questions: nextQs });
                                    }}
                                    placeholder="Type your second try..."
                                    className="w-full px-4 py-3 text-base bg-[#FAF9F5] border border-slate-300 rounded-xl focus:outline-none focus:border-[#059669]"
                                  />
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* EXAM PAGE 4: FINAL SCORE + ON-THE-SPOT RESCUE */}
                  {examView === 'final' && (() => {
                    const firstTryRightCount = activeExam.questions.filter(
                      (q) => q.isCorrectInitial
                    ).length;
                    const fixedInCorrectionsCount = activeExam.questions.filter(
                      (q) => !q.isCorrectInitial && q.isCorrectFinal
                    ).length;
                    const teacherRemark = getTeacherRemark(examFinalPct, fixedInCorrectionsCount);

                    return (
                      <div className="space-y-6">
                        <div className="p-6 rounded-xl bg-blue-50/70 border border-blue-200 space-y-4">
                          <div className="flex flex-wrap items-center justify-between gap-4">
                            <div className="space-y-1.5">
                              <p className="text-xs font-bold uppercase tracking-wide text-blue-800">
                                Whole Exam Final Score
                              </p>
                              <div className="flex flex-wrap items-baseline gap-3">
                                <span className="font-display text-3xl sm:text-4xl font-bold text-[#0F172A] tabular-nums">
                                  {examFinalScore} / {activeExam.maxScore}
                                </span>
                                <span className="text-lg font-bold text-blue-700 tabular-nums">
                                  ({examFinalPct}%)
                                </span>
                              </div>
                              <p className="text-sm text-slate-700">
                                1st try: {examInitialScore}/{activeExam.maxScore} ({examInitialPct}%) ·{' '}
                                {firstTryRightCount} right first time · {fixedInCorrectionsCount} fixed in corrections
                              </p>
                              <p className="text-sm font-semibold text-rose-800 pt-0.5">
                                Teacher Remark: {teacherRemark}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs pt-3 border-t border-blue-200/70">
                            <div>
                              <p className="font-semibold text-slate-700 mb-1">Strengths</p>
                              <p className="text-slate-700">
                                {(activeExam.strengths || []).join(' · ') || 'Recorded'}
                              </p>
                            </div>
                            <div>
                              <p className="font-semibold text-slate-700 mb-1">Areas to Improve</p>
                              <p className="text-slate-700">
                                {(activeExam.areasToImprove || []).join(' · ') || 'None flagged'}
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3">
                          {activeExam.questions.map((q, idx) => (
                            <div
                              key={q.id}
                              className="p-5 rounded-xl border border-slate-200 bg-white space-y-2.5"
                            >
                              <div className="flex items-start justify-between gap-4">
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <span className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900 shrink-0">
                                    Question {idx + 1}
                                  </span>
                                  <p className="text-base font-medium text-[#0F172A] leading-snug">
                                    {q.prompt}
                                  </p>
                                </div>
                                <span
                                  className={`text-sm font-bold shrink-0 tabular-nums ${
                                    q.isCorrectFinal ? 'text-emerald-700' : 'text-rose-700'
                                  }`}
                                >
                                  {q.isCorrectFinal ? `✓ ${q.points}/${q.points}` : `✗ 0/${q.points}`}
                                </span>
                              </div>

                              <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600">
                                <span>
                                  1st try:{' '}
                                  <span className="font-semibold text-[#0F172A]">
                                    {q.studentAnswer || '(blank)'}
                                  </span>
                                </span>
                                {!q.isCorrectInitial && q.correctionAnswer !== undefined && (
                                  <span>
                                    Correction:{' '}
                                    <span className="font-semibold text-[#0F172A]">
                                      {q.correctionAnswer || '(blank)'}
                                    </span>
                                  </span>
                                )}
                                {q.rescueAnswer && (
                                  <span>
                                    Choice pick:{' '}
                                    <span
                                      className={`font-semibold ${
                                        q.isCorrectFinal ? 'text-emerald-700' : 'text-rose-700'
                                      }`}
                                    >
                                      {q.rescueAnswer}
                                    </span>
                                  </span>
                                )}
                              </div>

                              {q.isCorrectInitial ? (
                                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-800">
                                  <CheckCircle2 className="w-4 h-4 shrink-0 text-blue-600" />
                                  <span>Well done! {q.feedback || 'Correct choice!'}</span>
                                </div>
                              ) : q.isCorrectFinal ? (
                                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-sm font-semibold text-emerald-800">
                                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                                  <span>
                                    {q.rescueMarked
                                      ? q.feedback || 'Spot on! Marked right on the spot.'
                                      : `Fixed on your second try! ${q.feedback || ''}`}
                                  </span>
                                </div>
                              ) : (
                                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-800">
                                  <span>
                                    {q.feedback || 'Choose the best answer below — it will be marked on the spot!'}
                                  </span>
                                </div>
                              )}

                              {/* Multiple-Choice Rescue & On-the-Spot Marking when missed on 2nd try */}
                              {!q.isCorrectInitial && (!q.isCorrectFinal || q.rescueMarked) && (
                                <div className="mt-2 p-4 rounded-xl bg-[#FCFBF8] border border-amber-200 space-y-3">
                                  <p className="text-xs sm:text-sm font-bold text-[#0F172A]">
                                    {q.rescueMarked
                                      ? q.isCorrectFinal
                                        ? 'Marked on the spot — great pick!'
                                        : 'Marked on the spot — review the highlighted right answer:'
                                      : 'Pick the best answer below (marked on the spot):'}
                                  </p>

                                  {Array.isArray(q.rescueOptions) && q.rescueOptions.length >= 2 ? (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                      {q.rescueOptions.map((opt, optIdx) => {
                                        const expectedOpt = (
                                          q.rescueCorrectOption ||
                                          q.correctAnswer ||
                                          ''
                                        ).trim();
                                        const isChosen = q.rescueAnswer === opt;
                                        const isRightOption =
                                          opt.trim().toLowerCase() === expectedOpt.toLowerCase();

                                        let btnStyle =
                                          'border-slate-200 bg-white text-[#0F172A] hover:border-[#059669] hover:bg-emerald-50/40 cursor-pointer';
                                        let badgeStyle = 'bg-amber-100/80 text-amber-900';

                                        if (q.rescueMarked) {
                                          if (isRightOption) {
                                            btnStyle =
                                              'border-emerald-500 bg-emerald-50 text-emerald-900 font-semibold cursor-default';
                                            badgeStyle = 'bg-emerald-600 text-white';
                                          } else if (isChosen) {
                                            btnStyle =
                                              'border-rose-400 bg-rose-50 text-rose-900 font-semibold cursor-default';
                                            badgeStyle = 'bg-rose-600 text-white';
                                          } else {
                                            btnStyle =
                                              'border-slate-200 bg-slate-50 text-slate-400 cursor-default';
                                            badgeStyle = 'bg-slate-200 text-slate-500';
                                          }
                                        }

                                        return (
                                          <button
                                            key={`exam_rescue_${q.id}_${optIdx}`}
                                            type="button"
                                            disabled={Boolean(q.rescueMarked)}
                                            onClick={() =>
                                              void handleSelectExamRescueOption(q.id, opt)
                                            }
                                            className={`flex items-center justify-between gap-3 text-left px-3.5 py-3 text-sm sm:text-base rounded-xl border transition-colors ${btnStyle}`}
                                          >
                                            <span className="flex items-center gap-3 min-w-0">
                                              <span
                                                className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 ${badgeStyle}`}
                                              >
                                                {optionLetters[optIdx] || optIdx + 1}
                                              </span>
                                              <span className="leading-snug">{opt}</span>
                                            </span>
                                            {q.rescueMarked && isRightOption && (
                                              <span className="text-xs font-bold text-emerald-700 shrink-0 whitespace-nowrap">
                                                ✓ Correct
                                              </span>
                                            )}
                                            {q.rescueMarked && isChosen && !isRightOption && (
                                              <span className="text-xs font-bold text-rose-700 shrink-0 whitespace-nowrap">
                                                ✗ Your pick
                                              </span>
                                            )}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={Boolean(loadingExamRescueIds[q.id])}
                                      onClick={() => void handleFetchExamRescueOptions(q.id)}
                                      className="px-4 py-2 rounded-lg bg-[#059669] hover:bg-[#047857] text-white text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-60"
                                    >
                                      {loadingExamRescueIds[q.id]
                                        ? 'Loading multiple choices...'
                                        : 'Show multiple-choice answers'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Exam Footer Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveExam(null);
                        setExamGuidedStep('results');
                        setExamError(null);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#F0E8CE] hover:bg-[#E7DDBB] text-[#15332A] text-sm font-medium transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>End session</span>
                    </button>

                    <div className="flex flex-wrap items-center gap-3">
                      {examView === 'answer' && (
                        <button
                          type="button"
                          disabled={markingExam}
                          onClick={handleSubmitExam}
                          className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                        >
                          {markingExam ? 'Marking Exam...' : 'Submit Exam for Marking'}
                        </button>
                      )}
                      {examView === 'results' && (
                        <button
                          type="button"
                          onClick={() => {
                            setExamGuidedStep('corrections');
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="px-5 py-2.5 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-slate-800 cursor-pointer"
                        >
                          Continue to Corrections Page ({examMissedQuestions.length}) →
                        </button>
                      )}
                      {examView === 'corrections' && (
                        <button
                          type="button"
                          disabled={markingExam}
                          onClick={handleMarkExamCorrections}
                          className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                        >
                          {markingExam
                            ? 'Checking Corrections...'
                            : 'Submit Corrections & See Final Score →'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                );
              })()}
            </div>
          )}

          {/* SECTION 5: TUTOR MARKETPLACE */}
          {section === 'tutors' && (
            <div className="space-y-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                    Hire a Tutor
                  </h1>
                  <p className="text-sm text-slate-600">
                    Live lessons happen on Zoom or Google Meet. Tutors set and review assignments
                    inside AkiliSmart.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                  {Array.from(
                    new Set([
                      'All',
                      ...subjects.map((s) => s.name),
                      'Mathematics',
                      'Physics',
                      'English',
                    ])
                  ).map((subj) => (
                    <button
                      key={subj}
                      type="button"
                      onClick={() => setTutorFilter(subj)}
                      className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                        tutorFilter.toLowerCase() === subj.toLowerCase()
                          ? 'bg-white text-[#0F172A] shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      {subj}
                    </button>
                  ))}
                </div>
              </div>

              {tutorNotice && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-900">
                  {tutorNotice}
                </div>
              )}

              {filteredTutors.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
                  <p className="text-sm text-slate-600">
                    No tutors listed specifically under <span className="font-semibold text-[#0F172A]">{tutorFilter}</span> yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTutorFilter('All')}
                    className="px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Show All Tutors
                  </button>
                </div>
              )}

              {/* Tutor Directory */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {filteredTutors.map((tutor) => (
                  <div
                    key={tutor.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4"
                  >
                    <div>
                      <div className="flex items-center gap-3.5 mb-3">
                        <img
                          src={tutor.avatarUrl || '/src/assets/images/tutor_avatar_amara_1796134583891.jpg'}
                          alt={tutor.displayName}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <h2 className="font-display text-base font-bold text-[#0F172A] truncate">
                            {tutor.displayName}
                          </h2>
                          <p className="text-xs text-slate-500 truncate">
                            {tutor.subjects.join(' · ')}
                          </p>
                        </div>
                      </div>
                      <p className="text-xs font-medium text-[#0F172A] mb-1">{tutor.headline}</p>
                      <p className="text-xs text-slate-600 leading-relaxed">{tutor.bio}</p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-bold text-[#0F172A] tabular-nums">
                          ${tutor.hourlyRate}/hr
                        </span>
                        <span className="text-slate-600 inline-flex items-center gap-1">
                          <Video className="w-3.5 h-3.5 text-[#059669]" />
                          {tutor.meetingPlatform} · {tutor.rating} ({tutor.reviewCount})
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <select
                          value={bookingHours[tutor.id] || 2}
                          onChange={(e) =>
                            setBookingHours((prev) => ({
                              ...prev,
                              [tutor.id]: Number(e.target.value),
                            }))
                          }
                          className="px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                        >
                          <option value={1}>1 hr</option>
                          <option value={2}>2 hrs</option>
                          <option value={4}>4 hrs</option>
                        </select>
                        <button
                          type="button"
                          disabled={bookingBusyId === tutor.id}
                          onClick={() => handleHireTutor(tutor)}
                          className="flex-1 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                        >
                          {bookingBusyId === tutor.id ? 'Booking...' : 'Hire Tutor'}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Active Tutor Bookings & In-Platform Assignments */}
              {bookings.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                  <h2 className="font-display text-lg font-bold text-[#0F172A]">
                    Your Booked Tutors &amp; Assignments
                  </h2>
                  {bookings.map((b) => (
                    <div
                      key={b.id}
                      className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 className="font-display text-base font-bold text-[#0F172A]">
                            {b.tutorName} · {b.subjectName}
                          </h3>
                          <p className="text-xs text-slate-600 tabular-nums">
                            {b.hoursBooked}h booked (${b.totalAmount}) · {b.meetingPlatform}
                          </p>
                        </div>
                        <a
                          href={b.meetingUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg hover:bg-slate-800"
                        >
                          <Video className="w-3.5 h-3.5" />
                          Join {b.meetingPlatform}
                        </a>
                      </div>

                      <div className="space-y-3">
                        {b.assignments.map((asg) => {
                          const draftKey = `${b.id}_${asg.id}`;
                          return (
                            <div
                              key={asg.id}
                              className="p-4 bg-white border border-slate-200 rounded-lg space-y-2"
                            >
                              <div className="flex items-center justify-between text-xs">
                                <span className="font-semibold text-[#0F172A]">{asg.title}</span>
                                <span className="font-mono text-slate-500">
                                  Due {asg.dueDate} · {asg.status}
                                </span>
                              </div>
                              <p className="text-xs text-slate-600">{asg.instructions}</p>
                              {asg.tutorFeedback && (
                                <p className="text-xs font-medium text-[#059669]">
                                  Tutor Review: {asg.tutorFeedback}
                                </p>
                              )}
                              {asg.status === 'assigned' && (
                                <div className="flex gap-2 pt-1">
                                  <input
                                    type="text"
                                    value={submissionDrafts[draftKey] || ''}
                                    onChange={(e) =>
                                      setSubmissionDrafts((prev) => ({
                                        ...prev,
                                        [draftKey]: e.target.value,
                                      }))
                                    }
                                    placeholder="Submit your assignment response..."
                                    className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSubmitTutorAssignment(b, asg.id)}
                                    className="px-3.5 py-1.5 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                                  >
                                    Submit
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Leave a Tutor Review + Recent Reviews */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={handleSubmitTutorReview}
                  className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-3"
                >
                  <h3 className="font-display text-base font-bold text-[#0F172A]">
                    Review a Tutor
                  </h3>
                  <select
                    required
                    value={reviewForm.tutorId}
                    onChange={(e) => setReviewForm({ ...reviewForm, tutorId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Select tutor...</option>
                    {tutors.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.displayName}
                      </option>
                    ))}
                  </select>
                  <select
                    value={reviewForm.rating}
                    onChange={(e) =>
                      setReviewForm({ ...reviewForm, rating: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    {[5, 4, 3, 2, 1].map((r) => (
                      <option key={r} value={r}>
                        {r} Stars
                      </option>
                    ))}
                  </select>
                  <textarea
                    rows={3}
                    required
                    value={reviewForm.comment}
                    onChange={(e) => setReviewForm({ ...reviewForm, comment: e.target.value })}
                    placeholder="How did this tutor help you improve?"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                  <button
                    type="submit"
                    className="w-full py-2.5 bg-[#0F172A] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Publish Review
                  </button>
                </form>

                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  <h3 className="font-display text-base font-bold text-[#0F172A]">
                    Recent Learner Reviews
                  </h3>
                  {reviews.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Be the first learner to review a tutor.
                    </p>
                  ) : (
                    reviews.slice(0, 5).map((rev) => (
                      <div key={rev.id} className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200">
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-semibold text-[#0F172A]">{rev.authorName}</span>
                          <span className="inline-flex items-center gap-1 font-mono text-amber-700">
                            <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                            {rev.rating}/5
                          </span>
                        </div>
                        <p className="text-xs text-slate-600">{rev.comment}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
