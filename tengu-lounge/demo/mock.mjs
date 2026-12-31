import { createShift, dispatch } from './api.mjs';

const role = location.pathname.split('/').filter(Boolean).at(-1);
const key = 'tengu.pages.shift.1';
const initial = sessionStorage.getItem(key);
let state = initial ? JSON.parse(initial) : createShift();
if (!initial) sessionStorage.setItem(key, JSON.stringify(state));
if (role === 'guest') localStorage.setItem('tengu.age18', '1');

// The four clients use the same local shift. Do not pass an unmatched request to the network.
window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const { pathname, searchParams: query, origin } = new URL(request.url);
  if (origin !== location.origin || !pathname.startsWith('/api/v1/'))
    throw new TypeError('Только локальный API демо');
  const path = pathname.slice('/api/v1'.length);
  const { method } = request;
  try {
    const body = request.body ? await request.json() : undefined;
    request.signal.throwIfAborted();
    const write = method !== 'GET';
    const next = write ? structuredClone(state) : state;
    if (role === 'admin' && method === 'POST' && path === '/auth/staff/handoff') {
      return Response.json({ staff_url: new URL('../staff/#/hall', location.href).href });
    }
    const editId = location.hash.match(/^#\/bookings\/([^/]+)\/edit(?:\?|$)/)?.[1];
    const reply = dispatch({ role, method, path, query, body, state: next, editId });
    const response = reply === null ? new Response(null, { status: 204 }) : Response.json(reply);
    if (write) {
      sessionStorage.setItem(key, JSON.stringify(next));
      state = next;
    }
    return response;
  } catch (error) {
    if (request.signal.aborted) throw error;
    if (error.status !== 404) console.warn('Demo API', method, path, error.message);
    return Response.json(
      { error: { code: 'validation_error', message: error.message, request_id: crypto.randomUUID() } },
      { status: error.status ?? 422 },
    );
  }
};
window.EventSource = class extends EventTarget {
  readyState = 1;
  constructor() {
    super();
    queueMicrotask(() => this.onopen?.(new Event('open')));
  }
  close() {
    this.readyState = 2;
  }
};
