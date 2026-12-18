import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError } from './lib/firebase';
import { ensureUserProfile, seedStarterCatalogIfEmpty } from './lib/seedData';
import { ErrorBoundary } from './components/ErrorBoundary';
import { MarketingSite } from './components/MarketingSite';
import { FamilySwitcher, WorkspaceMode } from './components/FamilySwitcher';
import { LearnerWorkspace } from './components/LearnerWorkspace';
import { PortalsView } from './components/PortalsView';
import { LearnerProfile, OperationType } from './types/akili';

function AkiliSmartApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [showMarketing, setShowMarketing] = useState(true);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('switcher');
  const [parentLearners, setParentLearners] = useState<LearnerProfile[]>([]);
  const [invitedLearners, setInvitedLearners] = useState<LearnerProfile[]>([]);
  const [selectedLearnerId, setSelectedLearnerId] = useState<string | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        setShowMarketing(false);
        await ensureUserProfile(nextUser);
        await seedStarterCatalogIfEmpty(nextUser.uid);
      } else {
        setShowMarketing(true);
        setParentLearners([]);
        setInvitedLearners([]);
        setSelectedLearnerId(null);
      }
    });
  }, []);

  // Subscribe to family learners (parentUid == user.uid)
  useEffect(() => {
    if (!authReady || !user) return;
    const q = query(collection(db, 'learners'), where('parentUid', '==', user.uid));
    return onSnapshot(
      q,
      (snap) => {
        setParentLearners(snap.docs.map((d) => ({ id: d.id, ...d.data() } as LearnerProfile)));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'learners')
    );
  }, [authReady, user]);

  // Subscribe to invited child profiles matching user's verified email
  useEffect(() => {
    if (!authReady || !user?.email) return;
    const normalizedEmail = user.email.toLowerCase();
    const q = query(collection(db, 'learners'), where('inviteEmail', '==', normalizedEmail));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as LearnerProfile));
        setInvitedLearners(list);
        for (const item of list) {
          if (!item.linkedUserUid && item.parentUid !== user.uid) {
            void updateDoc(doc(db, 'learners', item.id), {
              linkedUserUid: user.uid,
              subscriptionStatus: 'active',
              updatedAt: serverTimestamp(),
            }).catch((err) => handleFirestoreError(err, OperationType.UPDATE, `learners/${item.id}`));
          }
        }
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'learners')
    );
  }, [authReady, user]);

  const allLearners = [...parentLearners];
  for (const inv of invitedLearners) {
    if (!allLearners.some((l) => l.id === inv.id)) {
      allLearners.push(inv);
    }
  }

  const activeLearner = allLearners.find((l) => l.id === selectedLearnerId) || null;

  async function handleSignIn() {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setAuthError(
          `Sign-in is not yet authorized for "${host}". Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or blocked.');
      }
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setWorkspaceMode('switcher');
    setSelectedLearnerId(null);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <p className="text-sm font-medium text-slate-600">Loading AkiliSmart...</p>
      </div>
    );
  }

  return (
    <div>
      {authError && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 text-xs font-medium text-red-800 flex items-center justify-between">
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => setAuthError(null)}
            className="underline ml-4 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {!user || showMarketing ? (
        <MarketingSite
          user={user}
          onSignIn={handleSignIn}
          onEnterApp={() => {
            setShowMarketing(false);
            setWorkspaceMode('switcher');
          }}
          signingIn={signingIn}
        />
      ) : workspaceMode === 'learner' && activeLearner ? (
        <LearnerWorkspace
          user={user}
          learner={activeLearner}
          onBackToSwitcher={() => {
            setWorkspaceMode('switcher');
            setSelectedLearnerId(null);
          }}
        />
      ) : workspaceMode === 'parent' || workspaceMode === 'tutor' || workspaceMode === 'school' ? (
        <PortalsView
          user={user}
          mode={workspaceMode}
          learners={allLearners}
          onBack={() => setWorkspaceMode('switcher')}
        />
      ) : (
        <FamilySwitcher
          user={user}
          learners={allLearners}
          onSelectLearner={(learner) => {
            setSelectedLearnerId(learner.id);
            setWorkspaceMode('learner');
          }}
          onSelectPortal={(mode) => setWorkspaceMode(mode)}
          onViewMarketing={() => setShowMarketing(true)}
          onSignOut={handleSignOut}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AkiliSmartApp />
    </ErrorBoundary>
  );
}
