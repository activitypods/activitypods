import React from 'react';
import { useGetIdentity, useTranslate } from 'react-admin';
import { Box, Button, ButtonProps, GlobalStyles } from '@mui/material';
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';

export const colors = {
  background: '#F3F5F7',
  surface: '#FFFFFF',
  border: '#D9DEE4',
  divider: '#E5E7EB',
  text: '#111827',
  muted: '#4B5563',
  faint: '#9CA3AF',
  accent: '#0E6B5C',
  accentDark: '#0A5246',
  accentSoft: '#E3F1EE',
  warningBackground: '#FEF3C7',
  warningText: '#78350F'
};

export const bodyFont = 'Inter, system-ui, sans-serif';
export const headingFont = '"Space Grotesk", Inter, system-ui, sans-serif';

export const initials = (name?: string) =>
  (name || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map(word => word[0]?.toUpperCase())
    .join('');

export const PrimaryButton = ({ sx, ...rest }: ButtonProps) => (
  <Button
    disableElevation
    {...rest}
    sx={{
      minHeight: 44,
      px: 2.5,
      borderRadius: '10px',
      bgcolor: colors.accent,
      color: '#FFFFFF',
      fontFamily: bodyFont,
      fontWeight: 600,
      fontSize: 15,
      textTransform: 'none',
      '&:hover': { bgcolor: colors.accentDark },
      '&.Mui-disabled': { bgcolor: colors.border, color: colors.muted },
      ...sx
    }}
  />
);

export const SecondaryButton = ({ sx, ...rest }: ButtonProps) => (
  <Button
    {...rest}
    sx={{
      minHeight: 44,
      px: 2.25,
      borderRadius: '10px',
      border: `1px solid ${colors.border}`,
      bgcolor: colors.surface,
      color: colors.text,
      fontFamily: bodyFont,
      fontWeight: 500,
      fontSize: 15,
      textTransform: 'none',
      '&:hover': { bgcolor: colors.background },
      ...sx
    }}
  />
);

export const Title = ({ children }: { children: React.ReactNode }) => (
  <Box
    component="h1"
    sx={{
      m: 0,
      fontFamily: headingFont,
      fontSize: { xs: 24, sm: 28 },
      lineHeight: 1.2,
      fontWeight: 600,
      letterSpacing: '-0.01em'
    }}
  >
    {children}
  </Box>
);

/**
 * Layout of the screens of the Pod provider: a single column, with optional actions at the bottom
 */
const ScreenLayout = ({
  children,
  actions,
  width = 600
}: {
  children: React.ReactNode;
  actions?: React.ReactNode;
  width?: number;
}) => {
  const translate = useTranslate();
  const { data: identity } = useGetIdentity();
  const name = identity?.fullName || identity?.webIdData?.name;
  const avatar = identity?.profileData?.['vcard:photo'] || identity?.webIdData?.icon?.url;

  return (
    <Box
      sx={{
        minHeight: '100vh',
        bgcolor: colors.background,
        fontFamily: bodyFont,
        color: colors.text,
        display: 'flex',
        flexDirection: 'column',
        '& a': { color: colors.accent }
      }}
    >
      <GlobalStyles styles={{ body: { backgroundColor: colors.background } }} />
      <Box
        component="header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
          px: { xs: 2.5, sm: 4 },
          py: 1.75,
          bgcolor: colors.surface,
          borderBottom: `1px solid ${colors.border}`
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Box
            sx={{
              width: 28,
              height: 28,
              borderRadius: '8px',
              bgcolor: colors.text,
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: headingFont,
              fontWeight: 600,
              fontSize: 14,
              flexShrink: 0
            }}
          >
            {initials(CONFIG.INSTANCE_NAME).slice(0, 1)}
          </Box>
          <Box component="span" sx={{ fontWeight: 600, fontSize: 15 }}>
            {translate('app.page.my_pod')}
          </Box>
          <Box component="span" sx={{ fontSize: 14, color: colors.muted, display: { xs: 'none', sm: 'inline' } }}>
            {new URL(CONFIG.BACKEND_URL).host}
          </Box>
        </Box>
        {name && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, fontSize: 14, color: '#374151', minWidth: 0 }}>
            {avatar ? (
              <Box component="img" src={avatar} alt="" sx={{ width: 28, height: 28, borderRadius: '50%' }} />
            ) : (
              <Box
                sx={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  bgcolor: colors.accentSoft,
                  color: colors.accent,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontWeight: 600,
                  fontSize: 12,
                  flexShrink: 0
                }}
              >
                {initials(name)}
              </Box>
            )}
            <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
              {name}
            </Box>
          </Box>
        )}
      </Box>

      <Box
        component="main"
        sx={{
          flex: 1,
          width: '100%',
          maxWidth: width,
          mx: 'auto',
          px: { xs: 2.5, sm: 3 },
          pt: { xs: 3, sm: 5 },
          pb: 4,
          boxSizing: 'border-box',
          display: 'flex',
          flexDirection: 'column',
          gap: 3
        }}
      >
        {children}
      </Box>

      {actions && (
        <Box
          component="footer"
          sx={{ position: 'sticky', bottom: 0, bgcolor: colors.surface, borderTop: `1px solid ${colors.border}` }}
        >
          <Box
            sx={{
              maxWidth: width,
              mx: 'auto',
              px: { xs: 2.5, sm: 3 },
              py: 2,
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: { xs: 'column-reverse', sm: 'row' },
              justifyContent: 'flex-end',
              gap: 1.25
            }}
          >
            {actions}
          </Box>
        </Box>
      )}
    </Box>
  );
};

export default ScreenLayout;
