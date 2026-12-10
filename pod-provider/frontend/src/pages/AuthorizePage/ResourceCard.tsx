import React from 'react';
import { useTranslate } from 'react-admin';
import { Box, ButtonBase } from '@mui/material';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { colors } from '../../common/consent/ConsentLayout';

export type ResourceChoice = {
  id: string;
  title: string;
  audience: string;
  isPublic: boolean;
  sharedWithTarget?: boolean;
  fields: { label: string; value: React.ReactNode }[];
};

const ResourceCard = ({
  resource,
  selected,
  onSelect,
  onEdit,
  willBePublic
}: {
  resource: ResourceChoice;
  selected: boolean;
  onSelect: () => void;
  onEdit?: () => void;
  willBePublic: boolean;
}) => {
  const translate = useTranslate();
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        borderRadius: '12px',
        bgcolor: colors.surface,
        overflow: 'hidden',
        border: `2px solid ${selected ? colors.accent : 'transparent'}`,
        outline: selected ? 'none' : `1px solid ${colors.border}`,
        outlineOffset: '-2px'
      }}
    >
      <ButtonBase
        role="radio"
        aria-checked={selected}
        onClick={onSelect}
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-start',
          gap: 1.5,
          px: 1.75,
          py: 1.5,
          minHeight: 56,
          textAlign: 'left',
          color: colors.text,
          fontFamily: 'inherit'
        }}
      >
        <Box
          sx={{
            width: 18,
            height: 18,
            borderRadius: '50%',
            border: `2px solid ${selected ? colors.accent : colors.faint}`,
            boxSizing: 'border-box',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0
          }}
        >
          {selected && <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: colors.accent }} />}
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, flex: 1, minWidth: 0 }}>
          <Box component="span" sx={{ fontWeight: 600, fontSize: 15 }}>
            {resource.title}
          </Box>
          <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
            {resource.audience}
          </Box>
        </Box>
        {willBePublic && (
          <Box
            component="span"
            sx={{
              px: 1,
              py: 0.375,
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              bgcolor: colors.warningBackground,
              color: colors.warningText,
              whiteSpace: 'nowrap'
            }}
          >
            {translate('app.consent.will_be_public')}
          </Box>
        )}
      </ButtonBase>
      {selected && (
        <Box sx={{ px: 1.75, pb: 1.75, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          <Box
            sx={{ display: 'flex', flexDirection: 'column', borderTop: `1px solid ${colors.divider}`, fontSize: 13 }}
          >
            {resource.fields.map(field => (
              <Box
                key={field.label}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.25,
                  py: 1.125,
                  borderBottom: `1px solid ${colors.divider}`
                }}
              >
                <Box component="span" sx={{ width: 96, color: colors.muted, flexShrink: 0 }}>
                  {field.label}
                </Box>
                <Box
                  component="span"
                  sx={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {field.value}
                </Box>
              </Box>
            ))}
          </Box>
          {willBePublic && (
            <Box
              role="note"
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                px: 1.5,
                py: 1.25,
                borderRadius: '10px',
                bgcolor: colors.warningBackground,
                color: colors.warningText,
                fontSize: 13
              }}
            >
              <WarningAmberIcon sx={{ fontSize: 16 }} />
              {translate('app.consent.public_warning')}
            </Box>
          )}
          {onEdit && (
            <ButtonBase
              onClick={onEdit}
              sx={{
                alignSelf: 'flex-start',
                minHeight: 36,
                gap: 0.75,
                color: colors.accent,
                fontFamily: 'inherit',
                fontSize: 14,
                fontWeight: 500
              }}
            >
              <EditOutlinedIcon sx={{ fontSize: 16 }} />
              {translate('app.consent.edit')}
            </ButtonBase>
          )}
        </Box>
      )}
    </Box>
  );
};

export default ResourceCard;
