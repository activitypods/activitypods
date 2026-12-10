import React, { useMemo, useRef, useState } from 'react';
import { useDataProvider, useGetIdentity, useGetOne, useNotify, useTranslate } from 'react-admin';
import { Box, ButtonBase } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ConsentLayout, {
  colors,
  initials,
  PrimaryButton,
  SecondaryButton,
  Title
} from '../../common/consent/ConsentLayout';
import { compressImage } from '../../utils';

type Source = 'empty' | 'public' | 'private';
type FieldKey = 'vcard:given-name' | 'vcard:family-name' | 'vcard:note';

const FIELDS: { key: FieldKey; label: string }[] = [
  { key: 'vcard:given-name', label: 'app.consent.given_name' },
  { key: 'vcard:family-name', label: 'app.consent.family_name' },
  { key: 'vcard:note', label: 'app.consent.note' }
];

const sectionLabelSx = { fontSize: 14, fontWeight: 600 };

/**
 * Create a profile from the public profile, the private profile or from scratch, keeping only the chosen fields.
 * With a profileUri, edit this profile instead.
 */
const CreateProfileScreen = ({
  profileUri,
  defaultLabel,
  submitLabel,
  onCancel,
  onSaved
}: {
  profileUri?: string;
  defaultLabel: string;
  submitLabel: string;
  onCancel: () => void;
  onSaved: (profileUri: string) => Promise<void>;
}) => {
  const translate = useTranslate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const { data: identity } = useGetIdentity();
  const { data: profile } = useGetOne('Profile', { id: profileUri }, { enabled: !!profileUri });
  const [source, setSource] = useState<Source>('private');
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [labelEdit, setLabel] = useState<string>();
  const [file, setFile] = useState<File>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const values: Record<string, string | undefined> = useMemo(() => {
    const webId = identity?.webIdData || {};
    const privateProfile = identity?.profileData || {};
    const fromProfile = (p: any) => ({
      'vcard:given-name': p['vcard:given-name'],
      'vcard:family-name': p['vcard:family-name'],
      'vcard:note': p['vcard:note'],
      'vcard:photo': p['vcard:photo']
    });
    if (profileUri) return profile ? fromProfile(profile) : {};
    switch (source) {
      case 'public':
        return { 'vcard:given-name': webId.name, 'vcard:note': webId.summary, 'vcard:photo': webId.icon?.url };
      case 'private':
        return fromProfile(privateProfile);
      default:
        return {};
    }
  }, [identity, source, profileUri, profile]);

  const label = labelEdit ?? (profileUri ? profile?.['skos:prefLabel'] || '' : defaultLabel);

  const fileUrl = useMemo(() => file && URL.createObjectURL(file), [file]);
  const photo = fileUrl || (!excluded['vcard:photo'] ? values['vcard:photo'] : undefined);
  const fieldValue = (key: string) => edits[key] ?? values[key] ?? '';
  const value = (key: string) => (excluded[key] ? undefined : fieldValue(key).trim() || undefined);

  const onSubmit = async () => {
    setIsSubmitting(true);
    try {
      const givenName = value('vcard:given-name');
      const familyName = value('vcard:family-name');
      const data = {
        'skos:prefLabel': label,
        describes: identity?.id,
        'vcard:given-name': givenName,
        'vcard:family-name': familyName,
        'vcard:fn': [givenName, familyName].filter(Boolean).join(' ') || undefined,
        'vcard:note': value('vcard:note'),
        'vcard:photo': file ? { rawFile: await compressImage(file) } : photo
      };
      if (profileUri) {
        await dataProvider.update('Profile', { id: profileUri, data: { ...profile, ...data }, previousData: profile });
        await onSaved(profileUri);
      } else {
        const { data: created } = await dataProvider.create('Profile', { data });
        await onSaved(created.id as string);
      }
    } catch (e: any) {
      setIsSubmitting(false);
      notify(e.message, { type: 'error' });
    }
  };

  return (
    <ConsentLayout
      actions={
        <>
          <SecondaryButton onClick={onCancel} disabled={isSubmitting}>
            {translate('ra.action.cancel')}
          </SecondaryButton>
          <PrimaryButton
            onClick={onSubmit}
            disabled={isSubmitting || (!!profileUri && !profile) || !label.trim() || !value('vcard:given-name')}
          >
            {submitLabel}
          </PrimaryButton>
        </>
      }
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <ButtonBase
          onClick={onCancel}
          sx={{
            alignSelf: 'flex-start',
            minHeight: 44,
            gap: 0.75,
            color: colors.accent,
            fontFamily: 'inherit',
            fontSize: 14,
            fontWeight: 500
          }}
        >
          <ArrowBackIcon sx={{ fontSize: 16 }} />
          {translate('app.consent.your_profiles')}
        </ButtonBase>
        <Title>{translate(profileUri ? 'app.consent.edit_profile' : 'app.consent.create_profile')}</Title>
      </Box>

      {!profileUri && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box component="span" sx={sectionLabelSx}>
            {translate('app.consent.start_from')}
          </Box>
          <Box role="group" aria-label={translate('app.consent.start_from')} sx={{ display: 'flex', gap: 0.75 }}>
            {(['empty', 'public', 'private'] as Source[]).map(id => (
              <ButtonBase
                key={id}
                aria-pressed={id === source}
                onClick={() => {
                  setSource(id);
                  setEdits({});
                }}
                sx={{
                  flex: 1,
                  minHeight: 40,
                  px: 1,
                  borderRadius: 999,
                  fontFamily: 'inherit',
                  fontSize: 13,
                  fontWeight: 500,
                  whiteSpace: 'nowrap',
                  ...(id === source
                    ? { bgcolor: colors.text, color: '#FFFFFF', border: `1px solid ${colors.text}` }
                    : { bgcolor: colors.surface, color: colors.text, border: `1px solid ${colors.border}` })
                }}
              >
                {translate(`app.consent.source_${id}`)}
              </ButtonBase>
            ))}
          </Box>
        </Box>
      )}

      <Box sx={{ display: 'flex', gap: 1.75, alignItems: 'center' }}>
        {photo ? (
          <Box
            component="img"
            src={photo}
            alt=""
            sx={{ width: 56, height: 56, borderRadius: '50%', objectFit: 'cover' }}
          />
        ) : (
          <Box
            sx={{
              width: 56,
              height: 56,
              borderRadius: '50%',
              bgcolor: colors.accentSoft,
              color: colors.accent,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 600,
              flexShrink: 0
            }}
          >
            {initials(value('vcard:given-name'))}
          </Box>
        )}
        <SecondaryButton onClick={() => fileInput.current?.click()} sx={{ minHeight: 40, fontSize: 14 }}>
          {translate('app.consent.change_photo')}
        </SecondaryButton>
        {photo && !file && (
          <ButtonBase
            onClick={() => setExcluded({ ...excluded, 'vcard:photo': true })}
            sx={{ minHeight: 40, px: 1, color: colors.muted, fontFamily: 'inherit', fontSize: 14 }}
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
            if (picked) setFile(picked);
          }}
        />
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Box component="span" sx={sectionLabelSx}>
          {translate('app.consent.fields')}
        </Box>
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            bgcolor: colors.surface,
            border: `1px solid ${colors.border}`,
            borderRadius: '12px',
            overflow: 'hidden'
          }}
        >
          {FIELDS.map(({ key, label: fieldLabel }, index) => {
            const included = !excluded[key];
            return (
              <Box
                key={key}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                  px: 1.75,
                  py: 1.25,
                  minHeight: 56,
                  boxSizing: 'border-box',
                  borderTop: index > 0 ? `1px solid ${colors.divider}` : 'none'
                }}
              >
                <Box
                  component="input"
                  type="checkbox"
                  aria-label={translate(fieldLabel)}
                  checked={included}
                  onChange={() => setExcluded({ ...excluded, [key]: included })}
                  sx={{ width: 20, height: 20, m: 0, accentColor: colors.accent, flexShrink: 0, cursor: 'pointer' }}
                />
                <Box
                  component="label"
                  sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0, flex: 1 }}
                >
                  <Box component="span" sx={{ fontSize: 12, color: colors.muted }}>
                    {translate(fieldLabel)}
                  </Box>
                  <Box
                    component="input"
                    type="text"
                    value={fieldValue(key)}
                    placeholder={translate('app.consent.empty_field')}
                    disabled={!included}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEdits({ ...edits, [key]: e.target.value })}
                    sx={{
                      p: 0,
                      border: 0,
                      outline: 'none',
                      bgcolor: 'transparent',
                      fontFamily: 'inherit',
                      fontSize: 14,
                      color: included ? colors.text : colors.faint,
                      textDecoration: included ? 'none' : 'line-through',
                      '&::placeholder': { color: '#6B7280' }
                    }}
                  />
                </Box>
              </Box>
            );
          })}
        </Box>
      </Box>

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        <Box component="label" htmlFor="profile-label" sx={sectionLabelSx}>
          {translate('app.consent.profile_name')}
        </Box>
        <Box
          component="input"
          id="profile-label"
          type="text"
          value={label}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLabel(e.target.value)}
          sx={{
            minHeight: 44,
            px: 1.5,
            borderRadius: '8px',
            border: `1px solid ${colors.border}`,
            fontFamily: 'inherit',
            fontSize: 15,
            color: colors.text,
            bgcolor: colors.surface,
            boxSizing: 'border-box'
          }}
        />
        <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
          {translate('app.consent.profile_name_helper')}
        </Box>
      </Box>
    </ConsentLayout>
  );
};

export default CreateProfileScreen;
