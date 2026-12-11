import type { ReactNode } from 'react';
import { useGo, useLogout, useTranslate } from '@refinedev/core';
import {
  useGroupMembership,
  type AppSettings,
  type AppStorageAccess,
  type AppStorageStatus,
  type GroupMembershipStatus
} from '@activitypods/refine-hooks';
import { Avatar, Button, Card, Space, Spin, Typography } from 'antd';
import JoinGroupButton from '../JoinGroupButton';

export type AppStorageAccessScreenProps = {
  access: AppStorageAccess;
  status: AppStorageStatus;
  /** The name must be given, with the one of the manifest as fallback */
  settings: AppSettings;
};

const MEMBERSHIP_MESSAGES: Record<Exclude<GroupMembershipStatus, 'member'>, string> = {
  'can-join': 'apods.access.canJoin',
  'can-request': 'apods.access.canRequest',
  requested: 'apods.access.requested',
  invited: 'apods.access.invited',
  closed: 'apods.access.closed'
};

const AccessCard = ({ settings, children }: { settings: AppSettings; children: ReactNode }) => (
  <div style={{ maxWidth: 520, margin: '64px auto', padding: '0 16px' }}>
    <Card>
      <Space direction="vertical" size="middle" style={{ width: '100%', textAlign: 'center' }}>
        {settings.thumbnail && <Avatar shape="square" size={72} src={settings.thumbnail} />}
        <Typography.Title level={3} style={{ margin: 0 }}>
          {settings.name}
        </Typography.Title>
        {settings.description && <Typography.Paragraph type="secondary">{settings.description}</Typography.Paragraph>}
        {children}
      </Space>
    </Card>
  </div>
);

/** Shown instead of the app to the visitors and to the users who are not members of the group (see useAppStorageAccess) */
const AppStorageAccessScreen = ({ access, status, settings }: AppStorageAccessScreenProps) => {
  const translate = useTranslate();
  const go = useGo();
  const { mutate: logout } = useLogout();
  const { status: membership } = useGroupMembership(access === 'membership' ? status.storageWebId : undefined);

  if (access === 'loading') return <Spin style={{ display: 'block', margin: '64px auto' }} />;

  if (access === 'login') {
    return (
      <AccessCard settings={settings}>
        <Typography.Paragraph>{translate('apods.access.login')}</Typography.Paragraph>
        <Button type="primary" size="large" onClick={() => go({ to: '/login' })}>
          {translate('apods.login.logIn')}
        </Button>
      </AccessCard>
    );
  }

  return (
    <AccessCard settings={settings}>
      <Typography.Paragraph>
        {translate(MEMBERSHIP_MESSAGES[membership && membership !== 'member' ? membership : 'closed'])}
      </Typography.Paragraph>
      <Space wrap style={{ justifyContent: 'center' }}>
        {status.storageWebId && <JoinGroupButton groupWebId={status.storageWebId} type="primary" size="large" />}
        <Button size="large" onClick={() => logout()}>
          {translate('buttons.logout')}
        </Button>
      </Space>
    </AccessCard>
  );
};

export default AppStorageAccessScreen;
