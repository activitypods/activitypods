import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuthProvider, useDataProvider, useLocaleState, useNotify, useTranslate } from 'react-admin';
import { Link } from 'react-router-dom';
import { Box, ButtonBase } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import PhotoCameraOutlinedIcon from '@mui/icons-material/PhotoCameraOutlined';
import { useWebfinger } from '@semapps/activitypub-components';
import ScreenLayout, { colors, headingFont, PrimaryButton, Title } from '../../common/screen/ScreenLayout';
import { Field, FormCard, helperSx, inputSx, joinedInputSx, PasswordInput } from '../../common/screen/fields';
import { compressImage, slugify } from '../../utils';

const MIN_PASSWORD_LENGTH = 8;
const host = new URL(CONFIG.BACKEND_URL).host;

const delay = (ms: number) =>
  new Promise(resolve => {
    setTimeout(resolve, ms);
  });

const SignupScreen = ({ onSignup, loginLink }: { onSignup: () => Promise<void>; loginLink: string }) => {
  const translate = useTranslate();
  const notify = useNotify();
  const authProvider = useAuthProvider();
  const dataProvider = useDataProvider();
  const webfinger = useWebfinger();
  const [locale] = useLocaleState();
  const [name, setName] = useState('');
  const [usernameEdit, setUsernameEdit] = useState<string>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [file, setFile] = useState<File>();
  const [availability, setAvailability] = useState<{ username: string; taken: boolean; suggestion?: string }>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const username = usernameEdit ?? slugify(name);
  const fileUrl = useMemo(() => file && URL.createObjectURL(file), [file]);
  const passwordOk = password.length >= MIN_PASSWORD_LENGTH;
  const status = !isSubmitting && availability?.username === username ? availability : undefined;

  useEffect(() => {
    // Once submitted, the new account would be found
    if (username.length < 2 || isSubmitting) return;
    let cancelled = false;
    const exists = async (u: string) => !!(await webfinger.fetch(`@${u}@${host}`));
    const timeout = setTimeout(async () => {
      const taken = await exists(username);
      let suggestion;
      if (taken) {
        for (let i = 2; i < 10 && !suggestion; i++) {
          if (!(await exists(`${username}-${i}`))) suggestion = `${username}-${i}`;
        }
      }
      if (!cancelled) setAvailability({ username, taken, suggestion });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [username, webfinger, isSubmitting]);

  const canSubmit =
    !isSubmitting && name.trim() && username.length >= 2 && !status?.taken && email.includes('@') && passwordOk;

  // The private profile is created asynchronously after the signup
  const addPhoto = async (photo: File) => {
    for (let i = 0; i < 20; i++) {
      const identity = await authProvider!.getIdentity!();
      const profileUri = identity?.profileData?.id;
      if (profileUri) {
        const { data: profile } = await dataProvider.getOne('Profile', { id: profileUri });
        await dataProvider.update('Profile', {
          id: profileUri,
          data: { ...profile, 'vcard:photo': { rawFile: await compressImage(photo) } },
          previousData: profile
        });
        return;
      }
      await delay(1000);
    }
  };

  const onSubmit = async () => {
    if (!canSubmit) return;
    setIsSubmitting(true);
    try {
      await authProvider!.signup!({
        username,
        email,
        password,
        name: name.trim(),
        'schema:knowsLanguage': locale
      });
    } catch (e: any) {
      setIsSubmitting(false);
      notify(e.message, { type: 'error' });
      return;
    }
    if (file) {
      try {
        await addPhoto(file);
      } catch (e: any) {
        // The photo can be added later on the profile
        notify('app.auth.photo_error', { type: 'warning' });
      }
    }
    await onSignup();
  };

  return (
    <ScreenLayout width={480}>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        <Title>{translate('app.auth.signup_title')}</Title>
        <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
          {translate('app.auth.signup_text')}
        </Box>
      </Box>

      <FormCard onSubmit={onSubmit}>
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-end' }}>
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75, flexShrink: 0 }}>
            <ButtonBase
              onClick={() => fileInput.current?.click()}
              aria-label={translate('app.auth.add_photo')}
              sx={{ position: 'relative', borderRadius: '50%' }}
            >
              {fileUrl ? (
                <Box
                  component="img"
                  src={fileUrl}
                  alt=""
                  sx={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover' }}
                />
              ) : (
                <Box
                  sx={{
                    width: 64,
                    height: 64,
                    borderRadius: '50%',
                    bgcolor: colors.accentSoft,
                    color: colors.accent,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: headingFont,
                    fontWeight: 600,
                    fontSize: 22
                  }}
                >
                  {(name.trim()[0] || '?').toUpperCase()}
                </Box>
              )}
              <Box
                sx={{
                  position: 'absolute',
                  right: -2,
                  bottom: -2,
                  width: 24,
                  height: 24,
                  borderRadius: '50%',
                  bgcolor: colors.accent,
                  color: '#FFFFFF',
                  border: `2px solid ${colors.surface}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <PhotoCameraOutlinedIcon sx={{ fontSize: 14 }} />
              </Box>
            </ButtonBase>
            <ButtonBase
              onClick={() => fileInput.current?.click()}
              sx={{
                minHeight: 28,
                px: 0.5,
                color: colors.accent,
                fontFamily: 'inherit',
                fontSize: 13,
                fontWeight: 500
              }}
            >
              {translate('app.auth.photo')}
            </ButtonBase>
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
          <Box sx={{ flex: 1, minWidth: 0, pb: 4.25 }}>
            <Field label={translate('app.auth.given_name')} htmlFor="signup-name">
              <Box
                component="input"
                id="signup-name"
                type="text"
                autoComplete="given-name"
                value={name}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setName(e.target.value)}
                sx={inputSx}
              />
            </Field>
          </Box>
        </Box>

        <Field label={translate('app.auth.username')} htmlFor="signup-username">
          <Box sx={joinedInputSx}>
            <Box component="span" sx={{ pl: 1.5, color: colors.muted }}>
              @
            </Box>
            <Box
              component="input"
              id="signup-username"
              type="text"
              autoComplete="username"
              autoCapitalize="none"
              value={username}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setUsernameEdit(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
              }
              sx={{ '&&': { px: 0.5 } }}
            />
            <Box
              component="span"
              sx={{
                alignSelf: 'stretch',
                display: 'flex',
                alignItems: 'center',
                px: 1.5,
                bgcolor: colors.background,
                borderLeft: `1px solid ${colors.border}`,
                color: colors.muted
              }}
            >
              @{host}
            </Box>
          </Box>
          {status && !status.taken && (
            <Box
              component="span"
              sx={{ ...helperSx, display: 'flex', alignItems: 'center', gap: 0.75, color: colors.accentDark }}
            >
              <CheckIcon sx={{ fontSize: 14 }} />
              {translate('app.auth.username_available')}
            </Box>
          )}
          {status?.taken && (
            <Box component="span" sx={{ ...helperSx, color: '#B91C1C' }}>
              {translate('app.auth.username_taken')}
              {status.suggestion && (
                <>
                  {' '}
                  {translate('app.auth.try')}{' '}
                  <ButtonBase
                    onClick={() => setUsernameEdit(status.suggestion)}
                    sx={{
                      color: colors.accent,
                      fontFamily: 'inherit',
                      fontSize: 'inherit',
                      fontWeight: 600,
                      textDecoration: 'underline',
                      verticalAlign: 'baseline'
                    }}
                  >
                    {status.suggestion}
                  </ButtonBase>
                </>
              )}
            </Box>
          )}
        </Field>

        <Field label={translate('app.auth.email')} htmlFor="signup-email">
          <Box
            component="input"
            id="signup-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)}
            sx={inputSx}
          />
        </Field>

        <Field label={translate('app.auth.password')} htmlFor="signup-password">
          <PasswordInput id="signup-password" value={password} onChange={setPassword} autoComplete="new-password" />
          <Box
            component="span"
            sx={{
              ...helperSx,
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
              color: passwordOk ? colors.accentDark : colors.muted
            }}
          >
            <CheckIcon sx={{ fontSize: 14 }} />
            {translate('app.auth.password_min', { min: MIN_PASSWORD_LENGTH })}
          </Box>
        </Field>

        <PrimaryButton type="submit" disabled={!canSubmit}>
          {translate(isSubmitting ? 'app.auth.signup_progress' : 'app.auth.signup_submit')}
        </PrimaryButton>
        <Box component="p" sx={{ ...helperSx, m: 0, mt: -0.75, lineHeight: 1.5, textAlign: 'center' }}>
          {translate('app.auth.visible_to_contacts')}
        </Box>
      </FormCard>

      <Box component="p" sx={{ m: 0, fontSize: 14, color: colors.muted, textAlign: 'center' }}>
        {translate('app.auth.has_account')}{' '}
        <Box component={Link} to={loginLink} sx={{ fontWeight: 500 }}>
          {translate('app.action.login')}
        </Box>
      </Box>
    </ScreenLayout>
  );
};

export default SignupScreen;
