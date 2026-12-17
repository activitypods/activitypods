import React, { useCallback, useEffect, useState } from 'react';
import urlJoin from 'url-join';
import { useDataProvider, useGetIdentity, useGetOne, useLocaleState, useNotify, useTranslate } from 'react-admin';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Box, ButtonBase, InputBase } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import ScheduleIcon from '@mui/icons-material/Schedule';
import { useCheckAuthenticated } from '@semapps/auth-provider';
import { useOutbox, ACTIVITY_TYPES } from '@semapps/activitypub-components';
import { useContainers } from '@semapps/semantic-data-provider';
import ScreenLayout, {
  colors,
  headingFont,
  initials,
  PrimaryButton,
  SecondaryButton,
  Title
} from '../../common/screen/ScreenLayout';
import ProgressMessage from '../../common/ProgressMessage';
import { useGroup, Group } from '../../hooks/useGroups';
import { getGroupEndpoint } from '../../hooks/useGroupRights';
import ResourceCard from '../AuthorizePage/ResourceCard';
import CreateProfileScreen from '../AuthorizePage/CreateProfileScreen';
import { getLangString } from '../../utils';
import useResourceChoices, { isProfileContainer } from '../AuthorizePage/useResourceChoices';

type Status = 'member' | 'requested' | 'invited' | 'open' | 'moderated' | 'closed';

const getStatus = (group: Group): Status => {
  if (group.isMember) return 'member';
  if (group.rights.joinRequest) return 'requested';
  if (group.rights.invitation) return 'invited';
  if (group.joinPolicy === 'interop:OpenJoin') return 'open';
  if (group.joinPolicy === 'interop:ModeratedJoin') return 'moderated';
  return 'closed';
};

const POLL_INTERVAL = 1500;
const POLL_DURATION = 15000;

/**
 * Join a group, ask to join it or accept its invitation, after choosing the profile shared with its members.
 * Called by the apps (with their client_id) and by the page of the group.
 */
const JoinPage = () => {
  // @ts-expect-error TS(2554): Expected 1 arguments, but got 0.
  useCheckAuthenticated();
  const translate = useTranslate();
  const [locale] = useLocaleState();
  const notify = useNotify();
  const navigate = useNavigate();
  const dataProvider = useDataProvider();
  const outbox = useOutbox();
  const { data: identity } = useGetIdentity();
  const [searchParams] = useSearchParams();
  const groupUri = searchParams.get('group') || undefined;
  const appUri = searchParams.get('client_id');

  const { group, isLoading, refetch } = useGroup(groupUri);
  const { data: application } = useGetOne('App', { id: appUri }, { enabled: !!appUri });
  const containers = useContainers(undefined, '@default');
  const container = containers.find(isProfileContainer);
  const [version, setVersion] = useState(0);
  const resources = useResourceChoices({
    container,
    target: group && { id: group.id, name: group.name },
    version
  });
  const [selected, setSelected] = useState<string>();
  const [message, setMessage] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);

  const status = group && getStatus(group);
  const appName = application && getLangString(application['interop:applicationName'], locale);

  useEffect(() => {
    if (!resources) return;
    setSelected(current => current || (resources.find(r => r.sharedWithTarget) || resources[0])?.id);
  }, [resources]);

  // The app is given access to the data of the group, if needed, before going back to it
  const leave = useCallback(() => {
    if (appUri) navigate(`/authorize?client_id=${encodeURIComponent(appUri)}`);
    else if (group) navigate(`/network/${group.webfingerId}`);
    else navigate('/');
  }, [appUri, group, navigate]);

  useEffect(() => {
    if (status === 'member') leave();
  }, [status, leave]);

  useEffect(() => {
    setIsSubmitting(false);
  }, [status]);

  // The group answers asynchronously
  const waitForAnswer = async (isAnswered: (rights: any) => boolean) => {
    const endpoint = urlJoin(getGroupEndpoint(group!.webIdData)!, 'me');
    const start = Date.now();
    while (Date.now() - start < POLL_DURATION) {
      await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL));
      try {
        const { json } = await dataProvider.fetch(endpoint);
        if (isAnswered(json)) return true;
      } catch (e) {
        // The group may not be reachable for a while
      }
    }
    return false;
  };

  const post = (activity: object) => outbox.post({ actor: identity?.id, to: group!.id, ...activity });

  const join = async () => {
    setIsSubmitting(true);
    try {
      // Shared first, so that the admins can see it with the request
      if (!resources?.find(r => r.id === selected)?.sharedWithTarget) {
        await dataProvider.fetch(urlJoin(CONFIG.BACKEND_URL, '.auth-agent/authorizations'), {
          method: 'PUT',
          headers: new Headers({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            resourceUri: selected,
            authorizations: [{ grantee: group!.id, accessModes: ['acl:Read'] }]
          })
        });
      }
      await post({
        type: ACTIVITY_TYPES.JOIN,
        object: group!.id,
        content: (status === 'moderated' && message.trim()) || undefined
      });
      if (await waitForAnswer(rights => rights.roles?.length > 0 || !!rights.joinRequest)) {
        // The progress is shown until the status changes
        refetch();
        return;
      }
      notify('app.join.no_answer', { type: 'warning', messageArgs: { name: group!.name } });
    } catch (e: any) {
      notify(e.body?.message || e.message, { type: 'error' });
    }
    setIsSubmitting(false);
  };

  const cancelRequest = async () => {
    setIsSubmitting(true);
    try {
      await post({ type: ACTIVITY_TYPES.UNDO, object: group!.rights.joinRequest });
      await waitForAnswer(rights => !rights.joinRequest);
      notify('app.notification.join_request_cancelled', { type: 'success' });
      leave();
    } catch (e: any) {
      notify(e.body?.message || e.message, { type: 'error' });
      setIsSubmitting(false);
    }
  };

  const rejectInvitation = async () => {
    setIsSubmitting(true);
    try {
      await post({ type: ACTIVITY_TYPES.REJECT, object: group!.rights.invitation });
      notify('app.notification.group_invitation_rejected', { type: 'success' });
      leave();
    } catch (e: any) {
      notify(e.body?.message || e.message, { type: 'error' });
      setIsSubmitting(false);
    }
  };

  if (isLoading || (group && !resources) || status === 'member' || (appUri && !application))
    return <ProgressMessage message="ra.page.loading" />;

  if (!group) {
    return (
      <ScreenLayout actions={<PrimaryButton onClick={leave}>{translate('app.join.back')}</PrimaryButton>}>
        <Title>{translate('app.helper.group_not_found')}</Title>
      </ScreenLayout>
    );
  }

  if (isSubmitting) {
    return <ProgressMessage message={status === 'moderated' ? 'app.join.sending' : 'app.join.joining'} />;
  }

  if (isCreating || editing) {
    return (
      <CreateProfileScreen
        profileUri={editing}
        defaultLabel={group.name}
        submitLabel={translate(editing ? 'ra.action.save' : 'app.join.create')}
        onCancel={() => {
          setIsCreating(false);
          setEditing(undefined);
        }}
        onSaved={async profileUri => {
          if (isCreating) setSelected(profileUri);
          setVersion(v => v + 1);
          setIsCreating(false);
          setEditing(undefined);
        }}
      />
    );
  }

  const backLabel = appName ? translate('app.join.back_to', { app: appName }) : translate('app.join.back');
  const sharedProfile = resources?.find(r => r.sharedWithTarget);

  if (status === 'requested') {
    return (
      <ScreenLayout
        actions={
          <>
            <SecondaryButton onClick={cancelRequest} sx={{ color: '#B42318' }}>
              {translate('app.action.cancel_join_request')}
            </SecondaryButton>
            <PrimaryButton onClick={leave}>{backLabel}</PrimaryButton>
          </>
        }
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: '50%',
              bgcolor: colors.accentSoft,
              color: colors.accent,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <ScheduleIcon />
          </Box>
          <Title>{translate('app.join.requested_title', { name: group.name })}</Title>
          <Box sx={{ fontSize: 15, lineHeight: 1.5, color: '#374151' }}>{translate('app.join.requested_text')}</Box>
        </Box>
        {sharedProfile && (
          <Box
            sx={{
              display: 'flex',
              gap: 1.5,
              px: 2,
              py: 1.5,
              borderRadius: '12px',
              bgcolor: colors.surface,
              border: `1px solid ${colors.border}`,
              fontSize: 14
            }}
          >
            <Box component="span" sx={{ width: 140, color: colors.muted, flexShrink: 0 }}>
              {translate('app.join.shared_profile')}
            </Box>
            <Box component="span" sx={{ fontWeight: 500 }}>
              {sharedProfile.title}
            </Box>
          </Box>
        )}
        <Box sx={{ fontSize: 13, color: colors.muted }}>{translate('app.join.requested_note')}</Box>
      </ScreenLayout>
    );
  }

  const policyLabel = {
    invited: translate('app.join_policy.InviteOnly'),
    open: translate('app.join.policy_open'),
    moderated: translate('app.join.policy_moderated'),
    closed: translate('app.join_policy.InviteOnly')
  }[status!];

  const groupCard = (
    <Box
      component="section"
      sx={{
        display: 'flex',
        gap: 1.75,
        p: 2,
        borderRadius: '12px',
        bgcolor: colors.surface,
        border: `1px solid ${colors.border}`
      }}
    >
      {group.avatar ? (
        <Box
          component="img"
          src={group.avatar}
          alt=""
          sx={{ width: 48, height: 48, borderRadius: '12px', objectFit: 'cover', flexShrink: 0 }}
        />
      ) : (
        <Box
          sx={{
            width: 48,
            height: 48,
            borderRadius: '12px',
            bgcolor: colors.accent,
            color: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: headingFont,
            fontWeight: 600,
            fontSize: 20,
            flexShrink: 0
          }}
        >
          {initials(group.name).slice(0, 1)}
        </Box>
      )}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
          <Box component="span" sx={{ fontWeight: 600, fontSize: 16 }}>
            {group.name}
          </Box>
          <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
            {new URL(group.id).host}
          </Box>
        </Box>
        {group.summary && (
          <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.45, color: '#374151' }}>
            {group.summary}
          </Box>
        )}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, fontSize: 13, color: colors.muted, mt: 0.25 }}>
          <PeopleAltOutlinedIcon sx={{ fontSize: 16 }} />
          {policyLabel}
        </Box>
      </Box>
    </Box>
  );

  if (status === 'closed') {
    return (
      <ScreenLayout actions={<PrimaryButton onClick={leave}>{backLabel}</PrimaryButton>}>
        <Title>{translate('app.join.closed_title', { name: group.name })}</Title>
        {groupCard}
        <Box sx={{ fontSize: 15, color: '#374151' }}>{translate('app.join.closed_text')}</Box>
      </ScreenLayout>
    );
  }

  const actions = (
    <>
      <SecondaryButton onClick={status === 'invited' ? rejectInvitation : leave}>
        {translate(status === 'invited' ? 'app.join.reject' : 'ra.action.cancel')}
      </SecondaryButton>
      <PrimaryButton onClick={join} disabled={!selected}>
        {translate(
          status === 'invited'
            ? 'app.action.accept_group_invitation'
            : status === 'moderated'
              ? 'app.join.send_request'
              : 'app.join.join'
        )}
      </PrimaryButton>
    </>
  );

  return (
    <ScreenLayout actions={actions}>
      <Title>
        {translate(status === 'moderated' ? 'app.join.request_title' : 'app.join.title', { name: group.name })}
      </Title>

      {status === 'invited' && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.25,
            px: 1.75,
            py: 1.5,
            borderRadius: '10px',
            bgcolor: colors.accentSoft,
            color: colors.accentDark,
            fontSize: 14
          }}
        >
          <MailOutlineIcon sx={{ fontSize: 18 }} />
          {translate('app.join.invited')}
        </Box>
      )}

      {groupCard}

      <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
          <Box component="h2" sx={{ m: 0, fontSize: 15, fontWeight: 600 }}>
            {translate('app.join.profile_title')}
          </Box>
          <Box component="p" sx={{ m: 0, fontSize: 13, color: colors.muted }}>
            {translate(status === 'moderated' ? 'app.join.profile_hint_moderated' : 'app.join.profile_hint')}
          </Box>
        </Box>
        <Box
          role="radiogroup"
          aria-label={translate('app.consent.your_profiles')}
          sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
        >
          {resources!.map(resource => (
            <ResourceCard
              key={resource.id}
              resource={resource}
              selected={resource.id === selected}
              onSelect={() => setSelected(resource.id)}
              onEdit={() => setEditing(resource.id)}
              willBePublic={false}
            />
          ))}
          <ButtonBase
            onClick={() => setIsCreating(true)}
            sx={{
              justifyContent: 'flex-start',
              gap: 1.5,
              px: 1.75,
              py: 1.5,
              minHeight: 56,
              borderRadius: '12px',
              border: `1px dashed ${colors.faint}`,
              color: colors.text,
              fontFamily: 'inherit',
              fontWeight: 600,
              fontSize: 15
            }}
          >
            <AddIcon sx={{ color: colors.accent, fontSize: 18 }} />
            {translate('app.join.create_profile', { name: group.name })}
          </ButtonBase>
        </Box>
      </Box>

      {status === 'moderated' && (
        <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box component="label" htmlFor="join-message" sx={{ fontSize: 15, fontWeight: 600 }}>
            {translate('app.join.message')}{' '}
            <Box component="span" sx={{ fontWeight: 400, color: colors.muted }}>
              {translate('app.join.optional')}
            </Box>
          </Box>
          <InputBase
            id="join-message"
            multiline
            minRows={4}
            value={message}
            onChange={e => setMessage(e.target.value)}
            placeholder={translate('app.join.message_placeholder')}
            sx={{
              px: 1.75,
              py: 1.5,
              borderRadius: '10px',
              border: `1px solid ${colors.border}`,
              bgcolor: colors.surface,
              fontFamily: 'inherit',
              fontSize: 15,
              lineHeight: 1.45,
              '&.Mui-focused': { outline: `2px solid ${colors.accent}`, outlineOffset: '1px' }
            }}
          />
        </Box>
      )}
    </ScreenLayout>
  );
};

export default JoinPage;
