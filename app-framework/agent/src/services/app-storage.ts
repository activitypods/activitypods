import { watch } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Errors, type ServiceSchema } from 'moleculer';
import PodFetcherMixin, { arrayOf } from '../mixins/pod-fetcher.ts';

// Name, description and icon of the app, which override those of the manifest
export interface AppInfo {
  name?: string;
  description?: string;
  thumbnail?: string;
}

export interface AppConfig extends AppInfo {
  podProviderUrl: string;
  storageWebId: string;
  storageUri?: string;
  configuredAt: string;
}

// The data space chosen during the configuration, before the app is registered on it
interface PendingStorage extends AppInfo {
  storageWebId: string;
  storageUri: string;
}

const getName = (actor: any): string | undefined =>
  [actor['foaf:name'], actor.name, actor['as:name'], actor.preferredUsername].flat().find(n => typeof n === 'string');

const getIcon = (actor: any): string | undefined =>
  [actor.icon, actor['as:icon'], actor.image, actor['as:image']]
    .flat()
    .map(image => (typeof image === 'string' ? image : (image?.url ?? image?.['as:url'])))
    .find(url => typeof url === 'string' && URL.canParse(url));

const cleanText = (value: unknown) => (typeof value === 'string' && value.trim()) || undefined;

const PROFILE_SHAPE_TREE = 'https://shapes.activitypods.org/shapetrees/as/Profile';
const ADMIN_RIGHTS = ['interop:ManageRoles', 'http://www.w3.org/ns/solid/interop#ManageRoles'];
const PUBLIC_DATA_CACHE = 60_000;
const MIN_REFRESH = 5_000;

// The collective storage to which the app is dedicated, chosen by its first admin on /configure
const AppStorageService: ServiceSchema = {
  name: 'app-storage',
  mixins: [PodFetcherMixin],
  settings: {
    dataDir: null,
    // Key of the access needs of the storage, in the manifest
    storageKey: null
  },
  dependencies: ['api'],
  async started() {
    const dataDir = this.settings.dataDir ?? this.broker.metadata.dataDir;
    if (!this.settings.storageKey) throw new Error('The storageKey setting of the app-storage service is required');
    this.configPath = path.join(dataDir, 'config.json');
    this.pendingPath = path.join(dataDir, 'pending-storage.json');
    await this.load();

    // Files edited or deleted by hand are taken into account without restarting
    let timeout: NodeJS.Timeout;
    this.watcher = watch(dataDir, (_event: string, filename: string | null) => {
      if (filename !== 'config.json' && filename !== 'pending-storage.json') return;
      clearTimeout(timeout);
      timeout = setTimeout(() => this.load().then(() => this.logger.info(`${filename} reloaded`)), 100);
    });

    await this.broker.call('api.addRoute', {
      route: {
        name: 'app-storage',
        path: '/api',
        mappingPolicy: 'restrict',
        bodyParsers: { json: true },
        aliases: {
          'GET /status': 'app-storage.status',
          'POST /configure': 'app-storage.configure',
          'POST /configure/storage': 'app-storage.prepare',
          'PUT /settings': 'app-storage.updateSettings'
        },
        // Forwarded to the Pod provider to check the rights of the user
        onBeforeCall(ctx: any, _route: any, req: any) {
          ctx.meta.authorization = req.headers.authorization;
        }
      }
    });
  },
  stopped() {
    this.watcher?.close();
  },
  methods: {
    // Called before the configuration is written: an error cancels it
    async onConfigured(_ctx, _storage: { storageWebId: string; storageUri: string }) {},
    async readJson(filePath: string) {
      try {
        return JSON.parse(await readFile(filePath, 'utf8'));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn(`Could not read ${filePath}`, e);
        return null;
      }
    },
    async load() {
      this.config = (await this.readJson(this.configPath)) as AppConfig | null;
      this.pending = (await this.readJson(this.pendingPath)) as PendingStorage | null;
      this.publicAccess = undefined;
      this.containerUris = new Map<string, string>();
    },
    // The data given to everyone by the admins, when the app was registered or later with the "Permissions" buttons.
    // The app is then open to visitors who are not logged in, and the members are asked to make their profile public.
    async getPublicAccess(ctx, refresh = false): Promise<{ data: boolean; profiles: boolean }> {
      if (!this.config) return { data: false, profiles: false };
      // A refresh is asked when coming back from the Pod provider, where the rights may have been changed
      if (this.publicAccess && Date.now() - this.publicAccess.checkedAt < (refresh ? MIN_REFRESH : PUBLIC_DATA_CACHE))
        return this.publicAccess.value;
      // A single check at a time
      this.publicAccessCheck ??= this.checkPublicAccess(ctx).finally(() => {
        this.publicAccessCheck = undefined;
      });
      return this.publicAccessCheck;
    },
    async checkPublicAccess(ctx): Promise<{ data: boolean; profiles: boolean }> {
      // Replaced when the config is reloaded, which happens right after the configuration as the file is written
      const containerUris: Map<string, string> = this.containerUris;
      const shapeTrees: string[] = await ctx.call('client-documents.getStorageShapeTrees', {
        storageKey: this.settings.storageKey
      });
      const readable = await Promise.all(
        shapeTrees.map(async shapeTreeUri => {
          try {
            let containerUri = containerUris.get(shapeTreeUri);
            if (!containerUri) {
              containerUri = await this.getContainerUri(ctx, this.config!.storageWebId, shapeTreeUri);
              if (!containerUri) return false;
              containerUris.set(shapeTreeUri, containerUri);
            }
            const res = await fetch(containerUri, { headers: { Accept: 'application/ld+json' } });
            return res.ok;
          } catch (e) {
            this.logger.warn(`Could not check if ${shapeTreeUri} is public`, e);
            return false;
          }
        })
      );
      const value = {
        data: readable.some(Boolean),
        profiles: readable[shapeTrees.indexOf(PROFILE_SHAPE_TREE)] ?? false
      };
      if (containerUris === this.containerUris) this.publicAccess = { value, checkedAt: Date.now() };
      return value;
    },
    // The token of the user is only sent to the Pod provider of the group, which checks it
    async checkAdmin(authorization?: string) {
      if (!authorization?.startsWith('Bearer '))
        throw new Errors.MoleculerClientError('Authentication required', 401, 'UNAUTHORIZED');

      const group = await this.fetchGroup(this.config!.storageWebId);
      const username = [group['foaf:nick'], group.preferredUsername].flat().find(n => typeof n === 'string');
      if (!username) throw new Errors.MoleculerServerError('The group has no username', 500, 'NO_USERNAME');

      const res = await fetch(new URL(`/.account/${username}/me`, new URL(this.config!.storageWebId).origin), {
        headers: { Accept: 'application/json', Authorization: authorization }
      });
      if (res.status === 401) throw new Errors.MoleculerClientError('Authentication required', 401, 'UNAUTHORIZED');
      if (!res.ok)
        throw new Errors.MoleculerClientError(`Could not check your rights (${res.status})`, 403, 'FORBIDDEN');
      const { specialRights } = await res.json();
      if (!arrayOf(specialRights).some((right: string) => ADMIN_RIGHTS.includes(right)))
        throw new Errors.MoleculerClientError('Only the admins of the group can change the settings', 403, 'FORBIDDEN');
    }
  },
  actions: {
    async status(ctx) {
      const publicAccess = await this.getPublicAccess(ctx, ctx.params?.refresh !== undefined);
      return {
        configured: !!this.config,
        storageWebId: this.config?.storageWebId,
        name: this.config?.name,
        description: this.config?.description,
        thumbnail: this.config?.thumbnail,
        // Without public data, only the members see the app, the others are asked to log in or join the group
        requireLogin: !publicAccess.data,
        publicProfiles: publicAccess.profiles
      };
    },
    // Only the admins of the group can change the settings
    async updateSettings(ctx) {
      const { name, description } = ctx.params;
      if (!this.config) throw new Errors.MoleculerClientError('The application is not configured', 403, 'FORBIDDEN');
      if (name !== undefined && !cleanText(name))
        throw new Errors.MoleculerClientError('The name cannot be empty', 400, 'BAD_REQUEST');
      if (description !== undefined && description !== null && typeof description !== 'string')
        throw new Errors.MoleculerClientError('description must be a string or null', 400, 'BAD_REQUEST');
      await this.checkAdmin(ctx.meta.authorization);

      if (name !== undefined) this.config.name = cleanText(name);
      // A null description restores the one of the manifest
      if (description !== undefined) this.config.description = cleanText(description);
      await writeFile(this.configPath, JSON.stringify(this.config, null, 2));
      return this.actions.status();
    },
    getAppInfo(): AppInfo {
      const { name, description, thumbnail } = this.config ?? this.pending ?? {};
      return { name, description, thumbnail };
    },
    // The storages targeted by the access needs of the manifest, by key
    async getStorages() {
      if (this.config && !this.config.storageUri) {
        // Configured before the storage URI was kept
        const storage = await this.fetchGroup(this.config.storageWebId);
        this.config.storageUri = storage['pim:storage'];
        await writeFile(this.configPath, JSON.stringify(this.config, null, 2));
      }
      const storageUri = this.config ? this.config.storageUri : this.pending?.storageUri;
      return storageUri ? { [this.settings.storageKey]: storageUri } : {};
    },
    // The name defaults to the one of the group
    async prepare(ctx): Promise<AppInfo> {
      const { storageWebId } = ctx.params;
      if (this.config) throw new Errors.MoleculerClientError('The application is already configured', 403, 'FORBIDDEN');

      const storage = await this.fetchGroup(storageWebId);
      if (!storage['pim:storage'])
        throw new Errors.MoleculerClientError('The group has no storage', 400, 'BAD_REQUEST');

      const previous: Partial<PendingStorage> = this.pending?.storageWebId === storageWebId ? this.pending : {};
      this.pending = {
        storageWebId,
        storageUri: storage['pim:storage'],
        name: cleanText(ctx.params.name) ?? previous.name ?? getName(storage),
        // A null description restores the one of the manifest
        description: 'description' in ctx.params ? cleanText(ctx.params.description) : previous.description,
        thumbnail: getIcon(storage)
      };
      await writeFile(this.pendingPath, JSON.stringify(this.pending, null, 2));
      return this.actions.getAppInfo();
    },
    async configure(ctx) {
      const { storageWebId } = ctx.params;
      if (this.config) throw new Errors.MoleculerClientError('The application is already configured', 403, 'FORBIDDEN');
      const storage = await this.fetchGroup(storageWebId);

      if (!(await this.findRegistrationUri(ctx, storage))) {
        throw new Errors.MoleculerClientError('The application is not registered on this storage', 403, 'FORBIDDEN');
      }

      await this.onConfigured(ctx, { storageWebId, storageUri: storage['pim:storage'] });

      this.config = {
        podProviderUrl: new URL(storageWebId).origin,
        storageWebId,
        storageUri: storage['pim:storage'],
        ...(this.pending?.storageWebId === storageWebId && {
          name: this.pending.name,
          description: this.pending.description,
          thumbnail: this.pending.thumbnail
        }),
        configuredAt: new Date().toISOString()
      };
      await writeFile(this.configPath, JSON.stringify(this.config, null, 2));
      if (this.pending) await rm(this.pendingPath, { force: true });
      this.pending = null;
      this.logger.info(`Application configured with storage ${storageWebId}`);

      return this.actions.status();
    }
  }
};

export default AppStorageService;
