import { ControlledContainerMixin, arrayOf, getId, getDatasetFromUri } from '@semapps/ldp';
import { ACTIVITY_TYPES } from '@semapps/activitypub';
import ImmutableContainerMixin from '../../../mixins/immutable-container-mixin.ts';
import AccessGrantsMixin from '../../../mixins/access-grants.ts';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'mole... Remove this comment to see the full error message
import QueueService from 'moleculer-bull';
import { ServiceSchema } from 'moleculer';
import * as CONFIG from '../../../config/config.ts';
import { arraysEqual, intersectModes } from '../../../utils.ts';
import { getScopeOfGrant } from './access-grants.ts';

const scopeAllJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 60000 },
  // Bull 3 only accepts a boolean or a number here
  removeOnComplete: 10000,
  removeOnFail: 10000
};

// The replaced grant of the original grant must not be kept: it may not exist anymore
// The links to the role must not be kept either, or the delegated grant would give no WAC rights
// The grants giving the most rights first
const byRights = (a: any, b: any) =>
  Number(`${b['interop:delegationAllowed']}` === 'true') - Number(`${a['interop:delegationAllowed']}` === 'true') ||
  arrayOf(b['interop:accessMode']).length - arrayOf(a['interop:accessMode']).length;

// An authorization on all the data of a registration is first satisfied by a grant on all of it
const byScopeAndRights = (a: any, b: any) =>
  Number(b['interop:scopeOfGrant'] === 'interop:AllFromRegistry') -
    Number(a['interop:scopeOfGrant'] === 'interop:AllFromRegistry') || byRights(a, b);

const copyGrant = (grant: any) => {
  const {
    id,
    'interop:replaces': replaces,
    'interop:derivedFromRoleRegistration': derivedFromRoleRegistration,
    'dc:created': created,
    'dc:modified': modified,
    'dc:creator': creator,
    ...properties
  } = grant;
  return properties;
};

const DelegatedAccessGrantsSchema = {
  name: 'delegated-access-grants' as const,
  mixins: CONFIG.QUEUE_SERVICE_URL
    ? [ImmutableContainerMixin, ControlledContainerMixin, AccessGrantsMixin, QueueService(CONFIG.QUEUE_SERVICE_URL)]
    : [ImmutableContainerMixin, ControlledContainerMixin, AccessGrantsMixin],
  settings: {
    acceptedTypes: ['interop:DelegatedAccessGrant'],
    excludeFromMirror: true,
    activateTombstones: false,
    typeIndex: 'private'
  },
  actions: {
    remoteIssue: {
      // Issue a delegated grant on the data owner's storage
      // Also store a local copy and add it to the agent registration (unless skipAgentRegistration is true)
      async handler(ctx) {
        let { delegatedGrant, skipAgentRegistration = false } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId || 'anon';
        let delegatedGrantUri;

        const dataOwnerUri = delegatedGrant['interop:dataOwner'];
        const baseUrl = await ctx.call('ldp.getBaseUrl');

        // If user is on same server, call endpoint directly
        if (dataOwnerUri.startsWith(baseUrl)) {
          // Change dataset but keep it in memory to restore it
          const oldDataset = ctx.meta.dataset;
          ctx.meta.dataset = getDatasetFromUri(dataOwnerUri);

          delegatedGrantUri = await ctx.call('delegation-endpoint.issue', { delegatedGrant, webId });

          ctx.meta.dataset = oldDataset;
        } else {
          const dataOwner = await ctx.call('activitypub.actor.get', { actorUri: dataOwnerUri });

          if (!dataOwner['interop:hasAuthorizationAgent'])
            throw new Error(`Data owner ${dataOwnerUri} has no authorization agent`);

          const authorizationAgent = await ctx.call('authorization-agent.get', {
            resourceUri: dataOwner['interop:hasAuthorizationAgent']
          });

          if (!authorizationAgent['interop:hasDelegationIssuanceEndpoint'])
            throw new Error(`Data owner ${dataOwnerUri} has no delegation issuance endpoint`);

          const response = await ctx.call('signature.proxy.query', {
            url: authorizationAgent['interop:hasDelegationIssuanceEndpoint'],
            method: 'POST',
            headers: {
              'Content-Type': 'application/ld+json'
            },
            body: JSON.stringify(delegatedGrant),
            actorUri: webId
          });

          if (response.status === 201) {
            delegatedGrantUri = response.headers.get('Location');
          } else {
            throw new Error(
              `Could not fetch ${authorizationAgent['interop:hasDelegationIssuanceEndpoint']}. Response code: ${response.status}`
            );
          }
        }

        // Now the delegated grant has been created and validated, store it locally
        delegatedGrant = await ctx.call('ldp.remote.store', { resourceUri: delegatedGrantUri, webId });
        await this.actions.attach({ resourceUri: delegatedGrantUri, webId }, { parentCtx: ctx });

        // Attach it to the agent registration
        if (!skipAgentRegistration) {
          if (delegatedGrant['interop:granteeType'] === 'interop:Application') {
            await ctx.call('app-registrations.addGrant', { grant: delegatedGrant });
          } else {
            await ctx.call('social-agent-registrations.addGrant', { grant: delegatedGrant });
          }
        }

        return delegatedGrantUri;
      }
    },

    remoteDelete: {
      // Delete a delegated grant on the data owner's storage
      // Also delete the local copy and remove it from the agent registration (unless skipAgentRegistration is true)
      async handler(ctx) {
        const { delegatedGrant, skipAgentRegistration = false } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId || 'anon';

        const delegatedGrantUri = getId(delegatedGrant);
        const dataOwnerUri = delegatedGrant['interop:dataOwner'];
        const baseUrl = await ctx.call('ldp.getBaseUrl');

        // If user is on same server, delete directly
        if (dataOwnerUri.startsWith(baseUrl)) {
          // Change dataset but keep it in memory to restore it
          const oldDataset = ctx.meta.dataset;
          ctx.meta.dataset = getDatasetFromUri(dataOwnerUri);

          try {
            await this.actions.delete({ resourceUri: delegatedGrantUri, webId: dataOwnerUri }, { parentCtx: ctx });
          } catch (e) {
            this.logger.warn(`Could not delete delegated grant ${delegatedGrantUri}. Deleting local cache anyway.`);
          }

          ctx.meta.dataset = oldDataset;
        } else {
          const response = await ctx.call('signature.proxy.query', {
            url: delegatedGrantUri,
            method: 'DELETE',
            actorUri: webId
          });

          if (response.status !== 204) {
            this.logger.warn(`Could not delete delegated grant ${delegatedGrantUri}. Deleting local cache anyway.`);
          }
        }

        // Now the delegated access grant has been deleted, delete the local cache
        await ctx.call('ldp.remote.delete', { resourceUri: delegatedGrantUri, webId });
        await this.actions.detach({ resourceUri: delegatedGrantUri, webId }, { parentCtx: ctx });

        // Detach it from the agent registration
        if (!skipAgentRegistration) {
          if (delegatedGrant['interop:granteeType'] === 'interop:Application') {
            await ctx.call('app-registrations.removeGrant', { grant: delegatedGrant });
          } else {
            await ctx.call('social-agent-registrations.removeGrant', { grant: delegatedGrant });
          }
        }

        if (delegatedGrant['interop:granteeType'] === 'interop:SocialAgent') {
          const grantedBy = delegatedGrant['interop:grantedBy'];
          const outboxUri = await ctx.call('activitypub.actor.getCollectionUri', {
            actorUri: grantedBy,
            predicate: 'outbox'
          });
          await ctx.call(
            'activitypub.outbox.post',
            {
              collectionUri: outboxUri,
              type: ACTIVITY_TYPES.DELETE,
              object: delegatedGrantUri,
              to: delegatedGrant['interop:grantee'],
              transient: true
            },
            { meta: { webId: grantedBy } }
          );
        }
      }
    },

    generateFromAllScopeAllAuthorizations: {
      // Generate the delegated access grants from all access authorizations with `interop:All` scope
      async handler(ctx) {
        const { grant, podWebId } = ctx.params;

        const authorizations = await ctx.call('access-authorizations.listScopeAll', {
          podWebId,
          shapeTreeUri: grant['interop:registeredShapeTree']
        });

        const bestGrant = authorizations.length > 0 ? await this.getBestGrant(ctx, grant, podWebId) : grant;
        for (const authorization of authorizations) {
          // Data shared with the pod owner is only delegated to applications, not to the social agents with whom we shared this type
          if (authorization['interop:granteeType'] !== 'interop:Application') continue;
          await ctx.call('delegated-access-grants.generateFromSingleScopeAllAuthorization', {
            authorization,
            grant: bestGrant
          });
        }

        // Applications registered by a member for the data registration of a group
        const registryAuthorizations = await ctx.call('access-authorizations.listScopeAllFromRegistry', {
          podWebId,
          dataRegistrationUri: grant['interop:hasDataRegistration']
        });
        // The delegated grant is regenerated if another grant of the member is now better
        for (const authorization of registryAuthorizations) {
          await this.actions.generateFromAuthorization({ authorization, webId: podWebId }, { parentCtx: ctx });
        }
      }
    },

    generateFromSingleScopeAllAuthorization: {
      // Generate a delegated access grant from a single access authorization with `interop:All` scope
      // If a delegated grant already exist but is linked to a different grant, it will be deleted
      // Pass delegatedGrants (the result of listByScopeAllAuthorization) to avoid listing them again
      // Return the URIs of the issued delegated grants and the deleted delegated grants
      async handler(ctx) {
        const { authorization, grant, skipAgentRegistration = false } = ctx.params;
        const issued: string[] = [];
        const deleted: any[] = [];

        if (authorization['interop:scopeOfAuthorization'] !== 'interop:All') {
          throw new Error(
            `The scope of access authorization ${authorization.id} must be 'interop:All' (Received: ${authorization['interop:scopeOfAuthorization']})`
          );
        }

        if (authorization['interop:registeredShapeTree'] !== grant['interop:registeredShapeTree']) {
          throw new Error(
            `The shape tree of the access authorization (${authorization['interop:registeredShapeTree']}) is not the same as the one of the access grant (${grant['interop:registeredShapeTree']})`
          );
        }

        // Get all delegated grants generated from this authorization
        const delegatedGrants =
          ctx.params.delegatedGrants ||
          (await ctx.call('delegated-access-grants.listByScopeAllAuthorization', { authorization }));

        // Find if a delegated grant already exist for this social agent
        const delegatedGrant = delegatedGrants.find(
          (ddg: any) => ddg['interop:dataOwner'] === grant['interop:dataOwner']
        );

        const newDelegatedGrant = {
          ...copyGrant(grant),
          type: 'interop:DelegatedAccessGrant',
          'interop:grantee': authorization['interop:grantee'],
          'interop:granteeType': authorization['interop:granteeType'],
          'interop:grantedBy': authorization['interop:grantedBy'],
          'interop:satisfiesAccessNeed': authorization['interop:satisfiesAccessNeed'],
          'interop:delegationOfGrant': getId(grant)
        };

        if (delegatedGrant) {
          if (delegatedGrant['interop:delegationOfGrant'] === grant.id) {
            this.logger.info(`Access grant ${grant.id} has not changed, skipping generation of delegated grant...`);
          } else {
            this.logger.info(`Access grant ${grant.id} has been updated, regenerating the delegated grant...`);

            await this.actions.remoteDelete({ delegatedGrant, skipAgentRegistration }, { parentCtx: ctx });
            deleted.push(delegatedGrant);

            // The new grant may come from another role, with other access modes
            issued.push(
              await this.actions.remoteIssue(
                { delegatedGrant: newDelegatedGrant, skipAgentRegistration },
                { parentCtx: ctx }
              )
            );
          }
        } else {
          this.logger.info(`Access grant ${grant.id} has no associated delegated access grant, generating...`);

          issued.push(
            await this.actions.remoteIssue(
              { delegatedGrant: newDelegatedGrant, skipAgentRegistration },
              { parentCtx: ctx }
            )
          );
        }

        // The authorization may have been deleted meanwhile (e.g. the app was removed), after its delegated grants were listed
        if (
          issued.length > 0 &&
          !(await ctx.call('ldp.resource.exist', { resourceUri: getId(authorization), webId: 'system' }))
        ) {
          for (const uri of issued) {
            await this.actions.remoteDelete(
              {
                delegatedGrant: { id: uri, 'interop:dataOwner': grant['interop:dataOwner'] },
                skipAgentRegistration: true
              },
              { parentCtx: ctx }
            );
          }
          return { issued: [], deleted };
        }

        return { issued, deleted };
      }
    },

    generateFromScopeAllAuthorization: {
      // Generate the delegated access grants of all the grants shared with the pod owner that match a new
      // access authorization with `interop:All` scope. The existing delegated grants are listed only once, and
      // the agent registration of the grantee is updated only once at the end.
      async handler(ctx) {
        const { authorization } = ctx.params;
        const dataOwner = authorization['interop:dataOwner'];

        const grants = (await ctx.call('social-agent-registrations.getSharedGrants', { podWebId: dataOwner })).filter(
          (grant: any) => grant['interop:registeredShapeTree'] === authorization['interop:registeredShapeTree']
        );
        if (grants.length === 0) return;

        const delegatedGrants = await this.actions.listByScopeAllAuthorization({ authorization }, { parentCtx: ctx });
        const issued: string[] = [];
        const deleted: any[] = [];

        for (const grant of grants) {
          // Don't let a grant shared from another server (whose delegation isn't supported yet) prevent the
          // other delegated grants from being generated: the access is still given by the WAC groups
          try {
            const result = await this.actions.generateFromSingleScopeAllAuthorization(
              { authorization, grant, delegatedGrants, skipAgentRegistration: true },
              { parentCtx: ctx }
            );
            issued.push(...result.issued);
            deleted.push(...result.deleted);
          } catch (e) {
            this.logger.warn(
              // @ts-expect-error TS(18046): 'e' is of type 'unknown'.
              `Unable to generate a delegated grant of ${getId(grant)} for ${authorization['interop:grantee']}. Error: ${e.message}`
            );
          }
        }

        await this.updateAgentRegistration(ctx, authorization, issued, deleted);

        this.logger.info(
          `Generated ${issued.length} delegated grant(s) of ${dataOwner} for ${authorization['interop:grantee']}`
        );
      }
    },

    deleteFromScopeAllAuthorization: {
      // Delete the delegated access grants generated automatically from a deleted `interop:All` access authorization
      async handler(ctx) {
        const { authorization } = ctx.params;

        const delegatedGrants = await this.actions.listByScopeAllAuthorization({ authorization }, { parentCtx: ctx });

        for (const delegatedGrant of delegatedGrants) {
          await this.actions.remoteDelete(
            { delegatedGrant, webId: authorization['interop:grantedBy'], skipAgentRegistration: true },
            { parentCtx: ctx }
          );
        }

        await this.updateAgentRegistration(ctx, authorization, [], delegatedGrants);
      }
    },

    queueScopeAllAuthorization: {
      // Generate or delete the delegated grants of an `interop:All` access authorization in a background job,
      // as it may take several minutes for a pod owner with many contacts
      async handler(ctx) {
        const { authorization, operation } = ctx.params;

        if (this.createJob) {
          // A single queue, so that the jobs of an authorization deleted then re-created are processed in order
          await this.createJob('scopeAllAuthorization', operation, { authorization, operation }, scopeAllJobOptions);
        } else {
          await this.processScopeAllAuthorization({ authorization, operation });
        }
      }
    },

    generateFromAuthorization: {
      async handler(ctx) {
        const { authorization } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId;
        // Authorization given by a member to an application, for the data registration of a group
        // The grant received through the member's roles doesn't satisfy the application's access need
        const isFromRegistry = authorization['interop:scopeOfAuthorization'] === 'interop:AllFromRegistry';

        // Find original grant (it should be stored in the user's local cache)
        const grantsContainer = await ctx.call('access-grants.list', {
          filters: {
            ...(!isFromRegistry && {
              'http://www.w3.org/ns/solid/interop#satisfiesAccessNeed': authorization['interop:satisfiesAccessNeed']
            }),
            'http://www.w3.org/ns/solid/interop#dataOwner': authorization['interop:dataOwner'],
            'http://www.w3.org/ns/solid/interop#hasDataRegistration': authorization['interop:hasDataRegistration']
          },
          webId
        });
        // Several grants may have been received for the same registration
        const grants = arrayOf(grantsContainer['ldp:contains']);
        const includes = (a: any, b: any) => arrayOf(b).every(item => arrayOf(a).includes(item));
        // With several roles, a member gets several grants: the app gets the one giving the most rights
        if (isFromRegistry) grants.sort(byScopeAndRights);
        const grant =
          grants.find(
            (g: any) =>
              (authorization['interop:scopeOfAuthorization'] === 'interop:SelectedFromRegistry'
                ? includes(g['interop:hasDataInstance'], authorization['interop:hasDataInstance'])
                : g['interop:scopeOfGrant'] === getScopeOfGrant(authorization)) &&
              includes(g['interop:accessMode'], authorization['interop:accessMode'])
          ) || grants[0];
        if (!grant) {
          // The member may receive the grant later, when a role is given access to this data
          if (isFromRegistry) return undefined;
          throw new Error(`Could not find grant generated from authorization ${getId(authorization)}`);
        }

        if (isFromRegistry) {
          const container = await this.actions.list(
            {
              filters: {
                'http://www.w3.org/ns/solid/interop#grantee': authorization['interop:grantee'],
                'http://www.w3.org/ns/solid/interop#dataOwner': authorization['interop:dataOwner'],
                'http://www.w3.org/ns/solid/interop#hasDataRegistration': authorization['interop:hasDataRegistration']
              },
              webId
            },
            { parentCtx: ctx }
          );
          const existing = arrayOf(container['ldp:contains']).filter(
            (delegatedGrant: any) => delegatedGrant['interop:scopeOfGrant'] === 'interop:AllFromRegistry'
          );
          if (existing.length === 1 && existing[0]['interop:delegationOfGrant'] === getId(grant)) {
            return getId(existing[0]);
          }
          for (const delegatedGrant of existing) {
            await this.actions.remoteDelete({ delegatedGrant, webId }, { parentCtx: ctx });
          }
        }

        const delegationAllowed =
          grant['interop:delegationAllowed'] &&
          (grant['interop:delegationLimit'] === undefined || grant['interop:delegationLimit'] > 1);

        const accessModes = isFromRegistry
          ? intersectModes(arrayOf(authorization['interop:accessMode']), arrayOf(grant['interop:accessMode']))
          : authorization['interop:accessMode'];
        // An app authorized to modify all the data may also modify what the user created
        const creatorAccessModes = isFromRegistry
          ? intersectModes(
              [...arrayOf(authorization['interop:accessMode']), ...arrayOf(authorization['interop:creatorAccessMode'])],
              [...arrayOf(grant['interop:accessMode']), ...arrayOf(grant['interop:creatorAccessMode'])]
            ).filter(mode => !accessModes.includes(mode))
          : authorization['interop:creatorAccessMode'];

        const delegateGrantUri = await this.actions.remoteIssue(
          {
            delegatedGrant: {
              ...copyGrant(grant),
              type: 'interop:DelegatedAccessGrant',
              'interop:grantee': authorization['interop:grantee'],
              'interop:granteeType': authorization['interop:granteeType'],
              'interop:grantedBy': webId,
              'interop:delegationOfGrant': getId(grant),
              // Only delegate what is authorized, which may be less than what the original grant gives
              ...(authorization['interop:scopeOfAuthorization'] === 'interop:SelectedFromRegistry' && {
                'interop:scopeOfGrant': 'interop:SelectedFromRegistry',
                'interop:hasDataInstance': authorization['interop:hasDataInstance']
              }),
              'interop:accessMode': accessModes,
              'interop:creatorAccessMode': creatorAccessModes,
              'interop:derivedFromRoleRegistration': authorization['interop:derivedFromRoleRegistration'],
              'interop:delegationAllowed': delegationAllowed ? true : undefined,
              'interop:delegationLimit':
                delegationAllowed && grant['interop:delegationLimit'] ? grant['interop:delegationLimit'] - 1 : undefined
            }
          },
          { parentCtx: ctx }
        );

        // Notify the grantee of the delegated grant, so that they may put it in cache
        const outboxUri = await ctx.call('activitypub.actor.getCollectionUri', {
          actorUri: webId,
          predicate: 'outbox'
        });
        await ctx.call('activitypub.outbox.post', {
          collectionUri: outboxUri,
          type: ACTIVITY_TYPES.CREATE,
          object: delegateGrantUri,
          to: authorization['interop:grantee'],
          transient: true
        });

        return delegateGrantUri;
      }
    },

    deleteByGrant: {
      // Delete all delegated access grants linked with a access grant
      async handler(ctx) {
        const { grant } = ctx.params;
        const webId = ctx.params.webId || ctx.meta.webId || 'anon';

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#delegationOfGrant': getId(grant)
            },
            webId
          },
          { parentCtx: ctx }
        );

        for (const delegatedGrant of arrayOf(filteredContainer['ldp:contains'])) {
          if (await ctx.call('ldp.remote.isRemote', { resourceUri: getId(delegatedGrant) })) {
            await this.actions.remoteDelete({ delegatedGrant, webId }, { parentCtx: ctx });
          } else {
            await this.actions.delete({ resourceUri: getId(delegatedGrant) }, { parentCtx: ctx });
          }
        }
      }
    },

    getByGrant: {
      // Get the delegated access grant generated for a grantee from a access grant
      async handler(ctx) {
        const { grantUri, grantee, podWebId } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#delegationOfGrant': grantUri,
              'http://www.w3.org/ns/solid/interop#grantee': grantee
            },
            webId: podWebId
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains'])[0];
      }
    },

    getByAuthorization: {
      // Find the delegated access grants, stored in the granter storage
      async handler(ctx) {
        const { authorization } = ctx.params;

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#dataOwner': authorization['interop:dataOwner'],
              'http://www.w3.org/ns/solid/interop#grantee': authorization['interop:grantee'],
              'http://www.w3.org/ns/solid/interop#grantedBy': authorization['interop:grantedBy'],
              'http://www.w3.org/ns/solid/interop#hasDataRegistration': authorization['interop:hasDataRegistration']
            },
            webId: authorization['interop:grantedBy']
          },
          { parentCtx: ctx }
        );

        // The delegated grant has the instances of the original grant, unless the authorization selects them
        return arrayOf(filteredContainer['ldp:contains']).find(
          (delegatedGrant: any) =>
            arraysEqual(delegatedGrant['interop:accessMode'], authorization['interop:accessMode']) &&
            arraysEqual(delegatedGrant['interop:creatorAccessMode'], authorization['interop:creatorAccessMode']) &&
            (authorization['interop:scopeOfAuthorization'] !== 'interop:SelectedFromRegistry' ||
              arraysEqual(delegatedGrant['interop:hasDataInstance'], authorization['interop:hasDataInstance']))
        );
      }
    },

    listByScopeAllAuthorization: {
      // Get the delegated access grants generated automatically from a `interop:All` access authorization
      async handler(ctx) {
        const { authorization } = ctx.params;

        if (authorization['interop:scopeOfAuthorization'] !== 'interop:All') {
          throw new Error(
            `The scope of access authorization ${authorization.id} must be 'interop:All' (Received: ${authorization['interop:scopeOfAuthorization']})`
          );
        }

        const filteredContainer = await this.actions.list(
          {
            filters: {
              'http://www.w3.org/ns/solid/interop#registeredShapeTree': authorization['interop:registeredShapeTree'],
              'http://www.w3.org/ns/solid/interop#satisfiesAccessNeed': authorization['interop:satisfiesAccessNeed'],
              'http://www.w3.org/ns/solid/interop#grantee': authorization['interop:grantee'],
              'http://www.w3.org/ns/solid/interop#grantedBy': authorization['interop:grantedBy']
            },
            webId: authorization['interop:dataOwner']
          },
          { parentCtx: ctx }
        );

        return arrayOf(filteredContainer['ldp:contains']);
      }
    }
  },
  hooks: {
    before: {
      async generateFromAllScopeAllAuthorizations(ctx) {
        const { grant, podWebId } = ctx.params;
        // Each grant received for the same data looks for the best one, then issues delegated grants
        ctx.locals.unlock = await this.lock(
          [podWebId, grant['interop:dataOwner'], grant['interop:hasDataRegistration']].join('|')
        );
      }
    },
    after: {
      generateFromAllScopeAllAuthorizations(ctx, res) {
        ctx.locals.unlock?.();
        return res;
      }
    },
    error: {
      generateFromAllScopeAllAuthorizations(ctx, err) {
        ctx.locals.unlock?.();
        throw err;
      }
    }
  },
  methods: {
    async lock(key: string) {
      if (!this.locks) this.locks = new Map();
      const previous = this.locks.get(key) || Promise.resolve();
      let release: () => void;
      const released = new Promise<void>(resolve => (release = resolve));
      const current = previous.then(() => released);
      this.locks.set(key, current);
      await previous;
      return () => {
        release();
        if (this.locks.get(key) === current) this.locks.delete(key);
      };
    },
    // Among the grants received for the same data (e.g. through several roles), the one giving the most rights
    async getBestGrant(ctx, grant, podWebId) {
      const container = await ctx.call('access-grants.list', {
        filters: {
          'http://www.w3.org/ns/solid/interop#dataOwner': grant['interop:dataOwner'],
          'http://www.w3.org/ns/solid/interop#hasDataRegistration': grant['interop:hasDataRegistration']
        },
        webId: podWebId
      });
      const grants = arrayOf(container['ldp:contains']).filter(
        (g: any) =>
          g['interop:scopeOfGrant'] === grant['interop:scopeOfGrant'] &&
          arraysEqual(g['interop:hasDataInstance'], grant['interop:hasDataInstance'])
      );
      return grants.sort(byRights)[0] || grant;
    },
    async updateAgentRegistration(ctx, authorization, issuedUris, deletedGrants) {
      // The delegated grants generated from an authorization all have the same grantee and grantor
      const toGrant = (uri: string) => ({
        id: uri,
        'interop:grantee': authorization['interop:grantee'],
        'interop:grantedBy': authorization['interop:grantedBy']
      });
      const serviceName =
        authorization['interop:granteeType'] === 'interop:Application'
          ? 'app-registrations'
          : 'social-agent-registrations';

      if (deletedGrants.length > 0) {
        await ctx.call(`${serviceName}.removeGrant`, { grants: deletedGrants.map((g: any) => toGrant(getId(g))) });
      }
      if (issuedUris.length > 0) {
        await ctx.call(`${serviceName}.addGrant`, { grants: issuedUris.map(toGrant) });
      }
    },
    async processScopeAllAuthorization({ authorization, operation }) {
      const podWebId = authorization['interop:grantedBy'];
      const dataset = await this.broker.call('auth.account.findDatasetByWebId', { webId: podWebId });
      const action =
        operation === 'delete'
          ? 'delegated-access-grants.deleteFromScopeAllAuthorization'
          : 'delegated-access-grants.generateFromScopeAllAuthorization';

      await this.broker.call(action, { authorization }, { meta: { webId: podWebId, dataset } });
    }
  },
  queues: {
    scopeAllAuthorization: {
      name: '*',
      async process(job: any) {
        await this.processScopeAllAuthorization(job.data);
        return { authorization: getId(job.data.authorization), operation: job.data.operation };
      }
    }
  }
} satisfies ServiceSchema;

export default DelegatedAccessGrantsSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [DelegatedAccessGrantsSchema.name]: typeof DelegatedAccessGrantsSchema;
    }
  }
}
