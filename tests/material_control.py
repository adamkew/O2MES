"""Expired receipts, one-batch substitution, actual material and replay."""
from pathlib import Path
from tempfile import TemporaryDirectory

from factory import cli, events


CELL = Path("tests/fixtures/operations/cell.scm").read_text()
MODEL = CELL.replace('(stock "L" "RAW" 12)', '(substitute "RAW" "ALT" "I")').replace(
    '(part "RAW"', '(part "ALT" "替代毛坯" "件" "buy" "原料" 1)\n  (part "RAW"')
SOURCE = """(scenario
  (at 0 "in" (receive "A" "RAW" 2 10))
  (at 1 "other" (receive "B" "ALT" 2 1000))
  (at 10 "release" (release-job "J1"))
  (at 11 "permit" (approve-substitute "@B1" "RAW" "B" "I" "图纸批准代用"))
  (at 12 "restart" (restart))
  (at 80 "read" (measure-for "J1" "终检" "径值" "E2" 10005 "um"))
  (at 81 "pass" (disposition-for "J1" "终检" "E2" "accept" "尺寸合格")))"""


def run(folder):
    model, scene = folder / "factory.scm", folder / "material.scm"

    def trial(title, scenario, spec=MODEL, ok=True):
        model.write_text(spec)
        scene.write_text(scenario)
        db = folder / f"{title}.db"
        result = cli("factory", model, scene, db, ok=ok)
        if ok:
            assert result == cli("factory-replay", model, db, "simulation")
        return result

    r = trial("approved", SOURCE)
    assert r["fulfilled"]
    a, b = r["stock"][:2]
    assert (a["lot"], a["qty"], a["expired"], b["qty"]) == ("A", 2, True, 0)
    assert events(r, "expired") == [["expired", "A", "RAW", 10]]
    assert events(r, "consumed") == [["consumed", "@B1", "B", "ALT", 2]]
    approval, = events(r, "substitution-approved")
    assert approval[1:] == ["@B1", "RAW", "B", "ALT", 2, "I", "图纸批准代用"]
    assert {m["sku"]: m["consumed"] for m in r["materials"]} == {"RAW": 0, "ALT": 2, "RING": 0}
    actual = next(j for j in r["operations"]["jobs"] if j["id"] == "J1")["material_actuals"][0]
    assert (actual["lot"], actual["part"]) == ("B", "ALT")
    trial("wrong-approver", SOURCE.replace('"I" "图纸', '"P" "图纸'), ok=False)
    trial("wrong-lot", SOURCE.replace('"B" "I"', '"A" "I"'), ok=False)
    trial("past-at-receipt", SOURCE.replace('"RAW" 2 10', '"RAW" 2 0'), ok=False)
    trial("expired-alternative", SOURCE.replace('"ALT" 2 1000', '"ALT" 2 11'), ok=False)
    trial("incompatible-units", SOURCE, MODEL.replace('"替代毛坯" "件"', '"替代毛坯" "kg"'), ok=False)
    trial("expired-cert", SOURCE, MODEL.replace('"E2" "质检" 0 4102444800000', '"E2" "质检" 0 11'), ok=False)

    # Staging and return never reset the original expiry date.
    blocked = trial("expired-kit", """(scenario
      (at 0 "absent" (absent "P"))
      (at 1 "in" (receive "A" "RAW" 2 15))
      (at 10 "release" (release-job "J1"))
      (at 11 "pick" (issue "@B1"))
      (at 15 "back" (restore "P"))
      (at 16 "give-back" (return "@B1")))""")
    assert not events(blocked, "consumed") and not events(blocked, "dispatched")
    assert blocked["stock"][0]["qty"] == 2 and blocked["stock"][0]["expired"]
    assert any(e[2] == "expired" for e in events(blocked, "waiting"))
    print("Receipt boundaries, staged return, batch-specific substitution and replay passed")


if __name__ == "__main__":
    with TemporaryDirectory() as tmp:
        run(Path(tmp))
