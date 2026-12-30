// PyMO Studio: isolated preview and in-editor playtest. No Node APIs in the renderer.
(function (global) {
  'use strict';
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Number(x) || 0));
  const pct = n => (Number(n) || 0) + '%';
  const geo = global.StageGeometry, {rightMode} = geo;
  const reduced = () => global.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const fallback = new Map();
  const make = (tag, cls, parent, value) => {
    const el = document.createElement(tag);
    el.className = 'pms-' + cls;
    if (value != null) el.textContent = value;
    parent?.append(el);
    return el;
  };
  const box = (cls, parent, value) => make('div',cls,parent,value);
  const button = (parent, label, click, cls = 'action') => {
    const el = make('button', cls, parent, label);
    el.type = 'button';
    el.addEventListener('click', e => { e.stopPropagation(); click(e); });
    return el;
  };
  function mount(element, project, options = {}) {
    if (!element || !project) throw new Error('缺少预览容器或工程');
    const fontFace = global.StageFonts?.acquire(project.config?.pymostudio_font, project.font);
    const face = fontFace?.family || global.StageDialog.family;
    const host = box('stage');
    element.replaceChildren(host);
    host.tabIndex = -1;
    const viewport = box('viewport',host), view = box('view',viewport);
    const scene = box('scene',view);
    const art = box('art',scene), figures = box('figures',scene), overlay = box('overlay',scene);
    const animation = box('anime',scene), shade = box('fade',view), transition = box('transition',view);
    const prompt = box('prompt',view), notice = box('notice',host);
    notice.hidden = true; notice.setAttribute('role','status');
    const actors = new Map(), channels = new Map(), listeners = new AbortController();
    const { signal } = listeners;
    let menuView, dialogView, skins, assets, currentAssets, assetCount, vm, frame, shown, toolbar, barBackground, modal, closingModal, title;
    let playing = false, disposed = false, runId = 0, busy = false, skip = false, finishWait, typeDone, actorDrag;
    let toastTimer, autoTimer, auto = false, autoButton, movie, animationKey, history = [], highlight = 0;
    let fast=false, fastButton, held=false, detachWindow;
    let volume = 0.8, charDelay = 0, autoInterval = 2700;
    const projectKey = 'pymo.studio.play.v1:' + (project.root || project.config?.gametitle || project.config?.title || 'untitled') + ':';
    function size() {
      const [w,h] = String(project.config?.imagesize || '').split(/\s*[,x×]\s*/i).map(Number);
      return w > 0 && h > 0 ? [w,h] : [1280,720];
    }
    function fit() {
      const [w,h] = size();
      const scale = Math.min(viewport.clientWidth/w, viewport.clientHeight/h);
      if (!(scale > 0)) return;
      Object.assign(view.style,{width:w+'px',height:h+'px',transform:'translate(-50%, -50%) scale('+scale+')'});
      view.style.setProperty('--hairline',1/scale+'px');
    }
    const observer = new ResizeObserver(fit); observer.observe(viewport);
    function resource(folder, name) {
      const list = project.assets || [];
      if (currentAssets !== list || assetCount !== list.length) {
        currentAssets = list; assetCount = list.length; assets = new Map(); skins = new Set();
        for (const it of list) {
          if (!it || !it.url) continue; if(it.studioSkin) skins.add(it.url);
          const base = it.name || String(it.file || '').split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
          assets.set((it.folder + '/' + base).toLowerCase(),it.url);
          if (it.file) assets.set((it.folder + '/' + String(it.file).split(/[\\/]/).pop().replace(/\.[^.]+$/,'')).toLowerCase(),it.url);
        }
      }
      return assets.get((folder + '/' + name).toLowerCase());
    }
    resource.isDefault = name => { const url = resource('system',name); return skins.has(url); };
    function notify(message, duration = 3500) {
      if (disposed) return;
      clearTimeout(toastTimer); notice.textContent = message; notice.hidden = !message;
      if (duration && message) toastTimer = setTimeout(()=>notice.hidden = true, duration);
    }
    function image(parent, cls, folder, name, onReady) {
      const url = resource(folder,name);
      if (!url) { notify('缺少素材：' + folder + '/' + name, playing ? 4000 : 0); return null; }
      const img = make('img', cls, parent);
      img.alt = ''; img.draggable = false; img.decoding = 'async';
      img.onerror = () => { if (host.contains(img)) { img.hidden=true; notify('图片读取失败：' + folder + '/' + name); } };
      img.onload = () => { if (host.contains(img)) onReady?.(img); };
      img.src = url;
      if (img.complete && img.naturalWidth) onReady?.(img);
      return img;
    }
    function backdrop(bg, x, y, folder='bg', scroll=false) {
      const existing = art.firstElementChild;
      if (!bg) { art.replaceChildren(); return null; }
      const target = resource(folder,bg);
      const position = el => geo.backdrop(el, el.dataset.x, el.dataset.y, ...size(), el.dataset.scroll==='1');
      function positionAt(el) {
        Object.assign(el.dataset,{x:x||0,y:y||0,scroll:scroll?'1':'0'}); position(el);
      }
      if (existing && target && existing.getAttribute('src') === target) {
        positionAt(existing); return existing;
      }
      art.replaceChildren();
      const img = image(art,'bg',folder,bg,position);
      if (img) positionAt(img);
      return img;
    }
    function place(el,ch) { geo.place(el,ch,...size()); }
    function drawActors(chars = []) {
      const ids = new Set(chars.map(ch => String(ch.id)));
      for (const [id,img] of actors) if (!ids.has(id)) { img.remove(); actors.delete(id); }
      const ordered = chars.slice().sort((l,r)=>Number(l.layer)-Number(r.layer));
      for (const [order,ch] of ordered.entries()) {
        const id = String(ch.id);
        let img = actors.get(id);
        if (img && img.getAttribute('src') !== resource('chara',ch.name)) { img.remove(); actors.delete(id); img = null; }
        if (!img) {
          img = image(figures,'actor','chara',ch.name, el => {
            place(el, el.actor || ch); el.style.visibility = 'visible';
          });
          if (!img) continue;
          geo.mask(img,resource('chara',ch.name+'_mask')); actors.set(id,img);
        }
        img.style.zIndex = String(order + 1);
        img.classList.toggle('pms-grab', !playing && !!options.onMove);
        img.title = !playing && options.onMove ? ch.name + ' · 拖动调整横坐标' : '';
        place(img,ch);
      }
    }
    function endDrag(commit) {
      if (!actorDrag) return;
      const d = actorDrag; actorDrag = null;
      if (d.img.hasPointerCapture?.(d.pointer)) d.img.releasePointerCapture(d.pointer);
      d.img.classList.remove('pms-dragging'); d.guide.remove();
      if (commit && d.x !== d.original.x) options.onMove?.(d.original.id,d.x);
      else place(d.img,d.original);
    }
    figures.addEventListener('pointerdown',e=>{
      if (playing || e.button !== 0 || !options.onMove || actorDrag || !e.target.actor) return;
      const img=e.target, original={...img.actor};
      e.preventDefault(); e.stopPropagation();
      try { img.setPointerCapture?.(e.pointerId); } catch { /* no active native pointer */ }
      const guide = box('guide',view), mark = make('span','coord',guide);
      img.classList.add('pms-dragging');
      actorDrag = { img, original, x:original.x, guide, mark, start:e.clientX, pointer:e.pointerId };
      guide.style.left=img.style.left; mark.textContent='X '+original.x+'%';
    },{signal});
    figures.addEventListener('pointermove',e=>{
      const d=actorDrag;
      if (!d || d.pointer !== e.pointerId) return;
      const dx=(e.clientX-d.start)/Math.max(1,view.getBoundingClientRect().width)*100;
      d.x=Math.round(clamp(+d.original.x + (rightMode(d.original.mode) ? -dx : dx),0,100)*10)/10;
      place(d.img,{...d.original,x:d.x});d.guide.style.left=d.img.style.left; d.mark.textContent='X '+d.x+'%';
    },{signal});
    for (const ev of ['pointerup','pointercancel','lostpointercapture']) figures.addEventListener(ev,e=>{
      if (actorDrag?.pointer === e.pointerId) endDrag(ev === 'pointerup');
    },{signal});
    function overlays(items=[]) {
      overlay.replaceChildren();
      for (const t of items) {
        const line=box('layer',overlay,t.text);
        geo.overlay(line,t,...size(),face);
      }
    }
    function animateSheet(a) {
      const k = JSON.stringify([a,playing,resource('system',a?.name)]);
      if (animationKey === k) return;
      animationKey = k; animation.replaceChildren(); animation.hidden = !a;
      if (!a) return;
      animation.style.left=pct(a.x); animation.style.top=pct(a.y);
      const n=clamp(a.frames,1,10000);
      image(animation,'strip','system',a.name, img=>{
        if (img.dataset.ready) return;
        img.dataset.ready='true';
        const [w,h]=size();
        animation.style.width=pct(img.naturalWidth*100/w); animation.style.height=pct(img.naturalHeight*100/h/n);
        if (playing && n>1 && !reduced()) {
          const movement=img.animate([{transform:'translateY(0)'},{transform:'translateY(-100%)'}],
            {duration:clamp(a.delay,16,60000)*n,easing:'steps('+n+', end)',iterations:a.loop?Infinity:1,fill:'forwards'});
          if (!a.loop) movement.onfinish=()=>{if(animation.contains(img))animation.hidden=true;};
        }
      });
    }
    function draw(s) {
      backdrop(s.bg,s.bgX,s.bgY,'bg',s.bgScroll);drawActors(s.chars);overlays(s.overlays);animateSheet(s.animation);
      shade.style.backgroundColor=s.fade || 'transparent'; shade.style.opacity='1';
    }
    function finishTyping() { if (typeDone) typeDone(); }
    function selectActive(i) { highlight=i; menuView?.activate(i); }
    function showPrompt(s,instant=false) {
      finishTyping(); menuView=dialogView=null; prompt.replaceChildren();
      options.onPages?.(0,1);
      const [width,height]=size();
      const args={parent:prompt,s,config:project.config,width,height,resource,playing,notify,face};
      if (title) title.textContent=s.title || project.config?.gametitle || '试玩';
      if (s.error || (playing && s.ended)) {
        if (!playing) { notify(s.error,0); return; }
        const end=box('end',prompt);
        make('strong','heading',end,s.error ? '试玩已中止' : '本段剧情已结束');
        if (s.error) box('reason',end,s.file + ' · 第 ' + s.line + ' 行\n'+s.error);
        button(end,'从头开始',()=>start());button(end,project.player?'退出游戏':'返回编辑器',exit); return;
      }
      if(!playing && s.menu && !s.choices.length){notify('没有可显示的选项，请检查当前行之前的条件变量。',0);return;}
      if (s.choices?.length) {
        menuView=global.StageMenu.render({...args,next,select:selectActive});
        selectActive(menuView.initial);
        return;
      }
      const ev=s.promptEvent || s.events?.at(-1);
      if (ev?.cmd==='title_dsp') { box('chapter',prompt,s.title); return; }
      if (ev?.cmd==='date') {
        const [name,x,y,c]=ev.args;backdrop(name,0,0,'system');drawActors([]);
        const date=box('layer',prompt,s.text);Object.assign(date.style,{left:pct(x),top:pct(y),color:c,fontFamily:face,fontSize:global.StageMetrics(project.config,width,height).font+'px'});return;
      }
      if (!s.text && !s.speaker) {
        if (!playing && !s.bg && !s.chars?.length && !s.overlays?.length && !s.fade) box('hint',prompt,'选择对白或背景行，预览场景');
        return;
      }
      dialogView=global.StageDialog.render({...args,onPages:options.onPages});
      const current=dialogView;
      if(instant && s.page) current.ready.then(()=>{if(current===dialogView) current.gotoPage(s.page);});
      if (playing && !instant && charDelay && !reduced() && s.text) {
        let timer;
        const finish=typeDone=()=>{ clearInterval(timer);typeDone=null;current.setText(s.text); };
        current.setText('');
        current.ready.then(()=>{
          if(typeDone!==finish)return;
          const chars=Array.from(current.pageText);let cursor=0,value='';
          if(!chars.length)return finish();
          timer=setInterval(()=>{
            value+=chars[cursor++];current.setText(value);
            if(cursor>=chars.length)finish();
          },charDelay);
        });
      }
    }
    function paint(snapshot) {
      if (disposed) return;
      if (playing) stop();
      endDrag(false); notify(''); frame=snapshot || {}; shown=frame; fit();draw(frame);showPrompt(frame,true);
    }
    fontFace?.ready?.then((ok)=>{if(ok&&!disposed&&!playing&&frame)paint(frame);});
    function clearChannel(channel) {
      const a=channels.get(channel);if(!a)return;
      channels.delete(channel);a.onerror=null;a.pause();a.removeAttribute('src');a.load();
    }
    function play(channel,name,loop=false,gain=1) {
      clearChannel(channel);
      const url=resource(channel,name);
      if (!url) {
        if (!global.Pymo.isLegacySoundStop(channel,name)) notify('缺少音频：'+channel+'/'+name);
        return;
      }
      const a=new Audio();channels.set(channel,a);a.volume=volume*gain;a.loop=loop;a.src=url;
      a.onerror=()=>{if(channels.get(channel)===a)notify('音频无法播放：'+name);};
      a.play().catch(()=>{if(channels.get(channel)===a){notify('音频无法播放：'+name);a.dispatchEvent(new Event('ended'));}});
      return a;
    }
    // Keep the fade independent of the master volume, even while muted.
    // One timer owns at most two tracks; replacing a cue cancels its old timer.
    let fadeTimer, incomingGain=1, outgoingGain=0;
    function updateMusicVolume() {
      const incoming=channels.get('bgm'), outgoing=channels.get('outgoing');
      if(incoming)incoming.volume=volume*incomingGain;
      if(outgoing)outgoing.volume=volume*outgoingGain;
    }
    function finishMusicFade() {
      if(fadeTimer==null)return;
      clearInterval(fadeTimer);fadeTimer=null;
      clearChannel('outgoing');incomingGain=1;outgoingGain=0;
      updateMusicVolume();
    }
    function changeMusic(name,loop) {
      const ms=skip||fast?0:clamp(project.config?.bgmfade,0,60000);
      if(!ms) {
        finishMusicFade();
        if(name)play('bgm',name,loop);else clearChannel('bgm');
        return;
      }
      clearInterval(fadeTimer);
      const previous=channels.get('bgm');
      if(previous) {
        clearChannel('outgoing');channels.delete('bgm');
        channels.set('outgoing',previous);outgoingGain=incomingGain;
      }
      const from=outgoingGain, start=performance.now();
      incomingGain=0;
      if(name)play('bgm',name,loop,0);
      fadeTimer=setInterval(()=>{
        const t=(performance.now()-start)/ms;
        if(t>=1)return finishMusicFade();
        incomingGain=t;outgoingGain=from*(1-t);
        updateMusicVolume();
      },20);
    }
    function silence() { finishMusicFade();for (const channel of Array.from(channels.keys())) clearChannel(channel); }
    function syncBgm(s) { finishMusicFade();clearChannel('bgm');if(s.bgm)play('bgm',s.bgm,s.bgmLoop); }
    function waitFor(ms, media) {
      if (skip || !playing || (media && (media.ended || media.error))) return;
      if (!media && !ms) return;
      return new Promise(resolve=>{
        let timer;
        const finish=()=>{
          clearTimeout(timer);
          media?.removeEventListener('ended',finish);media?.removeEventListener('error',finish);
          if (finishWait === finish) finishWait=null;
          resolve();
        };
        finishWait=finish;
        if (media) {media.addEventListener('ended',finish);media.addEventListener('error',finish);}
        else timer=setTimeout(finish,clamp(ms,0,2147483647));
      });
    }
    function clearMovie() {
      if (!movie) return;
      movie.pause();movie.removeAttribute('src');movie.load();movie.remove();movie=null;
    }
    async function film(name,token) {
      if (skip) return;
      const url=resource('video',name); if(!url){notify('缺少视频：'+name);return;}
      const video=movie=make('video','film',view);video.volume=volume;video.src=url;
      const wait=waitFor(0,video);
      video.play().catch(()=>{ if(movie===video) {notify('视频无法播放：'+name);finishWait?.();} });
      await wait;
      if(token===runId && movie===video){if(video.error)notify('视频无法播放：'+name);clearMovie();}
    }
    const duration = n => ({BG_NORMAL:250,BG_VERYFAST:10,BG_SLOW:500})[n] ?? clamp(n,0,600000);
    function animate(el,frames,ms,count=1) {
      if (!el || skip || reduced() || !ms) return;
      const a=el.animate(frames,{duration:ms,iterations:clamp(count,1,1000),easing:'ease-in-out'});
      return a.finished.catch(()=>{});
    }
    function finishEffects() {
      skip=true;finishWait?.();finishTyping();finishMusicFade();
      for (const a of view.getAnimations({subtree:true})) if (a.effect?.getComputedTiming().endTime !== Infinity) { try{a.finish();}catch{a.cancel();} }
    }
    function visualFrame(s) { return { ...s, chars:(s.chars||[]).map(c=>({...c})),overlays:[...(s.overlays||[])] }; }
    async function event(ev, visual, target, token) {
      const {cmd,args:a}=ev;
      if (fast && (cmd==='vo'||cmd==='wait_se')) return;
      if (fast && cmd==='se' && a[1]!=='1') {clearChannel('se');return;}
      if (cmd==='wait') return waitFor(Number(a[0]));
      if (cmd==='bgm') {changeMusic(a[0],a[1]!=='0');return;}
      if (cmd==='bgm_stop') {changeMusic();return;}
      if (cmd==='se') {play('se',a[0],a[1]==='1');return;}
      if (cmd==='vo') {play('voice',a[0]);return;}
      if (cmd==='se_stop') {clearChannel('se');return;}
      if (cmd==='wait_se') {const se=channels.get('se');if(se&&!se.paused)return waitFor(0,se);return;}
      if (cmd==='movie') return film(a[0],token);
      if (['load','config','album','music'].includes(cmd)) {
        if (cmd==='load' && a[0]!=null && loadSlot(+a[0])) return;
        return openPanel(cmd,true,a[0]);
      }
      if(cmd==='anime_on' || cmd==='anime_off') {animateSheet(cmd==='anime_on'?{name:a[1],frames:+a[0],x:+a[2],y:+a[3],delay:+a[4],loop:a[5]==='1'}:null);return;}
      if (cmd==='text' || cmd==='text_off') {
        if(cmd==='text_off')visual.overlays=[];
        else {
          const big=a.length===8;
          visual.overlays.push({text:String(target.vars?.[a[0]]??a[0]).replace(/\\[nr]/g,'\n'),x:+a[1],y:+a[2],right:big?+a[3]:100,bottom:big?+a[4]:100,color:a[big?5:3],size:+a[big?6:4]});
        }
        overlays(visual.overlays);return;
      }
      if(cmd==='bg' || cmd==='scroll') {
        const old=art.firstElementChild;
        const scroll=cmd==='scroll';
        const ms=scroll?duration(a[5]):a[1]==='BG_NOFADE'?0:duration(a[2]??300);
        if(!scroll&&old&&ms&&!skip){const copy=scene.cloneNode(true);transition.replaceChildren(copy);}
        if(!scroll||visual.bg!==a[0]){visual.chars=[];visual.overlays=[];drawActors([]);overlays([]);}
        visual.bg=a[0]; visual.bgX=+a[3]||0; visual.bgY=+a[4]||0;
        const img=backdrop(visual.bg,visual.bgX,visual.bgY,'bg',scroll);
        if(scroll) {
          if(img && !skip && ms) {
            await img.decode().catch(()=>{});
            if(token!==runId) return;
            await animate(img,geo.scrollFrames(img,...a.slice(1,5)),ms);
          }
        } else if(a[1]==='BG_FADE') {
          transition.replaceChildren(); transition.style.backgroundColor='#000';
          await animate(transition,[{opacity:1},{opacity:0}],ms);
        } else if(transition.childElementCount) await animate(transition,[{opacity:1},{opacity:0}],ms);
        else await animate(art,[{opacity:0},{opacity:1}],ms);
        if(token===runId) {transition.replaceChildren();transition.style.backgroundColor='transparent';}
        return;
      }
      if (cmd==='flash' || cmd==='fade_out' || cmd==='fade_in') {
        const entering=cmd==='fade_in';
        shade.style.backgroundColor=entering?(visual.fade||'#000'):a[0];
        await animate(shade,(cmd==='flash'?[0,1,0]:entering?[1,0]:[0,1]).map(opacity=>({opacity})),duration(entering?a[0]:(a[1]??(cmd==='flash'?100:1000))));
        if(token===runId){if(cmd!=='flash')visual.fade=entering?'':a[0];shade.style.backgroundColor=visual.fade||'transparent';}return;
      }
      if(cmd==='quake'||['chara_quake','chara_up','chara_down','chara_anime'].includes(cmd)) {
        const custom=cmd==='chara_anime';
        const els=cmd==='quake'?[scene]:(custom?a.slice(0,1):a).map(id=>actors.get(id)).filter(Boolean);
        const [width,height]=size();const w=view.clientWidth/width,h=view.clientHeight/height;
        let offsets;
        if(custom){offsets=[];for(let i=3;i<a.length;i+=2)offsets.push([+a[i],+a[i+1]]);}
        else if(cmd==='chara_up'||cmd==='chara_down'){const dir=cmd==='chara_up'?-1:1;offsets=[[0,0],[0,18*dir],[0,0],[0,8*dir],[0,0]];}
        else offsets=[[0,0],[-11,4],[12,-5],[-7,2],[7,-2],[-4,1],[0,0]];
        const keys=offsets.map(([x,y])=>({transform:'translate('+(x*w)+'px,'+(y*h)+'px)'}));
        await Promise.all(els.map(el=>animate(el,keys,custom?duration(+a[1]*offsets.length):360,custom?+a[2]:1)));return;
      }
      if (!cmd.startsWith('chara')) return;
      const known=new Map(visual.chars.map(ch=>[String(ch.id),ch])), changed=[];
      let ms=0,from=null;
      if(cmd==='chara_cls') {
        const removing = a[0]==='a'?[...known.keys()]:[a[0]];
        await Promise.all(removing.map(id=>animate(actors.get(id),[{opacity:1},{opacity:0}],duration(a[1]??300))));
        if(token!==runId)return;
        removing.forEach(id=>known.delete(id));if(a[0]==='a'){visual.overlays=[];overlays([]);}
      } else if(cmd==='chara'||cmd==='chara_y') {
        const y=cmd==='chara_y'; ms=duration(a.at(-1));
        for(let i=y?1:0;i<a.length-1;i+=y?5:4){
          const id=a[i];changed.push(id);
          if(a[i+1].toUpperCase()==='NULL')known.delete(id);
          else known.set(id,{id,name:a[i+1],x:+a[i+2],y:y?+a[i+3]:0,mode:y?+a[0]:5,layer:+a[i+(y?4:3)]});
        }
      } else if(cmd==='chara_pos') {
        const c=known.get(a[0]); if(c)Object.assign(c,{x:+a[1],y:+a[2]||0,mode:+(a[3]??5)});
      } else if(cmd==='chara_scroll') {
        const id=a[1],long=a.length===10;ms=duration(a.at(-1));changed.push(id);
        const c=known.get(id) || target.chars.find(ch=>ch.id===id);
        from=long?{x:+a[3],y:+a[4],opacity:+a[7]<=50?1:clamp(1-a[7]/255,0,1)}:{...c,opacity:1};
        if(long || c)known.set(id,{id,name:long?a[2]:c.name,x:+a[long?5:2],y:+a[long?6:3],mode:+a[0],layer:long?+a[8]:c.layer});
      }
      visual.chars=[...known.values()];drawActors(visual.chars);
      await Promise.all(changed.map(id=>{
        const img=actors.get(id),ch=known.get(id);if(!img||!ch)return;
        const start={opacity:from?from.opacity:0},end={opacity:1};
        if(from){Object.assign(start,geo.anchor({...ch,x:from.x,y:from.y},...size()));end.left=img.style.left;end.top=img.style.top;}
        return animate(img,[start,end],ms);
      }));
    }

    function slotValue(index) {
      let raw=fallback.get(projectKey+index);
      try { raw=raw || global.localStorage.getItem(projectKey+index); } catch { /* ephemeral session */ }
      if(!raw)return null;
      try { const data=JSON.parse(raw); return data?.frame?.file ? data : {invalid:true}; }
      catch {return {invalid:true};}
    }
    function saveSlot(index) {
      if(!frame || frame.error || frame.ended)return;
      const key=projectKey+index;
      const record={time:Date.now(),frame:{...frame,page:dialogView?.page || 0,events:[]},sourceLine:sourceAt(frame)};
      const raw=JSON.stringify(record);
      let persistent=true;
      try {global.localStorage.setItem(key,raw);fallback.delete(key);}
      catch {persistent=false;fallback.set(key,raw);}
      closePanel();notify(persistent?'已保存至存档 '+(index+1):'本地空间不可用，存档仅在本次会话中有效');
    }
    function sourceAt(s) {
      return String(project.scripts?.[s.file] || '').split(/\r\n?|\n/)[s.line-1]?.trim() || '';
    }
    function loadSlot(index) {
      const data=slotValue(index);
      if(!data||data.invalid) {notify(data?'存档损坏':'此存档位为空');return false;}
      if(data.sourceLine!==sourceAt(data.frame)) {
        const warning='对应脚本行已改变，请重新试玩。';
        if(modal)modal.querySelector('.pms-status').textContent=warning;else notify(warning);
        return false;
      }
      return restore(data.frame);
    }
    function restore(saved,historicalIndex) {
      try {
        const restored=vm.restore(saved);
        resetStep();silence();closePanel();
        history=historicalIndex==null?[]:history.slice(0,historicalIndex);
        syncBgm(restored);commit(restored,true);return true;
      } catch(e) {
        if(modal)modal.querySelector('.pms-status').textContent=e.message;else notify(e.message);
        return false;
      }
    }
    function closePanel() {
      if(!modal)return;
      modal.remove();modal=null;
      if(channels.has('audition')) {
        clearChannel('audition');
        const music=channels.get('bgm'); if(music&&playing&&!music.ended)music.play().catch(()=>{});
      }
      const resume=closingModal;closingModal=null;resume?.();
      if(playing){host.focus({preventScroll:true});scheduleAuto();}
    }
    function setting(body,label,min,max,step,value,onChange,unit) {
      const row=make('label','setting',body);
      const text=make('span','setting-name',row,label+' · '+value+unit);
      const el=make('input','range',row);el.type='range';el.min=min;el.max=max;el.step=step;el.value=value;
      el.setAttribute('aria-label',label);
      el.oninput=()=>{text.textContent=label+' · '+el.value+unit;onChange(+el.value);};
    }
    function gallery(body,kind,listName) {
      const folder=kind==='album'?'bg':'bgm';
      const files=(project.assets||[]).filter(x=>x.folder===folder&&x.url);
      const list=String(project.scripts?.[listName || (kind==='album'?'album_list':'music_list')] || '').split(/\r\n?|\n/)
        .map(s=>s.trim()).filter(s=>s && !s.startsWith(';') && !s.startsWith('#')).map(s=>s.split(',').map(t=>t.trim()));
      const descriptions=new Map();
      for(const row of list)for (const item of files)if(row.some(field=>field.toLowerCase()===String(item.name).toLowerCase()))descriptions.set(item.name,row.find(v=>v!==item.name&&!/^\d+$/.test(v))||item.name);
      const selected=descriptions.size?files.filter(item=>descriptions.has(item.name)):files;
      if(!selected.length){box('muted',body,kind==='album'?'工程中没有背景图。':'工程中没有背景音乐。');return;}
      if(kind==='album') {
        const zoom=make('img','zoom',body);zoom.alt='';zoom.hidden=true;
        const grid=box('grid',body);
        for (const it of selected) {
          const b=button(grid,'',()=>{zoom.src=it.url;zoom.alt=it.name;zoom.hidden=false;body.scrollTop=0;},'card');
          const img=make('img','thumb',b);img.loading='lazy';img.src=it.url;img.alt='';
          make('span','caption',b,descriptions.get(it.name)||it.name);
        }
      } else {
        const state=box('muted',body,'选择曲目试听，再次单击停止。');
        for(const it of selected) {
          const label=descriptions.get(it.name)||it.name;
          button(body,label,()=>{
            const active=channels.get('audition')?.getAttribute('src')===it.url;
            clearChannel('audition');
            if(active){state.textContent='已停止试听';channels.get('bgm')?.play().catch(()=>{});return;}
            finishMusicFade();channels.get('bgm')?.pause();
            const a=new Audio();channels.set('audition',a);a.src=it.url;a.volume=volume;
            a.play().then(()=>{if(channels.get('audition')===a)state.textContent='正在试听：'+label;},()=>{if(channels.get('audition')===a)state.textContent='无法播放：'+label;});
            a.onended=()=>{if(channels.get('audition')===a){state.textContent='播放完成';clearChannel('audition');channels.get('bgm')?.play().catch(()=>{});}};
          },'row');
        }
      }
    }
    function openPanel(kind,scripted=false,listName) {
      if(!playing || modal)return;
      setFast(false);
      if(busy && !scripted){finishEffects();notify('当前演出已跳过，请再次打开菜单。',1400);return;}
      clearTimeout(autoTimer);finishTyping();
      modal=box('modal',host);modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');
      const names={history:'回看剧情',save:'保存进度',load:'读取进度',config:project.player?'游戏设置':'试玩设置',album:'画面鉴赏',music:'音乐鉴赏'};
      modal.setAttribute('aria-label',names[kind]);modal.onclick=e=>{if(e.target===modal)closePanel();};
      const sheet=box('sheet',modal),head=box('sheet-head',sheet);
      make('strong','panel-title',head,names[kind]);const back=button(head,'返回',closePanel);
      const body=box('sheet-body',sheet),status=box('status',sheet);status.setAttribute('role','status');
      if(kind==='history') {
        if(!history.length)box('muted',body,'暂无可回看的剧情。');
        history.forEach((s,i)=>{
          const b=button(body,'',()=>restore(s,i),'row');
          make('strong','row-title',b,(s.speaker||s.title||'旁白')+'　·　'+s.file+':'+s.line);
          make('span','row-copy',b,s.text || (s.choices.length?'选择：'+s.choices.join(' / '):'等待按键'));
          b.title='从这里重新开始';
        });
        status.textContent='单击记录可回到对应剧情。';body.scrollTop=body.scrollHeight;
      } else if(kind==='save'||kind==='load') {
        let armed=null;
        for(let i=0;i<6;i++) {
          const record=slotValue(i),s=record?.frame;
          const b=button(body,'',()=>{
            if(kind==='load') {loadSlot(i);return;}
            if(record && armed!==i){armed=i;status.textContent='再次单击存档 '+(i+1)+' 以覆盖该进度。';return;}
            saveSlot(i);
          },'row');
          make('strong','row-title',b,'存档 '+(i+1)+'　·　'+(record?.invalid?'数据已损坏':s?.title||s?.file||'空白'));
          if(s){make('span','row-copy',b,String(s.text || s.choices?.join(' / ') || '等待按键').slice(0,100));make('small','row-date',b,new Date(record.time).toLocaleString('zh-CN')+'　'+s.file+':'+s.line);}
          if(kind==='load')b.disabled=!s;
          if(kind==='save')b.disabled=!frame||frame.ended||!!frame.error;
        }
        status.textContent=kind==='save'&&frame?.ended?'当前剧情已经结束，请先回到某条记录。':'存档保存在这台电脑上。';
      } else if(kind==='config') {
        const badge=box('game-info',body);
        if(project.cover) {
          const image=make('img','cover',badge);
          image.alt='游戏封面';image.onerror=()=>image.remove();image.src=project.cover;
        }
        const details=box('credits',badge);
        make('strong','game-title',details,project.config?.gametitle||'');
        if(project.config?.gameauthor)box('muted',details,project.config.gameauthor);
        if(project.isEden && project.eden) {
          const data=project.eden, credit=make('details','translation',body);
          make('summary','credit-heading',credit,data.translation+' · 汉化成员');
          box('muted',credit,'原作：'+data.original+'　'+data.copyright);
          for(const [job,names] of data.roles)box('credit-line',credit,job+'：'+names);
          box('muted',credit,data.notice);
          box('muted',credit,data.release);
        }
        setting(body,'声音',0,100,1,Math.round(volume*100),n=>{
          volume=n/100;
          for(const [channel,a] of channels)if(channel!=='bgm'&&channel!=='outgoing')a.volume=volume;
          updateMusicVolume();if(movie)movie.volume=volume;
        },'%');
        setting(body,'每字间隔',0,120,5,charDelay,n=>charDelay=n,' ms');
        setting(body,'自动间隔',1,10,.1,Math.round(autoInterval/100)/10,n=>autoInterval=Math.round(n*1000),' 秒');
        box('muted',body,'单击、空格或回车推进；按住 Ctrl 临时快进，K 切换连续快进，遇到选项自动停止。H 回看，S 存档，L 读档，F11 全屏，Esc 返回。');
      } else gallery(body,kind,listName);
      back.focus({preventScroll:true});
      if(scripted)return new Promise(resolve=>{closingModal=resolve;});
    }
    function scheduleAuto() {
      clearTimeout(autoTimer);
      if (!playing || busy || modal || !frame || frame.ended || frame.error || frame.choices?.length)return;
      if(fast){autoTimer=setTimeout(()=>{if(fast&&playing&&!busy&&!modal)next()},65);return;}
      if(!auto)return;
      const tick=()=>{
        if(!playing||!auto||busy||modal)return;
        const voice=channels.get('voice');
        if(typeDone || (voice&&!voice.paused&&!voice.ended&&!voice.error))autoTimer=setTimeout(tick,250);
        else next();
      };
      autoTimer=setTimeout(tick,autoInterval + (typeDone?Array.from(frame.text||'').length*charDelay:0));
    }
    function toggleAuto() {
      setFast(false);
      auto=!auto;autoButton?.setAttribute('aria-pressed',String(auto));scheduleAuto();host.focus({preventScroll:true});
    }
    function setFast(on,temporary=false) {
      if(on&&(!playing||modal||frame?.ended||frame?.error||(!busy&&frame?.choices?.length)))return;
      if(fast===on)return;
      fast=on;held=on&&temporary;
      if(fastButton){fastButton.setAttribute('aria-pressed',String(on));fastButton.textContent=on?'停止快进':'快进';}
      if(on){
        auto=false;autoButton?.setAttribute('aria-pressed','false');
        clearChannel('voice');if(!channels.get('se')?.loop)clearChannel('se');
        finishEffects();host.focus({preventScroll:true});
      }
      scheduleAuto();
    }
    function controls() {
      barBackground=box('toolbar-bg',host);toolbar=box('toolbar',host);
      title=box('playtitle',toolbar,project.config?.gametitle||'试玩');
      autoButton=button(toolbar,'自动',toggleAuto);autoButton.setAttribute('aria-pressed',String(auto));
      fastButton=button(toolbar,'快进',()=>setFast(!fast),'fast');fastButton.setAttribute('aria-pressed','false');
      fastButton.title='连续快进 (K) · 按住 Ctrl 临时快进 · 遇到选项停止';
      for (const [key,label] of [['history','回看'],['save','存档'],['load','读档'],['config','设置']]) button(toolbar,label,()=>openPanel(key));
      button(toolbar,project.player?'退出游戏':'退出试玩',exit,'close').title='退出 (Esc)';
      if(global.PreviewWindow)detachWindow=global.PreviewWindow.attach(toolbar,host,exit);
    }
    function commit(s,instant=false) {
      if(!playing)return;
      busy=false;frame=shown=s;
      if(s.choices?.length||s.ended||s.error)setFast(false);
      draw(s);showPrompt(s,instant || skip);
      if(!s.ended&&!s.error) {
        history.push({...s,events:[]});if(history.length>120)history.shift();
      }
      scheduleAuto();options.onStep?.(s);
    }
    async function display(s) {
      const token=++runId;
      frame=s;busy=true;skip=fast;clearTimeout(autoTimer);finishTyping();dialogView=menuView=null;prompt.replaceChildren();
      const visual=visualFrame(shown||{});
      try {
        if (fontFace?.ready) await fontFace.ready;
        for (const ev of s.events||[]) {
          if(token!==runId || !playing)return;
          await event(ev,visual,s,token);
        }
        if(token!==runId || !playing)return;
        commit(s);
        return s;
      } catch(e) {
        if(token===runId&&playing){busy=false;setFast(false);notify('无法完成演出：'+e.message);showPrompt(s,true);}
      }
    }
    function next(choiceIndex) {
      if(!playing||disposed||modal||!frame)return;
      if(busy) {finishEffects();return;}
      if(typeDone){finishTyping();scheduleAuto();return;}
      if(frame.ended||frame.error)return;
      if(dialogView?.advancePage()){scheduleAuto();return;}
      if(frame.choices?.length && (!Number.isInteger(choiceIndex)||choiceIndex<0||choiceIndex>=frame.choices.length))return;
      host.focus({preventScroll:true});clearChannel('voice');
      return display(vm.next(choiceIndex));
    }
    function resetStep() {
      ++runId;clearTimeout(autoTimer);finishEffects();busy=false;clearMovie();
      for(const anim of view.getAnimations({subtree:true}))anim.cancel();
      animationKey=null;transition.replaceChildren();transition.style.backgroundColor='transparent';notify('');
    }
    function stop() {
      if(disposed)return;
      playing=false;auto=false;setFast(false);fastButton=null;detachWindow?.();detachWindow=null;endDrag(false);resetStep();closePanel();silence();
      toolbar?.remove();barBackground?.remove();toolbar=barBackground=title=autoButton=null;
      host.classList.remove('pms-playing');dialogView=menuView=null;frame=shown=null;history=[];vm=null;
      prompt.replaceChildren();art.replaceChildren();overlay.replaceChildren();animation.replaceChildren();drawActors([]);shade.style.backgroundColor='transparent';fit();
    }
    function exit(){if(!playing)return;stop();options.onClose?.();}
    function start(file,line) {
      if(disposed)return;
      stop();playing=true;host.classList.add('pms-playing');controls();fit();host.focus({preventScroll:true});
      try {
        vm=global.Pymo.create(project.scripts,project.config);
        let first;
        if(file || line!=null) {
          const target=Math.max(1,Math.floor(+line)||1);
          if(target===1) {
            const initial=vm.snapshot();
            if(file && initial.file!==file) {
              const blank=vm.seek(file,1);
              if (blank.error) first=blank;
              else vm.restore({...initial,file:blank.file});
            }
          } else {
            const prior=vm.seek(file,target-1);
            if(prior.error || (prior.choices?.length && prior.pc>=target)) first=prior;
            else {
              prior.choices=[];prior.choiceMap=[];
              vm.restore(prior);shown=prior;draw(prior);syncBgm(prior);
            }
          }
        }
        return display(first||vm.next());
      } catch(e) {
        const failed={error:e.message,ended:true,line:line||1,file:file||project.config?.startscript||'start',events:[]};
        return display(failed);
      }
    }
    function destroy(){if(disposed)return;stop();disposed=true;listeners.abort();observer.disconnect();fontFace?.release();host.remove();}
    view.addEventListener('click',e=>{if(!playing || e.target.closest('button,.pms-end,.pms-choices'))return;if(fast)return setFast(false);next();},{signal});
    global.addEventListener('keyup',e=>{if(e.key==='Control'&&held)setFast(false);},{signal});
    global.addEventListener('blur',()=>setFast(false),{signal});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)setFast(false)},{signal});
    host.addEventListener('contextmenu',e=>{if(playing&&!modal){e.preventDefault();openPanel('history');}},{signal});
    global.addEventListener('keydown',e=>{
      if(playing&&!modal&&!e.isComposing&&e.key==='Control'&&!e.repeat&&!e.altKey&&!e.metaKey){if(!fast)setFast(true,true);return;}
      if(!playing || e.ctrlKey || e.altKey || e.metaKey || e.isComposing)return;
      const key=e.key.toLowerCase();
      const take=()=>{e.preventDefault();e.stopImmediatePropagation();};
      if(!modal&&key==='k'){take();if(!e.repeat)setFast(!fast);return;}
      if(fast&&['escape',' ','enter'].includes(key)){take();setFast(false);return;}
      if(key==='escape'){take();if(e.repeat)return;if(modal)closePanel();else exit();return;}
      if(modal){
        if(key==='tab') {
          const nodes=[...modal.querySelectorAll('button:not(:disabled),input,summary')];
          if(nodes.length) {take();const idx=nodes.indexOf(document.activeElement);nodes[(idx+(e.shiftKey?-1:1)+nodes.length)%nodes.length].focus();}
        }
        return;
      }
      if((key==='enter'||key===' ') && e.target?.closest?.('button:not(.pms-choice)') && host.contains(e.target))return;
      if(['h','s','l','a','enter',' ','arrowleft','arrowright','arrowup','arrowdown','pageup','pagedown','backspace'].includes(key)||/^[1-9]$/.test(key))take();else return;
      if(e.repeat && !['arrowdown','arrowup'].includes(key))return;
      if(key==='a')return toggleAuto();
      if(key==='h'||key==='pageup'||key==='backspace'||(key==='arrowleft'&&!frame?.choices?.length))return openPanel('history');
      if(key==='s'||key==='l')return openPanel(key==='s'?'save':'load');
      if(frame?.choices?.length && !busy) {
        if(/^[1-9]$/.test(key))return next(+key-1);
        if(key.startsWith('arrow') && menuView)return selectActive(menuView.move(highlight,key.slice(5)));
        if(key==='enter'||key===' ')return next(highlight);
      } else if(['enter',' ','arrowright','arrowdown','pagedown'].includes(key))next();
    },{capture:true,signal});
    return {paint,start,stop,destroy,next,page:delta=>dialogView?.gotoPage(dialogView.page+delta)};
  }
  global.Stage={mount};
})(window);
