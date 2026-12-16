import { useCallback, useEffect, useState } from 'react';
import urlJoin from 'url-join';
import { useDataProvider } from 'react-admin';
import useRealmContext from './useRealmContext';
import useGroupRights, { getGroupEndpoint } from './useGroupRights';

export type Role = {
  id: string;
  uri: string;
  label: string;
  isDefaultRole: boolean;
  isSystemRole: boolean;
  extendsRoles: string[];
  specialRights: string[];
  members: string[];
};

export type RoleData = Pick<Role, 'label' | 'extendsRoles' | 'specialRights'>;

// The owner of a personal pod can do everything with its roles
const PERSONAL_POD_RIGHTS = ['interop:ReadMembers', 'interop:ManageRoles'];

const useRoles = () => {
  const dataProvider = useDataProvider();
  const { isGroup, data } = useRealmContext() as any;
  const groupRights = useGroupRights();
  const [roles, setRoles] = useState<Role[]>();
  const [isLoading, setIsLoading] = useState(true);

  const endpoint = isGroup ? groupRights.endpoint : data?.webIdData && getGroupEndpoint(data.webIdData);
  const rights = isGroup ? groupRights.rights : PERSONAL_POD_RIGHTS;
  const isRightsLoading = isGroup && groupRights.isLoading;
  const canReadRoles = rights.includes('interop:ReadMembers');

  const refetch = useCallback(async () => {
    if (canReadRoles) {
      const { json } = await dataProvider.fetch(urlJoin(endpoint!, 'roles'));
      setRoles(json);
    }
    setIsLoading(false);
  }, [dataProvider, endpoint, canReadRoles]);

  useEffect(() => {
    if (endpoint && !isRightsLoading) refetch();
  }, [endpoint, isRightsLoading, refetch]);

  const send = useCallback(
    async (path: string, method: string, body?: object) => {
      await dataProvider.fetch(urlJoin(endpoint!, path), {
        method,
        body: body && JSON.stringify(body),
        headers: new Headers({ 'Content-Type': 'application/json' })
      });
      await refetch();
    },
    [dataProvider, endpoint, refetch]
  );

  return {
    roles,
    rights,
    isLoading: isRightsLoading || isLoading,
    refetch,
    createRole: (data: RoleData) => send('roles', 'POST', data),
    updateRole: (role: string, data: RoleData) => send(`roles/${role}`, 'PUT', data),
    deleteRole: (role: string) => send(`roles/${role}`, 'DELETE'),
    addRoleMember: (role: string, memberUri: string) => send(`roles/${role}/members`, 'POST', { memberUri }),
    removeRoleMember: (role: string, memberUri: string) => send(`roles/${role}/members`, 'DELETE', { memberUri })
  };
};

export default useRoles;

// Roles that the member only has because another of their roles extends them
export const getInheritedRoles = (memberRoles: string[], roles: Role[] = []) =>
  roles.filter(role => memberRoles.includes(role.id)).flatMap(role => role.extendsRoles);
