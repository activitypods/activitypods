import { useContainers } from '@semapps/semantic-data-provider';
import useRealmContext from './useRealmContext';

// The data server of a group is added by the RealmContextProvider, with its WebID as key
const usePodContainers = () => {
  const { isGroup, data: pod } = useRealmContext() as any;
  const containers = useContainers(undefined, isGroup ? pod?.id : '@default');
  return isGroup && !pod?.id ? undefined : containers;
};

export default usePodContainers;
