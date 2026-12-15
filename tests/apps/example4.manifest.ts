import urlJoin from 'url-join';
import * as CONFIG from '../config.ts';

export default {
  name: 'Example 4 App',
  description: 'An app which may only modify the data created by its user',
  accessNeeds: {
    '@user': {
      required: [
        {
          shapeTreeUri: urlJoin(CONFIG.SHAPE_REPOSITORY_URL, 'shapetrees/as/Event'),
          accessMode: ['acl:Read', 'acl:Create'],
          creatorAccessMode: ['acl:Update', 'acl:Delete']
        }
      ]
    }
  }
};
