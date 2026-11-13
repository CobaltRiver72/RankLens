import assert from 'node:assert/strict';
import {createSlackData} from '../server/slackData.mjs';
import {createSlackWorkflow} from '../server/slackWorkflow.mjs';
let calls=[];
const note=async name=>{calls.push(name);return {};};
const reads=async()=>new Map(['get_project','onboarding_status','positions_table','list_work_items','list_tracked_keywords','tracking_health_check'].map(name=>[name,async args=>{
  await note(name);
  return {content:[{type:'text',text:JSON.stringify(name==='list_work_items'?{rows:[{id:args.cursor?'w2':'w1',title:'Fix title',owner:'Naveed',status:'planned'}],...(!args.cursor?{nextCursor:'page2'}:{})}:{})}]};
}]));
const readClient=createSlackData({get:note,reads,readReport:()=>note('report'),readIssues:()=>note('issues')});
await readClient('c');const before=calls.length;calls=[];
const workflow=createSlackWorkflow({store:{teamMember:()=>({name:'Naveed'}),listRequests:()=>({requests:[]})},listClients:async()=>[{id:'c',name:'Client'}],readClient});
const result=JSON.parse((await workflow.run('waiting_for_me',{}, {fromSlackId:'u'})).text);
assert.equal(result.tasks.length,2);
assert.deepEqual(calls,['list_work_items','list_work_items']);
console.log(JSON.stringify({fixture:'one client, two work pages',beforeSourceReads:before,afterSourceReads:calls.length,unrelatedReadsBefore:before-2,unrelatedReadsAfter:0}));
