import { readFile, writeFile } from 'node:fs/promises';

export const MANIFEST_FILE = 'app-manifest.json';

export const SPECIAL_RIGHTS = {
  'apods:ReadInbox': { en: 'Read my inbox', fr: 'Lire ma boîte de réception' },
  'apods:ReadOutbox': { en: 'Read my outbox', fr: "Lire ma boîte d'envoi" },
  'apods:PostOutbox': { en: 'Post in my outbox', fr: "Poster dans ma boîte d'envoi" },
  'apods:CreateWacGroup': {
    en: 'Create and manage permissions groups',
    fr: 'Créer et gérer des groupes de permissions'
  },
  'apods:CreateCollection': { en: 'Create and manage collections', fr: 'Créer et gérer des collections' },
  'apods:UpdateWebId': { en: 'Update my identity (WebId)', fr: 'Modifier mon identité (WebId)' },
  'interop:ReadRoles': { en: 'See my roles and their members', fr: 'Voir mes rôles et leurs membres' },
  'apods:IssueCredentials': {
    en: 'Create links giving access to my data, in my name',
    fr: 'Créer en mon nom des liens donnant accès à mes données'
  }
};

export type SpecialRight = keyof typeof SPECIAL_RIGHTS;

export const ACCESS_MODES = [
  'acl:Read',
  'acl:Write',
  'acl:Append',
  'acl:Control',
  'acl:Create',
  'acl:Update',
  'acl:Delete'
];

export interface ShapeTreeNeed {
  shapeTreeUri: string;
  accessMode: string | string[];
  /** What the user may do on the data they created */
  creatorAccessMode?: string | string[];
  preferredScope?: string;
  /** The user picks or creates a single resource */
  singleInstance?: boolean;
  /** The resource is shared by the user: "public" and/or the key of a storage, whose owner is given read access */
  shareWith?: string | string[];
}

export type AccessNeed = ShapeTreeNeed | SpecialRight;

export type Necessity = 'required' | 'optional';

export type AccessNeeds = Partial<Record<Necessity, AccessNeed[]>>;

/** Key of the needs on the storage of the user. Other keys are storages whose URIs are given when generating the documents */
export const USER_STORAGE = '@user';

/** A string, or one string per language */
export type Translatable = string | Record<string, string>;

export interface AppManifest {
  $schema?: string;
  name: Translatable;
  description: Translatable;
  author?: string;
  thumbnail?: string;
  tosUri?: string;
  supportedLocales?: string[];
  accessNeeds: Record<string, AccessNeeds>;
}

// Before storages were introduced, the needs were directly in `accessNeeds`
const isLegacy = (accessNeeds: any) => Array.isArray(accessNeeds?.required) || Array.isArray(accessNeeds?.optional);

export const normalizeAccessNeeds = (accessNeeds: any): Record<string, AccessNeeds> =>
  isLegacy(accessNeeds) ? { [USER_STORAGE]: accessNeeds } : (accessNeeds ?? {});

export const isSpecialRight = (need: AccessNeed): need is SpecialRight => typeof need === 'string';

export const needKey = (need: AccessNeed) => (isSpecialRight(need) ? need : need.shapeTreeUri);

export const PUBLIC = 'public';

const isTranslatable = (value: any) =>
  (typeof value === 'string' && !!value) ||
  (typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length > 0 &&
    Object.values(value).every(v => typeof v === 'string' && v));

const validate = (manifest: any): string[] => {
  const errors = [];
  if (!isTranslatable(manifest?.name)) errors.push('"name" must be a non-empty string, or an object with one name per language');
  if (!manifest?.description) errors.push('"description" is missing');
  const storageKeys = Object.keys(normalizeAccessNeeds(manifest?.accessNeeds)).filter(key => key !== USER_STORAGE);
  for (const accessNeeds of Object.values(normalizeAccessNeeds(manifest?.accessNeeds)))
    for (const necessity of ['required', 'optional']) {
      for (const need of (accessNeeds as any)?.[necessity] ?? []) {
        if (typeof need === 'string') {
          if (!(need in SPECIAL_RIGHTS)) errors.push(`Unknown special right ${need}`);
        } else {
          if (!URL.canParse(need?.shapeTreeUri)) errors.push(`Invalid shapeTreeUri: ${need?.shapeTreeUri}`);
          const modes = [need?.accessMode].flat();
          if (!modes.length || !modes.every(mode => ACCESS_MODES.includes(mode))) {
            errors.push(`Invalid accessMode for ${need?.shapeTreeUri}`);
          }
          if (need?.creatorAccessMode !== undefined) {
            const creatorModes = [need.creatorAccessMode].flat();
            if (!creatorModes.length || !creatorModes.every(mode => ACCESS_MODES.includes(mode))) {
              errors.push(`Invalid creatorAccessMode for ${need?.shapeTreeUri}`);
            }
          }
          if (need?.singleInstance !== undefined && typeof need.singleInstance !== 'boolean') {
            errors.push(`Invalid singleInstance for ${need?.shapeTreeUri}`);
          }
          if (need?.shareWith !== undefined) {
            const targets = [need.shareWith].flat();
            if (!targets.length || !targets.every(target => target === PUBLIC || storageKeys.includes(target))) {
              errors.push(`shareWith of ${need?.shapeTreeUri} must be "${PUBLIC}" or the key of a storage`);
            }
            // Sharing all the resources of a shape tree would be too broad
            if (need.singleInstance !== true) errors.push(`shareWith of ${need?.shapeTreeUri} requires singleInstance`);
          }
        }
      }
    }
  return errors;
};

export const parseManifest = (json: string): AppManifest => {
  const manifest = JSON.parse(json);
  const errors = validate(manifest);
  if (errors.length) throw new Error(`Invalid ${MANIFEST_FILE}:\n- ${errors.join('\n- ')}`);
  return { ...manifest, accessNeeds: normalizeAccessNeeds(manifest.accessNeeds) };
};

export const readManifest = async (path: string = MANIFEST_FILE) => {
  let json;
  try {
    json = await readFile(path, 'utf8');
  } catch (e: any) {
    if (e.code === 'ENOENT') throw new Error(`${path} not found. Run "npx @activitypods/app-manifest init" first.`);
    throw e;
  }
  return parseManifest(json);
};

export const writeManifest = async (manifest: AppManifest, path: string = MANIFEST_FILE) => {
  await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
};

// The needs added or removed with the CLI are on the storage of the user
export const addNeed = (manifest: AppManifest, need: AccessNeed, necessity: Necessity) => {
  const cleaned = removeNeed(manifest, needKey(need));
  const userNeeds = cleaned.accessNeeds[USER_STORAGE] ?? {};
  return {
    ...cleaned,
    accessNeeds: {
      ...cleaned.accessNeeds,
      [USER_STORAGE]: { ...userNeeds, [necessity]: [...(userNeeds[necessity] ?? []), need] }
    }
  };
};

export const removeNeed = (manifest: AppManifest, key: string): AppManifest => ({
  ...manifest,
  accessNeeds: {
    ...manifest.accessNeeds,
    [USER_STORAGE]: Object.fromEntries(
      Object.entries(manifest.accessNeeds[USER_STORAGE] ?? {}).map(([necessity, needs]) => [
        necessity,
        needs.filter(need => needKey(need) !== key)
      ])
    )
  }
});
