import { useCallback, useEffect, useRef, useState } from 'react';
import { resolveAuthAgent } from '@activitypods/refine-providers/utils';
import type { AuthProvider, AuthSession } from '@activitypods/refine-providers/types';
import type { AppSettings } from '../useAppSettings';

// The storage chosen on the Pod provider, until the app is registered on it
const PENDING_STORAGE_KEY = 'apods.pendingAppStorage';

export type AppStorageConfigurationStep = 'podProvider' | 'storage' | 'settings';

export type AppStorageConfigurationOptions = {
  authProvider: AuthProvider;
  /** Type of the group, if the user creates one on the Pod provider */
  groupType?: string;
  /** Path of the configuration page, where the Pod provider sends the user back */
  path?: string;
};

const getAuthorizeEndpoint = async (session: AuthSession): Promise<string> => {
  const { authAgent } = await resolveAuthAgent(session.webId, session.token);
  return authAgent['interop:hasAuthorizationRedirectEndpoint'];
};

const callApi = async <T>(path: string, body: object): Promise<T> => {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.message ?? `Request failed (${res.status})`);
  return json;
};

// Without name, the backend uses the one of the group
const prepareStorage = (storageWebId: string, settings?: { name: string; description: string | null }) =>
  callApi<AppSettings>('/api/app-storage/configure/storage', { storageWebId, ...settings });

/**
 * Steps of the configuration of an app dedicated to a collective storage: login on a Pod provider, choice or
 * creation of a group, registration of the app on it, then name and description of the app.
 * Without Refine nor router, so that it can be used outside of a Refine app.
 */
const useAppStorageConfiguration = ({
  authProvider,
  groupType = 'foaf:Organization',
  path = '/configure'
}: AppStorageConfigurationOptions) => {
  // The Pod provider and the callback page send the user back with these parameters
  const [searchParams] = useState(() => new URLSearchParams(window.location.search));
  const session = authProvider.getSession();
  const [pendingStorage, setPendingStorage] = useState(() => localStorage.getItem(PENDING_STORAGE_KEY));
  const [settings, setSettings] = useState<AppSettings>();
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string>();
  const [rejected, setRejected] = useState(false);
  const handled = useRef(false);

  const run = useCallback(async (action: () => Promise<unknown>) => {
    setIsProcessing(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      setIsProcessing(false);
    }
  }, []);

  useEffect(() => {
    if (handled.current || !session) return;
    handled.current = true;
    const group = searchParams.get('group');

    if (group) {
      // Back from the group selection or creation page
      localStorage.setItem(PENDING_STORAGE_KEY, group);
      setPendingStorage(group);
      run(async () => {
        await prepareStorage(group);
        const url = new URL(await getAuthorizeEndpoint(session));
        url.searchParams.set('client_id', authProvider.clientId);
        url.searchParams.set('podWebId', group);
        window.location.href = url.toString();
      });
    } else if (searchParams.has('rejected')) {
      setRejected(true);
    } else if (searchParams.has('registered') && pendingStorage) {
      // Back from the authorization page, where the rights on the storage were given
      prepareStorage(pendingStorage)
        .then(setSettings)
        .catch(e => setError(e.message));
    }
  }, [session, searchParams, pendingStorage, run, authProvider]);

  const step: AppStorageConfigurationStep = !session
    ? 'podProvider'
    : pendingStorage && searchParams.has('registered')
      ? 'settings'
      : 'storage';

  const login = (issuer: string) => run(() => authProvider.login({ issuer, redirect: path }));

  const signup = (issuer: string) => run(() => authProvider.login({ issuer, redirect: path, isSignup: true }));

  // The group selection page is on the same frontend as the authorization page
  // It goes directly to the group creation if the user manages no group
  const chooseStorage = () =>
    run(async () => {
      const url = new URL('/groups/select', await getAuthorizeEndpoint(session!));
      url.searchParams.set('redirect', `${window.location.origin}${path}`);
      url.searchParams.set('type', groupType);
      window.location.href = url.toString();
    });

  const switchAccount = () => authProvider.logout({}).then(() => window.location.reload());

  /** A null description restores the one of the manifest */
  const finish = ({ name, description }: { name: string; description: string | null }) =>
    run(async () => {
      await prepareStorage(pendingStorage!, { name, description });
      await callApi('/api/app-storage/configure', { storageWebId: pendingStorage });
      localStorage.removeItem(PENDING_STORAGE_KEY);
      // The registration on the personal Pod predates the storage, so its grants must be upgraded
      // registerApp() comes back to the current page, which must not be the configuration page anymore
      window.history.replaceState(null, '', '/');
      if (await authProvider.registerApp()) window.location.href = '/';
    });

  const startOver = () => {
    localStorage.removeItem(PENDING_STORAGE_KEY);
    window.location.href = path;
  };

  return {
    step,
    session,
    settings,
    isProcessing,
    error,
    rejected,
    login,
    signup,
    chooseStorage,
    switchAccount,
    finish,
    startOver
  };
};

export default useAppStorageConfiguration;
