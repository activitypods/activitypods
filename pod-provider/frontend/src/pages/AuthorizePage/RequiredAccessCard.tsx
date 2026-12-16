import React, { useEffect, useState } from 'react';
import { useLocaleState, useTranslate } from 'react-admin';
import { Box } from '@mui/material';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import MoveToInboxOutlinedIcon from '@mui/icons-material/MoveToInboxOutlined';
import OutboxOutlinedIcon from '@mui/icons-material/OutboxOutlined';
import KeyOutlinedIcon from '@mui/icons-material/KeyOutlined';
import GroupsOutlinedIcon from '@mui/icons-material/GroupsOutlined';
import LinkOutlinedIcon from '@mui/icons-material/LinkOutlined';
import { colors } from '../../common/screen/ScreenLayout';
import useFetchShapeTree from '../../hooks/useFetchShapeTree';
import { arrayOf } from '../../utils';

const SPECIAL_RIGHTS: Record<string, { key: string; icon: React.ElementType; groupLabel?: boolean }> = {
  'apods:ReadInbox': { key: 'read_inbox', icon: MoveToInboxOutlinedIcon, groupLabel: true },
  'apods:ReadOutbox': { key: 'read_outbox', icon: OutboxOutlinedIcon, groupLabel: true },
  'apods:PostOutbox': { key: 'post_outbox', icon: OutboxOutlinedIcon, groupLabel: true },
  'apods:CreateWacGroup': { key: 'create_wac_group', icon: KeyOutlinedIcon },
  'apods:CreateCollection': { key: 'create_collection', icon: KeyOutlinedIcon },
  'apods:UpdateWebId': { key: 'update_webid', icon: KeyOutlinedIcon },
  'interop:ReadRoles': { key: 'read_roles', icon: GroupsOutlinedIcon },
  'apods:IssueCredentials': { key: 'issue_credentials', icon: LinkOutlinedIcon }
};

// acl:Append and acl:Write may still be requested by older apps
const ACCESS_MODES = {
  'acl:Read': 'read',
  'acl:Create': 'create',
  'acl:Append': 'append',
  'acl:Update': 'update',
  'acl:Write': 'write',
  'acl:Delete': 'delete',
  'acl:Control': 'control'
};

type Row = {
  key: string;
  label: string;
  icon: React.ElementType;
  modes?: string;
  shapeTreeUri?: string;
};

/**
 * The required access needs of an app. For a group storage, counts give the number of resources of each
 * shape tree (null if the container does not exist yet).
 */
const RequiredAccessCard = ({
  accessNeeds,
  counts,
  isGroup
}: {
  accessNeeds: any[];
  counts?: Record<string, number | null>;
  isGroup?: boolean;
}) => {
  const translate = useTranslate();
  const [locale] = useLocaleState();
  const fetchShapeTree = useFetchShapeTree();
  const [rows, setRows] = useState<Row[]>([]);

  useEffect(() => {
    Promise.all(
      accessNeeds.map(async (accessNeed): Promise<Row> => {
        if (typeof accessNeed === 'string') {
          const specialRight = SPECIAL_RIGHTS[accessNeed];
          return {
            key: accessNeed,
            icon: specialRight?.icon || KeyOutlinedIcon,
            label: specialRight
              ? translate(`app.authorization.${specialRight.key}${isGroup && specialRight.groupLabel ? '_group' : ''}`)
              : translate('app.authorization.unknown', { key: accessNeed })
          };
        }
        const shapeTreeUri = accessNeed['interop:registeredShapeTree'];
        const shapeTree = await fetchShapeTree(shapeTreeUri);
        const modes = arrayOf(accessNeed['interop:accessMode']);
        return {
          key: accessNeed.id,
          // @ts-expect-error TS(2339): Property 'label' does not exist on type 'NodeObject'.
          label: shapeTree.label?.[locale] || shapeTree.types?.join(', ') || shapeTreeUri,
          icon: modes.some(mode => mode !== 'acl:Read') ? EditOutlinedIcon : VisibilityOutlinedIcon,
          modes: Object.entries(ACCESS_MODES)
            .filter(([mode]) => modes.includes(mode))
            .map(([, key]) => translate(`app.authorization.${key}`))
            .join(' · '),
          shapeTreeUri
        };
      })
    ).then(setRows);
  }, [accessNeeds, isGroup, locale, translate, fetchShapeTree]);

  if (accessNeeds.length === 0) return null;

  return (
    <Box
      component="section"
      aria-labelledby="required-access-title"
      sx={{ bgcolor: colors.surface, border: `1px solid ${colors.border}`, borderRadius: '12px', overflow: 'hidden' }}
    >
      <Box
        component="h2"
        id="required-access-title"
        sx={{
          m: 0,
          px: 2.25,
          pt: 1.75,
          pb: 1.25,
          fontSize: 13,
          fontWeight: 600,
          color: colors.muted,
          textTransform: 'uppercase',
          letterSpacing: '0.04em'
        }}
      >
        {translate('app.authorization.required')}
      </Box>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {rows.map(({ key, label, icon: Icon, modes, shapeTreeUri }) => {
          const count = shapeTreeUri && counts ? counts[shapeTreeUri] : undefined;
          return (
            <Box
              component="li"
              key={key}
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1.5,
                px: 2.25,
                py: 1.5,
                borderTop: `1px solid ${colors.divider}`
              }}
            >
              <Icon sx={{ fontSize: 20, color: colors.accent, flexShrink: 0 }} />
              <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                  <Box component="span" sx={{ fontSize: 15, fontWeight: modes ? 500 : 400 }}>
                    {label}
                  </Box>
                  {count === null && (
                    <Box
                      component="span"
                      sx={{
                        px: 1,
                        py: 0.125,
                        borderRadius: 999,
                        bgcolor: colors.accentSoft,
                        color: colors.accentDark,
                        fontSize: 12,
                        fontWeight: 600
                      }}
                    >
                      {translate('app.consent.new_data')}
                    </Box>
                  )}
                </Box>
                {count !== undefined && (
                  <Box component="span" sx={{ fontSize: 13, color: colors.muted }}>
                    {count === null
                      ? translate('app.consent.will_be_added')
                      : translate('app.consent.item_count', { smart_count: count })}
                  </Box>
                )}
              </Box>
              {modes && (
                <Box component="span" sx={{ fontSize: 14, color: colors.muted, textAlign: 'right' }}>
                  {modes}
                </Box>
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
};

export default RequiredAccessCard;
