const pick = (value, keys) => Object.fromEntries(keys.map((key) => [key, value[key] ?? null]));
const seatView = (seat) =>
  pick(seat, [
    'id',
    'hall_id',
    'guest_name',
    'kind',
    'capacity',
    'description',
    'sort',
    'shape',
    'x',
    'y',
    'w',
    'h',
    'rotation',
    'amenities',
  ]);
const visitView = (visit) => ({
  ...pick(visit, ['id', 'opened_at', 'closed_at']),
  seat: seatView(visit.seat),
});
const active = (reservation) => ['pending', 'accepted', 'seated'].includes(reservation.status);
const overlaps = (a, b) =>
  Date.parse(a.starts_at) < Date.parse(b.ends_at) &&
  Date.parse(b.starts_at) < Date.parse(a.ends_at);
const fail = (message) => {
  throw new Error(message);
};
const editable = (reservation) => {
  if (!['pending', 'accepted'].includes(reservation.status)) fail('Бронь уже нельзя изменить');
  if (Date.parse(reservation.starts_at) <= Date.now()) fail('Бронь уже началась');
};
const reservationView = (reservation, detail = false) => {
  const result = {
    ...pick(reservation, [
      'id',
      'seat_id',
      'starts_at',
      'ends_at',
      'party_size',
      'comment',
      'status',
      'source',
      'has_preorder',
      'ready_on_arrival',
      'visit_id',
    ]),
    seat: seatView(reservation.seat),
    preorder_packed: !!reservation.preorder?.hookahs.some((h) =>
      h.bowls.some((b) => b.packed_before_seating),
    ),
  };
  if (detail) {
    result.preorder = reservation.preorder ? structuredClone(reservation.preorder) : null;
    for (const item of [...(result.preorder?.hookahs ?? []), ...(result.preorder?.lines ?? [])])
      sanitizePreorder(item);
  }
  return result;
};

function sanitizePreorder(item) {
  delete item.seat_name;
  delete item.components;
  delete item.reservation_guest_name;
  if (item.smokers) item.smokers = [];
  for (const bowl of item.bowls ?? []) bowl.components = [];
  for (const component of item.wish?.recipe?.components ?? []) component.brand_id = null;
  return item;
}

export function handle({ method, path, query = new URLSearchParams(), body = {}, state, editId }) {
  if (
    !path.startsWith('/guest/') ||
    ['/guest/venue', '/guest/menu', '/guest/flavor-tree'].includes(path) ||
    /^\/guest\/visits\//.test(path)
  )
    return undefined;
  const reads = state.reads ?? {};
  const own = (reservation) => reservation.guest?.id === state.guest?.id;
  const reservations = state.reservations ?? [];
  const visits = state.visits ?? [];
  const myVisit = (visit) => visit.participants?.some((g) => g.id === state.guest?.id);
  const findReservation = (id) =>
    reservations.find((r) => r.id === id && own(r)) ?? fail('Бронь не найдена');
  const menu = reads['/guest/menu'] ?? { items: [], tiers: [], bowl_types: [] };
  const profile = () => ({
    ...reads['/guest/profile'],
    ...state.guestProfile,
    id: state.guest.id,
    name: state.guest.name,
  });
  const guestHookahs = (visit) =>
    (visit.hookahs ?? [])
      .filter((h) => h.smokers?.some((g) => g.id === state.guest.id))
      .map((h) => ({
        id: h.id,
        tier_id: h.tier.id,
        tier_name: h.tier.name,
        bowl_type_id: h.bowl_type.id,
        bowl_type_name: h.bowl_type.name,
        strength: h.strength,
        wish_summary: h.wish.kind === 'text' ? 'Пожелание гостя' : h.wish.summary,
        bowls: h.bowls
          .filter((b) => b.served_at)
          .map((b) => ({
            id: b.id,
            served_at: b.served_at,
            flavors: b.components
              .map((c) => c.flavor_name ?? c.product?.flavor?.name ?? '')
              .filter(Boolean),
          })),
        my_rating: state.guestRatings?.find((r) => r.hookah_id === h.id) ?? null,
      }));
  const history = () =>
    visits
      .filter(
        (v) =>
          myVisit(v) ||
          guestHookahs(v).length ||
          v.orders?.some((o) => o.lines.some((l) => l.owner_guest_id === state.guest.id)),
      )
      .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))
      .map((v) => ({
        visit: visitView(v),
        hookahs: guestHookahs(v),
        lines: (v.orders ?? [])
          .flatMap((o) => o.lines)
          .filter((l) => l.owner_guest_id === state.guest.id && l.status !== 'cancelled')
          .map((l) => ({
            menu_item_id: l.menu_item.id,
            name: l.menu_item.name,
            quantity: l.quantity,
          })),
      }));
  const busy = (seat, interval, except) =>
    reservations.some(
      (r) => r.id !== except && r.seat_id === seat.id && active(r) && overlaps(r, interval),
    ) ||
    visits.some(
      (v) =>
        !v.closed_at &&
        v.seat.id === seat.id &&
        overlaps(
          {
            starts_at: v.opened_at,
            ends_at:
              reservations.find((r) => r.id === v.reservation_id)?.ends_at ??
              new Date(
                Date.parse(v.opened_at) +
                  (reads['/guest/venue']?.default_reservation_minutes ?? 120) * 60000,
              ).toISOString(),
          },
          interval,
        ),
    );
  const validateReservation = (input, previous) => {
    const seat = state.seats.find((s) => s.id === input.seat_id) ?? fail('Место не найдено');
    if (
      (!previous || previous.seat_id !== input.seat_id) &&
      (!seat.active || !seat.bookable_by_guests)
    )
      fail('Место недоступно для брони');
    if (
      !Number.isInteger(input.party_size) ||
      input.party_size < 1 ||
      input.party_size > seat.capacity
    )
      fail('Превышена вместимость места');
    if (
      !Number.isFinite(Date.parse(input.starts_at)) ||
      !Number.isFinite(Date.parse(input.ends_at)) ||
      Date.parse(input.ends_at) <= Date.parse(input.starts_at)
    )
      fail('Неверный интервал');
    if (
      (!previous || input.starts_at !== previous.starts_at) &&
      (Date.parse(input.starts_at) < Math.floor(Date.now() / 60000) * 60000 ||
        Date.parse(input.starts_at) > Date.now() + 31 * 86400000)
    )
      fail('Недопустимая дата брони');
    if (busy(seat, input, previous?.id)) fail('Место занято');
    return seat;
  };
  if (path === '/guest/seats/availability' && method === 'GET') {
    const input = Object.fromEntries(query);
    const party = Number(input.party_size);
    if (
      !Number.isInteger(party) ||
      party < 1 ||
      !(Date.parse(input.ends_at) > Date.parse(input.starts_at))
    )
      fail('Неверный интервал или число гостей');
    const editing = editId && reservations.find((r) => r.id === editId && own(r) && active(r));
    const base = reads[path] ?? {};
    const seats = state.seats.filter((s) => s.active && s.bookable_by_guests);
    return {
      show_floor_plan: base.show_floor_plan ?? true,
      halls: (base.halls ?? reads['/staff/floor']?.halls ?? []).filter((h) =>
        seats.some((s) => s.hall_id === h.id),
      ),
      seats: seats.map((s) => ({
        seat: seatView(s),
        status: s.capacity < party ? 'too_small' : busy(s, input, editing?.id) ? 'busy' : 'free',
      })),
    };
  }
  if (path === '/guest/reservations') {
    if (method === 'GET') {
      const period = query.get('period') ?? 'upcoming';
      if (!['upcoming', 'past'].includes(period)) fail('Неверный период');
      const future = (r) => active(r) && Date.parse(r.ends_at) > Date.now();
      return {
        data: reservations
          .filter((r) => own(r) && future(r) === (period === 'upcoming'))
          .sort(
            (a, b) =>
              (Date.parse(a.starts_at) - Date.parse(b.starts_at)) * (period === 'past' ? -1 : 1),
          )
          .map((r) => reservationView(r)),
        meta: { next_cursor: null },
      };
    }
    if (method === 'POST') {
      if (profile().profile_complete === false) fail('Завершите профиль');
      const seat = validateReservation(body);
      if (
        reservations.filter((r) => own(r) && active(r) && Date.parse(r.ends_at) > Date.now())
          .length >= 3
      )
        fail('Уже есть три предстоящие брони');
      const reservation = {
        ...pick(body, ['seat_id', 'starts_at', 'ends_at', 'party_size']),
        comment: body.comment ?? '',
        id: crypto.randomUUID(),
        seat,
        guest: state.guest,
        contact_name: state.guest.name,
        contact_phone: state.guest.phone,
        source: 'guest_app',
        status: reads['/guest/venue']?.booking_mode === 'confirm' ? 'pending' : 'accepted',
        channel: null,
        tags: [],
        has_preorder: false,
        ready_on_arrival: false,
        visit_id: null,
        preorder: null,
      };
      (state.reservations ??= []).push(reservation);
      return reservationView(reservation);
    }
  }
  const match = path.match(
    /^\/guest\/reservations\/([^/]+)(?:\/(cancel|preorder\/(hookahs|lines)))?$/,
  );
  if (match) {
    const r = findReservation(match[1]);
    if (method === 'GET' && !match[2]) return reservationView(r, true);
    if (method === 'PATCH' && !match[2]) {
      editable(r);
      const input = { ...r, ...body };
      const seat = validateReservation(input, r);
      const changed = ['seat_id', 'starts_at', 'ends_at', 'party_size'].some(
        (key) => r[key] !== input[key],
      );
      Object.assign(r, pick(input, ['seat_id', 'starts_at', 'ends_at', 'party_size', 'comment']), {
        seat,
      });
      if (changed && reads['/guest/venue']?.booking_mode === 'confirm') r.status = 'pending';
      return reservationView(r);
    }
    if (method === 'POST' && match[2] === 'cancel') {
      editable(r);
      r.status = 'cancelled';
      if (r.preorder) {
        r.preorder.status = 'cancelled';
        for (const item of [...r.preorder.hookahs, ...r.preorder.lines]) item.status = 'cancelled';
      }
      return reservationView(r);
    }
    if (method === 'POST' && match[3]) {
      editable(r);
      let item;
      if (match[3] === 'lines') {
        if (!Number.isInteger(body.quantity) || body.quantity < 1 || body.quantity > 20)
          fail('Количество от 1 до 20');
        const menuItem =
          menu.items.find((i) => i.id === body.menu_item_id) ?? fail('Позиция не найдена');
        item = {
          id: crypto.randomUUID(),
          menu_item: menuItem,
          quantity: body.quantity,
          owner_guest_id: state.guest.id,
          status: 'ordered',
        };
      } else {
        const tier = menu.tiers.find((t) => t.id === body.tier_id) ?? fail('Тариф не найден');
        const bowl =
          menu.bowl_types.find((b) => b.id === body.bowl_type_id) ?? fail('Чаша не найдена');
        if (
          !Number.isInteger(body.strength) ||
          body.strength < 1 ||
          body.strength > 10 ||
          !['recipe', 'last_time', 'text', 'tree'].includes(body.wish_kind)
        )
          fail('Неверное пожелание');
        const recipes = reads['/staff/recipes']?.data ?? menu.recipes ?? [];
        const recipe = recipes.find((x) => x.id === body.recipe_id) ?? null;
        if (body.wish_kind === 'recipe' && !recipe) fail('Микс не найден');
        if (
          body.wish_kind === 'tree' &&
          (!Array.isArray(body.tree?.directions) || !body.tree.directions.length)
        )
          fail('Выберите вкусы');
        if (body.wish_kind === 'text' && (!body.text?.trim() || body.text.length > 500))
          fail('Укажите пожелание до 500 символов');
        if (
          body.wish_kind === 'last_time' &&
          !history().some((v) =>
            v.hookahs.some((h) => h.bowls.some((b) => b.id === body.source_bowl_id)),
          )
        )
          fail('Микс не найден');
        item = {
          id: crypto.randomUUID(),
          order_id: null,
          visit_id: null,
          reservation_id: r.id,
          number: (r.preorder?.hookahs.length ?? 0) + 1,
          tier,
          bowl_type: bowl,
          strength: body.strength,
          wish: {
            kind: body.wish_kind,
            summary:
              recipe?.name ??
              (body.wish_kind === 'text'
                ? body.text
                : body.wish_kind === 'last_time'
                  ? 'Как в прошлый раз'
                  : 'По вкусам'),
            text: body.text ?? null,
            recipe,
            tree: body.tree ?? null,
          },
          status: 'preordered',
          bowls: [],
          set: null,
          smokers: [state.guest],
          queued_at: null,
          is_preorder: true,
          ready_on_arrival: r.ready_on_arrival,
          undo: null,
        };
      }
      r.preorder ??= {
        id: crypto.randomUUID(),
        source: 'guest_app',
        status: 'open',
        hookahs: [],
        lines: [],
      };
      if (match[3] === 'hookahs') item.order_id = r.preorder.id;
      r.preorder[match[3]].push(item);
      r.has_preorder = true;
      return sanitizePreorder(structuredClone(item));
    }
  }
  const remove = path.match(/^\/guest\/preorder\/(hookahs|lines)\/([^/]+)$/);
  if (remove && method === 'DELETE') {
    const r =
      reservations.find((r) => own(r) && r.preorder?.[remove[1]].some((i) => i.id === remove[2])) ??
      fail('Позиция не найдена');
    editable(r);
    r.preorder[remove[1]] = r.preorder[remove[1]].filter((i) => i.id !== remove[2]);
    r.preorder.hookahs.forEach((h, i) => {
      h.number = i + 1;
    });
    r.has_preorder = [...r.preorder.hookahs, ...r.preorder.lines].some(
      (i) => i.status !== 'cancelled',
    );
    return null;
  }
  if (path === '/guest/active-visit' && method === 'GET') {
    const visit = visits
      .filter(
        (v) =>
          !v.closed_at &&
          myVisit(v) &&
          (!query.get('seat_id') || v.seat.id === query.get('seat_id')),
      )
      .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))[0];
    return visit ? visitView(visit) : null;
  }
  if (path === '/guest/history' && method === 'GET')
    return { data: history(), meta: { next_cursor: null } };
  if (path === '/guest/history/last-mix' && method === 'GET') {
    const h = history()
      .flatMap((v) => v.hookahs)
      .find((h) => h.bowls.length);
    if (!h) {
      if (reads[path]) return reads[path];
      throw Object.assign(new Error('Микс не найден'), { status: 404 });
    }
    return {
      bowl_id: h.bowls[0].id,
      flavors: h.bowls[0].flavors,
      unavailable_flavors: [],
      strength: h.strength,
      tier_id: h.tier_id,
      bowl_type_id: h.bowl_type_id,
      last_feedback: h.my_rating?.strength_feedback ?? null,
    };
  }
  if (path === '/guest/ratings' && method === 'POST') {
    if (
      !Number.isInteger(body.score) ||
      body.score < 1 ||
      body.score > 5 ||
      (body.staff_score != null &&
        (!Number.isInteger(body.staff_score) || body.staff_score < 1 || body.staff_score > 5)) ||
      body.comment?.length > 500 ||
      (body.strength_feedback != null &&
        !['weaker', 'right', 'stronger'].includes(body.strength_feedback))
    )
      fail('Неверная оценка');
    const entry = history().find(
      (v) => v.visit.closed_at && v.hookahs.some((h) => h.id === body.hookah_id && h.bowls.length),
    );
    if (!entry) fail('Кальян не найден');
    if (state.guestRatings?.some((r) => r.hookah_id === body.hookah_id)) fail('Уже оценено');
    const rating = {
      ...pick(body, ['hookah_id', 'score', 'staff_score', 'strength_feedback', 'comment']),
      created_at: new Date().toISOString(),
    };
    (state.guestRatings ??= []).push(rating);
    return rating;
  }
  if (path === '/guest/profile') {
    if (method === 'GET') return profile();
    if (method === 'PATCH') {
      if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80)
        fail('Имя от 1 до 80 символов');
      state.guest.name = body.name.trim();
      return profile();
    }
    if (method === 'DELETE') {
      if (body.confirmation !== 'УДАЛИТЬ') fail('Введите УДАЛИТЬ');
      for (const r of reservations.filter(
        (r) => own(r) && active(r) && Date.parse(r.starts_at) > Date.now(),
      )) {
        r.status = 'cancelled';
        if (r.preorder) {
          r.preorder.status = 'cancelled';
          for (const item of [...r.preorder.hookahs, ...r.preorder.lines])
            item.status = 'cancelled';
        }
      }
      state.guestProfile = { ...profile(), name: '', profile_complete: false };
      state.guest.name = '';
      return null;
    }
  }
  if (/^\/guest\/profile\/photo\/[^/]+$/.test(path) && method === 'DELETE') {
    if (profile().photo_id !== path.split('/').at(-1)) fail('Фотография не найдена');
    state.guestProfile = { ...profile(), photo_id: null, photo_url: null };
    return null;
  }
  if (path === '/guest/notifications' && method === 'GET')
    return (
      state.guestNotifications ??
      reads[path] ?? { data: [], unread: 0, meta: { next_cursor: null } }
    );
  if (path === '/guest/notifications/read' && method === 'POST') {
    const list = (state.guestNotifications ??= structuredClone(
      reads['/guest/notifications'] ?? { data: [], meta: { next_cursor: null } },
    ));
    for (const item of list.data) item.read_at ??= new Date().toISOString();
    list.unread = 0;
    return null;
  }
  if (path === '/guest/notices' && method === 'GET')
    return {
      data: (reads[path]?.data ?? []).filter((n) => !state.guestNoticeAcks?.includes(n.id)),
    };
  const ack = path.match(/^\/guest\/notices\/([^/]+)\/ack$/);
  if (ack && method === 'POST') {
    if (!(reads['/guest/notices']?.data ?? []).some((n) => n.id === ack[1]))
      fail('Сообщение не найдено');
    (state.guestNoticeAcks ??= []).push(ack[1]);
    return null;
  }
  if (path === '/guest/push-config' && method === 'GET')
    return (
      state.guestPushConfig ??
      reads[path] ?? { enabled: false, public_key: '', key_id: '', subscribed: false }
    );
  if (path === '/guest/push-config' && method === 'PATCH') {
    if (typeof body.visit_invites !== 'boolean') fail('Неверное согласие');
    if (!state.guestPushConfig?.subscribed) fail('Нет подписки');
    state.guestPushConfig.visit_invites = body.visit_invites;
    return null;
  }
  if (path === '/guest/push-subscriptions') {
    if (method === 'POST') {
      if (!body.endpoint || !body.key_id || !body.keys?.auth || !body.keys?.p256dh)
        fail('Неверная подписка');
      state.guestPushConfig = {
        ...(reads['/guest/push-config'] ?? {}),
        subscribed: true,
        visit_invites: false,
      };
      return null;
    }
    if (method === 'DELETE') {
      state.guestPushConfig = {
        ...(reads['/guest/push-config'] ?? {}),
        subscribed: false,
        visit_invites: false,
      };
      return null;
    }
  }
  return undefined;
}
