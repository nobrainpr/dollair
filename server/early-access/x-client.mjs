/* Read-only X OAuth and bounded verification. No engagement is performed for a player. */
export const X_SCOPES='tweet.read users.read follows.read offline.access';
export const X_PRICES={user:10000,post:5000}; // micro-USD per returned resource, 2026-11-02
const api='https://api.x.com/2';
export const xError=(code,message,status=503)=>Object.assign(new Error(message),{code,status});
const references=row=>row.referenced_tweets||row.referenced_posts||[];
export function createXClient({clientId,clientSecret,redirectUri,fetchImpl=fetch,beforeRequest=()=>null,afterRequest=()=>{}}={}){
  const credentials=Buffer.from(encodeURIComponent(clientId)+':'+encodeURIComponent(clientSecret)).toString('base64');
  async function request(route,options={},resource=null,maxObjects=0){
    const endpoint=route.split('?')[0].replace(/\/users\/\d+/,'/users/:id').replace(/\/tweets\/\d+/,'/tweets/:id');
    const receipt=beforeRequest({endpoint,resource,maxObjects,maxMicroUsd:(X_PRICES[resource]||0)*maxObjects});
    let response,data,transportError;
    try{
      response=await fetchImpl(api+route,{...options,redirect:'error',signal:AbortSignal.timeout(12000)});
      try{data=await response.json();}catch{data=null;}
    }catch(error){transportError=error;}
    const rows=Array.isArray(data?.data)?data.data:data?.data&&typeof data.data==='object'?[data.data]:[];
    const resources=resource?rows.filter(row=>typeof row?.id==='string').map(row=>({kind:resource,id:row.id})):[];
    // No request below uses expansions. Count unexpected included objects conservatively too.
    for(const [kind,items] of Object.entries(data?.includes||{})){
      if(Array.isArray(items))for(const row of items)if(typeof row?.id==='string')resources.push({kind:kind==='users'?'user':'post',id:row.id});
    }
    afterRequest(receipt,{endpoint,resources,httpStatus:response?.status||null,uncertain:!!transportError||!!response?.ok&&(!data||!!resource&&(resources.length<rows.length||maxObjects===1&&rows.length!==1))});
    if(transportError){const code=transportError.cause?.code||transportError.code;throw Object.assign(xError('X_UNAVAILABLE','X could not be reached. Please try again later.'),{networkCode:['ENETUNREACH','EAI_AGAIN','ENOTFOUND','ETIMEDOUT','ECONNREFUSED','ECONNRESET','UND_ERR_CONNECT_TIMEOUT'].includes(code)?code:'OTHER'});}
    if(!response.ok){
      const failure=(code,message,status=503)=>Object.assign(xError(code,message,status),{upstreamStatus:response.status});
      if(response.status===401)throw failure('X_RECONNECT','Please reconnect your X account.',401);
      if(response.status===402)throw failure('X_CREDITS','X sign-in is temporarily unavailable. Please try again later.');
      if(response.status===429)throw failure('X_RATE_LIMIT','X is busy. Please wait before checking again.',429);
      throw failure('X_UNAVAILABLE','X verification is unavailable. Please try again later.');
    }
    if(!data||typeof data!=='object'||data.errors?.length)throw xError('X_UNAVAILABLE','X returned an incomplete response. Please try again.');
    return data;
  }
  const get=(route,accessToken,resource,maxObjects=1)=>request(route,{headers:{Authorization:'Bearer '+accessToken}},resource,maxObjects);
  async function token(params){
    const data=await request('/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+credentials,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params).toString()});
    if(typeof data.access_token!=='string'||!data.access_token||!Number.isFinite(data.expires_in)||data.expires_in<=0)throw xError('X_UNAVAILABLE','X sign-in could not be completed. Please try again.');
    const scopes=new Set(String(data.scope||'').split(' '));
    if(data.scope!==undefined&&X_SCOPES.split(' ').some(scope=>!scopes.has(scope)))throw xError('X_SCOPE','Please reconnect and allow the requested read permissions.',401);
    return {accessToken:data.access_token,refreshToken:data.refresh_token||null,expiresAt:Date.now()+data.expires_in*1000};
  }
  return {
    authorizationUrl({state,challenge}){const url=new URL('https://x.com/i/oauth2/authorize');for(const [key,value] of Object.entries({response_type:'code',client_id:clientId,redirect_uri:redirectUri,scope:X_SCOPES,state,code_challenge:challenge,code_challenge_method:'S256'}))url.searchParams.set(key,value);return url.href;},
    exchange:({code,verifier})=>token({grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:verifier}),
    refresh:refreshToken=>token({grant_type:'refresh_token',refresh_token:refreshToken}),
    async me(accessToken){const {data}=await get('/users/me',accessToken,'user');if(!/^\d{1,25}$/.test(data?.id||'')||!/^[A-Za-z0-9_]{1,15}$/.test(data?.username||''))throw xError('X_UNAVAILABLE','Your X profile could not be read. Please try again.');return {id:data.id,username:data.username};},
    async campaign(accessToken,postId,knownAccountId=null){
      let accountId=knownAccountId;
      if(!accountId){const {data:user}=await get('/users/by/username/dollair_app',accessToken,'user');if(!/^\d{1,25}$/.test(user?.id||'')||user.username?.toLowerCase()!=='dollair_app')throw xError('X_UNAVAILABLE','The DOLLAIR account could not be verified.');accountId=user.id;}
      if(postId){const {data:post}=await get('/tweets/'+postId+'?tweet.fields=author_id',accessToken,'post');if(post?.id!==postId||post.author_id!==accountId)throw xError('CAMPAIGN_CONFIG','The campaign post could not be verified.');}
      return {accountId};
    },
    async follow(accessToken,userId,accountId){
      const {data}=await get('/users/'+accountId+'?user.fields=connection_status',accessToken,'user');
      if(data?.id!==accountId||!Array.isArray(data.connection_status))throw xError('X_UNAVAILABLE','X could not confirm the subscription. Please try again later.');
      return {follow:data.connection_status.includes('following')?'verified':'not_found'};
    },
    async posts(accessToken,userId,postId){
      // The owner approved ONE page of at most five newer publications for both tasks.
      // Metadata fields were accepted by live X on 2026-11-02 without any includes.
      const route='/users/'+userId+'/tweets?max_results=5&since_id='+encodeURIComponent(postId)+'&tweet.fields=author_id,referenced_tweets,in_reply_to_user_id';
      const result=await get(route,accessToken,'post',5);
      if(result.data!==undefined&&!Array.isArray(result.data))throw xError('X_UNAVAILABLE','X returned an incomplete list. Please try again.');
      if((result.data||[]).length>5)throw xError('X_UNAVAILABLE','X returned an unexpected list. Please try again later.');
      const rows=(result.data||[]).filter(row=>row.author_id===userId);
      const matched=type=>rows.some(row=>references(row).some(ref=>ref.type===type&&ref.id===postId));
      return {repost:matched('retweeted')?'verified':result.meta?.next_token?'incomplete':'not_found',comment:matched('replied_to')?'verified':result.meta?.next_token?'incomplete':'not_found'};
    },
    async reply(accessToken,userId,postId,replyId){
      const {data}=await get('/tweets/'+replyId+'?tweet.fields=author_id,referenced_tweets,in_reply_to_user_id',accessToken,'post');
      return data?.id===replyId&&data.author_id===userId&&references(data).some(ref=>ref.type==='replied_to'&&ref.id===postId)?'verified':'not_found';
    }
  };
}
