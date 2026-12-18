export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export type QuestionType = 'mcq' | 'number' | 'short_exact' | 'written';

export interface WorkedExample {
  problem: string;
  visualLayout?: string;
  solutionSteps: string[];
  finalAnswer: string;
}

export interface MistakeGuide {
  setupVisual?: string;
  steps: string[];
  workedExamples: WorkedExample[];
}

export interface WorksheetQuestion {
  id: string;
  prompt: string;
  questionType: QuestionType;
  options?: string[];
  correctAnswer: string;
  topic: string;
  points: number;
  studentAnswer?: string;
  correctionAnswer?: string;
  isCorrectInitial?: boolean;
  isCorrectFinal?: boolean;
  markedBy?: 'code' | 'ai';
  feedback?: string;
  guideKey?: string;
  guideFromCache?: boolean;
  guide?: MistakeGuide;
  rescueOptions?: string[];
  rescueCorrectOption?: string;
  rescueAnswer?: string;
  rescueMarked?: boolean;
}

export interface LearnerProfile {
  id: string;
  parentUid: string;
  name: string;
  grade: string;
  inviteEmail: string;
  linkedUserUid?: string;
  planType: 'monthly' | 'annual';
  planAmount: number;
  subscriptionStatus: 'active' | 'invited' | 'paused';
  avatarHue?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Subject {
  id: string;
  ownerUid: string;
  learnerId: string;
  name: string;
  grade: string;
  readingNotes?: string;
  learnedTopics?: string[];
  strengths?: string[];
  areasToImprove?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PastWork {
  id: string;
  ownerUid: string;
  learnerId: string;
  subjectId: string;
  subjectName: string;
  title: string;
  workType: 'homework' | 'exam' | 'assignment';
  score: number;
  maxScore: number;
  strengths: string[];
  weaknesses: string[];
  suggestedTopics: string[];
  originalKb?: number;
  compressedKb?: number;
  createdAt?: unknown;
}

export interface HomeworkSession {
  id: string;
  ownerUid: string;
  learnerId: string;
  subjectId: string;
  subjectName: string;
  worksheetHash: string;
  title: string;
  methodSummary?: string;
  readingMaterial?: string;
  readingExamples?: WorkedExample[];
  status: 'in_progress' | 'marked' | 'completed';
  questions: WorksheetQuestion[];
  initialScore?: number;
  finalScore?: number;
  maxScore: number;
  aiCallsSaved?: number;
  codeMarkedCount?: number;
  aiMarkedCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PracticeQuestion {
  id: string;
  subjectName: string;
  grade: string;
  topic: string;
  questionType: QuestionType;
  prompt: string;
  options?: string[];
  correctAnswer: string;
  explanation: string;
  createdByUid: string;
  isPublic: boolean;
  createdAt?: unknown;
}

export interface Exam {
  id: string;
  ownerUid: string;
  learnerId: string;
  subjectId: string;
  subjectName: string;
  grade: string;
  title: string;
  status: 'in_progress' | 'marked' | 'completed';
  questions: WorksheetQuestion[];
  initialScore?: number;
  score?: number;
  maxScore: number;
  strengths?: string[];
  areasToImprove?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TutorProfile {
  id: string;
  userId: string;
  displayName: string;
  headline: string;
  bio?: string;
  subjects: string[];
  hourlyRate: number;
  avatarUrl?: string;
  meetingPlatform: 'Zoom' | 'Google Meet';
  rating: number;
  reviewCount: number;
  referralCode?: string;
  isPublic: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TutorAssignment {
  id: string;
  title: string;
  instructions: string;
  dueDate: string;
  status: 'assigned' | 'submitted' | 'reviewed';
  submissionNote?: string;
  tutorFeedback?: string;
}

export interface TutorBooking {
  id: string;
  parentUid: string;
  learnerId: string;
  learnerName: string;
  tutorId: string;
  tutorOwnerUid: string;
  tutorName: string;
  subjectName: string;
  hourlyRate: number;
  hoursBooked: number;
  totalAmount: number;
  commissionAmount: number;
  meetingPlatform: 'Zoom' | 'Google Meet';
  meetingUrl: string;
  status: 'active' | 'completed';
  assignments: TutorAssignment[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TutorReview {
  id: string;
  tutorId: string;
  authorUid: string;
  authorName: string;
  rating: number;
  comment: string;
  isPublic: boolean;
  createdAt?: unknown;
}

export interface School {
  id: string;
  adminUid: string;
  schoolName: string;
  region: string;
  sponsoredByGov: boolean;
  govProgramName?: string;
  annualRate: number;
  maxLearners: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SchoolClass {
  id: string;
  schoolId: string;
  adminUid: string;
  className: string;
  grade: string;
  subjectName: string;
  teacherName: string;
  createdAt?: unknown;
}

export interface SchoolStudent {
  id: string;
  schoolId: string;
  adminUid: string;
  classId: string;
  studentName: string;
  grade: string;
  averageScore: number;
  strengths: string[];
  areasToImprove: string[];
  suggestedPractice: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CommissionRecord {
  id: string;
  tutorOwnerUid: string;
  tutorName: string;
  sourceType: 'lesson' | 'family_referral';
  description: string;
  grossAmount: number;
  commissionAmount: number;
  status: 'pending' | 'paid';
  createdAt?: unknown;
}
