import fetch from 'node-fetch';
import { delay } from '@semapps/ldp';
import * as CONFIG from './config.ts';

const arrayOf = (value: any) => {
  // If the field is null-ish, we suppose there are no values.
  if (value === null || value === undefined) {
    return [];
  }
  // Return as is.
  if (Array.isArray(value)) {
    return value;
  }
  // Single value is made an array.
  return [value];
};

const fetchServer = (url: any, options = {}) => {
  if (!options.headers) options.headers = new fetch.Headers();

  switch (options.method) {
    case 'POST':
    case 'PATCH':
    case 'PUT':
      if (!options.headers.has('Accept')) options.headers.set('Accept', 'application/ld+json');
      if (!options.headers.has('Content-Type')) options.headers.set('Content-Type', 'application/ld+json');
      break;
    case 'DELETE':
      break;
    case 'GET':
    default:
      if (!options.headers.has('Accept')) options.headers.set('Accept', 'application/ld+json');
      break;
  }

  if (options.body && options.headers.get('Content-Type').includes('json')) {
    options.body = JSON.stringify(options.body);
  }

  return fetch(url, {
    method: options.method || 'GET',
    body: options.body,
    headers: options.headers
  })
    .then(response =>
      response.text().then(text => ({
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
        body: text
      }))
    )
    .then(({ status, statusText, headers, body }) => {
      let json;
      try {
        json = JSON.parse(body);
      } catch (e) {
        // not json, no big deal
      }
      return Promise.resolve({ status, statusText, headers, body, json });
    });
};

const fetchMails = async () => {
  const results = await fetch(CONFIG.MAILCATCHER_API_URL, {
    headers: {
      Accept: 'application/json'
    }
  });

  const json = await results.json();

  return json;
};

const clearMails = async () => {
  await fetch(CONFIG.MAILCATCHER_API_URL, {
    method: 'DELETE'
  });
};

/**
 * Call a callback and expect the result object to have all properties in `fieldNames`.
 * If not, try again after `delayMs` until `maxTries` is reached.
 * If `fieldNames` is `undefined`, the return value of `callback` is expected to not be
 * `undefined`.
 * @type {import("./utilTypes").waitForResource}
 */
const waitForResource = async (delayMs: any, fieldNames: any, maxTries: any, callback: any) => {
  for (let i = 0; i < maxTries; i += 1) {
    const result = await callback();
    // If a result (and the expected field, if required) is present, return.
    if (result !== undefined && arrayOf(fieldNames).every(fieldName => Object.keys(result).includes(fieldName))) {
      return result;
    }
    await delay(delayMs);
  }
  throw new Error(`Waiting for resource failed. No results after ${maxTries} tries`);
};

const tryUntilTimeout = async (fn: any, maxWait = 5000, waitBetween = 50) => {
  // eslint-disable-next-line no-async-promise-executor
  return new Promise(async (resolve, reject) => {
    let lastError: any = undefined;
    let shouldContinue = true;
    setTimeout(() => {
      const timeoutError = new Error(
        `Timeout exceeded.${lastError && ` See \`cause\` for most recent error: ${lastError.message}`}`
      );
      timeoutError.cause = lastError || 'Timeout exceeded';
      if (lastError?.stack) timeoutError.stack = lastError.stack;
      reject(timeoutError);
      shouldContinue = false;
    }, maxWait);

    while (shouldContinue) {
      try {
        const result = await fn(); // eslint-disable-line no-await-in-loop
        resolve(result);
        return;
      } catch (e) {
        lastError = e;
        await delay(waitBetween); // eslint-disable-line no-await-in-loop
      }
    }
  });
};

// The SAI modes are exclusive: adding to a container is acl:Create, modifying a resource acl:Update
const RIGHTS_MODES: Record<string, Record<string, string>> = {
  resource: { read: 'acl:Read', append: 'acl:Update', write: 'acl:Update', control: 'acl:Control' },
  container: { read: 'acl:Read', append: 'acl:Create', write: 'acl:Create', control: 'acl:Control' }
};

// Same result as webacl.resource.hasRights, but through all the authorizers
const hasPermissions = async (
  broker: any,
  resourceUri: string,
  rights: Record<string, boolean>,
  webId: string,
  type = 'resource'
) =>
  Object.fromEntries(
    await Promise.all(
      Object.keys(rights)
        .filter(right => rights[right])
        .map(async right => [
          right,
          await broker.call('permissions.has', { uri: resourceUri, type, mode: RIGHTS_MODES[type][right], webId })
        ])
    )
  );

export { arrayOf, fetchServer, fetchMails, clearMails, waitForResource, tryUntilTimeout, hasPermissions };
