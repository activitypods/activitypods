import React, { useCallback } from 'react';
import { useCheckAuthenticated } from '@semapps/auth-provider';
import { minLength, required, useAuthProvider, useNotify, useTranslate, SimpleForm, TextInput } from 'react-admin';
import { Box, Card, Typography } from '@mui/material';
import ToolbarWithoutDelete from '../../common/ToolbarWithoutDelete';

const MIN_PASSWORD_LENGTH = 8;

const validateConfirmNewPassword = [
  (value: any, { newPassword, confirmNewPassword }: any) => {
    if (!newPassword) return;
    if (newPassword !== confirmNewPassword) {
      return 'app.validation.confirmNewPassword';
    }
  }
];

const SettingsPasswordPage = () => {
  const translate = useTranslate();
  const notify = useNotify();
  // @ts-expect-error TS(2554): Expected 1 arguments, but got 0.
  const { identity } = useCheckAuthenticated();
  const authProvider = useAuthProvider();

  const onSubmit = useCallback(
    async (params: any) => {
      try {
        await authProvider!.updateAccountSettings({ ...params });
        notify('auth.message.account_settings_updated', { type: 'success' });
      } catch (error) {
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        notify(error.message, { type: 'error' });
      }
    },
    [authProvider, notify]
  );

  if (!identity?.id) return null;

  return (
    <>
      <Typography variant="h2" component="h1" noWrap sx={{ mt: 2 }}>
        {translate('app.page.settings_password')}
      </Typography>
      <Box mt={1}>
        <Card>
          <SimpleForm onSubmit={onSubmit} toolbar={<ToolbarWithoutDelete />}>
            <TextInput
              label={translate('app.input.current_password')}
              source="currentPassword"
              type="password"
              validate={required()}
              fullWidth
            />

            <TextInput
              label={translate('app.input.new_password')}
              source="newPassword"
              type="password"
              validate={[required(), minLength(MIN_PASSWORD_LENGTH)]}
              helperText={translate('app.auth.password_min', { min: MIN_PASSWORD_LENGTH })}
              fullWidth
            />

            <TextInput
              label={translate('app.input.confirm_new_password')}
              source="confirmNewPassword"
              type="password"
              validate={validateConfirmNewPassword}
              fullWidth
            />
          </SimpleForm>
        </Card>
      </Box>
    </>
  );
};

export default SettingsPasswordPage;
