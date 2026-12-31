const entries = {
  guest: 'guest/#/home',
  staff: 'staff/#/hall',
  owner: 'admin/#/report',
  tablet: 'tablet/',
};
const tips = document.querySelector('#tips');
const confirm = document.querySelector('#confirm');
function markRole(frame, role) {
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + role) {
      a.setAttribute('aria-current', 'page');
      frame.title = a.textContent;
    } else a.removeAttribute('aria-current');
  }
}
function openRole(target) {
  const role = Object.hasOwn(entries, location.hash.slice(1)) ? location.hash.slice(1) : 'guest';
  const frame = document.createElement('iframe');
  markRole(frame, role);
  if (role === 'owner')
    frame.addEventListener('load', () => {
      if (frame.contentWindow.location.pathname === new URL('staff/', location.href).pathname) {
        history.replaceState(null, '', '#staff');
        markRole(frame, 'staff');
        return;
      }
      frame.contentDocument.addEventListener('click', (event) => {
        const link = event.target.closest('a[target="_blank"]');
        if (link?.href !== location.origin + '/') return;
        event.preventDefault();
        history.pushState(null, '', '#guest');
        openRole('guest/#/menu');
      });
    });
  frame.src = target ?? entries[role];
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-modals');
  document.querySelector('main').replaceChildren(frame);
}
document.querySelector('#guide').onclick = () => tips.showModal();
tips.onclick = (e) => {
  if (e.target.closest('a')) tips.close();
};
document.querySelector('#reset').onclick = () => confirm.showModal();
confirm.onclose = () => {
  if (confirm.returnValue !== 'reset') return;
  confirm.returnValue = '';
  sessionStorage.removeItem('tengu.pages.shift.1');
  openRole();
};
window.onhashchange = () => openRole();
openRole();
