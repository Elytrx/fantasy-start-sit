"""Download public inputs; immutable dated snapshots are kept by the live service."""
from pathlib import Path
import subprocess, concurrent.futures, json, datetime
ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / 'data/raw'
RAW.mkdir(parents=True, exist_ok=True)
BASE = 'https://github.com/nflverse/nflverse-data/releases/download'
URLS = {f'stats_{y}.csv': f'{BASE}/stats_player/stats_player_week_{y}.csv' for y in range(2018, 2027)}
URLS.update({'games.csv': 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv',
             'players.json':'https://api.sleeper.app/v1/players/nfl',
             'state.json':'https://api.sleeper.app/v1/state/nfl',
             'injuries.csv':f'{BASE}/injuries/injuries_2026.csv'})
def fetch(item):
    name,url=item
    dest=RAW/name
    if dest.exists(): return name, 'cached'
    temp=dest.with_suffix('.tmp')
    r=subprocess.run(['curl','-fLsS','--retry','2','--max-time','120',url,'-o',str(temp)],capture_output=True)
    if r.returncode:
        temp.unlink(missing_ok=True)
        return name, 'unavailable'
    temp.replace(dest)
    return name, 'downloaded'
if __name__ == '__main__':
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        result=dict(pool.map(fetch, URLS.items()))
    print(json.dumps(result,indent=2))
    (RAW/'manifest.json').write_text(json.dumps({'fetchedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sources':URLS,'results':result},indent=2))
