// A tiny Supabase in memory for tests that need no database. It knows only the calls our finance code uses.
// tables: { name: [rows] }. Joined fields are written into the rows as they should come back.
// functions: { name: (args) => data } stands in for the SQL functions.
export const fakeSupabase = (tables, unique = {}, functions = {}) => ({
  rpc: async (name, args) => ({ data: functions[name](args), error: null }),
  from(name) {
    const rows = (tables[name] ??= []);
    const filters = [];
    const orders = [];
    let slice = [0, 1000];
    let action = () => {
      const found = rows.filter((row) => filters.every((f) => f(row)));
      found.sort((a, b) => orders.reduce((r, c) => r || (a[c] < b[c] ? -1 : Number(a[c] > b[c])), 0));
      return { data: found.slice(...slice), error: null };
    };
    const compare = (test) => (column, value) => {
      const time = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : v);
      filters.push((row) => test(time(row[column]), time(value)));
      return query;
    };
    const query = {
      select: () => query,
      eq: compare((a, b) => a === b),
      lt: compare((a, b) => a < b),
      lte: compare((a, b) => a <= b),
      gte: compare((a, b) => a >= b),
      in: (column, values) => { filters.push((row) => values.includes(row[column])); return query; },
      order: (column) => { orders.push(column); return query; },
      limit: (n) => { slice = [0, n]; return query; },
      range: (from, to) => { slice = [from, to + 1]; return query; },
      insert: (row) => {
        action = () => {
          const key = unique[name];
          if (key && rows.some((r) => r[key] === row[key])) return { data: null, error: { code: '23505' } };
          const saved = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row };
          rows.push(saved);
          return { data: [saved], error: null };
        };
        return query;
      },
      upsert: (row, { onConflict }) => {
        action = () => {
          const keys = onConflict.split(',');
          const found = rows.find((r) => keys.every((k) => r[k] === row[k]));
          if (found) Object.assign(found, row);
          else rows.push({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row });
          return { data: found ? [found] : rows.slice(-1), error: null };
        };
        return query;
      },
      delete: () => {
        action = () => {
          const found = rows.filter((row) => filters.every((f) => f(row)));
          found.forEach((row) => rows.splice(rows.indexOf(row), 1));
          return { data: found, error: null };
        };
        return query;
      },
      update: (change) => {
        action = () => {
          const found = rows.filter((row) => filters.every((f) => f(row)));
          found.forEach((row) => Object.assign(row, change));
          return { data: found, error: null };
        };
        return query;
      },
      single: () => query.maybeSingle(),
      maybeSingle: async () => { const { data, error } = structuredClone(action()); return { data: data?.[0] ?? null, error }; },
      // Like the real one, it gives copies: a later change of a row does not change an old answer.
      then: (resolve, reject) => Promise.resolve().then(() => structuredClone(action())).then(resolve, reject),
    };
    return query;
  },
});
