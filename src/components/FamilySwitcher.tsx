import React, { useState } from 'react';
import {
  Building2,
  CreditCard,
  GraduationCap,
  LogOut,
  Mail,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError } from '../lib/firebase';
import { LearnerProfile, OperationType } from '../types/akili';

export type WorkspaceMode = 'switcher' | 'learner' | 'parent' | 'tutor' | 'school';

interface FamilySwitcherProps {
  user: User;
  learners: LearnerProfile[];
  onSelectLearner: (learner: LearnerProfile) => void;
  onSelectPortal: (mode: WorkspaceMode) => void;
  onViewMarketing: () => void;
  onSignOut: () => void;
}

const AVATAR_TONES = ['#059669', '#0284C7', '#D97706', '#4F46E5', '#0F766E'];

export const FamilySwitcher: React.FC<FamilySwitcherProps> = ({
  user,
  learners,
  onSelectLearner,
  onSelectPortal,
  onViewMarketing,
  onSignOut,
}) => {
  const [showAddForm, setShowAddForm] = useState(learners.length === 0);
  const [childName, setChildName] = useState('');
  const [childGrade, setChildGrade] = useState('Grade 7');
  const [inviteEmail, setInviteEmail] = useState('');
  const [planType, setPlanType] = useState<'monthly' | 'annual'>('annual');
  const [saving, setSaving] = useState(false);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  async function handleAddChild(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setInviteNotice(null);

    if (!childName.trim() || !inviteEmail.includes('@')) {
      setFormError('Please enter your child’s name and a valid invite email.');
      return;
    }

    setSaving(true);
    try {
      const planAmount = planType === 'monthly' ? 14.99 : 149;
      const hue = AVATAR_TONES[learners.length % AVATAR_TONES.length];
      await addDoc(collection(db, 'learners'), {
        parentUid: user.uid,
        name: childName.trim(),
        grade: childGrade.trim(),
        inviteEmail: inviteEmail.trim().toLowerCase(),
        planType,
        planAmount,
        subscriptionStatus: 'invited',
        avatarHue: hue,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setInviteNotice(
        `Invite queued for ${childName.trim()} (${inviteEmail.trim()}). When they sign in with Google using that email, their learner space links automatically.`
      );
      setChildName('');
      setInviteEmail('');
      setShowAddForm(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, 'learners');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Clean Top Bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={onViewMarketing}
            className="font-display text-xl font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
          >
            AkiliSmart
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => onSelectPortal('parent')}
              className="hover:text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Billing &amp; Referrals
            </button>
            <button
              type="button"
              onClick={() => onSelectPortal('tutor')}
              className="hover:text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Tutor Workspace
            </button>
            <button
              type="button"
              onClick={() => onSelectPortal('school')}
              className="hover:text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              School Portal
            </button>
            <button
              type="button"
              onClick={onViewMarketing}
              className="hover:text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Website
            </button>
          </nav>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-2 px-3.5 py-2 border border-slate-200 bg-white text-slate-700 text-xs font-semibold rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-12">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-xs font-medium text-slate-500 mb-1">
              Signed in as {user.displayName || user.email}
            </p>
            <h1 className="font-display text-3xl font-bold tracking-tight text-[#0F172A]">
              Who’s learning today?
            </h1>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            {showAddForm ? 'Close Child Form' : 'Add Child'}
          </button>
        </div>

        {inviteNotice && (
          <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-3 text-sm text-emerald-900">
            <Mail className="w-4 h-4 text-[#059669] shrink-0 mt-0.5" />
            <span>{inviteNotice}</span>
          </div>
        )}

        {/* Learner Profiles Grid */}
        {learners.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 mb-10">
            {learners.map((learner) => (
              <button
                key={learner.id}
                type="button"
                onClick={() => onSelectLearner(learner)}
                className="text-left bg-white border border-slate-200 hover:border-[#059669] rounded-xl p-6 transition-colors group cursor-pointer"
              >
                <div className="flex items-center gap-4 mb-4">
                  <div
                    className="w-12 h-12 rounded-full flex items-center justify-center text-white font-display font-bold text-lg shrink-0"
                    style={{ backgroundColor: learner.avatarHue || '#059669' }}
                  >
                    {learner.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <h2 className="font-display text-lg font-bold text-[#0F172A] truncate group-hover:text-[#059669] transition-colors">
                      {learner.name}
                    </h2>
                    <p className="text-xs text-slate-500 truncate">
                      {learner.grade} · {learner.planType === 'annual' ? '$149/yr' : '$14.99/mo'}
                    </p>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                  <span className="truncate">{learner.inviteEmail}</span>
                  <span className="font-semibold text-[#059669] shrink-0 ml-2">Open Space</span>
                </div>
              </button>
            ))}

            <button
              type="button"
              onClick={() => setShowAddForm(true)}
              className="border border-dashed border-slate-300 hover:border-[#059669] rounded-xl p-6 flex flex-col items-center justify-center text-center text-slate-600 hover:text-[#059669] transition-colors min-h-[148px] cursor-pointer"
            >
              <Plus className="w-6 h-6 mb-2" />
              <span className="text-sm font-semibold">Add another child</span>
              <span className="text-xs text-slate-500 mt-1">
                $14.99/mo or $149/yr per learner
              </span>
            </button>
          </div>
        )}

        {/* Add Child Form */}
        {showAddForm && (
          <div className="bg-white border border-slate-200 rounded-xl p-7 mb-10">
            <h2 className="font-display text-lg font-bold text-[#0F172A] mb-1">
              Add a Child &amp; Send Login Invite
            </h2>
            <p className="text-sm text-slate-600 mb-5">
              Each child receives an invite tied to their email so they can sign in independently or
              be selected from this family screen.
            </p>
            <form onSubmit={handleAddChild} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Child’s Full Name
                </label>
                <input
                  type="text"
                  required
                  value={childName}
                  onChange={(e) => setChildName(e.target.value)}
                  placeholder="Maya Johnson"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Grade / Year Level
                </label>
                <select
                  value={childGrade}
                  onChange={(e) => setChildGrade(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#059669]"
                >
                  {[
                    'Grade 1',
                    'Grade 2',
                    'Grade 3',
                    'Grade 4',
                    'Grade 5',
                    'Grade 6',
                    'Grade 7',
                    'Grade 8',
                    'Grade 9',
                    'Grade 10',
                    'Grade 11',
                    'Grade 12',
                  ].map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Child’s Invite Email
                </label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="maya@family.com"
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#059669]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Subscription Plan
                </label>
                <select
                  value={planType}
                  onChange={(e) =>
                    setPlanType(e.target.value === 'monthly' ? 'monthly' : 'annual')
                  }
                  className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#059669]"
                >
                  <option value="annual">Annual — $149 / year per learner</option>
                  <option value="monthly">Monthly — $14.99 / month per child</option>
                </select>
              </div>

              {formError && (
                <div className="sm:col-span-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {formError}
                </div>
              )}

              <div className="sm:col-span-2 flex justify-end gap-3 pt-2">
                {learners.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-[#0F172A] cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 bg-[#059669] text-white text-sm font-semibold rounded-lg hover:bg-[#047857] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {saving ? 'Adding Child...' : 'Save Child & Send Invite'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Role Portals Row */}
        <div className="border-t border-slate-200 pt-8">
          <p className="text-xs font-semibold text-slate-500 mb-4">
            Parent, Tutor &amp; School Portals
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <button
              type="button"
              onClick={() => onSelectPortal('parent')}
              className="text-left bg-white border border-slate-200 hover:border-slate-400 rounded-xl p-5 flex items-start gap-3.5 transition-colors cursor-pointer"
            >
              <CreditCard className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-sm font-semibold text-[#0F172A]">
                  Subscriptions &amp; Tutor Payments
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Manage $14.99/mo or $149/yr plans, tutor bookings, and commissions.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectPortal('tutor')}
              className="text-left bg-white border border-slate-200 hover:border-slate-400 rounded-xl p-5 flex items-start gap-3.5 transition-colors cursor-pointer"
            >
              <GraduationCap className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-sm font-semibold text-[#0F172A]">
                  Tutor Workspace
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Set hourly rate, assign homework, review submissions, and track referrals.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectPortal('school')}
              className="text-left bg-white border border-slate-200 hover:border-slate-400 rounded-xl p-5 flex items-start gap-3.5 transition-colors cursor-pointer"
            >
              <Building2 className="w-5 h-5 text-[#059669] shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-sm font-semibold text-[#0F172A]">
                  School &amp; Teacher Portal
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Add classes and students ($10,000/yr up to 500 learners) and inspect insights.
                </p>
              </div>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
