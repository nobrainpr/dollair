/* Native Canvas2D presentation only. No simulation, input, geometry or save changes. */
(function(){
  'use strict';
  const DV=window.DV, cache=new WeakMap(), colors=new Map();
  const rgba=(rgb,a)=>'rgba('+rgb.join(',')+','+a+')';
  const bounds=p=>[p.x,p.y,p.z,p.w??1,p.d??1,p.h??1];
  const path=(ctx,P,points)=>{for(let i=0;i<points.length;i++){const p=P(...points[i]);if(i)ctx.lineTo(...p);else ctx.moveTo(...p);}ctx.closePath();};
  const quad=(x,y,w,d,z)=>[[x,y,z],[x+w,y,z],[x+w,y+d,z],[x,y+d,z]];
  function prepare(scene,order){
    const meta=scene.meta.atmosphere;if(!meta)return null;
    const prior=cache.get(scene);if(prior?.order===order)return prior;
    const floor=new Set(meta.floor);
    if(!floor.size)return null;
    const data={...meta,order,casters:meta.casters.filter(p=>p.w>0&&p.d>0),floorSet:floor,openWater:new Set([meta.ocean,...(meta.oceanGlints||[])].filter(Boolean))};
    cache.set(scene,data);return data;
  }
  function shade(rgb,kind,dusk=false){
    const key=(dusk?'dusk':kind)+':'+rgb.join(',');if(colors.has(key))return colors.get(key);
    // Same late-afternoon palette as the approved landing; interiors keep their theme.
    const out=dusk?[rgb[0]*.72+14,rgb[1]*.76+15,rgb[2]*.88+26]:kind==='campus'?[rgb[0]*1.025+6,rgb[1]*.985+3,rgb[2]*.91+2]:[rgb[0]*1.018+3,rgb[1]*.995+2,rgb[2]*.965+1];
    const value=out.map(n=>Math.min(255,Math.round(n)));colors.set(key,value);return value;
  }
  function ground(ctx,P,data){
    ctx.save();ctx.beginPath();
    for(const p of data.floor){const[x,y,z,w,d,h]=bounds(p);path(ctx,P,quad(x,y,w,d,data.z+.006));}
    ctx.clip();
    const z=data.z+.012,stretch=data.kind==='campus'?.65:.3,dy=data.kind==='campus'?-.19:-.08;
    // Union each pass before compositing: overlapping shadows don't become black patches.
    for(const[spread,alpha]of [[.20,.055],[0,.17]]){
      ctx.beginPath();
      for(const p of data.casters){
        const x=p.x-spread,y=p.y-spread,w=p.w+spread*2,d=p.d+spread*2,h=p.h;
        const dx=h*stretch,yy=h*dy;
        path(ctx,P,[[x,y,z],[x+w,y,z],[x+w+dx,y+yy,z],[x+w+dx,y+d+yy,z],[x+dx,y+d+yy,z],[x,y+d,z]]);
      }
      ctx.fillStyle=rgba([29,57,63],alpha);ctx.fill();
    }
    // Small contact shadows anchor open-legged displays as well as solid machines.
    ctx.beginPath();for(const p of data.casters)path(ctx,P,quad(p.x-.07,p.y-.07,p.w+.14,p.d+.14,z));
    ctx.fillStyle=rgba([24,37,48],.11);ctx.fill();
    for(const light of data.lights){
      const center=P(light.x,light.y,z),px=P(light.x+1,light.y,z),py=P(light.x,light.y+1,z),r=light.r||3;
      ctx.save();ctx.transform(px[0]-center[0],px[1]-center[1],py[0]-center[0],py[1]-center[1],...center);
      const g=ctx.createRadialGradient(0,0,.05,0,0,r),color=light.color||[255,209,112];
      g.addColorStop(0,rgba(color,light.strength||.36));g.addColorStop(.42,rgba(color,data.dusk ? .26 : .14));g.addColorStop(1,rgba(color,0));
      ctx.fillStyle=g;ctx.fillRect(-r,-r,r*2,r*2);ctx.restore();
    }
    ctx.restore();
  }
  function compositeGround(canvas,ctx,P,data,{BW,BH,k,ox,oy,sx,sy}){
    // A room's painter can interleave boards and furniture. Build the visible-floor
    // mask in that exact order, rather than assuming one floor/prop boundary.
    const quality=Math.min(1,1800/BW,1400/BH),W=Math.ceil(BW*quality),H=Math.ceil(BH*quality);
    const key=[W,H,k*quality,(ox*k+sx)*quality,(oy*k+sy)*quality].join(':');
    let layer=data.layer;
    if(!layer||data.layerKey!==key){
      const make=()=>canvas.ownerDocument?canvas.ownerDocument.createElement('canvas'):new canvas.constructor(1,1);
      layer=make();const mask=make();layer.width=mask.width=W;layer.height=mask.height=H;
      const m=mask.getContext('2d');m.setTransform(k*quality,0,0,k*quality,(ox*k+sx)*quality,(oy*k+sy)*quality);
      for(const v of data.order){
        if(v.wallGlow)continue;
        const[x,y,z,w,d,h]=bounds(v);m.beginPath();
        if(data.floorSet.has(v)){m.globalCompositeOperation='source-over';path(m,P,quad(x,y,w,d,z+h));}
        else{
          m.globalCompositeOperation='destination-out';
          path(m,P,[[x,y,z+h],[x+w,y,z+h],[x+w,y,z],[x+w,y+d,z],[x,y+d,z],[x,y+d,z+h]]);
        }
        m.fillStyle='#fff';m.fill();
      }
      const g=layer.getContext('2d');g.setTransform(k*quality,0,0,k*quality,(ox*k+sx)*quality,(oy*k+sy)*quality);ground(g,P,data);
      g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-in';g.drawImage(mask,0,0);g.globalCompositeOperation='source-over';
      data.layer=layer;data.layerKey=key;
    }
    ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(layer,0,0,BW,BH);ctx.restore();
  }
  function drawAmbient(canvas,scene,info,{t=0,res=1,motion=true}={}){
    const data=scene.meta.atmosphere;if(!data||!info)return;
    const ratio=Math.min(1.5,res,1800/info.width,1400/info.height),W=Math.ceil(info.width*ratio),H=Math.ceil(info.height*ratio);
    if(canvas.width!==W)canvas.width=W;if(canvas.height!==H)canvas.height=H;
    canvas.style.width=info.width+'px';canvas.style.height=info.height+'px';
    const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,info.width,info.height);
    const time=motion?t:0,point=(x,y,z)=>info.project(x,y,z);
    for(let i=0;i<data.lights.length;i++){
      const light=data.lights[i],p=point(light.sourceX??light.x,light.sourceY??light.y,light.sourceZ??data.z+3),r=info.scale*(light.halo||3.6);
      const pulse=1+Math.sin(time*.65+i*1.7)*.055,g=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r*pulse);
      const c=light.color||[255,209,112];g.addColorStop(0,rgba(c,.22));g.addColorStop(.4,rgba(c,.08));g.addColorStop(1,rgba(c,0));
      ctx.fillStyle=g;ctx.fillRect(p.x-r*1.1,p.y-r*1.1,r*2.2,r*2.2);
    }
    if(data.kind!=='campus')return;
    for(const glint of data.glints||[]){
      const p=point(glint.x,glint.y,-.01),alpha=.08+.17*Math.pow((Math.sin(time*.8+glint.phase)+1)/2,3);
      ctx.fillStyle=rgba([230,250,238],alpha);ctx.fillRect(p.x,p.y,info.scale*glint.w,Math.max(1,info.scale*.45));
    }
    // Authored stepped clouds use the same cream/teal shades as the landing.
    // Their anchors are offshore: they don't hide machine states or pointer targets.
    for(const[x,y,z,phase]of [[-2,26,5,0],[39,5,7,2]]){
      const p=point(x+Math.sin(time*.065+phase)*1.8,y+Math.cos(time*.045+phase)*.8,z),s=info.scale*.22;
      ctx.save();ctx.translate(p.x,p.y);ctx.scale(s,s);ctx.globalAlpha=.72;
      ctx.fillStyle='#bad5d0';ctx.beginPath();ctx.moveTo(0,30);ctx.lineTo(22,30);ctx.lineTo(22,16);ctx.lineTo(45,16);ctx.lineTo(45,0);ctx.lineTo(83,0);ctx.lineTo(83,16);ctx.lineTo(108,16);ctx.lineTo(108,9);ctx.lineTo(134,9);ctx.lineTo(134,23);ctx.lineTo(154,23);ctx.lineTo(154,38);ctx.lineTo(172,38);ctx.lineTo(172,52);ctx.lineTo(0,52);ctx.closePath();ctx.fill();
      ctx.fillStyle='#fff1ce';ctx.fillRect(45,0,38,6);ctx.fillRect(22,16,23,5);ctx.fillStyle='#a1c3c3';ctx.fillRect(0,45,172,7);ctx.restore();
    }
  }

  // A screen-sized sea under the world: never part of navigation or camera bounds.
  const seaBases=new WeakMap();
  function drawOcean(canvas,{width,height,res=1,t=0,motion=true,dusk=false}={}){
    if(!(width>0&&height>0))return;
    const ratio=Math.min(1.5,res,1800/width,1400/height),W=Math.ceil(width*ratio),H=Math.ceil(height*ratio);
    if(canvas.width!==W)canvas.width=W;if(canvas.height!==H)canvas.height=H;
    canvas.style.width=width+'px';canvas.style.height=height+'px';
    let base=seaBases.get(canvas);const key=[W,H,width,height,dusk].join(':');
    if(!base||base.key!==key){
      const image=canvas.ownerDocument?canvas.ownerDocument.createElement('canvas'):new canvas.constructor(1,1);image.width=W;image.height=H;
      const b=image.getContext('2d');b.setTransform(ratio,0,0,ratio,0,0);
      const g=b.createLinearGradient(0,0,width*.22,height);g.addColorStop(0,dusk?'#4b4e76':'#6db9c5');g.addColorStop(.45,dusk?'#334565':'#56a9bc');g.addColorStop(1,dusk?'#263852':'#438da9');b.fillStyle=g;b.fillRect(0,0,width,height);
      const sun=b.createRadialGradient(width*.82,height*.1,0,width*.82,height*.1,width*.73);sun.addColorStop(0,dusk?'#b8a1f235':'#fff3c62b');sun.addColorStop(.5,dusk?'#a58bd711':'#e8f3ce0d');sun.addColorStop(1,'#fff3c600');b.fillStyle=sun;b.fillRect(0,0,width,height);
      base={key,image};seaBases.set(canvas,base);
    }
    const ctx=canvas.getContext('2d');ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(base.image,0,0);
    ctx.setTransform(ratio,0,0,ratio,0,0);const time=motion?t:0;
    // Sparse pixel wavelets. Slow opacity changes, no texture snapping or full-screen flashing.
    const step=width<700?112:174,rows=Math.ceil(height/92),cols=Math.ceil(width/step);
    for(let y=-1;y<=rows;y++)for(let x=-1;x<=cols;x++){
      const hash=DV.hash(x+13,y+9,27),phase=hash*Math.PI*2;
      const px=x*step+(y%2)*step*.46+hash*42+Math.sin(time*.075+phase)*7,py=y*92+DV.hash(x+6,y+4,18)*40;
      const a=.025+.075*Math.pow((1+Math.sin(time*.38+phase))/2,2),w=16+Math.round(hash*7)*4;
      ctx.fillStyle=rgba([218,247,229],a);ctx.fillRect(Math.round(px/2)*2,Math.round(py/2)*2,w,3);ctx.fillRect(Math.round(px/2)*2+8,Math.round(py/2)*2+5,Math.max(8,w-18),2);
    }
    // Offshore clouds stay behind the island and cannot cover a player or a clickable object.
    for(const[x,y,s,p]of [[.055,.26,.42,0],[.87,.35,.48,1.7],[.18,.82,.6,3.2],[.73,.91,.35,4.8]]){
      const k=(width<700?.76:1)*s,px=width*x+Math.sin(time*.027+p)*22,py=height*y+Math.cos(time*.031+p)*5;
      ctx.save();ctx.translate(px,py);ctx.scale(k,k);ctx.globalAlpha=.78;
      const cloud=()=>{ctx.beginPath();ctx.moveTo(0,24);ctx.lineTo(26,24);ctx.lineTo(26,12);ctx.lineTo(52,12);ctx.lineTo(52,0);ctx.lineTo(90,0);ctx.lineTo(90,12);ctx.lineTo(119,12);ctx.lineTo(119,23);ctx.lineTo(151,23);ctx.lineTo(151,35);ctx.lineTo(172,35);ctx.lineTo(172,47);ctx.lineTo(0,47);ctx.closePath();};
      ctx.save();ctx.translate(14,24);cloud();ctx.fillStyle='#235b6520';ctx.fill();ctx.restore();
      cloud();ctx.fillStyle=dusk?'#8484a5':'#d5e8da';ctx.fill();ctx.fillStyle=dusk?'#a7a2c0':'#fff1d2';ctx.fillRect(52,0,38,5);ctx.fillRect(26,12,26,4);ctx.fillStyle=dusk?'#646b91':'#acd1cd';ctx.fillRect(0,41,172,6);ctx.restore();
    }
  }

  function actor(host,t,moving){
    const sprite=host?.querySelector?.('px-sprite');if(!sprite||typeof sprite.draw!=='function')return;
    const name=sprite.getAttribute('name'),emotion=sprite.getAttribute('emotion')||'neutral',idle=!sprite.hasAttribute('walk');
    const blink=!!(moving&&idle&&['neutral','happy'].includes(emotion)&&(t+(name==='cat'?1.7:0))%5.4>5.22);
    const tail=!!(moving&&name==='cat'&&t%4.2>3.35),pose=sprite.ambientPose;
    if(!pose&&!blink&&!tail)return;
    if(pose?.blink===blink&&pose?.tail===tail)return;
    sprite.ambientPose={blink,tail};sprite.draw();
  }
  DV.GameAtmosphere={prepare,shade,compositeGround,drawAmbient,drawOcean,actor};
})();
