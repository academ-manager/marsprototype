import { ShoppingBag } from 'lucide-react';
import AppShell from '../../shells/AppShell';

const menuItems = [{ label: 'nav.purchaseRequests', path: '/branch', icon: ShoppingBag }];

const BranchLayout = () => <AppShell menuItems={menuItems} eyebrow="nav.branch" />;

export default BranchLayout;
