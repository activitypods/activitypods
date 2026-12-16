import React, { useState } from 'react';
import { useTranslate, useNotify } from 'react-admin';
import { Link } from 'react-router-dom';
import { Box, Chip, IconButton, Tooltip, Menu, MenuItem, ListItemIcon, Checkbox } from '@mui/material';
import ManageAccountsIcon from '@mui/icons-material/ManageAccounts';
import useRoleLabel from '../../hooks/useRoleLabel';
import { Role, getInheritedRoles } from '../../hooks/useRoles';

type Props = {
  value?: string;
  label?: string;
  roles: Role[];
  onToggle: (role: string, memberUri: string, hasRole: boolean) => Promise<void>;
};

// Roles given to a contact on the personal pod
const ContactRolesField = ({ value: contactUri, roles, onToggle }: Props) => {
  const translate = useTranslate();
  const notify = useNotify();
  const roleLabel = useRoleLabel();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  const contactRoles = roles.filter(role => role.members.includes(contactUri!)).map(role => role.id);
  const inheritedRoles = getInheritedRoles(contactRoles, roles);
  const assignableRoles = roles.filter(role => !role.isSystemRole);

  const toggle = async (role: string, hasRole: boolean) => {
    setMenuAnchor(null);
    try {
      await onToggle(role, contactUri!, hasRole);
    } catch (e: any) {
      notify(e.message, { type: 'error' });
    }
  };

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
      {assignableRoles
        .filter(role => contactRoles.includes(role.id))
        .map(role => (
          <Chip key={role.id} label={roleLabel(role)} size="small" />
        ))}
      <Tooltip title={translate('app.action.manage_roles')}>
        <IconButton
          size="small"
          aria-label={translate('app.action.manage_roles')}
          onClick={event => setMenuAnchor(event.currentTarget)}
        >
          <ManageAccountsIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={() => setMenuAnchor(null)}>
        {assignableRoles.length === 0 && (
          <MenuItem component={Link} to="/network/roles">
            {translate('app.action.create_role')}
          </MenuItem>
        )}
        {assignableRoles.map(role => {
          const hasRole = contactRoles.includes(role.id);
          return (
            <MenuItem
              key={role.id}
              disabled={inheritedRoles.includes(role.id)}
              onClick={() => toggle(role.id, hasRole)}
            >
              <ListItemIcon>
                <Checkbox edge="start" checked={hasRole} disableRipple size="small" />
              </ListItemIcon>
              {roleLabel(role)}
            </MenuItem>
          );
        })}
      </Menu>
    </Box>
  );
};

export default ContactRolesField;
