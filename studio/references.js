// Both the usage browser and the file operations use this index.
(function (root) {
  'use strict';
  const engine = typeof module === 'object' ? require('./engine') : root.Pymo;
  const assetKey = (folder, name) => (folder + '/' + name).toLowerCase();
  const defaults = new Set([
    'bg/logo1',
    'bg/logo2',
    'system/message',
    'system/name',
    'system/message_cursor',
    'system/menu',
    'system/option',
    'system/sel_highlight',
  ]);

  function describeRow({ cmd, args, action }) {
    if (action && action.cmd !== 'goto') return describeRow(action);
    const speaker = cmd === 'say' && args.length > 1 ? args[0] : undefined;
    const label =
      cmd === 'if'
        ? /^goto +(.+)$/.exec(args[1])?.[1].trim()
        : cmd === 'label' || cmd === 'goto'
          ? args[0]
          : undefined;
    const labelRole = label
      ? { label: 'definition', goto: 'jump', if: 'conditional_jump' }[cmd]
      : undefined;
    return { speaker, label, labelRole };
  }

  // Reuse the same parser and reference interpretation without allocating a
  // full index or reading a project's assets for every search page.
  function visitSearchRows({ scripts, config }, visit) {
    engine.visitScriptRows(scripts, config, (file, row, isList) => {
      if (!isList && row.cmd) visit(file, row, describeRow(row));
    });
  }

  function build({ scripts, assets = [], config }) {
    const media = new Map(),
      labels = new Map(),
      speakers = new Map();
    function item(map, key, data) {
      if (!map.has(key)) map.set(key, { ...data, rows: [] });
      return map.get(key);
    }
    function resource(folder, name) {
      return item(media, assetKey(folder, name), { name, folder, files: [] });
    }
    for (const asset of assets) resource(asset.folder, asset.name).files.push(asset);
    engine.visitScriptRows(scripts, config, (file, row, isList) => {
      const { line, cmd, raw, args } = row;
      const use = (subject, role = '#' + cmd) => {
        // A line can show the same character more than once.
        const last = subject.rows.at(-1);
        if (last?.file !== file || last.line !== line) subject.rows.push({ file, line, role, raw });
      };
      if (isList) {
        // The player matches a gallery entry by whole comma-separated fields.
        if (cmd || /^title_list$/i.test(file)) return;
        const folder = /^music_list$/i.test(file) ? 'bgm' : 'bg';
        for (const name of args) {
          const match = media.get(assetKey(folder, name));
          if (match) use(match, '鉴赏列表');
        }
        return;
      }
      const asset = (folder, name) => {
        if (!name) return;
        use(resource(folder, name));
        // Be conservative when a malformed command includes the extension.
        const pos = name.lastIndexOf('.');
        if (pos > 0) {
          const match = media.get(assetKey(folder, name.slice(0, pos)));
          if (match?.files.some((x) => x.file.toLowerCase() === name.toLowerCase())) use(match);
        }
      };
      engine.visitAssets(row, asset);
      if (cmd === 'anime_off') asset('system', args[0]);
      if (cmd === 'album')
        for (const name of ['albumbg', 'cvthumb']) {
          const optional = media.get(assetKey('system', name));
          if (optional) use(optional);
        }
      const { speaker, label, labelRole } = describeRow(row);
      if (speaker) use(item(speakers, speaker, { name: speaker }), '对白');
      if (label) {
        const subject = item(labels, file + '\0' + label, { file, name: label });
        use(subject, { definition: '定义', jump: '跳转', conditional_jump: '条件跳转' }[labelRole]);
      }
    });
    return { media, labels, speakers };
  }

  function blockReason(project, asset, index) {
    if (project.readOnly) return '工程只读。';
    if (!asset) return '未找到该素材。';
    if (asset.packed || project.packed?.includes(asset.folder))
      return 'PAK 内素材只读，请先另存为散文件工程。';
    const key = assetKey(asset.folder, asset.name);
    const count = (index || build(project)).media.get(key)?.rows.length;
    if (count) return '仍有 ' + count + ' 行引用，请先修改对应剧本。';
    if (defaults.has(key)) return '引擎默认素材，无法改名或删除。';
    return '';
  }
  const api = { build, blockReason, assetKey, visitSearchRows };
  if (typeof module === 'object') module.exports = api;
  else root.ProjectReferences = api;
})(globalThis);
