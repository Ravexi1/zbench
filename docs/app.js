'use strict';
const russian = Object.freeze({
  skip: 'Перейти к содержанию', langLabel: 'Язык', pageLabel: 'На этой странице', navResults: 'Результаты',
  eyebrow: 'Инструменты разработчика / Офлайн-отчёт',
  heading: 'Платёж возможен. Но соблюдено ли правило?',
  lead: 'ZBench показывает, соблюдает ли Zcash-кошелёк пулы, которые разрешил пользователь. Сравните результаты до и после на одних и тех же синтетических данных.',
  open: 'Открыть демо', download: 'Скачать HTML',
  offline: 'Один файл. Для просмотра без сети не нужен аккаунт.',
  signalLabel: 'Коротко об отчёте', signalHeading: 'Один платёж, два результата.',
  before: 'До исправления', beforeText: 'План построился, но не соблюдал выбранное правило.',
  after: 'После исправления', afterText: 'План соблюдает выбранное правило.',
  signalNote: 'Краткое описание результатов, не операция с настоящим кошельком.',
  evidenceLabel: 'Доказательства', evidenceHeading: 'Что проверили и чего не утверждаем',
  scope: 'Сравнение функции использует настоящий SDK и синтетические данные. Тест с имитацией потери настройки проведён отдельно. Страница не подтверждает полный запуск исторического кошелька и не отправляет средства.',
  viewerPR: 'Просмотрщик и статус ревью', ci: 'Автоматические проверки', history: 'Проверенная история исправления',
  tracking: 'Чек-лист выпуска демо', repo: 'Исходный код на GitHub'
});
const copyNodes = [...document.querySelectorAll('[data-copy]')];
const labelNodes = [...document.querySelectorAll('[data-label]')];
const buttons = [...document.querySelectorAll('button[data-lang]')];
const originalCopy = new Map(copyNodes.map(node => [node, node.textContent]));
const originalLabels = new Map(labelNodes.map(node => [node, node.getAttribute('aria-label')]));
function setLanguage(lang) {
  if (lang !== 'ru' && lang !== 'en') return;
  const ru = lang === 'ru';
  document.documentElement.lang = lang;
  document.title = ru ? 'ZBench · Интерактивное демо' : 'ZBench · Interactive demo';
  for (const node of copyNodes) node.textContent = (ru && russian[node.dataset.copy]) || originalCopy.get(node);
  for (const node of labelNodes) node.setAttribute('aria-label', (ru && russian[node.dataset.label]) || originalLabels.get(node));
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
  try { localStorage.setItem('zbench-site-language', lang); } catch {}
}
let saved = null;
try { saved = localStorage.getItem('zbench-site-language'); } catch {}
setLanguage(saved === 'ru' || saved === 'en' ? saved : (/^ru(?:-|$)/i.test(navigator.language) ? 'ru' : 'en'));
for (const button of buttons) button.addEventListener('click', () => setLanguage(button.dataset.lang));


