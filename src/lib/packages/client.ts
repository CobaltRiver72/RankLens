import {useLiveQuery} from 'dexie-react-hooks';
import {db} from '@/lib/db';
import {packageBudget} from './model';
import * as React from 'react';
import type {ClientPackage,PackageDefinition} from './model';
export async function packageRequest(route:string,body?:unknown){const r=await fetch(route,{cache:'no-store',...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})});const b=await r.json();if(!r.ok||!b.ok)throw Error(b.message??'Package service did not answer.');return b;}
export function useClientPackage(client:string|null|undefined,month?:string){const [data,setData]=React.useState<ClientPackage|null>(null),[error,setError]=React.useState('');React.useEffect(()=>{let live=true;setData(null);setError('');if(client)void packageRequest('/api/client-package?client='+encodeURIComponent(client)+(month?'&month='+month:'')).then(b=>{if(live)setData(b);}).catch(e=>{if(live)setError(String(e.message));});return()=>{live=false;};},[client,month]);return {data,error};}
export function usePackageFleet(){const [clients,setClients]=React.useState<ClientPackage[]>([]),[packages,setPackages]=React.useState<PackageDefinition[]>([]),[error,setError]=React.useState('');React.useEffect(()=>{let live=true;void Promise.all([packageRequest('/api/client-package'),packageRequest('/api/packages')]).then(([a,b])=>{if(live){setClients(a.clients);setPackages(b.packages);}}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[]);return {clients,packages,error};}
export async function checkPackageLink(candidate:any){return packageRequest('/api/client-package/budget',{client:candidate.projectId,month:candidate.month,candidate});}

export function usePackageLinkBudget(client:string|null|undefined,month:string,candidate?:any){const {data,error}=useClientPackage(client,month);const items=useLiveQuery(()=>client?db.linkPlanItem.where('projectId').equals(client).toArray():[],[client]);return {pending:!!client&&(!data||!items)&&!error,error,budget:data&&items?packageBudget(data,items.filter(i=>i.month===month),candidate):null};}
