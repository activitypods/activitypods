import urlJoin from 'url-join';
// @ts-expect-error TS(2614): Module '"moleculer-web"' has no exported member 'E... Remove this comment to see the full error message
import { Errors as E } from 'moleculer-web';
import { arrayOf, hasType, getId, getWebIdFromUri } from '@semapps/ldp';
import { credentialsContext } from '@semapps/crypto';
import { FULL_ACTIVITY_TYPES, FULL_ACTOR_TYPES } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';

const ACCESS_MODES = ['acl:Read', 'acl:Write', 'acl:Append', 'acl:Control', 'acl:Create', 'acl:Update', 'acl:Delete'];

const DEFAULT_ALLOWED_TYPES = [
  ...Object.values(FULL_ACTOR_TYPES),
  ...Object.values(FULL_ACTIVITY_TYPES),
  'Collection',
  'OrderedCollection',
  'CollectionPage',
  'OrderedCollectionPage',
  'Tombstone',
  'semapps:File',
  'acl:Authorization',
  'notify:WebSocketChannel2023',
  'notify:WebhookChannel2023',
  'interop:DataRegistration',
  'interop:AccessGrant',
  'interop:DelegatedAccessGrant'
];

// TODO use cache to improve performances
// The creator access modes are included, as the types only tell what the app may do on some resources
const getAllowedTypes = async (ctx: any, appUri: any, podWebId: any, accessModes: string[]) => {
  const authorizations = await ctx.call('access-authorizations.listByGrantee', { grantee: appUri, webId: podWebId });

  let types = [...DEFAULT_ALLOWED_TYPES];
  for (const authorization of authorizations) {
    const grantedModes = [
      ...arrayOf(authorization['interop:accessMode']),
      ...arrayOf(authorization['interop:creatorAccessMode'])
    ];
    if (grantedModes.some(mode => accessModes.includes(mode))) {
      const shapeUri = await ctx.call('shape-trees.getShapeUri', {
        resourceUri: authorization['interop:registeredShapeTree']
      });
      // Binary resources don't have a shape
      if (shapeUri) {
        types.push(...(await ctx.call('shacl.getTypes', { resourceUri: shapeUri })));
      }
    }
  }

  return await ctx.call('jsonld.parser.expandTypes', { types });
};

// Undefined if the application is not registered on the Pod
const getSpecialRights = async (ctx: any, appUri: string, podWebId: string): Promise<string[] | undefined> =>
  (await ctx.call('app-registrations.getSpecialRights', { podWebId, appUri })).specialRights;

// Actions called by the API gateway to authenticate the request
const isAuthAction = (actionName: string) =>
  /\.(authenticate|authorize)$/.test(actionName) ||
  ['auth.jwt.decodeToken', 'signature.verifyHttpSignature'].includes(actionName);

// API actions which applications with a clientId may call without being registered
// Either they are public, or they are about the calling application itself
const FREE_ACTIONS = [
  'api.favicon',
  'api.redirectToFront',
  'api.onWsConnection',
  'auth.redirectToForm',
  'frontend-config.get',
  'jsonld.api.getContext',
  'nodeinfo.getLinks',
  'nodeinfo.getSchema',
  'solid-endpoint.endpointGet',
  'solid-oidc.proxyConfig',
  'webfinger.get',
  'solid-notifications.provider.webhook.endpointGet',
  'solid-notifications.provider.websocket.endpointGet',
  'app-status.get',
  'registration-endpoint.getForAgent'
];

// API actions controlled by the wrappers below, which also handle applications acting in their own name
const WRAPPED_ACTIONS = [
  'signature.proxy.api_query',
  'activitypub.api.outbox',
  'webacl.group.api_create',
  'webacl.group.api_addMember',
  'sparqlEndpoint.query'
];

// Return the application acting on the Pod, if any
// Without clientId, the application is identified by its webId
const getAppUri = (ctx: any, podWebId: string) => {
  if (ctx.meta.clientId) return ctx.meta.webId === podWebId ? ctx.meta.clientId : undefined;
  return ctx.meta.webId === podWebId ? undefined : ctx.meta.webId;
};

const ClientControlMiddleware = ({ baseUrl }: any) => {
  // Same as getUriFromSlugParts of the LdpApiService (the pods route puts the username in the slugParts)
  const getLdpUri = ({ username, slugParts }: any) =>
    username ? urlJoin(baseUrl, username, ...(slugParts || [])) : urlJoin(baseUrl, ...(slugParts || []));
  const getAclUri = ({ slugParts }: any) => urlJoin(baseUrl, ...(slugParts?.length ? slugParts : ['/']));

  const checkRight = async (ctx: any, uri: string, mode: string) => {
    if (!(await ctx.call('permissions.has', { uri, mode, webId: ctx.meta.clientId }))) {
      throw new E.ForbiddenError('FORBIDDEN', `The application has no ${mode} right on ${uri}`);
    }
  };

  const checkSpecialRight = async (ctx: any, podWebId: string, right: string) => {
    if (!(await getSpecialRights(ctx, ctx.meta.clientId, podWebId))?.includes(right)) {
      throw new E.ForbiddenError('FORBIDDEN', `The application has no permission ${right} on ${podWebId}`);
    }
  };

  const checkLdpRead = async (ctx: any) => {
    const uri = getLdpUri(ctx.params);
    const podWebId = getWebIdFromUri(uri);
    if (uri === urlJoin(podWebId, 'inbox')) return checkSpecialRight(ctx, podWebId, 'apods:ReadInbox');
    if (uri === urlJoin(podWebId, 'outbox')) return checkSpecialRight(ctx, podWebId, 'apods:ReadOutbox');
    return checkRight(ctx, uri, 'acl:Read');
  };

  const checkWacGroups = async (ctx: any) => {
    const podWebId = urlJoin(baseUrl, ctx.params.username);
    if (podWebId !== ctx.meta.webId)
      throw new E.ForbiddenError('FORBIDDEN', 'Only the Pod owner may handle ACL groups');
    return checkSpecialRight(ctx, podWebId, 'apods:CreateWacGroup');
  };

  // The application cannot give more rights than it has, and cannot sign arbitrary documents
  const checkCredentialIssuance = async (ctx: any) => {
    await checkSpecialRight(ctx, ctx.meta.webId, 'apods:IssueCredentials');

    // Compacted, so that the checked properties are those that will be signed and stored
    const credential = await ctx.call('jsonld.parser.compact', {
      input: ctx.params.credential,
      context: credentialsContext
    });
    if (credential.id || (credential.issuer && (getId(credential.issuer) || credential.issuer) !== ctx.meta.webId)) {
      throw new E.ForbiddenError('FORBIDDEN', 'Applications can only issue new credentials, in the name of the user');
    }

    for (const subject of arrayOf(credential.credentialSubject)) {
      for (const authorization of arrayOf(subject['apods:hasAuthorization'])) {
        for (const mode of arrayOf(authorization['acl:mode'])) {
          const aclMode = (getId(mode) || mode).replace('http://www.w3.org/ns/auth/acl#', 'acl:');
          if (!ACCESS_MODES.includes(aclMode)) throw new E.ForbiddenError('FORBIDDEN', `Unknown mode ${aclMode}`);
          for (const uri of arrayOf(authorization['acl:accessTo'])) {
            await checkRight(ctx, getId(uri) || uri, aclMode);
          }
        }
      }
      for (const grant of arrayOf(subject['apods:hasActivityGrant'])) {
        for (const object of arrayOf(grant['as:object'])) {
          await checkRight(ctx, getId(object) || object, 'acl:Read');
        }
      }
    }

    ctx.params.credential = { ...credential, 'as:generator': { id: ctx.meta.clientId } };
  };

  const getTopic = (ctx: any) => ctx.params.topic || ctx.params['notify:topic'];

  const checkNotificationTopic = (ctx: any) => checkRight(ctx, getTopic(ctx), 'acl:Read');

  // API actions reading the data at the returned URI
  const READ_ACTIONS: Record<string, (ctx: any) => string> = {
    'ldp.api.get': ctx => getLdpUri(ctx.params),
    'ldp.api.head': ctx => getLdpUri(ctx.params),
    'solid-notifications.provider.webhook.endpointPost': getTopic,
    'solid-notifications.provider.websocket.endpointPost': getTopic
  };

  // Controls of the API actions called by applications with a clientId, once their registration is checked
  const CONTROLS: Record<string, (ctx: any) => Promise<any>> = {
    'ldp.api.get': checkLdpRead,
    'ldp.api.head': checkLdpRead,
    'ldp.api.post': ctx => checkRight(ctx, getLdpUri(ctx.params), 'acl:Create'),
    'ldp.api.put': ctx => checkRight(ctx, getLdpUri(ctx.params), 'acl:Update'),
    'ldp.api.patch': ctx => checkRight(ctx, getLdpUri(ctx.params), 'acl:Update'),
    'ldp.api.delete': ctx => checkRight(ctx, getLdpUri(ctx.params), 'acl:Delete'),
    'webacl.resource.api_addRights': ctx => checkRight(ctx, getAclUri(ctx.params), 'acl:Control'),
    'webacl.resource.api_setRights': ctx => checkRight(ctx, getAclUri(ctx.params), 'acl:Control'),
    'webacl.resource.api_getRights': ctx => checkRight(ctx, getAclUri(ctx.params), 'acl:Read'),
    'webacl.resource.api_hasRights': ctx => checkRight(ctx, getAclUri(ctx.params), 'acl:Read'),
    'webacl.group.api_delete': checkWacGroups,
    'webacl.group.api_getGroups': checkWacGroups,
    'webacl.group.api_getMembers': checkWacGroups,
    'webacl.group.api_removeMember': checkWacGroups,
    'groups.getOwnRoles': async () => {},
    'roles.list': ctx => checkSpecialRight(ctx, ctx.meta.webId, 'interop:ReadRoles'),
    'solid-notifications.provider.webhook.endpointPost': checkNotificationTopic,
    'solid-notifications.provider.websocket.endpointPost': checkNotificationTopic,
    'crypto.vc.data-integrity.signObject': ctx => checkSpecialRight(ctx, ctx.meta.webId, 'apods:IssueCredentials'),
    'crypto.vc.data-integrity.verifyObject': async () => {},
    'crypto.vc.holder.createPresentation': ctx => checkSpecialRight(ctx, ctx.meta.webId, 'apods:IssueCredentials'),
    'crypto.vc.issuer.createVC': checkCredentialIssuance,
    'app-credentials.list': ctx => checkSpecialRight(ctx, ctx.meta.webId, 'apods:IssueCredentials'),
    'crypto.vc.presentation.challenge.create': async () => {},
    'crypto.vc.verifier.verifyCapabilityPresentation': async () => {},
    'crypto.vc.verifier.verifyPresentation': async () => {},
    'crypto.vc.verifier.verifyVC': async () => {}
  };

  // Applications acting on behalf of a user are checked once, when the request enters the API
  // The clientId is kept in the meta, but it has no effect on the permissions of the following calls
  const controlClient = (next: any, action: any) => async (ctx: any) => {
    if (ctx.meta.clientId && ctx.caller === 'api' && !isAuthAction(action.name)) {
      if (FREE_ACTIONS.includes(action.name)) return next(ctx);

      const control = CONTROLS[action.name];
      if (!control && !WRAPPED_ACTIONS.includes(action.name)) {
        throw new E.ForbiddenError('FORBIDDEN', `Applications cannot call ${action.name}`);
      }

      try {
        // With On-Behalf-Of, the user may not exist on this server
        const account = await ctx.call('auth.account.findByWebId', { webId: ctx.meta.webId });
        if (!account || !(await getSpecialRights(ctx, ctx.meta.clientId, ctx.meta.webId))) {
          throw new E.ForbiddenError(
            'FORBIDDEN',
            `The application ${ctx.meta.clientId} is not registered by ${ctx.meta.webId}`
          );
        }

        if (control) await control(ctx);
      } catch (e) {
        if (READ_ACTIONS[action.name] && e instanceof E.ForbiddenError) return readPublicData(ctx, next, action, e);
        throw e;
      }
    }
    return next(ctx);
  };

  // Public data can be read by any application, even if the user gave it no access
  const readPublicData = async (ctx: any, next: any, action: any, error: unknown) => {
    const uri = READ_ACTIONS[action.name](ctx);
    if (!uri || !(await ctx.call('permissions.has', { uri, mode: 'acl:Read', webId: 'anon' }))) {
      throw error;
    }
    ctx.meta.webId = 'anon';
    ctx.meta.clientId = undefined;
    return next(ctx);
  };

  return {
    name: 'ClientControlMiddleware',
    async started() {
      if (!baseUrl) throw new Error('The baseUrl config is missing for the ClientControlMiddleware');
    },
    localAction: (next: any, action: any) => controlClient(wrapAction(next, action), action)
  };

  function wrapAction(next: any, action: any) {
    if (action.name === 'signature.proxy.api_query') {
      return async (ctx: any) => {
        const podWebId = urlJoin(baseUrl, ctx.params.username);
        const url = ctx.params.id;

        // Bypass checks if user is querying his own pod
        const appUri = getAppUri(ctx, podWebId);
        if (!appUri) return next(ctx);

        const webId = ctx.meta.webId;
        const { origin: appBaseUrl } = new URL(appUri);

        // Bypass checks if user is querying the app backend
        // Can happen if the app needs the user to be authenticated
        if (url.startsWith(appBaseUrl)) {
          ctx.meta.webId = podWebId;
          return next(ctx);
        }

        // Ensure we are fetching remote data (otherwise this could be a security issue)
        if (url.startsWith(podWebId)) {
          throw new E.ForbiddenError(`The proxy cannot be used to fetch local data`);
        }

        // Ensure the webId is a registered application
        if (!(await getSpecialRights(ctx, appUri, podWebId))) {
          throw new E.ForbiddenError(`Only registered applications may fetch the proxy endpoint`);
        }

        // Ensure the application has the right to modify this resource
        if (ctx.params.method === 'PUT' || ctx.params.method === 'DELETE') {
          let resourceTypes = [];
          try {
            // Fetch the resource to have its type
            const resource = await ctx.call('ldp.remote.get', { resourceUri: url, webId: podWebId });
            resourceTypes = await ctx.call('jsonld.parser.expandTypes', {
              types: resource.type || resource['@type'],
              context: resource['@context']
            });
          } catch (e) {
            // If we can't GET the resource, we won't authorize the call to the proxy
            throw new E.ForbiddenError(`No ${ctx.params.method} call is allowed on the URL ${url}`);
          }

          const allowedTypes = await getAllowedTypes(ctx, appUri, podWebId, ['acl:Write', 'acl:Update', 'acl:Delete']);

          if (!resourceTypes.some((t: any) => allowedTypes.includes(t))) {
            throw new E.ForbiddenError(
              `The type of the resource being modified (${resourceTypes.join(', ')}) doesn't match any authorized types`
            );
          }
        }

        // Ensure the application has the right to create this resource
        if (ctx.params.method === 'POST') {
          const resource = JSON.parse(ctx.params.body);

          const resourceTypes = await ctx.call('jsonld.parser.expandTypes', {
            types: resource.type || resource['@type'],
            context: resource['@context']
          });

          const allowedTypes = await getAllowedTypes(ctx, appUri, podWebId, ['acl:Write', 'acl:Create']);

          if (!resourceTypes.some((t: any) => allowedTypes.includes(t))) {
            throw new E.ForbiddenError(
              `Some of the resources' types being posted (${resourceTypes.join(', ')}) are not authorized`
            );
          }
        }

        // Impersonate the user so that signature.proxy.api_query can be called
        ctx.meta.webId = podWebId;

        const result = await next(ctx);

        ctx.meta.webId = webId;

        // Check if the application has the right to read this type of data
        if (result && ctx.params.method === 'GET') {
          const allowedTypes = await getAllowedTypes(ctx, appUri, podWebId, ['acl:Read']);

          // TODO If the resource is a LDP container, ensure that all contained resources types are allowed
          let resourceTypes = result['@graph']
            ? [].concat(result['@graph'].map((r: any) => r.type || r['@type']))
            : result.type || result['@type'];

          resourceTypes = await ctx.call('jsonld.parser.expandTypes', {
            types: arrayOf(resourceTypes),
            context: result['@context']
          });

          if (resourceTypes.length > 0 && !resourceTypes.some((t: any) => allowedTypes.includes(t))) {
            throw new E.ForbiddenError(
              `Some of the resources' types being fetched (${resourceTypes.join(', ')}) are not authorized`
            );
          }
        }

        return result;
      };
    } else if (action.name === 'activitypub.api.outbox') {
      return async (ctx: any) => {
        const { username, ...activity } = ctx.params;
        const podWebId = urlJoin(baseUrl, username);

        // Bypass checks if user is posting to their outbox
        const appUri = getAppUri(ctx, podWebId);
        if (!appUri) return next(ctx);

        const specialRights = await getSpecialRights(ctx, appUri, podWebId);

        // Ensure the webId is a registered application
        if (!specialRights)
          throw new E.ForbiddenError(`Only registered applications may post to the user outbox. WebID: ${appUri}`);

        if (!specialRights.includes('apods:PostOutbox')) {
          throw new E.ForbiddenError(`The application has no permission to post to the outbox (apods:PostOutbox)`);
        }

        if (hasType(activity, 'Create') || hasType(activity, 'Update') || hasType(activity, 'Delete')) {
          const allowedTypes = await getAllowedTypes(ctx, appUri, podWebId, [
            'acl:Write',
            hasType(activity, 'Create') ? 'acl:Create' : hasType(activity, 'Update') ? 'acl:Update' : 'acl:Delete'
          ]);
          let resourceTypes;

          if (hasType(activity, 'Create')) {
            resourceTypes = await ctx.call('jsonld.parser.expandTypes', {
              types: activity.object.type || activity.object['@type'],
              context: activity['@context']
            });
          } else {
            try {
              const resource = await ctx.call('ldp.resource.get', {
                resourceUri: activity.object.id || activity.object['@id'],
                accept: MIME_TYPES.JSON,
                webId: 'system'
              });

              resourceTypes = await ctx.call('jsonld.parser.expandTypes', {
                types: resource.type || resource['@type'],
                context: activity['@context']
              });
            } catch (e) {
              throw new E.ForbiddenError(`The resource ${activity.object.id || activity.object['@id']} doesn't exist`);
            }
          }

          if (!resourceTypes.some((t: any) => allowedTypes.includes(t))) {
            throw new E.ForbiddenError(`The type of the resource doesn't match any authorized types`);
          }
        }

        // Impersonate the user so that the activity can be posted to their outbox
        ctx.meta.webId = podWebId;

        ctx.params.generator = appUri;

        return await next(ctx);
      };
    } else if (action.name === 'webacl.group.api_create') {
      return async (ctx: any) => {
        const { username } = ctx.params;
        const podWebId = urlJoin(baseUrl, username);

        // Bypass checks if user is acting on their own pod
        const appUri = getAppUri(ctx, podWebId);
        if (!appUri) {
          if (ctx.meta.webId !== podWebId) throw new E.ForbiddenError(`Only the Pod owner may handle ACL groups`);
          return next(ctx);
        }

        const specialRights = await getSpecialRights(ctx, appUri, podWebId);

        // Ensure the webId is a registered application
        if (!specialRights) {
          throw new E.ForbiddenError(`Only registered applications may handle ACL groups`);
        }

        if (!specialRights.includes('apods:CreateWacGroup')) {
          throw new E.ForbiddenError(`The application has no permission to handle ACL groups (apods:CreateWacGroup)`);
        }

        return await next(ctx);
      };
    } else if (action.name === 'webacl.group.api_addMember') {
      return async (ctx: any) => {
        const { username } = ctx.params;
        const podWebId = urlJoin(baseUrl, username);

        // Bypass checks if user is acting on their own Pod
        const appUri = getAppUri(ctx, podWebId);
        if (!appUri) return next(ctx);

        const specialRights = await getSpecialRights(ctx, appUri, podWebId);

        // If the webId is a registered application, use the system webId to bypass WAC checks
        if (specialRights) {
          if (!specialRights.includes('apods:CreateWacGroup')) {
            throw new E.ForbiddenError(`The application has no permission to handle ACL groups (apods:CreateWacGroup)`);
          }

          const webId = ctx.meta.webId;
          ctx.meta.webId = 'system';

          const result = await next(ctx);

          ctx.meta.webId = webId;

          return result;
        } else {
          return await next(ctx);
        }
      };
    } else if (action.name === 'sparqlEndpoint.query') {
      return async (ctx: any) => {
        const { username } = ctx.params;
        const podWebId = urlJoin(baseUrl, username);

        // Bypass checks if user is acting on their own
        const appUri = getAppUri(ctx, podWebId);
        if (!appUri) return next(ctx);

        // The results cannot be filtered according to the app authorizations
        if (appUri !== 'anon' && appUri !== 'system' && (await getSpecialRights(ctx, appUri, podWebId))) {
          throw new E.ForbiddenError('Applications cannot query the SPARQL endpoint');
        }

        return next(ctx);
      };
    } else if (action.name === 'activitypub.collection.get') {
      return async (ctx: any) => {
        const { resourceUri: collectionUri } = ctx.params;
        const podWebId = getWebIdFromUri(collectionUri);

        // Bypass checks if user is acting on their own
        const appUri = getAppUri(ctx, podWebId);
        if (!appUri) return next(ctx);

        const specialRights = await getSpecialRights(ctx, appUri, podWebId);

        // If the webId is a registered application
        if (specialRights) {
          // If the app is allowed to read the outbox or inbox, read it as the Pod owner to improve performances
          // (Not as system, or the items stored in other Pods would be fetched without HTTP signature)
          if (collectionUri === urlJoin(podWebId, 'outbox')) {
            if (specialRights.includes('apods:ReadOutbox')) {
              ctx.params.webId = podWebId;
            }
          } else if (collectionUri === urlJoin(podWebId, 'inbox')) {
            if (specialRights.includes('apods:ReadInbox')) {
              ctx.params.webId = podWebId;
            }
          }
        }

        return await next(ctx);
      };
    }

    // Do not use the middleware for this action
    return next;
  }
};

export default ClientControlMiddleware;
