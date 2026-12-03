import requests, time, json, sys, csv, io, collections
B={"User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36","Accept":"*/*"}
O="https://sdmx.oecd.org/public/rest/data/"
Q="&dimensionAtObservation=AllDimensions&format=csvfilewithlabels"
U=[
 ("GET",O+"OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0/USA+CAN+JPN+KOR.M.N.CPI.PA._T.N.GY?startPeriod=2025-01"+Q,None),
 ("GET",O+"OECD.SDD.TPS,DSD_PRICES@DF_PRICES_ALL,1.0/USA.M......?startPeriod=2025-06"+Q,None),
 ("GET",O+"OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,1.0/USA+CAN+JPN+KOR..._Z.Y._T.Y_GE15..M?startPeriod=2025-01"+Q,None),
 ("GET",O+"OECD.SDD.TPS,DSD_LFS@DF_IALFS_UNE_M,1.0/USA.........?startPeriod=2025-06"+Q,None),
 ("GET",O+"OECD.SDD.STES,DSD_STES@DF_FINMARK,4.0/USA+CAN+JPN+KOR.M........?startPeriod=2025-06"+Q,None),
 ("GET",O+"OECD.SDD.STES,DSD_STES@DF_CLI,4.1/USA+CAN+JPN+KOR.M........?startPeriod=2025-06"+Q,None),
 ("GET",O+"OECD.SDD.STES,DSD_STES@DF_CLI,/USA.M........?startPeriod=2025-06"+Q,None),
 ("GET",O+"OECD.SDD.NAD,DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_OECD,/Q..USA+CAN+JPN+KOR.S1..B1GQ......G1.?startPeriod=2024-Q1"+Q,None),
 ("GET",O+"OECD.SDD.NAD,DSD_NAMAIN1@DF_QNA_EXPENDITURE_GROWTH_OECD,/all?startPeriod=2025-Q1"+Q,None),
 ("GET",O+"OECD.SDD.STES,DSD_KEI@DF_KEI,4.0/USA+CAN+JPN+KOR.M........?startPeriod=2025-06"+Q,None),
 ("GET",O+"OECD.SDD.STES,DSD_KEI@DF_KEI,4.0/USA+CAN+JPN+KOR.Q........?startPeriod=2025-01"+Q,None),
 ("GET","https://stats.bis.org/api/v1/data/WS_CBPOL/M.US+CA+JP+KR+TW/all?detail=dataonly&format=csv&startPeriod=2025-06",None),
 ("GET","https://stats.bis.org/api/v1/data/WS_LONG_CPI/M.US+CA+JP+KR+TW.771/all?detail=dataonly&format=csv&startPeriod=2025-01",None),
 ("GET","https://stats.bis.org/api/v1/data/WS_LONG_CPI/M.TW./all?detail=dataonly&format=csv&startPeriod=2025-01",None),
 ("GET","https://www.imf.org/external/datamapper/api/v1/NGDP_RPCH/USA/CAN/JPN/KOR/TWN?periods=2025,2026,2027",None),
 ("GET","https://www.imf.org/external/datamapper/api/v1/LUR/USA/CAN/JPN/KOR/TWN?periods=2025,2026",None),
 ("POST","https://api.bls.gov/publicAPI/v1/timeseries/data/",{"seriesid":["CUUR0000SA0","LNS14000000","CES0000000001","JTS000000000000000LDL","CES0500000003","CUUR0000SA0L1E"],"startyear":"2025","endyear":"2026"}),
 ("GET","https://api.census.gov/data/timeseries/eits/resconst?get=cell_value,time_slot_id,category_code,data_type_code,seasonally_adj,error_data&time=from+2026-06",None),
 ("GET","https://api.census.gov/data/timeseries/eits/marts?get=cell_value,time_slot_id,category_code,data_type_code,seasonally_adj,error_data&time=from+2026-06",None),
 ("GET","https://www.sca.isr.umich.edu/files/tbmics.csv",None),
 ("GET","https://oui.dol.gov/unemploy/csv/ar539.csv",None),
 ("GET","https://fred.stlouisfed.org/graph/fredgraph.csv?id=ICSA",None),
 ("GET","https://www.federalreserve.gov/releases/chargeoff/delallsa.htm",None),
 ("GET","https://api.us.socrata.com/api/catalog/v1?domains=data.bts.gov&q=transportation%20services%20index&limit=5",None),
 ("GET","https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/2026/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv",None),
 ("GET","https://www.bankofcanada.ca/valet/observations/group/bond_yields_benchmark/json?recent=2",None),
 ("GET","https://www.bankofcanada.ca/valet/observations/V122530,V41690973,V2062815,V62305752/json?recent=3",None),
 ("GET","https://news.google.com/rss/search?q=economy+inflation+OR+jobs+OR+GDP+when:2d&hl=en-US&gl=US&ceid=US:en",None),
 ("GET","https://feeds.bloomberg.com/economics/news.rss",None),
 ("GET","https://www.cnbc.com/id/20910258/device/rss/rss.html",None),
 ("GET","https://www.federalreserve.gov/feeds/press_monetary.xml",None),
 ("GET","https://www.bankofcanada.ca/content_type/press-releases/feed/",None),
 ("GET","https://www.marketwatch.com/rss/economy-politics",None),
 ("GET","https://www.newyorkfed.org/medialibrary/media/survey/empire/data/ESMS_SeasonallyAdjusted_Diffusion.csv",None),
 ("GET","https://www.philadelphiafed.org/-/media/frbp/assets/surveys-and-data/mbos/historical-data/bos_history.csv",None),
]
for m,u,body in U:
    t=time.time()
    try:
        r=requests.post(u,json=body,headers=B,timeout=45) if m=="POST" else requests.get(u,headers=B,timeout=45)
        print(f"\n### {r.status_code} {len(r.content)//1024}KB {time.time()-t:.1f}s {u}")
        print(r.text[:1200].replace("\r",""))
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
