import { createContext, useContext, useEffect, useState } from 'react';

/** Name, description and icon chosen by the admins, which override those of the manifest */
export interface AppSettings {
  name?: string;
  description?: string;
  thumbnail?: string;
}

/** Loads the settings kept by the app-settings service of @activitypods/agent, to be given to AppSettingsContext */
const useAppSettings = () => {
  const [settings, setSettings] = useState<AppSettings>();
  const [error, setError] = useState<Error>();

  useEffect(() => {
    fetch('/api/settings')
      .then(res => {
        if (!res.ok) throw new Error(`Settings request failed (${res.status})`);
        return res.json();
      })
      .then(setSettings)
      .catch(setError);
  }, []);

  return { settings, setSettings, error };
};

export const AppSettingsContext = createContext<{
  settings?: AppSettings;
  setSettings: (settings: AppSettings) => void;
}>({ setSettings: () => {} });

export const useAppSettingsContext = () => useContext(AppSettingsContext);

export default useAppSettings;
