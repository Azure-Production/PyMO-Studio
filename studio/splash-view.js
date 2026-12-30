'use strict';
addStudioCredits(document.querySelector('.studio-rights'));
const query = new URLSearchParams(location.search);
const preview = query.get('preview') === '1';
document.body.classList.toggle('preview', preview);
document.getElementById('boot-status').textContent = preview
  ? 'PyMO Studio ' + query.get('version') + '  ·  单击或按 Esc 返回'
  : '正在启动  ·  ' + query.get('version');
window.addEventListener('click', () => window.close());
window.addEventListener('keydown', (e) => {
  if (['Escape', 'Enter', ' '].includes(e.key)) window.close();
});
