const viewer = document.querySelector('dialog');
const picture = viewer.querySelector('img');
const original = viewer.querySelector('a');

if (typeof viewer.showModal === 'function') {
  for (const link of document.querySelectorAll('a.zoom')) {
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      picture.src = original.href = link.getAttribute('href');
      picture.alt = link.querySelector('img')?.alt || 'Вызов мастера и официанта с планшета за столом';
      link.focus({ preventScroll: true });
      viewer.showModal();
    });
  }
  viewer.addEventListener('click', (event) => {
    if (event.target === viewer) viewer.close();
  });
}
