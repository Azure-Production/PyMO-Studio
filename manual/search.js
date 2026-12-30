'use strict';
const search = document.querySelector('#search');
const statusLine = document.querySelector('#status');
const links = Array.from(document.querySelectorAll('.chapter a'));
const entries = links.map(link => {
  const section = document.querySelector(link.hash);
  return [link, (section.parentElement.firstElementChild.textContent + ' ' + section.textContent).toLowerCase()];
});
function searchTopics() {
  const q = search.value.trim().toLowerCase();
  let count = 0;
  for (const [link, text] of entries) {
    link.hidden = !text.includes(q);
    if (!link.hidden) count++;
  }
  for (const group of document.querySelectorAll('nav .chapter')) group.hidden = !group.querySelector('a:not([hidden])');
  for (const heading of document.querySelectorAll('nav h2')) heading.hidden = !!q;
  statusLine.textContent = !q ? '' : count ? '找到 ' + count + ' 个主题，回车查看第一项。' : '未找到相关主题，请换一个关键词。';
}
search.addEventListener('input', searchTopics);
search.addEventListener('keydown', event => {
  if (event.key === 'Escape') { search.value = ''; searchTopics(); }
  if (event.key === 'Enter') document.querySelector('.chapter a:not([hidden])')?.click();
});
