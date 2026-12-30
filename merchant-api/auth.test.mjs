import test from 'node:test';
import assert from 'node:assert/strict';
import {createMerchantAuth} from './auth.mjs';
const farmer='11111111-1111-4111-8111-111111111111',jess='22222222-2222-4222-8222-222222222222',other='33333333-3333-4333-8333-333333333333';
const config={url:'https://example.supabase.co',publishableKey:'sb_publishable_test',allowedUserIds:`${farmer},${jess}`};
const token='Bearer test.payload.signature';
function withUser(user){return createMerchantAuth({...config,fetchImpl:async(url,options)=>{assert.equal(url.href,'https://example.supabase.co/auth/v1/user');assert.equal(options.headers.Authorization,token);assert.equal(options.headers.apikey,config.publishableKey);return Response.json(user)}})}
test('only the two explicitly allowed authenticated users may enter',async()=>{for(const id of [farmer,jess])assert.deepEqual(await withUser({id})(token),{status:200,userId:id});assert.deepEqual(await withUser({id:other,role:'owner',app_metadata:{role:'owner'}})(token),{status:403})});
test('missing, invalid, or anonymous sessions are rejected',async()=>{let calls=0;const auth=createMerchantAuth({...config,fetchImpl:async()=>{calls++;return Response.json({id:farmer,is_anonymous:true})}});for(const value of [undefined,'not-a-token','Bearer fake'])assert.deepEqual(await auth(value),{status:401});assert.equal(calls,0);assert.deepEqual(await auth(token),{status:401})});
test('auth service failures fail closed',async()=>{for(const [status,want] of [[401,401],[403,401],[500,503]]){const auth=createMerchantAuth({...config,fetchImpl:async()=>new Response(null,{status})});assert.deepEqual(await auth(token),{status:want})}const auth=createMerchantAuth({...config,fetchImpl:async()=>{throw Error('network')}});assert.deepEqual(await auth(token),{status:503})});
test('configuration rejects a third user, duplicate IDs, privileged keys, and foreign hosts',()=>{for(const bad of [{allowedUserIds:`${farmer},${jess},${other}`},{allowedUserIds:`${farmer},${farmer}`},{publishableKey:'sb_secret_example'},{url:'https://evil.example'}])assert.throws(()=>createMerchantAuth({...config,...bad}));assert.equal(createMerchantAuth(),null)});
