import { useCallback, useEffect, useState } from 'react';
import { useGetIdentity } from '@refinedev/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  forgetGroupMembership,
  getAppGrants,
  getGroupMembership,
  getGroupPageUrl,
  onAppGrantsChange,
  redirectToJoinScreen,
  STORAGE_KEY_REDIRECT,
  type GroupMembership,
  type Identity
} from '@activitypods/refine-providers';
import useAuthProvider from './useAuthProvider';

export type GroupMembershipStatus =
  | 'member'
  /** A request to join is waiting for the admins */
  | 'requested'
  | 'invited'
  /** Open group */
  | 'can-join'
  /** Moderated group */
  | 'can-request'
  /** The group can only be joined by invitation */
  | 'closed';

const getStatus = (membership: GroupMembership): GroupMembershipStatus => {
  if (membership.roles.length > 0) return 'member';
  if (membership.joinRequest) return 'requested';
  if (membership.invitation) return 'invited';
  if (membership.joinPolicy === 'interop:OpenJoin') return 'can-join';
  if (membership.joinPolicy === 'interop:ModeratedJoin') return 'can-request';
  return 'closed';
};

const getSessionItem = (key: string) => {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
};

const setSessionItem = (key: string, value?: string) => {
  try {
    if (value) sessionStorage.setItem(key, value);
    else sessionStorage.removeItem(key);
  } catch {
    // Not available, e.g. in a private window
  }
};

/**
 * The membership of the logged-in user in a group, and the actions to join or leave it.
 * They are done on the Pod provider of the user, which also asks for the profile to share with the group.
 * Once the user is a member, the app is sent to the authorization agent if it has no access yet to the data of the group.
 */
const useGroupMembership = (groupWebId?: string) => {
  const authProvider = useAuthProvider();
  const { data: identity } = useGetIdentity<Identity>();
  const queryClient = useQueryClient();
  const session = identity?.id ? authProvider.getSession() : undefined;
  const [isRedirecting, setIsRedirecting] = useState(false);

  const queryKey = ['group-membership', session?.webId, groupWebId];
  const { data: membership, isLoading } = useQuery({
    queryKey,
    queryFn: () => {
      forgetGroupMembership(groupWebId!, session!);
      return getGroupMembership(groupWebId!, session!);
    },
    enabled: !!session && !!groupWebId,
    staleTime: 60000
  });
  const status = membership && getStatus(membership);

  useEffect(
    () =>
      onAppGrantsChange(webId => {
        if (webId === session?.webId) queryClient.invalidateQueries({ queryKey: ['group-membership', webId] });
      }),
    [queryClient, session?.webId]
  );

  // Kept in the session storage, as the user joins on the Pod provider
  const joinedKey = `activitypods.joined|${groupWebId}`;
  const [joined, setJoined] = useState(false);

  useEffect(() => {
    if (!status || !session || !groupWebId) return;
    if (status !== 'member') {
      // The request may still be accepted during this session
      if (status !== 'requested') setSessionItem(joinedKey, undefined);
      return;
    }
    (async () => {
      const grants = await getAppGrants(session);
      if (!grants.some(grant => grant['interop:dataOwner'] === groupWebId)) {
        // Redirects to the authorization agent if the app can be given access to the data of the group
        if (!(await authProvider.registerApp())) return;
      }
      if (getSessionItem(joinedKey)) setJoined(true);
    })().catch(e => console.warn(`Could not check the access to ${groupWebId}`, e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, groupWebId, session?.webId]);

  /** To call once the user has been told that they joined the group */
  const acknowledgeJoined = useCallback(() => {
    setSessionItem(joinedKey, undefined);
    setJoined(false);
  }, [joinedKey]);

  const goToJoinScreen = useCallback(async () => {
    if (!session || !groupWebId) return;
    setIsRedirecting(true);
    setSessionItem(joinedKey, '1');
    // Back on the current page after the authorization agent
    localStorage.setItem(STORAGE_KEY_REDIRECT, window.location.pathname + window.location.search);
    try {
      await redirectToJoinScreen(authProvider.clientId, groupWebId, session);
    } catch (e) {
      setIsRedirecting(false);
      throw e;
    }
  }, [authProvider, session, groupWebId, joinedKey]);

  /** Leaving is done on the page of the group, which tells if the user is its only owner */
  const leave = useCallback(async () => {
    if (!session || !groupWebId) return;
    window.location.href = await getGroupPageUrl(groupWebId, session);
  }, [session, groupWebId]);

  return {
    membership,
    status,
    isLoading,
    isWaiting: isRedirecting,
    /** The user just became a member, and the app has access to the data of the group */
    joined,
    acknowledgeJoined,
    /** Join the group, accept the invitation, ask to join or cancel the request, depending on the status */
    join: goToJoinScreen,
    leave
  };
};

export default useGroupMembership;
