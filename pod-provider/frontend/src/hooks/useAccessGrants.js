import { useCallback, useEffect, useState } from 'react';
import { useDataProvider } from 'react-admin';

// On the pod of a group, the grants are only readable by the app, so its authorizations are used instead
const useAccessGrants = (agentUri, podWebId) => {
  const [accessGrants, setAccessGrants] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const dataProvider = useDataProvider();

  const fetchAccessGrants = useCallback(async () => {
    if (podWebId) {
      const { data: authorizations } = await dataProvider.getList('AccessAuthorization', {
        filter: { _servers: [podWebId] },
        pagination: { page: 1, perPage: Infinity }
      });
      setAccessGrants(authorizations.filter(a => a['interop:grantee'] === agentUri));
    } else {
      const { data: accessGrants } = await dataProvider.getList('AccessGrant', {
        filter: { 'http://www.w3.org/ns/solid/interop#grantee': agentUri },
        pagination: { page: 1, perPage: Infinity }
      });
      setAccessGrants(accessGrants);
    }
    setLoaded(true);
  }, [dataProvider, agentUri, podWebId, setAccessGrants, setLoaded]);

  useEffect(() => {
    fetchAccessGrants();
  }, [fetchAccessGrants]);

  return { accessGrants, loaded, refetch: fetchAccessGrants };
};

export default useAccessGrants;
