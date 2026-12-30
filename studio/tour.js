'use strict';

const StudioTour = (() => {
  const find = (s) => document.querySelector(s);
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const remember = () => invoke('finishWelcome').catch(problem);

  function open() {
    if (!project || busy || playing || find('dialog[open]')) return;
    const welcome = el('dialog', 'tour-welcome');
    welcome.setAttribute('aria-labelledby', 'welcome-title');
    const art = div('welcome-art');
    art.setAttribute('aria-hidden', 'true');
    art.append(
      div('welcome-orbit'),
      ico('Sparkles'),
      ico('MessageCircle'),
      ico('Play'),
      div('welcome-mascot'),
    );
    const title = el('h1', '', '欢迎使用 PyMO Studio');
    title.id = 'welcome-title';
    const start = btn(
      '开始向导',
      null,
      () => {
        welcome.close('start');
        guide();
      },
      'fill',
    );
    start.append(ico('ArrowRight'));
    const skip = btn('跳过向导', null, () => welcome.close(), 'tour-link');
    const body = div('welcome-copy');
    body.append(
      div('tour-kicker', '新手向导　/　7 步'),
      title,
      el('p', '', '跟着提示点击高亮的按钮，看看剧本里的对白如何出现在游戏画面中。'),
      put(div('welcome-item'), ico('Clapperboard'), '查看分镜，试排对白字体和颜色'),
      put(div('welcome-item'), ico('ListChecks'), '检查脚本和素材，试玩当前工程'),
      put(div('welcome-actions'), skip, start),
      div('welcome-tip', '以后可在「帮助 → 新手向导」重新体验。'),
    );
    welcome.append(art, body);
    welcome.onclose = () => {
      welcome.remove();
      if (welcome.returnValue !== 'start') remember();
    };
    document.body.append(welcome);
    welcome.showModal();
    start.focus();
  }

  function guide() {
    const original = {
      tab: find('#categories .active').textContent,
      compact: $('shell').classList.contains('compact'),
      board,
      row: rowNo(),
      deck,
      fold,
    };
    const rows = lines();
    // Prefer a different line so the change is visible in the scene preview.
    const dialogue = rows.findIndex((s, i) => {
      const { key, args } = parseLine(s);
      return i + 1 !== original.row && key === 'say' && args.length > 1;
    });
    const sample = dialogue < 0 ? firstLine(file) : dialogue + 1;
    const isSay = parseLine(rows[sample - 1]).key === 'say';
    const activeFile = find('#tree .treeDoc .entry.active') || find('#files .active');
    const steps = [
      [
        () => activeFile,
        '打开当前剧本',
        '点击高亮的「' + file + '.txt」。左侧是工程里的剧本和素材，中间是正在编辑的内容。',
      ],
      [
        () => find('#modes button:last-child'),
        '切换到分镜',
        '点击「分镜」。每一行脚本都会变成一张卡片，方便你按顺序查看剧情。',
      ],
      [
        () => find('#story [data-line="' + sample + '"]'),
        isSay ? '选中一句台词' : '选中一张分镜',
        '点击第 ' + sample + ' 行的卡片，看看右侧「场景预览」里的画面和文字。',
      ],
      [
        () => find('#modes button:first-child'),
        '回到脚本',
        '点击「脚本」回到同一行。' +
          (isSay ? '以 #say 开头的行表示对白或旁白。' : '以后可以从「插入 → 对白」插入台词。') +
          '修改后按 Ctrl+S 保存。',
      ],
      [
        () => find('#ribbon [data-action="fonts"]'),
        '试排对白字体',
        '点击「字体编辑」，可按中英文名搜索 Windows 字体，再试字号和颜色。以后也可右击剧本文字打开。点「返回向导」继续，工程不会被修改。',
      ],
      [
        () => find('#ribbon [data-action="check"]'),
        '检查工程',
        '点击「检查工程」或按 F7。下方「问题」会列出脚本和素材错误，点击条目就能定位。',
      ],
      [
        () => find('#primary button:first-child'),
        '试玩你的故事',
        '点击「试玩」或按 F5 从头运行。单击画面或按空格推进，按 Esc 回到编辑器。',
      ],
    ];
    const layer = el('dialog', 'tour-layer');
    layer.setAttribute('aria-labelledby', 'tour-title');
    layer.setAttribute('aria-describedby', 'tour-details');
    const ring = div('tour-ring'),
      card = div('tour-card');
    const progress = div('tour-progress');
    const title = el('h2'),
      description = el('p');
    title.id = 'tour-title';
    description.id = 'tour-details';
    const current = div('tour-current');
    current.setAttribute('aria-live', 'polite');
    current.append(progress, title, description);
    const skip = btn('跳过向导', null, () => finish(), 'tour-link');
    const back = btn('上一步', null, () => show(index - 1), 'borderBtn');
    const next = btn('下一步', null, advance, 'fill');
    card.append(current, put(div('tour-actions'), skip, div('spacer'), back, next));
    layer.append(ring, card);
    document.body.append(layer);
    layer.show();
    const events = new AbortController();
    const listen = (type, cb) =>
      window.addEventListener(type, cb, { capture: true, signal: events.signal });
    const fontStep = steps.length - 3;
    let index = 0,
      tryingFont = false,
      target,
      frameId;
    const watcher = new ResizeObserver(schedule);
    function schedule() {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(position);
    }
    function position() {
      if (!layer.open || !target) return;
      target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      const r = target.getBoundingClientRect(),
        w = card.offsetWidth,
        h = card.offsetHeight;
      // A wrapped line may be taller than the visible story pane.
      if (index === 2) {
        const pane = $('story').getBoundingClientRect();
        const end = Math.min(r.bottom, pane.bottom);
        r.y = Math.max(r.y, pane.top);
        r.height = Math.max(1, end - r.y);
      }
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      const gap = 22,
        edge = 14;
      Object.assign(ring.style, {
        left: r.left - 4 + 'px',
        top: r.top - 4 + 'px',
        width: r.width + 8 + 'px',
        height: r.height + 8 + 'px',
      });
      let left = x - w / 2,
        top = y - h / 2,
        side;
      if ((index === 1 || index === 3) && r.left > w + gap + edge) {
        side = 'left';
        left = r.left - gap - w;
      } else if (
        (index === 0 || r.bottom + gap + h > innerHeight - edge) &&
        r.right + gap + w < innerWidth - edge
      ) {
        side = 'right';
        left = r.right + gap;
      } else if (r.bottom + gap + h <= innerHeight - edge) {
        side = 'below';
        top = r.bottom + gap;
      } else if (r.top - gap - h >= edge) {
        side = 'above';
        top = r.top - gap - h;
      } else {
        side = 'left';
        left = r.left - gap - w;
      }
      left = clamp(left, edge, innerWidth - w - edge);
      top = clamp(top, edge, innerHeight - h - edge);
      card.dataset.side = side;
      card.style.left = left + 'px';
      card.style.top = top + 'px';
      card.style.setProperty('--tip-x', clamp(x - left, 19, w - 19) + 'px');
      card.style.setProperty('--tip-y', clamp(y - top, 19, h - 19) + 'px');
    }
    function show(n) {
      if (n < 0 || !layer.open) return;
      index = n;
      watcher.disconnect();
      target?.removeAttribute('data-tour-target');
      const useCards = n === 2 || n === 3;
      if (board !== useCards) setMode(useCards);
      if (n === 2 && !find('#story [data-line="' + sample + '"]')) jump(file, sample, false);
      if (n === 3 && rowNo() !== sample) jump(file, sample, false);
      const [getTarget, heading, text] = steps[n];
      target = getTarget();
      if (!target || !target.offsetWidth) return finish();
      target.setAttribute('data-tour-target', '');
      title.textContent = heading;
      description.textContent = text;
      const bars = div('tour-bars');
      for (let i = 0; i < steps.length; i++) bars.append(el('i', i <= n ? 'filled' : ''));
      put(progress, span('', '新手向导　' + (n + 1) + ' / ' + steps.length), bars);
      back.disabled = n === 0;
      next.textContent = next.title = n === steps.length - 1 ? '完成' : '下一步';
      next.setAttribute('aria-label', next.title);
      skip.hidden = n === steps.length - 1;
      next.focus({ preventScroll: true });
      watcher.observe(target);
      watcher.observe(card);
      position();
      schedule();
    }
    function advance() {
      if (index === steps.length - 1) finish();
      else target.click();
    }
    function finish() {
      if (events.signal.aborted) return;
      events.abort();
      watcher.disconnect();
      cancelAnimationFrame(frameId);
      target?.removeAttribute('data-tour-target');
      $('shell').classList.remove('touring');
      layer.close();
      layer.remove();
      ribbon(original.tab);
      $('shell').classList.toggle('compact', original.compact);
      if (original.board !== board) setMode(original.board);
      if (rowNo() !== original.row) jump(file, original.row, false);
      deck = original.deck;
      fold = original.fold;
      dock();
      if (!board) editor.view.focus();
      remember();
    }
    layer.onclose = finish;
    listen('resize', schedule);
    listen('scroll', (e) => {
      if (e.target.contains?.(target)) schedule();
    });
    listen('contextmenu', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    });
    listen('keydown', (e) => {
      if (tryingFont) return;
      if (e.altKey && e.key === 'F4') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowLeft') show(index - 1);
      else if (e.key === 'ArrowRight') advance();
      else if (
        (index === steps.length - 2 && e.key === 'F7') ||
        (index === steps.length - 1 && e.key === 'F5')
      )
        target.click();
      else if (e.key === 'Enter' || e.key === ' ') {
        if (card.contains(document.activeElement)) document.activeElement.click();
        else target.click();
      } else if (e.key === 'Tab') {
        const all = [target, skip, back, next].filter((b) => !b.hidden && !b.disabled);
        all[
          (all.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + all.length) % all.length
        ].focus({ preventScroll: true });
      }
    });
    // Let the real control handle its own click. Move on only after its action runs.
    layer.addEventListener('cancel', finish);
    window.addEventListener(
      'click',
      (e) => {
        if (e.composedPath().includes(target)) show(index + 1);
      },
      { signal: events.signal },
    );
    listen('click', (e) => {
      if (index === fontStep && target.contains(e.target)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        tryingFont = true;
        layer.style.visibility = 'hidden';
        fontEditor({
          tour: true,
          onClose: () => {
            tryingFont = false;
            layer.style.visibility = '';
            show(fontStep + 1);
          },
        });
        return;
      }
      if (index === steps.length - 1 && target.contains(e.target)) finish();
    });
    $('shell').classList.add('touring');
    ribbon('开始');
    show(0);
  }
  return { open };
})();
