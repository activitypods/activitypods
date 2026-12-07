import type { AccessControlProvider } from '@refinedev/core';
import { storagesResolver } from './storages';
import { arrayOf, DEFAULT_CONTEXT, findContainerUri, findPublicResources, resolveResourceTypes } from './utils';
import {
  canReadContainer,
  canShareContainer,
  canShareResource,
  canDeleteResource,
  canWriteContainer,
  canWriteResource,
  getGroupSpecialRights
} from './grants';
import { DataProviderConfig } from './types';

const CONTROLLED_ACTIONS = ['list', 'create', 'edit', 'delete', 'clone', 'share'];

// The data of the user and the data shared with them are not known in advance
const OPEN_LIST_STORAGES = ['@user', '@all', '@shared'];

/**
 * Refine access control provider for ActivityPods, to be given the same config as the data provider.
 * Listing a resource listed in configured storages only (not `@user`, `@shared` or `@all`) is allowed if the
 * access grants of the app, or the public grants of these storages, include `acl:Read` on all or some
 * resources of its container. Other reads are always allowed, as the Pod decides what is returned.
 * Writing is allowed if the access grants of the app, given by the logged-in user, include `acl:Create` on
 * the container (`create`, `clone`), `acl:Update` (`edit`) or `acl:Delete` (`delete`) on the resource, or as
 * creator access modes if the user created the resource. Managing the access (`share`, on a resource with `params.id`,
 * otherwise on the container where the resource is created) is allowed to the owner of the data, and to
 * the grantees allowed to delegate it.
 */
const accessControlProvider = ({
  resources,
  storages = {},
  authProvider,
  jsonContext = DEFAULT_CONTEXT
}: DataProviderConfig): AccessControlProvider => {
  const { getStorageUri } = storagesResolver({ resources, storages, jsonContext });

  return {
    can: async ({ resource, action, params }) => {
      if (!CONTROLLED_ACTIONS.includes(action)) return { can: true };
      const session = authProvider.getSession();

      if (action === 'list') {
        const resourceConfig = resource ? resources[resource] : undefined;
        const storageKeys = arrayOf(resourceConfig?.list?.storages ?? '@all');
        if (!resourceConfig || storageKeys.some(key => OPEN_LIST_STORAGES.includes(key))) return { can: true };
        const types = await resolveResourceTypes(resourceConfig, jsonContext);
        for (const storageUri of storageKeys.map(key => getStorageUri(key, session)!)) {
          const containerUri = await findContainerUri(storageUri, resourceConfig, types, session).catch(
            () => undefined
          );
          if (containerUri && (await canReadContainer(containerUri, session, [storageUri]))) return { can: true };
          const publicResources = await findPublicResources(storageUri, resourceConfig, types, session).catch(() => []);
          if (publicResources.length > 0) return { can: true };
        }
        return { can: false };
      }

      if (!session) return { can: false, reason: 'Not authenticated' };

      if (action === 'share' && params?.id) {
        return { can: await canShareResource(`${params.id}`, session) };
      }

      if (action === 'edit' || action === 'delete') {
        if (!params?.id) return { can: false };
        const storageUris = [session.webId, ...Object.values(storages).map(({ uri }) => uri)];
        const check = action === 'edit' ? canWriteResource : canDeleteResource;
        return { can: await check(`${params.id}`, session, storageUris) };
      }

      const resourceConfig = resource ? resources[resource] : undefined;
      const storageKey = resourceConfig?.create?.storage ?? '@user';
      if (!resourceConfig || storageKey === '@all' || storageKey === '@shared') return { can: false };
      // The share screen of the Pod provider finds the data of a type by its shape tree
      if (action === 'share' && !resourceConfig.shapeTreeUri) return { can: false };
      const storageUri = getStorageUri(storageKey, session)!;
      const types = await resolveResourceTypes(resourceConfig, jsonContext);
      const containerUri = await findContainerUri(storageUri, resourceConfig, types, session);
      if (!containerUri) return { can: false };
      if (action === 'share') {
        // Only the admins of a group may change the access to all the data of a type, the others share them one by one
        if (storageUri !== session.webId) {
          return { can: (await getGroupSpecialRights(storageUri, session)).includes('interop:ManageAccess') };
        }
        return { can: await canShareContainer(containerUri, session) };
      }
      return { can: await canWriteContainer(containerUri, session, [storageUri]) };
    },
    options: {
      buttons: { enableAccessControl: true, hideIfUnauthorized: true }
    }
  };
};

export default accessControlProvider;
