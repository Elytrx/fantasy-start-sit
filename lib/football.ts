export type Position = 'QB' | 'RB' | 'WR' | 'TE';
export type Scoring = 'ppr' | 'half' | 'standard';
export type Player = {id:string; gsis:string|null; name:string; team:string|null; position:string; supported?:boolean; injury:string|null; status:string|null; number:number|null};
export type Stat = {id:string;pos:Position;team:string;opp:string;season:number;week:number;v:number[]};
export type Game = {id:string;season:number;week:number;home:string;away:string;kickoff:string;total:number|null;homeSpread:number|null};
export type Injury = {id:string;week:number;status:string;practice:string;injury:string};
export const positions: Position[] = ['QB','RB','WR','TE'];
export const fields=['passing_yards','passing_tds','passing_interceptions','rushing_yards','rushing_tds','receiving_yards','receiving_tds','receptions','fumbles','two_pt','attempts','carries','targets','target_share','air_yards_share'];
export const receptionValue = (s:Scoring) => s==='ppr'?1:s==='half'?.5:0;
export function points(v:number[],s:Scoring) { return v.slice(0,10).reduce((sum,x,i)=>sum+x*[.04,4,-2,.1,6,.1,6,receptionValue(s),-2,2][i],0); }
export function mean(v:number[]) { return v.length?v.reduce((a,b)=>a+b,0)/v.length:0; }
export function average(rows:Stat[]) {return fields.map((_,i)=>mean(rows.map(r=>r.v[i]||0)));}
export function featureVector(history:Stat[],defense:number,fade=1) {
  const recent=history.slice(-4).reverse(), weights=[.4,.3,.2,.1].slice(0,recent.length), season=average(history);
  const weighted=fields.map((_,i)=>recent.reduce((s,r,j)=>s+r.v[i]*weights[j],0)/weights.reduce((a,b)=>a+b,0));
  const adjusted=weighted.map((n,i)=>season[i]+(n-season[i])*fade);
  return [...adjusted,...season,...adjusted.map((n,i)=>n-season[i]),history.length,defense];
}
export type Regression={mean:number[];scale:number[];coef:number[][];intercept:number[];useModel:Record<Scoring,boolean>;residuals:Record<Scoring,number[]>;prior:number[]};
export function infer(model:Regression,x:number[]) { return model.coef.map((row,i)=>Math.max(0,model.intercept[i]+row.reduce((sum,c,j)=>sum+c*(x[j]-model.mean[j])/model.scale[j],0))); }
export function impliedTotal(total:number,teamSpread:number){return total/2-teamSpread/2;}
export function legalPair(a:Player,b:Player) { return a.id!==b.id; }
export function quantile(a:number[],p:number){const s=[...a].sort((x,y)=>x-y);const i=(s.length-1)*p;return s[Math.floor(i)]+(s[Math.ceil(i)]-s[Math.floor(i)])*(i-Math.floor(i));}
export function historicalRows(stats:Stat[],id:string,season:number,week:number){
  const eligible=stats.filter(r=>r.id===id&&(r.season<season||r.season===season&&r.week<week)).sort((a,b)=>a.season-b.season||a.week-b.week);
  const current=eligible.filter(r=>r.season===season);
  return current.length?current:eligible.filter(r=>r.season===season-1).slice(-8);
}
// Cache all opponent ratings for one immutable comparison dataset and origin.
const defenseCache=new WeakMap<Stat[],Map<string,Map<string,number>>>();
export function defenseRating(stats:Stat[],opponent:string,pos:Position,season:number,week:number){
  let origins=defenseCache.get(stats);if(!origins){origins=new Map();defenseCache.set(stats,origins);}
  const origin=`${season}:${week}`;let ratings=origins.get(origin);
  if(!ratings){
    const byPlayer=new Map<string,Stat[]>(),allowed=new Map<string,Map<number,number>>();
    for(const r of [...stats].sort((a,b)=>a.season-b.season||a.week-b.week)){
      if(r.season>season||r.season===season&&r.week>=week)continue;
      const all=byPlayer.get(r.id)||[],current=all.filter(h=>h.season===r.season),h=current.length?current:all.filter(h=>h.season===r.season-1).slice(-8);
      if(r.season===season){const key=`${r.opp}:${r.pos}`,weeks=allowed.get(key)||new Map<number,number>();weeks.set(r.week,(weeks.get(r.week)||0)+points(r.v,'standard')-(h.length?points(average(h.slice(-4)),'standard'):0));allowed.set(key,weeks);}
      all.push(r);byPlayer.set(r.id,all);
    }
    ratings=new Map([...allowed].map(([key,weeks])=>[key,[...weeks.values()].reduce((a,b)=>a+b,0)/(weeks.size+8)]));origins.set(origin,ratings);
  }
  return ratings.get(`${opponent}:${pos}`)||0;
}
export function playoffWeight(week:number){return week>=15&&week<=17?2:1;}

// RFC 4180 parser, including quoted commas, escaped quotes, CRLF and embedded newlines.
export function* csv(text:string):Generator<Record<string,string>> {
  let row:string[]=[],cell='',quoted=false,headers:string[]|null=null;
  for(let i=0;i<=text.length;i++){
    const c=text[i]??'\n';
    if(c==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}
    else if(!quoted&&(c===','||c==='\n')){
      row.push(cell.replace(/\r$/,''));cell='';
      if(c==='\n'){if(!headers)headers=row;else if(row.length>1)yield Object.fromEntries(headers.map((h,j)=>[h,row[j]??'']));row=[];}
    }else cell+=c;
  }
}
const num=(x:string|undefined)=>Number(x)||0;
export function parseStats(text:string):Stat[]{
  return [...csv(text)].filter(r=>positions.includes(r.position as Position)&&r.season_type==='REG').map(r=>({id:r.player_id,pos:r.position as Position,team:r.team||r.recent_team,opp:r.opponent_team,season:num(r.season),week:num(r.week),v:fields.map(f=>f==='fumbles'?num(r.sack_fumbles_lost)+num(r.rushing_fumbles_lost)+num(r.receiving_fumbles_lost):f==='two_pt'?num(r.passing_2pt_conversions)+num(r.rushing_2pt_conversions)+num(r.receiving_2pt_conversions):num(r[f]))}));
}
export function easternKickoff(day:string,time:string){
  // Find the UTC instant whose America/New_York representation matches the schedule.
  const nominal=new Date(`${day}T${time||'13:00'}:00Z`).getTime();
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  for(const offset of [4,5]){const d=new Date(nominal+offset*3600000);const parts=Object.fromEntries(fmt.formatToParts(d).map(p=>[p.type,p.value]));if(`${parts.year}-${parts.month}-${parts.day}`===day&&`${parts.hour}:${parts.minute}`===(time||'13:00'))return d.toISOString();}
  return new Date(nominal+5*3600000).toISOString();
}
export function parseGames(text:string,season:number):Game[]{return [...csv(text)].filter(r=>num(r.season)===season&&r.game_type==='REG').map(r=>({id:r.game_id,season,week:num(r.week),home:r.home_team,away:r.away_team,kickoff:easternKickoff(r.gameday,r.gametime),total:r.total_line?num(r.total_line):null,homeSpread:r.spread_line?-num(r.spread_line):null}));}
