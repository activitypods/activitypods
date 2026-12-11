import { useEffect, type ReactNode } from 'react';
import { useTranslate } from '@refinedev/core';
import { useGroupMembership } from '@activitypods/refine-hooks';
import { App, Button, Grid, notification as staticNotification, type ButtonProps } from 'antd';
import { ClockCircleOutlined, MailOutlined, UsergroupAddOutlined } from '@ant-design/icons';

export type JoinGroupButtonProps = Omit<ButtonProps, 'onClick' | 'icon' | 'loading'> & {
  /** WebID of the group */
  groupWebId: string;
};

/**
 * Join a group, ask to join it or accept its invitation, depending on its join policy.
 * This is done on the Pod provider of the user, where the request can also be cancelled.
 * Nothing is shown to its members, to anonymous users, and if the group can only be joined by invitation.
 * A notification is shown once the user is a member.
 */
const JoinGroupButton = ({ groupWebId, ...props }: JoinGroupButtonProps) => {
  const translate = useTranslate();
  const screens = Grid.useBreakpoint();
  const { status, isWaiting, joined, acknowledgeJoined, join } = useGroupMembership(groupWebId);
  const app = App.useApp();
  // Outside of an antd App, the static method is used
  const notification = 'success' in app.notification ? app.notification : staticNotification;

  useEffect(() => {
    if (!joined) return;
    notification.success({ message: translate('apods.groups.joined'), placement: 'bottom' });
    acknowledgeJoined();
  }, [joined, acknowledgeJoined, notification, translate]);

  const button = (icon: ReactNode, label: string, onClick?: () => void) => (
    <Button icon={icon} loading={isWaiting} onClick={onClick} title={label} {...props}>
      {screens.sm && label}
    </Button>
  );

  switch (status) {
    case 'can-join':
      return button(<UsergroupAddOutlined />, translate('apods.groups.join'), join);

    case 'invited':
      return button(<MailOutlined />, translate('apods.groups.acceptInvitation'), join);

    case 'can-request':
      return button(<UsergroupAddOutlined />, translate('apods.groups.requestToJoin'), join);

    case 'requested':
      return button(<ClockCircleOutlined />, translate('apods.groups.requestSent'), join);

    default:
      return null;
  }
};

export default JoinGroupButton;
