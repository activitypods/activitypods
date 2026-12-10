import { useCallback } from 'react';
import urlJoin from 'url-join';
import { useDataProvider } from 'react-admin';

const useUpgradeApp = () => {
  const dataProvider = useDataProvider();

  const upgradeApp = useCallback(
    async ({ appUri, grantedAccessNeeds, podWebId }: any) => {
      const serverUrl = podWebId ? new URL(podWebId).origin : CONFIG.BACKEND_URL;
      await dataProvider.fetch(urlJoin(serverUrl, '.auth-agent/app-registrations/upgrade'), {
        method: 'POST',
        headers: new Headers({
          'Content-Type': 'application/json'
        }),
        body: JSON.stringify({
          appUri,
          podWebId: podWebId || undefined,
          acceptedAccessNeeds: grantedAccessNeeds.filter((a: any) => !a.startsWith('apods:')),
          acceptedSpecialRights: grantedAccessNeeds.filter((a: any) => a.startsWith('apods:'))
        })
      });
    },
    [dataProvider]
  );

  return upgradeApp;
};

export default useUpgradeApp;
