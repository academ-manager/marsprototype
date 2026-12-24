import { useSelector } from 'react-redux';
import { LayoutDashboard, PhoneCall, Users, Headphones, Banknote, SlidersHorizontal, RotateCcw } from 'lucide-react';
import AppShell from '../../shells/AppShell';

// One panel for the whole sales department; every role sees only its own pages.
//   Head of Sales: everything + the team and the settings (fine X, repeat calls, branches)
//   Head of Call: the overview, shares out the leads, the calls, the fines
//   Call operator: own leads, own calls, own fines
//   Winback: the lost clients, own calls
const overview = { label: 'nav.overview', path: '/sales', icon: LayoutDashboard };
const leads = { label: 'sales.nav.leads', path: '/sales/leads', icon: PhoneCall };
const calls = { label: 'sales.nav.calls', path: '/sales/calls', icon: Headphones };
const winback = { label: 'sales.nav.winback', path: '/sales/winback', icon: RotateCcw };
const fines = { label: 'nav.fines', path: '/sales/fines', icon: Banknote };
const team = { label: 'sales.nav.team', path: '/sales/team', icon: Users };
const settings = { label: 'nav.settings', path: '/sales/settings', icon: SlidersHorizontal };

const MENU = {
  HeadOfSales: [
    { label: 'nav.sectionMain', items: [overview, leads, calls, winback, fines] },
    { label: 'nav.sectionSystem', items: [team, settings] },
  ],
  HeadOfCall: [{ label: 'nav.sectionMain', items: [overview, leads, calls, winback, fines] }],
  CallOperator: [{ label: 'nav.sectionMain', items: [{ ...leads, path: '/sales' }, calls, fines] }],
  Winback: [{ label: 'nav.sectionMain', items: [{ ...winback, path: '/sales' }, calls] }],
};

const SalesLayout = () => {
  const role = useSelector((state) => state.auth.user?.role);
  return <AppShell sections={MENU[role] ?? []} eyebrow="eyebrow.sales" />;
};

export default SalesLayout;
