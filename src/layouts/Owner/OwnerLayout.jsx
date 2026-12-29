import { useSelector } from 'react-redux';
import { LayoutDashboard, ShieldAlert, Users, SlidersHorizontal, UserCog, Banknote, KeyRound, Gavel, ShoppingBag, CalendarClock, CalendarCheck, Calculator, ChartNoAxesColumn, FileText } from 'lucide-react';
import AppShell from '../../shells/AppShell';

const main = { label: 'nav.sectionMain', items: [
  { label: 'nav.overview', path: '/owner', icon: LayoutDashboard },
  { label: 'nav.violations', path: '/owner/violations', icon: ShieldAlert },
  { label: 'nav.penalties', path: '/owner/penalties', icon: Gavel },
  { label: 'nav.fines', path: '/owner/fines', icon: Banknote },
] };

const money = { label: 'nav.sectionMoney', items: [
  { label: 'nav.ownerMoney', path: '/owner/money', icon: ChartNoAxesColumn },
  { label: 'nav.moneyReport', path: '/owner/money-report', icon: FileText },
  { label: 'nav.purchaseRequests', path: '/owner/purchases', icon: ShoppingBag },
  { label: 'nav.payroll', path: '/owner/payroll', icon: Calculator },
  { label: 'nav.payDays', path: '/owner/pay-days', icon: CalendarCheck },
  { label: 'nav.paymentPlan', path: '/owner/payment-plan', icon: CalendarClock },
] };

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
  const sections = role === 'Owner' ? [main, money, crew, system, mine] : [main, money, crew, mine];
  return <AppShell sections={sections} eyebrow="eyebrow.owner" />;
};

export default OwnerLayout;
