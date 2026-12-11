import ApiGateway from 'moleculer-web';
import type { ServiceSchema } from 'moleculer';

// Served by Express. Services add their routes with the api.addRoute action.
const ApiService: ServiceSchema = {
  name: 'api',
  mixins: [ApiGateway],
  settings: {
    server: false,
    // An empty array would make moleculer-web expose all actions on "/"
    routes: null
  }
};

export default ApiService;
