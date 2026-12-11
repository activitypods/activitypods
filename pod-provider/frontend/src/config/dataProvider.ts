import urlJoin from 'url-join';
import {
  dataProvider,
  configureUserStorage,
  fetchDataRegistry,
  fetchTypeIndexes,
  Plugin
} from '@semapps/semantic-data-provider';
import dataServers from './dataServers';
import * as resources from '../resources';

// A token refused by the Pod (e.g. after its keys changed) will never be accepted again
const configureUserStorageOrDropToken = (): Plugin => {
  const plugin = configureUserStorage();
  return {
    ...plugin,
    transformConfig: async config => {
      try {
        return await plugin.transformConfig!(config);
      } catch (error: any) {
        if (error?.status === 401 && error?.body?.type === 'INVALID_TOKEN') localStorage.removeItem('token');
        throw error;
      }
    }
  };
};

export default dataProvider({
  // @ts-expect-error TS(2322): Type '{ podProvider: { authServer: boolean; baseUr... Remove this comment to see the full error message
  dataServers,
  resources: Object.fromEntries(Object.entries(resources).map(([k, v]) => [k, v.dataModel])),
  jsonContext: ['https://www.w3.org/ns/activitystreams', urlJoin(CONFIG.BACKEND_URL, '/.well-known/context.jsonld')],
  returnFailedResources: true,
  plugins: [configureUserStorageOrDropToken(), fetchDataRegistry(), fetchTypeIndexes()]
});
