import { useCallback, useState, useEffect } from 'react';
import { useDataProvider, useGetIdentity } from 'react-admin';
import urlJoin from 'url-join';

const useAgentRegistration = (agentUri, podWebId) => {
  const [agentRegistration, setAgentRegistration] = useState();
  const [loaded, setLoaded] = useState(false);
  const dataProvider = useDataProvider();
  const { data: identity } = useGetIdentity();

  const fetchAgentRegistration = useCallback(async () => {
    const serverUrl = podWebId
      ? new URL(podWebId).origin
      : identity?.webIdData?.['solid:oidcIssuer'] || new URL(identity?.id).origin;
    const endpointUrl = new URL(urlJoin(serverUrl, '.auth-agent/app-registrations'));
    endpointUrl.searchParams.append('agent', agentUri);
    if (podWebId) endpointUrl.searchParams.append('podWebId', podWebId);

    const { json } = await dataProvider.fetch(endpointUrl.toString());
    if (json) {
      setAgentRegistration(json);
      setLoaded(true);
    } else {
      throw new Error(`Unable to fetch ${endpointUrl}`);
    }
  }, [dataProvider, identity, podWebId, setAgentRegistration]);

  useEffect(() => {
    if (identity?.webIdData) {
      fetchAgentRegistration();
    }
  }, [fetchAgentRegistration, identity]);

  return { agentRegistration, loaded, refetch: fetchAgentRegistration };
};

export default useAgentRegistration;
