import { createContext, useCallback, useContext, useEffect, useState } from 'react';

/** The collective storage of the app, as given by the app-storage service of @activitypods/agent */
export interface AppStorageStatus {
  configured: boolean;
  storageWebId?: string;
  // Derived from the rights given on the storage
  requireLogin: boolean;
  publicProfiles: boolean;
}

const fetchAppStorageStatus = async (refresh = false): Promise<AppStorageStatus> => {
  const res = await fetch(refresh ? '/api/app-storage/status?refresh' : '/api/app-storage/status');
  if (!res.ok) throw new Error(`Status request failed (${res.status})`);
  return res.json();
};

/** Loads the status, to be given to AppStorageStatusContext */
const useAppStorageStatus = () => {
  const [status, setStatus] = useState<AppStorageStatus>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    fetchAppStorageStatus().then(setStatus).catch(setError);
  }, []);

  return { status, setStatus, error };
};

export const AppStorageStatusContext = createContext<{
  status?: AppStorageStatus;
  setStatus: (status: AppStorageStatus) => void;
}>({ setStatus: () => {} });

export const useAppStorageStatusContext = () => useContext(AppStorageStatusContext);

/** With refresh, the server checks the rights on the storage again, e.g. after they were changed on the Pod provider */
export const useRefreshAppStorageStatus = () => {
  const { setStatus } = useAppStorageStatusContext();
  return useCallback((refresh = false) => fetchAppStorageStatus(refresh).then(setStatus), [setStatus]);
};

export default useAppStorageStatus;
