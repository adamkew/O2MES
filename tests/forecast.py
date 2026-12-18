"""Forecast live WIP on both Studio projects with isolated SQLite branches."""
from tempfile import TemporaryDirectory

from semantic_http import studio


SMT_SAMPLES = '"PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"'


def live(api):
    return api("live", dict(query="result"))


def test(directory, project, sku, quantity, samples):
    with studio(directory, project) as api:
        def command(key, *args):
            return api("live", dict(revision=1, id=key, command=args))

        order = command("real", "order", "OPEN", sku, quantity, 10, 4102444800000)
        if project == "smt":
            # Seed the branch between acknowledgement and actual start.
            command("ack", "ack", order["dispatches"][0][1])
        before = live(api)
        assert before["wip"] and not before["fulfilled"]
        req = dict(expected=1, seq=before["seq"])
        api("forecast", dict(req, seq=0), reject=True)
        api("forecast", dict(req, expected=2), reject=True)
        incomplete = api("forecast", req)
        assert incomplete["baseline"]["open"] and incomplete["gain_ms"] is False

        def plan(delay):
            arrival = f'(at {delay} "supply" (receive "EXTRA" "MCU" 2))' if project == "smt" else ""
            return f'(scenario (at 0 "lab" (samples {samples})) {arrival} (at 1 "replay" (restart)))'

        request = dict(req, scenario=plan(1000000), candidate=plan(0), calibrated=True)
        result = api("forecast", request)
        assert result["from_seq"] == before["seq"] and result["from_time_ms"] == before["time_ms"]
        assert not result["calibration"]["series"] and result["calibration"]["mae_ms"] is False
        for key in ("baseline", "candidate"):
            branch = result[key]
            assert branch["events"] == branch["seq"] - before["seq"] > 0
            assert branch["demand"] == [["OPEN", sku, quantity]]
            assert branch["fulfilled"] and not branch["open"], branch
            assert branch["serial"] == branch["added"] == quantity
        if project == "smt":
            assert result["gain_ms"] > 0
            assert result["gain_ms"] == result["baseline"]["elapsed_ms"] - result["candidate"]["elapsed_ms"]
        else:
            assert result["gain_ms"] == 0
        api("forecast", dict(req, candidate='(scenario (at 0 "bad" (report 0 1 0 0)))'), reject=True)
        assert live(api) == before, "a what-if transaction changed production"
        assert not api("runs")["runs"]
        print(project, result["baseline"]["elapsed_ms"], result["candidate"]["elapsed_ms"], quantity)

    with studio(directory, project) as api:
        assert live(api) == before
        assert api("forecast", request) == result
        assert live(api) == before


def pinned_forecast(directory):
    """An in-flight order and a hypothetical new order straddle a release."""
    lab = f'(at 0 "lab" (samples {SMT_SAMPLES}))'

    def predict(api, revision):
        result = api("forecast", dict(expected=revision, seq=head, scenario=f"(scenario {lab})",
                     candidate=f'(scenario {lab} (at 500000 "extra" (order "NEW" "CTRL-1" 1 10 1000000)))'))
        assert result["baseline"]["fulfilled"] and result["baseline"]["added"] == 1
        assert result["candidate"]["fulfilled"] and result["candidate"]["added"] == 2
        assert result["gain_ms"] is False  # different demand
        return result

    def approved(api, operation, **fields):
        change = dict(fields, wip="pin", author="工艺设计", note="验证在制锁版与推演")
        review = api("qualify", change)
        assert review["approval"] and review["pass"] and len(review["results"]) == 13, review
        result = api(operation, dict(change, reviewer="工艺复核", gate=review["id"]))
        assert result["revision"] == fields["expected"] + 1
        assert result["releases"][0]["evidence"]["qualification"]["id"] == review["id"]

    with studio(directory, "smt") as api:
        # Change only the SPI scoped to SMT-B. SMT-A's timed interventions
        # remain valid and both versions run the full SMT qualification suite.
        active = api("active")
        model = active["model"]
        recipe = next(r for r in model["recipes"] if r["id"] == "SMT-B")
        step = next(s for s in recipe["steps"] if s["id"] == "SPI")
        assert step["cycle"] == 2000
        step["cycle"] += 5000
        model["version"] += 1
        source = api("compile", dict(model=model))["source"]
        api("live", dict(revision=1, id="recipe", command=["activate", "SMT-B"]))
        api("live", dict(revision=1, id="old", command=["order", "OLD", "CTRL-1", 1, 10, 4102444800000]))
        before = live(api)
        head = before["seq"]
        initial = predict(api, 1)
        approved(api, "publish", expected=1, source=source, scenario=active["scenario"])
        revised = predict(api, 2)
        assert revised["baseline"] == initial["baseline"]
        assert revised["candidate"]["elapsed_ms"] - initial["candidate"]["elapsed_ms"] == 5000
        assert live(api)["events"] == before["events"]

    with studio(directory, "smt") as api:
        assert predict(api, 2) == revised
        approved(api, "rollback", expected=2, target=1)
        restored = predict(api, 3)
        for branch in ("baseline", "candidate"):
            assert restored[branch] == initial[branch]
        assert live(api)["events"] == before["events"]
        print("P17/P26 pinned SMT-B SPI:", initial["baseline"]["elapsed_ms"],
              initial["candidate"]["elapsed_ms"], revised["candidate"]["elapsed_ms"])


if __name__ == "__main__":
    with TemporaryDirectory() as root:
        test(root, "smt", "CTRL-1", 10, SMT_SAMPLES)
        test(root, "factory", "TA-001", 1,
             '"FirstOD" 30000 "um" "ShaftOD" 30000 "um" "BoreID" 30000 "um" '
             '"HoleDiameter" 10000 "um" "Torque" 100 "Nm"')
        print("P26 live WIP, isolated forecasts, missing samples, stale head, rollback on branch error and restart passed.")
    with TemporaryDirectory() as root:
        pinned_forecast(root)
