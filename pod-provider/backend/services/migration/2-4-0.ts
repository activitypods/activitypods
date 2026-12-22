import urlJoin from 'url-join';
import { MigrationService } from '@semapps/migration';
import { arrayOf, getId } from '@semapps/ldp';
import { FULL_ACTIVITY_TYPES } from '@semapps/activitypub';
import { MIME_TYPES } from '@semapps/mime-types';
import rdf from '@rdfjs/data-model';
import { ServiceSchema } from 'moleculer';
import * as CONFIG from '../../config/config.ts';

const MIGRATION_VERSION = CONFIG.DATA_VERSION;

const PREFIXES = `
  PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>
  PREFIX ldp: <http://www.w3.org/ns/ldp#>
  PREFIX acl: <http://www.w3.org/ns/auth/acl#>
  PREFIX foaf: <http://xmlns.com/foaf/0.1/>
  PREFIX as: <https://www.w3.org/ns/activitystreams#>
  PREFIX interop: <http://www.w3.org/ns/solid/interop#>
  PREFIX apods: <http://activitypods.org/ns/core#>
  PREFIX notify: <http://www.w3.org/ns/solid/notifications#>
  PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
  PREFIX vcard: <http://www.w3.org/2006/vcard/ns#>
  PREFIX schema: <http://schema.org/>
  PREFIX solid: <http://www.w3.org/ns/solid/terms#>
`;
const WEBACL = '<http://semapps.org/webacl>';
const INTEROP = 'http://www.w3.org/ns/solid/interop#';
const GRANT_TYPES = 'interop:AccessAuthorization interop:AccessGrant interop:DelegatedAccessGrant';
const PROFILE_LABELS: Record<string, string> = {
  fr: 'Profil privé, visible de mes contacts',
  en: 'Private profile, visible to my contacts'
};
// Labels given before 14/12, replaced if the user didn't change them
const OLD_PROFILE_LABELS = ['Profil privé', 'Private profile'];

// The Reconnexion apps moved to @activitypods/agent, whose client ID is the client document
const APPS_CLIENT_IDS: Record<string, string> = {
  'https://bienvenuechezmoi.org/api/app': 'https://bienvenuechezmoi.org/app.json',
  'https://welcometomyplace.org/api/app': 'https://welcometomyplace.org/app.json',
  'https://mutual-aid.app/api/app': 'https://mutual-aid.app/app.json',
  'https://lentraide.app/api/app': 'https://lentraide.app/app.json',
  'https://mastopod.com/api/app': 'https://mastopod.com/app.json',
  'https://portejunes.com/api/app': 'https://portejunes.com/app.json',
  'https://la-carte-des-savoirs.com/api/app': 'https://la-carte-des-savoirs.com/app.json'
};

// Names of the credentials issued by the apps before 2.4, which were not marked with as:generator
const APPS_CREDENTIALS_NAMES: Record<string, string> = {
  'https://bienvenuechezmoi.org/api/app': 'Event Link',
  'https://welcometomyplace.org/api/app': 'Event Link'
};

const iris = (uris: string[]) => uris.map(uri => `<${uri}>`).join(' ');

/**
 * Migrate the Pods from ActivityPods 2.3 to 2.4, once their data has been moved to one graph per resource
 * (see scripts/split-into-graphs.ts).
 *
 * Most changes are made with SPARQL, without activities. The contacts and the tags become roles, the apps which
 * moved to @activitypods/agent get their new client ID and are upgraded without asking the users (their agent
 * must be online, otherwise run repair.upgradeAllApps later).
 *
 * Run it with the Redis cache disabled (the resources are modified directly in the triplestore), then flush it.
 * Can be run several times: the Pods already on the new version are skipped, and each step can be run again.
 * Call it from the Moleculer CLI: call migration-2-4-0.migrate --username "*" [--concurrency 4] [--apps '{...}']
 */
const Migration240Schema = {
  name: 'migration-2-4-0' as const,
  // @ts-expect-error TS(2322): Type '{ name: "migration"; settings: { baseUrl: un... Remove this comment to see the full error message
  mixins: [MigrationService],
  settings: {
    baseUrl: CONFIG.BASE_URL,
    appsClientIds: APPS_CLIENT_IDS
  },
  actions: {
    migrate: {
      async handler(ctx) {
        const { username, concurrency = 4 } = ctx.params;
        const appsClientIds = ctx.params.apps
          ? typeof ctx.params.apps === 'string'
            ? JSON.parse(ctx.params.apps)
            : ctx.params.apps
          : this.settings.appsClientIds;

        const accounts = (
          (await ctx.call('auth.account.find', {
            query: username === '*' ? undefined : { username }
          })) as any[]
        ).filter(account => !account.deletedAt && !account.group);

        const toMigrate = accounts.filter(account => {
          if (account.version === MIGRATION_VERSION) {
            this.logger.info(`Pod of ${account.webId} is already on v${MIGRATION_VERSION}, skipping...`);
            return false;
          }
          return true;
        });

        let migrated = 0;
        const failed: string[] = [];
        const start = Date.now();

        const queue = [...toMigrate];
        await Promise.all(
          Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
            while (queue.length > 0) {
              const { webId, username: dataset, version, ...rest } = queue.shift();
              const podStart = Date.now();
              this.logger.info(`Migrating Pod of ${webId} to v${MIGRATION_VERSION}...`);
              try {
                await this.actions.migratePod({ webId, appsClientIds }, { parentCtx: ctx });
                await ctx.call('auth.account.update', {
                  id: rest['@id'],
                  webId,
                  username: dataset,
                  ...rest,
                  version: MIGRATION_VERSION
                });
                migrated++;
                this.logger.info(`Pod of ${webId} migrated in ${Math.round((Date.now() - podStart) / 1000)}s`);
              } catch (e: any) {
                failed.push(dataset);
                this.logger.error(`Unable to migrate Pod of ${webId} to ${MIGRATION_VERSION}. Error: ${e.message}`);
                console.error(e);
              }
            }
          })
        );

        if (this.broker.cacher) await this.broker.cacher.clean();

        this.logger.info(
          `Migration to v${MIGRATION_VERSION} finished in ${Math.round((Date.now() - start) / 1000)}s: ${migrated} Pod(s) migrated, ${failed.length} failed${
            failed.length > 0 ? ` (${failed.join(', ')})` : ''
          }`
        );

        return { migrated, failed };
      }
    },

    migratePod: {
      async handler(ctx) {
        const { webId, appsClientIds } = ctx.params;
        const dataset = new URL(webId).pathname.split('/')[1];
        const meta = { webId, dataset, skipObjectsWatcher: true };
        const step = async (name: string, fn: () => Promise<any>) => {
          const start = Date.now();
          const result = await fn();
          this.logger.info(`${webId}: ${name} (${Date.now() - start}ms)${result !== undefined ? ` ${result}` : ''}`);
        };

        await step('containers', async () => {
          await ctx.call('repair.createMissingContainers', { username: dataset }, { meta });
          const { groupsCollectionOptions, groupInvitationsCollectionOptions } =
            this.broker.getLocalService('groups')!.settings;
          for (const collection of [groupsCollectionOptions, groupInvitationsCollectionOptions]) {
            await ctx.call(
              'activitypub.collections-registry.createAndAttachCollection',
              { objectUri: webId, collection, webId: 'system' },
              { meta }
            );
          }
        });
        await step('leftovers', () => this.deleteLeftovers(ctx, webId, dataset));
        await step('access modes', () => this.convertAccessModes(ctx, dataset));
        await step('WebACL', () => this.cleanWebAcl(ctx, webId, dataset));
        await step('SPARQL endpoint right', () =>
          this.update(
            ctx,
            dataset,
            `DELETE WHERE { GRAPH ?g { ?registration apods:hasSpecialRights apods:QuerySparqlEndpoint } }`
          )
        );
        await step('profile label', () => this.labelProfile(ctx, webId, dataset));
        await step('type registrations', () => this.registerMissingTypes(ctx, webId, meta));
        await step('contacts', () => this.migrateContacts(ctx, webId, dataset, meta));
        await step('tags', () => this.migrateTags(ctx, webId, dataset, meta));
        await step('apps', () => this.migrateApps(ctx, webId, dataset, meta, appsClientIds));
      }
    }
  },
  methods: {
    async select(ctx, dataset: string, query: string) {
      return await ctx.call('triplestore.query', { query: PREFIXES + query, accept: MIME_TYPES.JSON, dataset });
    },
    async update(ctx, dataset: string, query: string) {
      await ctx.call('triplestore.update', { query: PREFIXES + query, dataset });
    },
    // Delete resources, the references to them and their WebACL rules
    async dropResources(ctx, dataset: string, uris: string[]) {
      for (let i = 0; i < uris.length; i += 50) {
        const batch = uris.slice(i, i + 50);
        await this.update(
          ctx,
          dataset,
          `
            DELETE { GRAPH ${WEBACL} { ?rule ?p ?o } }
            WHERE { VALUES ?t { ${iris(batch)} } GRAPH ${WEBACL} { ?rule acl:accessTo|acl:default ?t ; ?p ?o } } ;
            ${batch.map(uri => `DROP SILENT GRAPH <${uri}> ;`).join('\n')}
            DELETE { GRAPH ?g { ?s ?p ?o } } WHERE { VALUES ?o { ${iris(batch)} } GRAPH ?g { ?s ?p ?o } }
          `
        );
      }
      return uris.length;
    },
    // Resources of the 2.1 model, and resources which are not in any container (invisible remains of past bugs)
    async deleteLeftovers(ctx, webId: string, dataset: string) {
      const results = await this.select(
        ctx,
        dataset,
        `
          SELECT DISTINCT ?r WHERE {
            {
              GRAPH ?r { ?r a ?type }
              VALUES ?type { interop:DataAuthorization interop:DataGrant }
            } UNION {
              GRAPH ?r { ?r a interop:AccessGrant FILTER NOT EXISTS { ?r interop:scopeOfGrant ?scope } }
            } UNION {
              GRAPH ?r { ?r a ?type }
              VALUES ?type { acl:Authorization ${GRANT_TYPES} }
              FILTER(STRSTARTS(STR(?r), "${webId}/"))
              FILTER NOT EXISTS { GRAPH ?container { ?container ldp:contains ?r } }
            }
          }
        `
      );
      return await this.dropResources(
        ctx,
        dataset,
        results.map((r: any) => r.r.value)
      );
    },
    // Exclusive SAI modes: Write gives Create, Update and Delete on a type, Update and Delete on a resource
    async convertAccessModes(ctx, dataset: string) {
      await this.update(
        ctx,
        dataset,
        `
          DELETE { GRAPH ?g { ?x interop:accessMode ?old } }
          INSERT { GRAPH ?g { ?x interop:accessMode ?new } }
          WHERE {
            GRAPH ?g {
              ?x a ?type ; interop:accessMode ?old .
              OPTIONAL { ?x interop:scopeOfAuthorization ?authorizationScope }
              OPTIONAL { ?x interop:scopeOfGrant ?grantScope }
            }
            VALUES ?type { ${GRANT_TYPES} }
            VALUES ?old { acl:Write acl:Append }
            BIND(IF(COALESCE(?authorizationScope, ?grantScope, interop:All) = interop:SelectedFromRegistry, "resource", "type") AS ?scope)
            VALUES (?old ?scope ?new) {
              (acl:Write "type" acl:Create) (acl:Write "type" acl:Update) (acl:Write "type" acl:Delete)
              (acl:Write "resource" acl:Update) (acl:Write "resource" acl:Delete)
              (acl:Append "type" acl:Create) (acl:Append "resource" acl:Update)
            }
          }
        `
      );
    },
    /**
     * The rights are now given by the authorizers. Keep only the rules of the owner, the rules on the collections
     * (special rights of the apps), the notification channels, the WebACL groups of the announcer and the rules
     * set by the apps (WTMP, LCDS) on their data.
     */
    async cleanWebAcl(ctx, webId: string, dataset: string) {
      const contactsGroupUri = urlJoin(this.settings.baseUrl, '_groups', dataset, 'contacts');
      const collectionsPath = urlJoin(webId, 'data/as/collection');
      const isLocal = `(?t = <${webId}> || STRSTARTS(STR(?t), "${webId}/"))`;
      const isCollection = `
        (STRSTARTS(STR(?t), "${collectionsPath}") || EXISTS { GRAPH ?t { ?t a ?collectionType } VALUES ?collectionType { as:Collection as:OrderedCollection } })
      `;

      await this.update(
        ctx,
        dataset,
        `
          # Activities, now given by the activities authorizer
          DELETE { GRAPH ${WEBACL} { ?rule ?p ?o } }
          WHERE {
            GRAPH ${WEBACL} { ?rule acl:accessTo ?t }
            GRAPH ?t { ?t a ?type }
            VALUES ?type { ${iris(Object.values(FULL_ACTIVITY_TYPES) as string[])} }
            GRAPH ${WEBACL} { ?rule ?p ?o }
          } ;

          # WebACL group of the contacts, replaced by the Contacts role
          DELETE WHERE { GRAPH ${WEBACL} { ?rule acl:agentGroup <${contactsGroupUri}> } } ;
          DELETE WHERE { GRAPH ${WEBACL} { ?rule acl:accessTo <${contactsGroupUri}> ; ?p ?o } } ;
          DELETE WHERE { GRAPH ${WEBACL} { <${contactsGroupUri}> ?p ?o } } ;

          # Rules of the grants and registrations, given to people and apps
          DELETE { GRAPH ${WEBACL} { ?rule acl:agent ?agent } }
          WHERE {
            GRAPH ${WEBACL} { ?rule acl:agent ?agent ; acl:accessTo|acl:default ?t }
            FILTER(?agent != <${webId}> && !${isCollection})
          } ;

          # Public rules of the public grants
          DELETE { GRAPH ${WEBACL} { ?rule acl:agentClass ?class } }
          WHERE {
            GRAPH ?grant {
              ?grant a interop:AccessGrant ; interop:grantee ?class ; interop:dataOwner <${webId}> ;
                interop:scopeOfGrant ?scope ; interop:hasDataRegistration ?registration .
              OPTIONAL { ?grant interop:hasDataInstance ?instance }
            }
            VALUES ?class { foaf:Agent acl:AuthenticatedAgent }
            BIND(IF(?scope = interop:SelectedFromRegistry, ?instance, ?registration) AS ?t)
            GRAPH ${WEBACL} { ?rule acl:agentClass ?class ; acl:accessTo|acl:default ?t }
          } ;

          # Public rules outside of the data registrations, replaced by the public containers
          DELETE { GRAPH ${WEBACL} { ?rule acl:agentClass foaf:Agent } }
          WHERE {
            GRAPH ${WEBACL} { ?rule acl:agentClass foaf:Agent ; acl:accessTo|acl:default ?t }
            FILTER(${isLocal} && !${isCollection})
            FILTER NOT EXISTS {
              GRAPH ?t { ?t a ?type }
              VALUES ?type { interop:DataRegistration notify:WebhookChannel2023 notify:WebSocketChannel2023 }
            }
            FILTER NOT EXISTS { GRAPH ?registration { ?registration a interop:DataRegistration ; ldp:contains ?t } }
          } ;

          # Rules without agent or target
          DELETE { GRAPH ${WEBACL} { ?rule ?p ?o } }
          WHERE {
            GRAPH ${WEBACL} {
              ?rule a acl:Authorization ; ?p ?o .
              FILTER (
                NOT EXISTS { ?rule acl:agent|acl:agentClass|acl:agentGroup ?agent } ||
                NOT EXISTS { ?rule acl:accessTo|acl:default ?target }
              )
            }
          }
        `
      );
    },
    async getProfileUri(ctx, webId: string, dataset: string) {
      const [result] = await this.select(
        ctx,
        dataset,
        `SELECT ?profile ?lang WHERE { GRAPH <${webId}> { <${webId}> as:url ?profile OPTIONAL { <${webId}> schema:knowsLanguage ?lang } } }`
      );
      return { profileUri: result?.profile?.value, lang: result?.lang?.value };
    },
    async labelProfile(ctx, webId: string, dataset: string) {
      const { profileUri, lang } = await this.getProfileUri(ctx, webId, dataset);
      if (!profileUri) return 'no profile';
      const label = PROFILE_LABELS[lang === 'fr' ? 'fr' : 'en'];
      await this.update(
        ctx,
        dataset,
        `
          DELETE { GRAPH <${profileUri}> { <${profileUri}> skos:prefLabel ?old } }
          WHERE { GRAPH <${profileUri}> { <${profileUri}> skos:prefLabel ?old } FILTER(STR(?old) IN (${OLD_PROFILE_LABELS.map(l => `"${l}"`).join(', ')})) } ;
          INSERT { GRAPH <${profileUri}> { <${profileUri}> skos:prefLabel "${label}" } }
          WHERE { FILTER NOT EXISTS { GRAPH <${profileUri}> { <${profileUri}> skos:prefLabel ?any } } }
        `
      );
    },
    async registerMissingTypes(ctx, webId: string, meta: any) {
      const registeredContainers: any[] = Object.values(await ctx.call('ldp.registry.list'));
      const storageUrl = await ctx.call('solid-storage.getUrl', { webId }, { meta });
      for (const container of registeredContainers) {
        if (!container.typeIndex) continue;
        await ctx.call(
          'type-registrations.register',
          {
            types: arrayOf(container.acceptedTypes),
            containerUri: urlJoin(storageUrl, container.path),
            webId,
            isPrivate: container.typeIndex === 'private'
          },
          { meta }
        );
      }
    },
    async getContacts(ctx, webId: string, dataset: string) {
      const results = await this.select(
        ctx,
        dataset,
        `
          SELECT DISTINCT ?contact WHERE {
            GRAPH <${webId}> { <${webId}> apods:contacts ?collection }
            GRAPH ?collection { ?collection as:items ?contact }
          }
        `
      );
      return results.map((r: any) => r.contact.value).filter((uri: string) => uri !== webId);
    },
    async addRoleMembers(ctx, roleRegistrationUri: string, membersUris: string[], meta: any) {
      if (membersUris.length === 0) return;
      await ctx.call(
        'role-registrations.patch',
        {
          resourceUri: roleRegistrationUri,
          triplesToAdd: membersUris.map(uri =>
            rdf.quad(rdf.namedNode(roleRegistrationUri), rdf.namedNode(`${INTEROP}hasMember`), rdf.namedNode(uri))
          ),
          webId: 'system'
        },
        { meta }
      );
    },
    /**
     * The profile is shared with the Contacts role, instead of an authorization for each contact.
     * The grants which only cover the profile are kept, as grants derived from the role, so that they don't have
     * to be generated again.
     */
    async migrateContacts(ctx, webId: string, dataset: string, meta: any) {
      if (!(await ctx.call('role-registry.exist', { webId }, { meta }))) {
        await ctx.call('role-registry.initializeResource', { webId }, { meta });
      }
      let roleUri = await ctx.call('role-registrations.getUri', { podWebId: webId, role: 'contacts' }, { meta });
      if (!roleUri) roleUri = await ctx.call('role-registrations.initializeForPerson', { podWebId: webId }, { meta });

      const { profileUri } = await this.getProfileUri(ctx, webId, dataset);
      if (!profileUri) return 'no profile';

      const roleAuthorizations = await ctx.call(
        'access-authorizations.listForSingleResource',
        { resourceUri: profileUri, webId },
        { meta }
      );
      if (!roleAuthorizations.some((a: any) => a['interop:grantee'] === roleUri)) {
        await ctx.call(
          'access-authorizations.addForSingleResource',
          { resourceUri: profileUri, grantee: roleUri, accessModes: ['acl:Read'], webId },
          { meta }
        );
      }

      const contacts = await this.getContacts(ctx, webId, dataset);
      const role = await ctx.call('role-registrations.get', { resourceUri: roleUri, webId: 'system' }, { meta });
      const members = arrayOf(role['interop:hasMember']);
      await this.addRoleMembers(
        ctx,
        roleUri,
        contacts.filter((uri: string) => !members.includes(uri)),
        meta
      );
      if (contacts.length === 0) return 'no contacts';

      // Authorizations of the contacts which only cover the profile, with the grant that can become derived from the role
      const results = await this.select(
        ctx,
        dataset,
        `
          SELECT ?authorization ?grant WHERE {
            GRAPH ?authorization {
              ?authorization a interop:AccessAuthorization ; interop:grantee ?contact ; interop:dataOwner <${webId}> ;
                interop:scopeOfAuthorization interop:SelectedFromRegistry ; interop:hasDataInstance <${profileUri}> .
              FILTER NOT EXISTS { ?authorization interop:hasDataInstance ?other FILTER(?other != <${profileUri}>) }
            }
            VALUES ?contact { ${iris(contacts)} }
            OPTIONAL {
              GRAPH ?grant {
                ?grant a interop:AccessGrant ; interop:grantee ?contact ; interop:dataOwner <${webId}> ;
                  interop:scopeOfGrant interop:SelectedFromRegistry ; interop:hasDataInstance <${profileUri}> ;
                  interop:accessMode acl:Read .
                FILTER NOT EXISTS { ?grant interop:hasDataInstance ?other FILTER(?other != <${profileUri}>) }
                FILTER NOT EXISTS { ?grant interop:accessMode ?mode FILTER(?mode != acl:Read) }
                FILTER NOT EXISTS { ?grant interop:creatorAccessMode ?creatorMode }
                FILTER NOT EXISTS { ?grant interop:delegationAllowed true }
                FILTER NOT EXISTS { ?grant interop:derivedFromRoleRegistration ?role }
              }
              FILTER(STRSTARTS(STR(?grant), "${webId}/"))
            }
            FILTER(STRSTARTS(STR(?authorization), "${webId}/"))
          }
        `
      );

      const convertedGrants = results.filter((r: any) => r.grant).map((r: any) => r.grant.value);
      if (convertedGrants.length > 0) {
        await this.update(
          ctx,
          dataset,
          `
            INSERT { GRAPH ?grant { ?grant interop:derivedFromRoleRegistration <${roleUri}> } }
            WHERE { VALUES ?grant { ${iris(convertedGrants)} } }
          `
        );
      }
      // The authorizations go, their grants have been converted (or will be replaced by the role grants)
      await this.dropResources(
        ctx,
        dataset,
        results.filter((r: any) => r.grant).map((r: any) => r.authorization.value)
      );
      for (const r of results.filter((r: any) => !r.grant)) {
        await ctx.call(
          'access-authorizations.delete',
          { resourceUri: r.authorization.value, webId: 'system' },
          { meta }
        );
      }

      // Authorizations which also cover other resources
      for (const contactUri of contacts) {
        await ctx.call(
          'access-authorizations.removeForSingleResource',
          { resourceUri: profileUri, grantee: contactUri, webId },
          { meta }
        );
      }

      await ctx.call('role-access.syncGrants', { podWebId: webId }, { meta });
      return `${contacts.length} contacts, ${convertedGrants.length} grants converted`;
    },
    // Each tag (vcard:Group) becomes a role with the same label, with the members who are contacts
    async migrateTags(ctx, webId: string, dataset: string, meta: any) {
      const containerUri = urlJoin(webId, 'data/vcard/group');
      const results = await this.select(
        ctx,
        dataset,
        `
          SELECT ?tag ?label ?member WHERE {
            GRAPH <${containerUri}> { <${containerUri}> ldp:contains ?tag }
            GRAPH ?tag {
              ?tag a vcard:Group .
              OPTIONAL { ?tag vcard:label ?label }
              OPTIONAL { ?tag vcard:hasMember ?member }
            }
          }
        `
      );

      const tags = new Map<string, { label?: string; members: Set<string> }>();
      for (const r of results) {
        const tagUri = r.tag.value;
        if (!tags.has(tagUri)) tags.set(tagUri, { label: r.label?.value, members: new Set() });
        if (r.member) tags.get(tagUri)!.members.add(r.member.value);
      }

      if (tags.size > 0) {
        const contacts = await this.getContacts(ctx, webId, dataset);
        const roles = await ctx.call('role-registrations.listForPod', { podWebId: webId }, { meta });

        for (const { label, members } of tags.values()) {
          if (!label) continue;
          const existingRole = roles.find((role: any) => role['skos:prefLabel'] === label);
          let roleUri = existingRole && getId(existingRole);
          if (!roleUri) {
            roleUri = await ctx.call(
              'role-registrations.createRole',
              { podWebId: webId, slug: label, role: { 'skos:prefLabel': label } },
              { meta }
            );
          }
          const role = await ctx.call('role-registrations.get', { resourceUri: roleUri, webId: 'system' }, { meta });
          const roleMembers = arrayOf(role['interop:hasMember']);
          await this.addRoleMembers(
            ctx,
            roleUri,
            [...members].filter(uri => contacts.includes(uri) && !roleMembers.includes(uri)),
            meta
          );
        }
      }

      // The container of the tags, its type registration and the authorizations on it go too
      const related = await this.select(
        ctx,
        dataset,
        `
          SELECT DISTINCT ?r WHERE {
            { GRAPH ?r { ?r solid:instanceContainer <${containerUri}> } }
            UNION
            { GRAPH ?r { ?r interop:hasDataRegistration <${containerUri}> ; a ?type } VALUES ?type { ${GRANT_TYPES} } }
            FILTER(STRSTARTS(STR(?r), "${webId}/"))
          }
        `
      );
      const exists = await ctx.call('ldp.container.exist', { containerUri, webId: 'system' }, { meta });
      await this.dropResources(ctx, dataset, [
        ...tags.keys(),
        ...related.map((r: any) => r.r.value),
        ...(exists ? [containerUri] : [])
      ]);
      return `${tags.size} tags`;
    },
    /**
     * The apps moved to @activitypods/agent: their registrations, authorizations, grants and WebACL rules are given
     * to the new client ID, the authorizations are linked to the new access needs with the same shape tree, then
     * the apps are upgraded (which also gives the new special rights and sends an Update to the agent).
     */
    async migrateApps(ctx, webId: string, dataset: string, meta: any, appsClientIds: Record<string, string>) {
      const done: string[] = [];
      for (const [oldClientId, newClientId] of Object.entries(appsClientIds)) {
        const [registration] = await this.select(
          ctx,
          dataset,
          `
            SELECT ?registration WHERE {
              GRAPH ?registration {
                ?registration a interop:ApplicationRegistration ; interop:registeredAgent ?agent
              }
              VALUES ?agent { <${oldClientId}> <${newClientId}> }
              FILTER(STRSTARTS(STR(?registration), "${webId}/"))
            }
          `
        );
        // The delegated grants of the data shared with the users of the app are stored in the Pod of the data owner,
        // who may not have registered the app
        const [delegated] = await this.select(
          ctx,
          dataset,
          `
            SELECT ?grant WHERE {
              GRAPH ?grant { ?grant a interop:DelegatedAccessGrant ; interop:grantee <${oldClientId}> }
              FILTER(STRSTARTS(STR(?grant), "${webId}/"))
            }
            LIMIT 1
          `
        );
        if (!registration && !delegated) continue;

        const oldBaseUrl = oldClientId.replace(/[^/]*$/, '');

        if (registration) {
          // Same origin as the agent, so deleteAppChannels would also remove its channels once it is notified
          const channels = await this.select(
            ctx,
            dataset,
            `
              SELECT ?channel WHERE {
                GRAPH ?channel { ?channel a notify:WebhookChannel2023 ; notify:sendTo ?sendTo }
                FILTER(STRSTARTS(STR(?sendTo), "${oldBaseUrl}"))
              }
            `
          );
          for (const r of channels) {
            await ctx.call(
              'solid-notifications.provider.webhook.delete',
              { resourceUri: r.channel.value, webId: 'system' },
              { meta }
            );
          }
        }

        // The resources of the old app server cached in the Pod (app, access needs...)
        const cached = await this.select(
          ctx,
          dataset,
          `SELECT DISTINCT ?g WHERE { GRAPH ?g { ?g ?p ?o } FILTER(STRSTARTS(STR(?g), "${oldBaseUrl}")) }`
        );
        await this.update(
          ctx,
          dataset,
          `
            ${cached.map((r: any) => `DROP SILENT GRAPH <${r.g.value}> ;`).join('\n')}
            DELETE { GRAPH ?g { ?s ?p <${oldClientId}> } }
            INSERT { GRAPH ?g { ?s ?p <${newClientId}> } }
            WHERE { GRAPH ?g { ?s ?p <${oldClientId}> } }
          `
        );

        if (APPS_CREDENTIALS_NAMES[oldClientId]) {
          await this.update(
            ctx,
            dataset,
            `
              INSERT { GRAPH ?vc { ?vc as:generator <${newClientId}> } }
              WHERE {
                GRAPH ?vc {
                  ?vc a <https://www.w3.org/2018/credentials#VerifiableCredential> ;
                    <https://schema.org/name> "${APPS_CREDENTIALS_NAMES[oldClientId]}" .
                  FILTER NOT EXISTS { ?vc as:generator ?generator }
                }
              }
            `
          );
        }

        try {
          const { accessNeeds } = await ctx.call('applications.getRequirements', { appUri: newClientId }, { meta });
          const needsByShapeTree: Record<string, string> = {};
          for (const accessNeedUri of arrayOf(accessNeeds)) {
            const accessNeed = await ctx.call('ldp.remote.get', { resourceUri: accessNeedUri }, { meta });
            needsByShapeTree[accessNeed['interop:registeredShapeTree']] ??= accessNeedUri;
          }

          const authorizations = await this.select(
            ctx,
            dataset,
            `
              SELECT DISTINCT ?need ?shapeTree WHERE {
                GRAPH ?g {
                  ?x interop:grantee <${newClientId}> ; interop:satisfiesAccessNeed ?need ;
                    interop:registeredShapeTree ?shapeTree .
                }
                FILTER(STRSTARTS(STR(?need), "${oldBaseUrl}"))
              }
            `
          );
          const replacements = authorizations
            .filter((r: any) => needsByShapeTree[r.shapeTree.value])
            .map((r: any) => `(<${r.need.value}> <${needsByShapeTree[r.shapeTree.value]}>)`);
          if (replacements.length > 0) {
            await this.update(
              ctx,
              dataset,
              `
                DELETE { GRAPH ?g { ?x interop:satisfiesAccessNeed ?old } }
                INSERT { GRAPH ?g { ?x interop:satisfiesAccessNeed ?new } }
                WHERE { VALUES (?old ?new) { ${replacements.join(' ')} } GRAPH ?g { ?x interop:satisfiesAccessNeed ?old } }
              `
            );
          }

          if (registration) {
            await ctx.call(
              'registration-endpoint.upgrade',
              { appUri: newClientId, acceptAllRequirements: true },
              { meta }
            );
            done.push(newClientId);
          } else {
            done.push(`${newClientId} (delegated grants)`);
          }
        } catch (e: any) {
          // The Pod is still migrated: the app can be upgraded later with repair.upgradeAllApps
          this.logger.warn(`${webId}: unable to upgrade ${newClientId}. Error: ${e.message}`);
        }
      }
      return done.join(', ');
    }
  }
} satisfies ServiceSchema;

export default Migration240Schema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [Migration240Schema.name]: typeof Migration240Schema;
    }
  }
}
