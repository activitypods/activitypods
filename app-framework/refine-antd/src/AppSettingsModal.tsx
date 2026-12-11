import { useEffect, useState } from 'react';
import { useTranslate } from '@refinedev/core';
import { useAppSettingsContext, useAuthProvider } from '@activitypods/refine-hooks';
import { App, Form, Input, Modal } from 'antd';

export type AppSettingsModalProps = {
  open: boolean;
  onClose: () => void;
  /** Name and description of the manifest, used when none was chosen */
  defaultName: string;
  defaultDescription?: string;
};

type Settings = { name: string; description?: string };

/** Settings of the app, kept by the app-settings service of @activitypods/agent, which checks that the user is an admin */
const AppSettingsModal = ({ open, onClose, defaultName, defaultDescription }: AppSettingsModalProps) => {
  const translate = useTranslate();
  const authProvider = useAuthProvider();
  const { settings, setSettings } = useAppSettingsContext();
  const { message } = App.useApp();
  const [form] = Form.useForm<Settings>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      form.setFieldsValue({
        name: settings?.name ?? defaultName,
        description: settings?.description ?? defaultDescription
      });
    }
  }, [open, settings, form, defaultName, defaultDescription]);

  const save = async (values: Settings) => {
    setSaving(true);
    try {
      const description = values.description?.trim();
      const res = await fetch('/api/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authProvider.getSession()?.token}`
        },
        body: JSON.stringify({
          ...values,
          // The default description may have translations
          description: description && description !== defaultDescription ? description : null
        })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message);
      setSettings(json);
      onClose();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={translate('apods.settings.title')}
      okText={translate('buttons.save')}
      cancelText={translate('buttons.cancel')}
      confirmLoading={saving}
      onOk={() => form.submit()}
      onCancel={onClose}
    >
      <Form form={form} layout="vertical" onFinish={save}>
        <Form.Item name="name" label={translate('apods.settings.name')} rules={[{ required: true, whitespace: true }]}>
          <Input />
        </Form.Item>
        <Form.Item name="description" label={translate('apods.settings.description')}>
          <Input.TextArea autoSize={{ minRows: 2 }} />
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default AppSettingsModal;
