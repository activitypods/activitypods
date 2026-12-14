import React, { useState } from 'react';
import { useAuthProvider, useNotify, useTranslate } from 'react-admin';
import { Link } from 'react-router-dom';
import { Box } from '@mui/material';
import ScreenLayout, { colors, PrimaryButton, Title } from '../../common/screen/ScreenLayout';
import { Field, FormCard, inputSx, PasswordInput } from '../../common/screen/fields';

const LoginScreen = ({
  onLogin,
  signupLink,
  resetPasswordLink
}: {
  onLogin: () => Promise<void>;
  signupLink: string;
  resetPasswordLink: string;
}) => {
  const translate = useTranslate();
  const notify = useNotify();
  const authProvider = useAuthProvider();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const onSubmit = async () => {
    if (!username.trim() || !password) return;
    setIsSubmitting(true);
    try {
      await authProvider!.login({ username, password });
      await onLogin();
    } catch (e: any) {
      setIsSubmitting(false);
      notify(e.message || 'ra.auth.sign_in_error', { type: 'error' });
    }
  };

  return (
    <ScreenLayout width={440}>
      <Title>{translate('app.auth.login_title')}</Title>

      <FormCard onSubmit={onSubmit}>
        <Field label={translate('app.auth.username_or_email')} htmlFor="login-username">
          <Box
            component="input"
            id="login-username"
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            value={username}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUsername(e.target.value)}
            sx={inputSx}
          />
        </Field>

        <Field
          label={translate('app.auth.password')}
          htmlFor="login-password"
          labelAction={
            <Box component={Link} to={resetPasswordLink} sx={{ fontSize: 13, fontWeight: 500 }}>
              {translate('app.auth.forgot_password')}
            </Box>
          }
        >
          <PasswordInput id="login-password" value={password} onChange={setPassword} autoComplete="current-password" />
        </Field>

        <PrimaryButton type="submit" disabled={isSubmitting}>
          {translate('app.action.login')}
        </PrimaryButton>
      </FormCard>

      <Box component="p" sx={{ m: 0, fontSize: 14, color: colors.muted, textAlign: 'center' }}>
        {translate('app.auth.no_account')}{' '}
        <Box component={Link} to={signupLink} sx={{ fontWeight: 500 }}>
          {translate('app.action.signup')}
        </Box>
      </Box>
    </ScreenLayout>
  );
};

export default LoginScreen;
