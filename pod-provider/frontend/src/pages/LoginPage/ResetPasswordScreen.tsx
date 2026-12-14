import React, { useState } from 'react';
import urlJoin from 'url-join';
import { useDataProvider, useNotify, useTranslate } from 'react-admin';
import { Link } from 'react-router-dom';
import { Box, ButtonBase } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import ScreenLayout, { colors, headingFont, PrimaryButton, Title } from '../../common/screen/ScreenLayout';
import { Field, FormCard, inputSx } from '../../common/screen/fields';

const ResetPasswordScreen = ({ loginLink }: { loginLink: string }) => {
  const translate = useTranslate();
  const notify = useNotify();
  const dataProvider = useDataProvider();
  const [username, setUsername] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSent, setIsSent] = useState(false);

  const onSubmit = async () => {
    if (!username.trim()) return;
    setIsSubmitting(true);
    try {
      await dataProvider.fetch(urlJoin(CONFIG.BACKEND_URL, 'auth/reset_password'), {
        method: 'POST',
        body: JSON.stringify({ username }),
        headers: new Headers({ 'Content-Type': 'application/json' })
      });
      setIsSent(true);
    } catch (e: any) {
      notify('auth.notification.reset_password_error', { type: 'error' });
    }
    setIsSubmitting(false);
  };

  return (
    <ScreenLayout width={440}>
      <Box
        component={Link}
        to={loginLink}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          alignSelf: 'flex-start',
          minHeight: 44,
          my: -1.5,
          fontSize: 14,
          fontWeight: 500,
          textDecoration: 'none'
        }}
      >
        <ArrowBackIcon sx={{ fontSize: 16 }} />
        {translate('app.auth.back_to_login')}
      </Box>

      {isSent ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2.5,
            px: 3,
            py: 3.5,
            bgcolor: colors.surface,
            border: `1px solid ${colors.border}`,
            borderRadius: '12px'
          }}
        >
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: '12px',
              bgcolor: colors.accentSoft,
              color: colors.accent,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <MailOutlineIcon />
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <Box component="h1" sx={{ m: 0, fontFamily: headingFont, fontSize: 24, lineHeight: 1.2, fontWeight: 600 }}>
              {translate('app.auth.check_emails')}
            </Box>
            <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
              {translate('app.auth.reset_link_sent', { username: username.trim() })}
            </Box>
          </Box>
          <Box component="p" sx={{ m: 0, fontSize: 14, color: colors.muted }}>
            {translate('app.auth.nothing_received')}{' '}
            <ButtonBase
              onClick={() => setIsSent(false)}
              sx={{
                color: colors.accent,
                fontFamily: 'inherit',
                fontSize: 'inherit',
                fontWeight: 500,
                textDecoration: 'underline',
                verticalAlign: 'baseline'
              }}
            >
              {translate('app.auth.send_again')}
            </ButtonBase>
          </Box>
        </Box>
      ) : (
        <>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
            <Title>{translate('app.auth.forgot_password_title')}</Title>
            <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
              {translate('app.auth.forgot_password_text')}
            </Box>
          </Box>
          <FormCard onSubmit={onSubmit}>
            <Field label={translate('app.auth.username_or_email')} htmlFor="reset-username">
              <Box
                component="input"
                id="reset-username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                value={username}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setUsername(e.target.value)}
                sx={inputSx}
              />
            </Field>
            <PrimaryButton type="submit" disabled={isSubmitting || !username.trim()}>
              {translate('app.auth.send_link')}
            </PrimaryButton>
          </FormCard>
        </>
      )}
    </ScreenLayout>
  );
};

export default ResetPasswordScreen;
