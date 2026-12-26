import { Briefcase } from 'lucide-react';
import AppShell from '../../shells/AppShell';

const menuItems = [{ label: 'nav.hr', path: '/hr', icon: Briefcase }];

const HrLayout = () => <AppShell menuItems={menuItems} eyebrow="nav.hr" />;

export default HrLayout;
