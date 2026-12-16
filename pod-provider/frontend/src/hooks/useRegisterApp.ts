import { useCallback } from 'react';
import urlJoin from 'url-join';
import { useDataProvider } from 'react-admin';
import { isSpecialRight } from '../utils';

const useRegisterApp = () => {
  const dataProvider = useDataProvider();

  const registerApp = useCallback(
    async ({ appUri, grantedAccessNeeds, podWebId }: any) => {
      await dataProvider.fetch(urlJoin(CONFIG.BACKEND_URL, '.auth-agent/app-registrations/register'), {
        method: 'POST',
        headers: new Headers({
          'Content-Type': 'application/json'
        }),
        body: JSON.stringify({
          appUri,
          podWebId: podWebId || undefined,
          acceptedAccessNeeds: grantedAccessNeeds.filter((a: string) => !isSpecialRight(a)),
          acceptedSpecialRights: grantedAccessNeeds.filter(isSpecialRight)
        })
      });
    },
    [dataProvider]
  );

  return registerApp;
};

export default useRegisterApp;
