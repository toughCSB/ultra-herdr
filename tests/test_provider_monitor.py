import datetime as dt
import base64
import os
import hashlib
import importlib.util
import json
import plistlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

ROOT=Path(__file__).resolve().parents[1]/"src/mods/ultra-tools"
def load(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/(name+".py"))
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

pm=load("provider_snapshot")
report=load("usage_summary")


class FilteredAccount(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home=Path(temp.name)
        selected=hashlib.sha256(b"selected@example.invalid").hexdigest()
        p=patch.object(pm,"CODEX_EMAIL_SHA256",selected)
        p.start()
        self.addCleanup(p.stop)

    def windows(self,identity,stored,disconnected=False):
        folder=self.home/"codenotch"
        folder.mkdir(exist_ok=True)
        accounts=[dict(provider="codex",identity=identity,slot=1,disconnected=disconnected),
                  dict(provider="codex",identity="other@example.invalid\x1fother",slot=2)]
        (folder/"config.json").write_text(json.dumps(dict(managed_accounts=accounts)))
        def record(used):
            return {"status":"ok","fetched_at":1800000000000,"windows":[dict(
                id="primary",label="Weekly limit",used=used,resets_at=1800006000000)]}
        (folder/"managed-snapshots.json").write_text(json.dumps({
            "codex-managed-1":dict(identity=stored,snapshot=record(.02)),
            "codex-managed-2":dict(identity=accounts[1]["identity"],snapshot=record(.80))}))
        (folder/"codex.json").write_text(json.dumps(record(.40)))
        return pm.snapshot(self.home,"win32",self.home)

    def test_select_by_email_even_when_slots_change(self):
        value="SELECTED@EXAMPLE.INVALID\x1fexample"
        result=self.windows(value,value)
        self.assertTrue(result["codex"]["verified"])
        self.assertEqual(result["codex"]["slot"],1)
        self.assertEqual(result["codex"]["windows"][0]["used"],.02)
        self.assertNotIn("@",json.dumps(result))

    def test_different_or_missing_account_has_no_codex_fallback(self):
        value="selected@example.invalid\x1f123"
        for a,b,off in [(value,"selected@example.invalid\x1f999",False),
                        ("x"+value,"x"+value,False),(value,value,True)]:
            self.assertNotIn("codex",self.windows(a,b,off))

    def test_windows_default_requires_the_selected_live_login_and_fresh_direct_poll(self):
        auth=self.home/".codex/auth.json"
        auth.parent.mkdir()
        base=self.home/"codenotch"
        base.mkdir()
        cfg=base/"config.json"
        cfg.write_text(json.dumps(dict(managed_accounts=[])))
        def read(email="selected@example.invalid",workspace="correct",delay=90,note="Pro · via Codex",status="ok"):
            claims={"email":email,"https://api.openai.com/auth":{"chatgpt_account_id":workspace}}
            encoded=base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
            auth.write_text(json.dumps(dict(tokens=dict(id_token="header."+encoded+".sig",account_id="correct"))))
            os.utime(auth,(1700000000,1700000000))
            record=dict(status=status,fetched_at=1700000000000+delay*1000,note=note,
                        windows=[dict(id="primary",label="Weekly limit",used=.31,resets_at=1700600000000)])
            (base/"codex.json").write_text(json.dumps(record))
            scope={}
            value=pm.snapshot(self.home,"win32",self.home,scope=scope).get("codex")
            if not value:self.assertNotIn("workspace",scope)
            return value
        value=read()
        self.assertTrue(value["verified"])
        self.assertNotIn("slot",value)
        self.assertNotIn("correct",json.dumps(value))
        self.assertNotIn("@",json.dumps(value))
        self.assertEqual(value["windows"][0]["used"],.31)
        for args in [dict(email="other@example.invalid"),dict(workspace="other"),dict(delay=-1),
                     dict(delay=2),dict(note="from rollout"),dict(status="backoff")]:
            with self.subTest(**args):self.assertIsNone(read(**args))
        cfg.write_text(json.dumps(dict(managed_accounts=[dict(provider="codex",disconnected=True)])))
        self.assertIsNone(read())
        cfg.write_text("{}")
        self.assertIsNone(read())

    def test_agy_group_metadata_and_zero_count_on_both_platforms(self):
        for apple in (True,False):
            group={"id":"argon-weekly","group":"Argon","groupDetail" if apple else "group_detail":"Argon",
                   "remaining" if apple else "count":0}
            result=pm.entry({"windows":[group,dict(group,disabled=True)]},apple,agy=True)
            self.assertEqual(len(result["windows"]),1)
            row=result["windows"][0]
            self.assertEqual((row["count"],row["detail"]),(0,"Argon"))
            self.assertNotIn("used",row)

    def test_dashboard_workspace_is_matched_with_same_identity(self):
        value="selected@example.invalid\x1fteam-id"
        for stored in (value,"selected@example.invalid\x1fother"):
            self.windows(value,stored)
            scope={}
            result=pm.snapshot(self.home,"win32",self.home,scope=scope)
            self.assertNotIn("team-id",json.dumps(result))
            if stored==value:
                self.assertEqual(scope["workspace"],hashlib.sha256(b"team-id").hexdigest())
            else:
                self.assertEqual(scope,{})

    def test_mac_uses_managed_uuid_and_converts_apple_epoch(self):
        a,b=str(uuid4()),str(uuid4())
        accounts=[dict(family="codex",slot=i,id=k.upper(),identity=dict(email=m,workspaceID=k)) for i,k,m in (
            (1,a,"other@example.invalid"),(2,b,"selected@example.invalid"))]
        data=[dict(id="codex-managed-"+k,windows=[dict(id="primary",duration=604800,
            usedFraction=u,resetsAt=800020000)],fetchedAt=800000000) for k,u in [(a,.77),(b,.01)]]
        f=self.home/"Library/Preferences/com.toughcsb.providermonitor.plist"
        f.parent.mkdir(parents=True)
        f.write_bytes(plistlib.dumps({"lastGoodReadings":json.dumps(data).encode(),
            "managedMonitoringAccounts.v1":json.dumps(accounts).encode()}))
        scope={}
        row=pm.snapshot(self.home,"darwin",scope=scope)["codex"]
        self.assertEqual(scope["workspace"],hashlib.sha256(b.encode()).hexdigest())
        self.assertEqual(row["fetched_at"],1778307200000)
        self.assertEqual(row["windows"][0]["used"],.01)
        self.assertNotIn(b,json.dumps(row))

    def test_older_sessions_are_available_in_ninety_day_view_only(self):
        root=self.home/".grok/sessions/old"
        root.mkdir(parents=True)
        now=dt.datetime(2026,12,13,12)
        turns=[dict(endedAt=int((now-dt.timedelta(days=n)).timestamp()*1000),
                    primaryModelId="grok",totalTokens=10,modelCalls=1) for n in (45,89,90)]
        (root/"usage.json").write_text(json.dumps(dict(turns=turns)))
        def rows(days):
            return report.summary(self.home,int(now.timestamp()*1000),days,["grok"])["providers"]["grok"]["models"]
        self.assertEqual(rows(30),[])
        self.assertEqual(rows(90),[dict(name="grok",tokens=20,calls=2,sessions=1)])

    def test_no_unverified_codex_in_any_range(self):
        folder=self.home/".local/state/herdr-usage"
        folder.mkdir(parents=True)
        (folder/"history.json").write_text(json.dumps({"rows":[dict(
            agent="codex",d="2026-12-12",model="unverified",n=10)]}))
        for days in (1,7,30,90):
            result=report.summary(self.home,1797091100000,days,["claude","codex","agy","opencode"])
            self.assertNotIn("codex",result["providers"])
            self.assertNotIn("unverified",json.dumps(result))
