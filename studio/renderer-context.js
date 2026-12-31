'use strict';

// Keep each menu attached to its real target, even for recycled lists and modal dialogs.
window.StudioContext = (() => {
  const bindings = new WeakMap();
  const copy = (text) => invoke('clipboardCopy', { text });
  const native = (command) => invoke('editCommand', { command });
  let menu, current, origin;

  function bind(node, getItems) {
    bindings.set(node, getItems);
    return node;
  }
  function close() {
    menu?.remove();
    menu = current = origin = null;
  }
  function highlight(item, scroll = false) {
    current?.classList.remove('active');
    current = item;
    current?.classList.add('active');
    if (scroll) current?.scrollIntoView({ block: 'nearest' });
  }
  function show(event, items) {
    if (!items?.some(Boolean)) return;
    event.preventDefault();
    close();
    origin = event.target instanceof Element ? event.target : document.activeElement;
    menu = div('studio-context');
    menu.id = 'studioContext';
    menu.popover = 'manual';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '快捷菜单');
    // Moving focus would clear selections in search fields and close editor panels.
    menu.onmousedown = (e) => e.preventDefault();
    for (const item of items) {
      if (!item) {
        if (menu.lastElementChild?.matches('button')) {
          const rule = div();
          rule.setAttribute('role', 'separator');
          menu.append(rule);
        }
        continue;
      }
      const row = btn(item.label, null, () => {
        const live = origin?.isConnected;
        close();
        if (live && !item.disabled) return item.run();
      });
      row.removeAttribute('title');
      row.setAttribute('role', 'menuitem');
      row.tabIndex = -1;
      row.disabled = !!item.disabled;
      row.onpointermove = () => highlight(row.disabled ? null : row);
      if (item.shortcut) row.append(el('kbd', '', item.shortcut));
      if (item.detail) row.append(span('context-detail', item.detail));
      menu.append(row);
    }
    if (menu.lastElementChild?.matches('[role=separator]')) menu.lastElementChild.remove();
    (origin.closest(':fullscreen, dialog[open], .pms-sheet') || document.body).append(menu);
    menu.showPopover();
    const keyboard = event.type === 'keydown' || (!event.clientX && !event.clientY);
    let x = event.clientX,
      y = event.clientY;
    if (keyboard) {
      const bounds =
        (origin.closest('.cm-content') &&
          editor.view.coordsAtPos(editor.view.state.selection.main.head)) ||
        origin.getBoundingClientRect();
      x = bounds.left + 8;
      y = bounds.bottom;
      highlight(menu.querySelector('button:enabled'));
    }
    menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + 'px';
  }

  function editingItems({ locked, selected, hasText, undo, redo, run }) {
    const item = (id, label, shortcut, disabled = false) => ({
      label,
      shortcut,
      disabled,
      run: () => run(id),
    });
    return [
      item('undo', '撤销', 'Ctrl+Z', locked || !undo),
      item('redo', '重做', 'Ctrl+Y', locked || !redo),
      null,
      item('cut', '剪切', 'Ctrl+X', locked || !selected),
      item('copy', '复制', 'Ctrl+C', !selected),
      item('paste', '粘贴', 'Ctrl+V', locked),
      item('delete', '删除', 'Del', locked || !selected),
      null,
      item('selectAll', '全选', 'Ctrl+A', !hasText),
    ];
  }
  function fontItem(options) {
    return {
      label: '字体编辑',
      detail: '整个工程',
      disabled: busy,
      run: () => act('fonts', options),
    };
  }
  function fieldItems(node) {
    if (!node.disabled) node.focus({ preventScroll: true });
    const locked = node.readOnly || node.disabled;
    // Chromium does not expose selectionStart on number/email inputs.
    const selected =
      node.selectionStart == null
        ? document.queryCommandEnabled('copy')
        : node.selectionStart !== node.selectionEnd;
    const items = editingItems({
      locked,
      selected: !node.disabled && selected,
      hasText: !node.disabled && node.value.length,
      undo: document.queryCommandEnabled('undo'),
      redo: document.queryCommandEnabled('redo'),
      run(command) {
        if (node.disabled) return;
        node.focus({ preventScroll: true });
        if (command === 'selectAll') return node.select();
        if (command === 'copy' && node.selectionStart != null)
          return copy(node.value.slice(node.selectionStart, node.selectionEnd));
        return native(command);
      },
    });
    if (project && node.dataset.gameText) {
      const sample = selected
        ? node.value.slice(node.selectionStart, node.selectionEnd)
        : node.value;
      const options =
        node.dataset.gameText === 'speaker' ? { sampleSpeaker: sample } : { sampleText: sample };
      items.unshift(fontItem(options), null);
    }
    return items;
  }
  function scriptItems(event) {
    const view = editor.view;
    view.focus();
    if (event.type === 'contextmenu' && (event.clientX || event.clientY)) {
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      const { from, to } = view.state.selection.main;
      if (pos != null && (pos < from || pos > to)) view.dispatch({ selection: { anchor: pos } });
    }
    const { state } = view,
      { from, to } = state.selection.main;
    const locked = project.readOnly || state.readOnly;
    const action = (id, disabled) => {
      const [label, , shortcut] = defActions[id];
      return { label, shortcut, disabled, run: () => act(id) };
    };
    const line = parseLine(state.doc.lineAt(state.selection.main.head).text);
    const dialogue = line.key === 'say' ? line.raw || '' : '';
    const comma = dialogue.indexOf(',');
    return [
      fontItem({
        sampleText:
          from !== to ? state.sliceDoc(from, Math.min(to, from + 500)) : dialogue.slice(comma + 1),
        sampleSpeaker: comma < 0 ? '' : dialogue.slice(0, comma),
      }),
      null,
      ...editingItems({
        locked,
        selected: from !== to,
        hasText: state.doc.length,
        undo: studioHistory.canStep(false),
        redo: studioHistory.canStep(true),
        run(command) {
          view.focus();
          if (command === 'selectAll')
            return view.dispatch({ selection: { anchor: 0, head: state.doc.length } });
          if (command === 'copy') return copy(state.sliceDoc(from, to));
          if (command === 'undo' || command === 'redo') return act(command);
          if (command === 'delete')
            return view.dispatch({ ...state.replaceSelection(''), userEvent: 'delete.selection' });
          return native(command);
        },
      }),
      null,
      action('up', locked || state.doc.lineAt(from).number === 1),
      action('down', locked || state.doc.lineAt(to).number === state.doc.lines),
      action('duplicate', locked),
      action('remove', locked),
      null,
      action('find'),
      action('go'),
      ...(isYukimi() ? [action('check'), action('run')] : [action('hint', locked), action('here')]),
    ];
  }

  function scope(node) {
    return (
      node.closest(
        'pre, .codeBox, #dockBody, #story, .xref-list, #tree, .thumbgrid, #inspector, .eden-credits, .pms-translation, .pms-credits, .body, .ptx-pane, .av-title, .av-info, #crumb, #status',
      ) || node
    );
  }
  function staticItems(node, selection) {
    const block = scope(node);
    const selected = selection || node.innerText?.trim();
    return [
      {
        label: selection ? '复制' : '复制文本',
        shortcut: selection ? 'Ctrl+C' : '',
        run: () => copy(selected),
        disabled: !selected,
      },
      { label: '全选', shortcut: 'Ctrl+A', run: () => getSelection().selectAllChildren(block) },
    ];
  }
  function open(event) {
    const node = event.target instanceof Element ? event.target : document.activeElement;
    if (event.defaultPrevented) return;
    if (menu?.contains(node)) return event.preventDefault();
    close();
    if (playing && !node.closest('.pms-sheet .pms-translation, .pms-sheet .pms-credits')) return;
    if (
      node.matches(
        'textarea, input:is([type=text],[type=search],[type=number],[type=email],[type=url],[type=tel],:not([type]))',
      )
    )
      return show(event, fieldItems(node));
    if (node.closest('#source .cm-scroller') && editor && project)
      return show(event, scriptItems(event));
    const s = getSelection();
    if (!s.isCollapsed && s.containsNode(node, true) && s.toString())
      return show(event, staticItems(node, s.toString()));
    for (let target = node; target; target = target.parentElement) {
      const items = bindings.get(target)?.(event);
      if (items?.length) return show(event, items);
    }
    const button = node.closest('button');
    if (button) {
      const name = button.innerText.trim() || button.getAttribute('aria-label') || button.title;
      if (name) return show(event, [{ label: '复制名称', run: () => copy(name) }]);
    }
    if (node.matches('select')) {
      const text = node.selectedOptions[0]?.label;
      if (text) return show(event, [{ label: '复制选项', run: () => copy(text) }]);
    }
    if (
      node.matches('pre, p, span, b, strong, code, small, label, .hint, .note, .log, .formError') ||
      node.closest('dialog, .pms-sheet')
    ) {
      if (node.innerText?.trim()) return show(event, staticItems(node));
    }
    if (!project || node.closest('dialog') || busy) return;
    show(
      event,
      ['script', 'find', 'folder', 'config'].map((id) => ({
        label: defActions[id][0],
        shortcut: defActions[id][2],
        disabled: id === 'script' && project.readOnly,
        run: () => act(id),
      })),
    );
  }

  document.addEventListener('contextmenu', safe(open));
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.isComposing || (playing && !menu && !document.querySelector('.pms-sheet'))) return;
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
        if (!e.repeat) safe(open)(e);
        if (menu) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      if (menu) {
        const buttons = [...menu.querySelectorAll('button:enabled')];
        const index = buttons.indexOf(current);
        const count = buttons.length;
        if (['Escape', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (e.key === 'Escape') return close();
          if (e.key === 'Enter' || e.key === ' ') return current?.click();
          const next = {
            Home: 0,
            End: count - 1,
            ArrowUp: index <= 0 ? count - 1 : index - 1,
            ArrowDown: (index + 1) % count,
          };
          return highlight(buttons[next[e.key]], true);
        }
        close();
      }
      if (
        shortcutMod(e) &&
        e.key.toLowerCase() === 'a' &&
        !e.target.closest?.('input,textarea,select,.cm-content')
      ) {
        const selection = getSelection();
        const target = selection.anchorNode?.parentElement;
        if (!selection.isCollapsed && target && !target.closest('.cm-content')) {
          e.preventDefault();
          selection.selectAllChildren(scope(target));
        }
      }
    },
    true,
  );
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  document.addEventListener('close', close, true);
  document.addEventListener(
    'scroll',
    (e) => {
      if (menu && e.target !== menu) close();
    },
    true,
  );

  // Dragging to select a filename or a line must not open or navigate to it on release.
  let drag;
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!menu?.contains(e.target)) close();
      drag =
        e.button === 0 &&
        e.target.closest(
          '#tree, #dockBody, .xref-list, .thumbgrid, #inspector, .optionBtn, .shot, .fileTab, label, summary',
        )
          ? { x: e.clientX, y: e.clientY }
          : null;
    },
    true,
  );
  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.button === 2 && e.target.closest('#source .cm-scroller')) e.preventDefault();
    },
    true,
  );
  document.addEventListener(
    'click',
    (e) => {
      if (
        drag &&
        e.detail &&
        Math.hypot(e.clientX - drag.x, e.clientY - drag.y) >= 3 &&
        !getSelection().isCollapsed
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      drag = null;
    },
    true,
  );
  return { bind, copy, show, close };
})();
