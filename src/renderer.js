const $ = id => document.getElementById(id);
let state = { accounts: [], open: [], active: null, browser: null };
let editId = null;
let toastTimer;
let cardKey = '';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(error) {
  $('toast').textContent = error.message || String(error);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

function run(promise) { return promise.catch(showError); }

function initial(name) {
  return Array.from(name.trim())[0]?.toUpperCase() || 'F';
}

function renderTabs() {
  $('homeTab').classList.toggle('active', !state.active);
  $('tabs').replaceChildren();
  for (const id of state.open) {
    const account = state.accounts.find(item => item.id === id);
    if (!account) continue;
    const tab = element('div', 'tab' + (state.active === id ? ' active' : ''));
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(state.active === id));
    tab.tabIndex = 0;
    tab.title = account.name;
    const avatar = element('span', 'tab-dot', initial(account.name));
    avatar.style.background = account.color;
    const name = element('span', 'tab-name', account.name);
    const close = element('button', 'tab-close', '×');
    close.title = 'Закрыть вкладку';
    close.addEventListener('click', event => { event.stopPropagation(); run(window.desk.closeTab(id)); });
    tab.addEventListener('click', () => run(window.desk.selectTab(id)));
    tab.addEventListener('keydown', event => {
      if (event.target === tab && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        run(window.desk.selectTab(id));
      }
    });
    tab.append(avatar, name, close);
    $('tabs').append(tab);
  }
  $('tabs').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function makeCard(account) {
  const open = state.open.includes(account.id);
  const card = element('article', 'card');
  card.tabIndex = 0;
  card.setAttribute('aria-label', 'Открыть ' + account.name);
  const head = element('div', 'card-head');
  const avatar = element('div', 'avatar', initial(account.name));
  avatar.style.background = account.color;
  const title = element('div', 'card-title');
  const name = element('strong', '', account.name);
  name.title = account.name;
  title.append(name);
  const tools = element('div', 'card-tools');
  const edit = element('button', '', '✎');
  edit.title = 'Переименовать';
  edit.addEventListener('click', event => { event.stopPropagation(); openDialog(account); });
  const remove = element('button', '', '×');
  remove.title = 'Удалить аккаунт';
  remove.addEventListener('click', event => { event.stopPropagation(); run(window.desk.deleteAccount(account.id)); });
  tools.append(edit, remove);
  head.append(avatar, title, tools);
  if (open) {
    const indicator = element('span', 'open-indicator');
    indicator.title = 'Вкладка открыта';
    indicator.setAttribute('aria-label', 'Вкладка открыта');
    title.append(indicator);
  }
  card.append(head);
  card.addEventListener('click', () => run(window.desk.selectTab(account.id)));
  card.addEventListener('keydown', event => {
    if (event.target === card && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      run(window.desk.selectTab(account.id));
    }
  });
  return card;
}

function renderCards() {
  const query = $('search').value.trim().toLocaleLowerCase();
  const accounts = state.accounts.filter(account => account.name.toLocaleLowerCase().includes(query));
  const key = JSON.stringify([accounts, state.open, query]);
  if (key === cardKey) return;
  cardKey = key;
  $('cards').replaceChildren(...accounts.map(makeCard));
  if (query && !accounts.length) {
    $('cards').append(element('p', 'empty', 'Аккаунты не найдены'));
  }
}

function render(next) {
  const tabsChanged = JSON.stringify([state.accounts, state.open, state.active]) !== JSON.stringify([next.accounts, next.open, next.active]);
  state = next;
  if (tabsChanged || !$('homeTab').classList.contains('active') && !state.active) renderTabs();
  $('dashboard').hidden = Boolean(state.active);
  $('browserBar').hidden = !state.active;
  $('newTab').hidden = !state.active;
  renderCards();
  if (state.browser) {
    if (document.activeElement !== $('address') || tabsChanged) $('address').value = state.browser.url;
    $('back').disabled = !state.browser.canGoBack;
    $('forward').disabled = !state.browser.canGoForward;
    $('reload').textContent = state.browser.loading ? '×' : '↻';
    $('reload').title = state.browser.loading ? 'Остановить загрузку' : 'Обновить';
  }
}

async function openDialog(account = null) {
  if (state.active) await window.desk.selectTab(null);
  editId = account?.id || null;
  $('dialogTitle').textContent = editId ? 'Переименовать аккаунт' : 'Новый аккаунт';
  $('profileName').value = account?.name || '';
  $('submitProfile').textContent = editId ? 'Сохранить' : 'Создать и открыть';
  $('formError').hidden = true;
  $('profileDialog').showModal();
  $('profileName').focus();
}

$('homeTab').addEventListener('click', () => run(window.desk.selectTab(null)));
$('newTab').addEventListener('click', () => run(openDialog()));
$('addProfile').addEventListener('click', () => run(openDialog()));
$('search').addEventListener('input', renderCards);
$('cancel').addEventListener('click', () => $('profileDialog').close());
$('profileForm').addEventListener('submit', async event => {
  event.preventDefault();
  const name = $('profileName').value.trim();
  if (!name) return;
  const submit = $('submitProfile');
  submit.disabled = true;
  try {
    if (editId) await window.desk.renameAccount(editId, name);
    else await window.desk.addAccount(name);
    $('profileDialog').close();
  } catch (error) {
    $('formError').textContent = error.message;
    $('formError').hidden = false;
  } finally { submit.disabled = false; }
});
for (const action of ['back', 'forward', 'facebook']) $(action).addEventListener('click', () => run(window.desk.browserAction(action)));
$('reload').addEventListener('click', () => run(window.desk.browserAction(state.browser?.loading ? 'stop' : 'reload')));
$('addressForm').addEventListener('submit', event => {
  event.preventDefault();
  const value = $('address').value.trim();
  if (value) run(window.desk.browserAction('navigate', value));
  $('address').blur();
});
window.desk.onState(render);
window.desk.getState().then(render).catch(showError);
