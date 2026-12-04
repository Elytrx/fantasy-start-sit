from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import subprocess
root=Path(__file__).resolve().parents[1]/'data/raw'
def fetch(year):
    path=root/f'injuries_{year}.csv'
    if path.exists(): return year,'cached'
    result=subprocess.run(['curl','-fLsS','--retry','2','--max-time','60',f'https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_{year}.csv','-o',str(path)],capture_output=True)
    if result.returncode: path.unlink(missing_ok=True)
    return year,'ok' if result.returncode==0 else result.stderr.decode()[:150]
with ThreadPoolExecutor(max_workers=4) as pool:
    print(list(pool.map(fetch,range(2018,2026))))
