import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import {createXEgress} from '../../server/early-access/x-egress.mjs';

async function fixture(t,options={}){const app=createXEgress(options);await new Promise(r=>app.server.listen(0,'127.0.0.1',r));t.after(()=>app.close());return app.server.address().port;}
function tunnel(port,target,body=''){return new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port,method:'CONNECT',path:target});req.on('connect',(res,socket,head)=>{if(res.statusCode!==200){socket.destroy();resolve({status:res.statusCode});return;}let data=head.toString();socket.write(body);socket.on('data',chunk=>{data+=chunk;if(data.includes(body)){socket.destroy();resolve({status:200,data});}});socket.on('error',reject);});req.on('error',reject);req.end();});}
test('egress rejects every target except exact X HTTPS before DNS/connect',async t=>{
  let looked=0;const port=await fixture(t,{resolve:async()=>{looked++;return [];}});
  for(const host of ['example.com:443','api.x.com:80','127.0.0.1:19001','api.x.com.evil.example:443','API.X.COM:443'])assert.equal((await tunnel(port,host)).status,403);
  assert.equal(looked,0);
});
test('egress rejects private and loopback DNS addresses',async t=>{
  let connected=false;const port=await fixture(t,{resolve:async()=>[{address:'127.0.0.1'},{address:'10.0.0.1'},{address:'169.254.169.254'}],connect:()=>{connected=true;throw Error();}});
  assert.equal((await tunnel(port,'api.x.com:443')).status,502);assert.equal(connected,false);
});
test('allowed X CONNECT forwards bytes without reading TLS or credentials',async t=>{
  const echo=net.createServer(socket=>socket.pipe(socket));await new Promise(r=>echo.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>echo.close(r)));
  const port=await fixture(t,{resolve:async(host,options)=>{assert.equal(host,'api.x.com');assert.equal(options.family,4);return [{address:'104.244.42.2'}];},connect:options=>{assert.deepEqual(options,{host:'104.244.42.2',port:443});return net.connect({host:'127.0.0.1',port:echo.address().port});}});
  assert.deepEqual(await tunnel(port,'api.x.com:443','opaque-fixture-bytes'),{status:200,data:'opaque-fixture-bytes'});
});
