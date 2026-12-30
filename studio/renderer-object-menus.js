'use strict';
// Bind actions to the actual object under the pointer. Merely opening a menu
// must not switch tabs, discard a selection, or change the active script.
const ObjectMenus = (() => {
  const { bind, copy } = StudioContext;
  const item = (label, run, disabled = false) => ({ label, run, disabled });
  const copyItem = (label, text) => item(label, () => copy(text), !text);
  const action = (id, disabled = false) => ({
    ...item(actionLabel(id), () => act(id), disabled),
    shortcut: defActions[id][2],
  });
  function root() {
    return [
      action('gameInfo'),
      action('config', project.readOnly),
      action('folder'),
      copyItem('复制工程路径', project.root),
      null,
      action('script', project.readOnly),
      action('import', project.readOnly),
      action('scan'),
      null,
      action('save', project.readOnly),
      action('copy'),
      action('publish'),
    ];
  }
  function group(id, button) {
    const script = id === 'script';
    return [
      item(
        expanded.has(id) ? '折叠分类' : '展开分类',
        () => button.click(),
        !!$('resourceFilter').value.trim(),
      ),
      ...(script
        ? [action('script', project.readOnly), action(isYukimi() ? 'check' : 'map')]
        : [
            item('打开此分类的素材库', () => library(id)),
            item(
              '导入到此分类',
              () => importDialog(id),
              project.readOnly || project.packed.includes(id),
            ),
            action('scan'),
          ]),
      null,
      action('folder'),
    ];
  }
  function setStart(name) {
    requireWritable();
    applyConfig({ startscript: name }, '设为游戏入口', scriptName(name));
    toast('已将 ' + scriptName(name) + ' 设为入口，按 Ctrl+S 保存。');
  }
  async function removeScript(name) {
    requireWritable();
    if (name === entry() || !Object.hasOwn(project.scripts, name)) return;
    let reference;
    if (!isYukimi())
      Pymo.visitScriptRows(project.scripts, project.config, (key, row, list) => {
        if (
          !list &&
          !reference &&
          key !== name &&
          ['change', 'call', 'album'].includes(row.cmd) &&
          row.args[0]?.toLowerCase() === name.toLowerCase()
        )
          reference = key + '.txt:' + row.line;
      });
    if (reference) throw Error('请先处理 ' + reference + ' 对此脚本的引用。');
    const answer = await ask(
      '移除脚本？',
      '将从工程中移除 ' +
        scriptName(name) +
        '。' +
        (isYukimi() ? '请手动检查其他源文件中对此脚本的引用。' : '') +
        '按 Ctrl+S 保存时才会移除磁盘文件，原文件会保留在工程历史中。',
      [
        ['cancel', '取消'],
        ['remove', '移除脚本'],
      ],
    );
    if (answer !== 'remove') return;
    const remaining = tabs.filter((k) => k !== name);
    if (!remaining.length) remaining.push(entry());
    changeScripts(
      '移除脚本',
      {
        chapters: [[name, null]],
        tabs: remaining,
        active: file === name ? remaining[0] : file,
        row: file === name ? 1 : rowNo(),
      },
      scriptName(name),
    );
  }
  function script(name, preview) {
    const locked = project.readOnly || /^(?:album_list|title_list|music_list)$/i.test(name);
    const isStart = name === entry();
    return [
      item('打开脚本', () => jump(name)),
      ...(preview
        ? [item('只读预览', preview)]
        : [
            item('关闭标签页', () => closeTab(name), tabs.length < 2),
            item(
              '关闭其他标签页',
              () => {
                const unsaved = tabs.some((k) => k !== name && changed(k));
                tabs = [name];
                if (file !== name) jump(name);
                else tabBar();
                if (unsaved) toast('未保存的脚本仍保留在工程中。');
              },
              tabs.length < 2,
            ),
          ]),
      isYukimi()
        ? action('run')
        : item('从此脚本试玩', () => {
            jump(name, 1);
            return act('here');
          }),
      null,
      copyItem('复制文件名', scriptName(name)),
      copyItem('复制脚本内容', project.scripts[name]),
      item('创建脚本副本…', () => newScript(name), project.readOnly),
      item(
        '重命名脚本…',
        () => {
          jump(name);
          renameScript();
        },
        locked,
      ),
      item('设为入口脚本', () => setStart(name), locked || isStart),
      item('从工程移除脚本…', () => removeScript(name), locked || isStart),
      null,
      action('save', project.readOnly),
      action('folder'),
    ];
  }
  function asset(a, preview, parent) {
    const command = assetScript(a);
    return [
      item('预览素材', preview),
      !isYukimi()
        ? item('交叉引用与管理', () => {
            parent?.close();
            openReferences(a);
          })
        : null,
      ...(command
        ? [
            item(
              '插入剧本',
              () => {
                parent?.close();
                insert(command);
              },
              project.readOnly,
            ),
            copyItem('复制插入指令', command),
          ]
        : []),
      null,
      copyItem('复制素材名', a.name),
      copyItem('复制文件名', a.file),
      copyItem('复制相对路径', a.folder + '/' + a.file),
      ...(!parent ? [null, item('在素材库中浏览', () => library(a.folder))] : []),
      action('folder'),
    ];
  }
  function location(name, line, source, close) {
    function goto() {
      close?.();
      jump(name, line);
    }
    return [
      item('跳转到该行', goto),
      isYukimi()
        ? action('run')
        : item('从此行试玩', () => {
            goto();
            return act('here');
          }),
      copyItem('复制位置', scriptName(name) + ':' + line),
      copyItem('复制行内容', source),
    ];
  }
  function shot(row, raw, count) {
    const edit = (id, disabled = false) =>
      item(
        defActions[id][0],
        () => {
          jump(file, row, false);
          return act(id);
        },
        disabled || (id !== 'here' && project.readOnly),
      );
    return [
      item('在脚本中编辑', () => {
        jump(file, row, false);
        setMode(false);
      }),
      edit('here'),
      copyItem('复制行内容', raw),
      null,
      edit('up', row === 1),
      edit('down', row === count),
      edit('duplicate'),
      edit('remove'),
    ];
  }
  function issue(row) {
    const format = (it) => issueLocation(it) + '　' + it.message;
    return [
      ...(Object.hasOwn(project.scripts, row.file) && row.line > 0
        ? location(row.file, row.line, project.scripts[row.file].split('\n')[row.line - 1])
        : [action('config', project.readOnly)]),
      null,
      copyItem('复制问题', format(row)),
      item('复制全部问题', () => copy(issues.map(format).join('\n'))),
      action('check'),
    ];
  }
  function log(msg) {
    return [
      copyItem('复制此条输出', msg),
      item('复制全部输出', () => copy(logs.join('\n'))),
      null,
      item('清空输出', () => {
        logs = [];
        dock();
      }),
    ];
  }
  return { bind, item, copyItem, action, root, group, script, asset, location, shot, issue, log };
})();
