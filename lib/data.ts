import { env } from 'cloudflare:workers';
import seedFile from './generated/seed.json';
import { csv, parseGames, parseStats, positions, type Player, type Stat, type Game, type Injury } from './football';
const DAY=86400000;
type Meta={key:string;fetchedAt:number;sourceAt:string|null;stale:boolean;error:string|null};
type Entry<T>={data:T;fetchedAt:number;sourceAt:string|null};
const seeds=seedFile as Record<string,Entry<unknown>>;
const BASE='https://github.com/nflverse/nflverse-data/releases/download';
const memory=new Map<string,Entry<unknown>>();
type CacheRow={key:string;object_key:string|null;fetched_at:number;source_at:string|null;expires_at:number;lock_until:number;error:string|null};
export async function cached<T>(key:string,ttl:number,loader:()=>Promise<{data:T;sourceAt:string|null}>) : Promise<{data:T;meta:Meta}> {
  const now=Date.now(),db=env.DB,bucket=env.BUCKET;
  if(!db||!bucket)throw new Error('Persistent storage is not configured.');
  await db.prepare('INSERT OR IGNORE INTO source_cache (key) VALUES (?)').bind(key).run();
  let row=await db.prepare('SELECT * FROM source_cache WHERE key=?').bind(key).first<CacheRow>();
  let entry=memory.get(key) as Entry<T>|undefined;
  if(row?.object_key&&(!entry||entry.fetchedAt!==row.fetched_at)){
    const object=await bucket.get(row.object_key);if(object)entry=await object.json<Entry<T>>();
  }
  if(!entry&&seeds[key])entry=seeds[key] as Entry<T>;
  if(entry&&now-entry.fetchedAt<ttl){memory.set(key,entry);return {data:entry.data,meta:{key,fetchedAt:entry.fetchedAt,sourceAt:entry.sourceAt,stale:false,error:null}};}
  const claim=await db.prepare('UPDATE source_cache SET lock_until=? WHERE key=? AND lock_until<?').bind(now+90000,key,now).run();
  if(claim.meta.changes){
    try{
      const fresh=await loader();entry={...fresh,fetchedAt:Date.now()};
      const objectKey=`snapshots/${key}/${entry.fetchedAt}.json`;
      await bucket.put(objectKey,JSON.stringify(entry),{httpMetadata:{contentType:'application/json'}});
      await db.prepare('UPDATE source_cache SET object_key=?,fetched_at=?,source_at=?,expires_at=?,lock_until=0,error=NULL WHERE key=?').bind(objectKey,entry.fetchedAt,entry.sourceAt,entry.fetchedAt+ttl,key).run();
      memory.set(key,entry);row=null;
    }catch{
      const message='Source refresh failed; showing last successful snapshot.';
      await db.prepare('UPDATE source_cache SET lock_until=?,error=? WHERE key=?').bind(now+300000,message,key).run();
      if(!entry)throw new Error(`${key} is unavailable. Please retry shortly.`);
      return {data:entry.data,meta:{key,fetchedAt:entry.fetchedAt,sourceAt:entry.sourceAt,stale:true,error:message}};
    }
  }
  if(!entry)throw new Error(`${key} is refreshing. Please retry shortly.`);
  return {data:entry.data,meta:{key,fetchedAt:entry.fetchedAt,sourceAt:entry.sourceAt,stale:Date.now()-entry.fetchedAt>=ttl,error:row?.error||null}};
}
async function get(url:string){const response=await fetch(url,{signal:AbortSignal.timeout(30000),headers:{'User-Agent':'StartSit/1.0 (public fantasy analytics)'}});if(!response.ok)throw new Error(`Source HTTP ${response.status}`);return response;}
export async function players(){return cached<Player[]>('players',DAY,async()=>{const r=await get('https://api.sleeper.app/v1/players/nfl');const raw=await r.json() as Record<string,Record<string,unknown>>;const data=Object.entries(raw).filter(([,v])=>v.active&&v.position!=='DEF').map(([id,v])=>({id,gsis:v.gsis_id as string|null,name:(v.full_name||`${v.first_name} ${v.last_name}`) as string,team:v.team as string|null,position:String(v.position||'Unknown'),supported:positions.includes(v.position as typeof positions[number]),injury:v.injury_status as string|null,status:v.status as string|null,number:v.number as number|null}));if(data.length<100)throw new Error('Invalid directory');return {data,sourceAt:r.headers.get('last-modified')};});}
export async function state(){return cached<{season:string;week:number;season_type:string}>('state',3600000,async()=>{const r=await get('https://api.sleeper.app/v1/state/nfl');const data=await r.json() as {season:string;week:number;season_type:string};if(!data.season||!Number.isInteger(data.week))throw new Error('Invalid season');return{data,sourceAt:r.headers.get('last-modified')};});}
export async function context(){
 const st=await state(),season=Number(st.data.season);
 const [p,s,g,i]=await Promise.all([
   players(),cached<Stat[]>(`stats-${season}`,DAY,async()=>{const r=await get(`${BASE}/stats_player/stats_player_week_${season}.csv`);const data=parseStats(await r.text());if(!data.length)throw new Error('Missing stats');return{data,sourceAt:r.headers.get('last-modified')};}),
   cached<Game[]>(`games-${season}`,3600000,async()=>{const r=await get('https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv');const data=parseGames(await r.text(),season);if(!data.length)throw new Error('Missing schedule');return{data,sourceAt:r.headers.get('last-modified')};}),
   cached<Injury[]>(`injuries-${season}`,21600000,async()=>{const r=await get(`${BASE}/injuries/injuries_${season}.csv`);const data=[...csv(await r.text())].filter(v=>Number(v.season)===season).map(v=>({id:v.gsis_id,week:Number(v.week),status:v.report_status,practice:v.practice_status,injury:v.report_primary_injury||v.practice_primary_injury}));if(!data.length)throw new Error('Missing injuries');return{data,sourceAt:r.headers.get('last-modified')};}).catch(()=>({data:[] as Injury[],meta:{key:`injuries-${season}`,fetchedAt:0,sourceAt:null,stale:true,error:'Current injury feed unavailable.'}}))
 ]);
 return {season,week:st.data.week,seasonType:st.data.season_type,players:p.data,stats:s.data,games:g.data,injuries:i.data,sources:[st.meta,p.meta,s.meta,g.meta,i.meta]};
}
const teamNames:Record<string,string>={'Arizona Cardinals':'ARI','Atlanta Falcons':'ATL','Baltimore Ravens':'BAL','Buffalo Bills':'BUF','Carolina Panthers':'CAR','Chicago Bears':'CHI','Cincinnati Bengals':'CIN','Cleveland Browns':'CLE','Dallas Cowboys':'DAL','Denver Broncos':'DEN','Detroit Lions':'DET','Green Bay Packers':'GB','Houston Texans':'HOU','Indianapolis Colts':'IND','Jacksonville Jaguars':'JAX','Kansas City Chiefs':'KC','Las Vegas Raiders':'LV','Los Angeles Chargers':'LAC','Los Angeles Rams':'LA','Miami Dolphins':'MIA','Minnesota Vikings':'MIN','New England Patriots':'NE','New Orleans Saints':'NO','New York Giants':'NYG','New York Jets':'NYJ','Philadelphia Eagles':'PHI','Pittsburgh Steelers':'PIT','San Francisco 49ers':'SF','Seattle Seahawks':'SEA','Tampa Bay Buccaneers':'TB','Tennessee Titans':'TEN','Washington Commanders':'WAS'};
export type Odds={team:string;opponent:string;kickoff:string;implied:number;sourceAt:string|null};
export async function odds():Promise<{data:Odds[];meta:Meta}> {
  if(!env.ODDS_API_KEY)return {data:[],meta:{key:'odds',fetchedAt:0,sourceAt:null,stale:true,error:'Live Vegas lines need a free The Odds API key. No paid subscription required.'}};
  return cached<Odds[]>('odds',21600000,async()=>{
    const month=new Date().toISOString().slice(0,7),db=env.DB!;
    await db.prepare('INSERT OR IGNORE INTO odds_budget (month) VALUES (?)').bind(month).run();
    const claim=await db.prepare('UPDATE odds_budget SET used=used+2,remaining=remaining-2 WHERE month=? AND used<=448 AND remaining>=52').bind(month).run();
    if(!claim.meta.changes)throw new Error('Free odds quota reserve reached');
    const r=await get(`https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds?apiKey=${encodeURIComponent(env.ODDS_API_KEY!)}&regions=us&markets=spreads,totals`);
    const remaining=r.headers.get('x-requests-remaining');if(remaining!==null)await db.prepare('UPDATE odds_budget SET remaining=? WHERE month=?').bind(Number(remaining),month).run();
    type Event={home_team:string;away_team:string;commence_time:string;bookmakers:{last_update:string;markets:{key:string;outcomes:{name:string;point:number}[]}[]}[]};
    const events=await r.json() as Event[],data:Odds[]=[];
    for(const e of events)for(const name of [e.home_team,e.away_team]){
      const values:{value:number;time:string}[]=[];
      for(const book of e.bookmakers){const spread=book.markets.find(m=>m.key==='spreads')?.outcomes.find(o=>o.name===name)?.point;const total=book.markets.find(m=>m.key==='totals')?.outcomes.find(o=>o.name==='Over')?.point;if(spread!==undefined&&total!==undefined&&Date.now()-new Date(book.last_update).getTime()<DAY)values.push({value:total/2-spread/2,time:book.last_update});}
      values.sort((a,b)=>a.value-b.value);if(values.length&&teamNames[name]){const mid=Math.floor(values.length/2);data.push({team:teamNames[name],opponent:teamNames[name===e.home_team?e.away_team:e.home_team],kickoff:e.commence_time,implied:values.length%2?values[mid].value:(values[mid-1].value+values[mid].value)/2,sourceAt:values.map(v=>v.time).sort()[0]});}
    }
    return {data,sourceAt:null};
  }).catch(()=>({data:[],meta:{key:'odds',fetchedAt:0,sourceAt:null,stale:true,error:'Vegas lines unavailable or free quota reserve reached.'}}));
}

export type Context=Awaited<ReturnType<typeof context>>;
