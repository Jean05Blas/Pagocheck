import { useCallback, useEffect, useState } from 'react';
import { getApiBaseUrl, refreshAuthToken } from './api/adminClient';
import { AdminApp } from './components/AdminApp';
import { LoginView } from './components/LoginView';
import { OwnerPortalView } from './components/OwnerPortalView';
import { WorkerCajaView } from './components/WorkerCajaView';
import { firebaseSignOutSafe } from './lib/firebase';
import type { OwnerSessionResponse, WorkerPairResponse } from './types';

type CustomerSession =
  | { mode: 'none' }
  | { mode: 'owner'; owner: OwnerSessionResponse; rememberMe: boolean }
  | { mode: 'worker'; worker: WorkerPairResponse };

const CUSTOMER_SESSION_KEY = 'pagoalert_customer_session';

function readStoredCustomerSession(): CustomerSession {
  try {
    const rawSession = sessionStorage.getItem(CUSTOMER_SESSION_KEY);
    if (rawSession) {
      const parsed = JSON.parse(rawSession) as CustomerSession;
      if (parsed && parsed.mode && parsed.mode !== 'none') return parsed;
    }
    const rawLocal = localStorage.getItem(CUSTOMER_SESSION_KEY);
    if (rawLocal) {
      const parsed = JSON.parse(rawLocal) as CustomerSession;
      if (parsed && parsed.mode && parsed.mode !== 'none') return parsed;
    }
  } catch {
    // Ignore malformed stored session
  }
  return { mode: 'none' };
}

function saveCustomerSession(session: CustomerSession): void {
  if (session.mode === 'none') {
    sessionStorage.removeItem(CUSTOMER_SESSION_KEY);
    localStorage.removeItem(CUSTOMER_SESSION_KEY);
    return;
  }
  const serialized = JSON.stringify(session);
  if (session.mode === 'owner' && session.rememberMe) {
    localStorage.setItem(CUSTOMER_SESSION_KEY, serialized);
    sessionStorage.removeItem(CUSTOMER_SESSION_KEY);
  } else {
    sessionStorage.setItem(CUSTOMER_SESSION_KEY, serialized);
    localStorage.removeItem(CUSTOMER_SESSION_KEY);
  }
}

export function App() {
  const apiUrl = getApiBaseUrl();
  const isAdminRoute = window.location.pathname.startsWith('/admin');

  if (isAdminRoute) {
    return <AdminApp apiUrl={apiUrl} />;
  }

  return <CustomerPortal apiUrl={apiUrl} />;
}

function CustomerPortal({ apiUrl }: { apiUrl: string }) {
  const [session, setSession] = useState<CustomerSession>(readStoredCustomerSession);
  const [logoutBanner, setLogoutBanner] = useState<string | null>(null);

  useEffect(() => {
    saveCustomerSession(session);
  }, [session]);

  const handleLogout = useCallback(async (reason?: string) => {
    setSession({ mode: 'none' });
    setLogoutBanner(reason ?? null);
    await firebaseSignOutSafe();
  }, []);

  const handleRefreshOwner = useCallback(async (): Promise<string | null> => {
    if (session.mode !== 'owner') return null;
    try {
      const refreshed = await refreshAuthToken(apiUrl, session.owner.refresh_token);
      setSession((prev) =>
        prev.mode === 'owner'
          ? {
              ...prev,
              owner: {
                ...prev.owner,
                access_token: refreshed.access_token,
                refresh_token: refreshed.refresh_token,
              },
            }
          : prev,
      );
      return refreshed.access_token;
    } catch {
      return null;
    }
  }, [apiUrl, session]);

  const handleRefreshWorker = useCallback(async (): Promise<string | null> => {
    if (session.mode !== 'worker') return null;
    try {
      const refreshed = await refreshAuthToken(apiUrl, session.worker.refresh_token);
      setSession((prev) =>
        prev.mode === 'worker'
          ? {
              ...prev,
              worker: {
                ...prev.worker,
                access_token: refreshed.access_token,
                refresh_token: refreshed.refresh_token,
              },
            }
          : prev,
      );
      return refreshed.access_token;
    } catch {
      return null;
    }
  }, [apiUrl, session]);

  if (session.mode === 'none') {
    return (
      <>
        {logoutBanner && (
          <div className="alert alert-error" style={{ borderRadius: 0 }}>
            <span>{logoutBanner}</span>
            <button type="button" className="btn-link" onClick={() => setLogoutBanner(null)}>
              Cerrar
            </button>
          </div>
        )}
        <LoginView
          apiUrl={apiUrl}
          onOwnerLoggedIn={(owner, rememberMe) => {
            setLogoutBanner(null);
            setSession({ mode: 'owner', owner, rememberMe });
          }}
          onWorkerPaired={(worker) => {
            setLogoutBanner(null);
            setSession({ mode: 'worker', worker });
          }}
        />
      </>
    );
  }

  if (session.mode === 'owner') {
    return (
      <OwnerPortalView
        apiUrl={apiUrl}
        session={session.owner}
        onRefreshToken={handleRefreshOwner}
        onLogout={(reason) => void handleLogout(reason)}
      />
    );
  }

  return (
    <WorkerCajaView
      apiUrl={apiUrl}
      session={session.worker}
      onRefreshToken={handleRefreshWorker}
      onLogout={(reason) => void handleLogout(reason)}
    />
  );
}

export default App;
