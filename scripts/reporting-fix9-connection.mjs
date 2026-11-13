import {loadSavedConnection} from './reporting-native-mcp.mjs';
export async function connect(){
 const env=await loadSavedConnection(),base=env.RANKLENS_URL.replace(/\/$/,'');
 const login=await fetch(base+'/auth/login',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:env.RANKLENS_PASSWORD}),redirect:'manual'});
 const cookie=login.headers.getSetCookie().find(c=>c.startsWith('rl_session='))?.split(';')[0];if(!cookie)throw Error('Authentication failed.');
 return async(url,body)=>{const r=await fetch(base+url,{method:body?'POST':'GET',headers:{cookie,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(300000)});const b=await r.json();if(!r.ok||b.ok===false)throw Error(`HTTP ${r.status}: ${b.message??url}`);return b;};
}
