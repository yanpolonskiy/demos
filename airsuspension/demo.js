const run = document.querySelector('#run');
const stop = document.querySelector('#stop');
const rig = document.querySelector('.rig');
const state = document.querySelector('#state');
const wait = document.querySelector('#wait');
const move = document.querySelector('#move');
let timer;
function finish(stopped) {
  clearTimeout(timer);
  const focusOnStop = document.activeElement === stop;
  const wasWaiting = rig.dataset.phase === 'waiting';
  rig.dataset.phase = stopped ? 'stopped' : 'done';
  state.textContent = stopped ? 'Остановлено' : 'Завершено';
  wait.textContent = stopped && wasWaiting ? 'Прервана' : 'Завершена';
  move.textContent = stopped ? (wasWaiting ? 'Отменён' : 'Остановлен') : 'Завершён';
  run.disabled = false;
  run.textContent = 'Повторить';
  stop.disabled = true;
  if (focusOnStop) run.focus({preventScroll:true});
}
run.addEventListener('click', () => {
  clearTimeout(timer);
  rig.dataset.phase = 'waiting';
  state.textContent = 'Ожидание';
  wait.textContent = '5 секунд';
  move.textContent = 'В очереди';
  run.disabled = true;
  stop.disabled = false;
  stop.focus({preventScroll:true});
  timer = setTimeout(() => {
    rig.dataset.phase = 'moving';
    state.textContent = 'Подъём';
    wait.textContent = 'Завершена';
    move.textContent = 'Выполняется';
    timer = setTimeout(() => finish(false), 2000);
  }, 5000);
});
stop.addEventListener('click', () => finish(true));
