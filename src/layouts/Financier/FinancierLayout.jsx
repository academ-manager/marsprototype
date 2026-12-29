import { LayoutDashboard, CreditCard, Wallet, History, GraduationCap, Receipt, BarChart3, PhoneCall, Scale, ShoppingBag, CalendarClock, CalendarCheck, Calculator, FileText } from 'lucide-react';
import AppShell from '../../shells/AppShell';

const menuItems = [
  { label: 'nav.overview', path: '/financier', icon: LayoutDashboard },
  { label: 'nav.payments', path: '/financier/payments', icon: CreditCard },
  { label: 'nav.salaries', path: '/financier/salaries', icon: Wallet },
  { label: 'nav.debts', path: '/financier/debts', icon: History },
  { label: 'nav.debtCalls', path: '/financier/debt-calls', icon: PhoneCall },
  { label: 'nav.cashCheck', path: '/financier/cash-check', icon: Scale },
  { label: 'nav.students', path: '/financier/students', icon: GraduationCap },
  { label: 'nav.expenses', path: '/financier/expenses', icon: Receipt },
  { label: 'nav.purchaseRequests', path: '/financier/purchases', icon: ShoppingBag },
  { label: 'nav.payroll', path: '/financier/payroll', icon: Calculator },
  { label: 'nav.payDays', path: '/financier/pay-days', icon: CalendarCheck },
  { label: 'nav.paymentPlan', path: '/financier/payment-plan', icon: CalendarClock },
  { label: 'nav.moneyReport', path: '/financier/money-report', icon: FileText },
  { label: 'nav.reports', path: '/financier/reports', icon: BarChart3 },
];

const FinancierLayout = () => <AppShell menuItems={menuItems} eyebrow="eyebrow.finance" search />;

export default FinancierLayout;
