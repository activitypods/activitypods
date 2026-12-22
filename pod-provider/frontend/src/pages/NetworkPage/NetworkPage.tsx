import React from 'react';
import { useTranslate, useListContext, SimpleList, SimpleListProps } from 'react-admin';
import { Avatar, useMediaQuery } from '@mui/material';
import Header from '../../common/Header';
import { useCheckAuthenticated } from '@semapps/auth-provider';
import List from '../../layout/List';
import ProfileCard from '../../common/cards/ProfileCard';
import ShareContactCard from '../../common/cards/ShareContactCard';
import RolesButton from '../../common/buttons/RolesButton';
import GroupsButton from '../../common/buttons/GroupsButton';
import ContactRequestsBlock from '../../common/blocks/ContactRequestsBlock';
import { formatUsername } from '../../utils';

// The user's own profiles (public, private or created for an app) are in the same container
const ContactsList = ({ webId, ...rest }: SimpleListProps & { webId: string }) => {
  const { data } = useListContext();
  return <SimpleList data={data?.filter(record => record.describes !== webId)} {...rest} />;
};

const NetworkPage = () => {
  // @ts-expect-error TS(2554): Expected 1 arguments, but got 0.
  const { identity } = useCheckAuthenticated();
  const translate = useTranslate();
  const xs = useMediaQuery((theme: any) => theme.breakpoints.down('sm'), { noSsr: true });
  if (!identity?.id) return null;
  return (
    <>
      <Header title="app.titles.network" />
      <List
        resource="Profile"
        title={translate('app.page.contacts')}
        actions={[<RolesButton />, <GroupsButton />]}
        asides={xs ? [<ShareContactCard />] : [<ProfileCard />, <ShareContactCard />]}
        sort={{ field: 'vcard:given-name', order: 'ASC' }}
        perPage={1000}
      >
        <ContactRequestsBlock />
        <ContactsList
          webId={identity.id}
          primaryText={record => record['vcard:given-name']}
          secondaryText={record => formatUsername(record.describes)}
          leftAvatar={record => (
            <Avatar
              src={record['vcard:photo']}
              alt={translate('app.accessibility.profile_picture_of', { name: record['vcard:given-name'] })}
              aria-label={translate('app.action.view_contact_profile', { name: record['vcard:given-name'] })}
            >
              {record['vcard:given-name']?.toUpperCase()?.[0]}
            </Avatar>
          )}
          rowClick={id => `/network/${formatUsername(id as string)}`}
          rowSx={() => ({
            backgroundColor: 'white',
            p: 1,
            mb: 1,
            boxShadow:
              '0px 2px 1px -1px rgb(0 0 0 / 20%), 0px 1px 1px 0px rgb(0 0 0 / 14%), 0px 1px 3px 0px rgb(0 0 0 / 12%)'
          })}
        />
      </List>
    </>
  );
};

export default NetworkPage;
