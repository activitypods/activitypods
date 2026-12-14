import React, { useState } from 'react';
import urlJoin from 'url-join';
import { useDataProvider, useNotify, useTranslate } from 'react-admin';
import { Link, useSearchParams } from 'react-router-dom';
import { Box } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import ScreenLayout, { colors, PrimaryButton, Title } from '../../common/screen/ScreenLayout';
import { Field, FormCard, helperSx, PasswordInput } from '../../common/screen/fields';

const MIN_PASSWORD_LENGTH = 8;

const NewPasswordScreen = ({
  onLogin,
  resetPasswordLink
}: {
  onLogin: () => Promise<void>;
  resetPasswordLink: string;
}) => {
  const translate = useTranslate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const [searchParams] = useSearchParams();
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const passwordOk = password.length >= MIN_PASSWORD_LENGTH;

  const onSubmit = async () => {
    if (!passwordOk) return;
    setIsSubmitting(true);
    try {
      const { json } = await dataProvider.fetch(urlJoin(CONFIG.BACKEND_URL, 'auth/new_password'), {
        method: 'POST',
        body: JSON.stringify({ token: searchParams.get('token'), password }),
        headers: new Headers({ 'Content-Type': 'application/json' })
      });
      localStorage.setItem('token', json.token);
      await onLogin();
    } catch (e: any) {
      setIsSubmitting(false);
      notify(e.message === 'token.invalid' ? 'app.auth.invalid_reset_link' : 'auth.notification.new_password_error', {
        type: 'error'
      });
    }
  };

  return (
    <ScreenLayout width={440}>
      <Title>{translate('app.auth.new_password_title')}</Title>

      <FormCard onSubmit={onSubmit}>
        <Field label={translate('app.auth.password')} htmlFor="new-password">
          <PasswordInput id="new-password" value={password} onChange={setPassword} autoComplete="new-password" />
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
        <PrimaryButton type="submit" disabled={isSubmitting || !passwordOk}>
          {translate('app.auth.save_and_login')}
        </PrimaryButton>
      </FormCard>

      <Box component="p" sx={{ m: 0, fontSize: 14, color: colors.muted, textAlign: 'center' }}>
        {translate('app.auth.link_expired')}{' '}
        <Box component={Link} to={resetPasswordLink} sx={{ fontWeight: 500 }}>
          {translate('app.auth.request_new_link')}
        </Box>
      </Box>
    </ScreenLayout>
  );
};

export default NewPasswordScreen;
