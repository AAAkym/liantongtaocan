import json
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from . import private_store as store
from .advisor import Note
from .billing_details import Breakdown,Snapshot,verify

Alias = Field(min_length=1, max_length=16, pattern=r"^[^0-9\r\n]+$")


UsageScope = Literal["card", "total", "covered", "unknown"]


def group_code():
    return Field(default="", max_length=12, pattern=r"^[\w-]{0,12}$")


class Month(BaseModel):
    breakdown: Breakdown|None = None
    gbScope: UsageScope = "card"
    minutesScope: UsageScope = "card"
    gbPool: str = group_code()
    minutesPool: str = group_code()
    month: str = Field(pattern=r"^20[0-9]{2}-(0[1-9]|1[0-2])$")
    fee: float | None = Field(ge=0, le=1000000)
    gb: float | None = Field(ge=0, le=1000000)
    minutes: int | None = Field(ge=0, le=44640)
    voiceEstimate: bool = False
    billId: str = Field(default="", max_length=12, pattern=r"^[\w-]{0,12}$")
    demo: Literal[False] = False
    source: str = "本人补录"

    @model_validator(mode="after")
    def valid(self):
        if (
            self.month >= date.today().strftime("%Y-%m")
            or any(sum(c.isdigit() for c in code) > 6 for code in (self.billId, self.gbPool, self.minutesPool))
        ):
            raise ValueError("请核对账期及统付代号")
        if self.source not in (
            "官网页面分享",
            "手机扫码",
            "用户账单",
            "本人补录",
            "账单文字",
            "用户提供截图",
            "移动官网月账单",
        ):
            self.source = "其他录入"
        return self


class Card(BaseModel):
    serviceInfo:list[Snapshot]=Field(default_factory=list,max_length=2)
    advisory: list[Note] = Field(default_factory=list, max_length=24)
    stayCarrier: bool = False
    keepNumber: bool = False
    intentPending: bool = False
    name: str = Alias
    carrier: Literal["移动", "联通", "电信", "广电"]
    phone: str = Field(pattern=r"^[0-9]{4}$")
    mode: Literal["join", "keep", "flex"]
    bills: list[Month] = Field(min_length=1, max_length=12)


class Line(BaseModel):
    advisory: list[Note] = Field(default_factory=list, max_length=24)
    action: Literal["new", "keep", "replace", "pending"] = "new"
    billing: Literal["independent", "included", "pending"] = "pending"
    oldFee: float | None = Field(default=None, ge=0, le=1000000)
    splitFee: float | None = Field(default=None, ge=0, le=1000000)
    carrier: Literal["移动", "联通", "电信", "广电", ""] = ""
    billId: str = group_code()
    name: str = Field(min_length=1, max_length=20, pattern=r"^[^0-9\r\n]+[0-9]{0,2}$")
    speed: int = Field(ge=0, le=100000)


class Household(BaseModel):
    members: list[Card] = Field(min_length=1, max_length=10)
    broadband: list[Line] = Field(max_length=4)
    confirmed: Literal[True]

    @model_validator(mode="after")
    def unique(self):
        for member in self.members:
            if member.serviceInfo or any(b.breakdown for b in member.bills):
                verify(member.model_dump(exclude_unset=True))
        if any(sum(c.isdigit() for c in line.billId) > 6 for line in self.broadband):
            raise ValueError("请核对宽带账单代号")
        if len({(m.carrier, m.phone) for m in self.members}) != len(
            self.members
        ) or any(
            len(set(b.month for b in m.bills)) != len(m.bills) for m in self.members
        ):
            raise ValueError("重复卡或账期")
        return self


def access(action, data=None):
    db = store._db()
    try:
        with db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS household (id INTEGER PRIMARY KEY, encrypted BLOB NOT NULL)"
            )
            if action == "save":
                content = data.model_dump_json(exclude={"confirmed"}, exclude_unset=True).encode()
                db.execute(
                    "INSERT OR REPLACE INTO household VALUES(1,?)",
                    (store.protect(content),),
                )
            elif action == "delete":
                db.execute("DELETE FROM household")
            row = db.execute("SELECT encrypted FROM household WHERE id=1").fetchone()
            if row is None:
                return None
            raw = store.protect(row[0], True)
            if action == "save" and raw != content:
                raise ValueError("回读不一致")
            return json.loads(raw)
    finally:
        db.close()
