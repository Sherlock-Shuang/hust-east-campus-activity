import {createActivityHandler} from '../../serverless/handler.mjs';

// Netlify streaming invocations expire at 60 seconds. Close normally first so
// EventSource reconnects and the database connection record is cleaned up.
const streamClock={now:Date.now,setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,50000)),clearTimeout};
export function createNetlifyHandler({activity=createActivityHandler({streamClock})}={}){
  return async (request,context)=>{
    const headers=new Headers(request.headers);
    headers.delete('x-forwarded-for');
    headers.set('x-vercel-forwarded-for',context.ip||'unknown');
    return activity(new Request(request,{headers}));
  };
}
export default createNetlifyHandler();
export const config={path:['/api/live/*','/api/admin/*','/api/audience/*','/api/works/tasay/*','/api/works/she-love-me/*']};
