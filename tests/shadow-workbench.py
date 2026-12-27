"""Read-only shadow observations and isolated project experiments over real HTTP."""
from pathlib import Path
from tempfile import TemporaryDirectory
from semantic_http import studio
from draft_client import save_draft
import json, os, sqlite3, subprocess

def point(n):
    return json.dumps(dict(schema_version="point-v1",run_id="bench",event_sequence=n,
        event_id=f"bench:{n}",simulation_time_us=n*1007,event_type="point_read" if n%2 else "unmapped",
        payload=dict(address="probe<A>",value=n)))+"\n"

with TemporaryDirectory() as tmp:
    folder=Path(tmp)
    os.environ["O2MES_SHADOW_DIR"]=str(folder/"shadow")
    directory=folder/"shadow"/"bench"
    db=directory/"journal.db"
    def send(a,b):
        subprocess.run(["bin/shadow","industrial","bench","-"],input="".join(map(point, range(a,b+1))),
                       text=True,check=True,stdout=subprocess.DEVNULL)
    def counts():
        with sqlite3.connect(db.resolve().as_uri()+"?mode=ro",uri=True) as c:
            return [c.execute("select count(*) from "+table).fetchone()[0] for table in ("requests","events")]
    send(1,28)
    with studio(folder/"studio",None) as api:
        def view(action="feed",session="bench",reject=False,**kw):
            return api("/factory/shadow",dict(session=session,action=action,**kw),reject=reject)
        def project(route,body=None,reject=False):
            return api("/factory/"+route,body,reject=reject)
        def status():
            return project("live",dict(query="status"))
        assert status()["seq"]==0
        snap=counts()
        page=view(start=2,limit=3)
        assert page["total"]==28 and [x["number"] for x in page["records"]]==[2,3,4]
        assert page["records"][0]["raw"]==json.loads(point(2))
        assert page["records"][0]["events"][0][0]=="deviation"
        assert view("issues",offset=10,limit=2)["records"][0]["number"]==22
        assert view("issues",code="unmapped")["matches"]==14
        assert view("audit")["summary"]["observations"]==28 and counts()==snap
        view(session="../bench",reject=True)
        view(action="publish",reject=True)
        view(start=0,reject=True)
        view(limit=999999,reject=True)
        view(identity="bad",reject=True)
        (folder/"shadow"/"alias").symlink_to(directory,target_is_directory=True)
        view(session="alias",reject=True)
        send(29,30)
        assert view(identity=page["identity"],start=29)["total"]==30
        assert view("audit",through=28)["summary"]["observations"]==28
        assert view("profile")["series"][0]["count"]==15
        active=project("active")
        work=project("workspace")
        assert work["status"]["seq"]>0
        op=next(x for x in active["ir"] if x["op"]=="钻孔")
        req=dict(expected=active["revision"],digest=active["manifest"]["digest"],generation=work["project"]["generation"],
                 scene="S01",kind="cycle",recipe=op["recipe"],op=op["op"],cycle=op["cycle"]*2)
        trial=project("validation",req)
        assert trial["baseline"]["manifest"]==active["manifest"]
        assert trial["candidate"]["manifest"]!=active["manifest"] and trial["first_event"]
        assert trial["first_ir"]["after"]["cycle"]==req["cycle"]
        for change in [dict(expected=2),dict(digest="bad"),dict(recipe="unknown"),dict(generation=999),
                       dict(cycle=0),dict(scene="unknown"),dict(kind="publish")]:
            project("validation",dict(req,**change),True)
        assert project("active")==active and not project("runs")["runs"] and status()["seq"]==0
        assert project("workspace")["source"]==work["source"]
        # A forged projection is never marked as verified, even if the report cache looks good.
        with sqlite3.connect(db) as c:
            c.execute("update events set payload=replace(payload,'unmapped','drift') where seq=3")
        view("audit",reject=True)
        assert status()["seq"]==0
        # An independent Studio editor saves a different cycle. A comparison
        # must use the new generation, without publishing the editor's model.
        updated=work["source"].replace('"钻孔" "run" 10000 20000','"钻孔" "run" 10000 40000')
        assert updated!=work["source"]
        draft=save_draft(project,"draft",dict(source=updated,scenario=work["scenario"],
                                   selected="S01",expected=req["generation"]))
        project("validation",req,True)
        diff=project("validation",dict(req,kind="draft",generation=draft["generation"]))
        assert diff["candidate"]==trial["candidate"] and diff["first_event"]==trial["first_event"]
        assert project("active")==active and project("workspace")["project"]["generation"]==draft["generation"]
        # Another writer advances the site while the experiment is open.
        live=project("live",dict(id="external",revision=1,command=["receive","CU-02","TUBE",21]))
        params=dict(expected=1,seq=0,calibrated=False,scenario="(scenario)",candidate="(scenario)")
        project("forecast",params,True)
        assert project("forecast",dict(params,seq=live["last"]))["from_seq"]==live["last"]
        assert status()["seq"]==live["last"] and not project("runs")["runs"]
print("Shadow workbench: frozen prefix, evidence, drift detection, scope, no publication or site changes")
