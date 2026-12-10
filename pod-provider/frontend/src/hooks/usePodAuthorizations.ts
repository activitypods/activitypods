import { useMemo } from 'react';
import { useGetList } from 'react-admin';
import useRealmContext from './useRealmContext';

// The access authorizations given to people, roles and the public
const usePodAuthorizations = () => {
  const { isGroup, data: pod } = useRealmContext() as any;

  const { data } = useGetList(
    'AccessAuthorization',
    {
      filter: isGroup ? { _servers: [pod?.id] } : undefined,
      pagination: { page: 1, perPage: Infinity }
    },
    { enabled: !isGroup || !!pod?.id }
  );

  // Shared with everyone or with all authenticated agents, there is no grantee type
  return useMemo(
    () => data?.filter((authorization: any) => authorization['interop:granteeType'] !== 'interop:Application'),
    [data]
  );
};

export default usePodAuthorizations;
