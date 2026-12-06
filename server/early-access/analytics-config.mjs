// Public ingestion configuration; personal API keys are never exposed.
export function analyticsConfig({token='',host='',origin}={}){
 if(!token&&!host)return null;
 if(!/^phc_[A-Za-z0-9_-]{20,160}$/.test(token)||!['https://eu.i.posthog.com','https://us.i.posthog.com'].includes(host))throw Error('Invalid public analytics configuration.');
 return {projectToken:token,apiHost:host,environment:new URL(origin).hostname==='dollair.app'?'production':'qa'};
}
