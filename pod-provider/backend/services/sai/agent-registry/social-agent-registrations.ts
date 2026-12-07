import LinkHeader from 'http-link-header';
import rdf from '@rdfjs/data-model';
import { ControlledContainerMixin, arrayOf, getId } from '@semapps/ldp';
import { ActivitiesHandlerMixin } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import AgentRegistrationsMixin, { updatedAtTriples } from '../../../mixins/agent-registrations.ts';
import { ACTIVITY_TYPES } from '@semapps/activitypub';
import { ServiceSchema } from 'moleculer';
import urlJoin from 'url-join';
import * as CONFIG from '../../../config/config.ts';
import { expandPublicGrantee, getPublicAgentClass, PUBLIC_REGISTRATION_PREDICATES, createLock } from '../../../utils.ts';

const SocialAgentRegistrationsSchema = {
  name: 'social-agent-registrations' as const,
  mixins: [ControlledContainerMixin, AgentRegistrationsMixin, ActivitiesHandlerMixin],
  settings: {
    acceptedTypes: ['interop:SocialAgentRegistration'],
    newResourcesPermissions: {
      anon: {
        read: true
      }
    },
    excludeFromMirror: true,
    activateTombstones: false,
    typeIndex: 'private'
  },
  created() {
    this.lock = createLock();
  },
  hooks: {
    before: {
      async createOrUpdate(ctx) {
        // Avoid creating several registrations for the same agent, when grants are added at the same time
        ctx.locals.unlock = await this.lock(`${ctx.params.podWebId}|${expandPublicGrantee(ctx.params.agentUri)}`);
      }
    },
    after: {
      createOrUpdate(ctx, res) {
        ctx.locals.unlock?.();
        return res;
      }
    },
    error: {
      createOrUpdate(ctx, err) {
        ctx.locals.unlock?.();
        throw err;
      }
    }
  },
  actions: {
    createOrUpdate: {
      async handler(ctx) {
        let { agentUri, podWebId, reciprocalRegistrationUri, label, note } = ctx.params;
        agentUri = expandPublicGrantee(agentUri);

        const agentRegistration = await this.actions.getForAgent({ agentUri, podWebId }, { parentCtx: ctx });
        const publicAgentClass = getPublicAgentClass(agentUri);

        if (!label && !publicAgentClass)
          label = await this.actions.getAgentName({ agentUri, podWebId }, { parentCtx: ctx });

        if (agentRegistration) {
          // Patch rather than put, as grants may be attached or detached at the same time
          const subject = rdf.namedNode(getId(agentRegistration));
          const { toAdd, toRemove } = updatedAtTriples(agentRegistration);
          const triplesToAdd = [toAdd];
          const triplesToRemove = [...toRemove];

          for (const [predicate, oldValue, newValue, toTerm] of [
            ['http://www.w3.org/2004/02/skos/core#prefLabel', agentRegistration['skos:prefLabel'], label, rdf.literal],
            ['http://www.w3.org/2004/02/skos/core#note', agentRegistration['skos:note'], note, rdf.literal],
            [
              'http://www.w3.org/ns/solid/interop#reciprocalRegistration',
              agentRegistration['interop:reciprocalRegistration'],
              reciprocalRegistrationUri,
              rdf.namedNode
            ]
          ] as any[]) {
            if (newValue && newValue !== oldValue) {
              triplesToAdd.push(rdf.quad(subject, rdf.namedNode(predicate), toTerm(newValue)));
              if (oldValue) triplesToRemove.push(rdf.quad(subject, rdf.namedNode(predicate), toTerm(oldValue)));
            }
          }

          if (triplesToAdd.length > 1) {
            await this.actions.patch(
              { resourceUri: getId(agentRegistration), triplesToAdd, triplesToRemove, webId: podWebId },
              { parentCtx: ctx }
            );
          }

          return agentRegistration.id;
        } else {
          const agentRegistrationUri = await this.actions.post(
            {
              resource: {
                type: 'interop:SocialAgentRegistration',
                'interop:registeredBy': podWebId,
                'interop:registeredWith': await ctx.call('auth-agent.getResourceUri', { webId: podWebId }),
                'interop:registeredAt': new Date().toISOString(),
                'interop:updatedAt': new Date().toISOString(),
                'interop:registeredAgent': agentUri,
                'interop:reciprocalRegistration': reciprocalRegistrationUri,
                'skos:prefLabel': label,
                'skos:note': note
              },
              contentType: MIME_TYPES.JSON,
              webId: podWebId
            },
            { parentCtx: ctx }
          );

          // Visitors find the data shared with them from the WebID
          if (publicAgentClass) {
            await ctx.call('ldp.resource.patch', {
              resourceUri: podWebId,
              triplesToAdd: [
                rdf.quad(
                  rdf.namedNode(podWebId),
                  rdf.namedNode(PUBLIC_REGISTRATION_PREDICATES[publicAgentClass]),
                  rdf.namedNode(agentRegistrationUri)
                )
              ],
              webId: 'system'
            });
            return agentRegistrationUri;
          }

          // This shouldn't be necessary if we set excludeFromMirror to false
          // The 2.3.0 migration sets skipNotifications for local agents, as it creates the reciprocal registration itself
          if (!ctx.meta.skipNotifications)
            await this.actions.notifyAgent(
              {
                agentRegistrationUri,
                agentUri,
                podWebId,
                activityType: ACTIVITY_TYPES.CREATE
              },
              { parentCtx: ctx }
            );

          return agentRegistrationUri;
        }
      }
    },

    addReciprocalRegistration: {
      async handler(ctx) {
        const { agentUri, podWebId } = ctx.params;

        const agentRegistration = await this.actions.getForAgent({ agentUri, podWebId }, { parentCtx: ctx });

        // If no reciprocal registration exist, try to find it
        if (!agentRegistration['interop:reciprocalRegistration']) {
          const reciprocalRegistrationUri = await this.actions.getReciprocalRegistrationUri(
            { agentUri, podWebId },
            { parentCtx: ctx }
          );

          // If a reciprocal registration was found, persist it
          if (reciprocalRegistrationUri) {
            await this.actions.createOrUpdate(
              {
                agentUri,
                podWebId,
                reciprocalRegistrationUri
              },
              { parentCtx: ctx }
            );
          }
        }
      }
    },

    getReciprocalRegistrationUri: {
      // Find reciprocal registration using Agent Registration Discovery
      // https://solid.github.io/data-interoperability-panel/specification/#agent-registration-discovery
      async handler(ctx) {
        const { agentUri, podWebId } = ctx.params;

        const agent = await ctx.call('activitypub.actor.get', { actorUri: agentUri });
        const authAgentUri = agent['interop:hasAuthorizationAgent'];

        if (!authAgentUri) throw new Error(`No authorization agent associated with agent ${agentUri}`);

        const response = await ctx.call('signature.proxy.query', {
          url: authAgentUri,
          method: 'HEAD',
          actorUri: podWebId
        });

        const linkHeader = LinkHeader.parse(response.headers.link);
        const registeredAgentLinkHeader = linkHeader.rel('http://www.w3.org/ns/solid/interop#registeredAgent');

        if (registeredAgentLinkHeader.length > 0) {
          return registeredAgentLinkHeader[0].anchor;
        }
      }
    },

    getAgentName: {
      async handler(ctx) {
        const { agentUri, podWebId } = ctx.params;
        try {
          const agentProfile = await ctx.call('activitypub.actor.getProfile', {
            actorUri: agentUri,
            webId: podWebId
          });
          if (agentProfile['vcard:given-name']) return agentProfile['vcard:given-name'];
        } catch (e) {
          // Can't get the private profile ? Use the webId
        }
        const agent = await ctx.call('activitypub.actor.get', { actorUri: agentUri });
        return agent['foaf:name'] || agent.name || agent['foaf:nick'] || agent.preferredUsername;
      }
    },

    notifyAgent: {
      async handler(ctx) {
        const { agentRegistrationUri, agentUri, podWebId, activityType } = ctx.params;
        const agent = await ctx.call('activitypub.actor.get', { actorUri: agentUri });

        if (agent.inbox) {
          const outboxUri = await ctx.call('activitypub.actor.getCollectionUri', {
            actorUri: podWebId,
            predicate: 'outbox'
          });

          await ctx.call(
            'activitypub.outbox.post',
            {
              collectionUri: outboxUri,
              type: activityType,
              object: agentRegistrationUri,
              to: agentUri,
              transient: true
            },
            { meta: { webId: podWebId } }
          );
        }
      }
    },

    getSharedGrants: {
      // Get all access grants that have been shared with pod owner through reciprocal registration
      async handler(ctx) {
        const { podWebId } = ctx.params;
        let grants = [];

        const registrationsContainer = await this.actions.list({ webId: podWebId });

        for (const registration of arrayOf(registrationsContainer['ldp:contains'])) {
          if (registration['interop:reciprocalRegistration'] && registration['interop:registeredBy'] === podWebId) {
            const reciprocalRegistrationUri = registration['interop:reciprocalRegistration'];

            if (urlJoin(reciprocalRegistrationUri, '/').startsWith(urlJoin(CONFIG.BASE_URL as string, '/'))) {
              const reciprocalRegistration = await this.actions.get({
                resourceUri: reciprocalRegistrationUri,
                webId: podWebId
              });

              grants.push(...(await this.actions.getGrants({ agentRegistration: reciprocalRegistration, podWebId })));
            } else {
              // The contact is on another server: its registration and grants can't be read locally
              try {
                const reciprocalRegistration = await ctx.call('ldp.remote.get', {
                  resourceUri: reciprocalRegistrationUri,
                  webId: podWebId,
                  strategy: 'networkOnly'
                });
                for (const grantUri of arrayOf(reciprocalRegistration['interop:hasAccessGrant'])) {
                  grants.push(
                    await ctx.call('ldp.remote.get', {
                      resourceUri: grantUri,
                      webId: podWebId,
                      strategy: 'networkOnly'
                    })
                  );
                }
              } catch (e) {
                // @ts-expect-error TS(18046): 'e' is of type 'unknown'.
                this.logger.warn(`Unable to get the grants of ${reciprocalRegistrationUri}. Error: ${e.message}`);
              }
            }
          }
        }

        return grants;
      }
    },

    updateAppRegistrations: {
      /**
       * Look at the provided social agent registration and, if needed,
       * generate delegated grants for apps that requested 'interop:All' scope for the same data
       */
      async handler(ctx) {
        const { socialAgentRegistration, podWebId } = ctx.params;

        // Get all grants from agent registration
        const grants = await this.actions.getGrants({ agentRegistration: socialAgentRegistration });

        // TODO Filter out grants which have not changed to improve performances

        for (const grant of grants) {
          // Generate delegated grants for all authorizations with `interop:All` scope
          await ctx.call('delegated-access-grants.generateFromAllScopeAllAuthorizations', {
            grant,
            podWebId
          });
        }
      }
    }
  },
  activities: {
    createAgentRegistration: {
      match: {
        type: ACTIVITY_TYPES.CREATE,
        object: {
          type: 'interop:SocialAgentRegistration'
        }
      },
      async onReceive(ctx: any, activity: any, recipientUri: any) {
        const socialAgentRegistration = activity.object;

        // Create a Social Agent Registration, if it doesn't exist yet
        // @ts-expect-error TS(2339): Property 'actions' does not exist on type '{ match... Remove this comment to see the full error message
        await this.actions.createOrUpdate(
          {
            agentUri: activity.actor,
            podWebId: recipientUri,
            reciprocalRegistrationUri: getId(socialAgentRegistration)
          },
          { parentCtx: ctx }
        );
      }
    }
  }
} satisfies ServiceSchema;

export default SocialAgentRegistrationsSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [SocialAgentRegistrationsSchema.name]: typeof SocialAgentRegistrationsSchema;
    }
  }
}
