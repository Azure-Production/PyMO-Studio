// The converter runs behind invoke(). Scenario text is always inserted as text, never HTML.
(function (global) {
  'use strict';
  const encodings = [['auto','自动检测'],['utf8','UTF-8'],['gb18030','GB18030 / GBK'],['shift_jis','Shift JIS'],['utf16-le','UTF-16 LE'],['big5','Big5']];
  const kinds = [['ons','ONScripter'],['kag','KAG / Kirikiri'],['renpy','Ren’Py']];
  const samples = {
    renpy: [
      'define g = Character("向导")',
      'image guide = "chara/guide.png"',
      '',
      'label start:',
      '    $ place = "canvas"',
      '    scene expression ("bg/" + place + ".png")',
      '    show guide at center',
      '    g "第一笔，想用什么颜色？"',
      '    menu:',
      '        "蓝色":',
      '            jump blue',
      '        "金色":',
      '            g "那就画一束阳光吧。"',
      '    return',
      '',
      'label blue:',
      '    g "那就画一片天空吧。"',
      '    return',
    ].join('\n'),
    ons: [
      '*start','mov $0,"canvas"','bg "bg/"+$0+".png",1','ld c,":a;chara/guide.png",1',
      '【向导】第一笔，想用什么颜色？\\','select "蓝色",*blue,"金色",*gold',
      '*blue','【向导】那就画一片天空吧。\\','goto *finish',
      '*gold','【向导】那就画一束阳光吧。\\','*finish','end',
    ].join('\n'),
    kag: [
      '[macro name=place][image layer=base storage=%file][endmacro]',
      '*start|画室','[place file="bg/canvas.png"]','[image layer=1 storage="chara/guide.png"]',
      '【向导】第一笔，想用什么颜色？[p]',
      '[link target=*blue]蓝色[endlink][r]','[link target=*gold]金色[endlink][s]',
      '*blue','【向导】那就画一片天空吧。[p]','[jump target=*finish]',
      '*gold','【向导】那就画一束阳光吧。[p]','*finish','[end]',
    ].join('\n')
  };
  const count = s => s ? (s.match(/\n/g)||[]).length + (s.endsWith('\n') ? 0 : 1) : 0;
  const badStem = s => !s || s.length>180 || s!==s.trim() || /[\x00-\x1f\x7f<>:"/\\|?*,]|[. ]$|\.txt$/iu.test(s) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|clock\$|conin\$|conout\$) *(?:\.|$)/i.test(s) || ['__proto__','constructor','prototype'].includes(s.toLowerCase());
  const node = (tag, cls, parent, value) => {
    const el = document.createElement(tag); el.className='ptx-'+cls;
    if(value!=null)el.textContent=value;
    if(parent)parent.append(el);return el;
  };
  const box = (cls,parent,value) => node('div',cls,parent,value);
  function action(parent,text,cb,cls='button') {
    const b=node('button',cls,parent,text);b.type='button';b.addEventListener('click',cb);return b;
  }
  function select(parent,label,options,selected) {
    const group=node('label','group',parent);node('span','caption',group,label);
    const s=node('select','select',group);s.setAttribute('aria-label',label);
    for (const [k,v] of options) {const o=node('option','option',s,v);o.value=k;}
    s.value=selected;return s;
  }
  function input(parent,label,value,type='text') {
    const el=node('input','input',parent);el.type=type;el.value=value;el.setAttribute('aria-label',label);el.autocomplete='off';el.spellcheck=false;
    return el;
  }
  function editor(parent,title,placeholder) {
    const pane=box('pane',parent),heading=box('pane-head',pane);
    const titleLabel=node('strong','pane-title',heading,title);
    const description=node('span','pane-description',heading);
    const stats=node('span','pane-stats',heading,'0 行');
    const body=box('pane-body',pane);
    const gutter=box('gutter',body);gutter.setAttribute('aria-hidden','true');
    const numbers=box('numbers',gutter);
    const area=node('textarea','code',body);area.setAttribute('aria-label',title);area.wrap='off';area.placeholder=placeholder;area.spellcheck=false;area.autocapitalize='off';
    let total=1, dirty=true;
    const draw=()=>{
      const first=Math.floor(area.scrollTop/22), visible=Math.ceil(area.clientHeight/22)+2;
      numbers.style.transform='translateY('+(first*22-area.scrollTop)+'px)';
      numbers.textContent=Array.from({length:Math.min(visible,Math.max(0,total-first))},(_,i)=>first+1+i).join('\n');
    };
    const refresh=()=>{
      total=area.value ? count(area.value)+(area.value.endsWith('\n')?1:0) : 1;
      stats.textContent=count(area.value).toLocaleString('zh-CN')+' 行';
      gutter.style.width=Math.max(38,17+String(total).length*8)+'px';dirty=true;draw();
    };
    const sync=()=>{if(dirty) {dirty=false;refresh();dirty=false;}else draw();};
    area.addEventListener('scroll',draw);area.addEventListener('input',refresh);
    area.addEventListener('keydown',event=>{
      if(event.key==='Tab' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !area.readOnly && !event.altKey) {
        event.preventDefault();area.setRangeText('    ',area.selectionStart,area.selectionEnd,'end');area.dispatchEvent(new Event('input',{bubbles:true}));
      }
    });
    function set(v) {area.value=v||'';area.scrollTop=area.scrollLeft=0;refresh();}
    function jump(line) {
      const s=area.value;let begin=0;
      for(let i=1;i<line;i++){const x=s.indexOf('\n',begin);if(x<0)break;begin=x+1;}
      let end=s.indexOf('\n',begin);if(end<0)end=s.length;
      area.focus({preventScroll:true});area.setSelectionRange(begin,end);area.scrollTop=Math.max(0,22*(line-1)-area.clientHeight/2+22);area.scrollLeft=0;draw();
    }
    return {area,heading,body,titleLabel,description,set,jump,sync};
  }
  let active=null;
  function open({project,invoke,onImport,onMigrate,format='ons'}) {
    if(active?.isConnected){active.focus();return active;}
    if(!project || typeof invoke!=='function' || typeof onImport!=='function')throw new Error('缺少工程或转译接口');
    const dialog=active=node('dialog','dialog',document.body);dialog.setAttribute('aria-label','脚本转译');
    const shell=box('shell',dialog),head=box('header',shell);
    const mark=node('img','mark',head);mark.src='icon.png';mark.alt='';
    node('strong','title',head,'脚本转译');
    node('span','subhead',head,project.config?.gametitle || '当前工程');
    const warning=node('span','notice',head,'实验性功能 · 正在开发中，不保证稳定性');
    warning.id='translation-notice';dialog.setAttribute('aria-describedby',warning.id);
    const close=action(head,'×',requestClose,'close');close.setAttribute('aria-label','关闭转译窗口');
    const tools=box('tools',shell);
    const kind=select(tools,'原格式',kinds,kinds.some(([id])=>id===format)?format:'ons');
    const enc=select(tools,'编码',encodings,'auto');
    const browse=action(tools,'打开脚本…',()=>load(false));
    const reread=action(tools,'重新解码',()=>load(true));
    const example=action(tools,'载入示例',sample,'plain');
    const spacer=box('spacer',tools);
    const more=action(tools,'转译选项',toggleOptions,'plain');more.setAttribute('aria-expanded','false');
    const run=action(tools,'转译为 PyMO  →',convert,'primary');run.title=shortcutText('Ctrl + Enter');
    const optionbar=box('options',shell);optionbar.hidden=true;
    const mode=select(optionbar,'转译方式',[['hybrid','混合转译'],['static','静态转译']],'hybrid');
    mode.title='混合转译会推演变量、宏和部分分支；静态转译只解析脚本中直接写出的指令。';
    node('span','caption',optionbar,'原作画布');
    const sourceWidth=input(optionbar,'原作宽度','800','number'),mul=node('span','caption',optionbar,'×'),sourceHeight=input(optionbar,'原作高度','600','number');
    for(const el of [sourceWidth,sourceHeight]) {el.min='1';el.max='16384';el.step='1';}
    const voiceLabel=node('label','group',optionbar);node('span','caption',voiceLabel,'语音通道');
    const voice=input(voiceLabel,'ONS 语音通道','','number');voice.min='0';voice.max='9999';voice.step='1';voice.placeholder='自动';
    node('span','option-note',optionbar,'按原作分辨率换算立绘坐标。');
    const split=box('split',shell);
    const src=editor(split,'原脚本','');
    const dst=editor(split,'PyMO 脚本','转译结果将在这里显示，可直接编辑。');
    const result=box('results',shell), tabs=box('tabs',result);
    const problems=action(tabs,'待处理  0',()=>showTab('issues'),'tab');
    const inventory=action(tabs,'素材清单  0',()=>showTab('assets'),'tab');
    const log=action(tabs,'迁移记录',()=>showTab('log'),'tab');
    const totals=node('span','totals',tabs);
    const report=action(tabs,'导出报告…',exportReport,'plain');
    const migrate=action(tabs,'迁移素材…',transfer,'button');
    const detail=box('detail',result);detail.setAttribute('aria-live','polite');
    const status=box('status',shell);status.setAttribute('role','status');
    const foot=box('footer',shell);
    const nameLabel=node('label','group',foot);node('span','caption',nameLabel,'新脚本名');
    const name=input(nameLabel,'新脚本名','');name.maxLength=180;name.placeholder='不含 .txt';
    const startLabel=node('label','check',foot);const asStart=input(startLabel,'设为入口','','checkbox');node('span','caption',startLabel,'设为入口脚本');
    box('spacer',foot);const cancel=action(foot,'取消',requestClose);
    const accept=action(foot,'导入工程',submit,'primary');
    const ask=node('dialog','confirm',dialog),askText=box('confirm-text',ask),askBtns=box('confirm-buttons',ask);
    ask.setAttribute('aria-label','确认操作');
    // Resolve the active prompt directly. Native dialog close events are queued
    // and may arrive after the following prompt has already opened.
    let pendingChoice=null;
    function finishChoice(accepted) {
      if(!pendingChoice)return;
      const done=pendingChoice;pendingChoice=null;
      if(ask.open)ask.close(accepted?'yes':'no');
      done(!closed && accepted);
    }
    const no=action(askBtns,'取消',()=>finishChoice(false));
    const yes=action(askBtns,'继续',()=>finishChoice(true),'primary');
    ask.addEventListener('cancel',e=>{e.preventDefault();e.stopPropagation();finishChoice(false);});
    const resize=new ResizeObserver(()=>{src.sync();dst.sync();});resize.observe(split);
    let busy=false,closed=false,sourceDirty=false,touchedOutput=false,hasFile=false,sourceName='',codec='',tab='issues';
    let output=null,sourceVersion=0,convertedVersion=-1,targetNameDirty=false,migration=[],lookup=new Set(),pendingStatus='';
    const listed=()=>output?.assets||[], issues=()=>output?.issues||[],stale=()=>!!output && convertedVersion!==sourceVersion;
    const committed=()=>!!output&&!stale();
    const targetKey=(folder,n)=>(folder+'/'+n).toUpperCase();
    const exists=a=>lookup.has(targetKey(a.folder,a.name));
    const available=()=>listed().filter(x=>!exists(x)&&!project.packed?.includes(x.folder));
    const rebuild=()=>{lookup=new Set((project.assets||[]).map(x=>targetKey(x.folder,x.name)));};
    const duplicate=t=>Object.keys(project.scripts||{}).some(s=>s.toUpperCase()===t.toUpperCase());
    function suggested(base) {
      const clean=String(base||'').replace(/\.txt$/i,'').trim();const normal=badStem(clean)?'translated':clean.slice(0,160);
      let n=normal,i=1;while(duplicate(n)) n=normal+'_'+(++i);return n;
    }
    function validate() {
      if(badStem(name.value))return '请填写有效的脚本名，不要包含路径、保留名称、半角逗号、末尾空格或 .txt。';
      if(duplicate(name.value))return '工程已有同名脚本，请换一个名字。';
      return '';
    }
    function message(text='',level='') {
      pendingStatus=text;
      status.textContent=text;status.dataset.level=level;
    }
    function controls() {
      const ready=committed(), content=!!src.area.value.trim(), valid=!validate();
      for(const el of [kind,enc,browse,example,more,mode,sourceWidth,sourceHeight,voice,name,asStart,close,cancel])el.disabled=busy;
      src.area.readOnly=busy;dst.area.readOnly=busy || !output;
      reread.disabled=busy||!hasFile;run.disabled=busy||!content;
      migrate.disabled=busy||!ready||!available().length;
      report.disabled=busy||!ready;accept.disabled=busy||!ready||!valid||!dst.area.value.trim();
      accept.title=validate() || (stale()?'请先重新转译':'');
      voiceLabel.hidden=kind.value!=='ons';
      src.area.placeholder=kind.value==='renpy'
        ? '粘贴 .rpy 明文，请保留缩进。\n如需跨文件解析角色、图片和标签，请使用“转译 → 自动导入”。'
        : kind.value==='ons'
          ? '打开 0.utf、0.txt 等明文剧本，或粘贴 ONS 脚本。\n如需合并编号剧本、选择译本或读取 NSA 素材，请使用“转译 → 自动导入”。'
          : '粘贴明文脚本，或从上方打开文件。\n无法识别编码时，可手动选择后重新解码。';
      src.description.textContent=(sourceName||'粘贴输入')+(codec?'  /  '+codec:'')+(sourceDirty?'  ·  已编辑':'');
      src.description.title=src.description.textContent;
      dst.description.textContent=stale()?'结果已过期':touchedOutput?'已手动编辑':output?'可编辑':'';
      dst.description.dataset.stale=String(stale());
      problems.textContent='待处理  '+issues().length;inventory.textContent='素材清单  '+listed().length;
      log.hidden=migration.length===0;
      totals.textContent=output?(dst.area.value.match(/^\s*#say\s+/gm)||[]).length+' 条对白  ·  '+listed().filter(exists).length+'/'+listed().length+' 项素材已在工程中':'';
      if(output?.hybrid) totals.textContent='求值 '+output.hybrid.resolved+' · 展开 '+output.hybrid.expanded+' · '+totals.textContent;
      totals.title=totals.textContent;
      dialog.setAttribute('aria-busy',String(busy));
      name.setAttribute('aria-invalid',String(!valid));
    }
    function updateSource() {
      sourceVersion++;controls();
      message(stale()?'原文或转译选项已修改。重新转译后才能迁移、导出或导入。':shortcutText('按 Ctrl + Enter 开始转译。'),stale()?'warn':'');
    }
    function toggleOptions() {optionbar.hidden=!optionbar.hidden;more.setAttribute('aria-expanded',String(!optionbar.hidden));}
    function askUser(text,label) {
      if(closed || ask.open)return Promise.resolve(false);
      askText.textContent=text;yes.textContent=label;ask.returnValue='no';ask.showModal();no.focus();
      return new Promise(resolve=>{pendingChoice=resolve;});
    }
    async function task(label,fn) {
      if(closed||busy||ask.open)return;
      const before=pendingStatus,level=status.dataset.level;
      busy=true;controls();message(label);
      try {const done=await fn();if(!closed&&done===null)message(before,level);}
      catch(e){if(!closed)message(e?.message||String(e),'error');}
      finally {busy=false;if(!closed)controls();}
    }
    function resetResult(){output=null;convertedVersion=-1;touchedOutput=false;dst.set('');migration=[];showTab('issues');}
    let ponsSource=false;
    function putSource(text,title,encoding,file,pons=false) {
      ponsSource=pons;
      src.set(text);hasFile=file;codec=encoding;sourceName=title;sourceDirty=false;
      sourceVersion++;resetResult();if(!targetNameDirty)name.value=suggested(file?title:'translated');
      message(src.area.value.trim()?'已载入原文。检查编码后，单击“转译为 PyMO”。':'文件中没有脚本内容。');controls();
    }
    async function allowReplace() {
      return !(sourceDirty||touchedOutput) || await askUser('载入新内容会替换当前未导入的编辑。是否继续？','替换内容');
    }
    async function load(again) {
      if(busy||closed||!await allowReplace())return;
      await task(again?'正在重新解码…':'正在读取脚本…',async()=>{
        const args={encoding:enc.value,format:kind.value};if(again)args.reread=true;
        const res=await invoke('source',args);if(!res||closed)return null;
        if(typeof res.text!=='string')throw new Error('没有收到有效的文本内容。');
        if(!again&&res.isRpy)kind.value='renpy';
        if(!again&&res.isOns)kind.value='ons';
        putSource(res.text,res.name||'原脚本',res.codec||enc.value,true,res.pons);
      });
    }
    async function sample() {
      if(busy||closed||!await allowReplace())return;
      putSource(samples[kind.value],kind.selectedOptions[0].textContent+' 示例','',false);
      await convert();
    }
    function params() {
      const width=Number(sourceWidth.value),height=Number(sourceHeight.value);
      if(![width,height].every(n=>Number.isInteger(n)&&n>0&&n<=16384))throw new Error('原作宽高必须是 1 至 16384 的整数。');
      const options={width,height,pons:ponsSource,hybrid:mode.value==='hybrid'};
      if(kind.value==='ons'&&voice.value!=='') {
        const n=Number(voice.value);
        if(!Number.isInteger(n)||n<0||n>9999)throw new Error('语音通道请填写 0 至 9999 的整数，或留空。');
        options.voiceChannel=n;
      }
      return options;
    }
    async function convert() {
      if(busy||closed||!src.area.value.trim())return;
      if(touchedOutput && !await askUser('重新转译会替换右侧已手动修改的脚本。','重新转译'))return;
      await task('正在转译…',async()=>{
        const res=await invoke('convert',{text:src.area.value,format:kind.value,options:params()});
        if(!res||closed)return null;
        if(typeof res.script!=='string'||!Array.isArray(res.issues)||!Array.isArray(res.assets))throw new Error('未收到有效的转译结果。');
        output=res;convertedVersion=sourceVersion;touchedOutput=false;migration=[];dst.set(res.script);
        rebuild();showTab(issues().length?'issues':listed().length?'assets':'issues');
        if(!res.script.trim())message('脚本没有生成可导入的内容，请检查原格式。','warn');
        else if(issues().length)message('有 '+issues().length+' 项需要核对。单击下方记录可定位原文。','warn');
        else message('已完成转译。可以修改右侧脚本，或直接导入工程。','good');
      });
    }
    function showTab(nextTab) {
      tab=nextTab;detail.replaceChildren();detail.scrollTop=0;
      for(const [n,el] of [['issues',problems],['assets',inventory],['log',log]])el.setAttribute('aria-pressed',String(n===tab));
      const items=tab==='issues'?issues():tab==='assets'?listed():migration;
      if(!items.length) {
        box('nothing',detail,!output?'转译完成后，这里会列出需要核对的原文和素材。':tab==='issues'?'没有待处理的转译提示。':tab==='assets'?'没有发现静态素材引用。':'尚未迁移素材。');return;
      }
      let offset=0;
      function renderBatch() {
        const frag=document.createDocumentFragment(),limit=Math.min(offset+200,items.length);
        for(;offset<limit;offset++) {
          const item=items[offset];
          if(tab==='issues'){
            const b=action(frag,'',()=>{
              if(stale())return message('原文已修改，请重新转译后再定位。','warn');
              src.jump(+item.line);message('已定位原文第 '+item.line+' 行：'+item.message,'warn');
            },'issue');
            node('span','line',b,'第 '+item.line+' 行');node('span','explain',b,item.message);node('code','excerpt',b,item.source);b.title=item.source;
          } else if(tab==='assets') {
            const row=box('asset',frag);const present=exists(item),packed=project.packed?.includes(item.folder);
            const state=node('span','availability',row,present?'已有同名':packed?'分类已打包':'待迁移');state.dataset.present=String(present);
            node('code','ref',row,item.source).title=item.source;
            const ext=(item.folder==='video'?'.mp4':item.folder==='system'?'.png':project.config?.[item.folder+'format'])||'';
            node('span','arrow',row,'→');const target=item.folder+'/'+item.name+ext;node('code','ref',row,target).title=target;
          } else {const row=box('record',frag,item.text);row.dataset.level=item.level;}
        }
        detail.append(frag);
        if(offset<items.length){const moreRows=action(detail,'再显示 '+Math.min(200,items.length-offset)+' 条',()=>{moreRows.remove();renderBatch();},'plain');}
      }
      renderBatch();
    }
    function transfer() {
      if(!committed())return;
      const assets=available();if(!assets.length)return;
      return task('请选择原作素材根目录…',async()=>{
        const res=await invoke('migrate',{assets});if(!res)return null;
        onMigrate?.(res);
        if(closed)return null;
        rebuild();const added=res.added||[],errs=res.issues||[];
        migration.push(...errs.map(m=>({text:m,level:'warn'})),...added.map(m=>({text:'已导入　'+m,level:'good'})));
        showTab(migration.length?'log':'assets');
        message('本次已导入 '+added.length+' 个素材，'+errs.length+' 个问题。素材已写入工程目录。',errs.length?'warn':'good');
      });
    }
    function exportReport() {
      if(!committed())return;
      const rows=['PyMO Studio · 脚本转译报告',warning.textContent,'来源：'+(sourceName||'粘贴输入'),'格式：'+kind.options[kind.selectedIndex].textContent+'　编码：'+(codec||'文本'),
        '目标脚本：'+name.value+'　'+count(dst.area.value)+' 行'+(touchedOutput?'（结果已手动编辑，以下为最近转译时的记录）':''),'',
        output.hybrid?'混合转译：求值 '+output.hybrid.resolved+' 次，展开 '+output.hybrid.expanded+' 次，未求值 '+output.hybrid.skipped+' 次。':'静态或专用章节转译','',
        '待处理：'+issues().length,...issues().map(x=>'原文第 '+x.line+' 行　'+x.message+'\n  '+x.source),'',
        '素材清单：'+listed().length,...listed().map(x=>x.source+' → '+x.folder+'/'+x.name+'　'+(exists(x)?'已有同名':'尚未导入')),'',
        '迁移记录：'+migration.length,...migration.map(x=>x.text)];
      return task('正在导出报告…',async()=>{const file=await invoke('report',{text:rows.join('\r\n')});if(!file)return null;message('报告已保存：'+file,'good');});
    }
    function submit() {
      if(closed||busy||!committed()||!dst.area.value.trim())return;
      const invalid=validate();if(invalid){message(invalid,'error');name.focus();return;}
      try {
        onImport(name.value,dst.area.value,asStart.checked);dialog.close('imported');cleanup();
      } catch(e){message(e?.message||String(e),'error');}
    }
    async function requestClose() {
      if(closed||busy||ask.open)return;
      if((sourceDirty||touchedOutput) && !await askUser('当前编辑尚未导入工程，关闭后将丢失。已迁移的素材会保留。','放弃编辑'))return;
      dialog.close('cancelled');cleanup();
    }
    function cleanup() {if(closed)return;closed=true;finishChoice(false);resize.disconnect();if(active===dialog)active=null;dialog.remove();}
    dialog.addEventListener('close',e=>{if(e.target===dialog)cleanup();});
    dialog.addEventListener('cancel',e=>{if(e.target!==dialog)return;e.preventDefault();requestClose();});
    dialog.addEventListener('keydown',e=>{
      e.stopPropagation();if(ask.open)return;
      if(shortcutMod(e)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();if(!busy)convert();}
    });
    src.area.addEventListener('input',()=>{sourceDirty=true;updateSource();});
    dst.area.addEventListener('input',()=>{touchedOutput=dst.area.value!==output?.script;controls();if(!stale())message('右侧输出可直接导入。问题和素材清单仍对应最近一次转译。');});
    kind.addEventListener('change',updateSource);
    mode.addEventListener('change',updateSource);
    enc.addEventListener('change',()=>{if(hasFile)message('单击“重新解码”可按所选编码重新读取文件。');});
    for(const el of [sourceWidth,sourceHeight,voice])el.addEventListener('input',updateSource);
    name.addEventListener('input',()=>{targetNameDirty=true;const invalid=validate();message(invalid||(stale()?'原文已修改，请先重新转译。':'将创建新脚本 '+name.value+'.txt'),invalid?'error':'');controls();});
    name.value=suggested('translated');rebuild();showTab('issues');controls();
    message('支持明文脚本。先选择原格式，再打开文件或粘贴原文。');
    dialog.showModal();src.area.focus({preventScroll:true});src.sync();dst.sync();
    return dialog;
  }
  global.Translate={open};
})(window);
