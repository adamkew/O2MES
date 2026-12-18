"""P17. Two live revisions share resources without changing a pinned order."""
from pathlib import Path
from tempfile import TemporaryDirectory
import sqlite3
import shutil

from factory import cli
from semantic_http import studio


SOURCE = Path("tests/fixtures/operations/cell.scm").read_text()
SCENARIO = """(scenario
  (at 0 "open" (order "PROBE" "RING" 2 10 1000))
  (at 100 "read" (measure-for "PROBE" "终检" "径值" "E2" 10000 "um"))
  (at 101 "pass" (disposition-for "PROBE" "终检" "E2" "accept" "尺寸合格")))"""
V2 = (SOURCE.replace('试制单元" 1', '试制单元" 2')
      .replace('"run" 0 10', '"run" 1 8')
      .replace('"inspect" 0 2', '"inspect" 3 4'))


def run(directory):
    with studio(directory, None) as create:
        case = dict(id="probe", title="切版基线", scenario=SCENARIO)
        project = create("", dict(name="工艺锁版", cases=[case], selected="probe", source=SOURCE))["id"]

    def send(revision, key, *cmd):
        return api("live", dict(id=key, revision=revision, command=list(cmd)))["dispatches"]

    def approve(revision, token):
        send(revision, f"read-{token}", "measure", token, "径值", "E2", 10000, "um")
        send(revision, f"ok-{token}", "disposition", token, "E2", "accept", "合格")

    with studio(directory, project) as api:
        first, = send(1, "a", "order", "OLD", "RING", 2, 10, 4102444800000)
        before = api("live", dict(query="result"))
        assert first[4] == 20
        body = dict(expected=1, note="调整准备时间和节拍", source=V2, scenario=SCENARIO)
        scope = api("qualify", body)["reviewScope"]
        assert scope["orders"] == [["OLD", "RING"]] and scope["at"] > 0, scope
        assert scope["products"] == ["RING"] and scope["resources"] == ["I", "M", "P", "Q"], scope
        assert "在制" in api("publish", body, reject=True)["error"]
        bad = dict(body, wip="pin", source=V2.replace("9980", "9970"))
        assert "锁版" in api("publish", bad, reject=True)["error"]
        assert before == api("live", dict(query="result"))
        release = api("publish", dict(body, wip="pin"))
        assert release["revision"] == 2 and release["releases"][0]["evidence"]["wip"] == "pin"
        assert api("releases/1")["events"] == before["events"]
        assert api("live", dict(query="result"))["events"] == before["events"]
        assert not send(2, "b", "order", "NEW", "RING", 2, 10, 4102444800000)
        actions = send(2, "a-turn", "report", first[1], 2, 0, 0)
        check = next(a for a in actions if a[2] == "终检")
        turn = next(a for a in actions if a[2] == "车削")
        assert (check[4], turn[4]) == (4, 17), actions
        approve(2, check[1])
        mixed = api("live", dict(query="result"))
        assert [o["release"] for o in mixed["orders"]] == [1, 2]
        # A document raised after switching still belongs to OLD's release.
        record = api("application", dict(operation="create", expected=1, entity="偏差复核单",
                     id="A1", actor="W", role="操作员", data={"工单":"OLD", "批次":"A", "来源":"巡检", "不合格数":1}))
        assert record["records"][0]["production"] == record["history"][0]["production"] == 1

    with studio(directory, project) as api:
        assert api("live", dict(query="result")) == mixed
        assert api("releases/2")["events"] == mixed["events"]
        rb = dict(expected=2, target=1, note="回退工时")
        api("rollback", rb, reject=True)
        assert api("rollback", dict(rb, wip="pin"))["revision"] == 3
        assert api("live", dict(id="a-turn", revision=3, command=["report", first[1], 2, 0, 0]))["duplicate"]
        qa, = send(3, "b-turn", "report", turn[1], 2, 0, 0)
        assert qa[4] == 11
        approve(3, qa[1])
        last, = send(3, "c", "order", "BACK", "RING", 2, 10, 4102444800000)
        assert last[4] == 20
        qa, = send(3, "c-turn", "report", last[1], 2, 0, 0)
        approve(3, qa[1])
        final = api("live", dict(query="result"))
        assert final["fulfilled"] and final["stock"][0]["qty"] == 6
        assert [(o["version"], o["release"]) for o in final["orders"]] == [(1, 1), (2, 2), (1, 3)]
        timeline = api("active")["timeline"]
        assert [w["after_seq"] for w in timeline] == [0, before["seq"], mixed["seq"]]
        assert api("releases/3")["timeline"] == timeline
        assert api("releases/3")["events"] == final["events"]
    with studio(directory, project) as api:
        assert api("live", dict(query="result")) == final
    # A second copy keeps the deliberate R3 corruption test independent.
    # A single candidate cannot reproduce the 20/17/20 ms durations.
    # A settled hand-off to a new machine must retain each historical fact.
    with TemporaryDirectory() as clone:
        shutil.copytree(directory, clone, dirs_exist_ok=True)
        with studio(clone, project) as api:
            expanded = api("active")["model"]
            expanded["version"] = 3
            expanded["assets"].append(dict(expanded["assets"][0], id="M2"))
            expanded["operations"][0]["physicalAssets"].append(
                dict(expanded["operations"][0]["physicalAssets"][0], id="EQ-3", equipment="M2", serial="SN-003"))
            package = api("compile", dict(model=expanded))
            change = dict(expected=3, source=package["source"], scenario=SCENARIO, note="启用备机")
            assert api("publish", change)["revision"] == 4
            assert api("releases/4")["events"] == final["events"]
        with studio(clone, project) as api:
            assert api("live", dict(query="result"))["events"] == final["events"]
            assert len(api("active")["timeline"]) == 4
    folder = Path(directory) / ("project-" + project)
    with sqlite3.connect(folder / "releases.db") as index:
        journal = folder / index.execute("SELECT journal FROM releases WHERE revision=3").fetchone()[0]
    replay = cli("factory-replay", "tests/fixtures/operations/cell.scm", journal, "live")
    assert replay["events"] == final["events"]
    with sqlite3.connect(journal) as db:
        try:
            db.execute("UPDATE release_windows SET after_seq=1 WHERE revision=2")
        except sqlite3.IntegrityError:
            pass
        else:
            raise AssertionError("window metadata must be immutable")
        db.execute("DROP TRIGGER immutable_windows_update")
        db.execute("UPDATE release_windows SET after_seq=1 WHERE revision=2")
    with studio(directory, project) as api:
        api("active", reject=True)
    cli("factory-replay", "tests/fixtures/operations/cell.scm", journal, "live", ok=False)
    print("P17 live OLD=20/4, NEW=17/11, BACK=20/4. Windows, rollback, replay and corruption checks passed.")


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        run(temp)
