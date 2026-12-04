import artifact from './generated/model.json';
import {appearanceProbability,marketAdjustment} from './risk';
import oldHistory from './generated/history.json';
import type { Context, Odds } from './data';
import { average, featureVector, infer, historicalRows, defenseRating, points, quantile, playoffWeight, legalPair, mean, type Player, type Stat, type Scoring, type Regression, type Position } from './football';
export const modelVersion=artifact.version;
const history=oldHistory as Stat[];
const DAY=86400000;
function rng(seed:number){return ()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};}
function modelFor(p:Player){return artifact.positions[p.position as Position] as Regression;}
export type Forecast={player:Player;points:number;floor:number;ceiling:number;weighted:number;weightedFloor:number;weightedCeiling:number;method:string;conditional:boolean;unavailable:boolean;locked:boolean;opponent:string|null;injury:string|null;reasons:string[];warnings:string[];weeks:{week:number;opponent:string|null;points:number;weight:number;locked:boolean}[];samples:number[];weightedSamples:number[]};
export function project(p:Player,c:Context,s:Scoring,lines:Odds[],ros:boolean):Forecast{
  const stats=[...history.filter(r=>r.season<c.season),...c.stats],h=p.gsis?historicalRows(stats,p.gsis,c.season,c.week):[];
  const model=modelFor(p),activeModel=model.useModel[s],now=Date.now(),team=p.team==='LAR'?'LA':p.team;
  const report=c.injuries.find(i=>i.id===p.gsis&&i.week===c.week);
  const status=report?.status||p.injury||'',statusLower=status.toLowerCase();
  const unavailable=['out','doubtful','ir','injured reserve','suspended','pup'].includes(statusLower)||['injured reserve','suspended','physically unable to perform'].includes((p.status||'').toLowerCase());
  const disputed=!!(report?.status&&p.injury&&report.status.toLowerCase()!==p.injury.toLowerCase());
  const uncertain=disputed||['questionable','pup','ir','injured reserve'].includes(statusLower)||(ros&&(['ir','injured reserve','suspended','pup'].includes(statusLower)||['injured reserve','suspended','physically unable to perform'].includes((p.status||'').toLowerCase())));
  const warnings:string[]=[];
  if(!p.gsis)warnings.push('No stable nflverse ID match. Projection uses a positional prior.');
  if(h.length<4)warnings.push(`Limited history (${h.length} appearances). Range is widened.`);
  if(status)warnings.push(`${status}${report?.injury?` · ${report.injury}`:''}. ${ros?'Return timing is unknown; ROS is conditional on availability after this week.':'Injury designations are not a live inactive list.'}`);
  if(disputed)warnings.push('Sleeper and nflverse disagree. Verify availability before kickoff.');
  if(c.sources.some(x=>x.stale))warnings.push('Some source data is stale or unavailable.');
  if(!team)warnings.push('No current NFL team. Cannot assign a matchup or remaining schedule.');
  const residual=model.residuals[s],random=rng(Number(p.id)||123),shared=Array.from({length:1000},()=>random());
  const samples=new Array(1000).fill(0),weightedSamples=new Array(1000).fill(0);
  let total=0,weighted=0,locked=false,weekOpp:string|null=null,weekDefense=0,implied:number|null=null,vegasEffect=0;
  const weeks:Forecast['weeks']=[];
  const scheduleValid=c.games.filter(g=>g.week===c.week).length>=12;
  if(!scheduleValid)warnings.push('This week’s schedule is missing; no actionable recommendation.');
  for(let w=c.week;w<=(ros?17:c.week);w++){
    const game=c.games.find(g=>g.week===w&&(g.home===team||g.away===team));
    const isLocked=!!game&&new Date(game.kickoff).getTime()<=now;
    const opp=game?(game.home===team?game.away:game.home):null;
    if(w===c.week){locked=isLocked;weekOpp=opp;}
    const weight=ros?playoffWeight(w):1;
    if(!game||isLocked||w===c.week&&unavailable){weeks.push({week:w,opponent:opp,points:0,weight,locked:isLocked});continue;}
    const defense=defenseRating(stats,opp!,p.position as Position,c.season,c.week);
    if(w===c.week)weekDefense=defense;
    const fade=ros?Math.pow(.5,(w-c.week)/4):1;
    const vec=h.length?featureVector(h,defense,fade):[...model.prior,...model.prior,...model.prior.map(()=>0),0,defense];
    const components=activeModel?infer(model,vec):(h.length?average(h.slice(-4)).slice(0,10):model.prior.slice(0,10));
    let projection=points(components,s);
    const line=w===c.week?lines.find(l=>l.team===team&&l.opponent===opp&&Math.abs(new Date(l.kickoff).getTime()-new Date(game.kickoff).getTime())<3600000):null;
    if(line)implied=line.implied;
    const adjustment=marketAdjustment(p.position as Position,s,line?.implied??null);
    projection=Math.max(0,projection+adjustment);
    if(w===c.week)vegasEffect=adjustment;
    const chance=ros?appearanceProbability(p.position as Position,statusLower,w-c.week):1;
    const conditionalProjection=projection;
    projection*=chance;
    total+=projection;weighted+=projection*weight;
    const widen=h.length<4?1.5:1;
    for(let j=0;j<samples.length;j++){
      const u=ros&&random()<.35?shared[j]:random();
      const active=!ros||random()<chance;
      const value=active?conditionalProjection+residual[Math.min(residual.length-1,Math.floor(u*residual.length))]*widen:0;
      samples[j]+=value;weightedSamples[j]+=weight*value;
    }
    weeks.push({week:w,opponent:opp,points:projection,weight,locked:false});
  }
  const recent=h.length?average(h.slice(-4)):model.prior,season=h.length?average(h):model.prior;
  const usage=p.position==='QB'?10:p.position==='RB'?11:12;
  const label=p.position==='QB'?'pass attempts':p.position==='RB'?'carries':'targets';
  const reasons=[`${recent[usage].toFixed(1)} ${label} per appearance over the last ${Math.min(4,h.length)||'available'} games; season average ${season[usage].toFixed(1)}.`,activeModel?`${weekOpp||'Remaining opponents'}: ${weekDefense>=0?'+':''}${weekDefense.toFixed(1)} opponent-adjusted positional points allowed. Applied through the fitted model.`:'Last-four average selected: the fitted model did not pass the 2023 validation gate for this position and scoring.'];
  if(implied!==null)reasons.push(`Vegas implied team total: ${implied.toFixed(1)}. Experimental market adjustment: ${vegasEffect>=0?'+':''}${vegasEffect.toFixed(1)} points before availability weighting.`);
  else reasons.push('Vegas adjustment omitted: no fresh, matching market snapshot.');
  if(ros){reasons.push(`Estimated appearance probability next scheduled week: ${Math.round(appearanceProbability(p.position as Position,statusLower,0)*100)}%. Based on 2018–2022 reports; not a medical prediction.`);reasons.push('Weeks 15–17 count twice in the decision score; byes and games already started count zero.');warnings.push('ROS uses historical appearance rates by position, injury designation and forecast distance. Absences include non-injury causes. Long-horizon ranges are illustrative, not calibrated season-long intervals.');}
  if(!ros&&!weekOpp&&team&&scheduleValid)reasons.unshift('Bye week: projected points are zero.');
  if(locked)warnings.push('This week’s game has started. Weekly start/sit advice is locked.');
  return {player:p,points:total,floor:quantile(samples,.2),ceiling:quantile(samples,.8),weighted,weightedFloor:quantile(weightedSamples,.2),weightedCeiling:quantile(weightedSamples,.8),method:activeModel?'Validated usage model':'Last-four baseline',conditional:uncertain||h.length===0||!team||!scheduleValid||c.sources.some(x=>x.stale&&/stats|games|state/.test(x.key)),unavailable:unavailable||!weekOpp,locked,opponent:weekOpp,injury:status||null,reasons,warnings,weeks,samples,weightedSamples};
}
export function decide(a:Forecast,b:Forecast,ros:boolean){
  if(!ros&&(a.locked||b.locked))return {winner:null,probability:null,tossup:false,label:'Game locked',detail:'A selected player’s game has started. No actionable weekly call.'};
  if(!ros&&a.unavailable&&b.unavailable)return {winner:null,probability:null,tossup:false,label:'Neither is available',detail:'Both players are on bye, unavailable, or without a scheduled matchup.'};
  if(a.conditional||b.conditional)return {winner:null,probability:null,tossup:true,label:'Availability uncertain',detail:'Compare the conditional projections, then confirm availability. No confident call.'};
  const av=ros?a.weighted:a.points,bv=ros?b.weighted:b.points,as=ros?a.weightedSamples:a.samples,bs=ros?b.weightedSamples:b.samples;
  const pa=mean(as.map((v,i)=>v>bs[i]?1:v===bs[i]?.5:0)),aWins=av>=bv,probability=aWins?pa:1-pa,tossup=probability<.6;
  return {winner:aWins?a.player.id:b.player.id,probability,tossup,label:tossup?'Toss-up':ros?'ROS edge':'Start recommendation',detail:`${aWins?a.player.name:b.player.name} ${tossup?'has a slight lean':'has the edge'} by ${Math.abs(av-bv).toFixed(1)} ${ros?'playoff-weighted':'projected'} points.`};
}
