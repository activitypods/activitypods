import React, { useEffect, useState } from 'react';
import { useTranslate } from 'react-admin';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCheckAuthenticated } from '@semapps/auth-provider';
import { Box, ButtonBase, CircularProgress } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import Header from '../common/Header';
import ConsentLayout, {
  colors,
  headingFont,
  initials,
  PrimaryButton,
  SecondaryButton,
  Title
} from '../common/consent/ConsentLayout';
import useGroups, { Group } from '../hooks/useGroups';
import { isURL } from '../utils';

const GroupAvatar = ({ name, src }: { name?: string; src?: string }) =>
  src ? (
    <Box
      component="img"
      src={src}
      alt=""
      sx={{ width: 40, height: 40, borderRadius: '10px', objectFit: 'cover', flexShrink: 0 }}
    />
  ) : (
    <Box
      sx={{
        width: 40,
        height: 40,
        borderRadius: '10px',
        bgcolor: colors.accent,
        color: '#FFFFFF',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: headingFont,
        fontWeight: 600,
        fontSize: 17,
        flexShrink: 0
      }}
    >
      {initials(name).slice(0, 1)}
    </Box>
  );

// Choose a group managed by the user, or create a new one
const SelectGroupPage = () => {
  const translate = useTranslate();
  const navigate = useNavigate();
  // @ts-expect-error TS(2554): Expected 1 arguments, but got 0.
  useCheckAuthenticated();
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect');
  const { groups, isLoading } = useGroups();
  const [selected, setSelected] = useState<string>();

  // Apps can only be registered on groups of this server
  const managedGroups = groups.filter(
    group => group.id.startsWith(CONFIG.BACKEND_URL) && group.rights.specialRights.includes('interop:ManageAccess')
  );

  const createGroupUrl = `/groups/create?${searchParams.toString()}`;

  useEffect(() => {
    if (!isLoading && managedGroups.length === 0) navigate(createGroupUrl, { replace: true });
  }, [isLoading, managedGroups.length, createGroupUrl, navigate]);

  useEffect(() => {
    if (!selected && managedGroups.length > 0) setSelected(managedGroups[0].id);
  }, [selected, managedGroups]);

  const selectGroup = (group?: Group) => {
    if (!group) return;
    if (isURL(redirect)) {
      const redirectUrl = new URL(redirect!);
      redirectUrl.searchParams.set('group', group.id);
      window.location.href = redirectUrl.toString();
    } else {
      navigate(`/network/${group.webfingerId}`);
    }
  };

  const cancel = () => {
    if (isURL(redirect)) {
      window.location.href = redirect!;
    } else {
      navigate('/');
    }
  };

  return (
    <>
      <Header title="app.titles.select_group" />
      <ConsentLayout
        actions={
          <>
            <SecondaryButton onClick={cancel}>{translate('ra.action.cancel')}</SecondaryButton>
            <PrimaryButton onClick={() => selectGroup(managedGroups.find(g => g.id === selected))} disabled={!selected}>
              {translate('app.group_setup.continue')}
            </PrimaryButton>
          </>
        }
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Title>{translate('app.group_setup.select_title')}</Title>
          <Box component="p" sx={{ m: 0, fontSize: 15, lineHeight: 1.5, color: colors.muted }}>
            {translate(redirect ? 'app.group_setup.select_text_app' : 'app.group_setup.select_text')}
          </Box>
        </Box>

        {isLoading || managedGroups.length === 0 ? (
          <Box display="flex" justifyContent="center" sx={{ p: 2 }}>
            <CircularProgress />
          </Box>
        ) : (
          <>
            <Box
              role="radiogroup"
              aria-label={translate('app.group_setup.select_title')}
              sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}
            >
              {managedGroups.map(group => {
                const isSelected = group.id === selected;
                return (
                  <ButtonBase
                    key={group.id}
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelected(group.id)}
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'flex-start',
                      gap: 1.75,
                      px: 2,
                      py: 1.75,
                      minHeight: 72,
                      borderRadius: '12px',
                      bgcolor: colors.surface,
                      border: `2px solid ${isSelected ? colors.accent : 'transparent'}`,
                      outline: isSelected ? 'none' : `1px solid ${colors.border}`,
                      outlineOffset: '-2px',
                      textAlign: 'left',
                      color: colors.text,
                      fontFamily: 'inherit'
                    }}
                  >
                    <GroupAvatar name={group.name} src={group.avatar} />
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, flex: 1, minWidth: 0 }}>
                      <Box component="span" sx={{ fontWeight: 600, fontSize: 15 }}>
                        {group.name}
                      </Box>
                      <Box
                        component="span"
                        sx={{
                          fontSize: 13,
                          color: colors.muted,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {group.webfingerId}
                      </Box>
                    </Box>
                    <Box
                      sx={{
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        boxSizing: 'border-box',
                        border: isSelected ? `6px solid ${colors.accent}` : `2px solid ${colors.faint}`,
                        bgcolor: colors.surface,
                        flexShrink: 0
                      }}
                    />
                  </ButtonBase>
                );
              })}
            </Box>

            <ButtonBase
              onClick={() => navigate(createGroupUrl)}
              sx={{
                justifyContent: 'flex-start',
                gap: 1.75,
                px: 2,
                py: 1.5,
                minHeight: 64,
                borderRadius: '12px',
                border: `1px dashed ${colors.faint}`,
                color: colors.text,
                fontFamily: 'inherit',
                fontWeight: 600,
                fontSize: 15,
                textAlign: 'left'
              }}
            >
              <Box
                sx={{
                  width: 40,
                  height: 40,
                  borderRadius: '10px',
                  bgcolor: colors.surface,
                  border: `1px solid ${colors.border}`,
                  boxSizing: 'border-box',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <AddIcon sx={{ color: colors.accent, fontSize: 20 }} />
              </Box>
              <Box component="span" sx={{ flex: 1 }}>
                {translate('app.group_setup.create_new')}
              </Box>
              <ChevronRightIcon sx={{ color: colors.muted }} />
            </ButtonBase>
          </>
        )}
      </ConsentLayout>
    </>
  );
};

export default SelectGroupPage;
