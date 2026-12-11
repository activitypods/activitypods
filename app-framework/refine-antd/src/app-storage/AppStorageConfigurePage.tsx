import { useState } from 'react';
import { useTranslate } from '@refinedev/core';
import { useAuthProvider, useAppStorageConfiguration } from '@activitypods/refine-hooks';
import { Alert, Avatar, Button, Card, Form, Input, Space, Spin, Steps, Typography } from 'antd';

export type AppStorageConfigurePageProps = {
  /** Pod provider proposed at the first step */
  defaultPodProvider: string;
  /** Description of the manifest: kept as such, it can be translated */
  defaultDescription?: string;
  /** Type of the group, if the user creates one on the Pod provider */
  groupType?: string;
  /** Path of this page */
  path?: string;
};

const STEPS = ['podProvider', 'storage', 'settings'] as const;

/** Configuration of an app dedicated to a collective storage, served by the app-storage service of @activitypods/agent */
const AppStorageConfigurePage = ({
  defaultPodProvider,
  defaultDescription,
  groupType,
  path
}: AppStorageConfigurePageProps) => {
  const translate = useTranslate();
  const authProvider = useAuthProvider();
  const [podProviderUrl, setPodProviderUrl] = useState(defaultPodProvider);
  const {
    step,
    session,
    settings,
    isProcessing,
    error,
    rejected,
    login,
    signup,
    chooseStorage,
    switchAccount,
    finish,
    startOver
  } = useAppStorageConfiguration({ authProvider, groupType, path });

  const errorMessage = rejected ? translate('apods.configure.rejected') : error;

  const onFinish = (values: { name: string; description?: string }) => {
    const description = values.description?.trim();
    finish({
      name: values.name,
      description: description && description !== defaultDescription ? description : null
    });
  };

  return (
    <div style={{ maxWidth: 640, margin: '64px auto', padding: '0 16px' }}>
      <Card title={translate('apods.configure.title')}>
        <Steps
          current={STEPS.indexOf(step)}
          size="small"
          style={{ marginBottom: 24 }}
          items={[
            { title: translate('apods.configure.podProvider') },
            { title: translate('apods.configure.storage') },
            { title: translate('apods.configure.settings') }
          ]}
        />

        {errorMessage && (
          <Alert
            type="error"
            message={errorMessage}
            style={{ marginBottom: 16 }}
            action={
              <Button size="small" onClick={startOver}>
                {translate('apods.configure.startOver')}
              </Button>
            }
          />
        )}

        {isProcessing ? (
          <div style={{ textAlign: 'center' }}>
            <Spin />
          </div>
        ) : step === 'podProvider' ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Typography.Paragraph>{translate('apods.configure.podProviderIntro')}</Typography.Paragraph>
            <Input value={podProviderUrl} onChange={e => setPodProviderUrl(e.target.value)} />
            <Space>
              <Button type="primary" onClick={() => login(podProviderUrl)}>
                {translate('apods.login.logIn')}
              </Button>
              <Button onClick={() => signup(podProviderUrl)}>{translate('apods.configure.signup')}</Button>
            </Space>
          </Space>
        ) : step === 'storage' ? (
          <Space direction="vertical" style={{ width: '100%' }}>
            <Typography.Paragraph>
              {translate('apods.configure.loggedInAs')} <Typography.Text code>{session!.webId}</Typography.Text>.{' '}
              {translate('apods.configure.storageIntro')}
            </Typography.Paragraph>
            <Space>
              <Button type="primary" onClick={chooseStorage}>
                {translate('apods.configure.chooseStorage')}
              </Button>
              <Button onClick={switchAccount}>{translate('apods.configure.switchAccount')}</Button>
            </Space>
          </Space>
        ) : !settings ? (
          !errorMessage && (
            <div style={{ textAlign: 'center' }}>
              <Spin />
            </div>
          )
        ) : (
          <Form
            layout="vertical"
            initialValues={{ name: settings.name, description: settings.description ?? defaultDescription }}
            onFinish={onFinish}
          >
            <Typography.Paragraph>{translate('apods.configure.settingsIntro')}</Typography.Paragraph>
            <Form.Item
              name="name"
              label={translate('apods.settings.name')}
              rules={[{ required: true, whitespace: true }]}
            >
              <Input />
            </Form.Item>
            <Form.Item name="description" label={translate('apods.settings.description')}>
              <Input.TextArea autoSize={{ minRows: 2 }} />
            </Form.Item>
            <Form.Item label={translate('apods.configure.icon')} extra={translate('apods.configure.iconHelp')}>
              {settings.thumbnail ? (
                <Avatar shape="square" size={64} src={settings.thumbnail} />
              ) : (
                <Typography.Text type="secondary">{translate('apods.configure.noIcon')}</Typography.Text>
              )}
            </Form.Item>
            <Space>
              <Button type="primary" htmlType="submit">
                {translate('apods.configure.finish')}
              </Button>
              <Button onClick={startOver}>{translate('apods.configure.startOver')}</Button>
            </Space>
          </Form>
        )}
      </Card>
    </div>
  );
};

export default AppStorageConfigurePage;
