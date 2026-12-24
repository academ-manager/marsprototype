// The first page of every role after signing in. Most roles use their own name ("/teacher"),
// the academic manager is shorter: "/academic", the auditor works in the CEO panel: "/owner".
// The whole sales department works in one panel: "/sales" (each role sees its own pages).
const HOME = { AcademicManager: '/academic', Auditor: '/owner', HeadOfSales: '/sales', HeadOfCall: '/sales', CallOperator: '/sales', Winback: '/sales' };

export const homePath = (role) => HOME[role] ?? `/${role?.toLowerCase() || 'student'}`;
