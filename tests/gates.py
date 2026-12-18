"""P18. Acceptance is independent of a mutable scenario selection."""
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from time import sleep

from semantic_http import studio

with TemporaryDirectory() as directory:
    def gates():
        index = (Path(directory) / "studio-index.db").as_uri() + "?mode=ro"
        with closing(sqlite3.connect(index, uri=True)) as db:
            return db.execute("SELECT id FROM gates WHERE project='smt' ORDER BY id").fetchall()

    with studio(directory, "smt") as api:
        w = api("workspace")
        assert w["status"]["serial"] == 12
        src = api("compile", {"model": dict(w["model"], version=2)})["source"]
        change = dict(source=src, scenario=w["scenario"], expected=1, note="升级工艺", author="设计")
        api("publish", change, reject=True)
        # A pure reordering changes the default PCBA recipe. Verify the
        # impact against the first actual placement on an isolated timeline.
        a, b, *others = w["model"]["recipes"]
        reordered = api("compile", {"model": dict(w["model"], version=2, recipes=[b, a, *others])})
        swapped = dict(change, source=reordered["source"])
        def placement(run):
            event = next(e["event"] for e in run["events"]
                         if e["event"][0] == "dispatched" and e["event"][3] == "贴片")
            return event[10], event[4], event[5]
        assert placement(w) == ("SMT-A", "PNP-1", 15000)
        assert placement(api("preview", swapped)) == ("SMT-B", "PNP-2", 18000)
        review = api("qualify", swapped)
        impact = review["impact"]
        assert review["reviewScope"]["products"] == ["CTRL-1", "PCBA"]
        assert "PNP-1" in review["reviewScope"]["resources"]
        assert [x[:2] for x in impact["before"]] == [["recipe", "SMT-A"], ["recipe", "SMT-B"]]
        assert [x[:2] for x in impact["after"]] == [["recipe", "SMT-B"], ["recipe", "SMT-A"]]
        bad = dict(change, source=src.replace('(need "MCU" 1)', '(need "MCU" 2)'))
        fail = api("qualify", bad)
        assert not fail["pass"] and fail["impact"]["after"] and not fail["results"][0]["pass"]
        # A change can keep all finished counts while using the wrong BOM.
        reduced = dict(change, source=src.replace('(need "CAP" 4)', '(need "CAP" 3)'))
        assert reduced != change
        wrong = api("qualify", reduced)
        first = wrong["results"][0]
        assert first["actual"] == first["expected"] and not first["pass"] and not wrong["pass"]
        assert "CAP" in first["error"] and "36" in first["error"]
        api("publish", dict(reduced, gate=wrong["id"], reviewer="QA"), reject=True)
        result = api("qualify", change)
        assert len(result["results"]) == 13 and result["pass"], result
        assert not result["results"][11]["actual"][0]
        assert result["impact"] == {"before": [], "after": []}
        permit = dict(change, gate=result["id"], reviewer="工艺复核")
        api("publish", dict(permit, reviewer="设计"), reject=True)
        api("publish", dict(permit, note="更换了说明"), reject=True)
        api("publish", dict(permit, wip="pin"), reject=True)
        # Another tab changes the generation while the first runs its
        # preflight. Neither a stale grant nor a stale activation is valid.
        original = gates()
        with ThreadPoolExecutor(2) as pool:
            checking = pool.submit(api, "qualify", change, True)
            publishing = pool.submit(api, "publish", permit, True)
            sleep(0.04)
            api("rename", dict(expected=0, name="电子厂复核"))
            assert api("active")["revision"] == 1
            for pending in (checking, publishing):
                rejection = pending.result()
                assert "草稿" in rejection["error"], rejection
        assert gates() == original
        assert api("releases")["revision"] == 1
        api("publish", permit, reject=True)
        result = api("qualify", change)
        assert result["generation"] == result["revision"] == 1
        permit = dict(permit, gate=result["id"])
    with studio(directory, "smt") as api:
        # The same generation is no longer sufficient if the writer has
        # activated another release during the 13 isolated simulations.
        assert api("active")["revision"] == 1
        original = gates()
        with ThreadPoolExecutor(1) as pool:
            checking = pool.submit(api, "qualify", change, True)
            sleep(0.04)
            release = api("publish", permit)
            assert release["revision"] == 2
            rejection = checking.result()
            assert "生产版本已经变化" in rejection["error"], rejection
        assert gates() == original
        qa = release["releases"][0]["evidence"]["qualification"]
        assert qa["reviewer"] == "工艺复核" and qa["id"] == result["id"]
        api("publish", permit, reject=True)
        back = dict(target=1, expected=2, note="恢复", author="申请")
        api("rollback", back, reject=True)
        gate = api("qualify", back)
        assert api("rollback", dict(back, reviewer="审批", gate=gate["id"]))["revision"] == 3
    with studio(directory, "factory") as api:
        w = api("workspace")
        assert len(w["project"]["cases"]) == 25
        report = api("qualify", dict(change, source=w["source"],scenario=w["scenario"]))
        assert len(report["results"]) == 25 and report["pass"], report
        reduced = w["source"].replace('(need "BOLT" 8)', '(need "BOLT" 7)')
        assert reduced != w["source"]
        qa = api("qualify", dict(change, source=reduced, scenario=w["scenario"]))
        assert not qa["pass"] and "700" in qa["results"][0]["error"]
        assert report["manifest"] == w["status"]["manifest"]
print("P18 • 38 release checks, recipe order, concurrent draft/revision, restart, approval and rollback passed")
