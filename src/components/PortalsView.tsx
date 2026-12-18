import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Building2,
  CreditCard,
  GraduationCap,
  Plus,
  Users,
  Video,
} from 'lucide-react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError } from '../lib/firebase';
import {
  CommissionRecord,
  Exam,
  HomeworkSession,
  LearnerProfile,
  OperationType,
  PastWork,
  School,
  SchoolClass,
  SchoolStudent,
  Subject,
  TutorBooking,
  TutorProfile,
} from '../types/akili';

interface PortalsViewProps {
  user: User;
  mode: 'parent' | 'tutor' | 'school';
  learners: LearnerProfile[];
  onBack: () => void;
}

export const PortalsView: React.FC<PortalsViewProps> = ({
  user,
  mode,
  learners,
  onBack,
}) => {
  // Parent portal data
  const [parentBookings, setParentBookings] = useState<TutorBooking[]>([]);
  const [parentSubjects, setParentSubjects] = useState<Subject[]>([]);
  const [parentPastWorks, setParentPastWorks] = useState<PastWork[]>([]);
  const [parentSessions, setParentSessions] = useState<HomeworkSession[]>([]);
  const [parentExams, setParentExams] = useState<Exam[]>([]);
  const [referralTutorCode, setReferralTutorCode] = useState('');
  const [referralNotice, setReferralNotice] = useState<string | null>(null);

  // Tutor portal data
  const [myTutorProfile, setMyTutorProfile] = useState<TutorProfile | null>(null);
  const [tutorBookings, setTutorBookings] = useState<TutorBooking[]>([]);
  const [commissions, setCommissions] = useState<CommissionRecord[]>([]);
  const [tutorForm, setTutorForm] = useState({
    displayName: user.displayName || '',
    headline: 'Experienced STEM & Exam Coach',
    bio: 'Personalized live lessons over Zoom or Google Meet with structured assignments inside AkiliSmart.',
    subjects: 'Mathematics, Physics',
    hourlyRate: 35,
    meetingPlatform: 'Zoom' as 'Zoom' | 'Google Meet',
  });
  const [savingTutor, setSavingTutor] = useState(false);
  const [newAssignmentTitle, setNewAssignmentTitle] = useState<Record<string, string>>({});
  const [newAssignmentNote, setNewAssignmentNote] = useState<Record<string, string>>({});
  const [reviewFeedback, setReviewFeedback] = useState<Record<string, string>>({});

  // School portal data
  const [schools, setSchools] = useState<School[]>([]);
  const [selectedSchoolId, setSelectedSchoolId] = useState<string>('');
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [students, setStudents] = useState<SchoolStudent[]>([]);
  const [schoolForm, setSchoolForm] = useState({
    schoolName: '',
    region: '',
    sponsoredByGov: false,
    govProgramName: '',
  });
  const [classForm, setClassForm] = useState({
    className: '',
    grade: 'Grade 8',
    subjectName: 'Mathematics',
    teacherName: '',
  });
  const [studentForm, setStudentForm] = useState({
    classId: '',
    studentName: '',
    grade: 'Grade 8',
    averageScore: 76,
    strengths: 'Linear equations, Algebraic notation',
    areasToImprove: 'Fractions, Word problems',
    suggestedPractice: 'Fractions, Linear Equations',
  });

  // Load Parent bookings & learner subject insights
  useEffect(() => {
    if (mode !== 'parent') return;
    const uBookings = onSnapshot(
      query(collection(db, 'tutorBookings'), where('parentUid', '==', user.uid)),
      (snap) => setParentBookings(snap.docs.map((d) => ({ id: d.id, ...d.data() } as TutorBooking))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'tutorBookings')
    );
    const uSubjects = onSnapshot(
      query(collection(db, 'subjects'), where('ownerUid', '==', user.uid)),
      (snap) => setParentSubjects(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Subject))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'subjects')
    );
    const uWorks = onSnapshot(
      query(collection(db, 'pastWorks'), where('ownerUid', '==', user.uid)),
      (snap) => setParentPastWorks(snap.docs.map((d) => ({ id: d.id, ...d.data() } as PastWork))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'pastWorks')
    );
    const uSessions = onSnapshot(
      query(collection(db, 'homeworkSessions'), where('ownerUid', '==', user.uid)),
      (snap) =>
        setParentSessions(snap.docs.map((d) => ({ id: d.id, ...d.data() } as HomeworkSession))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'homeworkSessions')
    );
    const uExams = onSnapshot(
      query(collection(db, 'exams'), where('ownerUid', '==', user.uid)),
      (snap) => setParentExams(snap.docs.map((d) => ({ id: d.id, ...d.data() } as Exam))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'exams')
    );

    return () => {
      uBookings();
      uSubjects();
      uWorks();
      uSessions();
      uExams();
    };
  }, [mode, user.uid]);

  // Load Tutor workspace data
  useEffect(() => {
    if (mode !== 'tutor') return;
    const u1 = onSnapshot(
      query(collection(db, 'tutors'), where('userId', '==', user.uid)),
      (snap) => {
        if (!snap.empty) {
          const docData = { id: snap.docs[0].id, ...snap.docs[0].data() } as TutorProfile;
          setMyTutorProfile(docData);
          setTutorForm({
            displayName: docData.displayName,
            headline: docData.headline,
            bio: docData.bio || '',
            subjects: docData.subjects.join(', '),
            hourlyRate: docData.hourlyRate,
            meetingPlatform: docData.meetingPlatform,
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'tutors')
    );

    const u2 = onSnapshot(
      query(collection(db, 'tutorBookings'), where('tutorOwnerUid', '==', user.uid)),
      (snap) => setTutorBookings(snap.docs.map((d) => ({ id: d.id, ...d.data() } as TutorBooking))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'tutorBookings')
    );

    const u3 = onSnapshot(
      query(collection(db, 'commissions'), where('tutorOwnerUid', '==', user.uid)),
      (snap) => setCommissions(snap.docs.map((d) => ({ id: d.id, ...d.data() } as CommissionRecord))),
      (err) => handleFirestoreError(err, OperationType.LIST, 'commissions')
    );

    return () => {
      u1();
      u2();
      u3();
    };
  }, [mode, user.uid]);

  // Load School portal data
  useEffect(() => {
    if (mode !== 'school') return;
    return onSnapshot(
      query(collection(db, 'schools'), where('adminUid', '==', user.uid)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as School));
        setSchools(list);
        if (list.length > 0 && !selectedSchoolId) {
          setSelectedSchoolId(list[0].id);
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'schools')
    );
  }, [mode, user.uid]);

  useEffect(() => {
    if (mode !== 'school' || !selectedSchoolId) return;
    const u1 = onSnapshot(
      query(
        collection(db, 'schools', selectedSchoolId, 'classes'),
        where('adminUid', '==', user.uid)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as SchoolClass));
        setClasses(list);
        if (list.length > 0 && !studentForm.classId) {
          setStudentForm((prev) => ({ ...prev, classId: list[0].id }));
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `schools/${selectedSchoolId}/classes`)
    );

    const u2 = onSnapshot(
      query(
        collection(db, 'schools', selectedSchoolId, 'students'),
        where('adminUid', '==', user.uid)
      ),
      (snap) => setStudents(snap.docs.map((d) => ({ id: d.id, ...d.data() } as SchoolStudent))),
      (err) => handleFirestoreError(err, OperationType.LIST, `schools/${selectedSchoolId}/students`)
    );

    return () => {
      u1();
      u2();
    };
  }, [mode, selectedSchoolId, user.uid]);

  // Parent Actions
  async function handleTogglePlan(learner: LearnerProfile) {
    const nextType = learner.planType === 'annual' ? 'monthly' : 'annual';
    const nextAmount = nextType === 'annual' ? 149 : 14.99;
    try {
      await updateDoc(doc(db, 'learners', learner.id), {
        planType: nextType,
        planAmount: nextAmount,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `learners/${learner.id}`);
    }
  }

  async function handleApplyReferral(e: React.FormEvent) {
    e.preventDefault();
    setReferralNotice(null);
    const code = referralTutorCode.trim().toUpperCase();
    if (!code) return;
    try {
      await addDoc(collection(db, 'commissions'), {
        tutorOwnerUid: user.uid,
        tutorName: `Referral (${code})`,
        sourceType: 'family_referral',
        description: `Family plan referral credit applied (${code})`,
        grossAmount: 149,
        commissionAmount: 22.35,
        status: 'pending',
        createdAt: serverTimestamp(),
      });
      setReferralNotice(`Referral code ${code} recorded — $22.35 tutor commission logged.`);
      setReferralTutorCode('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'commissions');
    }
  }

  // Tutor Actions
  async function handleSaveTutorProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingTutor(true);
    const subjectArr = tutorForm.subjects
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);

    try {
      if (myTutorProfile) {
        await updateDoc(doc(db, 'tutors', myTutorProfile.id), {
          displayName: tutorForm.displayName.trim(),
          headline: tutorForm.headline.trim(),
          bio: tutorForm.bio.trim(),
          subjects: subjectArr,
          hourlyRate: Number(tutorForm.hourlyRate) || 30,
          meetingPlatform: tutorForm.meetingPlatform,
          isPublic: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        await addDoc(collection(db, 'tutors'), {
          userId: user.uid,
          displayName: tutorForm.displayName.trim(),
          headline: tutorForm.headline.trim(),
          bio: tutorForm.bio.trim(),
          subjects: subjectArr.length > 0 ? subjectArr : ['Mathematics'],
          hourlyRate: Number(tutorForm.hourlyRate) || 30,
          avatarUrl: '/src/assets/images/tutor_avatar_david_1796134583255.jpg',
          meetingPlatform: tutorForm.meetingPlatform,
          rating: 5.0,
          reviewCount: 0,
          referralCode: `TUT-${user.uid.slice(0, 5).toUpperCase()}`,
          isPublic: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'tutors');
    } finally {
      setSavingTutor(false);
    }
  }

  async function handleAddAssignment(booking: TutorBooking) {
    const title = (newAssignmentTitle[booking.id] || '').trim();
    const instructions = (newAssignmentNote[booking.id] || '').trim();
    if (!title) return;

    const updated = [
      ...booking.assignments,
      {
        id: `asg_${Date.now()}`,
        title,
        instructions: instructions || 'Complete inside AkiliSmart before our next call.',
        dueDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
        status: 'assigned' as const,
      },
    ];

    try {
      await updateDoc(doc(db, 'tutorBookings', booking.id), {
        assignments: updated,
        updatedAt: serverTimestamp(),
      });
      setNewAssignmentTitle((prev) => ({ ...prev, [booking.id]: '' }));
      setNewAssignmentNote((prev) => ({ ...prev, [booking.id]: '' }));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tutorBookings/${booking.id}`);
    }
  }

  async function handleReviewAssignment(booking: TutorBooking, assignmentId: string) {
    const fbKey = `${booking.id}_${assignmentId}`;
    const feedback = (reviewFeedback[fbKey] || '').trim();
    if (!feedback) return;

    const updated = booking.assignments.map((a) =>
      a.id === assignmentId
        ? { ...a, status: 'reviewed' as const, tutorFeedback: feedback }
        : a
    );
    try {
      await updateDoc(doc(db, 'tutorBookings', booking.id), {
        assignments: updated,
        updatedAt: serverTimestamp(),
      });
      setReviewFeedback((prev) => ({ ...prev, [fbKey]: '' }));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tutorBookings/${booking.id}`);
    }
  }

  // School Actions
  async function handleCreateSchool(e: React.FormEvent) {
    e.preventDefault();
    if (!schoolForm.schoolName.trim()) return;
    try {
      const ref = await addDoc(collection(db, 'schools'), {
        adminUid: user.uid,
        schoolName: schoolForm.schoolName.trim(),
        region: schoolForm.region.trim() || 'National District',
        sponsoredByGov: schoolForm.sponsoredByGov,
        govProgramName: schoolForm.govProgramName.trim(),
        annualRate: 10000,
        maxLearners: 500,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedSchoolId(ref.id);
      setSchoolForm({ schoolName: '', region: '', sponsoredByGov: false, govProgramName: '' });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'schools');
    }
  }

  async function handleCreateClass(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSchoolId || !classForm.className.trim()) return;
    try {
      await addDoc(collection(db, 'schools', selectedSchoolId, 'classes'), {
        schoolId: selectedSchoolId,
        adminUid: user.uid,
        className: classForm.className.trim(),
        grade: classForm.grade.trim(),
        subjectName: classForm.subjectName.trim(),
        teacherName: classForm.teacherName.trim() || 'Lead Teacher',
        createdAt: serverTimestamp(),
      });
      setClassForm({ ...classForm, className: '', teacherName: '' });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `schools/${selectedSchoolId}/classes`);
    }
  }

  async function handleAddStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedSchoolId || !studentForm.studentName.trim() || !studentForm.classId) return;
    try {
      await addDoc(collection(db, 'schools', selectedSchoolId, 'students'), {
        schoolId: selectedSchoolId,
        adminUid: user.uid,
        classId: studentForm.classId,
        studentName: studentForm.studentName.trim(),
        grade: studentForm.grade.trim(),
        averageScore: Number(studentForm.averageScore) || 75,
        strengths: studentForm.strengths
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10),
        areasToImprove: studentForm.areasToImprove
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10),
        suggestedPractice: studentForm.suggestedPractice
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setStudentForm({ ...studentForm, studentName: '' });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `schools/${selectedSchoolId}/students`);
    }
  }

  const activeSchool = schools.find((s) => s.id === selectedSchoolId) || schools[0] || null;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0F172A] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <span className="font-display text-lg font-bold text-[#0F172A]">
              {mode === 'parent' && 'Parent Billing & Referrals'}
              {mode === 'tutor' && 'Tutor Workspace & Commissions'}
              {mode === 'school' && 'School & Teacher Portal'}
            </span>
          </div>
          <span className="text-xs text-slate-500 truncate">{user.email}</span>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-10 space-y-8">
        {/* PARENT SUBSCRIPTIONS & PAYMENTS */}
        {mode === 'parent' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <p className="text-xs text-slate-500 mb-1">Active Learner Seats</p>
                <p className="font-display text-3xl font-bold tabular-nums">{learners.length}</p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <p className="text-xs text-slate-500 mb-1">Family Plan Pricing</p>
                <p className="font-display text-xl font-bold tabular-nums">
                  $14.99/mo or $149/yr
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <p className="text-xs text-slate-500 mb-1">Tutoring Spend</p>
                <p className="font-display text-3xl font-bold text-[#059669] tabular-nums">
                  $
                  {parentBookings
                    .reduce((acc, b) => acc + (b.totalAmount || 0), 0)
                    .toFixed(2)}
                </p>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#0F172A] flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-[#059669]" />
                Child Subscriptions
              </h2>
              {learners.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No children added yet. Return to &ldquo;Who’s learning today?&rdquo; to add a
                  child.
                </p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {learners.map((l) => (
                    <div
                      key={l.id}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div>
                        <p className="font-semibold text-sm text-[#0F172A]">
                          {l.name} · {l.grade}
                        </p>
                        <p className="text-xs text-slate-500">
                          Invite email: {l.inviteEmail} · Status: {l.subscriptionStatus}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                          {l.planType === 'annual' ? '$149 / yr' : '$14.99 / mo'}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleTogglePlan(l)}
                          className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                        >
                          Switch to {l.planType === 'annual' ? 'Monthly ($14.99)' : 'Annual ($149)'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Learner Subject Insights & Memory */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div>
                <h2 className="font-display text-lg font-bold text-[#0F172A] flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-[#059669]" />
                  Learner Subject Insights &amp; Memory
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Live overview of each child&apos;s subject progress, strengths, areas to improve, and topics studied.
                </p>
              </div>

              {parentSubjects.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No subjects recorded yet. When a learner adds subjects or uploads homework, their insights appear here automatically.
                </p>
              ) : (
                <div className="space-y-6">
                  {learners.map((learner) => {
                    const childSubjects = parentSubjects.filter((s) => s.learnerId === learner.id);
                    if (childSubjects.length === 0) return null;

                    return (
                      <div key={learner.id} className="space-y-3">
                        <h3 className="text-sm font-bold text-[#0F172A] border-b border-slate-100 pb-2">
                          {learner.name} · {learner.grade}
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {childSubjects.map((subj) => {
                            const subjWorks = parentPastWorks.filter((w) => w.subjectId === subj.id);
                            const subjSessions = parentSessions.filter(
                              (s) => s.subjectId === subj.id && s.status !== 'in_progress'
                            );
                            const subjExams = parentExams.filter(
                              (ex) => ex.subjectId === subj.id && ex.status === 'completed'
                            );

                            const scores: number[] = [
                              ...subjWorks.map((w) =>
                                w.maxScore > 0 ? Math.round((w.score / w.maxScore) * 100) : 0
                              ),
                              ...subjSessions.map((s) =>
                                s.maxScore > 0
                                  ? Math.round(((s.finalScore ?? s.initialScore ?? 0) / s.maxScore) * 100)
                                  : 0
                              ),
                              ...subjExams.map((ex) =>
                                ex.maxScore > 0 ? Math.round(((ex.score ?? 0) / ex.maxScore) * 100) : 0
                              ),
                            ];
                            const avgScore =
                              scores.length > 0
                                ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
                                : null;

                            const strengths = Array.from(
                              new Set([
                                ...(subj.strengths || []),
                                ...subjWorks.flatMap((w) => w.strengths || []),
                                ...subjExams.flatMap((ex) => ex.strengths || []),
                              ])
                            );
                            const areasToImprove = Array.from(
                              new Set([
                                ...(subj.areasToImprove || []),
                                ...subjWorks.flatMap((w) => w.weaknesses || []),
                                ...subjExams.flatMap((ex) => ex.areasToImprove || []),
                              ])
                            );
                            const learnedTopics = Array.from(new Set(subj.learnedTopics || []));

                            return (
                              <div
                                key={subj.id}
                                className="border border-slate-200 rounded-xl p-4 bg-[#F8FAFC] space-y-3"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div>
                                    <p className="font-display text-base font-bold text-[#0F172A]">
                                      {subj.name}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      {subj.grade} · {scores.length} evaluated {scores.length === 1 ? 'item' : 'items'}
                                      {subj.readingNotes ? ' · Reading notes saved' : ''}
                                    </p>
                                  </div>
                                  <span className="font-mono text-sm font-bold text-[#059669] tabular-nums">
                                    {avgScore !== null ? `${avgScore}% avg` : 'No scores yet'}
                                  </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                                    <p className="font-semibold text-[#059669] mb-1">Good at</p>
                                    <p className="text-slate-700 leading-relaxed">
                                      {strengths.length > 0
                                        ? strengths.join(', ')
                                        : 'Builds automatically after marked work'}
                                    </p>
                                  </div>
                                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                                    <p className="font-semibold text-amber-700 mb-1">
                                      Needs to improve on
                                    </p>
                                    <p className="text-slate-700 leading-relaxed">
                                      {areasToImprove.length > 0
                                        ? areasToImprove.join(', ')
                                        : 'No weak areas flagged yet'}
                                    </p>
                                  </div>
                                </div>

                                {learnedTopics.length > 0 && (
                                  <p className="text-xs text-slate-600">
                                    <span className="font-semibold text-[#0F172A]">Topics learned:</span>{' '}
                                    {learnedTopics.join(', ')}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  {parentSubjects.some((s) => !learners.some((l) => l.id === s.learnerId)) && (
                    <div className="space-y-3">
                      <h3 className="text-sm font-bold text-[#0F172A] border-b border-slate-100 pb-2">
                        Other Account Subjects
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {parentSubjects
                          .filter((s) => !learners.some((l) => l.id === s.learnerId))
                          .map((subj) => (
                            <div
                              key={subj.id}
                              className="border border-slate-200 rounded-xl p-4 bg-[#F8FAFC] space-y-2 text-xs"
                            >
                              <p className="font-display text-sm font-bold text-[#0F172A]">
                                {subj.name} ({subj.grade})
                              </p>
                              <p className="text-slate-700">
                                <span className="font-semibold text-[#059669]">Good at:</span>{' '}
                                {subj.strengths?.length ? subj.strengths.join(', ') : 'Pending evaluation'}
                              </p>
                              <p className="text-slate-700">
                                <span className="font-semibold text-amber-700">Needs work:</span>{' '}
                                {subj.areasToImprove?.length ? subj.areasToImprove.join(', ') : 'None flagged'}
                              </p>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Apply Tutor Referral Code
              </h2>
              <form onSubmit={handleApplyReferral} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  value={referralTutorCode}
                  onChange={(e) => setReferralTutorCode(e.target.value)}
                  placeholder="Enter tutor referral code (e.g. AMARA-FAM)"
                  className="flex-1 px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Apply Referral
                </button>
              </form>
              {referralNotice && (
                <p className="text-xs font-medium text-[#059669]">{referralNotice}</p>
              )}
            </div>
          </div>
        )}

        {/* TUTOR WORKSPACE */}
        {mode === 'tutor' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleSaveTutorProfile}
                className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-lg font-bold text-[#0F172A] flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-[#059669]" />
                  {myTutorProfile ? 'Your Live Tutor Profile' : 'Publish Tutor Profile'}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Display Name
                    </label>
                    <input
                      type="text"
                      required
                      value={tutorForm.displayName}
                      onChange={(e) => setTutorForm({ ...tutorForm, displayName: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Hourly Rate (USD)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={300}
                      value={tutorForm.hourlyRate}
                      onChange={(e) =>
                        setTutorForm({ ...tutorForm, hourlyRate: Number(e.target.value) || 30 })
                      }
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Headline
                  </label>
                  <input
                    type="text"
                    required
                    value={tutorForm.headline}
                    onChange={(e) => setTutorForm({ ...tutorForm, headline: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subjects (comma-separated)
                  </label>
                  <input
                    type="text"
                    required
                    value={tutorForm.subjects}
                    onChange={(e) => setTutorForm({ ...tutorForm, subjects: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Meeting Platform
                  </label>
                  <select
                    value={tutorForm.meetingPlatform}
                    onChange={(e) =>
                      setTutorForm({
                        ...tutorForm,
                        meetingPlatform:
                          e.target.value === 'Google Meet' ? 'Google Meet' : 'Zoom',
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="Zoom">Zoom</option>
                    <option value="Google Meet">Google Meet</option>
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={savingTutor}
                  className="px-5 py-2.5 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {savingTutor ? 'Saving...' : 'Save Marketplace Profile'}
                </button>
              </form>

              {/* Commission & Referral Ledger */}
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-lg font-bold text-[#0F172A]">
                    Commissions &amp; Referral Ledger
                  </h2>
                  <span className="font-mono text-sm font-bold text-[#059669] tabular-nums">
                    $
                    {commissions
                      .reduce((acc, c) => acc + (c.commissionAmount || 0), 0)
                      .toFixed(2)}{' '}
                    earned
                  </span>
                </div>
                {myTutorProfile?.referralCode && (
                  <p className="text-xs text-slate-600">
                    Share your family referral code:{' '}
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {myTutorProfile.referralCode}
                    </span>
                  </p>
                )}
                {commissions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Hourly tutoring commissions and family referral payouts appear here.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {commissions.map((c) => (
                      <div key={c.id} className="py-3 flex items-center justify-between text-xs">
                        <div>
                          <p className="font-semibold text-[#0F172A]">{c.description}</p>
                          <p className="text-slate-500">
                            {c.sourceType === 'family_referral' ? 'Family Referral' : 'Lesson'} ·{' '}
                            {c.status}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-[#059669] tabular-nums">
                          +${c.commissionAmount.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Tutor Assignments & Submissions */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-[#0F172A]">
                Booked Learners · Set &amp; Review Assignments
              </h2>
              {tutorBookings.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No active learner bookings yet. Families can hire you from the Tutor Marketplace.
                </p>
              ) : (
                tutorBookings.map((b) => (
                  <div
                    key={b.id}
                    className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-display text-base font-bold text-[#0F172A]">
                          {b.learnerName} · {b.subjectName}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {b.hoursBooked}h (${b.totalAmount}) · {b.meetingPlatform}
                        </p>
                      </div>
                      <a
                        href={b.meetingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#0F172A] text-white text-xs font-semibold rounded-lg"
                      >
                        <Video className="w-3.5 h-3.5" />
                        Launch {b.meetingPlatform}
                      </a>
                    </div>

                    <div className="space-y-2.5">
                      {b.assignments.map((asg) => {
                        const fbKey = `${b.id}_${asg.id}`;
                        return (
                          <div key={asg.id} className="p-3.5 bg-white border border-slate-200 rounded-lg space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-semibold text-[#0F172A]">{asg.title}</span>
                              <span className="font-mono text-slate-500">{asg.status}</span>
                            </div>
                            {asg.submissionNote && (
                              <p className="text-xs text-slate-700">
                                Learner submission: {asg.submissionNote}
                              </p>
                            )}
                            {asg.status === 'submitted' && (
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={reviewFeedback[fbKey] || ''}
                                  onChange={(e) =>
                                    setReviewFeedback((prev) => ({
                                      ...prev,
                                      [fbKey]: e.target.value,
                                    }))
                                  }
                                  placeholder="Write review feedback..."
                                  className="flex-1 px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleReviewAssignment(b, asg.id)}
                                  className="px-3 py-1.5 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                                >
                                  Send Review
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-200">
                      <input
                        type="text"
                        value={newAssignmentTitle[b.id] || ''}
                        onChange={(e) =>
                          setNewAssignmentTitle((prev) => ({ ...prev, [b.id]: e.target.value }))
                        }
                        placeholder="New assignment title..."
                        className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={newAssignmentNote[b.id] || ''}
                        onChange={(e) =>
                          setNewAssignmentNote((prev) => ({ ...prev, [b.id]: e.target.value }))
                        }
                        placeholder="Instructions..."
                        className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddAssignment(b)}
                        className="px-4 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        Set Assignment
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* SCHOOL & TEACHER PORTAL */}
        {mode === 'school' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <form
                onSubmit={handleCreateSchool}
                className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4"
              >
                <h2 className="font-display text-lg font-bold text-[#0F172A] flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-[#059669]" />
                  Register School ($10,000/yr · Up to 500 learners)
                </h2>
                <input
                  type="text"
                  required
                  value={schoolForm.schoolName}
                  onChange={(e) => setSchoolForm({ ...schoolForm, schoolName: e.target.value })}
                  placeholder="School Name (e.g. Riverside Academy)"
                  className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  value={schoolForm.region}
                  onChange={(e) => setSchoolForm({ ...schoolForm, region: e.target.value })}
                  placeholder="Region / District"
                  className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={schoolForm.sponsoredByGov}
                    onChange={(e) =>
                      setSchoolForm({ ...schoolForm, sponsoredByGov: e.target.checked })
                    }
                  />
                  Sponsored / recommended by Government Ministry ($10,000/yr rate)
                </label>
                {schoolForm.sponsoredByGov && (
                  <input
                    type="text"
                    value={schoolForm.govProgramName}
                    onChange={(e) =>
                      setSchoolForm({ ...schoolForm, govProgramName: e.target.value })
                    }
                    placeholder="Ministry / Government Program Name"
                    className="w-full px-3.5 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                )}
                <button
                  type="submit"
                  className="w-full py-2.5 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                >
                  Create School Portal
                </button>
              </form>

              {/* Active School Overview & Add Class */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                {!activeSchool ? (
                  <p className="text-sm text-slate-500">
                    Register a school on the left to add classes, enroll students, and view teacher
                    insights.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                      <div>
                        <h3 className="font-display text-lg font-bold text-[#0F172A]">
                          {activeSchool.schoolName}
                        </h3>
                        <p className="text-xs text-slate-500">
                          {activeSchool.region} ·{' '}
                          {activeSchool.sponsoredByGov
                            ? `Gov Sponsored (${activeSchool.govProgramName || 'Ministry'})`
                            : 'Direct School License'}{' '}
                          · {students.length}/{activeSchool.maxLearners} learners
                        </p>
                      </div>
                      <span className="font-mono text-sm font-bold text-[#059669] tabular-nums">
                        ${activeSchool.annualRate.toLocaleString()}/yr
                      </span>
                    </div>

                    <form onSubmit={handleCreateClass} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <input
                        type="text"
                        required
                        value={classForm.className}
                        onChange={(e) => setClassForm({ ...classForm, className: e.target.value })}
                        placeholder="Class (e.g. 8A Math)"
                        className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={classForm.grade}
                        onChange={(e) => setClassForm({ ...classForm, grade: e.target.value })}
                        placeholder="Grade"
                        className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={classForm.teacherName}
                        onChange={(e) =>
                          setClassForm({ ...classForm, teacherName: e.target.value })
                        }
                        placeholder="Teacher Name"
                        className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="px-3 py-2 bg-[#0F172A] text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Class
                      </button>
                    </form>

                    <div className="flex flex-wrap gap-2">
                      {classes.map((c) => (
                        <span
                          key={c.id}
                          className="text-xs text-slate-700 bg-[#F8FAFC] border border-slate-200 rounded-lg px-3 py-1.5"
                        >
                          {c.className} · {c.teacherName}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Enroll Students & Teacher Insights */}
            {activeSchool && classes.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
                <h2 className="font-display text-lg font-bold text-[#0F172A] flex items-center gap-2">
                  <Users className="w-5 h-5 text-[#059669]" />
                  Teacher Student Roster &amp; Subject Insights
                </h2>

                <form
                  onSubmit={handleAddStudent}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 p-4 bg-[#F8FAFC] border border-slate-200 rounded-xl"
                >
                  <select
                    value={studentForm.classId}
                    onChange={(e) => setStudentForm({ ...studentForm, classId: e.target.value })}
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.className}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={studentForm.studentName}
                    onChange={(e) =>
                      setStudentForm({ ...studentForm, studentName: e.target.value })
                    }
                    placeholder="Student Name"
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={studentForm.averageScore}
                    onChange={(e) =>
                      setStudentForm({ ...studentForm, averageScore: Number(e.target.value) })
                    }
                    placeholder="Avg %"
                    className="px-3 py-2 text-xs font-mono tabular-nums border border-slate-200 rounded-lg bg-white"
                  />
                  <input
                    type="text"
                    value={studentForm.areasToImprove}
                    onChange={(e) =>
                      setStudentForm({ ...studentForm, areasToImprove: e.target.value })
                    }
                    placeholder="Areas to improve"
                    className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 bg-[#059669] text-white text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    Enroll Student
                  </button>
                </form>

                {students.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Enroll students above to view per-student strengths, weak areas, and suggested
                    practice.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-3 pr-4 font-semibold">Student</th>
                          <th className="py-3 pr-4 font-semibold">Class</th>
                          <th className="py-3 pr-4 font-semibold">Strengths</th>
                          <th className="py-3 pr-4 font-semibold">Areas to Improve</th>
                          <th className="py-3 pr-4 font-semibold">Suggested Practice</th>
                          <th className="py-3 text-right font-semibold">Avg Score</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {students.map((st) => {
                          const cls = classes.find((c) => c.id === st.classId);
                          return (
                            <tr key={st.id}>
                              <td className="py-3 pr-4 font-semibold text-[#0F172A]">
                                {st.studentName}
                              </td>
                              <td className="py-3 pr-4 text-slate-600">
                                {cls?.className || st.grade}
                              </td>
                              <td className="py-3 pr-4 text-slate-700">
                                {st.strengths.join(', ')}
                              </td>
                              <td className="py-3 pr-4 text-amber-800">
                                {st.areasToImprove.join(', ')}
                              </td>
                              <td className="py-3 pr-4 text-slate-600">
                                {st.suggestedPractice?.length ? st.suggestedPractice.join(', ') : '—'}
                              </td>
                              <td className="py-3 text-right font-mono font-bold text-[#059669] tabular-nums">
                                {st.averageScore}%
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
};
