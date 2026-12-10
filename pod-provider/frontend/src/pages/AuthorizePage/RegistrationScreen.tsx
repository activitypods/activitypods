import React, { useEffect, useCallback, useState } from 'react';
import { useTranslate, useNotify, useGetOne, useDataProvider, useLocaleState } from 'react-admin';
import { useNavigate } from 'react-router-dom';
import { Box } from '@mui/material';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import { SemanticDataProvider } from '@semapps/semantic-data-provider';
import ConsentLayout, {
  colors,
  headingFont,
  initials,
  PrimaryButton,
  SecondaryButton,
  Title
} from '../../common/consent/ConsentLayout';
import useAccessNeeds from '../../hooks/useAccessNeeds';
import ProgressMessage from '../../common/ProgressMessage';
import useRegisterApp from '../../hooks/useRegisterApp';
import RequiredAccessCard from './RequiredAccessCard';
import GrantAccessScreen from './GrantAccessScreen';
import { arrayOf, getLangString, getUri } from '../../utils';

const Thumbnail = ({ src, name, size }: { src?: string; name?: string; size: number }) =>
  src ? (
    <Box
      component="img"
      src={src}
      alt=""
      sx={{ width: size, height: size, borderRadius: size > 40 ? '12px' : '8px', objectFit: 'cover', flexShrink: 0 }}
    />
  ) : (
    <Box
      sx={{
        width: size,
        height: size,
        borderRadius: size > 40 ? '12px' : '8px',
        bgcolor: colors.accent,
        color: '#FFFFFF',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: headingFont,
        fontWeight: 600,
        fontSize: size * 0.45,
        flexShrink: 0
      }}
    >
      {initials(name).slice(0, 1)}
    </Box>
  );

const RegistrationScreen = ({ application, accessApp, isTrustedApp, podWebId }: any) => {
  const [isRegistering, setIsRegistering] = useState(false);
  const [isRegistered, setIsRegistered] = useState(false);
  const [counts, setCounts] = useState<Record<string, number | null>>();
  const translate = useTranslate();
  const notify = useNotify();
  const navigate = useNavigate();
  const [locale] = useLocaleState();
  const dataProvider = useDataProvider<SemanticDataProvider>();
  const registerApp = useRegisterApp();
  const { data: group } = useGetOne('Actor', { id: podWebId }, { enabled: !!podWebId });
  const groupName = group?.['foaf:name'] || group?.name || group?.preferredUsername;

  // The optional needs are asked by the app when it needs them
  const { requiredAccessNeeds, loaded } = useAccessNeeds(application, podWebId);

  // On a group storage, show how many resources the app will access, and which data will be new
  useEffect(() => {
    if (!podWebId || !loaded) return;
    (async () => {
      const config = await dataProvider.addPodServer(podWebId);
      const containers = config.dataServers[podWebId]?.containers || [];
      const entries = await Promise.all(
        requiredAccessNeeds
          .filter((accessNeed: any) => typeof accessNeed !== 'string')
          .map(async (accessNeed: any) => {
            const shapeTreeUri = accessNeed['interop:registeredShapeTree'];
            const container = containers.find(c => c.shapeTreeUri === shapeTreeUri);
            if (!container?.uri) return [shapeTreeUri, null];
            try {
              const { json } = await dataProvider.fetch(container.uri);
              return [shapeTreeUri, arrayOf(json['ldp:contains']).length];
            } catch (e) {
              return [shapeTreeUri, undefined];
            }
          })
      );
      setCounts(Object.fromEntries(entries));
    })().catch(() => {
      // The counts are only informative
    });
  }, [podWebId, loaded, requiredAccessNeeds, dataProvider]);

  const onRegister = useCallback(async () => {
    try {
      setIsRegistering(true);
      await registerApp({
        appUri: application.id,
        grantedAccessNeeds: requiredAccessNeeds.map((a: any) => (typeof a === 'string' ? a : a?.id)),
        podWebId
      });
      // On a group storage, the admin may then give access to the data used by the app
      if (podWebId && requiredAccessNeeds.some((a: any) => typeof a !== 'string')) {
        setIsRegistered(true);
      } else {
        await accessApp();
      }
    } catch (e: any) {
      setIsRegistering(false);
      notify(`Error on app registration: ${e.message}`, { type: 'error' });
    }
  }, [registerApp, notify, application, requiredAccessNeeds, podWebId, accessApp]);

  // Nothing to ask, e.g. the app only needs the data of a group whose access is given by its admins
  const nothingToAsk = loaded && requiredAccessNeeds.length === 0;
  useEffect(() => {
    if (nothingToAsk && !isRegistering) onRegister();
  }, [nothingToAsk, isRegistering, onRegister]);

  if (isRegistered)
    return (
      <GrantAccessScreen
        podWebId={podWebId}
        groupName={groupName || podWebId}
        accessNeeds={requiredAccessNeeds}
        onDone={accessApp}
      />
    );

  if (!loaded || isRegistering || nothingToAsk)
    return <ProgressMessage message="app.notification.app_registration_progress" />;

  const appName = application['interop:applicationName'];

  return (
    <ConsentLayout
      actions={
        <>
          <SecondaryButton onClick={() => navigate('/apps')}>{translate('app.action.reject')}</SecondaryButton>
          <PrimaryButton onClick={onRegister}>
            {translate(podWebId ? 'app.consent.register_and_continue' : 'app.consent.register')}
          </PrimaryButton>
        </>
      }
    >
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Title>{translate('app.consent.register_title')}</Title>
        <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
          {podWebId
            ? translate('app.consent.register_text_group', { name: groupName || podWebId })
            : translate('app.consent.register_text')}
        </Box>
      </Box>

      {group && (
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1.5,
            px: 1.75,
            py: 1.25,
            borderRadius: '12px',
            bgcolor: colors.surface,
            border: `1px solid ${colors.border}`
          }}
        >
          <Thumbnail src={getUri(group.icon?.url || group.icon || group.image)} name={groupName} size={32} />
          <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <Box component="span" sx={{ fontWeight: 600, fontSize: 14 }}>
              {groupName}
            </Box>
            <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
              @{group['foaf:nick'] || group.preferredUsername}@{new URL(podWebId).host}
            </Box>
          </Box>
        </Box>
      )}

      <Box
        component="section"
        aria-label={appName}
        sx={{
          display: 'flex',
          gap: 2,
          alignItems: 'flex-start',
          p: 2.25,
          borderRadius: '12px',
          bgcolor: colors.surface,
          border: `1px solid ${colors.border}`
        }}
      >
        <Thumbnail src={getUri(application['interop:applicationThumbnail'])} name={appName} size={48} />
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
            <Box component="h2" sx={{ m: 0, fontFamily: headingFont, fontSize: 20, fontWeight: 600 }}>
              {appName}
            </Box>
            {isTrustedApp && (
              <Box
                component="span"
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.5,
                  px: 1.25,
                  py: 0.25,
                  borderRadius: 999,
                  bgcolor: colors.accentSoft,
                  color: colors.accentDark,
                  fontSize: 13,
                  fontWeight: 500
                }}
              >
                <VerifiedUserOutlinedIcon sx={{ fontSize: 14 }} />
                {translate('app.message.verified_app')}
              </Box>
            )}
          </Box>
          <Box component="p" sx={{ m: 0, fontSize: 14, lineHeight: 1.5, color: '#374151' }}>
            {getLangString(application['interop:applicationDescription'], locale)}
          </Box>
          <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
            {new URL(application.id).host}
          </Box>
        </Box>
      </Box>

      <RequiredAccessCard accessNeeds={requiredAccessNeeds} counts={counts} isGroup={!!podWebId} />
    </ConsentLayout>
  );
};

export default RegistrationScreen;
