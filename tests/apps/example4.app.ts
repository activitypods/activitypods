import urlJoin from 'url-join';
import { AppService } from '../../app-framework/app/index.ts';
import * as CONFIG from '../config.ts';

const Schema = {
  mixins: [AppService],
  settings: {
    app: {
      name: 'Example 4 App',
      description: 'An app which may only modify the data created by its user'
    },
    accessNeeds: {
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

export default Schema;
