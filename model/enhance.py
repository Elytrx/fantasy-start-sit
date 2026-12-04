"""Availability calibration and full deployed-path audits. Run after train.py."""
import json, math
from collections import defaultdict
import numpy as np
import pandas as pd
from train import ROOT, RAW, POS, FIELDS, COMP, features, fit, predict, points, metrics, pairs
OUT=ROOT/'lib/generated'
model=json.loads((OUT/'model.json').read_text()); report=json.loads((OUT/'backtest.json').read_text())
games=pd.read_csv(RAW/'games.csv'); games=games[(games.game_type=='REG')&(games.week<=17)]
schedules={}; lines={}
for r in games.to_dict('records'):
    for team,opp,spread in [(r['home_team'],r['away_team'],-r['spread_line']),(r['away_team'],r['home_team'],r['spread_line'])]:
        schedules[(int(r['season']),int(r['week']),team)]=opp
        if pd.notna(r['total_line']) and pd.notna(spread): lines[(int(r['season']),int(r['week']),team)]=(r['total_line']-spread)/2
stats=[]
for year in range(2018,2027):
    frame=pd.read_csv(RAW/f'stats_{year}.csv',low_memory=False)
    frame=frame[frame.position.isin(POS)&(frame.season_type=='REG')&(frame.week<=17)]
    for r in frame.to_dict('records'):
        def n(k):
            x=r.get(k,0);return float(x) if pd.notna(x) else 0.
        r['fumbles']=sum(n(k) for k in ['sack_fumbles_lost','rushing_fumbles_lost','receiving_fumbles_lost'])
        r['two_pt']=sum(n(k) for k in ['passing_2pt_conversions','rushing_2pt_conversions','receiving_2pt_conversions'])
        stats.append({'id':r['player_id'],'pos':r['position'],'team':r.get('team',r.get('recent_team')),'opp':r['opponent_team'],'season':int(r['season']),'week':int(r['week']),'v':[n(f) for f in FIELDS]})
byplayer=defaultdict(list); byweek=defaultdict(list); appearances=set(); injury={}
for r in stats:
    byplayer[r['id']].append(r);byweek[(r['season'],r['week'])].append(r);appearances.add((r['id'],r['season'],r['week']))
for year in range(2018,2026):
    path=RAW/f'injuries_{year}.csv'
    if path.exists():
        for r in pd.read_csv(path,low_memory=False).fillna('').to_dict('records'):
            if r.get('report_status'):injury[(r['gsis_id'],year,int(r['week']))]=r['report_status'].lower()
def history(pid,y,w):
    h=[r for r in byplayer[pid] if r['season']==y and r['week']<w]
    return h or [r for r in byplayer[pid] if r['season']==y-1][-8:]
# Fit empirical appearance rates to established players only. Absence includes non-injury reasons.
counts=defaultdict(lambda:[0,0])
for y in range(2018,2023):
    for pid,records in byplayer.items():
        season=[r for r in records if r['season']==y]
        for origin in range(2,18):
            past=[r for r in season if r['week']<origin]
            if not past:continue
            team=past[-1]['team']; pos=past[-1]['pos']; status=injury.get((pid,y,origin),'none')
            for w in range(origin,18):
                if (y,w,team) not in schedules:continue
                key=(pos,status,w-origin);counts[key][0]+=int((pid,y,w) in appearances);counts[key][1]+=1
rates={p:{} for p in POS}
for pos in POS:
    for status in ['none','questionable','doubtful','out']:
        rates[pos][status]=[]
        for h in range(17):
            yes,n=counts[(pos,status,h)];base,bn=counts[(pos,'none',h)];prior=base/bn if bn else .85
            rates[pos][status].append({'probability':(yes+20*prior)/(n+20),'n':n})
(OUT/'availability.json').write_text(json.dumps({'rates':rates,'training':'2018–2022','description':'Empirical probability of a recorded appearance, conditional on a prior appearance and report status. Includes non-injury absences; not a medical forecast.'},separators=(',',':')))
# Frozen origin features: defense accumulates only through the prior week.
defenses=defaultdict(list); rows=[]; defense_at={}
for (y,w),group in sorted(byweek.items()):
    for team in set(games.home_team)|set(games.away_team):
        for pos in POS:
            ds=defenses[(y,team,pos)];defense_at[(y,w,team,pos)]=sum(ds)/(len(ds)+8)
    allowed=defaultdict(float)
    for r in group:
        h=history(r['id'],y,w);base=np.mean([x['v'][:10] for x in h[-4:]],axis=0) if h else np.zeros(10)
        if h: rows.append({**r,'x':features(h,defense_at.get((y,w,r['opp'],r['pos']),0)),'base':base,'y':r['v'][:10],'history':len(h)})
        allowed[(y,r['opp'],r['pos'])]+=float(points(r['v'][:10],0)-points(base,0))
    for k,v in allowed.items():defenses[k].append(v)
# Train a capped, separately reported market overlay on pre-2023 residuals.
market={}
for pos in POS:
    train=[r for r in rows if r['pos']==pos and r['season']<=2022]
    fitted=fit(train,model['positions'][pos]['alpha']);val=[r for r in rows if r['pos']==pos and r['season']==2023]
    # Out-of-season residuals avoid training-residual optimism.
    calibration=[r for r in train if r['season']==2022]; earlier=[r for r in train if r['season']<2022]
    calpred=predict(fit(earlier,model['positions'][pos]['alpha']),calibration)
    coeff={}
    for score,ppr in [('ppr',1),('half',.5),('standard',0)]:
        xy=[(lines[(r['season'],r['week'],r['team'])]-22, float(points(r['y'],ppr)-points(pr if model['positions'][pos]['useModel'][score] else r['base'],ppr))) for r,pr in zip(calibration,calpred) if (r['season'],r['week'],r['team']) in lines]
        x,y=map(np.array,zip(*xy)); coeff[score]=float(np.clip(np.dot(x,y)/(np.dot(x,x)+100),-.5,.5))
    market[pos]=coeff
(OUT/'market.json').write_text(json.dumps({'coefficients':market,'cap':3,'center':22,'training':'2022 residuals from a model trained through 2021','limitation':'Historical closing lines are not archived early-week market snapshots. Overlay is experimental.'},separators=(',',':')))
# Identical deployed model policy: fit once before each season, never on test outcomes.
evaluation=[]; roseval=[]
for year in [2024,2025]:
    fitted={pos:fit([r for r in rows if r['pos']==pos and r['season']<year],model['positions'][pos]['alpha']) for pos in POS}
    for pos in POS:
        test=[r for r in rows if r['pos']==pos and r['season']==year]
        pp=predict(fitted[pos],test)
        for r,pr in zip(test,pp):evaluation.append({**r,'pred':pr})
    for origin in range(2,18):
        print('ROS',year,origin,flush=True)
        for pid,records in byplayer.items():
            past=[r for r in records if r['season']==year and r['week']<origin]
            if not past:continue
            pos=past[-1]['pos'];team=past[-1]['team'];status=injury.get((pid,year,origin),'none'); status=status if status in rates[pos] else 'none'
            future=[w for w in range(origin,18) if (year,w,team) in schedules]
            if not future:continue
            pred=[];prob=[];weight=[]
            for w in future:
                opp=schedules[(year,w,team)];vec=features(past,defense_at.get((year,origin,opp,pos),0),.5**((w-origin)/4))
                pred.append(predict(fitted[pos],[{'x':vec}])[0]);prob.append(0 if status in ['out','doubtful'] and w==origin else rates[pos][status][w-origin]['probability']);weight.append(2 if w>=15 else 1)
            actual=[r for r in records if r['season']==year and r['week']>=origin];base=np.mean([r['v'][:10] for r in past[-4:]],axis=0)
            for score,ppr in [('ppr',1),('half',.5),('standard',0)]:
                use=model['positions'][pos]['useModel'][score];conditional=points(pred,ppr) if use else np.full(len(future),points(base,ppr));weighted=np.array(weight)
                candidate=float(np.dot(conditional*np.array(prob),weighted));baseline=float(points(base,ppr)*sum(weight));truth=sum(float(points(r['v'][:10],ppr))*(2 if r['week']>=15 else 1) for r in actual)
                roseval.append({'scoring':score,'pos':pos,'season':year,'week':origin,'id':pid,'actual':truth,'candidate':candidate,'baseline':baseline})
weekly=[]
for score,ppr in [('ppr',1),('half',.5),('standard',0)]:
    for pos in ['ALL',*POS]:
        for year in ['ALL',2024,2025]:
            subset=[r for r in evaluation if (pos=='ALL' or r['pos']==pos) and (year=='ALL' or r['season']==year)]
            a=points([r['y'] for r in subset],ppr);b=points([r['base'] for r in subset],ppr);m=points([r['pred'] for r in subset],ppr)
            deployed=np.array([mm if model['positions'][r['pos']]['useModel'][score] else bb for r,mm,bb in zip(subset,m,b)])
            lo=deployed+np.array([np.quantile(model['positions'][r['pos']]['residuals'][score],.2) for r in subset]);hi=deployed+np.array([np.quantile(model['positions'][r['pos']]['residuals'][score],.8) for r in subset])
            marketpred=deployed+np.array([np.clip(market[r['pos']][score]*(lines[(r['season'],r['week'],r['team'])]-22),-3,3) if (r['season'],r['week'],r['team']) in lines else 0 for r in subset])
            weekly.append({'scoring':score,'position':pos,'season':year,'candidate':metrics(a,m),'baseline':metrics(a,b),'selected':metrics(a,deployed,lo,hi),'closingLineExperiment':metrics(a,marketpred),'pairs':pairs(subset,a,deployed,b),'sparseHistory':{'n':sum(r['history']<4 for r in subset)}})
ros=[]
for score in ['ppr','half','standard']:
    for pos in ['ALL',*POS]:
        subset=[r for r in roseval if r['scoring']==score and (pos=='ALL' or r['pos']==pos)]
        a=np.array([r['actual'] for r in subset]);b=np.array([r['baseline'] for r in subset]);m=np.array([r['candidate'] for r in subset]);ros.append({'scoring':score,'position':pos,'candidate':metrics(a,m),'baseline':metrics(a,b),'pairs':pairs(subset,a,m,b)})
report['weekly']=weekly;report['ros']=ros;report['test']='2024–2025, models frozen before each season';report['limitations']=[x for x in report['limitations'] if 'candidate ROS' not in x]+['Full ROS audit uses empirical appearance probabilities; injuries are final historical reports, not timestamped intraday snapshots.','ROS assumes the last known team and includes future absences as zero; trades and zero-opportunity appearances limit accuracy.','ROS ranges use correlated weekly residuals and are not empirically calibrated as season-long intervals.','Weekly primary metrics are conditional on recorded appearances and omit injury/market overlays. Closing-line experiment is reported separately; it is not a timestamped early-week backtest.']
(OUT/'backtest.json').write_text(json.dumps(report,separators=(',',':'),allow_nan=False))
print(json.dumps({'weeklyPPR':weekly[0],'rosPPR':ros[0]},indent=2))
