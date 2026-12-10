import React, { useState, useEffect, useCallback } from 'react';
import { useTranslate } from 'react-admin';
import { BottomNavigation, BottomNavigationAction, Box, AppBar } from '@mui/material';
import { makeStyles } from 'tss-react/mui';
import { Link, useLocation } from 'react-router-dom';
import PeopleAltIcon from '@mui/icons-material/PeopleAlt';
import StorageIcon from '@mui/icons-material/Storage';
import AppsIcon from '@mui/icons-material/Apps';
import SettingsIcon from '@mui/icons-material/Settings';
import useRealmContext from '../hooks/useRealmContext';
import useGroupRights from '../hooks/useGroupRights';

const useStyles = makeStyles()(theme => ({
  box: {
    height: 56
  },
  appBar: {
    top: 'auto',
    bottom: 0
  },
  bottomNav: {
    // @ts-expect-error TS(2339): Property 'palette' does not exist on type 'Default... Remove this comment to see the full error message
    borderTopColor: theme.palette.primary.main,
    borderTopStyle: 'solid',
    borderTopWidth: 4,
    '& a': {
      boxSizing: 'border-box'
    }
  },
  selected: {
    color: 'black',
    '& svg': {
      fill: 'black'
    }
  }
}));

const BottomBar = () => {
  const { classes } = useStyles();
  const [value, setValue] = useState();
  const translate = useTranslate();
  const location = useLocation();
  const { isGroup, data: group } = useRealmContext() as any;
  const { rights } = useGroupRights();

  useEffect(() => {
    if (isGroup && location.pathname.endsWith('/members')) {
      // @ts-expect-error TS(2345): Argument of type '"members"' is not assignable to ... Remove this comment to see the full error message
      setValue('members');
    } else if (location.pathname.startsWith('/network') || location.pathname.startsWith('/Tag')) {
      // @ts-expect-error TS(2345): Argument of type '"network"' is not assignable to ... Remove this comment to see the full error message
      setValue('network');
    } else if (location.pathname.startsWith('/apps') || (isGroup && location.pathname.endsWith('/apps'))) {
      // @ts-expect-error TS(2345): Argument of type '"apps"' is not assignable to par... Remove this comment to see the full error message
      setValue('apps');
    } else if (location.pathname.startsWith('/data') || (isGroup && location.pathname.includes('/data'))) {
      // @ts-expect-error TS(2345): Argument of type '"data"' is not assignable to par... Remove this comment to see the full error message
      setValue('data');
    } else {
      // @ts-expect-error TS(2345): Argument of type '"settings"' is not assignable to... Remove this comment to see the full error message
      setValue('settings');
    }
  }, [location.pathname, isGroup, setValue]);

  const onChange = useCallback(
    (e: any, newValue: any) => {
      setValue(newValue);
    },
    [setValue]
  );

  return (
    <>
      <Box className={classes.box} />
      <AppBar position="fixed" color="primary" className={classes.appBar}>
        <BottomNavigation showLabels className={classes.bottomNav} value={value} onChange={onChange}>
          {isGroup && (
            <BottomNavigationAction
              label={translate('app.page.members')}
              value="members"
              icon={<PeopleAltIcon />}
              component={Link}
              to={`/group/${group?.webfingerId}/members`}
              classes={{ selected: classes.selected }}
              aria-label={translate('app.page.members')}
            />
          )}
          {!isGroup && (
            <BottomNavigationAction
              label={translate('app.page.contacts_short')}
              value="network"
              icon={<PeopleAltIcon />}
              component={Link}
              to="/network"
              classes={{ selected: classes.selected }}
              aria-label={translate('app.page.contacts')}
              aria-description={translate('app.accessibility.network_link_description')}
            />
          )}
          {!isGroup && (
            <BottomNavigationAction
              label={translate('app.page.apps_short')}
              value="apps"
              icon={<AppsIcon />}
              component={Link}
              to="/apps"
              classes={{ selected: classes.selected }}
              aria-label={translate('app.page.apps')}
              aria-description={translate('app.accessibility.apps_link_description')}
            />
          )}
          {isGroup && rights.includes('interop:ManageAccess') && (
            <BottomNavigationAction
              label={translate('app.page.apps_short')}
              value="apps"
              icon={<AppsIcon />}
              component={Link}
              to={`/group/${group?.webfingerId}/apps`}
              classes={{ selected: classes.selected }}
              aria-label={translate('app.page.group_apps')}
            />
          )}
          {(!isGroup || rights.includes('interop:ManageAccess')) && (
            <BottomNavigationAction
              label={translate('app.page.data_short')}
              value="data"
              icon={<StorageIcon />}
              component={Link}
              to={isGroup ? `/group/${group?.webfingerId}/data` : '/data'}
              classes={{ selected: classes.selected }}
              aria-label={translate('app.page.data')}
              aria-description={translate('app.accessibility.data_link_description')}
            />
          )}
          <BottomNavigationAction
            label={translate('app.page.settings_short')}
            value="settings"
            icon={<SettingsIcon />}
            component={Link}
            to={isGroup ? `/group/${group?.webfingerId}/settings` : '/settings'}
            classes={{ selected: classes.selected }}
            aria-label={translate('app.page.settings')}
            aria-description={translate('app.accessibility.settings_link_description')}
          />
        </BottomNavigation>
      </AppBar>
    </>
  );
};

export default BottomBar;
