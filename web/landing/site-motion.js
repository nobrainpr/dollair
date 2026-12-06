/* DOLLAIR marketing motion, powered by the MIT-licensed Motion 14.3.0.
 * Static HTML is always visible. Failure/reduced motion never hides content.
 * No effects are attached to the game, and the shared header never moves. */
(() => {
  const motion = window.Motion;
  if (!motion?.animate) return;
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  const ease = [0.16, 1, 0.3, 1];
  const effects = new Set(), observers = new Set(), accordions = new Map();
  let exit = null;
  const allowed = () => !preference.matches && !document.hidden;

  function run(element, keyframes, options = {}) {
    if (!element || !allowed()) return { finished: Promise.resolve(), cancel() {} };
    const properties = Object.keys(keyframes);
    const previous = properties.map(name => [name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name)]);
    let control, settle, done = false;
    const finished = new Promise(resolve => { settle = resolve; });
    const effect = { finished, cancel: finish };
    function finish() {
      if (done) return;
      done = true;
      try { control?.cancel(); } catch {}
      for (const [name, value, priority] of previous) {
        if (value) element.style.setProperty(name, value, priority);
        else element.style.removeProperty(name);
      }
      effects.delete(effect); settle();
    }
    effects.add(effect);
    try {
      control = motion.animate(element, keyframes, { duration: .42, ease, ...options });
      Promise.resolve(control).then(finish, finish);
    } catch { finish(); }
    return effect;
  }

  function cancel() {
    exit?.cancel(); exit = null;
    observers.forEach(stop => stop()); observers.clear();
    // Settle details at the user's latest requested state before leaving.
    for (const [details, state] of accordions) {
      state.effect.cancel(); details.open = state.open;
      details.style.overflow = state.overflow;
    }
    accordions.clear();
    [...effects].forEach(effect => effect.cancel());
  }

  function leave() {
    cancel();
    exit = run(document.querySelector('#site-content'), {
      opacity: [1, 0], transform: ['translateY(0)', 'translateY(-4px)']
    }, { duration: .15, ease: [.4, 0, 1, 1] });
    return exit.finished;
  }

  function enter({ initial = false, position = null } = {}) {
    cancel();
    if (!allowed()) return;
    const content = document.querySelector('#site-content');
    if (!content) return;
    if (!initial) run(content, { opacity: [0, 1] }, { duration: .28 });
    const landing = document.body.classList.contains('landing');
    if (!landing) return; // Documents retain a quiet crossfade; no reading choreography.
    if (!position?.y) {
      // The campus settles into the welcome window like an island arriving at
      // the dock. Its settled position and the approved composition are exact.
      run(content.querySelector('.welcome-island'), {
        opacity: [.2, 1], transform: ['translateY(20px) scale(.985)', 'translateY(0) scale(1)']
      }, { duration: .72, delay: initial ? .04 : 0 });
      const copy = content.querySelector('.welcome-copy');
      if (copy) [...copy.children].forEach((element, index) => run(element, {
        opacity: [.35, 1], transform: ['translateY(8px)', 'translateY(0)']
      }, { duration: .5, delay: Math.min(index * .045, .135) }));
    }
    // Only the side-by-side room comparison receives an in-view entrance.
    // Other sections stay still and readable while scrolling.
    if (motion.inView) {
      const rooms = [...content.querySelectorAll('.room-journey figure')];
      if (rooms.length) {
        const stop = motion.inView(rooms, element => {
          run(element, { opacity: [.45, 1], transform: ['translateY(12px)', 'translateY(0)'] },
            { duration: .5, delay: rooms.indexOf(element) * .075 });
        }, { amount: .18 });
        observers.add(stop);
      }
    }
  }

  document.addEventListener('click', event => {
    const summary = event.target.closest('.questions-list summary');
    if (!summary || event.defaultPrevented || event.button !== 0 || !allowed()) return;
    const details = summary.parentElement;
    if (details.tagName !== 'DETAILS') return;
    event.preventDefault();
    const prior = accordions.get(details);
    const open = !(prior ? prior.open : details.open);
    const start = details.getBoundingClientRect().height;
    const overflow = prior ? prior.overflow : details.style.overflow;
    prior?.effect.cancel();
    // Measure native details in each state; both languages and resized text work.
    details.open = false;
    const closed = details.getBoundingClientRect().height;
    details.open = true;
    const expanded = details.getBoundingClientRect().height;
    details.style.overflow = 'hidden';
    const effect = run(details, { height: [start + 'px', (open ? expanded : closed) + 'px'] }, { duration: .28 });
    const state = { effect, open, overflow };
    accordions.set(details, state);
    effect.finished.then(() => {
      if (accordions.get(details) !== state) return;
      details.open = open; details.style.overflow = overflow;
      accordions.delete(details);
    });
  });
  preference.addEventListener?.('change', cancel);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
  window.DollairSiteMotion = { enter, leave, cancel };
})();

/* BEGIN LANDING ATMOSPHERE — native layers; independent from game and page entrances. */
(()=>{
  if(!window.DV||!document.createElement||!window.requestAnimationFrame)return;
  const scene={"width":1500,"height":1083,"base":"/assets/landing/atmosphere/campus-base.png","actors":[{"name":"tech","x":583.6500000000001,"y":822.1833333333333,"w":97.5,"h":135.41666666666666,"frames":["/assets/landing/atmosphere/tech-idle.png","/assets/landing/atmosphere/tech-blink.png"]},{"name":"cat","x":670.1999999999999,"y":889.4250000000001,"w":78,"h":63.375,"frames":["/assets/landing/atmosphere/cat-idle.png","/assets/landing/atmosphere/cat-blink.png","/assets/landing/atmosphere/cat-tail.png"]}],"lights":[{"x":546,"y":368.4,"r":18,"phase":0},{"x":594,"y":584.4000000000001,"r":18,"phase":1.7},{"x":474,"y":500.40000000000003,"r":18,"phase":3.4},{"x":1002,"y":644.4000000000001,"r":18,"phase":5.1},{"x":498,"y":296.4,"r":18,"phase":6.8},{"x":471.12000000000006,"y":245.04000000000002,"r":16,"phase":3.69},{"x":528.72,"y":273.84000000000003,"r":16,"phase":5.13},{"x":648.72,"y":333.84000000000003,"r":16,"phase":8.13},{"x":911.28,"y":267.84000000000003,"r":16,"phase":10.2},{"x":853.6800000000001,"y":296.64,"r":16,"phase":10.2},{"x":796.08,"y":325.44,"r":16,"phase":10.2},{"x":738.48,"y":354.24,"r":16,"phase":10.2}],"glints":[{"x":282,"y":300.96,"phase":4.522530262480148,"w":11.89748441704956},{"x":234,"y":324.96,"phase":0.5700899624661752,"w":16.595644986861302},{"x":114,"y":384.96,"phase":5.733264155158136,"w":16.613548404679996},{"x":42,"y":420.96,"phase":2.049317889392683,"w":13.382327017230523},{"x":402,"y":264.96,"phase":7.257024448191985,"w":20.321828503236603},{"x":90,"y":420.96,"phase":7.188802674223855,"w":8.647936244646072},{"x":402,"y":288.96,"phase":1.7376542765967675,"w":21.4922309386293},{"x":114,"y":432.96,"phase":1.245746461964619,"w":16.25241301121479},{"x":522,"y":252.95999999999998,"phase":6.910609971478258,"w":12.014575141485448},{"x":138,"y":444.96,"phase":2.665392570818167,"w":14.61375579997286},{"x":66,"y":480.96,"phase":1.3994902058968997,"w":9.829794571229675},{"x":546,"y":264.96,"phase":3.2530351977918843,"w":19.113347521776646},{"x":690,"y":240.95999999999998,"phase":1.3597610353864173,"w":11.603132367973014},{"x":90,"y":540.96,"phase":1.3670737001502593,"w":12.68688622691829},{"x":66,"y":552.96,"phase":7.667581057098596,"w":20.180275772274538},{"x":114,"y":552.96,"phase":2.3969685310490823,"w":10.759159798444985},{"x":762,"y":252.95999999999998,"phase":1.3684489152786437,"w":12.464511167366176},{"x":738,"y":264.96,"phase":3.597925790491962,"w":20.291470691629563},{"x":786,"y":264.96,"phase":3.9512321939578356,"w":20.020516227004236},{"x":90,"y":612.96,"phase":1.9663352114070056,"w":20.155236511527384},{"x":810,"y":276.96,"phase":3.79425536556967,"w":12.645377371144802},{"x":66,"y":648.96,"phase":4.531604389783834,"w":21.608246480954868},{"x":114,"y":672.96,"phase":6.395896773411868,"w":13.226973747188918},{"x":954,"y":300.96,"phase":1.0944951067432982,"w":11.138876117099747},{"x":954,"y":324.96,"phase":1.0843566565505127,"w":8.176557570736986},{"x":1002,"y":324.96,"phase":4.792813399059887,"w":16.916223407936336},{"x":234,"y":756.96,"phase":0.5364199114349717,"w":10.64590871488813},{"x":1122,"y":360.96,"phase":1.7480053831236448,"w":13.808147023387288},{"x":1098,"y":372.96,"phase":4.1201444948371835,"w":19.075812505808614},{"x":1146,"y":372.96,"phase":6.422906202828257,"w":11.719072459665842},{"x":1242,"y":420.96,"phase":4.943549226257845,"w":20.788541402851358},{"x":1290,"y":420.96,"phase":3.1011375829347263,"w":14.891707436389222},{"x":378,"y":876.96,"phase":5.706597336965286,"w":11.991334332151183},{"x":1314,"y":432.96,"phase":2.913650168784347,"w":11.995899905449686},{"x":426,"y":876.96,"phase":2.5967925085213017,"w":11.727581017121576},{"x":450,"y":888.96,"phase":6.704398693215195,"w":19.99014083621794},{"x":1314,"y":480.96,"phase":2.225834604870955,"w":15.443847917356493},{"x":1290,"y":492.96,"phase":2.5736930488081864,"w":21.79223520071065},{"x":1338,"y":492.96,"phase":1.9073059768200167,"w":14.691085142710033},{"x":1362,"y":528.96,"phase":4.618732693749185,"w":21.564913236900445},{"x":1338,"y":540.96,"phase":6.29303177220119,"w":19.948386595572437},{"x":666,"y":924.96,"phase":2.984944219464656,"w":14.461600806205906},{"x":1386,"y":588.96,"phase":4.001816722564822,"w":14.774990415381033},{"x":1434,"y":588.96,"phase":7.311047041628288,"w":8.28976685281139},{"x":1410,"y":600.96,"phase":0.8278812972893662,"w":14.869525325221364},{"x":762,"y":924.96,"phase":1.5925313722324863,"w":17.356052168495033},{"x":786,"y":936.96,"phase":7.699101297114766,"w":21.624475619668253},{"x":906,"y":924.96,"phase":6.478706227261272,"w":11.982114709443906},{"x":1434,"y":684.96,"phase":2.8053492276941774,"w":21.214995739333098},{"x":930,"y":936.96,"phase":7.524918762856377,"w":18.858362145921767},{"x":1434,"y":708.96,"phase":6.576753884222534,"w":16.638999206628416},{"x":1386,"y":732.96,"phase":6.6406413574332,"w":21.81125398534612},{"x":1338,"y":756.96,"phase":2.618193416534502,"w":15.45157342391358},{"x":1314,"y":768.96,"phase":0.517384212584557,"w":17.121991495397406},{"x":978,"y":936.96,"phase":7.338396517405845,"w":10.075128205138055},{"x":1410,"y":744.96,"phase":5.770882145913989,"w":15.320321743218303},{"x":1338,"y":780.96,"phase":6.929337642837627,"w":11.51769010525143},{"x":1242,"y":828.96,"phase":3.2152019448613753,"w":19.092640369919277},{"x":1050,"y":924.96,"phase":3.5023220655280913,"w":12.831466139487798},{"x":978,"y":960.96,"phase":0.8548075018578226,"w":19.056047862641524},{"x":1338,"y":804.96,"phase":7.97684155590293,"w":13.819852735805291},{"x":1266,"y":840.96,"phase":1.0878375026136258,"w":18.13445776331575},{"x":1242,"y":852.96,"phase":3.1358337819426865,"w":11.781517289993706},{"x":1122,"y":912.96,"phase":4.266969916472903,"w":13.248009127389642},{"x":1098,"y":924.96,"phase":3.633076135915023,"w":18.586668188820283},{"x":1386,"y":804.96,"phase":5.1667700142522275,"w":15.818503805393936},{"x":1290,"y":852.96,"phase":4.924595217435759,"w":14.926371990453074},{"x":1362,"y":840.96,"phase":6.311591142395416,"w":19.151095567539123},{"x":1266,"y":888.96,"phase":4.072918127307882,"w":8.256536617003507},{"x":1242,"y":900.96,"phase":0.11948308165173117,"w":12.074559466930701}],"fountain":{"x":714,"y":513.5999999999999}};
  const preference=matchMedia('(prefers-reduced-motion: reduce)'),fine=matchMedia('(hover: hover) and (pointer: fine)');
  const original=new URL(location.href).searchParams.get('scene')==='original';
  let paused=false,active=null,assets=null;
  try{paused=localStorage.getItem('dl-landing-motion')==='off';}catch{}
  function load(src){return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=reject;image.src=src;});}
  function images(){return assets||(assets=Promise.all([load(scene.base),...scene.actors.flatMap(a=>a.frames.map(load))]).catch(error=>{assets=null;throw error;}));}
  const moving=()=>!paused&&!preference.matches&&!document.hidden;
  function reflect(){
    document.body.dataset.ambientMotion=moving()?'on':'off';
    document.querySelectorAll('[data-atmosphere-toggle]').forEach(button=>{button.hidden=original;button.disabled=preference.matches;button.setAttribute('aria-pressed',String(!paused&&!preference.matches));});
    if(active){active.stop();active.paint(preference.matches?0:active.time);if(moving()&&active.visible&&active.ready)active.start();}
  }
  function mount(){
    active?.destroy();active=null;delete document.body.dataset.ambience;
    if(original||!document.body.classList.contains('landing'))return;
    const host=document.querySelector('.welcome-island'),picture=host?.querySelector('.campus-picture');if(!host||!picture)return;
    document.body.dataset.ambience='warm';
    const canvas=document.createElement('canvas');canvas.className='island-atmosphere';canvas.setAttribute('aria-hidden','true');host.append(canvas);
    let frame=0,last=0,painted=0,live=true,observer=null,resize=null;
    const state={ready:false,visible:true,time:0,paint(){},stop(){if(frame)window.cancelAnimationFrame(frame);frame=0;last=0;},start(){if(!frame)frame=window.requestAnimationFrame(loop);},destroy(){live=false;state.stop();observer?.disconnect();resize?.disconnect();canvas.remove();}};
    active=state;reflect();
    function loop(now){frame=0;if(!live||!state.ready||!state.visible||!moving())return;
      if(!last||now-painted>=80){state.time+=last?Math.min(.2,(now-last)/1000):0;last=now;painted=now;state.paint(state.time);}
      frame=window.requestAnimationFrame(loop);
    }
    function size(){const width=Math.min(1500,Math.max(600,Math.round(host.getBoundingClientRect().width*Math.min(devicePixelRatio||1,1.5))));canvas.width=width;canvas.height=Math.round(width*scene.height/scene.width);state.paint(state.time);}
    images().then(loaded=>{
      if(!live||active!==state||!host.isConnected)return;
      const [, ...sprites]=loaded;let offset=0;const actors=scene.actors.map(a=>({...a,images:sprites.slice(offset,offset+=a.frames.length)}));
      const g=canvas.getContext('2d');if(!g)return;
      state.paint=t=>{
        g.setTransform(1,0,0,1,0,0);g.clearRect(0,0,canvas.width,canvas.height);g.scale(canvas.width/scene.width,canvas.height/scene.height);
        for(const pin of scene.lights){const strength=.19+Math.sin(t*.65+pin.phase)*.025,light=g.createRadialGradient(pin.x,pin.y,0,pin.x,pin.y,pin.r);light.addColorStop(0,'rgba(255,237,177,'+strength+')');light.addColorStop(.45,'rgba(255,198,91,'+(strength*.45)+')');light.addColorStop(1,'rgba(255,198,91,0)');g.fillStyle=light;g.fillRect(pin.x-pin.r,pin.y-pin.r,pin.r*2,pin.r*2);}
        for(const point of scene.glints){const opacity=Math.pow(Math.max(0,Math.sin(t*.8+point.phase)),5)*.48;if(opacity<.02)continue;g.globalAlpha=opacity;g.fillStyle='#e2f1d7';const w=point.w*(.7+Math.sin(t*.8+point.phase)*.3);g.fillRect(Math.round(point.x-w/2),Math.round(point.y),Math.round(w),2);g.fillRect(Math.round(point.x-w/4),Math.round(point.y+4),Math.round(w*.35),1);}
        g.globalAlpha=.28+Math.sin(t*1.4)*.08;g.fillStyle='#e5fbf3';g.fillRect(scene.fountain.x-2,scene.fountain.y-5-Math.round(Math.sin(t*1.5)*2),4,3);g.globalAlpha=1;g.imageSmoothingEnabled=false;
        actors.forEach((actor,i)=>{const blink=(t+i*2.4)%7.7;const image=blink>6.9&&blink<7.08?actor.images[1]:actor.images[2]&&t%5.3<1.1?actor.images[2]:actor.images[0];g.drawImage(image,actor.x,actor.y,actor.w,actor.h);});
      };
      size();picture.src=scene.base;state.ready=true;host.dataset.atmosphereReady='';
      if(typeof ResizeObserver!=='undefined'){resize=new ResizeObserver(size);resize.observe(host);}
      if(typeof IntersectionObserver!=='undefined'){observer=new IntersectionObserver(entries=>{state.visible=entries[0]?.isIntersecting??true;reflect();},{rootMargin:'80px'});observer.observe(host);}
      reflect();
    }).catch(()=>{if(live){canvas.remove();picture.src='/assets/landing/atmosphere/campus-still.png';}});
  }
  document.addEventListener('click',event=>{if(!event.target.closest('[data-atmosphere-toggle]')||preference.matches)return;paused=!paused;try{localStorage.setItem('dl-landing-motion',paused?'off':'on');}catch{}reflect();});
  preference.addEventListener?.('change',reflect);document.addEventListener('visibilitychange',reflect);
  window.addEventListener('pointermove',event=>{if(!active||!active.visible||!moving()||!fine.matches)return;document.body.style.setProperty('--ambient-pan-x',((event.clientX/innerWidth-.5)*8).toFixed(1)+'px');document.body.style.setProperty('--ambient-pan-y',((event.clientY/innerHeight-.5)*4).toFixed(1)+'px');},{passive:true});
  document.addEventListener('pointerleave',()=>{document.body.style.removeProperty('--ambient-pan-x');document.body.style.removeProperty('--ambient-pan-y');});
  new MutationObserver(records=>{if(records.some(r=>[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&n.id==='site-content')))mount();}).observe(document.body,{childList:true});
  mount();
})();
/* END LANDING ATMOSPHERE */
