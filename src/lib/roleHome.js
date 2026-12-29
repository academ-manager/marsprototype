// The first page of every role after signing in. Most roles use their own name ("/teacher"),
// the academic manager is shorter: "/academic", the auditor works in the CEO panel: "/owner",
// the branch manager is shorter too: "/branch".
const HOME = { AcademicManager: '/academic', Auditor: '/owner', BranchManager: '/branch' };

export const homePath = (role) => HOME[role] ?? `/${role?.toLowerCase() || 'student'}`;
