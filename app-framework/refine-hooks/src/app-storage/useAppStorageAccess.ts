import { useGetIdentity } from '@refinedev/core';
import type { Identity } from '@activitypods/refine-providers';
import useGroupMembership from '../useGroupMembership';
import type { AppStorageStatus } from './useAppStorageStatus';

export type AppStorageAccess = 'loading' | 'granted' | 'login' | 'membership';

/** If the app requires a login, only the members of the group can use it */
const useAppStorageAccess = (status: AppStorageStatus): AppStorageAccess => {
  const { data: identity, isLoading } = useGetIdentity<Identity>();
  const membership = useGroupMembership(status.requireLogin && identity ? status.storageWebId : undefined);

  if (!status.requireLogin) return 'granted';
  if (isLoading) return 'loading';
  if (!identity) return 'login';
  if (membership.isLoading) return 'loading';
  return membership.status === 'member' ? 'granted' : 'membership';
};

export default useAppStorageAccess;
