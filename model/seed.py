"""Package dated, real data for first load; live adapters replace this cache."""
import csv,json,datetime
from pathlib import Path
from zoneinfo import ZoneInfo
ROOT=Path(__file__).resolve().parents[1]; RAW=ROOT/'data/raw'
def load(name):return json.loads((RAW/name).read_text())
def stamp(name):return int((RAW/name).stat().st_mtime*1000)
def n(v):return float(v or 0)
state=load('state.json');season=int(state['season']);fields=['passing_yards','passing_tds','passing_interceptions','rushing_yards','rushing_tds','receiving_yards','receiving_tds','receptions','fumbles','two_pt','attempts','carries','targets','target_share','air_yards_share']
players=[{'id':k,'gsis':v.get('gsis_id'),'name':v.get('full_name') or f"{v.get('first_name','')} {v.get('last_name','')}",'team':v.get('team'),'position':v.get('position','Unknown'),'supported':v.get('position') in ['QB','RB','WR','TE'],'injury':v.get('injury_status'),'status':v.get('status'),'number':v.get('number')} for k,v in load('players.json').items() if v.get('active') and v.get('position')!='DEF']
stats=[]
for r in csv.DictReader(open(RAW/f'stats_{season}.csv')):
    if r['position'] not in ['QB','RB','WR','TE'] or r['season_type']!='REG':continue
    r['fumbles']=sum(n(r.get(k)) for k in ['sack_fumbles_lost','rushing_fumbles_lost','receiving_fumbles_lost'])
    r['two_pt']=sum(n(r.get(k)) for k in ['passing_2pt_conversions','rushing_2pt_conversions','receiving_2pt_conversions'])
    stats.append({'id':r['player_id'],'pos':r['position'],'team':r.get('team') or r.get('recent_team'),'opp':r['opponent_team'],'season':season,'week':int(r['week']),'v':[n(r.get(f)) for f in fields]})
games=[]
for r in csv.DictReader(open(RAW/'games.csv')):
    if int(r['season'])!=season or r['game_type']!='REG':continue
    kickoff=datetime.datetime.fromisoformat(r['gameday']+'T'+(r['gametime'] or '13:00')).replace(tzinfo=ZoneInfo('America/New_York')).astimezone(datetime.timezone.utc).isoformat()
    games.append({'id':r['game_id'],'season':season,'week':int(r['week']),'home':r['home_team'],'away':r['away_team'],'kickoff':kickoff,'total':n(r['total_line']) if r['total_line'] else None,'homeSpread':-n(r['spread_line']) if r['spread_line'] else None})
injuries=[{'id':r['gsis_id'],'week':int(r['week']),'status':r['report_status'],'practice':r['practice_status'],'injury':r['report_primary_injury'] or r['practice_primary_injury']} for r in csv.DictReader(open(RAW/'injuries.csv')) if int(r['season'])==season]
seed={k:{'data':value,'fetchedAt':stamp(file),'sourceAt':None} for k,value,file in [('players',players,'players.json'),('state',state,'state.json'),(f'stats-{season}',stats,f'stats_{season}.csv'),(f'games-{season}',games,'games.csv'),(f'injuries-{season}',injuries,'injuries.csv')]}
(ROOT/'lib/generated').mkdir(parents=True,exist_ok=True)
(ROOT/'lib/generated/seed.json').write_text(json.dumps(seed,separators=(',',':')))
print(f'Packaged {len(players)} players, {len(stats)} stat rows, {len(games)} games, {len(injuries)} injury records')
