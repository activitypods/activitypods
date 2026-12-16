import { useCallback } from 'react';
import { useTranslate } from 'react-admin';
import { Role } from './useRoles';

const DEFAULT_LABELS: Record<string, string> = {
  member: 'Member',
  admin: 'Admin',
  owner: 'Owner',
  contacts: 'Contacts'
};

const useRoleLabel = () => {
  const translate = useTranslate();
  return useCallback(
    (role: Role) => (DEFAULT_LABELS[role.id] === role.label ? translate(`app.role.${role.id}`) : role.label),
    [translate]
  );
};

export default useRoleLabel;
