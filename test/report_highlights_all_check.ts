import assert from 'node:assert/strict';
import {selectPublicationHighlights} from '../src/lib/pr/publicationEvidence.ts';
const placements=Array.from({length:20},(_,i)=>({outlet:`Local ${i}`,url:`https://local${i}.example/story`,indexing:[]}));
placements.push({outlet:'AP News',url:'https://apnews.com/story',indexing:[]},{outlet:'USA Today',url:'https://usatoday.com/story',indexing:[]},{outlet:'StreetInsider',url:'https://streetinsider.com/story',indexing:[]},{outlet:'ABNewswire',url:'https://abnewswire.com/story',indexing:[]});
const campaigns=[{releaseId:'old',campaignMonth:'2025-09',headline:'Old',placements,indexing:[]},{releaseId:'later',campaignMonth:'2026-11',headline:'Later',placements:[{outlet:'Other',url:'https://other.example/story',indexing:[]}],indexing:[]}];
const flatten=(x:typeof campaigns)=>x.flatMap(c=>c.placements.map(p=>p.url));
const all=selectPublicationHighlights(campaigns,'2026-10');const urls=flatten(all);assert.equal(urls.length,24);assert.deepEqual(urls.slice(0,3),['https://apnews.com/story','https://usatoday.com/story','https://streetinsider.com/story']);assert.ok(!urls.includes('https://abnewswire.com/story'));
const wanted=[placements[7].url,placements[4].url,placements[1].url];const chosen=selectPublicationHighlights(campaigns,'2026-10',{include:wanted,pin:[wanted[2],wanted[0],wanted[1]]});assert.deepEqual(flatten(chosen),[wanted[2],wanted[0],wanted[1]]);assert.equal(flatten(selectPublicationHighlights(campaigns,'2026-10',{limit:2})).length,2);assert.equal(flatten(selectPublicationHighlights(campaigns,'2026-10')).length,24);
console.log('report_highlights_all_check: no default cap, outlet ordering, manual selection/order, optional limit, ABNewswire exclusion and restore all passed');
