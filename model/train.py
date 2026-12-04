"""Chronological component projections. No current injury/closing-odds leakage."""
from pathlib import Path
from collections import defaultdict
import json, datetime, itertools
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.preprocessing import StandardScaler

ROOT=Path(__file__).resolve().parents[1]
RAW=ROOT/'data/raw'
COMP=['passing_yards','passing_tds','passing_interceptions','rushing_yards','rushing_tds','receiving_yards','receiving_tds','receptions','fumbles','two_pt']
USAGE=['attempts','carries','targets','target_share','air_yards_share']
FIELDS=COMP+USAGE
POS=['QB','RB','WR','TE']
FEATURES=[f'{kind}:{f}' for kind in ['recent','season','trend'] for f in FIELDS]+['games','defense']
def points(a,ppr):
    return np.asarray(a) @ np.array([.04,4,-2,.1,6,.1,6,ppr,-2,2])
def clamp(y):
    return np.maximum(y,0)
def features(history, defense, fade=1):
    vals=np.array([r['v'] for r in history[-4:]][::-1],dtype=float)
    w=np.array([.4,.3,.2,.1][:len(vals)])
    recent=np.average(vals,axis=0,weights=w)
    season=np.mean([r['v'] for r in history],axis=0)
    recent=season+(recent-season)*fade
    return np.r_[recent,season,recent-season,len(history),defense]
def fit(rows,alpha):
    x=np.array([r['x'] for r in rows]); y=np.array([r['y'] for r in rows])
    scaler=StandardScaler().fit(x)
    model=Ridge(alpha=alpha).fit(scaler.transform(x),y)
    return scaler,model
def predict(model,rows):
    scaler,reg=model
    return clamp(reg.predict(scaler.transform(np.array([r['x'] for r in rows]))))
def serialize(model):
    s,m=model
    return {'mean':s.mean_.tolist(),'scale':s.scale_.tolist(),'coef':m.coef_.tolist(),'intercept':m.intercept_.tolist()}
def metrics(actual,pred,lo=None,hi=None):
    e=pred-actual
    d={'n':len(e),'mae':float(np.abs(e).mean()),'rmse':float(np.sqrt(np.mean(e*e))),'bias':float(e.mean())}
    if lo is not None: d['coverage']=float(np.mean((actual>=lo)&(actual<=hi)))
    return d
def pairs(rows,actual,model,base):
    groups=defaultdict(list)
    for i,r in enumerate(rows): groups[(r['season'],r['week'],'QB' if r['pos']=='QB' else 'FLEX')].append(i)
    out=[]
    for key,ids in groups.items():
        ordered=sorted(ids,key=lambda i:base[i])
        for a,b in zip(ordered,ordered[1:]):
            if abs(base[a]-base[b])>3: continue
            best=max(actual[a],actual[b]); mi=a if model[a]>=model[b] else b; bi=a if base[a]>=base[b] else b
            out.append([key[0],key[1],best-actual[mi],best-actual[bi],float(actual[mi]>=actual[bi]),float(actual[mi]==best),float(actual[bi]==best)])
    a=np.array(out)
    if not len(a): return {}
    week=np.unique(a[:,:2],axis=0)
    means=np.array([a[(a[:,0]==s)&(a[:,1]==w),2:4].mean(axis=0) for s,w in week])
    rng=np.random.default_rng(42)
    boot=np.array([(means[idx,0]-means[idx,1]).mean() for idx in rng.integers(0,len(means),(1000,len(means)))])
    return {'pairs':len(a),'modelRegret':float(a[:,2].mean()),'baselineRegret':float(a[:,3].mean()),'modelAccuracy':float(a[:,5].mean()),'baselineAccuracy':float(a[:,6].mean()),'regretDifference95CI':np.quantile(boot,[.025,.975]).tolist()}

def main():
    frames=[]
    for year in range(2018,2027):
        path=RAW/f'stats_{year}.csv'
        if path.exists(): frames.append(pd.read_csv(path,low_memory=False))
    df=pd.concat(frames,ignore_index=True)
    df=df[(df.position.isin(POS))&(df.season_type=='REG')&(df.week<=17)].copy()
    df['fumbles']=sum(df.get(c,0).fillna(0) if c in df else 0 for c in ['sack_fumbles_lost','rushing_fumbles_lost','receiving_fumbles_lost'])
    df['two_pt']=sum(df.get(c,0).fillna(0) if c in df else 0 for c in ['passing_2pt_conversions','rushing_2pt_conversions','receiving_2pt_conversions'])
    for c in FIELDS: df[c]=pd.to_numeric(df.get(c,0),errors='coerce').fillna(0)
    history=defaultdict(list); defenses=defaultdict(list); all_rows=[]; compact=[]
    # Update state only AFTER every player in a week has been projected.
    for (season,week),group in df.sort_values(['season','week']).groupby(['season','week']):
        pending=[]; allowed=defaultdict(float)
        for r in group.to_dict('records'):
            pid=r['player_id']; pos=r['position']; opp=str(r.get('opponent_team','')); team=str(r.get('team',r.get('recent_team','')))
            v=[float(r[c]) for c in FIELDS]
            rec={'id':pid,'pos':pos,'team':team,'opp':opp,'season':int(season),'week':int(week),'v':v}
            compact.append(rec)
            h=[x for x in history[pid] if x['season']==season]
            if not h: h=[x for x in history[pid] if x['season']==season-1][-8:]
            ds=defenses[(season,opp,pos)]
            defense=sum(ds)/(len(ds)+8) if ds else 0
            if h:
                base=np.mean([x['v'][:len(COMP)] for x in h[-4:]],axis=0)
                all_rows.append({'id':pid,'pos':pos,'team':team,'season':int(season),'week':int(week),'x':features(h,defense),'y':v[:len(COMP)],'base':base,'history':len(h)})
                expected=float(points(base,0))
            else: expected=0
            allowed[(opp,pos)]+=float(points(v[:len(COMP)],0))-expected
            pending.append(rec)
        for key,value in allowed.items(): defenses[(season,*key)].append(value)
        for r in pending: history[r['id']].append(r)

    artifact={'version':'usage-ridge-v1','trainedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'components':COMP,'fields':FIELDS,'features':FEATURES,'positions':{},'limitations':['Conditional on appearing in the statistics feed; zero-opportunity appearances and DNPs are not fully represented.','Historical inputs are final corrected statistics, not archived first-publication snapshots.','Injury and Vegas effects are not historically validated; live comparisons disclose this.']}
    results=[]; pooled=[]; validation=[]
    for pos in POS:
        rows=[r for r in all_rows if r['pos']==pos]
        train=[r for r in rows if r['season']<=2022]; val=[r for r in rows if r['season']==2023]
        if not train or not val: raise ValueError('Required historical seasons are missing')
        alpha=min([1,10,100,1000],key=lambda a:np.abs(points(predict(fit(train,a),val),1)-points([r['y'] for r in val],1)).mean())
        model=fit(train,alpha); vp=predict(model,val)
        residual={}; use={}; gates={}
        for score,ppr in [('ppr',1),('half',.5),('standard',0)]:
            va=points([r['y'] for r in val],ppr); vb=points([r['base'] for r in val],ppr); vm=points(vp,ppr)
            pair=pairs(val,va,vm,vb)
            use[score]=bool(np.abs(vm-va).mean() <= .97*np.abs(vb-va).mean() and pair.get('modelRegret',999)<pair.get('baselineRegret',0))
            gates[score]={'model':metrics(va,vm),'baseline':metrics(va,vb),'pairs':pair,'selected':'model' if use[score] else 'baseline'}
            err=va-(vm if use[score] else vb)
            residual[score]=np.quantile(err,np.linspace(.005,.995,199)).tolist()
        # Test seasons: weekly refit; no outcomes from test week enter the fit.
        for year in [2024,2025]:
            for week in sorted(set(r['week'] for r in rows if r['season']==year)):
                test=[r for r in rows if r['season']==year and r['week']==week]
                prior=[r for r in rows if (r['season'],r['week'])<(year,week)]
                pred=predict(fit(prior,alpha),test)
                for r,p in zip(test,pred): pooled.append({**r,'pred':p,'use':use,'residual':residual})
        final=fit([r for r in rows if r['season']<=2025],alpha)
        priors=np.mean([r['y']+r['x'][10:15].tolist() for r in train],axis=0).tolist()
        artifact['positions'][pos]={**serialize(final),'alpha':alpha,'useModel':use,'residuals':residual,'prior':priors,'validation':gates}
        # Cross-language fixtures exercise identical feature construction and inference.
        example=rows[-1]
        validation.append({'position':pos,'features':example['x'].tolist(),'expected':predict(final,[example])[0].tolist()})
    for score,ppr in [('ppr',1),('half',.5),('standard',0)]:
        for pos in ['ALL',*POS]:
            for year in ['ALL',2024,2025]:
                subset=[r for r in pooled if (pos=='ALL' or r['pos']==pos) and (year=='ALL' or r['season']==year)]
                a=points([r['y'] for r in subset],ppr); b=points([r['base'] for r in subset],ppr); m=points([r['pred'] for r in subset],ppr)
                deployed=np.array([mm if r['use'][score] else bb for r,mm,bb in zip(subset,m,b)])
                lo=deployed+np.array([np.quantile(r['residual'][score],.2) for r in subset]); hi=deployed+np.array([np.quantile(r['residual'][score],.8) for r in subset])
                results.append({'scoring':score,'position':pos,'season':year,'candidate':metrics(a,m),'baseline':metrics(a,b),'selected':metrics(a,deployed,lo,hi),'pairs':pairs(subset,a,m,b)})
    # ROS audit uses repeated baseline / fading recent usage; no future game outcomes in predictors.
    games=pd.read_csv(RAW/'games.csv')
    ros=[]
    for year in [2024,2025]:
        year_rows=[r for r in compact if r['season']==year and r['week']<=17]
        byid=defaultdict(list)
        for r in year_rows: byid[r['id']].append(r)
        for origin in range(2,18):
            for pid,h in byid.items():
                past=[r for r in h if r['week']<origin]
                if not past: continue
                team=past[-1]['team']; pos=past[-1]['pos']
                schedule=games[(games.season==year)&(games.week>=origin)&(games.week<=17)&((games.home_team==team)|(games.away_team==team))]
                if not len(schedule): continue
                # Assumes roster remains on current team. Future absences are zero in outcomes.
                for score,ppr in [('ppr',1),('half',.5),('standard',0)]:
                    avg=float(points(np.mean([r['v'][:10] for r in past[-4:]],axis=0),ppr))
                    actual=sum((2 if r['week']>=15 else 1)*float(points(r['v'][:10],ppr)) for r in h if r['week']>=origin)
                    predicted=sum((2 if w>=15 else 1)*avg for w in schedule.week)
                    ros.append({'scoring':score,'actual':actual,'baseline':predicted})
    report={'generatedAt':artifact['trainedAt'],'train':'2018–2022','validation':'2023','test':'2024–2025, weekly expanding-window refits','selection':'Model selected per position/scoring only if 2023 MAE improves ≥3% and pair regret falls; test data never selects the model.','weekly':results,'rosBaseline':[{'scoring':s,**metrics(np.array([r['actual'] for r in ros if r['scoring']==s]),np.array([r['baseline'] for r in ros if r['scoring']==s]))} for s in ['ppr','half','standard']],'limitations':artifact['limitations']+['ROS baseline audit includes future absences as zero; candidate ROS uncertainty and injury recovery are not validated.','Pair cohorts are adjacent last-four projections within 3 points, grouped by week and legal position.','Cold starts without prior statistics are excluded from weekly evaluation.']}
    (ROOT/'lib/generated').mkdir(parents=True,exist_ok=True)
    for name,value in [('model',artifact),('backtest',report),('fixtures',validation)]:
        (ROOT/f'lib/generated/{name}.json').write_text(json.dumps(value,separators=(',',':'),allow_nan=False))
    # Small deployable historical context, never substitute these for a fresh current season.
    (ROOT/'lib/generated/history.json').write_text(json.dumps([r for r in compact if r['season']==2025],separators=(',',':')))
    print(json.dumps({'rows':len(all_rows),'testRows':len(pooled),'selected':{p:artifact['positions'][p]['useModel'] for p in POS},'pprOverall':results[0]},indent=2))

if __name__=='__main__': main()
