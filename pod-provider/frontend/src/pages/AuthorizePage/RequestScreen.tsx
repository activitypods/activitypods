import React, { useEffect, useMemo, useState } from 'react';
import urlJoin from 'url-join';
import { fetchUtils, useDataProvider, useGetIdentity, useNotify, useTranslate } from 'react-admin';
import { Box, ButtonBase } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { useContainers } from '@semapps/semantic-data-provider';
import ConsentLayout, {
  colors,
  headingFont,
  initials,
  PrimaryButton,
  SecondaryButton,
  Title
} from '../../common/consent/ConsentLayout';
import ProgressMessage from '../../common/ProgressMessage';
import AccessNeedsList from '../../common/list/AccessNeedsList';
import useGroups from '../../hooks/useGroups';
import ResourceCard, { ResourceChoice } from './ResourceCard';
import CreateProfileScreen from './CreateProfileScreen';
import { arrayOf } from '../../utils';

const PUBLIC_AGENTS = ['foaf:Agent', 'http://xmlns.com/foaf/0.1/Agent'];
const PROFILE_TYPE = 'https://www.w3.org/ns/activitystreams#Profile';

const isTrue = (value: any) => `${value}` === 'true';

/**
 * Grant an optional access need group, asked by the app when it needs it.
 * For a need with interop:singleInstance, the user picks or creates the resource to share.
 */
const RequestScreen = ({ application, accessNeedGroupUri, accessApp }: any) => {
  const translate = useTranslate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const { data: identity } = useGetIdentity();
  const { groups } = useGroups();
  const containers = useContainers(undefined, '@default');
  const [accessNeedGroup, setAccessNeedGroup] = useState<any>();
  const [accessNeeds, setAccessNeeds] = useState<any[]>();
  const [resources, setResources] = useState<ResourceChoice[]>();
  const [selected, setSelected] = useState<string>();
  const [isCreating, setIsCreating] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [version, setVersion] = useState(0);

  // Only the groups declared by the app may be asked
  useEffect(() => {
    if (!arrayOf(application['interop:hasAccessNeedGroup']).includes(accessNeedGroupUri)) {
      notify('app.consent.unknown_request', { type: 'error' });
      accessApp();
      return;
    }
    (async () => {
      const { json: group } = await fetchUtils.fetchJson(accessNeedGroupUri);
      const needs = await Promise.all(
        arrayOf(group['interop:hasAccessNeed']).map(async uri => (await fetchUtils.fetchJson(uri)).json)
      );
      setAccessNeedGroup(group);
      setAccessNeeds(needs);
    })().catch(e => notify(e.message, { type: 'error' }));
  }, [application, accessNeedGroupUri, accessApp, notify]);

  const listedNeeds = useMemo(
    () => [...(accessNeeds || []), ...arrayOf(accessNeedGroup?.['apods:hasSpecialRights'])],
    [accessNeeds, accessNeedGroup]
  );
  const singleNeed = accessNeeds?.find(need => isTrue(need['interop:singleInstance']));
  const shareWith = arrayOf(singleNeed?.['interop:shareWith']).map(t =>
    typeof t === 'string' ? t : t?.id || t?.['@id']
  );
  const targetGroup = groups.find(group => shareWith.includes(group.webIdData?.['pim:storage']));
  const [groupIsPublic, setGroupIsPublic] = useState(false);
  const isPublic = groupIsPublic || shareWith.some(target => PUBLIC_AGENTS.includes(target));
  const container = containers.find(c => c.shapeTreeUri === singleNeed?.['interop:registeredShapeTree']);
  const isProfile = arrayOf(container?.types).includes(PROFILE_TYPE);

  // The resource is also made public if the group makes this type of data public
  const shapeTreeUri = singleNeed?.['interop:registeredShapeTree'];
  const targetGroupUri = targetGroup?.id;
  useEffect(() => {
    if (!targetGroupUri || !shapeTreeUri) return;
    (async () => {
      const config = await dataProvider.addPodServer(targetGroupUri);
      const groupContainer = config.dataServers[targetGroupUri]?.containers?.find(c => c.shapeTreeUri === shapeTreeUri);
      if (!groupContainer?.uri) return;
      // Without credentials, as a visitor
      const response = await fetch(groupContainer.uri, { headers: { Accept: 'application/ld+json' } });
      setGroupIsPublic(response.ok);
    })().catch(() => {
      // The backend decides anyway
    });
  }, [targetGroupUri, shapeTreeUri, dataProvider]);

  // The resources of the user matching the shape tree, with whom they are already shared
  useEffect(() => {
    if (!singleNeed || !container?.uri || !identity?.id) return;
    (async () => {
      const { json } = await dataProvider.fetch(container.uri);
      // The container also holds the cached resources of contacts
      const own = arrayOf(json['ldp:contains']).filter((r: any) => r.id.startsWith(`${identity.id}/`));
      const choices = await Promise.all(
        own.map(async (resource: any) => {
          const { json: access } = await dataProvider.fetch(
            urlJoin(CONFIG.BACKEND_URL, `.auth-agent/authorizations?resource=${encodeURIComponent(resource.id)}`)
          );
          const grantees = arrayOf(access.authorizations).map((a: any) => a.grantee);
          const resourceIsPublic = grantees.some(grantee => PUBLIC_AGENTS.includes(grantee));
          const audience = resourceIsPublic
            ? translate('app.consent.audience_public')
            : targetGroup && grantees.includes(targetGroup.id)
              ? translate('app.consent.audience_target', { name: targetGroup.name })
              : grantees.length > 0
                ? translate('app.consent.audience_shared', { smart_count: grantees.length })
                : translate('app.consent.audience_private');
          return {
            id: resource.id,
            title:
              resource['skos:prefLabel'] ||
              (container.labelPredicate && resource[container.labelPredicate]) ||
              resource['vcard:fn'] ||
              resource.id,
            audience,
            isPublic: resourceIsPublic,
            sharedWithTarget: !!targetGroup && grantees.includes(targetGroup.id),
            fields: isProfile ? profileFields(resource, translate) : []
          };
        })
      );
      setResources(choices);
      setSelected(
        current => current || (choices.find(c => (isPublic ? c.isPublic : c.sharedWithTarget)) || choices[0])?.id
      );
    })().catch(e => notify(e.message, { type: 'error' }));
  }, [singleNeed, container, identity?.id, isProfile, isPublic, targetGroup, dataProvider, translate, notify, version]);

  const grant = async (resourceUri?: string) => {
    setIsSubmitting(true);
    try {
      await dataProvider.fetch(urlJoin(CONFIG.BACKEND_URL, '.auth-agent/app-registrations/grant'), {
        method: 'POST',
        headers: new Headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          appUri: application.id,
          accessNeedGroup: accessNeedGroupUri,
          selectedResources: singleNeed && resourceUri ? { [singleNeed.id]: resourceUri } : undefined
        })
      });
      await accessApp();
    } catch (e: any) {
      setIsSubmitting(false);
      notify(e.body?.message || e.message, { type: 'error' });
    }
  };

  const appName = application['interop:applicationName'];
  const selectedResource = resources?.find(r => r.id === selected);
  const ctaLabel = isPublic
    ? translate(selectedResource?.isPublic ? 'app.consent.share_profile' : 'app.consent.make_public_and_share')
    : targetGroup
      ? translate('app.consent.share_with_members')
      : translate('app.consent.share');

  if (isSubmitting || !accessNeeds || (singleNeed && !resources))
    return <ProgressMessage message="app.notification.app_registration_progress" />;

  if (isCreating) {
    return (
      <CreateProfileScreen
        defaultLabel={targetGroup?.name || appName}
        submitLabel={translate('app.consent.create_and_share')}
        onCancel={() => setIsCreating(false)}
        onSaved={async profileUri => {
          setVersion(v => v + 1);
          setIsCreating(false);
          await grant(profileUri);
        }}
      />
    );
  }

  if (editing) {
    return (
      <CreateProfileScreen
        profileUri={editing}
        defaultLabel={targetGroup?.name || appName}
        submitLabel={translate('ra.action.save')}
        onCancel={() => setEditing(undefined)}
        onSaved={async () => {
          setVersion(v => v + 1);
          setEditing(undefined);
        }}
      />
    );
  }

  const appLine = (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
      {application['interop:applicationThumbnail'] ? (
        <Box
          component="img"
          src={application['interop:applicationThumbnail']}
          alt=""
          sx={{ width: 32, height: 32, borderRadius: '8px', objectFit: 'cover', flexShrink: 0 }}
        />
      ) : (
        <Box
          sx={{
            width: 32,
            height: 32,
            borderRadius: '8px',
            bgcolor: colors.accent,
            color: '#FFFFFF',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: headingFont,
            fontWeight: 600,
            fontSize: 15,
            flexShrink: 0
          }}
        >
          {initials(targetGroup?.name || appName).slice(0, 1)}
        </Box>
      )}
      <Box sx={{ fontSize: 13, color: colors.muted }}>
        {targetGroup ? `${targetGroup.name}, ${translate('app.consent.via')} ` : ''}
        <Box component="strong" sx={{ color: colors.text, fontWeight: 600 }}>
          {appName}
        </Box>
      </Box>
    </Box>
  );

  const actions = (
    <>
      <SecondaryButton onClick={accessApp}>{translate('app.consent.dont_share')}</SecondaryButton>
      <PrimaryButton onClick={() => grant(selected)} disabled={!!singleNeed && !selected}>
        {singleNeed ? ctaLabel : translate('app.action.accept')}
      </PrimaryButton>
    </>
  );

  if (!singleNeed) {
    return (
      <ConsentLayout actions={actions}>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          {appLine}
          <Title>{translate('app.consent.title_generic', { app: appName })}</Title>
        </Box>
        <Box sx={{ bgcolor: colors.surface, borderRadius: '12px', border: `1px solid ${colors.border}` }}>
          <AccessNeedsList required accessNeeds={listedNeeds} />
        </Box>
      </ConsentLayout>
    );
  }

  return (
    <ConsentLayout actions={actions}>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
        {appLine}
        <Title>
          {isPublic
            ? translate('app.consent.choose_public')
            : targetGroup
              ? translate('app.consent.choose_members', { name: targetGroup.name })
              : translate('app.consent.choose_app', { app: appName })}
        </Title>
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
            onEdit={isProfile ? () => setEditing(resource.id) : undefined}
            willBePublic={isPublic && !resource.isPublic}
          />
        ))}
        {isProfile && (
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
            {translate('app.consent.create_profile')}
          </ButtonBase>
        )}
      </Box>
    </ConsentLayout>
  );
};

const profileFields = (profile: any, translate: (key: string) => string) => {
  const name =
    profile['vcard:fn'] || [profile['vcard:given-name'], profile['vcard:family-name']].filter(Boolean).join(' ');
  const photo = profile['vcard:photo'];
  return [
    { label: translate('app.consent.name'), value: name || '—' },
    { label: translate('app.consent.note'), value: profile['vcard:note'] || '—' },
    {
      label: translate('app.consent.photo'),
      value: photo ? (
        <Box
          component="img"
          src={photo}
          alt=""
          sx={{ width: 24, height: 24, borderRadius: '50%', verticalAlign: 'middle' }}
        />
      ) : (
        '—'
      )
    }
  ];
};

export default RequestScreen;
