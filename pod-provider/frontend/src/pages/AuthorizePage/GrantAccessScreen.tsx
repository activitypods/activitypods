import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDataProvider, useLocaleState, useNotify, useTranslate } from 'react-admin';
import { Box, ButtonBase, Collapse, IconButton, ListItemIcon, Menu, MenuItem, Tooltip } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import ConsentLayout, { colors, PrimaryButton, SecondaryButton, Title } from '../../common/consent/ConsentLayout';
import ProgressMessage from '../../common/ProgressMessage';
import useFetchShapeTree from '../../hooks/useFetchShapeTree';
import useRoleLabel from '../../hooks/useRoleLabel';
import { arrayOf, getRights, withoutOwnerRole } from '../../utils';
import {
  Access,
  getAuthorizationsEndpoint,
  PUBLIC_GRANTEES,
  Right,
  sameAccess,
  toAccess,
  toggleRight,
  toModes
} from './ShareScreen';

const RIGHTS: Right[] = ['read', 'create', 'update', 'delete'];
const [EVERYONE, AUTHENTICATED] = PUBLIC_GRANTEES.map(grantee => grantee.uri);

type DataType = { shapeTreeUri: string; label: string; rights: Right[] };
type Grantee = { uri: string; label: string; hint: string; isRole?: boolean };
// Access by shape tree, then by grantee
type AccessMap = Record<string, Record<string, Access>>;

const same = (a: Right[], b: Right[]) => a.length === b.length && a.every(right => b.includes(right));

/**
 * After the registration of an app on a group storage, give the members, the roles or the public
 * access to the data used by the app
 */
const GrantAccessScreen = ({
  podWebId,
  groupName,
  accessNeeds,
  onDone
}: {
  podWebId: string;
  groupName: string;
  accessNeeds: any[];
  onDone: () => void;
}) => {
  const translate = useTranslate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const [locale] = useLocaleState();
  const roleLabel = useRoleLabel();
  const fetchShapeTree = useFetchShapeTree();
  const [types, setTypes] = useState<DataType[]>();
  const [roles, setRoles] = useState<any[]>([]);
  const [initialAccess, setInitialAccess] = useState<AccessMap>({});
  const [access, setAccess] = useState<AccessMap>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<{ anchor: HTMLElement; grantee: string; shapeTreeUri: string }>();
  const [isSaving, setIsSaving] = useState(false);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const dataNeeds = accessNeeds.filter(
      (accessNeed, i) =>
        typeof accessNeed !== 'string' &&
        accessNeeds.findIndex(a => a['interop:registeredShapeTree'] === accessNeed['interop:registeredShapeTree']) === i
    );
    (async () => {
      const loaded = await Promise.all(
        dataNeeds.map(async accessNeed => {
          const shapeTreeUri = accessNeed['interop:registeredShapeTree'];
          const authorizationsUrl = new URL(getAuthorizationsEndpoint(podWebId));
          authorizationsUrl.searchParams.append('shapeTree', shapeTreeUri);
          authorizationsUrl.searchParams.append('podWebId', podWebId);
          const [shapeTree, { json }] = await Promise.all([
            fetchShapeTree(shapeTreeUri),
            dataProvider.fetch(authorizationsUrl.toString(), { headers: new Headers({ Accept: 'application/json' }) })
          ]);
          // Only the rights the app may use are proposed
          const appRights = getRights(arrayOf(accessNeed['interop:accessMode']), true);
          return {
            type: {
              shapeTreeUri,
              // @ts-expect-error TS(2339): Property 'label' does not exist on type 'NodeObject'.
              label: shapeTree.label?.[locale] || shapeTree.types?.join(', ') || shapeTreeUri,
              rights: RIGHTS.filter(right => appRights[right])
            },
            json
          };
        })
      );
      const currentAccess = Object.fromEntries(
        loaded.map(({ type, json }) => [
          type.shapeTreeUri,
          Object.fromEntries(
            arrayOf(json.authorizations).map((auth: any) => [
              PUBLIC_GRANTEES.find(({ curie }) => curie === auth.grantee)?.uri || auth.grantee,
              toAccess(arrayOf(auth.accessModes), true, auth.delegationAllowed)
            ])
          )
        ])
      );
      const groupRoles = loaded[0]?.json.roles || [];
      setRoles(groupRoles);
      setTypes(loaded.map(({ type }) => type));
      setInitialAccess(currentAccess);
      setAccess(currentAccess);
      const membersRole = groupRoles.find((role: any) => role.isDefaultRole);
      if (membersRole) setOpen({ [membersRole.uri]: true });
    })().catch((e: any) => {
      notify(e.body?.message || e.message, { type: 'error' });
      onDoneRef.current();
    });
  }, [accessNeeds, podWebId, locale, dataProvider, fetchShapeTree, notify]);

  const visibleRoles = useMemo(() => withoutOwnerRole(roles), [roles]);
  const adminRoles = visibleRoles.filter(role => role.isAdmin);
  const membersUri: string | undefined = visibleRoles.find(role => role.isDefaultRole)?.uri;

  const people = (role: any) => translate('app.grant.people', { smart_count: role.membersCount || 0 });
  const label = (role: any) =>
    ['admin', 'member'].includes(role.id) && roleLabel(role) === translate(`app.role.${role.id}`)
      ? translate(`app.grant.${role.id}s`)
      : roleLabel(role);

  const grantees: Grantee[] = [
    ...visibleRoles
      .filter(role => role.isDefaultRole)
      .map(role => ({ uri: role.uri, label: label(role), hint: people(role) })),
    ...visibleRoles
      .filter(role => !role.isAdmin && !role.isDefaultRole)
      .map(role => ({ uri: role.uri, label: label(role), hint: people(role), isRole: true })),
    {
      uri: AUTHENTICATED,
      label: translate('app.share.authenticated'),
      hint: translate('app.grant.authenticated_hint')
    },
    { uri: EVERYONE, label: translate('app.share.everyone'), hint: translate('app.grant.everyone_hint') }
  ];

  if (!types) return <ProgressMessage message="app.notification.app_registration_progress" />;

  // Visitors who are not logged in may only read
  const allowedRights = (type: DataType, grantee: string) =>
    grantee === EVERYONE ? type.rights.filter(right => right === 'read') : type.rights;
  // The roles holders are members, so they get at least what the members get
  const fromMembers = (type: DataType, grantee: Grantee, right: Right) =>
    !!grantee.isRole && !!membersUri && !!access[type.shapeTreeUri]?.[membersUri]?.[right];
  const rightsOf = (type: DataType, grantee: Grantee) =>
    allowedRights(type, grantee.uri).filter(
      right => access[type.shapeTreeUri]?.[grantee.uri]?.[right] || fromMembers(type, grantee, right)
    );

  const listFormat = new Intl.ListFormat(locale, { type: 'conjunction' });
  const verbs = (rights: Right[]) =>
    listFormat.format(
      rights.map((right, i) => {
        const word = translate(`app.share.${right}`);
        return i > 0 ? word.toLowerCase() : word;
      })
    );

  const describe = (rightsFn: (type: DataType) => Right[], grantee: string, full: boolean) => {
    const withAccess = types.filter(type => rightsFn(type).length > 0);
    if (withAccess.length === 0) return undefined;
    if (full && types.every(type => same(rightsFn(type), allowedRights(type, grantee))))
      return translate('app.grant.full');
    const first = rightsFn(withAccess.reduce((a, b) => (rightsFn(b).length > rightsFn(a).length ? b : a)));
    // A type with less possible rights (e.g. profiles) does not prevent a summary
    const uniform = withAccess.every(type =>
      same(
        rightsFn(type),
        first.filter(right => allowedRights(type, grantee).includes(right))
      )
    );
    if (!uniform) return translate('app.grant.mixed');
    if (withAccess.length === types.length) return translate('app.grant.all_data', { rights: verbs(first) });
    if (withAccess.length <= 2 && withAccess.every(type => same(rightsFn(type), first)))
      return translate('app.grant.some_data', {
        rights: verbs(first),
        types: listFormat.format(withAccess.map(type => type.label))
      });
    return translate('app.grant.mixed');
  };

  const summarize = (grantee: Grantee) => {
    const rightsFn = (type: DataType) => rightsOf(type, grantee);
    if (!grantee.isRole) return describe(rightsFn, grantee.uri, grantee.uri !== EVERYONE);
    if (types.every(type => rightsFn(type).length === 0)) return undefined;
    if (types.every(type => same(rightsFn(type), type.rights))) return translate('app.grant.full');
    const extra = describe(
      type => rightsFn(type).filter(right => !access[type.shapeTreeUri]?.[membersUri!]?.[right]),
      grantee.uri,
      false
    );
    if (!extra) return translate('app.grant.like_members');
    return extra === translate('app.grant.mixed') ? extra : `+ ${extra}`;
  };

  const save = async () => {
    setIsSaving(true);
    try {
      for (const type of types) {
        const changed = Object.keys(access[type.shapeTreeUri] || {}).filter(
          grantee => !sameAccess(access[type.shapeTreeUri][grantee], initialAccess[type.shapeTreeUri]?.[grantee])
        );
        if (changed.length > 0) {
          await dataProvider.fetch(getAuthorizationsEndpoint(podWebId), {
            method: 'PUT',
            headers: new Headers({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              shapeTreeUri: type.shapeTreeUri,
              podWebId,
              authorizations: changed.map(grantee => ({
                grantee,
                ...toModes(access[type.shapeTreeUri][grantee]),
                delegationAllowed: !!access[type.shapeTreeUri][grantee]?.share
              }))
            })
          });
        }
      }
      onDone();
    } catch (e: any) {
      setIsSaving(false);
      notify(e.body?.message || e.message, { type: 'error' });
    }
  };

  const menuType = menu && types.find(type => type.shapeTreeUri === menu.shapeTreeUri);
  const menuGrantee = menu && grantees.find(grantee => grantee.uri === menu.grantee);

  const rowSx = {
    display: 'flex',
    alignItems: 'center',
    gap: 1.5,
    px: 2,
    py: 1.75,
    minHeight: 68,
    boxSizing: 'border-box'
  };
  const summarySx = (summary?: string) =>
    summary && summary !== translate('app.grant.like_members')
      ? { fontSize: 14, textAlign: 'right', color: colors.accentDark, fontWeight: 600 }
      : { fontSize: 14, textAlign: 'right', color: colors.muted };

  return (
    <ConsentLayout
      actions={
        <>
          <SecondaryButton onClick={onDone} disabled={isSaving}>
            {translate('app.grant.later')}
          </SecondaryButton>
          <PrimaryButton onClick={save} disabled={isSaving}>
            {translate('app.grant.save')}
          </PrimaryButton>
        </>
      }
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Title>{translate('app.grant.title')}</Title>
        <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
          {translate('app.grant.text', { name: groupName })}
        </Box>
      </Box>

      <Box
        sx={{
          bgcolor: colors.surface,
          border: `1px solid ${colors.border}`,
          borderRadius: '12px',
          overflow: 'hidden',
          '& > section + section': { borderTop: `1px solid ${colors.border}` }
        }}
      >
        {adminRoles.map(role => (
          <Box component="section" key={role.uri} aria-label={label(role)} sx={rowSx}>
            <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
              <Box component="span" sx={{ fontWeight: 600, fontSize: 15 }}>
                {label(role)}
              </Box>
              <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
                {people(role)}
              </Box>
            </Box>
            <Box component="span" sx={summarySx(translate('app.grant.full'))}>
              {translate('app.grant.full')}
            </Box>
            <LockOutlinedIcon
              aria-label={translate('app.grant.locked')}
              role="img"
              sx={{ fontSize: 18, color: '#6B7280' }}
            />
          </Box>
        ))}

        {grantees.map(grantee => {
          const isOpen = !!open[grantee.uri];
          const summary = summarize(grantee);
          return (
            <Box component="section" key={grantee.uri} aria-label={grantee.label}>
              <ButtonBase
                aria-expanded={isOpen}
                onClick={() => setOpen(cur => ({ ...cur, [grantee.uri]: !cur[grantee.uri] }))}
                sx={{ ...rowSx, width: '100%', justifyContent: 'flex-start', textAlign: 'left', fontFamily: 'inherit' }}
              >
                <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                  <Box component="span" sx={{ fontWeight: 600, fontSize: 15, color: colors.text }}>
                    {grantee.label}
                  </Box>
                  <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
                    {grantee.hint}
                  </Box>
                </Box>
                <Box component="span" sx={summarySx(summary)}>
                  {summary || translate('app.authorization.none')}
                </Box>
                <ExpandMoreIcon
                  sx={{ fontSize: 20, color: colors.muted, transform: isOpen ? 'rotate(180deg)' : 'none' }}
                />
              </ButtonBase>
              <Collapse in={isOpen}>
                <Box
                  component="ul"
                  sx={{
                    listStyle: 'none',
                    m: 0,
                    pl: 2,
                    pr: 1,
                    pb: 0.75,
                    bgcolor: '#F9FAFB',
                    borderTop: `1px solid ${colors.divider}`,
                    '& > li + li': { borderTop: `1px solid ${colors.divider}` }
                  }}
                >
                  {types.map(type => {
                    const rights = rightsOf(type, grantee);
                    return (
                      <Box
                        component="li"
                        key={type.shapeTreeUri}
                        sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, minHeight: 44 }}
                      >
                        <Box
                          sx={{
                            flex: 1,
                            minWidth: 0,
                            display: 'flex',
                            alignItems: 'baseline',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            columnGap: 1.5,
                            rowGap: 0.25
                          }}
                        >
                          <Box component="span" sx={{ fontSize: 14, fontWeight: 500 }}>
                            {type.label}
                          </Box>
                          <Box
                            component="span"
                            sx={{
                              ml: 'auto',
                              fontSize: 14,
                              color: rights.length > 0 ? colors.accentDark : colors.muted
                            }}
                          >
                            {rights.length > 0
                              ? rights.map(right => translate(`app.share.${right}`)).join(', ')
                              : translate('app.authorization.none')}
                          </Box>
                        </Box>
                        <IconButton
                          aria-label={`${translate('app.share.edit')} : ${grantee.label}, ${type.label}`}
                          aria-haspopup="menu"
                          onClick={e =>
                            setMenu({ anchor: e.currentTarget, grantee: grantee.uri, shapeTreeUri: type.shapeTreeUri })
                          }
                          sx={{ width: 44, height: 44, color: '#374151' }}
                        >
                          <EditOutlinedIcon sx={{ fontSize: 18 }} />
                        </IconButton>
                      </Box>
                    );
                  })}
                </Box>
              </Collapse>
            </Box>
          );
        })}
      </Box>

      <Menu
        anchorEl={menu?.anchor}
        open={!!menu}
        onClose={() => setMenu(undefined)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {menuType &&
          menuGrantee &&
          allowedRights(menuType, menuGrantee.uri).map(right => {
            const inherited =
              !access[menuType.shapeTreeUri]?.[menuGrantee.uri]?.[right] && fromMembers(menuType, menuGrantee, right);
            const checked = inherited || !!access[menuType.shapeTreeUri]?.[menuGrantee.uri]?.[right];
            return (
              <MenuItem
                key={right}
                role="menuitemcheckbox"
                aria-checked={checked}
                disabled={inherited}
                onClick={() =>
                  setAccess(cur => ({
                    ...cur,
                    [menuType.shapeTreeUri]: {
                      ...cur[menuType.shapeTreeUri],
                      [menuGrantee.uri]: toggleRight(cur[menuType.shapeTreeUri]?.[menuGrantee.uri], right)
                    }
                  }))
                }
                sx={{ minHeight: 44, alignItems: 'center' }}
              >
                <ListItemIcon>{checked && <CheckIcon fontSize="small" sx={{ color: colors.accent }} />}</ListItemIcon>
                <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                  <Box component="span" sx={{ display: 'flex', alignItems: 'center' }}>
                    {translate(right === 'read' ? 'app.share.read' : `app.share.${right}_items`)}
                    {/* Touch screens cannot show the tooltip */}
                    {right === 'create' && (
                      <Tooltip title={translate('app.share.create_info')}>
                        <InfoOutlinedIcon
                          fontSize="small"
                          color="action"
                          sx={{ ml: 1, '@media (hover: none)': { display: 'none' } }}
                        />
                      </Tooltip>
                    )}
                  </Box>
                  {inherited && (
                    <Box component="span" sx={{ fontSize: 12, color: colors.muted }}>
                      {translate('app.grant.from_members')}
                    </Box>
                  )}
                </Box>
              </MenuItem>
            );
          })}
      </Menu>
    </ConsentLayout>
  );
};

export default GrantAccessScreen;
