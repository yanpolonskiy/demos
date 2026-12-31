import { venueDay } from './admin.mjs';
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();
const requireValue = (value, message = 'Запись не найдена') => {
  if (!value) throw new Error(message);
  return value;
};
const find = (list, value) => requireValue(list.find((item) => item.id === value));

export function handle({ method, path, query = new URLSearchParams(), body = {}, state, role }) {
  if (
    !/^\/(staff|tablet)\//.test(path) &&
    !/^\/guest\/visits\/[^/]+\/(orders|table-calls)$/.test(path)
  )
    return;
  if (/^\/(staff|tablet)\/(menu|venue|flavor-tree)$/.test(path)) return;
  const visits = (state.visits ??= []);
  const reservations = (state.reservations ??= []);
  const seats = (state.seats ??= []);
  const calls = (state.calls ??= []);
  const requests = (state.tabletOrders ??= []);
  const reads = (state.reads ??= {});
  const menu = reads['/guest/menu'] ?? reads['/staff/menu'] ?? {};
  const active = (seatId) => visits.find((v) => !v.closed_at && v.seat.id === seatId);
  const seat = (seatId) => find(seats, seatId);
  const openVisit = (visitId) => {
    const visit = find(visits, visitId);
    requireValue(!visit.closed_at, 'Визит закрыт');
    if (role === 'guest')
      requireValue(
        visit.participants.some((g) => g.id === state.guest?.id),
        'Визит не найден',
      );
    if (role === 'tablet') requireValue(visit.seat.id === state.tabletSeatId, 'Другой стол');
    return visit;
  };
  const allHookahs = () => [
    ...visits.flatMap((v) => v.hookahs ?? []),
    ...reservations
      .filter((r) => ['accepted', 'pending'].includes(r.status))
      .flatMap((r) => r.preorder?.hookahs ?? []),
  ];
  const allLines = () => visits.flatMap((v) => v.orders.flatMap((o) => o.lines));
  const createVisit = (seatId, reservation) => {
    const place = seat(seatId);
    requireValue(place.active !== false && !active(seatId), 'Место занято или выключено');
    const visit = {
      id: id(),
      seat: place,
      reservation_id: reservation?.id ?? null,
      opened_at: now(),
      closed_at: null,
      closed_by: null,
      merged_into_visit_id: null,
      party_size: reservation?.party_size ?? body.party_size ?? null,
      participants: reservation?.guest ? [structuredClone(reservation.guest)] : [],
      orders: [],
      hookahs: [],
      warnings: [],
    };
    if (reservation?.preorder) {
      visit.orders.push(reservation.preorder);
      visit.hookahs = reservation.preorder.hookahs;
      for (const h of visit.hookahs) {
        h.visit_id = visit.id;
        h.seat_name = place.name;
        if (h.status === 'preordered') h.status = 'queued';
      }
    }
    visits.push(visit);
    state.tabletSeatId = seatId;
    if (reservation) {
      reservation.status = 'seated';
      reservation.visit_id = visit.id;
      reservation.seat = place;
      reservation.seat_id = seatId;
    }
    return visit;
  };
  const createOrder = (visit, input, source) => {
    requireValue((input.lines?.length ?? 0) + (input.hookahs?.length ?? 0) > 0, 'Пустой заказ');
    requireValue(
      (input.lines?.length ?? 0) <= 50 && (input.hookahs?.length ?? 0) <= 20,
      'Слишком большой заказ',
    );
    const orderId = id();
    const lines = (input.lines ?? []).map((line) => {
      requireValue(
        Number.isInteger(line.quantity) &&
          line.quantity > 0 &&
          line.quantity <= (source === 'staff' ? 100 : 20),
        'Некорректное количество',
      );
      return {
        id: id(),
        menu_item: find(menu.items ?? [], line.menu_item_id),
        quantity: line.quantity,
        owner_guest_id: source === 'guest_app' ? state.guest.id : (input.owner_guest_id ?? null),
        status: 'ordered',
        visit_id: visit.id,
        seat_name: visit.seat.name,
      };
    });
    const hookahs = (input.hookahs ?? []).map((wish, index) => {
      requireValue(
        Number.isInteger(wish.strength) && wish.strength >= 1 && wish.strength <= 10,
        'Некорректная крепость',
      );
      const recipe =
        (menu.recipes ?? reads['/staff/recipes']?.data ?? []).find(
          (r) => r.id === wish.recipe_id,
        ) ?? null;
      return {
        id: id(),
        order_id: orderId,
        visit_id: visit.id,
        reservation_id: visit.reservation_id,
        number: visit.hookahs.length + index + 1,
        seat_name: visit.seat.name,
        tier: find(menu.tiers ?? [], wish.tier_id),
        bowl_type: find(menu.bowl_types ?? [], wish.bowl_type_id),
        strength: wish.strength,
        wish: {
          kind: wish.wish_kind ?? 'text',
          summary: wish.text ?? recipe?.name ?? 'На вкус мастера',
          text: wish.text ?? null,
          recipe,
          tree: wish.tree ?? null,
        },
        status: 'queued',
        bowls: [],
        set: null,
        smokers: source === 'guest_app' ? [structuredClone(state.guest)] : [],
        queued_at: now(),
        is_preorder: false,
        ready_on_arrival: false,
        undo: null,
      };
    });
    const order = { id: orderId, source, status: 'open', lines, hookahs };
    visit.orders.push(order);
    visit.hookahs.push(...hookahs);
    return order;
  };
  const addCall = (visit, seatId) => {
    requireValue(['waiter', 'hookah_master', 'coals'].includes(body.kind), 'Некорректный вызов');
    const existing = calls.find(
      (c) => c.seat_id === seatId && c.kind === body.kind && !c.acknowledged_at,
    );
    if (existing) return existing;
    const call = {
      id: id(),
      kind: body.kind,
      called_at: now(),
      visit_id: visit?.id ?? null,
      seat_id: seatId,
      seat_name: seat(seatId).name,
    };
    calls.push(call);
    return call;
  };

  const guests = (state.guests ??= [
    ...new Map(
      [
        ...(state.guest ? [state.guest] : []),
        ...(reads['/staff/guests']?.data ?? []),
        ...Object.entries(reads)
          .filter(([key]) => /^\/staff\/guests\/[^/]+$/.test(key))
          .map(([, guest]) => guest),
      ].map((guest) => [
        guest.id,
        {
          visits_count: 0,
          loyalty: null,
          likes: [],
          usual_strength: null,
          last_strength_feedback: null,
          notes: [],
          recent_visits: [],
          no_show_with_ready_on_arrival: 0,
          ...guest,
        },
      ]),
    ).values(),
  ]);
  const guestById = (guestId) => find(guests, guestId);
  const validText = (text, max) =>
    requireValue(
      typeof text === 'string' && text.trim().length > 0 && text.length <= max,
      'Некорректный текст',
    );
  const phone = (value) => {
    if (value == null || value === '') return null;
    requireValue(typeof value === 'string', 'Некорректный номер');
    let digits = value.replace(/\D/g, '');
    if (digits.length === 10) digits = `7${digits}`;
    if (digits.length === 11 && digits[0] === '8') digits = `7${digits.slice(1)}`;
    requireValue(/^7\d{10}$/.test(digits), 'Некорректный номер');
    return `+${digits}`;
  };
  const newNote = (text) => {
    validText(text, 1000);
    const staff = reads.staff?.acting_staff ?? reads.staff?.shift_staff?.[0];
    return {
      id: id(),
      text,
      author: staff ?? {
        id: reads.staff?.subject_id ?? '00000000-0000-4000-8000-000000000001',
        name: reads.staff?.name ?? 'Демо-сотрудник',
        display_name: reads.staff?.name ?? 'Демо-сотрудник',
        roles: reads.staff?.roles ?? [],
      },
      created_at: now(),
      can_delete: true,
    };
  };
  if (path === '/staff/guests') {
    if (method === 'GET') {
      const search = (query.get('q') ?? '').trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
      requireValue(
        !search || (search.length >= 2 && search.length <= 80),
        'Для поиска нужно от 2 до 80 символов',
      );
      const digits = search.replace(/\D/g, '');
      return {
        data: guests
          .filter(
            (g) =>
              !search ||
              g.name
                .toLocaleLowerCase('ru')
                .replaceAll('ё', 'е')
                .split(/\s+/)
                .some((word) => word.startsWith(search)) ||
              (digits.length >= 2 && g.phone?.replace(/\D/g, '').includes(digits)),
          )
          .slice(0, 20),
      };
    }
    if (method === 'POST') {
      validText(body.name, 80);
      const normalizedPhone = phone(body.phone);
      if (body.note != null && body.note !== '') validText(body.note, 1000);
      const guest = {
        id: id(),
        kind: 'stub',
        name: body.name.trim(),
        phone: normalizedPhone,
        level: null,
        discount_percent: null,
        last_visit_at: null,
        favorite_summary: null,
        visits_count: 0,
        loyalty: null,
        likes: [],
        usual_strength: null,
        last_strength_feedback: null,
        notes: body.note ? [newNote(body.note)] : [],
        recent_visits: [],
        no_show_with_ready_on_arrival: 0,
      };
      guests.unshift(guest);
      return guest;
    }
  }
  let guestMatch = path.match(/^\/staff\/guests\/([^/]+)(?:\/(notes|history)(?:\/([^/]+))?)?$/);
  if (guestMatch) {
    const guest = guestById(guestMatch[1]);
    if (!guestMatch[2] && method === 'GET') return guest;
    if (!guestMatch[2] && method === 'PATCH') {
      requireValue(guest.kind === 'stub', 'Можно редактировать только гостя без аккаунта');
      requireValue(body.name !== undefined || body.phone !== undefined, 'Нет изменений');
      if (body.name !== undefined) validText(body.name, 80);
      const nextPhone = body.phone === undefined ? guest.phone : phone(body.phone);
      if (body.name !== undefined) guest.name = body.name.trim();
      guest.phone = nextPhone;
      for (const visit of visits)
        for (const participant of visit.participants)
          if (participant.id === guest.id)
            Object.assign(participant, { name: guest.name, phone: guest.phone });
      for (const reservation of reservations)
        if (reservation.guest?.id === guest.id)
          Object.assign(reservation.guest, { name: guest.name, phone: guest.phone });
      return guest;
    }
    if (guestMatch[2] === 'notes') {
      if (method === 'POST' && !guestMatch[3]) {
        const note = newNote(body.text);
        guest.notes.unshift(note);
        return note;
      }
      const note = find(guest.notes, guestMatch[3]);
      requireValue(note.can_delete, 'Нет права менять заметку');
      if (method === 'PATCH') {
        validText(body.text, 1000);
        note.text = body.text;
        return note;
      }
      if (method === 'DELETE') {
        guest.notes.splice(guest.notes.indexOf(note), 1);
        return null;
      }
    }
    if (guestMatch[2] === 'history' && method === 'GET')
      return {
        data: visits
          .filter((v) => v.participants.some((g) => g.id === guest.id))
          .filter((v) => !query.get('visit_id') || v.id === query.get('visit_id'))
          .slice()
          .reverse()
          .map((visit) => ({
            visit,
            hookahs: visit.hookahs,
            lines: visit.orders.flatMap((o) => o.lines),
            ratings: [],
            privilege_handouts: [],
          })),
        meta: { next_cursor: null },
      };
  }
  const moveMatch = path.match(/^\/staff\/visits\/([^/]+)\/move(\/undo)?$/);
  if (moveMatch && method === 'POST') {
    if (moveMatch[2]) {
      const undo = state.visitMoveUndos?.[moveMatch[1]];
      requireValue(undo && Date.now() <= undo.expires, 'Нет доступной отмены пересадки');
      for (const saved of undo.visits) Object.assign(find(visits, saved.id), saved);
      for (const saved of undo.reservations) Object.assign(find(reservations, saved.id), saved);
      for (const saved of undo.calls) Object.assign(find(calls, saved.id), saved);
      delete state.visitMoveUndos[moveMatch[1]];
      return find(visits, moveMatch[1]);
    }
    const source = openVisit(moveMatch[1]);
    const destination = seat(body.seat_id);
    requireValue(
      destination.active !== false && destination.id !== source.seat.id,
      'Выберите другое активное место',
    );
    const target = active(destination.id);
    requireValue(!target || body.merge === true, 'Место занято: подтвердите объединение');
    const affectedReservations = reservations.filter(
      (r) => r.visit_id === source.id || r.id === source.reservation_id,
    );
    const affectedCalls = calls.filter((c) => c.visit_id === source.id);
    const expires = Date.now() + 3000;
    const result = target ?? source;
    (state.visitMoveUndos ??= {})[result.id] = {
      expires,
      visits: structuredClone(target ? [source, target] : [source]),
      reservations: structuredClone(affectedReservations),
      calls: structuredClone(affectedCalls),
    };
    if (target) {
      source.closed_at = now();
      source.closed_by = 'merged';
      source.merged_into_visit_id = target.id;
      target.participants.push(
        ...source.participants.filter(
          (g) => !target.participants.some((existing) => existing.id === g.id),
        ),
      );
      target.orders.push(...source.orders);
      target.hookahs.push(...source.hookahs);
      source.orders = [];
      source.hookahs = [];
      target.hookahs.forEach((hookah, index) => {
        hookah.number = index + 1;
      });
    } else source.seat = destination;
    for (const hookah of result.hookahs) {
      hookah.visit_id = result.id;
      hookah.seat_name = destination.name;
    }
    for (const order of result.orders) {
      for (const line of order.lines) {
        line.visit_id = result.id;
        line.seat_name = destination.name;
      }
      for (const hookah of order.hookahs) {
        hookah.visit_id = result.id;
        hookah.seat_name = destination.name;
      }
    }
    for (const reservation of affectedReservations) {
      reservation.seat = destination;
      reservation.seat_id = destination.id;
      reservation.visit_id = result.id;
    }
    for (const call of affectedCalls) {
      call.seat_id = destination.id;
      call.seat_name = destination.name;
      call.visit_id = result.id;
    }
    return {
      ...result,
      result: target ? 'merged' : 'moved',
      merged_visit_id: target ? source.id : null,
      undo_until: new Date(expires).toISOString(),
      warnings: [],
    };
  }

  if (method === 'GET' && path === '/staff/floor')
    return {
      ...reads[path],
      at: now(),
      soon_before_minutes: reads[path]?.soon_before_minutes ?? 30,
      halls: reads[path]?.halls ?? [],
      zones: reads[path]?.zones ?? [],
      seats: seats.map((place) => {
        const visit = active(place.id) ?? null;
        const next =
          reservations
            .filter(
              (r) =>
                r.seat_id === place.id &&
                ['accepted', 'pending'].includes(r.status) &&
                r.starts_at > now(),
            )
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0] ?? null;
        return {
          seat: place,
          state: !place.active
            ? 'inactive'
            : visit
              ? 'busy'
              : next &&
                  Date.parse(next.starts_at) - Date.now() <=
                    (reads[path]?.soon_before_minutes ?? 30) * 60000
                ? 'reserved_soon'
                : 'free',
          visit,
          due:
            visit?.hookahs.flatMap((h) =>
              h.bowls.flatMap((b) =>
                b.timers
                  .filter((t) => t.due && ['coals', 'bowl'].includes(t.kind))
                  .map((t) => t.kind),
              ),
            ) ?? [],
          next_reservation: next,
        };
      }),
    };
  if (method === 'GET' && path === '/staff/queue') {
    const hookahs = allHookahs();
    return {
      preordered: hookahs.filter((h) => h.status === 'preordered'),
      queued: hookahs.filter((h) => h.status === 'queued'),
      packed: hookahs.filter((h) => h.status === 'packed'),
      served: hookahs.filter((h) => h.status === 'served'),
      bar: allLines().filter((l) => l.status === 'ordered'),
    };
  }
  if (path === '/staff/reservations') {
    if (method === 'GET')
      return {
        data: reservations.filter(
          (r) =>
            (!query.get('date') ||
              venueDay(r.starts_at, reads['/admin/venue'] ?? reads['/staff/venue'] ?? {}) ===
                query.get('date')) &&
            (!query.get('status') || r.status === query.get('status')),
        ),
      };
    if (method === 'POST') {
      const reservation = {
        ...body,
        id: id(),
        seat: seat(body.seat_id),
        status: 'accepted',
        source: 'staff',
        channel: body.channel ?? null,
        contact_phone: body.contact_phone ?? null,
        guest: body.contact_phone === state.guest?.phone ? structuredClone(state.guest) : null,
        comment: body.comment ?? '',
        tags: [],
        has_preorder: false,
        ready_on_arrival: false,
        visit_id: null,
        preorder: null,
      };
      reservations.push(reservation);
      return reservation;
    }
  }
  let match = path.match(/^\/staff\/reservations\/([^/]+)(?:\/([^/]+))?$/);
  if (match) {
    const reservation = find(reservations, match[1]);
    if (method === 'GET') return reservation;
    if (method === 'PATCH') {
      if (body.seat_id) seat(body.seat_id);
      Object.assign(reservation, body);
      reservation.seat = seat(reservation.seat_id);
      return reservation;
    }
    if (method === 'POST') {
      const action = match[2];
      if (action === 'seat') {
        requireValue(['accepted', 'pending'].includes(reservation.status), 'Бронь уже обработана');
        return createVisit(body.seat_id ?? reservation.seat_id, reservation);
      }
      const transitions = {
        accept: 'accepted',
        reject: 'rejected',
        cancel: 'cancelled',
        restore: 'accepted',
        'no-show': 'no_show',
      };
      requireValue(transitions[action], 'Неизвестное действие');
      requireValue(reservation.status !== 'seated', 'Гость уже посажен');
      reservation.status = transitions[action];
      if (
        ['rejected', 'cancelled', 'no_show'].includes(reservation.status) &&
        reservation.preorder
      ) {
        reservation.preorder.status = 'cancelled';
        for (const h of reservation.preorder.hookahs) h.status = 'cancelled';
      }
      return reservation;
    }
  }
  if (method === 'POST' && path === '/staff/visits') return createVisit(body.seat_id);
  match = path.match(
    /^\/(staff|guest)\/visits\/([^/]+)(?:\/(orders|table-calls|close|participants)(?:\/([^/]+))?)?$/,
  );
  if (match) {
    const visit = method === 'GET' ? find(visits, match[2]) : openVisit(match[2]);
    if (method === 'GET') return visit;
    if (method === 'POST' && match[3] === 'orders')
      return createOrder(visit, body, match[1] === 'guest' ? 'guest_app' : 'staff');
    if (method === 'POST' && match[3] === 'table-calls') return addCall(visit, visit.seat.id);
    if (method === 'POST' && match[3] === 'close') {
      visit.closed_at = now();
      visit.closed_by = 'staff';
      for (const h of visit.hookahs)
        h.status =
          h.status === 'served'
            ? 'finished'
            : ['finished', 'cancelled'].includes(h.status)
              ? h.status
              : 'cancelled';
      for (const order of visit.orders) {
        for (const line of order.lines) if (line.status === 'ordered') line.status = 'cancelled';
        order.status = 'done';
      }
      for (const call of calls)
        if (call.visit_id === visit.id && !call.acknowledged_at) call.acknowledged_at = now();
      return visit;
    }
    if (match[3] === 'participants') {
      if (method === 'DELETE') {
        visit.participants = visit.participants.filter((g) => g.id !== match[4]);
        return null;
      }
      if (method === 'POST') {
        const guest = guestById(body.guest_id);
        requireValue(guest);
        if (!visit.participants.some((g) => g.id === guest.id))
          visit.participants.push(structuredClone(guest));
        return visit;
      }
    }
  }
  if (method === 'GET' && path === '/staff/table-calls')
    return {
      data: calls.filter((c) => !c.acknowledged_at),
      completed: calls
        .filter((c) => c.acknowledged_at)
        .slice(-6)
        .reverse(),
    };
  match = path.match(/^\/staff\/table-calls\/([^/]+)\/ack$/);
  if (method === 'POST' && match) {
    find(calls, match[1]).acknowledged_at = now();
    return null;
  }
  if (method === 'GET' && path === '/staff/tablet-orders')
    return { data: requests.filter((r) => r.status === 'pending') };
  match = path.match(/^\/staff\/tablet-orders\/([^/]+)\/(accept|reject)$/);
  if (method === 'POST' && match) {
    const request = find(requests, match[1]);
    requireValue(request.status === 'pending', 'Заявка уже обработана');
    if (match[2] === 'reject') {
      request.status = 'rejected';
      return null;
    }
    const order = createOrder(
      openVisit(request.visit_id),
      state.tabletOrderInputs?.[request.id] ?? {},
      'table_tablet',
    );
    request.status = 'accepted';
    return { id: order.id };
  }
  if (path === '/tablet/table' && method === 'GET') {
    const place = seat(state.tabletSeatId);
    return {
      seat_id: place.id,
      seat_name: place.name,
      visit_id: active(place.id)?.id ?? null,
      time_zone: reads['/guest/venue']?.time_zone ?? 'Europe/Moscow',
      reserved_until: null,
      next_reservation_at: null,
      calls: calls.filter((c) => c.seat_id === place.id),
      requests: requests.filter(
        (r) => visits.find((v) => v.id === r.visit_id)?.seat.id === place.id,
      ),
    };
  }
  if (path === '/tablet/calls' && method === 'POST') {
    const visit = active(state.tabletSeatId);
    if (visit) requireValue(body.visit_id === visit.id, 'Визит изменился');
    return addCall(visit, state.tabletSeatId);
  }
  if (path === '/tablet/orders' && method === 'POST') {
    const visit = openVisit(body.visit_id);
    const draft = { ...visit, orders: [], hookahs: [...visit.hookahs] };
    const order = createOrder(draft, body, 'table_tablet');
    const request = {
      id: id(),
      visit_id: visit.id,
      seat_name: visit.seat.name,
      created_at: now(),
      status: 'pending',
      summary: [
        ...order.lines.map((l) => `${l.menu_item.name} × ${l.quantity}`),
        ...order.hookahs.map((h) => `${h.tier.name} · ${h.wish.summary}`),
      ],
    };
    (state.tabletOrderInputs ??= {})[request.id] = structuredClone(body);
    requests.push(request);
    return request;
  }
  match = path.match(/^\/staff\/order-lines\/([^/]+)(?:\/(serve|cancel)(\/undo)?)?$/);
  if (match) {
    const line = find(allLines(), match[1]);
    if (method === 'PATCH') {
      line.owner_guest_id = body.owner_guest_id ?? null;
      return line;
    }
    if (method === 'POST') {
      line.status = match[3] ? 'ordered' : match[2] === 'serve' ? 'served' : 'cancelled';
      return line;
    }
  }
  match = path.match(
    /^\/staff\/hookahs\/([^/]+)(?:\/(pack|serve|finish|cancel|coals|smokers)(\/undo)?)?$/,
  );
  if (match) {
    const hookah = find(allHookahs(), match[1]);
    if (method === 'GET')
      return {
        ...hookah,
        guest_context: null,
        suggested_flavors: [],
        mix_log: [],
        draft_components: [],
      };
    if (method === 'PATCH') {
      Object.assign(hookah, body);
      return hookah;
    }
    if (method === 'POST' || (method === 'PUT' && match[2] === 'smokers')) {
      if (match[2] === 'pack') {
        hookah.status = match[3] ? 'queued' : 'packed';
        if (!match[3])
          hookah.bowls = [
            {
              id: id(),
              packed_at: now(),
              served_at: null,
              packed_before_seating: !hookah.visit_id,
              not_served_reason: null,
              components: (body.components ?? hookah.wish?.recipe?.components ?? []).map((c) => ({
                ...c,
                flavor_name:
                  reads['/admin/flavors']?.data.find((f) => f.id === c.flavor_id)?.name ??
                  c.flavor_name,
                brand_name:
                  reads['/admin/brands']?.data.find((b) => b.id === c.brand_id)?.name ??
                  c.brand_name ??
                  null,
              })),
              coal_changes: [],
              timers: [],
            },
          ];
      }
      if (match[2] === 'serve') {
        requireValue(hookah.bowls.length, 'Сначала забейте кальян');
        hookah.status = match[3] ? 'packed' : 'served';
        hookah.bowls[0].served_at = match[3] ? null : now();
      }
      if (match[2] === 'finish') hookah.status = match[3] ? 'served' : 'finished';
      if (match[2] === 'cancel') hookah.status = 'cancelled';
      if (match[2] === 'coals') {
        requireValue(hookah.bowls.length);
        if (match[3]) hookah.bowls[0].coal_changes.pop();
        else hookah.bowls[0].coal_changes.push(now());
      }
      if (match[2] === 'smokers')
        hookah.smokers = (body.guest_ids ?? body.smoker_ids ?? []).map(guestById);
      return hookah;
    }
  }
  if (path === '/staff/seats/availability' && method === 'GET')
    return {
      ...(reads[path] ?? {}),
      seats: seats.map((place) => ({
        seat: place,
        status: !place.active
          ? 'inactive'
          : active(place.id)
            ? 'busy'
            : place.capacity < Number(query.get('party_size') ?? 1)
              ? 'too_small'
              : 'free',
      })),
    };
  if (path === '/staff/booking-notices/head' && method === 'GET')
    return reads[path] ?? { cursor: 'demo' };
  if (path === '/staff/booking-notices' && method === 'GET')
    return {
      items: [],
      next_cursor: query.get('after') ?? reads['/staff/booking-notices/head']?.cursor ?? 'demo',
      has_more: false,
    };
  if (path === '/tablet/pairing-requests' && method === 'POST')
    return (state.tabletPairing = {
      code: '123456',
      expires_at: new Date(Date.now() + 300000).toISOString(),
    });
  if (
    (path === '/tablet/pairing-requests/current' && method === 'DELETE') ||
    (path === '/tablet/pair' && method === 'POST')
  ) {
    state.tabletPairing = null;
    return null;
  }
  if (method === 'GET') return reads[path];
}
