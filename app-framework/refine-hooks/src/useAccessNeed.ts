import { useCallback, useEffect } from 'react';
import { useDataProvider, useGetIdentity } from '@refinedev/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  arrayOf,
  getGrantsForNeed,
  onAppGrantsChange,
  type ActivityPodsDataProvider,
  type Identity
} from '@activitypods/refine-providers';
import useAuthProvider from './useAuthProvider';

/**
 * The access need of the app for a resource in the Pod of the logged-in user, whether it was granted, and the action
 * to ask for it. With `singleInstance`, `selectedId` is the resource the user chose.
 */
const useAccessNeed = (resource: string) => {
  const authProvider = useAuthProvider();
  const dataProvider = useDataProvider()() as ActivityPodsDataProvider;
  const { data: identity } = useGetIdentity<Identity>();
  const queryClient = useQueryClient();
  const session = identity?.id ? authProvider.getSession() : undefined;

  const queryKey = ['access-need', session?.webId, resource];
  const { data, isLoading } = useQuery({
    queryKey,
    queryFn: async () => {
      const accessNeed = await dataProvider.getAccessNeed(resource);
      const grants = accessNeed ? await getGrantsForNeed(accessNeed, session!) : [];
      return {
        accessNeed: accessNeed ?? null,
        isGranted: grants.length > 0,
        selectedId: (accessNeed?.singleInstance && arrayOf<string>(grants[0]?.['interop:hasDataInstance'])[0]) || null
      };
    },
    enabled: !!session
  });

  useEffect(
    () =>
      onAppGrantsChange(webId => {
        if (webId === session?.webId) queryClient.invalidateQueries({ queryKey: ['access-need', webId] });
      }),
    [queryClient, session?.webId]
  );

  const requestAccess = useCallback(() => dataProvider.requestAccess(resource), [dataProvider, resource]);

  return {
    accessNeed: data?.accessNeed ?? undefined,
    isGranted: data?.isGranted ?? false,
    selectedId: data?.selectedId ?? undefined,
    isLoading: !!session && isLoading,
    requestAccess
  };
};

export default useAccessNeed;
