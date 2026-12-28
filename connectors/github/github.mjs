// First-party GitHub App connector. This module registers no MCP tools.
const api = 'https://api.github.com', github = 'https://github.com';
const verificationURI = github + '/login/device';
const allowed = ['issues','metadata','pull_requests'];
// One owner-configured organization, never an organization picker or member list.
const orgLogin = 'OpenMind-Sec';
const orgProofQuery = `query OpenMindOrgApproval {
  viewer { databaseId login }
  organization(login: "OpenMind-Sec") { databaseId login viewerIsAMember viewerCanAdminister }
}`;
const query = `query OpenMindSummary($id: ID!) {
  node(id: $id) { ... on Repository {
    id databaseId nameWithOwner
    owner { login ... on Organization { databaseId } }
    issues(first: 10, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { number title } }
    pullRequests(first: 10, states: OPEN, orderBy: {field: UPDATED_AT, direction: DESC}) { nodes { number title } }
  } }
}`;
const safeInt = x => Number.isSafeInteger(x) && x > 0;
const loginOK = x => typeof x === 'string' && /^[a-z\d-]{1,39}$/i.test(x);
const repoOK = x => typeof x === 'string' && /^[\w.-]{1,100}$/.test(x) && x !== '.' && x !== '..';
const nodeOK = x => typeof x === 'string' && /^[A-Za-z0-9_+\/=:-]{1,180}$/.test(x);
const die = code => { throw new Error(code); };
const check = (v,c) => v || die(c);
const same = (a,b) => a.toLowerCase() === b.toLowerCase();
const publicText = s => typeof s === 'string' && s.length <= 1024 ? s.replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g,' ').slice(0,256) : die('Invalid GitHub response');
async function jsonLimited(r, max) {
  check(r.ok && !r.redirected && r.body && /^application\/(?:[\w.+-]+\+)?json\b/i.test(r.headers.get('content-type') || ''),'GitHub request rejected');
  check(Number(r.headers.get('content-length') || 0) <= max, 'GitHub response too large');
  const reader = r.body.getReader(), chunks = []; let n=0;
  try {
    while (true) { const v=await reader.read(); if(v.done) break; n+=v.value.length;
      if(n>max) { await reader.cancel(); die('GitHub response too large'); } chunks.push(v.value); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { reader.releaseLock(); }
}
export function createGitHubConnector({clientId, appId, organizationPolicy, fetchImpl=globalThis.fetch, now=Date.now}) {
  check(typeof clientId==='string'&&/^[A-Za-z0-9_.-]{8,100}$/.test(clientId)&&safeInt(appId),'GitHub App configuration required');
  // Copy exact, nonsecret IDs at construction. A policy alone does not grant consent.
  const policy = organizationPolicy == null ? null : {
    ownerUserId: organizationPolicy.ownerUserId,
    organizationId: organizationPolicy.organizationId,
    installationId: organizationPolicy.installationId
  };
  if (policy) check(Object.values(policy).every(safeInt),'Valid GitHub organization policy IDs required');
  let session = null;
  const ensure=(s)=>check(s && s===session && !s.aborter.signal.aborted,'Session closed');
  const clear = () => { if(session) { session.aborter.abort(); session.token='';session.code='';session.selection=null;session.choices.clear(); } session=null; };
  async function request(s, url, opts, max=16384) {
    ensure(s);
    const signal=AbortSignal.any([s.aborter.signal,AbortSignal.timeout(15000)]);
    try {
      const r=await fetchImpl(url,{...opts,signal,redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
      const data=await jsonLimited(r,max);ensure(s);return data;
    } catch { die('GitHub request failed or was cancelled'); }
  }
  const auth = (s, path, fields) => request(s, github+path,{method:'POST',headers:{Accept:'application/json','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)});
  const gh = (s,path,body) => {
    check(s.token && now()<s.expiry,'Sign in again');
    return request(s,api+path,{method:body?'POST':'GET',headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+s.token,'X-GitHub-Api-Version':'2026-03-10',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})},1024*1024);
  };
  const getInstalled = async(s) => {
    const user=await gh(s,'/user');check(safeInt(user.id)&&loginOK(user.login),'GitHub user unavailable');
    const result=await gh(s,'/user/installations?per_page=100'); ensure(s);
    check(Array.isArray(result.installations)&&Number.isSafeInteger(result.total_count)&&result.total_count===result.installations.length&&result.total_count<=100,'Installation selection unavailable');
    const suitable = i => i?.app_id===appId && safeInt(i.id) &&
      i.repository_selection==='selected' && i.suspended_at===null &&
      allowed.every(k=>i.permissions?.[k]==='read') && Object.keys(i.permissions).every(k=>allowed.includes(k));
    if (s.organization) {
      check(user.id===policy.ownerUserId,'Authorized organization owner required');
      const found=result.installations.filter(i => suitable(i) && i.id===policy.installationId &&
        i.account?.type==='Organization' && i.account.id===policy.organizationId &&
        loginOK(i.account.login) && same(i.account.login,orgLogin));
      check(found.length===1,'Approved selected organization installation required');
      const proof=await gh(s,'/graphql',{query:orgProofQuery});
      const viewer=proof?.data?.viewer, org=proof?.data?.organization;
      check(!proof?.errors && viewer?.databaseId===user.id && loginOK(viewer.login) && same(viewer.login,user.login) &&
        org?.databaseId===policy.organizationId && loginOK(org.login) && same(org.login,orgLogin) &&
        org.viewerIsAMember===true && org.viewerCanAdminister===true,'Organization owner authorization unavailable');
      return {id:found[0].id, owner:org.login, ownerId:org.databaseId};
    }
    const installations=result.installations.filter(i=>suitable(i) && i.account?.type==='User' &&
      i.account.id===user.id && loginOK(i.account.login) && same(i.account.login,user.login));
    check(installations.length===1,'Install the read-only GitHub App on selected repositories in your own account');
    return {id:installations[0].id,owner:user.login,ownerId:user.id};
  };
  const getChoices=async(s) => {
    const i=await getInstalled(s), res=await gh(s,'/user/installations/'+i.id+'/repositories?per_page=100');ensure(s);
    check(Array.isArray(res.repositories)&&res.repositories.length===res.total_count&&res.repositories.length<=100,'Select at most 100 repositories in GitHub');
    const out=new Map();
    for(const r of res.repositories) {
      check(safeInt(r?.id)&&nodeOK(r.node_id)&&repoOK(r.name)&&r.owner?.id===i.ownerId&&(!s.organization||r.owner?.type==='Organization')&&loginOK(r.owner.login)&&same(r.owner.login,i.owner)&&!out.has(r.id),'Invalid repository choice');
      out.set(r.id,{id:r.id,node:r.node_id,name:r.name,owner:i.owner,ownerId:i.ownerId,install:i.id});
    }
    return out;
  };
  const idle=async(s,fn)=>{ ensure(s);check(!s.busy,'Operation already in progress');s.busy=true;try{return await fn()}finally{s.busy=false} };
  return Object.freeze({
    async begin(consent='personal') {
      clear();
      check(consent==='personal' || (consent==='OWNER CONNECT OpenMind-Sec' && policy),'Organization consent and policy required');
      const s=session={organization:consent!=='personal',aborter:new AbortController(),choices:new Map(),selection:null,code:'',token:'',next:0,expiry:0,busy:false};
      return idle(s,async()=>{
        try{
          const d=await auth(s,'/login/device/code',{client_id:clientId});
          check(d.verification_uri===verificationURI && typeof d.device_code==='string'&&/^[A-Za-z0-9_-]{40}$/.test(d.device_code)&&typeof d.user_code==='string'&&/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(d.user_code)&&safeInt(d.interval)&&d.interval<=60&&safeInt(d.expires_in)&&d.expires_in<=1800,'Invalid GitHub device challenge');
          s.code=d.device_code;s.interval=d.interval*1000;s.next=now()+s.interval;s.expiry=now()+d.expires_in*1000;
          return {verificationURI,userCode:d.user_code,expiresAt:s.expiry,waitMs:s.interval};
        }catch(e){if(session===s)clear();throw e}
      });
    },
    async poll() {
      const s=session;return idle(s,async()=>{
        check(s.code,'Start GitHub sign-in');if(now()>=s.expiry){clear();die('Device code expired')}
        if(now()<s.next)return {state:'pending',waitMs:s.next-now()};
        const d=await auth(s,'/login/oauth/access_token',{client_id:clientId,device_code:s.code,grant_type:'urn:ietf:params:oauth:grant-type:device_code'});
        if(d.error==='slow_down') s.interval=Math.max(s.interval+5000,safeInt(d.interval)&&d.interval<=1800?d.interval*1000:0);
        s.next=now()+s.interval;
        if(d.error==='authorization_pending'||d.error==='slow_down')return {state:'pending',waitMs:s.interval};
        if(d.error||typeof d.token_type!=='string'||d.token_type.toLowerCase()!=='bearer'||d.scope!==''||!safeInt(d.expires_in)||d.expires_in>28800||typeof d.access_token!=='string'||!/^ghu_[A-Za-z0-9_]{1,500}$/.test(d.access_token)){clear();die('GitHub authorization refused or unsuitable')}
        s.token=d.access_token;s.expiry=now()+1000*d.expires_in;s.code='';
        try{s.choices=await getChoices(s);check(s.choices.size,'No selected repositories available');}
        catch(e){if(session===s)clear();throw e}
        return {state:'choose',repositories:[...s.choices.values()].map(r=>({id:r.id,name:r.owner+'/'+r.name}))};
      });
    },
    selectRepository(id) {
      const s=session;ensure(s);check(!s.busy&&s.token&&now()<s.expiry&&safeInt(id)&&s.choices.has(id),'Choose a listed repository');
      s.selection=s.choices.get(id);return {state:'selected',repository:s.selection.owner+'/'+s.selection.name};
    },
    async summary() {
      const s=session;return idle(s,async()=>{
        const c=s.selection;check(c,'Select a repository first');
        const fresh=(await getChoices(s)).get(c.id);
        check(fresh&&fresh.node===c.node&&fresh.ownerId===c.ownerId&&fresh.install===c.install&&fresh.name===c.name,'Repository selection changed');
        const d=await gh(s,'/graphql',{query,variables:{id:c.node}});ensure(s);
        const r=d?.data?.node;
        check(!d.errors&&r?.id===c.node&&r.databaseId===c.id&&(!s.organization||r.owner?.databaseId===c.ownerId)&&loginOK(r.owner?.login)&&same(r.owner.login,c.owner)&&typeof r.nameWithOwner==='string'&&same(r.nameWithOwner,c.owner+'/'+c.name),'GitHub summary unavailable');
        const rows=xs=>{check(Array.isArray(xs)&&xs.length<=10,'Invalid GitHub summary');return xs.map(v=>{check(safeInt(v?.number),'Invalid GitHub summary');return {number:v.number,title:publicText(v.title)}})};
        return {repository:c.owner+'/'+c.name,issues:rows(r.issues?.nodes),pullRequests:rows(r.pullRequests?.nodes)};
      });
    },
    isSelected:id=>Boolean(session?.token && now()<session.expiry && session.selection?.id===id),
    disconnect:clear
  });
}
