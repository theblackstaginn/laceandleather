const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export function createMerchantAuth({url='',publishableKey='',allowedUserIds='',fetchImpl=fetch}={}){
  if(!url&&!publishableKey&&!allowedUserIds)return null;
  const base=new URL(url);
  if(base.protocol!=='https:'||!/^[-a-z0-9]+\.supabase\.co$/.test(base.hostname)||base.username||base.password||base.port||base.pathname!=='/'||base.search||base.hash)throw new Error('Invalid Supabase project URL');
  if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey))throw new Error('Supabase publishable key required');
  const ids=allowedUserIds.split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  if(!ids.length||ids.length>2||new Set(ids).size!==ids.length||ids.some(id=>!uuid.test(id)))throw new Error('One or two distinct authorized user IDs required');
  const allowed=new Set(ids);
  return async function authorize(header){
    const access=typeof header==='string'&&header.startsWith('Bearer ')?header.slice(7):'';
    if(access.length>8192||!jwt.test(access))return {status:401};
    try{
      const response=await fetchImpl(new URL('/auth/v1/user',base),{method:'GET',headers:{apikey:publishableKey,Authorization:'Bearer '+access,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
      if(response.status===401||response.status===403)return {status:401};
      if(!response.ok)return {status:503};
      const user=await response.json();
      if(typeof user?.id!=='string'||!uuid.test(user.id)||user.is_anonymous===true)return {status:401};
      if(!allowed.has(user.id.toLowerCase()))return {status:403};
      return {status:200,userId:user.id};
    }catch{return {status:503}}
  };
}
