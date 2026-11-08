import test from 'node:test';
import assert from 'node:assert/strict';
import {createNetlifyHandler} from '../netlify/functions/activity.mjs';

test('Netlify preserves origin, path, body and session cookies while trusting only platform IP',async()=>{
  const handler=createNetlifyHandler({activity:async request=>{
    assert.equal(request.url,'https://the-most-interesting.online/api/audience/join?test=1');
    assert.equal(request.headers.get('Origin'),'https://the-most-interesting.online');
    assert.equal(request.headers.get('Cookie'),'campus_audience=test');
    assert.equal(request.headers.get('x-vercel-forwarded-for'),'203.0.113.4');
    assert.equal(request.headers.get('x-forwarded-for'),null);
    assert.deepEqual(await request.json(),{nickname:'test'});
    return new Response('ok',{headers:{'Set-Cookie':'campus_audience=new; HttpOnly'}});
  }});
  const response=await handler(new Request('https://the-most-interesting.online/api/audience/join?test=1',{method:'POST',headers:{Origin:'https://the-most-interesting.online',Cookie:'campus_audience=test','Content-Type':'application/json','x-forwarded-for':'spoofed','x-vercel-forwarded-for':'spoofed'},body:JSON.stringify({nickname:'test'})}),{ip:'203.0.113.4'});
  assert.equal(await response.text(),'ok');
  assert.match(response.headers.get('Set-Cookie'),/campus_audience=new/);
});
