import { CLIENT_DOCUMENT, generateDocuments, readManifest } from '@activitypods/app-manifest';
import type { ServiceSchema } from 'moleculer';
import type { AppInfo } from './app-storage.ts';

const SECURITY_CONTEXT = {
  sec: 'https://w3id.org/security#',
  publicKey: { '@id': 'sec:publicKey', '@type': '@id' },
  owner: { '@id': 'sec:owner', '@type': '@id' },
  publicKeyPem: 'sec:publicKeyPem'
};

const ClientDocumentsService: ServiceSchema = {
  name: 'client-documents',
  settings: {
    manifestPath: null,
    publicUrl: null
  },
  dependencies: ['agent'],
  actions: {
    // The types of data of the storages of the app, given in the manifest
    async getStorageShapeTrees(ctx) {
      const { storageKey } = ctx.params;
      const manifest = await readManifest(this.settings.manifestPath);
      const needs = Object.entries(manifest.accessNeeds as Record<string, any>)
        .filter(([key]) => (storageKey ? key === storageKey : key !== '@user'))
        .flatMap(([, group]) => [...(group.required ?? []), ...(group.optional ?? [])]);
      return [...new Set(needs.filter(need => typeof need === 'object').map(need => need.shapeTreeUri))];
    },
    async get(ctx) {
      const { path } = ctx.params;
      const { manifestPath, publicUrl } = this.settings;

      // Read on every call, so that changes to the manifest are taken into account without restarting
      const manifest = await readManifest(manifestPath);
      // Without the app-storage service, the name, description and icon are those of the manifest
      const hasAppStorage = !!this.broker.getLocalService('app-storage');
      const { name, description, thumbnail }: AppInfo = hasAppStorage ? await ctx.call('app-storage.getAppInfo') : {};
      const documents: Record<string, any> = generateDocuments(
        { ...manifest, ...(name && { name }), ...(description && { description }), ...(thumbnail && { thumbnail }) },
        publicUrl,
        { storages: hasAppStorage ? await ctx.call('app-storage.getStorages') : {} }
      );
      const document = documents[path];
      if (!document || path !== CLIENT_DOCUMENT) return document ?? null;

      const clientId = new URL(CLIENT_DOCUMENT, publicUrl).href;
      return {
        ...document,
        '@context': [...document['@context'], SECURITY_CONTEXT],
        publicKey: {
          id: `${clientId}#main-key`,
          owner: clientId,
          publicKeyPem: await ctx.call('agent.getPublicKey')
        }
      };
    }
  }
};

export default ClientDocumentsService;
