'use strict';
// One viewer for the tree and library. Only the current item has a live source.
const AssetPreview=(()=>{
  let active=null;
  const clamp=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
  const types={script:['剧本','FileText'],config:['当前工程设置','Settings2'],...assetGroups};
  function kind(a){
    if(a.folder==='script'||a.folder==='config')return 'text';
    if(/\.(png|jpe?g|jpe|bmp|dib|webp|gif|avif|tiff?|tlg|tga|dds|psd|pcx)$/i.test(a.file))return 'image';
    if(/\.(mp4|m4v|mov|webm|avi|wmv|asf|mpe?g|mpe|vob|mkv|ogv|flv|ts|m2ts|3gp|bik)$/i.test(a.file))return 'video';
    return 'audio';
  }
  function thumbnail(a){
    if(kind(a)!=='image')return ico(types[a.folder][1]);
    const image=el('img');image.loading='lazy';image.decoding='async';image.alt='';image.draggable=false;
    image.onerror=()=>image.replaceWith(ico('FileImage'));
    image.src=a.url;return image;
  }
  function open(items,at,options){
    if(!items[at])return;
    active?.();
    const dialog=el('dialog','assetViewer'),shell=div('av-frame'),header=el('header','av-head');
    const title=span('av-title ellipsis'),category=span('av-category'),page=span('av-page');
    title.id='av-title';dialog.setAttribute('aria-labelledby',title.id);title.setAttribute('aria-live','polite');
    const viewport=div('av-viewport'),content=div('av-content'),message=div('av-message');
    const footer=el('footer','av-footer'),info=span('av-info ellipsis'),hint=span('av-hint ellipsis');
    viewport.tabIndex=0;message.setAttribute('role','status');
    const previous=ib('ChevronLeft','上一页  Page Up',()=>go(at-1)),next=ib('ChevronRight','下一页  Page Down',()=>go(at+1));
    previous.classList.add('av-prev');next.classList.add('av-next');
    const nav=put(div('av-nav'),previous,page,next);
    const fullscreen=ib('Maximize','全屏  F / F11',toggleFull);
    const closeButton=ib('X','关闭预览  Esc',close),windowControls=div('av-window');
    closeButton.classList.add('av-close');windowControls.hidden=true;
    header.append(category,title,div('spacer'),nav,fullscreen,closeButton,windowControls);
    const tools=div('av-tools'),imageTools=div('av-group'),mediaTools=div('av-group'),textTools=div('av-group');
    const use=btn(options.label,options.label==='插入剧本'?'Plus':'Pencil',()=>{
      const item=items[at];close();options.use(item);
    },'fill av-use');
    const stage=put(viewport,content,message);
    tools.append(imageTools,mediaTools,textTools);footer.append(info,div('spacer'),hint,use);
    shell.append(header,stage,tools,footer);dialog.append(shell);document.body.append(dialog);
    let current=null,media=null,photo=null,revision=0,pending=null,closed=false,drag=null;
    const detachWindow=window.PreviewWindow?.attachViewer(windowControls,close);
    windowControls.addEventListener('click',e=>{
      if(dialog.classList.contains('av-expanded')&&e.target.closest('.pms-win-max')){
        dialog.classList.remove('av-expanded');fullState();
      }
    },true);
    let zoom=1,x=0,y=0,fit=true,angle=0,flip=false,backdrop=0,textSize=15;
    let volume=1,muted=false,rate=1,loop=false;
    const minus=ib('ZoomOut','缩小  −',()=>resize(zoom/1.25));
    const plus=ib('ZoomIn','放大  +',()=>resize(zoom*1.25));
    const percent=btn('100%',null,()=>resize(1),'av-percent','原始大小  1');
    const adapt=btn('适应窗口','Scan',()=>resetView(),'av-btn','适应窗口  0');
    const original=btn('原大',null,()=>resize(1),'av-btn','原始大小  1');
    const mirror=ib('FlipHorizontal','水平翻转',()=>{flip=!flip;x=-x;paint()});
    const background=ib('Grid2X2','切换背景：棋盘格 / 深色 / 白色',()=>{
      backdrop=(backdrop+1)%3;viewport.dataset.backdrop=backdrop;
    });
    imageTools.append(minus,percent,plus,div('av-rule'),adapt,original,div('av-rule'),
      ib('RotateCcw','逆时针旋转  Shift+R',()=>rotate(-1)),ib('RotateCw','顺时针旋转  R',()=>rotate(1)),mirror,background,
      div('av-rule'),ib('RefreshCw','重置视图',()=>{flip=false;angle=0;resetView()}));
    const speed=el('select','av-speed');speed.setAttribute('aria-label','播放速度');
    for(const n of [.5,.75,1,1.25,1.5,2,3,4])speed.add(new Option(n+'×',String(n)));speed.value='1';
    speed.onchange=()=>{rate=Number(speed.value);if(media)media.playbackRate=rate};
    const repeat=btn('循环','Repeat1',()=>{loop=!loop;repeat.setAttribute('aria-pressed',String(loop));if(media)media.loop=loop},'av-btn');
    repeat.setAttribute('aria-pressed','false');
    function seek(delta){
      if(!media||!Number.isFinite(media.duration))return;
      media.currentTime=clamp(media.currentTime+delta,0,media.duration);
    }
    mediaTools.append(btn('快退 5 秒','Rewind',()=>seek(-5),'av-btn av-back'),
      btn('快进 5 秒','FastForward',()=>seek(5),'av-btn av-forward'),div('av-rule'),
      btn('重播','RotateCcw',()=>{if(media){media.currentTime=0;return media.play()}},'av-btn'),repeat,div('av-rule'),span('small','倍速'),speed);
    function font(n){textSize=clamp(n,10,32);content.style.setProperty('--text-size',textSize+'px');typeSize.textContent=textSize+' px'}
    const typeSize=span('av-percent',textSize+' px');
    textTools.append(ib('Minus','缩小文字',()=>font(textSize-1)),typeSize,ib('Plus','放大文字',()=>font(textSize+1)));
    function expanded(){return document.fullscreenElement===shell||dialog.classList.contains('av-expanded')}
    function fullState(){
      if(closed)return;
      const full=expanded();put(fullscreen,ico(full?'Minimize':'Maximize'));
      closeButton.hidden=full&&windowControls.childElementCount>0;
      windowControls.hidden=!closeButton.hidden;
      fullscreen.title=full?'退出全屏  F / F11':'全屏  F / F11';fullscreen.setAttribute('aria-label',fullscreen.title);
    }
    async function toggleFull(){
      if(document.fullscreenElement===shell)await document.exitFullscreen();
      else if(dialog.classList.contains('av-expanded'))dialog.classList.remove('av-expanded');
      else try{await shell.requestFullscreen()}catch{if(!closed)dialog.classList.add('av-expanded')}
      fullState();
    }
    function close(){
      if(closed)return;closed=true;active=null;stop();observer.disconnect();detachWindow?.();
      document.removeEventListener('fullscreenchange',fullState);
      if(document.fullscreenElement&&dialog.contains(document.fullscreenElement))document.exitFullscreen().catch(()=>{});
      if(dialog.open)dialog.close();dialog.remove();
    }
    function stop(){
      revision++;
      if(pending){invoke('cancelPreview',{url:pending}).catch(()=>{});pending=null}
      if(media){
        volume=media.volume;muted=media.muted;rate=media.playbackRate;
        media.onerror=null;media.pause();media.removeAttribute('src');media.load();media=null;
      }
      if(photo){photo.onerror=null;photo.removeAttribute('src');photo=null}
      release();content.replaceChildren();
    }
    function dimensions(){
      if(!photo?.naturalWidth)return null;
      let w=photo.naturalWidth,h=photo.naturalHeight;
      if(angle%180)[w,h]=[h,w];
      const vw=viewport.clientWidth,vh=viewport.clientHeight;
      if(!vw||!vh)return null;
      return {w,h,vw,vh,ratio:Math.min(vw/w,vh/h,1)};
    }
    function paint(){
      const bounds=dimensions();if(!bounds)return;
      const {w,h,vw,vh,ratio}=bounds;
      if(fit)zoom=ratio;
      const mx=Math.max(0,(w*zoom-vw)/2),my=Math.max(0,(h*zoom-vh)/2);
      x=clamp(x,-mx,mx);y=clamp(y,-my,my);
      viewport.classList.toggle('pannable',mx>0||my>0);
      photo.style.transform='translate(-50%,-50%) translate('+x+'px,'+y+'px) scale('+(flip?-zoom:zoom)+','+zoom+') rotate('+angle+'deg)';
      percent.textContent=(zoom<.1?(zoom*100).toFixed(1):Math.round(zoom*100))+'%';
      adapt.setAttribute('aria-pressed',String(fit));original.setAttribute('aria-pressed',String(!fit&&zoom===1));
      mirror.setAttribute('aria-pressed',String(flip));minus.disabled=zoom<=Math.min(.05,ratio);plus.disabled=zoom>=32;
    }
    function resize(value,e){
      const bounds=dimensions();if(!bounds)return;
      const nextZoom=clamp(value,Math.min(.05,bounds.ratio),32),factor=nextZoom/zoom;
      // Keep the pixel under the mouse fixed until an edge reaches the frame.
      const rect=viewport.getBoundingClientRect();
      const px=e?e.clientX-rect.left-rect.width/2:0,py=e?e.clientY-rect.top-rect.height/2:0;
      x=px-(px-x)*factor;y=py-(py-y)*factor;zoom=nextZoom;fit=false;paint();
    }
    function resetView(){fit=true;x=y=0;paint()}
    function rotate(dir){angle=(angle+dir*90+360)%360;x=y=0;paint()}
    function release(){
      if(drag&&viewport.hasPointerCapture(drag.id))viewport.releasePointerCapture(drag.id);
      drag=null;viewport.classList.remove('dragging');
    }
    viewport.onpointerdown=e=>{
      if(!photo||e.button!==0||!viewport.classList.contains('pannable'))return;
      drag={id:e.pointerId,x:e.clientX-x,y:e.clientY-y};viewport.setPointerCapture(drag.id);viewport.classList.add('dragging');
    };
    viewport.onpointermove=e=>{if(drag?.id===e.pointerId){x=e.clientX-drag.x;y=e.clientY-drag.y;paint()}};
    viewport.onpointerup=viewport.onlostpointercapture=viewport.onpointercancel=release;
    viewport.addEventListener('wheel',e=>{if(!photo||!e.deltaY)return;e.preventDefault();resize(zoom*(e.deltaY<0?1.15:1/1.15),e)},{passive:false});
    viewport.ondblclick=e=>{if(photo){if(fit)resize(1,e);else resetView()}};
    const observer=new ResizeObserver(paint);observer.observe(viewport);
    document.addEventListener('fullscreenchange',fullState);
    dialog.addEventListener('close',close,{once:true});
    dialog.oncancel=e=>{e.preventDefault();if(expanded())toggleFull().catch(problem);else close()};
    function busy(status){message.hidden=false;put(message,span('spin'),span('',status))}
    function fail(reason){
      message.hidden=false;message.replaceChildren(ico('CircleAlert'),el('b','','无法预览此文件'),span('',reason||'请检查文件是否完整或重新导入素材。'),btn('重试','RefreshCw',()=>go(at),'borderBtn'));
    }
    function describe(extra=''){
      const facts=[current.file.split('.').pop().toUpperCase(),human(current.size),extra,current.packed?'PAK':''];
      info.textContent=info.title=facts.filter(Boolean).join('  ·  ');
    }
    function mount(url,id,converted=false){
      const type=kind(current);
      const error=async()=>{
        if(id!==revision||pending)return;
        if(converted){fail('转换后仍无法解码，请检查原文件。');return}
        pending=current.url;busy('正在生成兼容预览…');
        try{
          const result=await invoke('previewMedia',{url:current.url});
          if(id!==revision)return;
          pending=null;
          if(!result?.url)throw Error('无法读取预览文件。');
          mount(result.url,id,true);
        }catch(e){if(id===revision){pending=null;fail(e.message)}}
      };
      if(type==='image'){
        const img=photo=el('img','av-photo');img.alt=current.file;img.draggable=false;
        img.onload=()=>{
          if(id!==revision||photo!==img)return;
          message.hidden=true;imageTools.inert=false;paint();describe(img.naturalWidth+' × '+img.naturalHeight);
        };
        img.onerror=error;content.replaceChildren(img);img.src=url;return;
      }
      if(media){media.onerror=null;media.pause();media.removeAttribute('src');media.load()}
      const player=media=el(type,'av-media');
      // Keep the viewer header and its window buttons available in fullscreen.
      player.controls=true;player.controlsList='nodownload nofullscreen';player.preload='metadata';player.loop=loop;
      player.volume=volume;player.muted=muted;player.defaultPlaybackRate=rate;player.playbackRate=rate;speed.value=String(rate);
      player.onratechange=()=>{if(player!==media)return;rate=player.playbackRate;speed.value=String(rate)};
      player.onloadedmetadata=()=>{
        if(id!==revision||media!==player)return;
        if(type==='video'&&!player.videoWidth){error();return}
        message.hidden=true;mediaTools.inert=false;
        const width=player.videoWidth,height=player.videoHeight,seconds=Math.floor(player.duration);
        const duration=Number.isFinite(seconds)?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):'';
        describe([width?width+' × '+height:'',duration].filter(Boolean).join('  ·  '));
      };
      player.onerror=error;
      if(type==='audio'){
        const [label,icon,color]=types[current.folder];
        const art=put(div('av-art'),ico(icon));art.style.setProperty('--art',color);
        const deck=put(div('av-deck'),art,el('b','ellipsis',current.file),span('small',label),player);
        content.replaceChildren(deck);
      }else{player.playsInline=true;player.ondblclick=e=>{e.preventDefault();fullscreen.click()};content.replaceChildren(player)}
      player.src=url;
    }
    function go(n){
      if(n<0||n>=items.length||closed)return;
      const hadFocus=content.contains(document.activeElement);
      stop();at=n;current=items[n];const type=kind(current);
      const [label,icon,color]=types[current.folder];
      title.title=title.textContent=current.file;put(category,ico(icon),label);category.style.setProperty('--tone',color||'#355cc6');
      previous.disabled=n===0;next.disabled=n===items.length-1;page.textContent=(n+1)+' / '+items.length;
      nav.hidden=items.length<2;
      use.hidden=options.canUse?!options.canUse(current):false;
      viewport.dataset.kind=type;viewport.dataset.backdrop=backdrop;viewport.classList.remove('pannable');
      imageTools.hidden=type!=='image';textTools.hidden=type!=='text';mediaTools.hidden=type!=='audio'&&type!=='video';
      imageTools.inert=true;mediaTools.inert=true;
      if(type==='text'){
        const source=String(current.text??'');message.hidden=true;
        info.textContent=info.title=(source.match(/\n/g)||[]).length+1+' 行  ·  '+source.length.toLocaleString()+' 字符';
        hint.textContent='只读预览当前内容';content.append(el('pre','av-text',source));
      }else{
        fit=true;zoom=1;x=y=angle=0;flip=false;percent.textContent='—';describe();
        hint.textContent=type==='image'?'滚轮缩放  ·  拖动平移  ·  双击原大 / 适应  ·  ← → 翻页':'空格播放 / 暂停  ·  ← → 快退 / 快进  ·  PgUp / PgDn 切换';
        busy('正在读取…');mount(current.url,revision);
      }
      hint.title=hint.textContent;
      if(hadFocus||document.activeElement===document.body)viewport.focus({preventScroll:true});
    }
    ObjectMenus.bind(viewport, () => {
      const {item,copyItem}=ObjectMenus;
      const actions=[];
      if (photo && !imageTools.inert) actions.push(
        item('适应窗口',resetView),item('原始大小',()=>resize(1)),
        item('顺时针旋转',()=>rotate(1)),item('水平翻转',()=>mirror.click()),null);
      if (media && !mediaTools.inert) actions.push(
        item(media.paused?'播放':'暂停',()=>media.paused?media.play():media.pause()),
        item('快退 5 秒',()=>seek(-5)),item('快进 5 秒',()=>seek(5)),
        item(loop?'取消循环':'循环播放',()=>repeat.click()),null);
      if (kind(current)==='text') actions.push(copyItem('复制全部文本',current.text),
        item('全选',()=>getSelection().selectAllChildren(content.querySelector('pre'))));
      actions.push(copyItem('复制文件名',current.file));
      if (!use.hidden) actions.push(item(options.label,()=>use.click()));
      if (items.length>1) actions.push(null,item('上一页',()=>go(at-1),previous.disabled),
        item('下一页',()=>go(at+1),next.disabled));
      actions.push(null,item(expanded()?'退出全屏':'全屏',toggleFull),item('关闭预览',close));
      return actions;
    });
    dialog.onkeydown=e=>{
      if(e.isComposing||e.metaKey||e.altKey||e.ctrlKey||e.target.tagName==='SELECT')return;
      const key=e.key.toLowerCase();
      const action=()=>{
        if(key==='pageup')return go(at-1);
        if(key==='pagedown')return go(at+1);
        if(key==='f'||key==='f11'){if(!e.repeat)fullscreen.click();return}
        if(media){
          // Native controls use arrows for the timeline and volume when focused.
          if(e.target===media)return false;
          if(key===' '){
            if(e.target.closest('button'))return false;
            if(media.paused)media.play().catch(err=>{if(err.name!=='AbortError')fail(err.message)});else media.pause();return;
          }
          if((key==='arrowleft'||key==='arrowright')&&Number.isFinite(media.duration)){
            seek(key==='arrowleft'?-5:5);return;
          }
          return false;
        }
        if(key==='arrowleft')return go(at-1);
        if(key==='arrowright')return go(at+1);
        if(!photo)return false;
        if(key==='home')return go(0);
        if(key==='end')return go(items.length-1);
        if(key==='+'||key==='=')return resize(zoom*1.25);
        if(key==='-')return resize(zoom/1.25);
        if(key==='0')return resetView();
        if(key==='1')return resize(1);
        if(key==='r')return rotate(e.shiftKey?-1:1);
        return false;
      };
      if(action()!==false){e.preventDefault();e.stopPropagation()}
    };
    active=close;dialog.showModal();go(at);viewport.focus({preventScroll:true});return dialog;
  }
  return {open,close:()=>active?.(),kind,thumbnail};
})();
