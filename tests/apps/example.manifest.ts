import urlJoin from 'url-join';
import * as CONFIG from '../config.ts';

export default {
  name: 'Example App',
  description: 'An ActivityPods app for integration tests',
  thumbnail: 'https://example.app/logo.png',
  accessNeeds: {
    '@user': {
      required: [
        {
          shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
          accessMode: ['acl:Read', 'acl:Write', 'acl:Control']
        },
        'apods:ReadInbox',
        'apods:ReadOutbox',
        'apods:PostOutbox',
        'apods:CreateWacGroup',
        'apods:CreateCollection',
        'apods:UpdateWebId',
        'interop:ReadRoles'
      ],
      optional: [
        {
          shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/vcard/Location'),
          accessMode: ['acl:Read', 'acl:Append']
        }
      ]
    }
  }
};
