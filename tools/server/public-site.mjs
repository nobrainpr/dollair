/** Public prelaunch origin: an allowlist, never a client-side game lock. */
const pages=new Set(['/', '/index.html', '/whitepaper', '/terms', '/privacy']);
export const publicPath=pathname=>pages.has(pathname)||['/support.js','/voxel.js','/atmosphere.js','/favicon.ico','/api/early/config','/sw.js','/robots.txt'].includes(pathname)||['/landing/','/papers/','/assets/','/audio/'].some(prefix=>pathname.startsWith(prefix));

export function publicHTML(html){
  return html.replace(/<script\b[^>]*\bsrc="\/landing\/early-access\.js"[^>]*>/,tag=>'<script src="/landing/analytics.js"'+(/\bdefer\b/.test(tag)?' defer':'')+'></script>'+tag).replace(/<link\b[^>]*rel="manifest"[^>]*>\s*/g,'').replace(/<a\b([^>]*\bdata-play\b[^>]*)>([\s\S]*?)<\/a>/g,(_,attributes,content)=>{
    const header=/class="play"/.test(attributes),label=header?'Early Access':'Join Early Access';
    attributes=attributes.replace(/\s+href="[^"]*"/,'').replace(/\s+target="[^"]*"/,'').replace(/\s+data-play(?:="[^"]*")?/,'');
    content=content.replace(/<span\b[^>]*>[\s\S]*?<\/span>/,'<span data-l="en">'+label+'</span>');
    return '<button type="button"'+attributes+' data-early="early" aria-haspopup="dialog">'+content+'</button>';
  });
}

// A public origin must not install the game's offline shell. This retires an old
// same-origin worker after an online update; API authorization never depends on it.
export const PUBLIC_WORKER=`self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('dollair-'))await caches.delete(key);await self.registration.unregister();})()));`;
export const PUBLIC_ROBOTS='User-agent: *\nDisallow: /play\nDisallow: /api/\nDisallow: /deploy\n';
export const PUBLIC_CSP="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; media-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";
