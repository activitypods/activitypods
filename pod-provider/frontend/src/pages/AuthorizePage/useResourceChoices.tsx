import React, { useEffect, useState } from 'react';
import urlJoin from 'url-join';
import { useDataProvider, useGetIdentity, useNotify, useTranslate } from 'react-admin';
import { Box } from '@mui/material';
import { arrayOf } from '../../utils';
import type { ResourceChoice } from './ResourceCard';

export const PUBLIC_AGENTS = ['foaf:Agent', 'http://xmlns.com/foaf/0.1/Agent'];
export const PROFILE_TYPE = 'https://www.w3.org/ns/activitystreams#Profile';

export const isProfileContainer = (container?: any) => arrayOf(container?.types).includes(PROFILE_TYPE);

/**
 * The resources of the user in a container, with whom they are already shared
 */
const useResourceChoices = ({
  container,
  target,
  version = 0
}: {
  container?: any;
  /** The group with which the resource will be shared */
  target?: { id: string; name: string };
  version?: number;
}) => {
  const translate = useTranslate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const { data: identity } = useGetIdentity();
  const [resources, setResources] = useState<ResourceChoice[]>();
  const isProfile = isProfileContainer(container);

  useEffect(() => {
    if (!container?.uri || !identity?.id) return;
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
          const sharedWithTarget = !!target && grantees.includes(target.id);
          const audience = resourceIsPublic
            ? translate('app.consent.audience_public')
            : sharedWithTarget
              ? translate('app.consent.audience_target', { name: target!.name })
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
            sharedWithTarget,
            fields: isProfile ? profileFields(resource, translate) : []
          };
        })
      );
      setResources(choices);
    })().catch(e => notify(e.message, { type: 'error' }));
  }, [container, identity?.id, isProfile, target?.id, target?.name, dataProvider, translate, notify, version]);

  return resources;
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

export default useResourceChoices;
