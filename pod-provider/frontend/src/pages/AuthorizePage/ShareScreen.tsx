import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import urlJoin from 'url-join';
import LinkHeader from 'http-link-header';
import {
  useTranslate,
  useGetList,
  useGetMany,
  useDataProvider,
  useGetIdentity,
  useLocaleState,
  useNotify
} from 'react-admin';
import {
  Box,
  Button,
  List,
  ListItem,
  ListItemAvatar,
  ListItemText,
  Avatar,
  IconButton,
  Menu,
  MenuItem,
  ListItemIcon,
  Divider,
  Autocomplete,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  Tooltip,
  Typography
} from '@mui/material';
import { useCompactPredicate } from '@semapps/semantic-data-provider';
import GroupsIcon from '@mui/icons-material/Groups';
import PublicIcon from '@mui/icons-material/Public';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';
import EditIcon from '@mui/icons-material/Edit';
import CheckIcon from '@mui/icons-material/Check';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import PublicOutlinedIcon from '@mui/icons-material/PublicOutlined';
import HowToRegOutlinedIcon from '@mui/icons-material/HowToRegOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import SearchIcon from '@mui/icons-material/Search';
import Header from '../../common/Header';
import ProgressMessage from '../../common/ProgressMessage';
import ScreenLayout, {
  colors,
  initials,
  PrimaryButton,
  SecondaryButton,
  Title
} from '../../common/screen/ScreenLayout';
import { Field, joinedInputSx } from '../../common/screen/fields';
import useResource from '../../hooks/useResource';
import useRoleLabel from '../../hooks/useRoleLabel';
import useFetchShapeTree from '../../hooks/useFetchShapeTree';
import { arrayOf, formatUsername, getRights, isGroupActor, withoutOwnerRole, Rights } from '../../utils';

// All the rights imply reading
export type Access = Partial<Rights> & { share?: boolean };
export type Right = keyof Access;
const RIGHTS: Right[] = ['read', 'create', 'update', 'delete', 'share'];
const FULL_ACCESS: Access = { read: true, create: true, update: true, delete: true, share: true };

export const toAccess = (accessModes: string[], onContainer: boolean, delegationAllowed?: boolean): Access => ({
  ...getRights(accessModes, onContainer),
  share: !!delegationAllowed && accessModes.length > 0
});

// Who may create resources may also update and delete them
const CREATOR_MODES = ['acl:Update', 'acl:Delete'];

export const toModes = (access: Access = {}) => {
  if (!access.read) return { accessModes: [], creatorAccessModes: [] };
  const accessModes = [
    'acl:Read',
    ...(access.create ? ['acl:Create'] : []),
    ...(access.update ? ['acl:Update'] : []),
    ...(access.delete ? ['acl:Delete'] : [])
  ];
  return {
    accessModes,
    creatorAccessModes: access.create ? CREATOR_MODES.filter(mode => !accessModes.includes(mode)) : []
  };
};

export const toggleRight = (access: Access = {}, right: Right): Access => {
  const value = !access[right];
  if (right === 'read' && !value) return {};
  return { ...access, [right]: value, read: true };
};

export const sameAccess = (a: Access = {}, b: Access = {}) => RIGHTS.every(right => !!a[right] === !!b[right]);

// The authorizations are managed by the server of the data owner, which may be another one (e.g. a remote group).
// The data provider reaches it through the proxy of the user's Pod.
export const getAuthorizationsEndpoint = (ownerUri?: string | null) => {
  const serverUrl =
    !ownerUri || ownerUri.startsWith(CONFIG.BACKEND_URL) ? CONFIG.BACKEND_URL : new URL(ownerUri).origin;
  return urlJoin(serverUrl, '.auth-agent/authorizations');
};

export const PUBLIC_GRANTEES = [
  { uri: 'http://xmlns.com/foaf/0.1/Agent', curie: 'foaf:Agent', key: 'everyone', icon: <PublicIcon /> },
  {
    uri: 'http://www.w3.org/ns/auth/acl#AuthenticatedAgent',
    curie: 'acl:AuthenticatedAgent',
    key: 'authenticated',
    icon: <VerifiedUserIcon />
  }
];

// The grantee may be compacted when read from the authorization
export const getPublicGrantee = (grantee: string) =>
  PUBLIC_GRANTEES.find(({ uri, curie }) => grantee === uri || grantee === curie);

type Grantee = {
  uri: string;
  label: string;
  secondary?: string;
  image?: string;
  isRole?: boolean;
  isAdmin?: boolean;
  isGroup?: boolean;
  role?: any;
};

const GranteeAvatar = ({ grantee }: { grantee: Grantee }) => (
  <Avatar src={grantee.image} sx={{ width: 32, height: 32 }}>
    {grantee.isRole ? <GroupsIcon /> : grantee.label?.toUpperCase()?.[0]}
  </Avatar>
);

// The people and roles with whom the data may be shared
const useGrantees = (authorizations: any): Grantee[] => {
  const translate = useTranslate();
  const roleLabel = useRoleLabel();
  const { data: identity } = useGetIdentity();
  const isGroup = !!authorizations?.isGroup;

  const { data: socialAgentRegistrations } = useGetList(
    'SocialAgentRegistration',
    { pagination: { page: 1, perPage: Infinity } },
    { enabled: !!authorizations && !isGroup }
  );

  const agentsUris: string[] = useMemo(
    () =>
      (isGroup
        ? authorizations.members
        : (socialAgentRegistrations || []).map((reg: any) => reg['interop:registeredAgent'])
      ).filter((uri: string) => uri !== identity?.id),
    [isGroup, authorizations, socialAgentRegistrations, identity]
  );

  const { data: actors } = useGetMany('Actor', { ids: agentsUris }, { enabled: agentsUris.length > 0 });

  // The private profiles are only readable for contacts
  const profilesUris: string[] = useMemo(() => (actors || []).map((a: any) => a?.url).filter(Boolean), [actors]);
  const { data: profiles } = useGetMany(
    'Profile',
    { ids: profilesUris },
    { enabled: profilesUris.length > 0, retry: false }
  );

  return useMemo(
    () => [
      ...withoutOwnerRole(authorizations?.roles || []).map((role: any) => ({
        uri: role.uri,
        label: roleLabel(role),
        secondary: isGroup
          ? translate('app.group.role')
          : translate('app.helper.members_count', { smart_count: role.membersCount }),
        isRole: true,
        isAdmin: role.isAdmin,
        role
      })),
      ...agentsUris.map(uri => {
        const actor = actors?.find((a: any) => a.id === uri);
        const profile = profiles?.find((p: any) => p.id === actor?.url);
        const isGroupGrantee = isGroupActor(actor);
        return {
          uri,
          label:
            profile?.['vcard:given-name'] || actor?.name || actor?.['foaf:nick'] || actor?.preferredUsername || uri,
          secondary: isGroupGrantee ? translate('app.helper.share_with_group_members') : formatUsername(uri),
          image: profile?.['vcard:photo'] || actor?.icon?.url,
          isGroup: isGroupGrantee
        };
      })
    ],
    [authorizations, isGroup, agentsUris, actors, profiles, roleLabel, translate]
  );
};

type ShareFormProps = {
  resourceUri?: string | null;
  shapeTreeUri?: string | null;
  podWebId?: string | null;
  onDone: () => void;
  onError?: () => void;
};

const useShareForm = ({ resourceUri, shapeTreeUri, podWebId, onDone, onError }: ShareFormProps) => {
  const dataProvider = useDataProvider();
  const notify = useNotify();
  const [locale] = useLocaleState();
  const fetchShapeTree = useFetchShapeTree();
  const [shapeTree, setShapeTree] = useState<any>();
  const [dataRegistrationUri, setDataRegistrationUri] = useState<string>();
  const [fullLabelPredicate, setFullLabelPredicate] = useState<string>();
  const [authorizations, setAuthorizations] = useState<any>();
  const [initialAccess, setInitialAccess] = useState<Record<string, Access>>({});
  const [access, setAccess] = useState<Record<string, Access>>({});
  const { data: resource, headers } = useResource(resourceUri) as any;
  const grantees = useGrantees(authorizations);
  const isGroup = !!authorizations?.isGroup;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (shapeTreeUri) fetchShapeTree(shapeTreeUri).then(setShapeTree);
  }, [shapeTreeUri, fetchShapeTree, setShapeTree]);

  // Find data registration (container) URI based on the resource header
  useEffect(() => {
    if (headers) {
      const linkHeader = LinkHeader.parse(headers.get('Link'));
      const dataRegistrationLinkHeader = linkHeader.rel('http://www.w3.org/ns/solid/interop#hasDataRegistration');
      if (dataRegistrationLinkHeader.length > 0) setDataRegistrationUri(dataRegistrationLinkHeader[0].uri);
    }
  }, [headers, setDataRegistrationUri]);

  // The containers of a group storage are not in the user's data servers, so the shape tree is read from the data registration
  useEffect(() => {
    if (!dataRegistrationUri) return;
    dataProvider
      .fetch(dataRegistrationUri, {
        headers: new Headers({
          Accept: 'application/ld+json',
          Prefer: 'return=representation; include="http://www.w3.org/ns/ldp#PreferMinimalContainer"'
        })
      })
      .then(({ json }: any) => fetchShapeTree(json['interop:registeredShapeTree']))
      .then((registeredShapeTree: any) => setFullLabelPredicate(registeredShapeTree?.describesInstance))
      .catch(() => {
        // Without the label predicate, the resource name is used
      });
  }, [dataRegistrationUri, dataProvider, fetchShapeTree]);

  const labelPredicate = useCompactPredicate(fullLabelPredicate!, resource?.['@context']);

  useEffect(() => {
    const authorizationsUrl = new URL(getAuthorizationsEndpoint(resourceUri || podWebId));
    if (resourceUri) {
      authorizationsUrl.searchParams.append('resource', resourceUri);
    } else if (shapeTreeUri) {
      authorizationsUrl.searchParams.append('shapeTree', shapeTreeUri);
      if (podWebId) authorizationsUrl.searchParams.append('podWebId', podWebId);
    }

    dataProvider
      .fetch(authorizationsUrl.toString(), { headers: new Headers({ Accept: 'application/json' }) })
      .then(({ json }: any) => {
        const currentAccess = Object.fromEntries([
          ...json.authorizations.map((auth: any) => [
            auth.grantee,
            toAccess(arrayOf(auth.accessModes), !resourceUri, auth.delegationAllowed)
          ]),
          // The admins have full access to all the data of the group, which can't be changed
          ...(json.roles || [])
            .filter((role: any) => role.isAdmin)
            .map((role: any) => [role.uri, { ...FULL_ACCESS, create: !resourceUri }])
        ]);
        setAuthorizations(json);
        setInitialAccess(currentAccess);
        setAccess(currentAccess);
      })
      // For example, a member of a group without the right to manage its access
      .catch((e: any) => {
        notify(e.body?.message || e.message, { type: 'error' });
        onErrorRef.current?.();
      });
  }, [resourceUri, shapeTreeUri, podWebId, dataProvider, notify]);

  const onShare = useCallback(async () => {
    const changed = Object.keys(access).filter(grantee => !sameAccess(access[grantee], initialAccess[grantee]));
    if (changed.length > 0) {
      await dataProvider.fetch(getAuthorizationsEndpoint(resourceUri || podWebId), {
        method: 'PUT',
        headers: new Headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...(resourceUri ? { resourceUri } : { shapeTreeUri, podWebId }),
          authorizations: changed.map(grantee => ({
            grantee,
            ...toModes(access[grantee]),
            delegationAllowed: !!access[grantee]?.share
          }))
        })
      });
    }
    onDone();
  }, [resourceUri, shapeTreeUri, podWebId, access, initialAccess, dataProvider, onDone]);

  const typeName: string = shapeTree?.label?.[locale] || shapeTree?.types?.join(', ') || '';
  const resourceName: string = (labelPredicate && resource?.[labelPredicate]) || resource?.name || '';

  return {
    authorizations,
    grantees,
    access,
    setAccess,
    onShare,
    typeName,
    resourceName,
    isGroup,
    onContainer: !resourceUri
  };
};

// A member allowed to share the data cannot give more than their own rights, nor make it public
const getAvailableRights = (authorizations: any, onContainer: boolean) => {
  const delegateModes: string[] | undefined = authorizations.delegateModes;
  const delegateRights = delegateModes && getRights(delegateModes, onContainer);
  return RIGHTS.filter(
    right =>
      (right !== 'create' || onContainer) &&
      (!delegateRights || right === 'read' || right === 'share' || delegateRights[right])
  );
};

// The rights of a grantee, changed through a menu
const AccessMenu = ({
  access,
  rights,
  onContainer,
  onChange
}: {
  access?: Access;
  rights: Right[];
  onContainer: boolean;
  onChange: (access: Access) => void;
}) => {
  const translate = useTranslate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <IconButton aria-label={translate('app.share.edit')} onClick={e => setAnchor(e.currentTarget)} edge="end">
        <EditIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {rights.map(right => (
          <MenuItem key={right} onClick={() => onChange(toggleRight(access, right))} sx={{ minHeight: 44 }}>
            <ListItemIcon>{access?.[right] && <CheckIcon fontSize="small" />}</ListItemIcon>
            {translate(
              onContainer && right !== 'read' && right !== 'share' ? `app.share.${right}_items` : `app.share.${right}`
            )}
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
          </MenuItem>
        ))}
        {access?.read && <Divider />}
        {access?.read && (
          <MenuItem
            onClick={() => {
              onChange({});
              setAnchor(null);
            }}
            sx={{ minHeight: 44 }}
          >
            <ListItemIcon />
            {translate('app.authorization.remove')}
          </MenuItem>
        )}
      </Menu>
    </>
  );
};

const ShareFormContent = ({ form }: { form: ReturnType<typeof useShareForm> }) => {
  const translate = useTranslate();
  const { authorizations, grantees, access, setAccess, isGroup, onContainer } = form;

  if (!authorizations) return null;

  const delegateModes: string[] | undefined = authorizations.delegateModes;
  const rights = getAvailableRights(authorizations, onContainer);
  const summary = (granteeAccess?: Access) =>
    granteeAccess?.read
      ? RIGHTS.filter(right => granteeAccess[right])
          .map(right => translate(`app.share.${right}`))
          .join(', ')
      : translate('app.authorization.none');
  const setGranteeAccess = (uri: string) => (granteeAccess: Access) =>
    setAccess(cur => ({ ...cur, [uri]: granteeAccess }));

  const withAccess = grantees.filter(grantee => access[grantee.uri]?.read);
  const options = grantees.filter(grantee => !withAccess.includes(grantee));
  const rowSx = { px: 0, py: 0.5, minHeight: 56, '& .MuiListItemSecondaryAction-root': { right: 8 } };

  return (
    <>
      <Autocomplete
        options={options}
        value={null}
        noOptionsText={translate('app.input.no_results')}
        blurOnSelect
        getOptionLabel={(option: Grantee) => option.label}
        filterOptions={(opts, { inputValue }) =>
          opts.filter(o => `${o.label} ${o.secondary || ''}`.toLowerCase().includes(inputValue.toLowerCase()))
        }
        onChange={(e, grantee: Grantee | null) => {
          if (grantee) setAccess(cur => ({ ...cur, [grantee.uri]: { read: true } }));
        }}
        renderOption={(props, option) => (
          <ListItem {...props} key={option.uri}>
            <ListItemAvatar>
              <GranteeAvatar grantee={option} />
            </ListItemAvatar>
            <ListItemText primary={option.label} secondary={option.secondary} />
          </ListItem>
        )}
        renderInput={params => (
          <TextField
            {...params}
            size="small"
            label={translate(isGroup ? 'app.input.share_search_group' : 'app.input.share_search')}
          />
        )}
      />
      <List sx={{ width: '100%' }}>
        {!delegateModes &&
          PUBLIC_GRANTEES.map(({ uri, key, icon }) => (
            <ListItem
              key={uri}
              sx={rowSx}
              secondaryAction={
                <AccessMenu
                  access={access[uri]}
                  rights={rights.filter(right => right !== 'share')}
                  onContainer={onContainer}
                  onChange={setGranteeAccess(uri)}
                />
              }
            >
              <ListItemAvatar>
                <Avatar sx={{ width: 32, height: 32 }}>{icon}</Avatar>
              </ListItemAvatar>
              <ListItemText primary={translate(`app.share.${key}`)} secondary={summary(access[uri])} sx={{ pr: 5 }} />
            </ListItem>
          ))}
        {withAccess.map(grantee => (
          <ListItem
            key={grantee.uri}
            sx={rowSx}
            secondaryAction={
              // The access of the admins cannot be changed
              !grantee.isAdmin && (
                <AccessMenu
                  access={access[grantee.uri]}
                  rights={rights}
                  onContainer={onContainer}
                  onChange={setGranteeAccess(grantee.uri)}
                />
              )
            }
          >
            <ListItemAvatar>
              <GranteeAvatar grantee={grantee} />
            </ListItemAvatar>
            <ListItemText
              primary={
                <Box display="flex" alignItems="baseline" gap={1}>
                  {grantee.label}
                  <Typography variant="body2" color="text.secondary" noWrap>
                    {grantee.secondary}
                  </Typography>
                </Box>
              }
              secondary={summary(access[grantee.uri])}
              sx={{ pr: 5 }}
            />
          </ListItem>
        ))}
      </List>
    </>
  );
};

const ShareButtons = ({ onShare, onCancel }: { onShare: () => void; onCancel: () => void }) => {
  const translate = useTranslate();
  return (
    <Box display="flex" justifyContent="end">
      <Button color="secondary" onClick={onCancel} sx={{ ml: 1 }}>
        {translate('ra.action.cancel')}
      </Button>
      <Button variant="contained" color="secondary" onClick={onShare} sx={{ ml: 1 }}>
        {translate('app.action.share')}
      </Button>
    </Box>
  );
};

const avatarSx = {
  width: 36,
  height: 36,
  borderRadius: '50%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0,
  fontWeight: 600,
  fontSize: 13
};

const RowAvatar = ({ grantee, icon }: { grantee?: Grantee; icon?: React.ReactNode }) => {
  if (grantee?.image)
    return <Box component="img" src={grantee.image} alt="" sx={{ ...avatarSx, objectFit: 'cover' }} />;
  if (icon) return <Box sx={{ ...avatarSx, bgcolor: colors.background, color: '#374151' }}>{icon}</Box>;
  return <Box sx={{ ...avatarSx, bgcolor: colors.accentSoft, color: colors.accent }}>{initials(grantee?.label)}</Box>;
};

const GranteeRow = ({
  avatar,
  label,
  hint,
  summary,
  highlighted,
  action
}: {
  avatar: React.ReactNode;
  label: string;
  hint?: string;
  summary: string;
  highlighted: boolean;
  action: React.ReactNode;
}) => (
  <Box
    component="section"
    aria-label={label}
    sx={{
      display: 'flex',
      alignItems: 'center',
      gap: 1.5,
      pl: 2,
      pr: 1,
      py: 1.25,
      minHeight: 68,
      boxSizing: 'border-box'
    }}
  >
    {avatar}
    <Box
      sx={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        flexDirection: { xs: 'column', sm: 'row' },
        alignItems: { sm: 'center' },
        gap: { xs: 0.25, sm: 1.5 }
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
        <Box component="span" sx={{ fontWeight: 600, fontSize: 15, overflowWrap: 'anywhere' }}>
          {label}
        </Box>
        {hint && (
          <Box component="span" sx={{ fontSize: 13, color: colors.muted, overflowWrap: 'anywhere' }}>
            {hint}
          </Box>
        )}
      </Box>
      <Box
        component="span"
        sx={{
          fontSize: 14,
          textAlign: { sm: 'right' },
          color: highlighted ? colors.accentDark : colors.muted,
          fontWeight: highlighted ? 600 : 400
        }}
      >
        {summary}
      </Box>
    </Box>
    {action}
  </Box>
);

// Share screen opened by an application
const ShareScreen = ({ resourceUri, shapeTreeUri, podWebId, accessApp }: any) => {
  const translate = useTranslate();
  const notify = useNotify();
  const roleLabel = useRoleLabel();
  const [isSaving, setIsSaving] = useState(false);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; uri: string }>();
  const form = useShareForm({ resourceUri, shapeTreeUri, podWebId, onDone: accessApp, onError: accessApp });
  const { authorizations, grantees, access, setAccess, typeName, resourceName, isGroup, onContainer } = form;

  if (!authorizations) return <ProgressMessage message="ra.page.loading" />;

  const rights = getAvailableRights(authorizations, onContainer);
  const roles = grantees.filter(grantee => grantee.isRole);
  const membersRole = roles.find(grantee => grantee.role?.isDefaultRole);
  const adminRoles = roles.filter(grantee => grantee.isAdmin);
  const otherRoles = roles.filter(grantee => !grantee.isAdmin && !grantee.role?.isDefaultRole);
  // Besides the members, only the roles with an access are listed, the others are added through the search
  const listedRoles = otherRoles.filter(grantee => access[grantee.uri]?.read);
  const people = grantees.filter(grantee => !grantee.isRole && access[grantee.uri]?.read);
  const options = grantees.filter(
    grantee => (!grantee.isRole || otherRoles.includes(grantee)) && !access[grantee.uri]?.read
  );
  const publicGrantees = authorizations.delegateModes ? [] : PUBLIC_GRANTEES;

  const rightsOf = (uri: string) => (getPublicGrantee(uri) ? rights.filter(right => right !== 'share') : rights);
  // The roles holders are members, so they get at least what the members get
  const isInherited = (uri: string, right: Right) =>
    !!membersRole &&
    otherRoles.some(role => role.uri === uri) &&
    !access[uri]?.[right] &&
    !!access[membersRole.uri]?.[right];
  const effectiveRights = (uri: string) =>
    rightsOf(uri).filter(right => access[uri]?.[right] || isInherited(uri, right));
  const listRights = (list: Right[]) => list.map(right => translate(`app.share.${right}`)).join(', ');

  const summarize = (uri: string): [string, boolean] => {
    const effective = effectiveRights(uri);
    if (effective.length === 0) return [translate('app.authorization.none'), false];
    if (!membersRole || !otherRoles.some(role => role.uri === uri)) return [listRights(effective), true];
    const extra = effective.filter(right => !access[membersRole.uri]?.[right]);
    return extra.length > 0 ? [`+ ${listRights(extra)}`, true] : [translate('app.grant.like_members'), false];
  };

  const roleName = (grantee: Grantee) =>
    ['admin', 'member'].includes(grantee.role.id) &&
    roleLabel(grantee.role) === translate(`app.role.${grantee.role.id}`)
      ? translate(`app.grant.${grantee.role.id}s`)
      : grantee.label;
  const peopleCount = (grantee: Grantee) =>
    translate('app.grant.people', { smart_count: grantee.role.membersCount || 0 });

  const editButton = (uri: string, label: string) => (
    <IconButton
      aria-label={`${translate('app.share.edit')} : ${label}`}
      aria-haspopup="menu"
      onClick={e => setMenu({ anchor: e.currentTarget, uri })}
      sx={{ width: 44, height: 44, color: '#374151' }}
    >
      <EditOutlinedIcon sx={{ fontSize: 18 }} />
    </IconButton>
  );

  const save = async () => {
    setIsSaving(true);
    try {
      await form.onShare();
    } catch (e: any) {
      setIsSaving(false);
      notify(e.body?.message || e.message, { type: 'error' });
    }
  };

  const text = shapeTreeUri
    ? translate(isGroup ? 'app.share.text_type_group' : 'app.share.text_type', { typeName })
    : resourceName
      ? translate(isGroup ? 'app.share.text_named_group' : 'app.share.text_named', { resourceName })
      : translate(isGroup ? 'app.share.text_group' : 'app.share.text');

  return (
    <ScreenLayout
      actions={
        <>
          <SecondaryButton onClick={accessApp} disabled={isSaving}>
            {translate('ra.action.cancel')}
          </SecondaryButton>
          <PrimaryButton onClick={save} disabled={isSaving}>
            {translate('app.action.share')}
          </PrimaryButton>
        </>
      }
    >
      <Header title="app.titles.share" />
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Title>{translate('app.share.title')}</Title>
        <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
          {text}
        </Box>
      </Box>

      {options.length > 0 && (
        <Field
          label={translate(isGroup ? 'app.share.add_member_or_role' : 'app.share.add_contact')}
          htmlFor="share-search"
        >
          <Autocomplete
            id="share-search"
            noOptionsText={translate('app.input.no_results')}
            options={options}
            value={null}
            blurOnSelect
            getOptionLabel={(option: Grantee) => option.label}
            filterOptions={(opts, { inputValue }) =>
              opts.filter(o => `${o.label} ${o.secondary || ''}`.toLowerCase().includes(inputValue.toLowerCase()))
            }
            onChange={(e, grantee: Grantee | null) => {
              if (grantee) setAccess(cur => ({ ...cur, [grantee.uri]: { read: true } }));
            }}
            renderOption={(props, option) => (
              <Box
                component="li"
                {...props}
                key={option.uri}
                sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minHeight: 56 }}
              >
                <RowAvatar
                  grantee={option}
                  icon={option.isGroup || option.isRole ? <GroupsOutlinedIcon fontSize="small" /> : undefined}
                />
                <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <Box component="span" sx={{ fontSize: 15, fontWeight: 500 }}>
                    {option.isRole ? roleName(option) : option.label}
                  </Box>
                  <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
                    {option.isRole ? peopleCount(option) : option.secondary}
                  </Box>
                </Box>
              </Box>
            )}
            renderInput={params => (
              <Box ref={params.InputProps.ref} sx={{ ...joinedInputSx, pl: 1.5, color: colors.muted }}>
                <SearchIcon fontSize="small" />
                <input {...params.inputProps} placeholder={translate('app.share.search_placeholder')} />
              </Box>
            )}
          />
        </Field>
      )}

      <Box
        sx={{
          bgcolor: colors.surface,
          border: `1px solid ${colors.border}`,
          borderRadius: '12px',
          overflow: 'hidden',
          '& > section + section': { borderTop: `1px solid ${colors.border}` }
        }}
      >
        {adminRoles.map(grantee => (
          <GranteeRow
            key={grantee.uri}
            avatar={<RowAvatar icon={<GroupsOutlinedIcon fontSize="small" />} />}
            label={roleName(grantee)}
            hint={peopleCount(grantee)}
            summary={translate('app.grant.full')}
            highlighted
            action={
              <Box sx={{ width: 44, height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <LockOutlinedIcon
                  aria-label={translate('app.grant.locked')}
                  role="img"
                  sx={{ fontSize: 18, color: '#6B7280' }}
                />
              </Box>
            }
          />
        ))}
        {[...(membersRole ? [membersRole] : []), ...listedRoles].map(grantee => {
          const [summary, highlighted] = summarize(grantee.uri);
          return (
            <GranteeRow
              key={grantee.uri}
              avatar={<RowAvatar icon={<GroupsOutlinedIcon fontSize="small" />} />}
              label={roleName(grantee)}
              hint={peopleCount(grantee)}
              summary={summary}
              highlighted={highlighted}
              action={editButton(grantee.uri, roleName(grantee))}
            />
          );
        })}
        {people.map(grantee => {
          const [summary, highlighted] = summarize(grantee.uri);
          return (
            <GranteeRow
              key={grantee.uri}
              avatar={
                <RowAvatar
                  grantee={grantee}
                  icon={grantee.isGroup ? <GroupsOutlinedIcon fontSize="small" /> : undefined}
                />
              }
              label={grantee.label}
              hint={grantee.secondary}
              summary={summary}
              highlighted={highlighted}
              action={editButton(grantee.uri, grantee.label)}
            />
          );
        })}
        {publicGrantees.map(({ uri, key }) => {
          const [summary, highlighted] = summarize(uri);
          const label = translate(`app.share.${key}`);
          return (
            <GranteeRow
              key={uri}
              avatar={
                <RowAvatar
                  icon={
                    key === 'everyone' ? (
                      <PublicOutlinedIcon fontSize="small" />
                    ) : (
                      <HowToRegOutlinedIcon fontSize="small" />
                    )
                  }
                />
              }
              label={label}
              hint={translate(key === 'everyone' ? 'app.grant.everyone_hint' : 'app.share.authenticated_hint')}
              summary={summary}
              highlighted={highlighted}
              action={editButton(uri, label)}
            />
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
        {menu &&
          rightsOf(menu.uri).map(right => {
            const inherited = isInherited(menu.uri, right);
            const checked = inherited || !!access[menu.uri]?.[right];
            return (
              <MenuItem
                key={right}
                role="menuitemcheckbox"
                aria-checked={checked}
                disabled={inherited}
                onClick={() => {
                  setAccess(cur => ({ ...cur, [menu.uri]: toggleRight(cur[menu.uri], right) }));
                  // Unchecking "read" removes the grantee from the list
                  if (
                    right === 'read' &&
                    checked &&
                    [...listedRoles, ...people].some(grantee => grantee.uri === menu.uri)
                  )
                    setMenu(undefined);
                }}
                sx={{ minHeight: 44 }}
              >
                <ListItemIcon>{checked && <CheckIcon fontSize="small" sx={{ color: colors.accent }} />}</ListItemIcon>
                {translate(
                  onContainer && right !== 'read' && right !== 'share'
                    ? `app.share.${right}_items`
                    : `app.share.${right}`
                )}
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
              </MenuItem>
            );
          })}
      </Menu>
    </ScreenLayout>
  );
};

const ShareDialogContent = ({ onClose, ...props }: Omit<ShareFormProps, 'onDone'> & { onClose: () => void }) => {
  const translate = useTranslate();
  const form = useShareForm({ ...props, onDone: onClose });

  return (
    <>
      <DialogTitle sx={{ pb: 1 }}>{translate('app.action.manage_access')}</DialogTitle>
      <DialogContent>
        <ShareFormContent form={form} />
        <ShareButtons onShare={form.onShare} onCancel={onClose} />
      </DialogContent>
    </>
  );
};

export const ShareDialog = ({
  open,
  onClose,
  ...props
}: Omit<ShareFormProps, 'onDone'> & { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm">
    {open && <ShareDialogContent onClose={onClose} {...props} />}
  </Dialog>
);

export default ShareScreen;
