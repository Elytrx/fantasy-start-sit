import {context,odds} from './data';
import {project,decide,modelVersion,type Forecast} from './forecast';
import {legalPair,type Scoring} from './football';
const DAY=86400000;
export async function compare(aId:string,bId:string,s:Scoring){
  const [c,o]=await Promise.all([context(),odds()]);
  const a=c.players.find(p=>p.id===aId),b=c.players.find(p=>p.id===bId);
  if(!a||!b||!['QB','RB','WR','TE'].includes(a.position)||!['QB','RB','WR','TE'].includes(b.position))throw new Error('Select two active QB, RB, WR or TE players. Other positions do not have projections.');
  if(!legalPair(a,b))throw new Error('Choose two different players.');
  if(c.seasonType!=='regular'||c.week<1||c.week>17)return {offseason:true,message:'No supported fantasy horizon remains. This app covers regular-season weeks 1–17.',season:c.season,week:c.week,sources:c.sources};
  const lines=Date.now()-o.meta.fetchedAt<DAY?o.data:[];
  const wa=project(a,c,s,lines,false),wb=project(b,c,s,lines,false),ra=project(a,c,s,lines,true),rb=project(b,c,s,lines,true);
  const clean=({samples:_,weightedSamples:__,...f}:Forecast)=>f;
  return {offseason:false,season:c.season,week:c.week,scoring:s,modelVersion,generatedAt:new Date().toISOString(),sources:[...c.sources,o.meta],weekly:{decision:decide(wa,wb,false),players:[clean(wa),clean(wb)]},ros:{decision:decide(ra,rb,true),players:[clean(ra),clean(rb)]}};
}
