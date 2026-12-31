'use strict';

async function agentPanel() {
  if (macStudio) return toast('AI Agent 命令行工具目前仅支持 Windows。');
  const pr = project;
  const root = pr.root;
  const data = await invoke('agentProfiles', { root });
  if (project !== pr || document.querySelector('dialog[open]')) return;
  const m = panel('AI Agent 接入', 'Bot', 710);
  m.d.classList.add('agent-panel');
  const locked = pr.readOnly || data.sample;
  const path = div('agent-path', root);
  path.title = pr.config.gametitle;
  const status = span(
    'agent-status',
    pr.agentShared ? '已交给 Agent' : pr.readOnly ? '工作台只读' : '工作台编辑中',
  );
  const location = put(
    div('row'),
    ico('FolderOpen'),
    path,
    status,
    ib('FolderOpenDot', '打开工程目录', () => invoke('show')),
  );
  const clients = div('agent-clients');
  clients.setAttribute('role', 'group');
  clients.setAttribute('aria-label', '选择 AI 客户端');
  const description = div('agent-description');
  const skill = btn(
    '定位 Skill 压缩包',
    'FolderOpen',
    () => invoke('agentSkill', { root }),
    'borderBtn',
  );
  skill.hidden = !data.hasSkill;
  const skillRow = put(div('row small'), span('', '软件目录：pymo-studio-skill.zip'), skill);
  const toggle = el('input');
  toggle.type = 'checkbox';
  toggle.disabled = data.sample;
  const permission = put(el('label', 'row agent-write'), toggle, '允许修改和导出');
  const access = put(
    div('row'),
    permission,
    span(
      'small',
      pr.projectType === 'cpymo'
        ? 'CPyMO · 直接编辑 src/*.ykm，编译检查通过后才能写入。'
        : '适用于下方 MCP 配置；通过 PyMO 写入时须通过检查，并生成审阅记录。',
    ),
  );

  let index = 0;
  const selected = () => (toggle.checked ? data.write : data.read)[index];
  const code = el('pre', 'agent-code');
  code.tabIndex = 0;
  const prompt = el('pre', 'agent-prompt');
  prompt.tabIndex = 0;
  const feedback = div('agent-feedback');
  feedback.setAttribute('role', 'status');
  const options = () => ({ root, allowWrite: toggle.checked });
  const copy = async (field) => {
    const { id, name } = selected();
    await invoke('agentCopy', { ...options(), id, field });
    const labels = {
      config: '接入内容',
      prompt: '起步提示词',
      command: '程序路径',
      arguments: '参数（每行一项）',
      checkCommand: 'PowerShell 检查命令',
      registerCommand: '本地注册命令',
    };
    feedback.textContent = '已复制 ' + name + ' 的' + labels[field];
  };
  const copyConfig = btn('复制配置', 'Copy', () => copy('config'), 'fill');
  const copyPrompt = btn('复制提示词', 'Copy', () => copy('prompt'), 'borderBtn');
  const title = el('strong');
  const register = btn('复制本地注册命令', 'Copy', () => copy('registerCommand'), 'borderBtn');
  const fields = put(
    div('row agent-fields'),
    btn('复制程序路径', 'Copy', () => copy('command'), 'borderBtn'),
    btn('复制参数', 'Copy', () => copy('arguments'), 'borderBtn'),
    btn('复制检查命令', 'Copy', () => copy('checkCommand'), 'borderBtn'),
    register,
  );
  const preview = put(
    div('agent-preview'),
    put(div('row'), title, div('spacer'), copyConfig),
    code,
    fields,
    put(div('row'), el('strong', '', '起步提示词'), div('spacer'), copyPrompt),
    prompt,
  );
  const instructions = div('note');
  const installation = div('agent-result small');
  installation.setAttribute('role', 'status');
  const generated = new Map();
  const exportKey = ({ id, allowWrite }) => id + ':' + allowWrite;
  const showConfig = btn(
    '打开接入文件目录',
    'FolderOpen',
    () => invoke('agentShowConfig', { ...options(), id: selected().id }),
    'borderBtn',
  );
  const install = btn(
    '导出接入文件',
    'Files',
    async () => {
      install.disabled = true;
      try {
        const request = { ...options(), id: selected().id };
        const { created, skipped, directory } = await invoke('agentExportConfig', request);
        generated.set(exportKey(request), directory);
        if (selected().id !== request.id || toggle.checked !== request.allowWrite) return;
        const messages = [];
        if (created.length) messages.push('已导出：' + created.join('、') + '。');
        if (skipped.length) messages.push('保留已有文件：' + skipped.join('、') + '。');
        installation.textContent = messages.join(' ');
        showConfig.title = directory;
        showConfig.hidden = false;
        installation.scrollIntoView({ block: 'nearest' });
      } finally {
        install.disabled = data.sample || !data.available;
      }
    },
    'borderBtn',
  );
  install.disabled = data.sample || !data.available;
  const detail = el('details', 'agent-detail');
  const filenames = div('small');
  detail.append(el('summary', '', '包含哪些文件？'), filenames);
  const setup = put(div('agent-setup'), put(div('row'), install, showConfig, detail), installation);
  if (!data.available)
    m.body.append(div('warn', '未找到 pymo-agent.exe，请安装工作台或完整解压便携版。'));
  m.body.append(location, clients, description, access, setup, preview, skillRow, instructions);
  m.foot.append(feedback, div('spacer'));
  m.add('关闭', m.close);
  const reload = m.add(
    '重新载入工程',
    async () => {
      m.close();
      await act('reload');
    },
    true,
    'RefreshCw',
  );
  reload.hidden = !pr.readOnly;
  const saveOnly = m.add(
    '保存全部',
    async () => {
      await save();
      render();
      feedback.textContent = 'Agent 可读取最新内容';
    },
    true,
    'Save',
  );
  const handoff = m.add(
    '保存并交给 Agent',
    async () => {
      if (busy || project !== pr) return;
      busy = true;
      try {
        if (saving) await saving;
        if (dirty()) await save();
        if (dirty() || project !== pr) throw Error('工程已更改，请重试。');
        const shared = await invoke('agentHandoff', { root });
        m.close();
        await setProject(shared);
        toast('工作台已切换为只读。Agent 完成后，点击状态栏的「重新载入工程」。');
      } finally {
        busy = false;
      }
    },
    true,
    'ArrowRightLeft',
  );

  function guidance() {
    if (data.sample)
      return '当前是内置教程。请新建工程，或另存并打开可编辑副本，再导出接入文件或交给 Agent。';
    if (pr.agentShared)
      return '已释放工程写入锁。Agent 完成后，重新载入工程即可查看改动并继续编辑。';
    if (pr.readOnly) return '工作台当前只读。请先处理其他编辑进程或恢复冲突，再重新载入工程。';
    if (toggle.checked)
      return '工作台编辑时，Agent 只能读取已保存内容。应用新配置后，点击「保存并交给 Agent」或保存并关闭工程，才能写入或导出。';
    return 'MCP 默认只读，只能查看已保存内容。若要修改或导出，请勾选上方选项，更新客户端配置并重新连接。';
  }

  function render() {
    const client = selected();
    const directory = generated.get(exportKey({ ...options(), id: client.id }));
    setup.hidden = !client.files.length;
    register.hidden = !client.registerCommand;
    installation.textContent = '';
    showConfig.hidden = !directory;
    showConfig.title = directory || '';
    filenames.textContent =
      '保存到工作台的用户数据目录：' + client.files.join('、') + '。保留已有文件。';
    [...clients.children].forEach((b, i) => b.setAttribute('aria-pressed', String(i === index)));
    description.textContent = client.description;
    skillRow.hidden = !data.hasSkill;
    title.textContent = client.id === 'codex' ? 'MCP 配置 · TOML' : 'MCP 配置 · JSON';
    code.textContent = client.config;
    prompt.textContent = client.prompt;
    code.scrollTop = prompt.scrollTop = 0;
    feedback.textContent = '';
    saveOnly.hidden = locked || !dirty() || toggle.checked;
    handoff.hidden = locked || !toggle.checked;
    instructions.textContent = guidance();
  }
  for (const [i, profile] of data.read.entries()) {
    const button = btn(profile.name, null, () => {
      index = i;
      render();
    });
    button.dataset.client = profile.id;
    clients.append(button);
  }
  toggle.onchange = render;
  render();
  m.show();
  clients.firstChild.focus();
}
