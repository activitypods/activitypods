import { useCallback, useEffect, useState } from 'react';
import urlJoin from 'url-join';
import { useDataProvider } from 'react-admin';
import useGroupRights from './useGroupRights';
import useRoles from './useRoles';

export type GroupMember = { webId: string; roles: string[]; invited?: boolean; requested?: boolean; content?: string };

const useGroupMembers = () => {
  const dataProvider = useDataProvider();
  const { endpoint, isOwner, rights, isLoading: isRightsLoading } = useGroupRights();
  const { roles, isLoading: isRolesLoading, refetch: refetchRoles, addRoleMember, removeRoleMember } = useRoles();
  const [members, setMembers] = useState<GroupMember[]>();
  const [isLoading, setIsLoading] = useState(true);

  const canReadMembers = rights.includes('interop:ReadMembers');

  const refetchMembers = useCallback(async () => {
    if (canReadMembers) {
      const { json } = await dataProvider.fetch(urlJoin(endpoint!, 'members'));
      setMembers(json);
    }
    setIsLoading(false);
  }, [dataProvider, endpoint, canReadMembers]);

  useEffect(() => {
    if (endpoint && !isRightsLoading) refetchMembers();
  }, [endpoint, isRightsLoading, refetchMembers]);

  const send = useCallback(
    async (path: string, method: string, body?: object) => {
      await dataProvider.fetch(urlJoin(endpoint!, path), {
        method,
        body: body && JSON.stringify(body),
        headers: new Headers({ 'Content-Type': 'application/json' })
      });
      await Promise.all([refetchMembers(), refetchRoles()]);
    },
    [dataProvider, endpoint, refetchMembers, refetchRoles]
  );

  // The owners are handled by the groups API, the other roles by the roles API
  const toggleRole = useCallback(
    async (role: string, memberUri: string, hasRole: boolean) => {
      if (role === 'owner') {
        await send('owners', hasRole ? 'DELETE' : 'POST', { memberUri });
      } else {
        await (hasRole ? removeRoleMember(role, memberUri) : addRoleMember(role, memberUri));
        await refetchMembers();
      }
    },
    [send, addRoleMember, removeRoleMember, refetchMembers]
  );

  return {
    members,
    roles,
    isLoading: isRightsLoading || isLoading || isRolesLoading,
    isOwner,
    rights,
    addMember: (memberUri: string) => send('members', 'POST', { memberUri }),
    removeMember: (memberUri: string) => send('members', 'DELETE', { memberUri }),
    toggleRole
  };
};

export default useGroupMembers;
