import React, { useMemo, useRef, useState } from 'react';
import urlJoin from 'url-join';
import rdf from '@rdfjs/data-model';
import { useTranslate, useDataProvider, useGetIdentity, useNotify } from 'react-admin';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCheckAuthenticated } from '@semapps/auth-provider';
import { Box, ButtonBase } from '@mui/material';
import ChoosePodProviderPage from './ChoosePodProviderPage/ChoosePodProviderPage';
import Header from '../common/Header';
import ConsentLayout, { colors, PrimaryButton, SecondaryButton, Title } from '../common/consent/ConsentLayout';
import { compressImage, isURL } from '../utils';

const GROUP_TYPES = [
  { id: 'foaf:Group', key: 'group' },
  { id: 'foaf:Organization', key: 'organization' },
  { id: 'as:Application', key: 'application' }
];

const slugify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const labelSx = { fontSize: 14, fontWeight: 500 };
const helperSx = { fontSize: 13, color: colors.muted };

const inputSx = {
  minHeight: 44,
  px: 1.5,
  borderRadius: '8px',
  border: `1px solid ${colors.faint}`,
  fontFamily: 'inherit',
  fontSize: 15,
  color: colors.text,
  bgcolor: colors.surface,
  boxSizing: 'border-box'
};

const CreateGroupPage = () => {
  const translate = useTranslate();
  const navigate = useNavigate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  // @ts-expect-error TS(2554): Expected 1 arguments, but got 0.
  useCheckAuthenticated();
  const { data: identity } = useGetIdentity();
  const [searchParams] = useSearchParams();
  // An app may ask to come back with the WebID of the new group
  const redirect = searchParams.get('redirect');
  const [podProviderUrl, setPodProviderUrl] = useState<string>(CONFIG.BACKEND_URL);
  const [isChoosingProvider, setIsChoosingProvider] = useState(false);
  const [name, setName] = useState(searchParams.get('name') || '');
  const [idEdit, setIdEdit] = useState(searchParams.get('id') || undefined);
  const [type, setType] = useState(
    GROUP_TYPES.some(t => t.id === searchParams.get('type')) ? searchParams.get('type')! : 'foaf:Group'
  );
  const [file, setFile] = useState<File>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Kept if a later step fails, so that submitting again doesn't try to create the same group
  const [createdGroup, setCreatedGroup] = useState<{ id: string; webId: string }>();
  const fileInput = useRef<HTMLInputElement>(null);

  const id = idEdit ?? slugify(name);
  const fileUrl = useMemo(() => file && URL.createObjectURL(file), [file]);
  const host = new URL(podProviderUrl).host;

  const onSubmit = async () => {
    setIsSubmitting(true);
    try {
      // TODO Find the group create endpoint by fetching the /.well-known/solid endpoint of the Pod provider

      let groupWebId = createdGroup?.id === id ? createdGroup.webId : undefined;
      if (!groupWebId) {
        // Create the group with the id and type
        const createGroupResponse = await dataProvider.fetch(urlJoin(podProviderUrl, '.account/groups'), {
          method: 'POST',
          body: JSON.stringify({ id, type }),
          headers: new Headers({ 'Content-Type': 'application/json' })
        });

        groupWebId = createGroupResponse.headers.get('Location')!;

        // Claim the group with the user webId
        await dataProvider.fetch(
          urlJoin(podProviderUrl, '.account', identity!.webIdData.preferredUsername, 'claimGroup'),
          {
            method: 'POST',
            body: JSON.stringify({ groupWebId }),
            headers: new Headers({ 'Content-Type': 'application/json' })
          }
        );
        setCreatedGroup({ id, webId: groupWebId });
      }

      if (file) {
        // Upload the logo on the group's storage, as in the public profile page
        const { data: group } = await dataProvider.getOne('Actor', { id: groupWebId });
        const image = await compressImage(file);
        const { headers } = await dataProvider.fetch(urlJoin(group['pim:storage'], 'semapps/file'), {
          method: 'POST',
          body: image,
          headers: new Headers({ 'Content-Type': image.type })
        });
        await dataProvider.update('Actor', {
          id: groupWebId,
          data: {
            ...group,
            ...(name && { name, 'foaf:name': name }),
            icon: { type: 'Image', mediaType: image.type, url: headers.get('Location') }
          },
          previousData: group
        });
      } else if (name) {
        await dataProvider.patch('Actor', {
          id: groupWebId,
          triplesToAdd: [
            rdf.quad(rdf.namedNode(groupWebId), rdf.namedNode('http://xmlns.com/foaf/0.1/name'), rdf.literal(name)),
            rdf.quad(
              rdf.namedNode(groupWebId),
              rdf.namedNode('https://www.w3.org/ns/activitystreams#name'),
              rdf.literal(name)
            )
          ]
        });
      }

      notify('app.group_setup.created', { type: 'success' });

      if (isURL(redirect)) {
        const redirectUrl = new URL(redirect!);
        redirectUrl.searchParams.set('group', groupWebId);
        window.location.href = redirectUrl.toString();
        return;
      }

      navigate(`/group/@${id}@${host}`);
    } catch (e: any) {
      setIsSubmitting(false);
      notify('app.group_setup.create_error', { type: 'error', messageArgs: { error: e.message } });
    }
  };

  if (isChoosingProvider) {
    return (
      <>
        <Header title="app.titles.create_group" />
        <ChoosePodProviderPage
          text={translate('app.helper.create_group')}
          onPodProviderSelected={url => {
            setPodProviderUrl(url);
            setIsChoosingProvider(false);
          }}
          onCancel={() => setIsChoosingProvider(false)}
        />
      </>
    );
  }

  return (
    <>
      <Header title="app.titles.create_group" />
      <ConsentLayout
        actions={
          <>
            <SecondaryButton onClick={() => navigate(-1)} disabled={isSubmitting}>
              {translate('ra.action.back')}
            </SecondaryButton>
            <PrimaryButton onClick={onSubmit} disabled={isSubmitting || !name.trim() || !id}>
              {translate(redirect ? 'app.group_setup.create_and_continue' : 'app.group_setup.create')}
            </PrimaryButton>
          </>
        }
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Title>{translate('app.group_setup.create_title')}</Title>
          <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
            {translate(redirect ? 'app.group_setup.create_text_app' : 'app.group_setup.create_text')}
          </Box>
        </Box>

        <Box
          component="section"
          sx={{
            bgcolor: colors.surface,
            border: `1px solid ${colors.border}`,
            borderRadius: '12px',
            p: 2.5,
            display: 'flex',
            flexDirection: 'column',
            gap: 2.25
          }}
        >
          <Box component="label" sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, ...labelSx }}>
            {translate('app.group_setup.name')}
            <Box
              component="input"
              type="text"
              value={name}
              placeholder={translate('app.group_setup.name_placeholder')}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
              sx={{ ...inputSx, fontWeight: 400 }}
            />
          </Box>

          <Box component="label" sx={{ display: 'flex', flexDirection: 'column', gap: 0.75, ...labelSx }}>
            {translate('app.group_setup.id')}
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                borderRadius: '8px',
                border: `1px solid ${colors.faint}`,
                overflow: 'hidden',
                fontWeight: 400,
                fontSize: 15,
                bgcolor: colors.surface
              }}
            >
              <Box component="span" sx={{ px: 1.25, color: colors.muted }}>
                @
              </Box>
              <Box
                component="input"
                type="text"
                value={id}
                placeholder={translate('app.group_setup.id_placeholder')}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setIdEdit(slugify(e.target.value))}
                sx={{
                  flex: 1,
                  minWidth: 0,
                  minHeight: 44,
                  px: 0.5,
                  border: 0,
                  outline: 'none',
                  fontFamily: 'inherit',
                  fontSize: 15,
                  color: colors.text,
                  bgcolor: 'transparent'
                }}
              />
              <Box
                component="span"
                sx={{
                  px: 1.5,
                  minHeight: 44,
                  display: 'flex',
                  alignItems: 'center',
                  bgcolor: colors.background,
                  color: colors.muted,
                  fontSize: 14
                }}
              >
                @{host}
              </Box>
            </Box>
            <Box component="span" sx={{ ...helperSx, fontWeight: 400 }}>
              {translate('app.group_setup.id_helper')}
            </Box>
          </Box>

          <Box component="fieldset" sx={{ m: 0, p: 0, border: 0, minWidth: 0 }}>
            <Box component="legend" sx={{ p: 0, mb: 1, ...labelSx }}>
              {translate('app.group_setup.type')}
            </Box>
            <Box
              role="radiogroup"
              aria-label={translate('app.group_setup.type')}
              sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, minmax(0, 1fr))' }, gap: 1 }}
            >
              {GROUP_TYPES.map(t => {
                const isSelected = t.id === type;
                return (
                  <ButtonBase
                    key={t.id}
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setType(t.id)}
                    sx={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'flex-start',
                      justifyContent: 'flex-start',
                      gap: 0.5,
                      p: 1.5,
                      minHeight: 76,
                      borderRadius: '10px',
                      bgcolor: colors.surface,
                      border: `2px solid ${isSelected ? colors.accent : 'transparent'}`,
                      outline: isSelected ? 'none' : `1px solid ${colors.border}`,
                      outlineOffset: '-2px',
                      textAlign: 'left',
                      color: colors.text,
                      fontFamily: 'inherit'
                    }}
                  >
                    <Box component="span" sx={{ fontWeight: 600, fontSize: 15 }}>
                      {translate(`app.group.type_${t.key}`)}
                    </Box>
                    <Box component="span" sx={{ ...helperSx, lineHeight: 1.4 }}>
                      {translate(`app.group_setup.type_${t.key}_hint`)}
                    </Box>
                  </ButtonBase>
                );
              })}
            </Box>
          </Box>

          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <Box component="span" sx={labelSx}>
              {translate('app.group_setup.logo')}{' '}
              <Box component="span" sx={{ fontWeight: 400, color: colors.muted }}>
                {translate('app.group_setup.optional')}
              </Box>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              {fileUrl ? (
                <Box
                  component="img"
                  src={fileUrl}
                  alt=""
                  sx={{ width: 48, height: 48, borderRadius: '12px', objectFit: 'cover' }}
                />
              ) : (
                <Box
                  sx={{
                    width: 48,
                    height: 48,
                    borderRadius: '12px',
                    bgcolor: colors.background,
                    border: `1px dashed ${colors.faint}`,
                    boxSizing: 'border-box'
                  }}
                />
              )}
              <SecondaryButton onClick={() => fileInput.current?.click()} sx={{ minHeight: 44, fontSize: 14 }}>
                {translate('app.group_setup.choose_image')}
              </SecondaryButton>
              {file && (
                <ButtonBase
                  onClick={() => setFile(undefined)}
                  sx={{ minHeight: 44, px: 1, color: colors.muted, fontFamily: 'inherit', fontSize: 14 }}
                >
                  {translate('app.consent.remove_photo')}
                </ButtonBase>
              )}
              <input
                ref={fileInput}
                type="file"
                accept="image/*"
                hidden
                onChange={e => {
                  const picked = e.target.files?.[0];
                  e.target.value = '';
                  // The Pod provider only accepts files with an image type, unknown to the browser for some formats
                  if (picked && !picked.type.startsWith('image/')) {
                    notify('app.group_setup.invalid_image', { type: 'error' });
                  } else if (picked) {
                    setFile(picked);
                  }
                }}
              />
            </Box>
          </Box>

          <Box component="p" sx={{ m: 0, ...helperSx }}>
            {translate('app.group_setup.hosted_on', { host })}
            {/* Apps can only be registered on groups of this server */}
            {!redirect && (
              <>
                {' · '}
                <ButtonBase
                  onClick={() => setIsChoosingProvider(true)}
                  sx={{
                    fontFamily: 'inherit',
                    fontSize: 'inherit',
                    color: colors.accent,
                    textDecoration: 'underline',
                    verticalAlign: 'baseline'
                  }}
                >
                  {translate('app.group_setup.change_provider')}
                </ButtonBase>
              </>
            )}
          </Box>
        </Box>
      </ConsentLayout>
    </>
  );
};

export default CreateGroupPage;
