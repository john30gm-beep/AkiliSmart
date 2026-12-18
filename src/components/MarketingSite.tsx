import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Pause,
  Play,
  ShieldCheck,
  Users,
  Video,
} from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError } from '../lib/firebase';
import { safeFetchJson } from '../lib/apiClient';
import { STARTER_TUTOR_PREVIEW } from '../lib/seedData';
import { OperationType } from '../types/akili';

export type MarketingPage = 'home' | 'schools' | 'pricing' | 'become-tutor';

interface MarketingSiteProps {
  user: User | null;
  onSignIn: () => void;
  onEnterApp: () => void;
  signingIn: boolean;
}

const TOUR_STEPS = [
  {
    id: 'upload',
    stepLabel: '01. Upload & Compress',
    title: 'Snap a worksheet photo — shrunk before upload',
    summary:
      'Photos are compressed on the device before upload, and already-seen worksheets are reused from the cache instead of re-reading them.',
    previewHeading: 'Algebra Problem Set 3 · Cached Match',
    previewRows: [
      { label: 'Original photo', value: '2,480 KB -> 142 KB (94% smaller)' },
      { label: 'Worksheet cache', value: 'Matched existing parse · 0 AI read calls' },
      { label: 'Method detected', value: 'Balance both sides, isolate x' },
    ],
  },
  {
    id: 'mark',
    stepLabel: '02. Code-Based Marking',
    title: 'Instant scoring with answers kept hidden',
    summary:
      'Multiple choice, numbers, and short exact answers are marked in code with zero AI. Only written explanations go to the AI.',
    previewHeading: 'Initial Check · 3 / 4 Correct',
    previewRows: [
      { label: 'Q1 · (2x + 5)(x - 3)', value: 'Marked by code · Correct' },
      { label: 'Q2 · Solve 3(x + 4) = 7x - 2', value: 'Marked by code · Needs review (answer hidden)' },
      { label: 'Q3 · Simplify sqrt(75)', value: 'Marked by code · Correct' },
    ],
  },
  {
    id: 'walkthrough',
    stepLabel: '03. Guided Walkthrough',
    title: 'Step-by-step coaching with two similar examples',
    summary:
      'For every mistake, Akili retrieves or builds a walkthrough using the worksheet’s own method plus two worked examples—then marks the learner’s correction.',
    previewHeading: 'Q2 Walkthrough · Same Worksheet Method',
    previewRows: [
      { label: 'Step 1', value: 'Expand 3(x + 4) to 3x + 12' },
      { label: 'Example A', value: '2(x + 5) = 6x - 2 -> 12 = 4x -> x = 3' },
      { label: 'Example B', value: '4(x - 1) = 2x + 6 -> 2x = 10 -> x = 5' },
    ],
  },
  {
    id: 'insights',
    stepLabel: '04. Insights & Practice Bank',
    title: 'Weak areas feed reusable practice tasks',
    summary:
      'Uploaded past exams and homework pinpoint strengths and gaps. Practice drills pull from the saved bank by subject, grade, and topic.',
    previewHeading: 'Mathematics Insights · Grade 8',
    previewRows: [
      { label: 'Strengths', value: 'Expanding binomials · Radical simplification' },
      { label: 'Area to improve', value: 'Multi-step linear equations' },
      { label: 'Practice bank', value: '14 saved drills ready · 0 AI calls needed' },
    ],
  },
];

export const MarketingSite: React.FC<MarketingSiteProps> = ({
  user,
  onSignIn,
  onEnterApp,
  signingIn,
}) => {
  const [activePage, setActivePage] = useState<MarketingPage>('home');
  const [tourIndex, setTourIndex] = useState(0);
  const [tourPlaying, setTourPlaying] = useState(true);
  const [billingCadence, setBillingCadence] = useState<'monthly' | 'annual'>('annual');

  // Schools & Governments Contact Sales State
  const [orgType, setOrgType] = useState<'school' | 'government'>('school');
  const [orgName, setOrgName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [schoolCount, setSchoolCount] = useState(1);
  const [learnerCount, setLearnerCount] = useState(350);
  const [salesNotes, setSalesNotes] = useState('');
  const [salesSubmitting, setSalesSubmitting] = useState(false);
  const [salesReceipt, setSalesReceipt] = useState<string | null>(null);
  const [salesError, setSalesError] = useState<string | null>(null);

  // Become a Tutor State
  const [tutorName, setTutorName] = useState('');
  const [tutorEmail, setTutorEmail] = useState('');
  const [tutorSubjects, setTutorSubjects] = useState('Mathematics, Physics');
  const [tutorRate, setTutorRate] = useState(32);
  const [tutorPlatform, setTutorPlatform] = useState<'Zoom' | 'Google Meet'>('Zoom');
  const [tutorSubmitting, setTutorSubmitting] = useState(false);
  const [tutorReceipt, setTutorReceipt] = useState<string | null>(null);
  const [tutorError, setTutorError] = useState<string | null>(null);

  useEffect(() => {
    if (!tourPlaying || activePage !== 'home') return;
    const timer = window.setInterval(() => {
      setTourIndex((prev) => (prev + 1) % TOUR_STEPS.length);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [tourPlaying, activePage]);

  const activeTour = TOUR_STEPS[tourIndex];

  const estimatedInstitutionalTotal =
    orgType === 'school'
      ? Math.ceil(Math.max(1, learnerCount) / 500) * 10000
      : Math.max(1, schoolCount) * 10000;

  async function handleSalesSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSalesError(null);
    setSalesReceipt(null);
    setSalesSubmitting(true);
    try {
      const data = await safeFetchJson<{ receiptId: string; message: string }>('/api/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orgName,
          orgType,
          contactName,
          contactEmail,
          schoolCount,
          learnerCount,
          notes: salesNotes,
        }),
      });

      if (user) {
        try {
          await addDoc(collection(db, 'salesInquiries'), {
            ownerUid: user.uid,
            orgName: orgName.trim(),
            orgType,
            contactName: contactName.trim(),
            contactEmail: contactEmail.trim(),
            schoolCount: Number(schoolCount) || 1,
            learnerCount: Number(learnerCount) || 100,
            estimatedAnnualTotal: estimatedInstitutionalTotal,
            notes: salesNotes.trim(),
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'salesInquiries');
        }
      }

      setSalesReceipt(
        `${data.receiptId}: ${data.message} Estimated annual license: $${estimatedInstitutionalTotal.toLocaleString()}.`
      );
      setOrgName('');
      setContactName('');
      setContactEmail('');
      setSalesNotes('');
    } catch (err) {
      setSalesError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSalesSubmitting(false);
    }
  }

  async function handleTutorApply(e: React.FormEvent) {
    e.preventDefault();
    setTutorError(null);
    setTutorReceipt(null);
    setTutorSubmitting(true);
    try {
      const subjectList = tutorSubjects
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await safeFetchJson<{ applicationId: string; message: string }>(
        '/api/tutor-applications',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fullName: tutorName,
            email: tutorEmail,
            subjects: subjectList,
            hourlyRate: tutorRate,
            meetingPlatform: tutorPlatform,
          }),
        }
      );
      setTutorReceipt(`${data.applicationId}: ${data.message}`);
      setTutorName('');
      setTutorEmail('');
    } catch (err) {
      setTutorError(err instanceof Error ? err.message : 'Application failed.');
    } finally {
      setTutorSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#F8FAFC]/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActivePage('home')}
            className="font-display text-xl font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
          >
            AkiliSmart
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setActivePage('home')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activePage === 'home'
                  ? 'border-[#059669] text-[#0F172A]'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => setActivePage('schools')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activePage === 'schools'
                  ? 'border-[#059669] text-[#0F172A]'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Schools &amp; Governments
            </button>
            <button
              type="button"
              onClick={() => setActivePage('pricing')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activePage === 'pricing'
                  ? 'border-[#059669] text-[#0F172A]'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => setActivePage('become-tutor')}
              className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                activePage === 'become-tutor'
                  ? 'border-[#059669] text-[#0F172A]'
                  : 'border-transparent hover:text-[#0F172A]'
              }`}
            >
              Become a Tutor
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={onEnterApp}
                className="px-4 py-2 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Learning Space
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="px-4 py-2 bg-[#0F172A] text-white text-sm font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {signingIn ? 'Signing in...' : 'Sign In with Google'}
              </button>
            )}
          </div>
        </div>
        {/* Mobile page nav */}
        <div className="md:hidden border-t border-slate-200 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-slate-600">
          <button type="button" onClick={() => setActivePage('home')} className="whitespace-nowrap shrink-0 py-1">
            Home
          </button>
          <button type="button" onClick={() => setActivePage('schools')} className="whitespace-nowrap shrink-0 py-1">
            Schools &amp; Governments
          </button>
          <button type="button" onClick={() => setActivePage('pricing')} className="whitespace-nowrap shrink-0 py-1">
            Pricing
          </button>
          <button type="button" onClick={() => setActivePage('become-tutor')} className="whitespace-nowrap shrink-0 py-1">
            Become a Tutor
          </button>
        </div>
      </header>

      <main className="flex-1">
        {activePage === 'home' && (
          <div>
            {/* Hero Section */}
            <section className="max-w-7xl mx-auto px-6 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center">
                <p className="text-xs font-medium text-slate-500 mb-3">
                  For learners · Parents · Tutors · Schools · Ministries of Education
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-[#0F172A] leading-[1.1] mb-5"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
                >
                  Homework help that teaches the method, not just the answer.
                </h1>
                <p className="text-base text-slate-600 leading-relaxed max-w-xl mb-8">
                  AkiliSmart turns uploaded worksheets and past marked exams into guided practice.
                  Answers stay hidden while learners receive step-by-step walkthroughs, two similar
                  worked examples, subject insights, custom exams, and live tutoring.
                </p>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={user ? onEnterApp : onSignIn}
                    className="inline-flex items-center gap-2 px-6 py-3 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {user ? 'Go to Family & Learner App' : 'Start Family Account'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivePage('schools')}
                    className="inline-flex items-center gap-2 px-5 py-3 bg-white border border-slate-200 text-slate-800 text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Schools &amp; Governments
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6">
                <div className="relative h-full min-h-[320px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
                  <img
                    src="/src/assets/images/hero_learning_workspace_1796134583128.jpg"
                    alt="Sunlit study desk with geometry tablet and open notebook"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-6">
                    <p className="text-xs font-medium text-emerald-300 mb-1">
                      Guided Study Workspace
                    </p>
                    <p className="text-sm text-white font-medium">
                      Subjects · Guided Homework · Exam Generator · Live Tutors
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Full-Width Key Economics Strip */}
            <section className="border-y border-slate-200 bg-white">
              <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1">Family Plan</p>
                  <p className="font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                    $14.99 / mo
                  </p>
                  <p className="text-xs text-slate-600 mt-1">Or $149 per year per learner</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1">School License</p>
                  <p className="font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                    $10,000 / yr
                  </p>
                  <p className="text-xs text-slate-600 mt-1">Up to 500 learners &amp; teacher insights</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1">Deterministic Marking</p>
                  <p className="font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                    0 AI calls
                  </p>
                  <p className="text-xs text-slate-600 mt-1">MCQ, numeric &amp; short exact marked in code</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1">Mistake Coaching</p>
                  <p className="font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                    2 examples
                  </p>
                  <p className="text-xs text-slate-600 mt-1">Worked in the worksheet’s own method</p>
                </div>
              </div>
            </section>

            {/* Animated Interactive Product Tour */}
            <section className="max-w-7xl mx-auto px-6 py-16">
              <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
                <div>
                  <p className="text-xs font-medium text-[#059669] mb-2">Interactive Product Tour</p>
                  <h2 className="font-display text-3xl font-bold tracking-tight text-[#0F172A]">
                    See how a worksheet turns into mastery
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setTourPlaying((p) => !p)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {tourPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {tourPlaying ? 'Pause Tour' : 'Play Tour'}
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
                {/* Step selector */}
                <div className="lg:col-span-5 flex flex-col gap-3">
                  {TOUR_STEPS.map((step, idx) => {
                    const isActive = idx === tourIndex;
                    return (
                      <button
                        key={step.id}
                        type="button"
                        onClick={() => {
                          setTourIndex(idx);
                          setTourPlaying(false);
                        }}
                        className={`text-left p-5 rounded-xl border transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-white border-[#059669]'
                            : 'bg-slate-50/70 border-slate-200 hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3 mb-1.5">
                          <span className="font-mono text-xs font-semibold text-[#059669]">
                            {step.stepLabel}
                          </span>
                          <ChevronRight
                            className={`w-4 h-4 ${isActive ? 'text-[#059669]' : 'text-slate-400'}`}
                          />
                        </div>
                        <h3 className="font-display text-base font-semibold text-[#0F172A] mb-1">
                          {step.title}
                        </h3>
                        <p className="text-sm text-slate-600 leading-relaxed">{step.summary}</p>
                      </button>
                    );
                  })}
                </div>

                {/* Animated visual stage */}
                <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 lg:p-8 flex flex-col justify-between">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center mb-6">
                    <div className="sm:col-span-5 aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                      <img
                        src="/src/assets/images/tour_worksheet_scan_1796134582986.jpg"
                        alt="Sample printed algebra worksheet"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="sm:col-span-7">
                      <p className="font-mono text-xs text-slate-500 mb-1">
                        {activeTour.stepLabel}
                      </p>
                      <h3 className="font-display text-xl font-bold text-[#0F172A] mb-2">
                        {activeTour.title}
                      </h3>
                      <p className="text-sm text-slate-600 leading-relaxed">
                        {activeTour.summary}
                      </p>
                    </div>
                  </div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeTour.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.2 }}
                      className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-5"
                    >
                      <p className="text-xs font-semibold text-slate-500 mb-3">
                        {activeTour.previewHeading}
                      </p>
                      <div className="divide-y divide-slate-200">
                        {activeTour.previewRows.map((row) => (
                          <div
                            key={row.label}
                            className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm"
                          >
                            <span className="font-medium text-[#0F172A]">{row.label}</span>
                            <span className="font-mono text-xs text-[#065F46] tabular-nums">
                              {row.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>
            </section>

            {/* Featured Tutors Preview */}
            <section className="max-w-7xl mx-auto px-6 pb-16">
              <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
                <div>
                  <p className="text-xs font-medium text-[#059669] mb-2">Human + AI Support</p>
                  <h2 className="font-display text-3xl font-bold tracking-tight text-[#0F172A]">
                    Vetted tutors who assign &amp; review inside AkiliSmart
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage('become-tutor')}
                  className="text-sm font-semibold text-[#059669] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                >
                  Apply as a tutor
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {STARTER_TUTOR_PREVIEW.map((t) => (
                  <div
                    key={t.id}
                    className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center gap-4 mb-4">
                        <img
                          src={t.avatarUrl}
                          alt={t.displayName}
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <h3 className="font-display text-base font-semibold text-[#0F172A] truncate">
                            {t.displayName}
                          </h3>
                          <p className="text-xs text-slate-500 truncate">
                            {t.subjects.join(' · ')}
                          </p>
                        </div>
                      </div>
                      <p className="text-sm text-slate-600 leading-relaxed mb-4">{t.bio}</p>
                    </div>
                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        ${t.hourlyRate}/hr
                      </span>
                      <span>
                        {t.meetingPlatform} · {t.rating} ({t.reviewCount} reviews)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activePage === 'schools' && (
          <section className="max-w-7xl mx-auto px-6 py-14">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
              <div className="lg:col-span-6">
                <p className="text-xs font-medium text-[#059669] mb-2">
                  Schools &amp; Governments
                </p>
                <h1
                  className="font-display text-4xl font-bold tracking-tight text-[#0F172A] mb-5"
                  style={{ textWrap: 'balance' }}
                >
                  Bring structured AI homework coaching to every classroom.
                </h1>
                <p className="text-base text-slate-600 leading-relaxed mb-8">
                  School administrators add classes and learners under one predictable annual rate.
                  Teachers see real-time strengths, areas to improve, and suggested practice tasks
                  for every student. Governments pay the standard school rate for each school they
                  sponsor or recommend.
                </p>

                <div className="space-y-6 border-t border-slate-200 pt-6">
                  <div className="flex items-start gap-4">
                    <BookOpen className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-[#0F172A]">
                        01. $10,000 / year per school (up to 500 learners)
                      </h3>
                      <p className="text-sm text-slate-600 mt-1">
                        Includes unlimited subjects, worksheet caching, deterministic code-based
                        marking, and subject insight dashboards.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-4">
                    <Users className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-[#0F172A]">
                        02. Government &amp; Ministry Rollouts
                      </h3>
                      <p className="text-sm text-slate-600 mt-1">
                        Ministries and regional education authorities sponsor partner schools at the
                        same $10,000/school annual rate with consolidated reporting.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-4">
                    <ShieldCheck className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-[#0F172A]">
                        03. Teacher-Ready Student Insights
                      </h3>
                      <p className="text-sm text-slate-600 mt-1">
                        Identify class-wide weaknesses like fractions or linear equations before term
                        exams.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Contact Sales Form */}
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-8">
                <h2 className="font-display text-xl font-bold text-[#0F172A] mb-2">
                  Contact Institutional Sales
                </h2>
                <p className="text-sm text-slate-600 mb-6">
                  Calculate your annual license and request onboarding for your school or district.
                </p>

                <form onSubmit={handleSalesSubmit} className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Organization Type
                    </label>
                    <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setOrgType('school')}
                        className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          orgType === 'school'
                            ? 'bg-white text-[#0F172A] shadow-sm'
                            : 'text-slate-600 hover:text-[#0F172A]'
                        }`}
                      >
                        Single School
                      </button>
                      <button
                        type="button"
                        onClick={() => setOrgType('government')}
                        className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                          orgType === 'government'
                            ? 'bg-white text-[#0F172A] shadow-sm'
                            : 'text-slate-600 hover:text-[#0F172A]'
                        }`}
                      >
                        Government / Ministry
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {orgType === 'school' ? 'School Name' : 'Ministry / Agency Name'}
                      </label>
                      <input
                        type="text"
                        required
                        value={orgName}
                        onChange={(e) => setOrgName(e.target.value)}
                        placeholder={orgType === 'school' ? 'Oakridge High School' : 'Ministry of Education'}
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Contact Name
                      </label>
                      <input
                        type="text"
                        required
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Dr. Grace Kariuki"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Work Email
                    </label>
                    <input
                      type="email"
                      required
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="principal@school.edu"
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Number of Schools
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        value={schoolCount}
                        onChange={(e) => setSchoolCount(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Total Learners
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={250000}
                        value={learnerCount}
                        onChange={(e) => setLearnerCount(Math.max(1, Number(e.target.value) || 1))}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                  </div>

                  <div className="bg-[#F8FAFC] border border-slate-200 rounded-lg p-4 flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-600">
                      Estimated Annual Rate ($10,000 / school up to 500 learners)
                    </span>
                    <span className="font-mono text-lg font-bold text-[#059669] tabular-nums">
                      ${estimatedInstitutionalTotal.toLocaleString()} / yr
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Rollout Notes (Optional)
                    </label>
                    <textarea
                      rows={3}
                      value={salesNotes}
                      onChange={(e) => setSalesNotes(e.target.value)}
                      placeholder="Target start term, grade levels, or curriculum standards..."
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                    />
                  </div>

                  {salesError && (
                    <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {salesError}
                    </p>
                  )}
                  {salesReceipt && (
                    <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      {salesReceipt}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={salesSubmitting}
                    className="w-full py-3 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {salesSubmitting ? 'Submitting...' : 'Request Institutional Onboarding'}
                  </button>
                </form>
              </div>
            </div>
          </section>
        )}

        {activePage === 'pricing' && (
          <section className="max-w-7xl mx-auto px-6 py-14">
            <div className="max-w-2xl mb-10">
              <p className="text-xs font-medium text-[#059669] mb-2">Transparent Pricing</p>
              <h1 className="font-display text-4xl font-bold tracking-tight text-[#0F172A] mb-3">
                Built for individual families, schools, and public systems.
              </h1>
              <p className="text-base text-slate-600 mb-6">
                Reuse of parsed worksheets, code-based marking, and shared practice banks keep
                AkiliSmart affordable at scale.
              </p>

              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => setBillingCadence('monthly')}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    billingCadence === 'monthly'
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Monthly Family Billing
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCadence('annual')}
                  className={`px-4 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    billingCadence === 'annual'
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  Annual Family Billing (Save 17%)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Families */}
              <div className="bg-white border border-[#059669] rounded-xl p-7 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-[#059669] mb-1">For Families</p>
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">
                    Learner Seat
                  </h2>
                  <p className="font-display text-3xl font-bold text-[#0F172A] tabular-nums mb-1">
                    {billingCadence === 'monthly' ? '$14.99 / mo' : '$149 / yr'}
                  </p>
                  <p className="text-xs text-slate-500 mb-6">
                    Per child · Child receives own invite &amp; login
                  </p>
                  <ul className="space-y-3 text-sm text-slate-700 mb-8">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Guided homework sessions with hidden answers &amp; 2 worked examples</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Subject insights from past marked homework &amp; exams</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Custom exam generator &amp; reusable practice bank</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Parent &amp; child &ldquo;Who’s learning today?&rdquo; switcher</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={user ? onEnterApp : onSignIn}
                  className="w-full py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] transition-colors cursor-pointer"
                >
                  {user ? 'Manage Family Seats' : 'Start Family Plan'}
                </button>
              </div>

              {/* Schools */}
              <div className="bg-white border border-slate-200 rounded-xl p-7 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-slate-500 mb-1">For Schools</p>
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">
                    Campus License
                  </h2>
                  <p className="font-display text-3xl font-bold text-[#0F172A] tabular-nums mb-1">
                    $10,000 / yr
                  </p>
                  <p className="text-xs text-slate-500 mb-6">Up to 500 learners per school</p>
                  <ul className="space-y-3 text-sm text-slate-700 mb-8">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>School admin portal for classes and student rosters</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Teacher insights per student &amp; suggested weak-area drills</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Shared worksheet &amp; walkthrough cache across the school</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage('schools')}
                  className="w-full py-2.5 bg-slate-900 text-white text-sm font-semibold rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Contact School Sales
                </button>
              </div>

              {/* Governments & Tutors */}
              <div className="bg-white border border-slate-200 rounded-xl p-7 flex flex-col justify-between">
                <div>
                  <p className="text-xs font-semibold text-slate-500 mb-1">
                    For Governments &amp; Tutors
                  </p>
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">
                    Public &amp; Marketplace
                  </h2>
                  <p className="font-display text-3xl font-bold text-[#0F172A] tabular-nums mb-1">
                    $10,000 / school
                  </p>
                  <p className="text-xs text-slate-500 mb-6">
                    Governments pay school rate per recommended school
                  </p>
                  <ul className="space-y-3 text-sm text-slate-700 mb-8">
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Ministries sponsor selected schools at $10,000/yr each</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Tutors set hourly rates and teach via Zoom or Google Meet</span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <Check className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
                      <span>Tutors earn 15% referral commission when bringing in families</span>
                    </li>
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage('become-tutor')}
                  className="w-full py-2.5 bg-white border border-slate-300 text-[#0F172A] text-sm font-semibold rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Explore Tutor Program
                </button>
              </div>
            </div>
          </section>
        )}

        {activePage === 'become-tutor' && (
          <section className="max-w-7xl mx-auto px-6 py-14">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
              <div className="lg:col-span-6">
                <p className="text-xs font-medium text-[#059669] mb-2">Tutor Marketplace</p>
                <h1
                  className="font-display text-4xl font-bold tracking-tight text-[#0F172A] mb-5"
                  style={{ textWrap: 'balance' }}
                >
                  Teach live on Zoom or Google Meet. Assign &amp; review inside AkiliSmart.
                </h1>
                <p className="text-base text-slate-600 leading-relaxed mb-8">
                  Set your own hourly rate, review each learner’s subject insights before class,
                  assign targeted homework inside AkiliSmart, and earn referral commissions when you
                  invite new families to the platform.
                </p>

                <div className="space-y-5 border-t border-slate-200 pt-6">
                  <div className="flex items-start gap-3.5">
                    <Video className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-[#0F172A]">
                        Live Lessons on Your Preferred Tool
                      </h3>
                      <p className="text-sm text-slate-600 mt-1">
                        Host lessons over Zoom or Google Meet while assignments, submissions, and
                        learner reviews live inside AkiliSmart.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-3.5">
                    <Users className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
                    <div>
                      <h3 className="font-display text-base font-semibold text-[#0F172A]">
                        Hourly Payouts + Family Referral Commission
                      </h3>
                      <p className="text-sm text-slate-600 mt-1">
                        Earn 85% of every booked tutoring hour plus a recurring 15% referral
                        commission on family subscriptions you bring in.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-8">
                <h2 className="font-display text-xl font-bold text-[#0F172A] mb-2">
                  Apply to Become an AkiliSmart Tutor
                </h2>
                <p className="text-sm text-slate-600 mb-6">
                  Submit your application below or sign in to publish your live tutor profile.
                </p>

                <form onSubmit={handleTutorApply} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={tutorName}
                        onChange={(e) => setTutorName(e.target.value)}
                        placeholder="Samuel Adeyemi"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Email Address
                      </label>
                      <input
                        type="email"
                        required
                        value={tutorEmail}
                        onChange={(e) => setTutorEmail(e.target.value)}
                        placeholder="samuel@tutors.org"
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Subjects (comma-separated)
                    </label>
                    <input
                      type="text"
                      required
                      value={tutorSubjects}
                      onChange={(e) => setTutorSubjects(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Hourly Rate (USD)
                      </label>
                      <input
                        type="number"
                        min={10}
                        max={250}
                        value={tutorRate}
                        onChange={(e) => setTutorRate(Math.max(10, Number(e.target.value) || 25))}
                        className="w-full px-3.5 py-2.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Video Lesson Platform
                      </label>
                      <select
                        value={tutorPlatform}
                        onChange={(e) =>
                          setTutorPlatform(e.target.value === 'Google Meet' ? 'Google Meet' : 'Zoom')
                        }
                        className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#059669]"
                      >
                        <option value="Zoom">Zoom</option>
                        <option value="Google Meet">Google Meet</option>
                      </select>
                    </div>
                  </div>

                  {tutorError && (
                    <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {tutorError}
                    </p>
                  )}
                  {tutorReceipt && (
                    <p className="text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                      {tutorReceipt}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={tutorSubmitting}
                    className="w-full py-3 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    {tutorSubmitting ? 'Submitting Application...' : 'Submit Tutor Application'}
                  </button>
                </form>
              </div>
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span className="font-display font-semibold text-[#0F172A]">AkiliSmart</span>
          <div className="flex items-center gap-6">
            <button type="button" onClick={() => setActivePage('home')} className="hover:text-[#0F172A] cursor-pointer">
              Product Tour
            </button>
            <button type="button" onClick={() => setActivePage('schools')} className="hover:text-[#0F172A] cursor-pointer">
              Schools &amp; Governments
            </button>
            <button type="button" onClick={() => setActivePage('pricing')} className="hover:text-[#0F172A] cursor-pointer">
              Pricing
            </button>
            <button type="button" onClick={() => setActivePage('become-tutor')} className="hover:text-[#0F172A] cursor-pointer">
              Become a Tutor
            </button>
          </div>
          <span>© 2026 AkiliSmart Learning Systems</span>
        </div>
      </footer>
    </div>
  );
};
