import path from 'path';
const { MoleculerError } = require('moleculer').Errors;
import { arrayOf, getDatasetFromUri, getId, getParentContainerUri } from '@semapps/ldp';
import { MIME_TYPES } from '@semapps/mime-types';
import { parseHeader, negotiateContentType, parseJson, parseTurtle } from '@semapps/middlewares';
import { ServiceSchema } from 'moleculer';
import { getModesScope, isModeGranted, toSaiModes } from '../../../utils.ts';

const DelegationEndpointSchema = {
  name: 'delegation-endpoint' as const,
  dependencies: ['api', 'ldp'],
  async started() {
    const basePath = await this.broker.call('ldp.getBasePath');
    const middlewares = [parseHeader, negotiateContentType, parseJson, parseTurtle];
    await this.broker.call('api.addRoute', {
      route: {
        name: 'sai-delegation-endpoint',
        path: path.join(basePath, '/.auth-agent/delegation'),
        authorization: true,
        authentication: false,
        bodyParsers: false,
        aliases: {
          'POST /issue': [...middlewares, 'delegation-endpoint.issue_api']
        }
      }
    });
  },
  actions: {
    issue_api: {
      async handler(ctx) {
        const delegatedGrant = ctx.params;

        ctx.meta.dataset = getDatasetFromUri(delegatedGrant['interop:dataOwner']);

        const grantUri = await this.actions.issue({ delegatedGrant }, { parentCtx: ctx });

        ctx.meta.$responseHeaders = { Location: grantUri };
        // We need to set this also here (in addition to above) or we get a Moleculer warning
        ctx.meta.$location = grantUri;
        ctx.meta.$statusCode = 201;
      }
    },

    issue: {
      async handler(ctx) {
        const { delegatedGrant } = ctx.params;
        const webId = ctx.meta.webId;
        const dataOwner = delegatedGrant['interop:dataOwner'];

        if (getId(delegatedGrant)) {
          throw new Error(`Delegated access grant to issue cannot already have an ID. Found ${getId(delegatedGrant)}`);
        }

        const originalGrant = await ctx.call('access-grants.get', {
          resourceUri: delegatedGrant['interop:delegationOfGrant'],
          webId: dataOwner
        });

        if (delegatedGrant['interop:grantedBy'] !== webId || originalGrant['interop:grantee'] !== webId) {
          throw new MoleculerError('You can only delegate the grants you received', 403, 'FORBIDDEN');
        }

        // Check delegation is allowed, except for applications
        if (
          delegatedGrant['interop:granteeType'] !== 'interop:Application' &&
          (originalGrant['interop:delegationAllowed'] !== true ||
            (originalGrant['interop:delegationLimit'] && originalGrant['interop:delegationLimit'] < 1))
        ) {
          throw new MoleculerError('Delegation not allowed', 403, 'FORBIDDEN');
        }

        const originalLimit = originalGrant['interop:delegationLimit'];
        const delegatedLimit = delegatedGrant['interop:delegationLimit'];
        if (
          delegatedGrant['interop:delegationAllowed'] === true &&
          (originalGrant['interop:delegationAllowed'] !== true || (originalLimit && !(delegatedLimit < originalLimit)))
        ) {
          throw new MoleculerError('The delegation limit of the original grant is exceeded', 403, 'FORBIDDEN');
        }

        // A grant on all the data of a registration may be delegated for some resources only
        const isNarrowed =
          originalGrant['interop:scopeOfGrant'] === 'interop:AllFromRegistry' &&
          delegatedGrant['interop:scopeOfGrant'] === 'interop:SelectedFromRegistry';

        // Grants of servers which still use acl:Write and acl:Append
        delegatedGrant['interop:accessMode'] = toSaiModes(
          delegatedGrant['interop:accessMode'],
          getModesScope(delegatedGrant['interop:scopeOfGrant'])
        );
        if (delegatedGrant['interop:creatorAccessMode'])
          delegatedGrant['interop:creatorAccessMode'] = toSaiModes(
            delegatedGrant['interop:creatorAccessMode'],
            'resource'
          );
        const originalModes = toSaiModes(
          originalGrant['interop:accessMode'],
          getModesScope(originalGrant['interop:scopeOfGrant'])
        );
        const originalCreatorModes = toSaiModes(originalGrant['interop:creatorAccessMode'], 'resource');

        if (
          originalGrant['interop:dataOwner'] !== delegatedGrant['interop:dataOwner'] ||
          (originalGrant['interop:scopeOfGrant'] !== delegatedGrant['interop:scopeOfGrant'] && !isNarrowed) ||
          originalGrant['interop:hasDataRegistration'] !== delegatedGrant['interop:hasDataRegistration'] ||
          originalGrant['interop:registeredShapeTree'] !== delegatedGrant['interop:registeredShapeTree'] ||
          !arrayOf(delegatedGrant['interop:hasDataInstance']).every((uri: string) =>
            isNarrowed
              ? getParentContainerUri(uri) === originalGrant['interop:hasDataRegistration']
              : arrayOf(originalGrant['interop:hasDataInstance']).includes(uri)
          ) ||
          !arrayOf(delegatedGrant['interop:accessMode']).every(mode => isModeGranted(mode, originalModes)) ||
          !arrayOf(delegatedGrant['interop:creatorAccessMode']).every(mode =>
            isModeGranted(mode, [...originalModes, ...originalCreatorModes])
          )
        ) {
          throw new MoleculerError('Delegated grant does not match original grant', 400, 'BAD REQUEST');
        }

        // Sent by older versions, which copied it from the original grant
        delete delegatedGrant['interop:replaces'];

        const delegatedGrantUri = await ctx.call('delegated-access-grants.post', {
          resource: delegatedGrant,
          contentType: MIME_TYPES.JSON,
          webId: dataOwner
        });

        await ctx.emit(
          'delegated-access-grants.issued',
          { delegatedGrant: { id: delegatedGrantUri, ...delegatedGrant } }
          // { meta: { webId: null, dataset: null } }
        );

        return delegatedGrantUri;
      }
    }
  }
} satisfies ServiceSchema;

export default DelegationEndpointSchema;

declare global {
  export namespace Moleculer {
    export interface AllServices {
      [DelegationEndpointSchema.name]: typeof DelegationEndpointSchema;
    }
  }
}
