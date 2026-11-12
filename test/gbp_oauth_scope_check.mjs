// Consent URL fixtures only. No Google account connection, callback or remote request.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ranklens-gbp-scope-'));
process.env.RANKLENS_DATA_DIR=dir;process.env.RANKLENS_COMPANION_TOKEN='fixture-companion-token';process.env.GOOGLE_OAUTH_CLIENT_ID='fixture.apps.googleusercontent.com';process.env.GOOGLE_OAUTH_CLIENT_SECRET='fixture';
const gsc=await import('../companion/gsc.mjs');
const normal=new URL(gsc.buildAuthUrl('http://127.0.0.1:7878/v1/gsc/callback'));
assert.equal(normal.searchParams.get('scope'),`${gsc.SCOPE_SEARCH_CONSOLE} ${gsc.SCOPE_ANALYTICS}`);
assert.ok(!normal.searchParams.get('scope').includes(gsc.SCOPE_BUSINESS_PROFILE));
const explicit=new URL(gsc.buildAuthUrl('http://127.0.0.1:7878/v1/gsc/callback',{businessProfile:true}));
assert.equal(explicit.searchParams.get('scope'),`${gsc.SCOPE_SEARCH_CONSOLE} ${gsc.SCOPE_ANALYTICS} ${gsc.SCOPE_BUSINESS_PROFILE}`);
assert.equal(explicit.searchParams.get('include_granted_scopes'),'true');assert.equal(explicit.searchParams.get('access_type'),'offline');assert.notEqual(explicit.searchParams.get('state'),normal.searchParams.get('state'));
assert.equal(gsc.hasScope(gsc.SCOPE_BUSINESS_PROFILE),false,'Requesting a scope does not grant it');
const reset=new URL(gsc.buildAuthUrl('http://127.0.0.1:7878/v1/gsc/callback',{businessProfile:false}));assert.equal(reset.searchParams.get('scope'),normal.searchParams.get('scope'));
const {handle,TOKEN}=await import('../companion/server.mjs');
async function route(path,headers={}){let status,body;const res={setHeader(){},end(s){body=JSON.parse(s);},set statusCode(v){status=v;},get statusCode(){return status;}};await handle({method:'GET',url:path,headers:{host:'localhost',authorization:`Bearer ${TOKEN}`,...headers}},res);return {status,body};}
assert.equal((await route('/v1/gsc/connect-url')).status,200,'Normal Google owner flow remains usable');
assert.equal((await route('/v1/gsc/connect-url?businessProfile=1')).status,403,'Broader permission cannot be requested by a non-browser tool');
const owner=await route('/v1/gsc/connect-url?businessProfile=1',{'sec-fetch-site':'same-origin'});assert.equal(owner.status,200);assert.ok(new URL(owner.body.url).searchParams.get('scope').includes(gsc.SCOPE_BUSINESS_PROFILE));
assert.equal((await route('/v1/gsc/connect-url?businessProfile=1',{'sec-fetch-site':'same-origin','x-ranklens-internal':'fixture'})).status,403,'Internal callers cannot initiate the owner consent flow');
assert.equal((await route('/v1/gsc/connect-url?businessProfile=1',{origin:'http://localhost:5173','sec-fetch-mode':'cors'})).status,200,'Local companion owner browser remains supported');
fs.rmSync(dir,{recursive:true,force:true});console.log('GBP OAuth: explicit owner opt-in, ordinary consent unchanged, actual scopes required PASS');
