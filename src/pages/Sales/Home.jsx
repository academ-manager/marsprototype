import { lazy } from 'react';
import { useSalesRole } from './salesLogic';

const Overview = lazy(() => import('./Overview'));
const Leads = lazy(() => import('./Leads'));
const Winback = lazy(() => import('./Winback'));

// The first page of the sales panel: the managers see the numbers, an operator own leads, Winback the lost clients.
const Home = () => {
  const role = useSalesRole();
  if (role === 'CallOperator') return <Leads />;
  if (role === 'Winback') return <Winback />;
  return <Overview />;
};

export default Home;
