import { watch } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Errors, type ServiceSchema } from 'moleculer';

// Name, description and icon of the app, which override those of the manifest
export interface AppSettings {
  name?: string;
  description?: string;
  thumbnail?: string;
}

export const cleanText = (value: unknown) => (typeof value === 'string' && value.trim()) || undefined;

const AppSettingsService: ServiceSchema = {
  name: 'app-settings',
  settings: {
    dataDir: null
  },
  dependencies: ['api'],
  async started() {
    const dataDir = this.settings.dataDir ?? this.broker.metadata.dataDir;
    await mkdir(dataDir, { recursive: true });
    this.settingsPath = path.join(dataDir, 'settings.json');
    await this.load();

    // Edited by hand without restarting
    let timeout: NodeJS.Timeout;
    this.watcher = watch(dataDir, (_event: string, filename: string | null) => {
      if (filename !== 'settings.json') return;
      clearTimeout(timeout);
      timeout = setTimeout(() => this.load().then(() => this.logger.info(`${filename} reloaded`)), 100);
    });

    await this.broker.call('api.addRoute', {
      route: {
        name: 'app-settings',
        path: '/api/settings',
        mappingPolicy: 'restrict',
        bodyParsers: { json: true },
        aliases: {
          'GET /': 'app-settings.get',
          'PUT /': 'app-settings.update'
        },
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
    async load() {
      try {
        this.appSettings = JSON.parse(await readFile(this.settingsPath, 'utf8'));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') this.logger.warn(`Could not read ${this.settingsPath}`, e);
        this.appSettings = {};
      }
    },
    async save(appSettings: AppSettings) {
      this.appSettings = appSettings;
      await writeFile(this.settingsPath, JSON.stringify(appSettings, null, 2));
    },
    // Overridden by the apps which have their own admins. With app-storage, the admins are those of the group.
    async checkAdmin(ctx) {
      if (this.broker.getLocalService('app-storage')) {
        await ctx.call('app-storage.checkAdmin', { authorization: ctx.meta.authorization });
      } else {
        throw new Errors.MoleculerClientError('The settings of this application cannot be changed', 403, 'FORBIDDEN');
      }
    }
  },
  actions: {
    get(): AppSettings {
      const { name, description, thumbnail } = this.appSettings;
      return { name, description, thumbnail };
    },
    async update(ctx) {
      const { name, description } = ctx.params;
      if (name !== undefined && !cleanText(name))
        throw new Errors.MoleculerClientError('The name cannot be empty', 400, 'BAD_REQUEST');
      if (description !== undefined && description !== null && typeof description !== 'string')
        throw new Errors.MoleculerClientError('description must be a string or null', 400, 'BAD_REQUEST');
      await this.checkAdmin(ctx);

      await this.save({
        ...this.appSettings,
        ...(name !== undefined && { name: cleanText(name) }),
        // A null description restores the one of the manifest
        ...(description !== undefined && { description: cleanText(description) })
      });
      return this.actions.get();
    },
    // Not exposed: called by the other services, which check the rights themselves
    async set(ctx) {
      const { name, description, thumbnail } = ctx.params;
      await this.save({ name: cleanText(name), description: cleanText(description), thumbnail });
      return this.actions.get();
    }
  }
};

export default AppSettingsService;
