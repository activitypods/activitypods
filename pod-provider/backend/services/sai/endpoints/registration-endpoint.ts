import path from 'path';
import urlJoin from 'url-join';
const { MoleculerError } = require('moleculer').Errors;
import { ACTIVITY_TYPES } from '@semapps/activitypub';
import { arrayOf, getId, getDatasetFromUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { arraysEqual, expandPublicGrantee, getPublicAgentClass } from '../../../utils.ts';
import { ServiceSchema } from 'moleculer';

const FOAF_AGENT = 'http://xmlns.com/foaf/0.1/Agent';
const READ_MODES = ['acl:Read', 'http://www.w3.org/ns/auth/acl#Read'];

const isTrue = (value: any) => `${value}` === 'true';
const isRequired = (group: any) => group['interop:accessNecessity'] === 'interop:AccessRequired';

const RegistrationEndpointSchema = {
  name: 'registration-endpoint' as const,
  dependencies: ['api', 'ldp'],
  async started() {
    const basePath = await this.broker.call('ldp.getBasePath');
    await this.broker.call('api.addRoute', {
      route: {
        name: 'sai-registration-endpoint',
        path: path.join(basePath, '/.auth-agent/app-registrations'),
        authorization: true,
        authentication: false,
        bodyParsers: {
          json: true
        },
        aliases: {
          'POST /register': 'registration-endpoint.register',
          'POST /upgrade': 'registration-endpoint.upgrade',
          'POST /grant': 'registration-endpoint.grant',
          'POST /remove': 'registration-endpoint.remove',
          'GET /': 'registration-endpoint.getForAgent'
        }
      }
    });
  },
  actions: {
    register: {
      async handler(ctx) {
        let {
          appUri,
          acceptedAccessNeeds,
          acceptedSpecialRights,
          acceptAllRequirements = false,
          storages,
          selectedResources
        } = ctx.params;

        const callerWebId = ctx.meta.webId;
        const webId = await this.actAsPod(ctx);
        const { dataset } = ctx.meta;

        const { ownGroups, groupStorages } = await this.getApplicableGroups(ctx, appUri, webId, storages, callerWebId);
        ctx.meta.dataset = dataset;

        // Force to get through network
        const app = await ctx.call('ldp.remote.getNetwork', { resourceUri: appUri });

        const appRegistration = await ctx.call('app-registrations.getForAgent', { agentUri: appUri, podWebId: webId });

        if (appRegistration) {
          throw new MoleculerError(
            `User already has an application registration. Upgrade or remove the app first.`,
            400,
            'BAD REQUEST'
          );
        }

        if (acceptAllRequirements) {
          if (acceptedAccessNeeds || acceptedSpecialRights) {
            throw new Error(
              `If acceptAllRequirements is true, you should not pass acceptedAccessNeeds or acceptedSpecialRights`
            );
          }

          const requirements = await ctx.call('applications.getRequirements', { appUri, accessNeedGroups: ownGroups });
          acceptedAccessNeeds = requirements.accessNeeds;
          acceptedSpecialRights = requirements.specialRights;
        }
        // The optional needs are granted on demand
        ({ acceptedAccessNeeds, acceptedSpecialRights } = this.filterAccepted(
          ownGroups.filter(isRequired),
          acceptedAccessNeeds,
          acceptedSpecialRights
        ));

        // Generate the app registration. Access grants will be added later.
        const appRegistrationUri = await ctx.call('app-registrations.createOrUpdate', {
          agentUri: appUri,
          podWebId: webId,
          specialRightsUris: acceptedSpecialRights
        });

        if (ownGroups.length > 0) {
          await this.authorizeNeeds(ctx, appUri, webId, acceptedAccessNeeds, selectedResources);

          await ctx.call('permissions-mapper.addPermissionsFromSpecialRights', {
            podWebId: webId,
            appUri,
            specialRightsUris: acceptedSpecialRights
          });
        }

        // Members are not asked: the app gets the access needs accepted by the group
        for (const { storage, accessNeedGroups } of groupStorages) {
          const { accessNeeds } = await ctx.call('applications.getRequirements', { appUri, accessNeedGroups });
          await this.authorizeGroupStorage(ctx, appUri, webId, storage, accessNeeds);
        }

        if (this.broker.cacher) {
          // Invalidate all rights of the application on the Pod as they may now be completely different
          await ctx.call('webacl.cache.invalidateAllUserRightsOnPod', { webId: appUri, podWebId: webId });
        }

        // If the app is an ActivityPub actor, send notification
        if (app.inbox) {
          await ctx.call('activitypub.outbox.post', {
            collectionUri: urlJoin(webId, 'outbox'),
            '@type': ACTIVITY_TYPES.CREATE,
            object: appRegistrationUri,
            to: appUri
          });
        }

        return appRegistrationUri;
      }
    },

    upgrade: {
      async handler(ctx) {
        let {
          appUri,
          acceptedAccessNeeds,
          acceptedSpecialRights,
          acceptAllRequirements = false,
          selectedResources
        } = ctx.params;

        const webId = await this.actAsPod(ctx);
        const { dataset } = ctx.meta;

        const oldAppRegistration = await ctx.call('app-registrations.getForAgent', {
          agentUri: appUri,
          podWebId: webId
        });

        if (!oldAppRegistration) {
          throw new MoleculerError(
            `User doesn't have a registration for this application. Register it first.`,
            400,
            'BAD REQUEST'
          );
        }

        // Force to get through network
        const app = await ctx.call('ldp.remote.getNetwork', { resourceUri: appUri });

        // The storages of the groups are those of the previous registration
        const storages = await this.getRegisteredGroupStorages(ctx, appUri, webId);
        const { ownGroups, groupStorages } = await this.getApplicableGroups(
          ctx,
          appUri,
          webId,
          [webId, ...storages],
          webId
        );
        ctx.meta.dataset = dataset;

        if (acceptAllRequirements) {
          if (acceptedAccessNeeds || acceptedSpecialRights) {
            throw new Error(
              `If acceptAllRequirements is true, you should not pass acceptedAccessNeeds or acceptedSpecialRights`
            );
          }

          const requirements = await ctx.call('applications.getRequirements', { appUri, accessNeedGroups: ownGroups });
          acceptedAccessNeeds = requirements.accessNeeds;
          acceptedSpecialRights = requirements.specialRights;
        }
        // The optional needs are granted on demand
        ({ acceptedAccessNeeds, acceptedSpecialRights } = this.filterAccepted(
          ownGroups.filter(isRequired),
          acceptedAccessNeeds,
          acceptedSpecialRights
        ));

        // Keep the special rights granted on demand, if they are still asked
        const optionalSpecialRights = ownGroups
          .filter((group: any) => !isRequired(group))
          .flatMap((group: any) => arrayOf(group['apods:hasSpecialRights']));
        acceptedSpecialRights = [
          ...new Set([
            ...acceptedSpecialRights,
            ...arrayOf(oldAppRegistration['apods:hasSpecialRights']).filter(right =>
              optionalSpecialRights.includes(right)
            )
          ])
        ];

        // Update the app registration. Access grants will be added later.
        const appRegistrationUri = await ctx.call('app-registrations.createOrUpdate', {
          agentUri: appUri,
          podWebId: webId,
          specialRightsUris: acceptedSpecialRights
        });

        await this.authorizeNeeds(ctx, appUri, webId, acceptedAccessNeeds, selectedResources);

        for (const { storage, accessNeedGroups } of groupStorages) {
          const { accessNeeds } = await ctx.call('applications.getRequirements', { appUri, accessNeedGroups });
          await this.authorizeGroupStorage(ctx, appUri, webId, storage, accessNeeds);
        }

        // If the special rights changed, first remove the old rights, before adding the new ones
        if (!arraysEqual(oldAppRegistration['apods:hasSpecialRights'], acceptedSpecialRights)) {
          await ctx.call('permissions-mapper.removePermissionsFromSpecialRights', {
            podWebId: webId,
            appUri,
            specialRightsUris: oldAppRegistration['apods:hasSpecialRights']
          });

          await ctx.call('permissions-mapper.addPermissionsFromSpecialRights', {
            podWebId: webId,
            appUri,
            specialRightsUris: acceptedSpecialRights
          });
        }

        if (this.broker.cacher) {
          // Invalidate all rights of the application on the Pod as they may now be completely different
          await ctx.call('webacl.cache.invalidateAllUserRightsOnPod', { webId: appUri, podWebId: webId });
        }

        // If the app is an ActivityPub actor, send notification
        if (app.inbox) {
          await ctx.call('activitypub.outbox.post', {
            collectionUri: urlJoin(webId, 'outbox'),
            '@type': ACTIVITY_TYPES.UPDATE,
            object: appRegistrationUri,
            to: appUri
          });
        }

        return appRegistrationUri;
      }
    },

    grant: {
      /**
       * Grant an optional access need group, when the app asks for it.
       * The resources chosen by the user for the needs with `interop:singleInstance` are given by access need.
       */
      async handler(ctx) {
        const { appUri, accessNeedGroup: accessNeedGroupUri, selectedResources } = ctx.params;

        const webId = await this.actAsPod(ctx);
        const { dataset } = ctx.meta;

        const appRegistration = await ctx.call('app-registrations.getForAgent', {
          agentUri: appUri,
          podWebId: webId
        });
        if (!appRegistration) {
          throw new MoleculerError(`The application is not registered`, 400, 'BAD REQUEST');
        }

        const { ownGroups } = await this.getApplicableGroups(ctx, appUri, webId, [webId], webId);
        ctx.meta.dataset = dataset;

        const accessNeedGroup = ownGroups.find((group: any) => getId(group) === accessNeedGroupUri);
        if (!accessNeedGroup) {
          throw new MoleculerError(`${accessNeedGroupUri} is not an access need group of the app`, 400, 'BAD REQUEST');
        }

        await this.authorizeNeeds(
          ctx,
          appUri,
          webId,
          arrayOf(accessNeedGroup['interop:hasAccessNeed']),
          selectedResources
        );

        const oldSpecialRights = arrayOf(appRegistration['apods:hasSpecialRights']);
        const newSpecialRights = arrayOf(accessNeedGroup['apods:hasSpecialRights']).filter(
          right => !oldSpecialRights.includes(right)
        );
        if (newSpecialRights.length > 0) {
          await ctx.call('app-registrations.createOrUpdate', {
            agentUri: appUri,
            podWebId: webId,
            specialRightsUris: [...oldSpecialRights, ...newSpecialRights]
          });
          await ctx.call('permissions-mapper.addPermissionsFromSpecialRights', {
            podWebId: webId,
            appUri,
            specialRightsUris: newSpecialRights
          });
        }

        if (this.broker.cacher) {
          await ctx.call('webacl.cache.invalidateAllUserRightsOnPod', { webId: appUri, podWebId: webId });
        }

        const app = await ctx.call('ldp.remote.getNetwork', { resourceUri: appUri });
        if (app.inbox) {
          await ctx.call('activitypub.outbox.post', {
            collectionUri: urlJoin(webId, 'outbox'),
            '@type': ACTIVITY_TYPES.UPDATE,
            object: getId(appRegistration),
            to: appUri
          });
        }

        return getId(appRegistration);
      }
    },

    remove: {
      async handler(ctx) {
        const { appUri } = ctx.params;

        const webId = await this.actAsPod(ctx);

        const app = await ctx.call('applications.get', { appUri, webId });
        const appRegistration = await ctx.call('app-registrations.getForAgent', { agentUri: appUri, podWebId: webId });

        if (appRegistration) {
          // Immediately delete existing webhooks channels to avoid permissions errors later
          await ctx.call('solid-notifications.provider.webhook.deleteAppChannels', { appUri, webId });

          // This will also delete the authorizations and grants linked to the agent
          await ctx.call('app-registrations.delete', { resourceUri: getId(appRegistration), webId });

          await ctx.call('permissions-mapper.removePermissionsFromSpecialRights', {
            podWebId: webId,
            appUri,
            specialRightsUris: appRegistration['apods:hasSpecialRights']
          });

          // If the app is an ActivityPub actor, send notification
          if (app.inbox) {
            await ctx.call('activitypub.outbox.post', {
              collectionUri: urlJoin(webId, 'outbox'),
              type: ACTIVITY_TYPES.DELETE,
              object: appRegistration.id || appRegistration['@id'],
              to: appUri
            });
          }

          if (this.broker.cacher) {
            // Invalidate all rights of the application on the Pod as they may now be completely different
            await ctx.call('webacl.cache.invalidateAllUserRightsOnPod', { webId: appUri, podWebId: webId });
          }
        }
      }
    },

    getForAgent: {
      async handler(ctx) {
        const { agent } = ctx.params;
        const webId = await this.actAsPod(ctx);
        return await ctx.call('app-registrations.getForAgent', { agentUri: agent, podWebId: webId });
      }
    },

    // True if a required group was added, or if a need or special right granted to the app is not asked anymore.
    // The optional needs which were not granted have no effect, as they are granted on demand.
    hasChangedNeeds: {
      params: {
        appUri: { type: 'string' },
        webId: { type: 'string' },
        previousGroups: { type: 'array', items: 'string', optional: true }
      },
      async handler(ctx) {
        const { appUri, webId, previousGroups = [] } = ctx.params;
        const accessNeedGroups = await ctx.call('applications.getAccessNeedGroups', { appUri });

        if (accessNeedGroups.some((group: any) => isRequired(group) && !previousGroups.includes(getId(group))))
          return true;

        const accessNeeds = accessNeedGroups.flatMap((group: any) => arrayOf(group['interop:hasAccessNeed']));
        const authorizations = await ctx.call('access-authorizations.listByGrantee', { grantee: appUri, webId });
        if (
          authorizations.some(
            (a: any) => a['interop:satisfiesAccessNeed'] && !accessNeeds.includes(a['interop:satisfiesAccessNeed'])
          )
        )
          return true;

        const specialRights = accessNeedGroups.flatMap((group: any) => arrayOf(group['apods:hasSpecialRights']));
        const appRegistration = await ctx.call('app-registrations.getForAgent', { agentUri: appUri, podWebId: webId });
        return arrayOf(appRegistration?.['apods:hasSpecialRights']).some(right => !specialRights.includes(right));
      }
    },

    // True if the user became member of a group targeted by the app, which has not been given access yet
    hasMissingGroupAccess: {
      params: {
        appUri: { type: 'string' },
        webId: { type: 'string' }
      },
      async handler(ctx) {
        const { appUri, webId } = ctx.params;
        const { groupStorages } = await this.getApplicableGroups(ctx, appUri, webId, [webId], webId);
        for (const { storage, accessNeedGroups } of groupStorages) {
          const { accessNeeds } = await ctx.call('applications.getRequirements', { appUri, accessNeedGroups });
          if ((await this.findMissingGroupNeeds(ctx, appUri, webId, storage, accessNeeds)).length > 0) return true;
        }
        return false;
      }
    }
  },
  methods: {
    /**
     * The access need groups which apply to the Pod of webId, and the group storages on which the app gets access.
     * A group with an `interop:targetStorage` only applies to this storage, and is accepted by the group for its members.
     * The others are for the Pod of the user (or of the group, if no group targets a storage).
     */
    async getApplicableGroups(ctx, appUri: string, webId: string, storages: string[] | undefined, callerWebId: string) {
      // The meta of the calls below is merged in the context
      const { webId: metaWebId, dataset } = ctx.meta;
      try {
        return await this.findApplicableGroups(ctx, appUri, webId, storages, callerWebId);
      } finally {
        ctx.meta.webId = metaWebId;
        ctx.meta.dataset = dataset;
      }
    },

    async findApplicableGroups(
      ctx,
      appUri: string,
      webId: string,
      storages: string[] | undefined,
      callerWebId: string
    ) {
      const accessNeedGroups = await ctx.call('applications.getAccessNeedGroups', { appUri });

      if (!accessNeedGroups.some((group: any) => group['interop:targetStorage'])) {
        // The storages are given by the app. By default, the Pod of the user.
        storages = storages ? arrayOf(storages) : [webId];
        if (webId !== callerWebId && storages!.some(storage => storage !== webId)) {
          throw new MoleculerError(
            'An app registered for a group cannot get access to other storages',
            400,
            'BAD_REQUEST'
          );
        }
        const groupStorages = [];
        for (const storage of storages!.filter(storage => storage !== webId)) {
          await this.checkGroupStorage(ctx, appUri, webId, storage);
          groupStorages.push({ storage, accessNeedGroups });
        }
        return { ownGroups: storages!.includes(webId) ? accessNeedGroups : [], groupStorages };
      }

      const account = await ctx.call('auth.account.findByWebId', { webId });
      const ownStorage = await this.getStorageUri(ctx, webId);
      const ownGroups = accessNeedGroups.filter((group: any) =>
        group['interop:targetStorage'] ? group['interop:targetStorage'] === ownStorage : !account.group
      );

      const groupStorages = [];
      const targets = new Set(
        accessNeedGroups
          .map((group: any) => group['interop:targetStorage'])
          .filter((t: string) => t && t !== ownStorage)
      );
      if (!account.group && targets.size > 0) {
        for (const groupWebId of await this.findGroupsByStorage(ctx, targets)) {
          const storageUri = await this.getStorageUri(ctx, groupWebId);
          try {
            await this.checkGroupStorage(ctx, appUri, webId, groupWebId);
          } catch (e: any) {
            if (e.code !== 403) throw e;
            this.logger.info(`No access given to ${appUri} on ${groupWebId}: ${e.message}`);
            continue;
          }
          groupStorages.push({
            storage: groupWebId,
            accessNeedGroups: accessNeedGroups.filter((group: any) => group['interop:targetStorage'] === storageUri)
          });
        }
      }
      return { ownGroups, groupStorages };
    },

    // The needs with `interop:singleInstance` are given access to the resource chosen by the user
    async authorizeNeeds(ctx, appUri: string, webId: string, accessNeedsUris: string[], selectedResources: any = {}) {
      const otherNeedsUris = [];
      for (const accessNeedUri of arrayOf(accessNeedsUris)) {
        const accessNeed = await ctx.call('ldp.remote.get', { resourceUri: accessNeedUri });
        if (isTrue(accessNeed['interop:singleInstance'])) {
          await this.authorizeSingleInstance(ctx, appUri, webId, accessNeed, selectedResources[accessNeedUri]);
        } else {
          otherNeedsUris.push(accessNeedUri);
        }
      }

      await ctx.call('access-authorizations.generateFromAccessNeeds', {
        accessNeedsUris: otherNeedsUris,
        podWebId: webId,
        grantee: appUri
      });
    },

    async authorizeSingleInstance(ctx, appUri: string, webId: string, accessNeed: any, resourceUri?: string) {
      const accessNeedUri = getId(accessNeed);
      const shapeTreeUri = accessNeed['interop:registeredShapeTree'];

      if (!resourceUri) throw new MoleculerError(`A resource must be chosen for ${accessNeedUri}`, 400, 'BAD REQUEST');
      // The data registration of the cached resources of contacts is also the one of the user
      if (!resourceUri.startsWith(`${webId}/`))
        throw new MoleculerError(`${resourceUri} is not a resource of the user`, 403, 'FORBIDDEN');
      const dataRegistration = await ctx.call('data-registrations.getByResourceUri', { resourceUri, webId });
      if (dataRegistration['interop:registeredShapeTree'] !== shapeTreeUri)
        throw new MoleculerError(`${resourceUri} does not match the shape tree ${shapeTreeUri}`, 400, 'BAD REQUEST');

      const resource = {
        type: 'interop:AccessAuthorization',
        'interop:dataOwner': webId,
        'interop:grantedBy': webId,
        'interop:grantee': appUri,
        'interop:granteeType': 'interop:Application',
        'interop:registeredShapeTree': shapeTreeUri,
        'interop:hasDataRegistration': getId(dataRegistration),
        'interop:hasDataInstance': resourceUri,
        'interop:accessMode': accessNeed['interop:accessMode'],
        'interop:creatorAccessMode': accessNeed['interop:creatorAccessMode'],
        'interop:scopeOfAuthorization': 'interop:SelectedFromRegistry',
        'interop:satisfiesAccessNeed': accessNeedUri
      };

      // The resource is shared by the user, so it may be used beyond the app
      const targets = arrayOf(accessNeed['interop:shareWith']).map(t => (typeof t === 'string' ? t : getId(t)));
      const groupWebIds: string[] = [];
      for (const target of targets.filter(t => !getPublicAgentClass(t))) {
        groupWebIds.push(
          await this.withMeta(ctx, async () => {
            const [groupWebId] = await this.findGroupsByStorage(ctx, new Set([target]));
            if (!groupWebId) throw new MoleculerError(`No group found with the storage ${target}`, 400, 'BAD REQUEST');
            await this.checkGroupStorage(ctx, appUri, webId, groupWebId);
            return groupWebId;
          })
        );
      }

      // The resource is as public as the data of this type in the groups
      const publicTargets = targets.filter(t => getPublicAgentClass(t)).map(expandPublicGrantee);
      for (const groupWebId of groupWebIds) {
        if (!publicTargets.includes(FOAF_AGENT) && (await this.isPublicInGroup(ctx, groupWebId, shapeTreeUri)))
          publicTargets.push(FOAF_AGENT);
      }

      const existing = await ctx.call('access-authorizations.getByAccessNeed', { accessNeedUri, podWebId: webId });
      if (!existing) {
        await ctx.call('access-authorizations.post', { resource, contentType: MIME_TYPES.JSON, webId });
      } else if (!arraysEqual(arrayOf(existing['interop:hasDataInstance']), [resourceUri])) {
        await ctx.call('access-authorizations.put', {
          resource: { ...resource, id: getId(existing) },
          contentType: MIME_TYPES.JSON,
          webId
        });
      }

      for (const grantee of publicTargets) {
        await ctx.call('access-authorizations.addForSingleResource', {
          resourceUri,
          grantee,
          accessModes: ['acl:Read'],
          webId
        });
      }
      for (const groupWebId of groupWebIds) {
        // Like any personal data shared with a group, the members may read it but not share it further
        await ctx.call('access-authorizations.addForSingleResource', {
          resourceUri,
          grantee: groupWebId,
          accessModes: ['acl:Read'],
          delegationAllowed: true,
          delegationLimit: 1,
          webId
        });
      }

      // The resource chosen before is not shared with the groups anymore, which removes it from their cache.
      // It stays public, as it may have been public before.
      const previousUris: string[] = arrayOf(existing?.['interop:hasDataInstance']).filter(uri => uri !== resourceUri);
      for (const previousUri of previousUris) {
        for (const groupWebId of groupWebIds) {
          await ctx.call('access-authorizations.removeForSingleResource', {
            resourceUri: previousUri,
            grantee: groupWebId,
            webId
          });
        }
      }
    },

    async isPublicInGroup(ctx, groupWebId: string, shapeTreeUri: string) {
      return this.withMeta(ctx, async () => {
        const groupAccount = await ctx.call('auth.account.findByWebId', { webId: groupWebId });
        const authorizations = await ctx.call(
          'access-authorizations.listForShapeTree',
          { shapeTreeUri, webId: groupWebId },
          { meta: { dataset: groupAccount.username } }
        );
        return authorizations.some(
          (authorization: any) =>
            expandPublicGrantee(authorization['interop:grantee']) === FOAF_AGENT &&
            arrayOf(authorization['interop:accessMode']).some(mode => READ_MODES.includes(mode))
        );
      });
    },

    // The meta passed to the calls is merged in the context
    async withMeta(ctx, fn: () => Promise<any>) {
      const { webId, dataset } = ctx.meta;
      try {
        return await fn();
      } finally {
        ctx.meta.webId = webId;
        ctx.meta.dataset = dataset;
      }
    },

    // Only the needs and special rights of the given groups may be accepted
    filterAccepted(accessNeedGroups: any[], acceptedAccessNeeds: string[] = [], acceptedSpecialRights: string[] = []) {
      const accessNeeds = accessNeedGroups.flatMap(group => arrayOf(group['interop:hasAccessNeed']));
      const specialRights = accessNeedGroups.flatMap(group => arrayOf(group['apods:hasSpecialRights']));
      return {
        acceptedAccessNeeds: arrayOf(acceptedAccessNeeds).filter(uri => accessNeeds.includes(uri)),
        acceptedSpecialRights: arrayOf(acceptedSpecialRights).filter(uri => specialRights.includes(uri))
      };
    },

    async getStorageUri(ctx, webId: string) {
      const actor = await ctx.call(
        'ldp.resource.get',
        { resourceUri: webId, accept: MIME_TYPES.JSON, webId: 'system' },
        { meta: { dataset: getDatasetFromUri(webId) } }
      );
      return actor['pim:storage'];
    },

    // Groups of other servers are not supported yet
    async findGroupsByStorage(ctx, storagesUris: Set<string>) {
      // The accounts adapter cannot filter on a boolean
      const accounts = (await ctx.call('auth.account.find', {})).filter((account: any) => account.group);
      const groups = [];
      for (const { webId } of accounts) {
        if (storagesUris.has(await this.getStorageUri(ctx, webId))) groups.push(webId);
      }
      return groups;
    },

    // The groups on which the app was given access by the user
    async getRegisteredGroupStorages(ctx, appUri: string, webId: string) {
      const authorizations = await ctx.call('access-authorizations.listByGrantee', { grantee: appUri, webId });
      return [
        ...new Set(
          authorizations
            .filter((a: any) => a['interop:scopeOfAuthorization'] === 'interop:AllFromRegistry')
            .map((a: any) => a['interop:dataOwner'])
            .filter((dataOwner: string) => dataOwner !== webId)
        )
      ];
    },

    // The app must be registered on the group, and the user must be one of its members
    async checkGroupStorage(ctx, appUri, webId, storage) {
      const groupAccount = await ctx.call('auth.account.findByWebId', { webId: storage });
      if (!groupAccount?.group) throw new MoleculerError(`${storage} is not a group`, 400, 'BAD_REQUEST');

      const meta = { dataset: groupAccount.username };
      if (!(await ctx.call('app-registrations.getForAgent', { agentUri: appUri, podWebId: storage }, { meta }))) {
        throw new MoleculerError(`The application is not registered on ${storage}`, 403, 'FORBIDDEN');
      }
      const roles = await ctx.call(
        'role-registrations.listForAgent',
        { groupWebId: storage, agentUri: webId },
        { meta }
      );
      if (roles.length === 0) throw new MoleculerError(`You are not a member of ${storage}`, 403, 'FORBIDDEN');
    },

    async findMissingGroupNeeds(ctx, appUri, webId, storage, accessNeeds) {
      const existing = await ctx.call('access-authorizations.listByGrantee', { grantee: appUri, webId });
      const missing = [];
      for (const accessNeedUri of accessNeeds) {
        if (
          existing.some(
            (a: any) => a['interop:satisfiesAccessNeed'] === accessNeedUri && a['interop:dataOwner'] === storage
          )
        )
          continue;
        const accessNeed = await ctx.call('ldp.remote.get', { resourceUri: accessNeedUri });
        const dataRegistrationUri = await ctx.call('data-registrations.getByShapeTree', {
          shapeTreeUri: accessNeed['interop:registeredShapeTree'],
          podWebId: storage
        });
        // The group doesn't have this type of data
        if (!dataRegistrationUri) continue;
        missing.push({ accessNeedUri, accessNeed, dataRegistrationUri });
      }
      return missing;
    },

    // Authorize the app to access the data registrations of the group, with the rights of the user
    async authorizeGroupStorage(ctx, appUri, webId, storage, accessNeeds) {
      const missing = await this.findMissingGroupNeeds(ctx, appUri, webId, storage, accessNeeds);
      for (const { accessNeedUri, accessNeed, dataRegistrationUri } of missing) {
        await ctx.call('access-authorizations.post', {
          resource: {
            type: 'interop:AccessAuthorization',
            'interop:dataOwner': storage,
            'interop:grantedBy': webId,
            'interop:grantee': appUri,
            'interop:granteeType': 'interop:Application',
            'interop:registeredShapeTree': accessNeed['interop:registeredShapeTree'],
            'interop:hasDataRegistration': dataRegistrationUri,
            'interop:accessMode': accessNeed['interop:accessMode'],
            'interop:creatorAccessMode': accessNeed['interop:creatorAccessMode'],
            'interop:scopeOfAuthorization': 'interop:AllFromRegistry',
            'interop:satisfiesAccessNeed': accessNeedUri
          },
          contentType: MIME_TYPES.JSON
        });
      }
    },

    // Members of a group with the ManageAccess right may manage its apps, on behalf of the group
    async actAsPod(ctx) {
      const podWebId = ctx.params.podWebId || ctx.params.podOwner || ctx.meta.webId;
      const account = await ctx.call('auth.account.findByWebId', { webId: podWebId });
      if (!account) throw new MoleculerError('Unknown pod owner', 404, 'NOT_FOUND');

      if (podWebId !== ctx.meta.webId) {
        const hasRight =
          account.group &&
          (await ctx.call(
            'role-registrations.hasSpecialRight',
            { groupWebId: podWebId, agentUri: ctx.meta.webId, right: 'interop:ManageAccess' },
            { meta: { dataset: account.username } }
          ));
        if (!hasRight)
          throw new MoleculerError('You need the interop:ManageAccess right on this group', 403, 'FORBIDDEN');
        ctx.meta.webId = podWebId;
      }

      ctx.meta.dataset = account.username;
      return podWebId;
    }
  }
} satisfies ServiceSchema;

export default RegistrationEndpointSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [RegistrationEndpointSchema.name]: typeof RegistrationEndpointSchema;
    }
  }
}
