/** Loopback CONNECT relay for api.x.com:443 only. TLS stays end-to-end with X. */
import http from 'node:http';
import net from 'node:net';
import {lookup} from 'node:dns/promises';
import {pathToFileURL} from 'node:url';

const denied=new net.BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.168.0.0',16],['198.18.0.0',15],['224.0.0.0',4],['240.0.0.0',4]])denied.addSubnet(ip,bits);
export function createXEgress({resolve=lookup,connect=net.connect}={}){
  const sockets=new Set();
  const server=http.createServer((_req,res)=>{res.writeHead(403,{'Connection':'close'});res.end();});
  server.headersTimeout=5000;server.requestTimeout=5000;server.keepAliveTimeout=1000;server.maxConnections=32;
  server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});});
  server.on('clientError',(_error,socket)=>socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'));
  server.on('connect',async(req,client,head)=>{
    if(req.url!=='api.x.com:443'){client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
    let upstream;
    const stop=()=>{upstream?.destroy();client.destroy();};
    client.setTimeout(30000,stop);client.on('close',()=>upstream?.destroy());
    try{
      const answers=await resolve('api.x.com',{family:4,all:true});
      const target=answers.find(row=>net.isIPv4(row.address)&&!denied.check(row.address));
      if(!target||client.destroyed)throw Error('No public X address');
      upstream=connect({host:target.address,port:443});
      upstream.setTimeout(30000,stop);upstream.on('error',stop);
      upstream.on('connect',()=>{client.write('HTTP/1.1 200 Connection Established\r\n\r\n');if(head.length)upstream.write(head);client.pipe(upstream);upstream.pipe(client);});
    }catch{if(!client.destroyed)client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');}
  });
  return {server,close:()=>new Promise(resolve=>{for(const socket of sockets)socket.destroy();server.close(resolve);})};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const app=createXEgress();app.server.listen(19002,'127.0.0.1',()=>console.log('X egress ready on loopback; only api.x.com:443 allowed.'));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await app.close();process.exit(0);});
}
