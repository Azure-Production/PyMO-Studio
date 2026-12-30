'use strict';
const screenEl = document.getElementById('play');
studio
  .invoke('boot')
  .then((pr) => {
    document.title = PreviewWindow.cleanTitle(pr.config.gametitle);
    const game = Stage.mount(screenEl, pr, { onClose: () => studio.invoke('quit') });
    game.start();
  })
  .catch((e) => (screenEl.textContent = '无法读取游戏：' + e.message));
