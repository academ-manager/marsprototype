import { useSelector } from 'react-redux';
import { LayoutDashboard, ShieldAlert, Users, SlidersHorizontal, UserCog, Banknote, KeyRound, Gavel, PhoneCall, Headphones, ScrollText } from 'lucide-react';
import AppShell from '../../shells/AppShell';

const main = { label: 'nav.sectionMain', items: [
  { label: 'nav.overview', path: '/owner', icon: LayoutDashboard },
  { label: 'nav.violations', path: '/owner/violations', icon: ShieldAlert },
  { label: 'nav.penalties', path: '/owner/penalties', icon: Gavel },
  { label: 'nav.fines', path: '/owner/fines', icon: Banknote },
] };

// The report of the sales department (the CEO only).
const sales = { label: 'sales.nav.department', items: [
  { label: 'sales.nav.salesReport', path: '/owner/sales', icon: PhoneCall },
] };

// The calls of the sales department: the auditor decides, the CEO reads.
const callAudit = [
  { label: 'sales.nav.cases', path: '/owner/calls', icon: Headphones },
  { label: 'sales.nav.rules', path: '/owner/call-rules', icon: ScrollText },
];
const auditorSales = { label: 'sales.nav.department', items: callAudit };

const crew = { label: 'nav.sectionCrew', items: [
  { label: 'nav.staff', path: '/owner/staff', icon: Users, end: false },
] };

// Only the CEO changes things: accounts and rules.
const system = { label: 'nav.sectionSystem', items: [
  { label: 'nav.accounts', path: '/owner/accounts', icon: UserCog },
  { label: 'nav.rules', path: '/owner/rules', icon: SlidersHorizontal },
] };

const mine = { label: 'nav.sectionMine', items: [
  { label: 'nav.password', path: '/owner/password', icon: KeyRound },
] };

// The CEO (role Owner) sees everything; the auditor reads and gives penalties. Both change their own password.
const OwnerLayout = () => {
  const role = useSelector((state) => state.auth.user?.role);
  const sections = role === 'Owner' ? [main, { ...sales, items: [...sales.items, ...callAudit] }, crew, system, mine] : [main, auditorSales, crew, mine];
  return <AppShell sections={sections} eyebrow="eyebrow.owner" />;
};

export default OwnerLayout;
