import seed from './seed.mjs';
const copy = (value) => structuredClone(value);
const photo = (value) =>
  typeof value === 'string' && value.startsWith('data:image/') ? value : null;
const fail = (message) => {
  throw new Error(message);
};
const collectionPaths = [
  'news',
  'halls',
  'seats',
  'zones',
  'menu/categories',
  'menu/items',
  'tiers',
  'bowl-types',
  'brands',
  'flavors',
  'recipes',
  'products',
  'privileges',
  'staff',
  'devices',
  'staff-schedule',
];
const defaults = {
  'menu/categories': { sort: 0, hidden: false, art: null, photo_url: null },
  'menu/items': {
    description: '',
    hidden: false,
    recipe_id: null,
    sort: 0,
    photo_url: null,
    mix_photo_url: null,
  },
  halls: { sort: 0, plan: null },
  zones: { sort: 0 },
  seats: {
    guest_name: null,
    description: null,
    zone_id: null,
    amenities: [],
    bookable_by_guests: true,
    shape: 'rect',
    x: 0,
    y: 0,
    w: 80,
    h: 80,
    rotation: 0,
    active: true,
    sort: null,
  },
  staff: { active: true, is_owner: false, has_pin: false },
};
function rows(state, key) {
  if (key === 'seats') return (state.seats ??= []);
  return (state.reads[`/admin/${key}`] ??= { data: [] }).data;
}
function sync(state) {
  const reads = state.reads;
  for (const prefix of ['guest', 'staff']) {
    const menu = reads[`/${prefix}/menu`];
    if (menu) {
      for (const [key, property] of [
        ['menu/categories', 'categories'],
        ['menu/items', 'items'],
        ['tiers', 'tiers'],
        ['bowl-types', 'bowl_types'],
      ]) {
        if (reads[`/admin/${key}`])
          menu[property] = copy(
            rows(state, key).filter((row) => !row.hidden && row.active !== false),
          ).map((row) => {
            if (property === 'items') {
              const previous = menu.items?.find((item) => item.id === row.id);
              const recipe = reads['/admin/recipes']?.data.find(
                (recipe) => recipe.id === row.recipe_id,
              );
              row.mix_flavors = recipe
                ? recipe.components.map((component) => component.flavor_name).filter(Boolean)
                : (previous?.mix_flavors ?? []);
            }
            if ('photo_url' in row) row.photo_url = photo(row.photo_url);
            if ('mix_photo_url' in row) row.mix_photo_url = photo(row.mix_photo_url);
            return row;
          });
      }
      if (menu.items && menu.categories)
        menu.items = menu.items.filter((item) =>
          menu.categories.some((category) => category.id === item.category_id),
        );
      if (prefix === 'staff' && reads['/admin/recipes'])
        menu.recipes = copy(rows(state, 'recipes'));
      for (const recipe of menu.recipes ?? []) recipe.photo_url = photo(recipe.photo_url);
    }
    const venue = reads[`/${prefix}/venue`];
    if (venue) {
      const settings = reads['/admin/venue'] ?? {};
      for (const key of Object.keys(venue))
        if (key in settings && key !== 'texts') venue[key] = copy(settings[key]);
      if (reads['/admin/flags'])
        venue.capabilities = {
          flavor_tree: reads['/admin/flags'].flavor_tree_for_guests,
          proportions: reads['/admin/flags'].proportions_for_guests,
        };
      if ('show_floor_plan_to_guests' in settings)
        venue.show_floor_plan = settings.show_floor_plan_to_guests;
      if (reads['/admin/texts'])
        venue.texts = Object.fromEntries(
          reads['/admin/texts'].data.map((row) => [row.key, row.value ?? row.default ?? '']),
        );
      if (state.seats)
        venue.max_party_size = Math.max(
          0,
          ...state.seats
            .filter((seat) => seat.active !== false && seat.bookable_by_guests !== false)
            .map((seat) => seat.capacity),
        );
    }
  }
  reads['/admin/seats'] = { data: state.seats ?? [] };
  for (const path of ['/staff/floor', '/guest/seats/availability']) {
    if (reads[path] && reads['/admin/halls']) reads[path].halls = copy(rows(state, 'halls'));
  }
  const availability = reads['/guest/seats/availability'];
  if (availability && reads['/admin/venue']?.show_floor_plan_to_guests !== undefined)
    availability.show_floor_plan = reads['/admin/venue'].show_floor_plan_to_guests;
  for (const prefix of ['guest', 'staff'])
    if (reads[`/${prefix}/halls`])
      reads[`/${prefix}/halls`] = copy(reads['/admin/halls'] ?? { data: [] });
  if (reads['/admin/staff-schedule'])
    reads['/staff/schedule'] = copy(reads['/admin/staff-schedule']);
  if (reads['/admin/tobacco-stock'])
    reads['/staff/tobacco-stock'] = copy(reads['/admin/tobacco-stock']);
  if (reads['/staff/tags'] && reads['/admin/tags'])
    reads['/staff/tags'] = copy(reads['/admin/tags']);
}
const dateString = (date) => date.toISOString().slice(0, 10);
export function venueDay(instant, settings) {
  const timezone = settings.timezone ?? 'Europe/Moscow';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  let result = `${values.year}-${values.month}-${values.day}`;
  const weekday = new Date(`${result}T12:00:00Z`)
    .toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })
    .toLowerCase();
  const hours = settings.opening_hours?.[weekday];
  if (
    hours?.length === 2 &&
    hours[1] < hours[0] &&
    Number(values.hour) < Number(hours[1].slice(0, 2))
  )
    result = dateString(new Date(Date.parse(`${result}T00:00:00Z`) - 86400000));
  return result;
}
function report(state, path, query) {
  const settings = state.reads['/admin/venue'] ?? {};
  const timezone = settings.timezone ?? 'Europe/Moscow';
  const from = query.get('from') ?? dateString(new Date());
  const to = query.get('to') ?? from;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to)
    fail('Неверный период');
  const day = (visit) => venueDay(visit.opened_at, settings);
  const all = (state.visits ?? []).filter((visit) => !visit.merged_into_visit_id);
  const select = (a, b) => all.filter((visit) => day(visit) >= a && day(visit) <= b);
  const selected = select(from, to);
  const participants = (visit) => visit.participants ?? visit.guests ?? [];
  const guestId = (participant) => participant.guest?.id ?? participant.guest_id ?? participant.id;
  const totals = (a, b) => {
    const visits = select(a, b);
    const counts = new Map();
    for (const visit of visits)
      for (const id of new Set(participants(visit).map(guestId).filter(Boolean)))
        counts.set(id, (counts.get(id) ?? 0) + 1);
    return {
      from: a,
      to: b,
      visits: visits.length,
      unique_guests: counts.size,
      repeat_guests_share: counts.size
        ? [...counts.values()].filter((count) => count > 1).length / counts.size
        : 0,
      new_guests: [...counts.keys()].filter(
        (id) =>
          !all.some(
            (visit) =>
              day(visit) < a &&
              participants(visit).some((participant) => guestId(participant) === id),
          ),
      ).length,
      hookahs: visits.reduce(
        (sum, visit) =>
          sum +
          (visit.hookahs ?? []).filter((hookah) => ['served', 'finished'].includes(hookah.status))
            .length,
        0,
      ),
    };
  };
  if (path.endsWith('/visits')) {
    const limit = Number(query.get('limit') ?? 50),
      offset = Number(query.get('offset') ?? 0);
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isInteger(offset) ||
      offset < 0
    )
      fail('Неверная страница');
    return {
      from,
      to,
      timezone,
      total: selected.length,
      limit,
      offset,
      data: selected
        .sort((a, b) => b.opened_at.localeCompare(a.opened_at) || b.id.localeCompare(a.id))
        .slice(offset, offset + limit)
        .map((visit) => {
          const seat = visit.seat ?? state.seats.find((item) => item.id === visit.seat_id);
          return {
            id: visit.id,
            opened_at: visit.opened_at,
            closed_at: visit.closed_at ?? null,
            seat_name: seat?.name ?? '',
            seat_kind: seat?.kind ?? 'table',
            guest_names: participants(visit)
              .map((participant) => participant.guest?.name ?? participant.name)
              .filter(Boolean),
          };
        }),
    };
  }
  const granularity = query.get('granularity') ?? 'week';
  const compare = query.get('compare_to') ?? 'previous_period';
  if (
    !['day', 'week', 'month'].includes(granularity) ||
    !['none', 'previous_period', 'previous_year'].includes(compare)
  )
    fail('Неверные параметры отчёта');
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
  if (length > 3660) fail('Слишком большой период');
  const previousDate = (value) => {
    if (compare !== 'previous_year')
      return dateString(new Date(Date.parse(value) - length * 86400000));
    const [year, month, dayOfMonth] = value.split('-').map(Number);
    return dateString(
      new Date(
        Date.UTC(
          year - 1,
          month - 1,
          Math.min(dayOfMonth, new Date(Date.UTC(year - 1, month, 0)).getUTCDate()),
        ),
      ),
    );
  };
  const series = [];
  for (let cursor = new Date(`${from}T00:00:00Z`); dateString(cursor) <= to;) {
    const start = dateString(cursor),
      end = new Date(cursor);
    if (granularity === 'week') end.setUTCDate(end.getUTCDate() + (7 - (end.getUTCDay() || 7)));
    if (granularity === 'month') end.setUTCMonth(end.getUTCMonth() + 1, 0);
    const finish = dateString(end) > to ? to : dateString(end);
    const current = totals(start, finish);
    series.push({
      bucket_start: start,
      visits: current.visits,
      new_guests: current.new_guests,
      previous_visits:
        compare === 'none' ? null : totals(previousDate(start), previousDate(finish)).visits,
    });
    cursor = new Date(Date.parse(finish) + 86400000);
  }
  return {
    current: totals(from, to),
    previous: compare === 'none' ? null : totals(previousDate(from), previousDate(to)),
    granularity,
    series,
  };
}
export function handle({ method, path, query = new URLSearchParams(), body, state, role }) {
  const shared = ['/guest/menu', '/staff/menu', '/guest/venue', '/staff/venue'];
  if (!path.startsWith('/admin/') && !shared.includes(path)) return undefined;
  if (path.startsWith('/admin/') && !['admin', 'owner'].includes(role))
    fail('Доступ только владельцу');
  state.reads ??= {};
  if (shared.includes(path)) {
    sync(state);
    return copy(state.reads[path]);
  }
  if (method === 'GET' && ['/admin/report', '/admin/report/visits'].includes(path))
    return report(state, path, query);
  if (method === 'GET' && path === '/admin/seats') return { data: copy(state.seats ?? []) };
  if (method === 'GET' && path === '/admin/staff-schedule') {
    const from = query.has('from') ? Date.parse(query.get('from')) : -Infinity;
    const to = query.has('to') ? Date.parse(query.get('to')) : Infinity;
    if (Number.isNaN(from) || Number.isNaN(to) || from >= to) fail('Неверный период графика');
    return {
      data: copy(
        rows(state, 'staff-schedule')
          .filter((shift) => Date.parse(shift.starts_at) < to && Date.parse(shift.ends_at) > from)
          .sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
      ),
    };
  }
  if (method === 'GET') {
    if (state.reads[path] !== undefined) return copy(state.reads[path]);
    if (seed[path] !== undefined) return copy((state.reads[path] = copy(seed[path])));
    if (path === '/admin/devices') return copy((state.reads[path] = { data: [] }));
    if (path === '/admin/instance') return copy((state.reads[path] = { update_time: '09:00' }));
    if (path === '/admin/license')
      return copy(
        (state.reads[path] = {
          installation_id: null,
          kind: 'trial',
          mode: 'normal',
          license_until: null,
          offline_until: null,
          lease_until: null,
          last_lease_at: null,
          server_reachable: false,
          update_to: null,
          min_version: null,
          min_version_deadline: null,
          message: 'Учебное демо: лицензирование не подключено',
          version: 'demo',
        }),
      );
    if (/^\/admin\/products\/[^/]+\/codes$/.test(path)) return { data: [] };
    fail('Данные недоступны в демо');
  }
  if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body)))
    fail('Неверные данные');
  if (path === '/admin/flags') {
    if (
      Object.entries(body).some(
        ([key, value]) =>
          !['flavor_tree_for_guests', 'proportions_for_guests'].includes(key) ||
          typeof value !== 'boolean',
      )
    )
      fail('Неверный переключатель');
    Object.assign((state.reads[path] ??= {}), body);
    sync(state);
    return null;
  }
  if (['/admin/seats/layout', '/admin/seats/order'].includes(path)) {
    const layout = path.endsWith('layout');
    if (
      !Array.isArray(body?.seats) ||
      !body.seats.length ||
      new Set(body.seats.map((seat) => seat.id)).size !== body.seats.length
    )
      fail('Неверные места');
    if (layout && !rows(state, 'halls').some((hall) => hall.id === body.hall_id))
      fail('Зал не найден');
    const keys = layout ? ['x', 'y', 'w', 'h', 'rotation'] : ['sort'];
    const updates = body.seats.map((input) => {
      const seat = rows(state, 'seats').find((item) => item.id === input.id);
      if (!seat || (layout && seat.hall_id !== body.hall_id)) fail('Место не найдено');
      for (const key of keys) {
        const value = input[key];
        if (
          key === 'sort'
            ? value !== null && (!Number.isInteger(value) || value < 0)
            : !Number.isFinite(value) ||
              Math.abs(value) > (key === 'rotation' ? 360 : 1000000) ||
              (['w', 'h'].includes(key) && value < 0)
        )
          fail('Неверная геометрия');
      }
      return [seat, Object.fromEntries(keys.map((key) => [key, input[key]]))];
    });
    for (const [seat, update] of updates) Object.assign(seat, update);
    sync(state);
    return { data: copy(updates.map(([seat]) => seat)) };
  }
  if (path === '/admin/loyalty/preview') fail('Предпросмотр изменения уровней недоступен в демо');
  const movement = path.match(/^\/admin\/tobacco-stock\/([^/]+)\/movements$/);
  if (movement && method === 'POST') {
    if (
      !['count', 'receive', 'consume'].includes(body?.kind) ||
      !Number.isInteger(body.grams) ||
      body.grams < 0 ||
      body.grams > 2147483647 ||
      (body.kind !== 'count' && body.grams === 0)
    )
      fail('Неверное количество граммов');
    const stock = state.reads['/admin/tobacco-stock']?.data.find(
      (item) => item.product_id === movement[1],
    );
    if (!stock) fail('Товар не найден');
    if (body.kind !== 'count' && stock.grams === null) fail('Сначала пересчитайте остаток');
    const grams =
      body.kind === 'count'
        ? body.grams
        : stock.grams + (body.kind === 'receive' ? body.grams : -body.grams);
    if (grams < 0 || grams > 2147483647) fail('Недостаточно остатка или превышен предел');
    stock.grams = grams;
    sync(state);
    return copy(stock);
  }
  if (path === '/admin/license/check' || path === '/admin/license/activate') {
    if (path.endsWith('activate') && !body?.key?.trim()) fail('Введите ключ');
    return copy(state.reads['/admin/license']);
  }
  const key = collectionPaths.find(
    (key) => path === `/admin/${key}` || path.startsWith(`/admin/${key}/`),
  );
  if (key) {
    const list = rows(state, key),
      suffix = path.slice(`/admin/${key}`.length).split('/').filter(Boolean),
      id = suffix[0];
    const existing = id ? list.find((item) => item.id === id) : undefined;
    if (id && !existing) fail('Запись не найдена');
    if (key === 'seats' && id) {
      const visits = (state.visits ?? []).filter(
        (visit) => (visit.seat?.id ?? visit.seat_id) === id,
      );
      const reservations = (state.reservations ?? []).filter(
        (reservation) => (reservation.seat?.id ?? reservation.seat_id) === id,
      );
      if (method === 'DELETE' && (visits.length || reservations.length))
        fail('На месте есть визиты или брони');
      if (existing.active !== false && body?.active === false) {
        if (visits.some((visit) => !visit.closed_at && !visit.merged_into_visit_id))
          fail('На месте гости. Сначала закройте стол');
        if (
          reservations.some(
            (reservation) =>
              ['pending', 'accepted'].includes(reservation.status) &&
              !reservation.released_at &&
              Date.parse(reservation.ends_at) > Date.now(),
          )
        )
          fail('На месте есть брони. Перенесите их');
      }
    }
    if (suffix[1] === 'pin-reset') {
      existing.has_pin = false;
      return null;
    }
    if (suffix[1] === 'tablet-pairing') {
      if (method === 'PUT')
        return { code: '123456', expires_at: new Date(Date.now() + 300000).toISOString() };
      if (method === 'POST') state.tabletSeatId = id;
      return null;
    }
    if (suffix[1] === 'delete' && key === 'zones') {
      if (
        body.target_zone_id !== null &&
        !list.some((zone) => zone.id === body.target_zone_id && zone.id !== id)
      )
        fail('Зона не найдена');
      for (const seat of state.seats ?? [])
        if (seat.zone_id === id) seat.zone_id = body.target_zone_id;
      list.splice(list.indexOf(existing), 1);
      sync(state);
      return null;
    }
    if (suffix[1] === 'photo' || suffix[1] === 'detail-photo' || suffix[1] === 'plan') {
      if (method !== 'DELETE') fail('Загрузка файлов недоступна в демо');
      existing[
        suffix[1] === 'plan'
          ? 'plan'
          : suffix[1] === 'detail-photo'
            ? 'detail_photo_url'
            : 'photo_url'
      ] = null;
      sync(state);
      return null;
    }
    if (method === 'DELETE') {
      if (key === 'halls' && (state.seats ?? []).some((seat) => seat.hall_id === id))
        fail('В зале есть места: перенесите их в другой зал или удалите');
      if (
        key === 'menu/categories' &&
        rows(state, 'menu/items').some((item) => item.category_id === id)
      )
        fail('В категории есть позиции');
      list.splice(list.indexOf(existing), 1);
      sync(state);
      return null;
    }
    if (!id && method === 'PUT' && Array.isArray(body?.data)) {
      const next = body.data.map((input) => ({
        ...list.find((item) => item.id === input.id),
        ...input,
        id: input.id ?? crypto.randomUUID(),
      }));
      state.reads[path] = { data: next };
      sync(state);
      return null;
    }
    if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
      if (key === 'staff-schedule') {
        const employee =
          rows(state, 'staff').find((employee) => employee.id === body?.staff_id) ??
          state.reads['/admin/shift-roles']?.data.find(
            (employee) => employee.id === body?.staff_id,
          );
        if (!employee || employee.active === false) fail('Сотрудник не найден');
        if (
          !Number.isFinite(Date.parse(body.starts_at)) ||
          !Number.isFinite(Date.parse(body.ends_at)) ||
          Date.parse(body.ends_at) <= Date.parse(body.starts_at)
        )
          fail('Конец смены должен быть позже начала');
        if (
          body.role !== undefined &&
          !(employee.available_roles ?? employee.roles ?? []).includes(body.role)
        )
          fail('Роль недоступна сотруднику');
      }
      if (body?.name !== undefined && !body.name.trim()) fail('Введите название');
      if (
        key === 'menu/items' &&
        (!rows(state, 'menu/categories').some((category) => category.id === body.category_id) ||
          !Number.isInteger(body.price) ||
          body.price < 0)
      )
        fail('Неверная категория или цена');
      if (
        key === 'seats' &&
        (!rows(state, 'halls').some((hall) => hall.id === body.hall_id) ||
          !Number.isInteger(body.capacity) ||
          body.capacity < 1)
      )
        fail('Неверный зал или вместимость');
      const item = existing ?? { ...defaults[key], id: crypto.randomUUID() };
      Object.assign(item, body);
      if (key === 'menu/categories') item.art = body.art ?? null;
      if (!existing) list.push(item);
      sync(state);
      return copy(item);
    }
  }
  if (method === 'PUT' || method === 'PATCH') {
    if (body === undefined) fail('Нужны данные');
    state.reads[path] = { ...state.reads[path], ...copy(body) };
    sync(state);
    return copy(state.reads[path]);
  }
  fail('Действие недоступно в демо');
}
