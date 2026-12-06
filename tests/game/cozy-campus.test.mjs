import{readFile}from'node:fs/promises';import base from'node:test';import assert from'node:assert/strict';import{createHash}from'node:crypto';import{runtime,render,createCanvas,canvasMissing}from'../../tools/art/game-atmosphere-fixtures.mjs';
// tests that draw on a canvas skip with the reason when @napi-rs/canvas is missing (as on the server)
const test=(name,fn)=>base(name,{skip:canvasMissing||false},fn);
const{D,scene}=await runtime(),s=scene('campus'),hash=c=>createHash('sha256').update(c.toBuffer('image/png')).digest('hex');
test('the ocean fills every viewport corner, stays bounded, freezes with motion off and allocates one base per size',()=>{
 let bases=0;const c=createCanvas(1,1);c.style={};c.ownerDocument={createElement:()=>{bases++;return createCanvas(1,1)}};
 D.GameAtmosphere.drawOcean(c,{width:1440,height:900,t:0,motion:false});const still=hash(c),ctx=c.getContext('2d');
 for(const[x,y]of[[0,0],[1439,0],[0,899],[1439,899],[720,450]])assert.equal(ctx.getImageData(x,y,1,1).data[3],255);
 D.GameAtmosphere.drawOcean(c,{width:1440,height:900,t:100,motion:false});assert.equal(hash(c),still);assert.equal(bases,1);
 D.GameAtmosphere.drawOcean(c,{width:1440,height:900,t:30,motion:true});assert.notEqual(hash(c),still);assert.equal(bases,1);
 D.GameAtmosphere.drawOcean(c,{width:4000,height:2500,res:2});assert.ok(c.width<=1800&&c.height<=1400);assert.equal(bases,2);
});
test('the finite sea slab is transparent in warm mode; measurements, projection and water collision remain intact',()=>{
 const before=render(D,s,{warm:false,ambient:false}),after=render(D,s,{warm:true,ambient:false});assert.deepEqual([before.info.width,before.info.height],[after.info.width,after.info.height]);
 const p=before.info.project(-.6,-.6,-.04),pixel=c=>c.getContext('2d').getImageData(Math.round(p.x),Math.round(p.y),1,1).data[3];assert.equal(pixel(after.canvas),0);assert.equal(pixel(before.canvas),255);
 for(const[x,y,z]of[[23,23,2],[40,16,2],[50,20,2]]){const a=after.info.project(x,y,z);assert.deepEqual(a,before.info.project(x,y,z));assert.equal(after.info.pick(a.x,a.y),before.info.pick(a.x,a.y));}
 assert.ok(s.meta.atmosphere.ocean);assert.ok(!s.has(-1,-1,1));
});
base('viewport sea is decorative and behind the camera; meters keep true values and native detail actions',async()=>{
 const html=await readFile(new URL('../../web/DOLLAIR Game.dc.html',import.meta.url),'utf8');assert.ok(html.indexOf('data-campus-ocean')<html.indexOf('data-game-camera'));
 assert.match(html,/data-campus-ocean[^>]+pointer-events:none/);for(const[k,action]of [['power','openPower'],['heat','openHeat']]){const tail=html.slice(html.indexOf('data-system="'+k+'"')).split('</button>')[0];assert.ok(tail.includes('onClick="{{ '+action+' }}"'));}
 assert.match(html,/<strong>{{ heat }}%<\/strong>/);assert.ok(html.includes("if(sea)sea.hidden=!(this.state.warmWorld&&this.scr==='campus')"));
});
