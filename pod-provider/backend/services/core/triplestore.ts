import { TripleStoreService } from '@semapps/triplestore';
import * as CONFIG from '../../config/config.ts';
import { ServiceSchema } from 'moleculer';

const Schema = {
  mixins: [TripleStoreService],
  settings: {
    url: CONFIG.TRIPLESTORE_URL,
    user: CONFIG.TRIPLESTORE_USER,
    password: CONFIG.TRIPLESTORE_PASSWORD
  }
} satisfies Partial<ServiceSchema>;

export default Schema;
