#!/usr/bin/env node
// Fresh native MCP catalog bridge. Four evidence-only tools; no raw vault writes, paid checks, approvals or sending.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
export const NATIVE_REPORT_TOOLS=Object.freeze(['reconcile_publication_evidence','record_publication_index_observation','record_pr_distribution_summary','record_month_cloud_delivery']);
const allowed=new Set(NATIVE_REPORT_TOOLS);
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const usage='Usage: node scripts/reporting-native-mcp.mjs --list | --tool NAME --input arguments.json [--apply]\nWithout --apply, dryRun is always true. Only the four native evidence/month/distribution tools are allowed.';
export function parseRequest(argv){
 const out={list:false,help:false,apply:false,tool:null,input:null};
 for(let i=0;i<argv.length;i++){
  const arg=argv[i];
  if(arg==='--list'||arg==='--help'||arg==='--apply'){const key=arg.slice(2);if(out[key])throw Error('Duplicate option.');out[key]=true;}
  else if(arg==='--tool'||arg==='--input'){const key=arg.slice(2),value=argv[++i];if(out[key]||!value||value.startsWith('--'))throw Error('Each tool/input option needs one value.');out[key]=value;}
  else throw Error('Unknown option. '+usage);
 }
 if(out.help){if(argv.length!==1)throw Error('--help must be used alone.');return out;}
 if(out.list){if(out.apply||out.tool||out.input)throw Error('--list is read-only and must be used alone.');return out;}
 if(!allowed.has(out.tool))throw Error('Tool is not in the native reporting evidence allowlist. Use --list.');
 if(!out.input)throw Error('--input JSON file is required.');
 return out;
}
export async function loadSavedConnection({env=process.env,configPath=path.join(os.homedir(),'.claude.json')}={}){
 if(env.RANKLENS_URL||env.RANKLENS_PASSWORD){if(!env.RANKLENS_URL||!env.RANKLENS_PASSWORD)throw Error('Set both RankLens connection variables together.');return {RANKLENS_URL:env.RANKLENS_URL,RANKLENS_PASSWORD:env.RANKLENS_PASSWORD};}
 let config;try{config=JSON.parse(await fs.readFile(configPath,'utf8'));}catch{throw Error('Saved RankLens connection could not be read. Set the connection variables or repair the saved connection.');}
 function find(value){if(value&&typeof value==='object'){if(value.env?.RANKLENS_URL&&value.env?.RANKLENS_PASSWORD)return {RANKLENS_URL:value.env.RANKLENS_URL,RANKLENS_PASSWORD:value.env.RANKLENS_PASSWORD};for(const child of Object.values(value)){const got=find(child);if(got)return got;}}}
 const connection=find(config);if(!connection)throw Error('No saved RankLens connection was found.');return connection;
}
export function redactCredentials(value,connection={}){
 const secrets=[connection.RANKLENS_PASSWORD].filter(v=>typeof v==='string'&&v.length);
 try{const url=new URL(connection.RANKLENS_URL);if(url.password)secrets.push(url.password,decodeURIComponent(url.password));if(url.username||url.password||url.search)secrets.push(connection.RANKLENS_URL);}catch{}
 const clean=value=>typeof value==='string'?secrets.reduce((s,secret)=>s.split(secret).join('[redacted]'),value):Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,child])=>[key,/password|secret|token|authorization|api.?key/i.test(key)?'[redacted]':clean(child)])):value;
 return clean(value);
}
async function inputArguments(file){
 let text;try{const stat=await fs.stat(file);if(!stat.isFile()||stat.size>1024*1024)throw Error();text=await fs.readFile(file,'utf8');}catch{throw Error('Input must be a readable JSON file no larger than one megabyte.');}
 let value;try{value=JSON.parse(text);}catch{throw Error('Input file must contain a JSON object of native tool arguments.');}
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Input file must contain a JSON object of native tool arguments.');
 return value;
}
export async function openNativeClient(connection){
 const require=createRequire(path.join(root,'mcp/package.json'));
 const [{Client},{StdioClientTransport}]=await Promise.all([import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/client/index.js')).href),import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/client/stdio.js')).href)]);
 const transport=new StdioClientTransport({command:process.execPath,args:[path.join(root,'mcp/server.mjs')],cwd:root,env:{...connection,NO_COLOR:'1'},stderr:'pipe'});
 // Child diagnostics are deliberately not forwarded: they can include connection details.
 transport.stderr?.on('data',()=>{});
 const client=new Client({name:'ranklens-native-reporting-bridge',version:'1'});
 try{await client.connect(transport);return {client,close:()=>client.close()};}catch{await transport.close().catch(()=>{});throw Error('The fresh local RankLens MCP process could not start. Check its installed dependencies.');}
}
export async function runBridge(argv,{openClient=openNativeClient,loadConnection=loadSavedConnection,readInput=inputArguments}={}){
 const request=parseRequest(argv);if(request.help)return {ok:true,usage};
 const args=request.list?null:await readInput(request.input);
 // Tool-listing is entirely local: dummy connection values prevent file-source fallback without making a request.
 const connection=request.list?{RANKLENS_URL:'http://127.0.0.1:9',RANKLENS_PASSWORD:'offline-catalog-only'}:await loadConnection();
 let session;
 try{
  session=await openClient(connection);
  const catalog=[];let cursor;const cursors=new Set();
  do{const page=await session.client.listTools(cursor?{cursor}:{});catalog.push(...(page.tools??[]));cursor=page.nextCursor;if(cursor){if(cursors.has(cursor)||cursors.size>=100)throw Error('MCP tool catalog pagination did not finish.');cursors.add(cursor);}}while(cursor);
  if(request.list)return {ok:true,source:'fresh-local-mcp-catalog',liveRecordsRead:false,tools:NATIVE_REPORT_TOOLS.map(name=>{const tool=catalog.find(t=>t.name===name);return {name,available:!!tool,...(tool?{title:tool.title??null,inputSchema:tool.inputSchema}:{})};})};
  if(!catalog.some(t=>t.name===request.tool))throw Error('This local MCP build does not have the requested native tool. Update the checkout before calling it.');
  const arguments_={...args,dryRun:!request.apply};
  const result=await session.client.callTool({name:request.tool,arguments:arguments_},undefined,{timeout:300000});
  return redactCredentials({ok:!result.isError,tool:request.tool,mode:request.apply?'apply':'preview',dryRun:arguments_.dryRun,result},connection);
 }catch(error){return redactCredentials({ok:false,error:String(error?.message??'Native MCP call failed.')},connection);}
 finally{await session?.close().catch(()=>{});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const result=await runBridge(process.argv.slice(2));process.stdout.write(JSON.stringify(result,null,2)+'\n');if(!result.ok)process.exitCode=1;}
 catch(error){process.stderr.write(String(error?.message??'Native bridge failed.')+'\n');process.exitCode=1;}
}
