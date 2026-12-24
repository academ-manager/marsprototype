const supabase = require('../config/supabase');
const { notify } = require('./notify');

const activeUsers = async (role) => {
  const { data, error } = await supabase.from('users').select('id, full_name').eq('role', role).eq('status', 'active');
  if (error) throw error;
  return data ?? [];
};

// The same notification for every active person with this role.
const tellRole = async (role, type, data, link) => {
  const people = await activeUsers(role);
  await Promise.all(people.map((p) => notify(p.id, type, data, { link })));
};

module.exports = { activeUsers, tellRole };
