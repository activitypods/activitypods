import React, { useState } from 'react';
import { useTranslate } from 'react-admin';
import { Box, IconButton } from '@mui/material';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { colors } from './ScreenLayout';

export const inputSx = {
  width: '100%',
  minHeight: 44,
  px: 1.5,
  borderRadius: '8px',
  border: `1px solid ${colors.faint}`,
  fontFamily: 'inherit',
  fontSize: 15,
  color: colors.text,
  bgcolor: colors.surface,
  boxSizing: 'border-box',
  '&:focus': { outline: `2px solid ${colors.accent}`, outlineOffset: '-1px' }
};

// Box with an input inside, outlined when the input has the focus
export const joinedInputSx = {
  display: 'flex',
  alignItems: 'center',
  borderRadius: '8px',
  border: `1px solid ${colors.faint}`,
  bgcolor: colors.surface,
  overflow: 'hidden',
  fontSize: 15,
  '&:focus-within': { outline: `2px solid ${colors.accent}`, outlineOffset: '-1px' },
  '& input': {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    px: 1.5,
    border: 0,
    outline: 'none',
    fontFamily: 'inherit',
    fontSize: 15,
    color: colors.text,
    bgcolor: 'transparent'
  }
};

export const helperSx = { fontSize: 13, color: colors.muted };

export const FormCard = ({ onSubmit, children }: { onSubmit: () => void; children: React.ReactNode }) => (
  <Box
    component="form"
    noValidate
    onSubmit={(e: React.FormEvent) => {
      e.preventDefault();
      onSubmit();
    }}
    sx={{
      display: 'flex',
      flexDirection: 'column',
      gap: 2.5,
      p: 3,
      bgcolor: colors.surface,
      border: `1px solid ${colors.border}`,
      borderRadius: '12px'
    }}
  >
    {children}
  </Box>
);

export const Field = ({
  label,
  htmlFor,
  labelAction,
  children
}: {
  label: string;
  htmlFor: string;
  labelAction?: React.ReactNode;
  children: React.ReactNode;
}) => (
  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 1.5 }}>
      <Box component="label" htmlFor={htmlFor} sx={{ fontSize: 14, fontWeight: 500 }}>
        {label}
      </Box>
      {labelAction}
    </Box>
    {children}
  </Box>
);

export const PasswordInput = ({
  id,
  value,
  onChange,
  autoComplete
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
}) => {
  const translate = useTranslate();
  const [shown, setShown] = useState(false);
  return (
    <Box sx={joinedInputSx}>
      <input
        id={id}
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        value={value}
        onChange={e => onChange(e.target.value)}
      />
      <IconButton
        onClick={() => setShown(!shown)}
        aria-label={translate(shown ? 'app.auth.hide_password' : 'app.auth.show_password')}
        sx={{ width: 44, height: 44, borderRadius: 0, color: colors.muted }}
      >
        {shown ? <VisibilityOffOutlinedIcon fontSize="small" /> : <VisibilityOutlinedIcon fontSize="small" />}
      </IconButton>
    </Box>
  );
};
