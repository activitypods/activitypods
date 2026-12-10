import React, { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslate, useNotify } from 'react-admin';
import { Box, Typography, Grid, useMediaQuery } from '@mui/material';
import ApplicationCard from './ApplicationCard';
import useRealmContext from '../../hooks/useRealmContext';

const RegisteredApps = ({ registeredApps, trustedApps }: any) => {
  const notify = useNotify();
  const translate = useTranslate();
  const [searchParams] = useSearchParams();
  const { isGroup } = useRealmContext() as any;
  // @ts-expect-error TS(2571): Object is of type 'unknown'.
  const xs = useMediaQuery(theme => theme.breakpoints.down('sm'), { noSsr: true });

  useEffect(() => {
    if (searchParams.has('removed')) {
      notify('app.notification.app_removed', { type: 'success' });
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [notify, searchParams]);

  return (
    <>
      <Typography variant="h2" component="h1" noWrap sx={{ mt: 2 }}>
        {translate(isGroup ? 'app.page.group_apps' : 'app.page.apps')}
      </Typography>
      <Box mt={1} mb={5}>
        {registeredApps?.length === 0 && (
          <Typography mb={5}>
            {translate(isGroup ? 'app.message.no_group_app_registration' : 'app.message.no_app_registration')}
          </Typography>
        )}
        <Grid container spacing={xs ? 1 : 3}>
          {registeredApps?.map((registeredApp: any) => {
            const isTrustedApp = trustedApps?.some((trustedApp: any) => trustedApp.id === registeredApp.id) || false;
            return (
              <Grid
                key={registeredApp.id}
                size={{
                  xs: 12,
                  sm: 6
                }}
              >
                <ApplicationCard app={registeredApp} isTrustedApp={isTrustedApp} isRegistered />
              </Grid>
            );
          })}
        </Grid>
      </Box>
    </>
  );
};

export default RegisteredApps;
