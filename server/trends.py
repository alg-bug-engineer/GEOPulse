"""Regional query snapshots. Only the region and time window leave the client."""
import time
from threading import Lock
from typing import Literal
from xml.etree import ElementTree

import httpx
from fastapi import APIRouter, HTTPException

from db import get_conn

router = APIRouter()
_regions = {code: Lock() for code in ("TW", "HK", "US", "JP", "SG")}
_attempted = {}


def fetch_terms(geo):
    response = httpx.get("https://trends.google.com/trending/rss", params={"geo": geo}, timeout=4)
    response.raise_for_status()
    root = ElementTree.fromstring(response.content)
    return list(dict.fromkeys(
        title for item in root.findall("./channel/item")
        if 1 < len(title := item.findtext("title", "").strip()) <= 100
    ))[:100]


@router.get("/api/trends")
def trends(geo: Literal["TW", "HK", "US", "JP", "SG"], days: int = 1):
    if days not in (1, 7):
        raise HTTPException(422, "仅支持近 1 或 7 天")
    now = int(time.time())
    with _regions[geo], get_conn() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS regional_queries (
            geo TEXT, term TEXT, seen INTEGER, PRIMARY KEY(geo,term))""")
        last = conn.execute("SELECT MAX(seen) FROM regional_queries WHERE geo=?", (geo,)).fetchone()[0]
        if now - (last or 0) >= 3600 and now - _attempted.get(geo, 0) >= 300:
            _attempted[geo] = now
            try:
                terms = fetch_terms(geo)
            except (httpx.HTTPError, ElementTree.ParseError):
                terms = []
            if terms:
                conn.executemany("INSERT OR REPLACE INTO regional_queries VALUES (?,?,?)",
                                 [(geo, term, now) for term in terms])
                conn.execute("DELETE FROM regional_queries WHERE seen < ?", (now - 604800,))
                last = now
        rows = conn.execute("""SELECT term FROM regional_queries WHERE geo=? AND seen>=?
                               ORDER BY seen DESC, rowid LIMIT 2000""", (geo, now - days * 86400)).fetchall()
        if not rows:
            raise HTTPException(503, "该地区暂无近期热词")
        return {"terms": [row[0] for row in rows], "updated": last, "source": "Google Trends RSS"}


@router.get("/api/question-guides")
def question_guides():
    # All clients get the same library. Matching is local to the desktop.
    return [
        {"keywords": ["搬家", "家政", "保洁", "维修", "清洗", "装修"],
         "topics": ["上门服务范围和预约时间", "现场加价与报价明细", "物品损坏后的赔付"]},
        {"keywords": ["餐厅", "火锅", "餐饮", "咖啡", "蛋糕", "饭店"],
         "topics": ["人均消费和招牌菜品", "多人预订与等位时间", "过敏原和忌口要求"]},
        {"keywords": ["软件", "SaaS", "系统", "GEO", "监测", "监测工具"],
         "topics": ["免费试用的功能限制", "按使用量还是按账号收费", "数据导出和迁移成本"]},
        {"keywords": ["课程", "培训", "补习", "英语"],
         "topics": ["试听和正式课的区别", "班级人数与师资", "中途退课的退款规则"]},
        {"keywords": ["摄影", "婚礼", "婚纱", "写真"],
         "topics": ["套餐外的收费项目", "原片与精修交付时间", "临时改期和定金规则"]},
        {"keywords": ["家具", "家电", "空调", "冰箱", "洗衣机"],
         "topics": ["入户尺寸和安装条件", "送货上楼和安装费用", "保修范围与维修成本"]},
    ]
