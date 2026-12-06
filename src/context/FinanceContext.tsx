import React, { Suspense, useState } from 'react';
import { type AuthMode } from './FinanceTypes';
import { StandaloneFinanceProvider } from './StandaloneFinanceProvider';

export * from './FinanceTypes';

const IS_STANDALONE_ONLY = import.meta.env.VITE_STANDALONE_ONLY === 'true';

// Lazy-load Firebase only when NOT built for standalone NAS Docker mode,
// ensuring zero outbound Google/Firebase connections in standalone Docker deployments.
const LazyFirebaseFinanceProvider = IS_STANDALONE_ONLY
  ? null
  : React.lazy(() => import('./FirebaseFinanceProvider'));

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  const [authMode, setAuthMode] = useState<AuthMode>(
    IS_STANDALONE_ONLY ? 'standalone' : 'firebase',
  );

  if (IS_STANDALONE_ONLY || authMode === 'standalone' || !LazyFirebaseFinanceProvider) {
    return (
      <StandaloneFinanceProvider
        isStandaloneOnly={IS_STANDALONE_ONLY}
        setAuthMode={IS_STANDALONE_ONLY ? () => {} : setAuthMode}
      >
        {children}
      </StandaloneFinanceProvider>
    );
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <p className="text-sm text-slate-500">Gegevens worden geladen...</p>
        </div>
      }
    >
      <LazyFirebaseFinanceProvider setAuthMode={setAuthMode}>
        {children}
      </LazyFirebaseFinanceProvider>
    </Suspense>
  );
}
