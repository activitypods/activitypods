import { useGetList } from 'react-admin';

const useTrustedApps = () => {
  const { data } = useGetList('TrustedApp', { pagination: { page: 1, perPage: 1000 } });
  return data;
};

export default useTrustedApps;
