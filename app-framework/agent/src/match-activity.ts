import { arrayOf } from './jsonld.ts';

export type Fetcher = (resourceUri: string) => Promise<any>;
export type Matcher =
  | Record<string, any>
  | ((activity: any, fetcher: Fetcher) => Promise<{ match: boolean; dereferencedActivity: any }>);

/**
 * Match an activity against a pattern, as SemApps does.
 * The parts of the activity needed by the pattern are dereferenced with the fetcher.
 */
export const matchActivity = async (
  matcher: Matcher | '*',
  activity: any,
  fetcher: Fetcher
): Promise<{ match: boolean; dereferencedActivity: any }> => {
  if (!matcher) return { match: false, dereferencedActivity: activity };
  if (matcher === '*') return { match: true, dereferencedActivity: activity };
  if (typeof matcher === 'function') return matcher(activity, fetcher);

  let dereferencedActivity;
  if (typeof activity === 'string') {
    dereferencedActivity = await fetcher(activity);
    if (!dereferencedActivity) return { match: false, dereferencedActivity: activity };
  } else {
    dereferencedActivity = { ...activity };
  }

  for (const key of Object.keys(matcher)) {
    if (typeof matcher[key] === 'object' && !Array.isArray(matcher[key])) {
      const result = await matchActivity(matcher[key], dereferencedActivity[key], fetcher);
      if (!result.match) return { match: false, dereferencedActivity };
      dereferencedActivity[key] = result.dereferencedActivity;
    } else if (
      !dereferencedActivity[key] ||
      !arrayOf(dereferencedActivity[key]).some(value => arrayOf(matcher[key]).includes(value))
    ) {
      return { match: false, dereferencedActivity };
    }
  }

  return { match: true, dereferencedActivity };
};

const depth = (value: any): number =>
  Object(value) === value ? 1 + Math.max(-1, ...Object.values(value).map(depth)) : 0;

// The simplest patterns first, as in @activitypods/app, and the functions last
export const compareMatchers = (a: Matcher, b: Matcher) => {
  if (typeof a === 'function') return typeof b === 'function' ? 0 : 1;
  if (typeof b === 'function') return -1;
  return depth(a) - depth(b);
};
