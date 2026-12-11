export { default as englishMessages } from './en';
export { default as frenchMessages } from './fr';

type Messages = Record<string, any>;

const isObject = (value: unknown): value is Messages =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Deep merge of messages, the last ones win: mergeMessages(englishMessages, appMessages) */
export const mergeMessages = (...sources: Messages[]): Messages =>
  sources.reduce<Messages>((merged, source) => {
    for (const [key, value] of Object.entries(source)) {
      merged[key] = isObject(value) && isObject(merged[key]) ? mergeMessages(merged[key], value) : value;
    }
    return merged;
  }, {});
