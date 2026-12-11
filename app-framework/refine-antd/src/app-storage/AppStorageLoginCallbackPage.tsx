import { useEffect, useRef, useState } from 'react';
import { useGo } from '@refinedev/core';
import { Result, Spin } from 'antd';
import { STORAGE_KEY_REDIRECT } from '@activitypods/refine-providers';
import { useAuthProvider, useRefreshAppStorageStatus } from '@activitypods/refine-hooks';

export type AppStorageLoginCallbackPageProps = {
  configured: boolean;
  storageWebId?: string;
};

/** Callback of the login, and return from the authorization screen of the Pod provider */
const AppStorageLoginCallbackPage = ({ configured, storageWebId }: AppStorageLoginCallbackPageProps) => {
  const go = useGo();
  const authProvider = useAuthProvider();
  const refreshStatus = useRefreshAppStorageStatus();
  const [error, setError] = useState<string>();
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.has('code')) {
      authProvider
        .handleCallback()
        .then(async ({ redirect }) => {
          if (configured && storageWebId) {
            // The members register the app on their own Pod; registerApp() comes back to the current page
            window.history.replaceState(null, '', redirect);
            if (!(await authProvider.registerApp())) return;
          }
          go({ to: redirect, type: 'replace' });
        })
        .catch(e => setError(e.message));
    } else if (params.has('register_app') && !configured) {
      go({ to: params.has('error') ? '/configure?rejected' : '/configure?registered', type: 'replace' });
    } else if (params.has('register_app')) {
      // Back from the share screen of the Pod provider, where the public data may have changed
      const redirect = localStorage.getItem(STORAGE_KEY_REDIRECT) || '/';
      localStorage.removeItem(STORAGE_KEY_REDIRECT);
      refreshStatus(true)
        .catch(() => {})
        .finally(() => go({ to: redirect, type: 'replace' }));
    } else {
      go({ to: '/', type: 'replace' });
    }
  }, [go, authProvider, configured, storageWebId, refreshStatus]);

  return error ? <Result status="error" title={error} /> : <Spin fullscreen />;
};

export default AppStorageLoginCallbackPage;
