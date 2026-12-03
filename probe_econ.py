import requests, time, json, sys, csv, io, collections
B={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36","Accept":"*/*"}
O="https://sdmx.oecd.org/public/rest/data/"
Q="&dimensionAtObservation=AllDimensions&format=csvfilewithlabels"
U=[
 ("POST","https://api.bls.gov/publicAPI/v1/timeseries/data/",{"seriesid":["JTS000000000000000LDL","JTS000000000000000JOL","CES0000000001","LNS14000000","CUUR0000SA0L1E"],"startyear":"2026","endyear":"2026"}),
 ("GET","https://oui.doleta.gov/unemploy/csv/ar539.csv",None),
 ("GET","https://oui.doleta.gov/unemploy/wkclaims/report.asp",None),
 ("GET","https://data.bts.gov/resource/bw6n-ddqk.json?$order=obs_date%20DESC&$limit=2",None),
 ("GET","https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=daily_treasury_yield_curve&field_tdr_date_value_month=202611",None),
 ("GET","https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/202611?type=daily_treasury_yield_curve&field_tdr_date_value_month=202611&page&_format=csv",None),
 ("GET","https://www.census.gov/construction/nrc/xls/newresconst.xlsx",None),
 ("GET","https://www.census.gov/retail/marts/www/adv_table1.xlsx",None),
 ("GET","https://www.census.gov/retail/marts/www/marts_current.pdf",None),
 ("GET","https://nstatdb.dgbas.gov.tw/dgbasAll/webMain.aspx?sdmx/A030101015/1+2..M.&startTime=2025&endTime=2026",None),
 ("GET","https://www.cbc.gov.tw/en/lp-370-2.html",None),
 ("GET","https://api.db.nomics.world/v22/series?q=taiwan%20consumer%20price&limit=5",None),
 ("GET","https://api.db.nomics.world/v22/series/IMF/WEO:latest?dimensions=%7B%22weo-country%22%3A%5B%22TWN%22%5D%7D&limit=50&observations=1",None),
 ("GET","https://www.boj.or.jp/en/rss/whatsnew.xml",None),
 ("GET","https://www.ecb.europa.eu/rss/press.html",None),
 ("GET","https://www.bls.gov/feed/bls_latest.rss",None),
 ("GET","https://www.layoffs.fyi",None),
]
for m,u,body in U:
    t=time.time()
    try:
        r=requests.post(u,json=body,headers=B,timeout=45) if m=="POST" else requests.get(u,headers=B,timeout=45)
        print(f"\n### {r.status_code} {len(r.content)//1024}KB {time.time()-t:.1f}s {u}")
        print(r.text[:1200].replace("\r",""))
        if "chargeoff" in u or "bts.gov" in u or "dbnomics" in u or "db.nomics" in u: print(r.text[:6000])
        if "oecd" in u and r.ok:
            rows=list(csv.DictReader(io.StringIO(r.content.decode('utf-8-sig'))))
            cols=list(rows[0].keys()) if rows else []
            print("COLS",cols)
            for c in cols:
                vals=collections.Counter(x.get(c) for x in rows)
                if len(vals)<40: print("  ",c,dict(vals))
    except Exception as e:
        print(f"\n### ERR {time.time()-t:.1f}s {u} {e!r}")
    sys.stdout.flush()
import pandas as pd
r=requests.get("https://www.federalreserve.gov/releases/chargeoff/delallsa.htm",headers=B,timeout=40)
for i,t in enumerate(pd.read_html(io.StringIO(r.text))[:3]):
    print("TABLE",i,t.shape); print(t.head(8).to_string()[:3000]); print(list(t.columns)[:30])
r=requests.post("https://api.bls.gov/publicAPI/v1/timeseries/data/",json={"seriesid":["JTS000000000000000LDL"],"startyear":"2026","endyear":"2026"},headers=B,timeout=40)
print(r.text[:800])
import yfinance as yf
d=yf.download(["^IRX","^FVX","^TNX","^TYX","HG=F","2YY=F"],period="5d",progress=False,auto_adjust=True)
print(d["Close"].tail(3))
