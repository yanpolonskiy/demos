import seed from './seed.mjs';
import { handle as admin } from './admin.mjs';
import { handle as guest } from './guest.mjs';
import { handle as staff } from './staff.mjs';

export function createShift(now = Date.now()) {
  const offset = now - Date.parse(seed['/staff/floor'].at);
  const reads = JSON.parse(JSON.stringify(seed), (_, v) => {
    if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(v)) return v;
    const time = Date.parse(v);
    if (!Number.isFinite(time)) return v;
    const adjusted = new Date(time + offset).toISOString();
    return v.length === 10 ? adjusted.slice(0, 10) : adjusted;
  });
  const reservations = reads['/staff/reservations'].data.map(
    (r) => reads['/staff/reservations/' + r.id],
  );
  const visits = reads['/staff/floor'].seats
    .filter((s) => s.visit)
    .map((s) => reads['/staff/visits/' + s.visit.id]);
  const seats = reads['/admin/seats'].data;
  const guest = reads['/staff/guests'].data.find((g) => g.id === reads['/guest/profile'].id);
  for (const reservation of reservations) {
    if (reservation.guest?.id === guest.id) reservation.guest.name = guest.name;
  }
  return {
    reads,
    reservations,
    visits,
    seats,
    guest,
    tabletSeatId: reads['/tablet/table'].seat_id,
    tabletOrders: [],
    calls: [],
  };
}

export function dispatch(req) {
  const { path, role, method, state } = req;
  const get = method === 'GET';
  if (get && path === '/health') return { status: 'ok' };
  if (get && path === '/auth/me' && ['staff', 'admin'].includes(role)) return state.reads[role];
  if (path === '/auth/staff/act' && role === 'staff' && method === 'POST') {
    state.reads.staff.acting_staff =
      state.reads.staff.shift_staff.find((x) => x.id === req.body.staff_id) ?? null;
    return state.reads.staff;
  }
  const sharedDirectory =
    role === 'admin' && /^\/staff\/(venue|guests|merges|loyalty|tags)(\/|$)/.test(path);
  if (
    !path.startsWith('/' + role + '/') &&
    !sharedDirectory &&
    !(role === 'tablet' && get && path === '/guest/menu')
  )
    throw new Error('В демонстрации доступна только выбранная роль');
  if (get && (path === '/guest/push-config' || path === '/staff/push/config'))
    return { enabled: false, public_key: null, key_id: null };
  const result = admin(req);
  if (result !== undefined) return result;
  const reply =
    path.startsWith('/guest/') && !/^\/guest\/visits\//.test(path) ? guest(req) : staff(req);
  if (reply !== undefined) return reply;
  if (get && Object.hasOwn(state.reads, path)) return state.reads[path];
  throw new Error('Это действие недоступно в демо');
}
