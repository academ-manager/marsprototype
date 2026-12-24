import { lazy } from 'react';

const Overview = lazy(() => import('../Sales/Overview'));
const Fines = lazy(() => import('../Sales/Fines'));

// The CEO reads the report of the sales department and its fines (and can cancel a fine).
const Sales = () => (
  <div className="space-y-10">
    <Overview />
    <Fines />
  </div>
);

export default Sales;
