"""P19–22. Send model edits and business operations to a real Studio."""
from copy import deepcopy
from tempfile import TemporaryDirectory
from semantic_http import studio

with TemporaryDirectory() as directory:
    with studio(directory, "smt") as api:
        app = api("application")
        model = app["model"]
        assert app["version"] == 1 and not app["records"]
        entity, follow_up = model["entities"]
        def design(m, version=1, reject=False):
            return api("application", dict(operation="design", model=m, expected=version), reject)
        for patch in [
                lambda e: e["fields"].append(e["fields"][0]),
                lambda e: e["fields"][2].update(min=20000),
                lambda e: e["fields"][1].update(type="ref", ref="无此单据"),
                lambda e: e["fields"][1].update(type="ref", ref="整改记录"),
                lambda e: e["states"].append("不可达"),
                lambda e: e["actions"][0].update(to="待复核"),
                lambda e: e["actions"][1].update(op="eval"),
                lambda e: e["actions"][1].update(value="0")]:
            m = deepcopy(model)
            patch(m["entities"][0])
            design(m, reject=True)
        impossible = deepcopy(model)
        impossible["entities"][0]["actions"][1].update(value=10000)
        design(impossible, reject=True)
        # Extend the language, including a typed link to a real production order.
        entity["fields"][0]["required"] = True
        entity["fields"].append(dict(name="班次", type="enum", required=True, options=["白", "晚"]))
        assert design(model)["version"] == 2
        design(model, reject=True)
        print("P19 • relationship, range, reachability, typed guard and stale design checks passed")
        data = {"工单":"LINE", "批次":"LOT-1", "不合格数":1, "来源":"巡检", "班次":"白"}
        create = dict(operation="create", expected=2, entity="偏差复核单", id="N1", data=data, role="操作员", actor="W")
        api("application", create, reject=True)
        api("live", dict(id="open", revision=1, command=["order", "LINE", "CTRL-1", 1, 10, 4102444800000]))
        for values in [{"班次":"夜"}, {"不合格数":"1"}, {"不合格数":-1}, {"未定义":"x"}, {"批次":""}]:
            api("application", dict(create, data={**data, **values}), reject=True)
        item = api("application", create)["records"][0]
        assert item["production"] == 1 and [a["name"] for a in item["actions"]] == ["转异常"]
        api("application", create, reject=True)
        step = dict(operation="act", entity=create["entity"], id="N1", action="转异常",
                    revision=1, actor="Q", role="质检员", reason="巡检超差")
        for change in [dict(action="确认合格"), dict(role="操作员"), dict(actor="W"), dict(reason="")]:
            api("application", dict(step, **change), reject=True)
        entity["actions"][1]["name"] = "提交工程师"
        design(model, 2)
    with studio(directory, "smt") as api:
        assert api("application", step)["records"][0]["state"] == "待处置"
        api("application", step, reject=True)
        closed = api("application", dict(step, revision=2, action="关闭异常", role="质量主管", actor="QA"))
        assert closed["records"][0]["state"] == "已关闭" and not closed["records"][0]["actions"]
        assert [x["version"] for x in closed["history"]] == [2, 2, 2]
        record = api("application", dict(create, id="N2", expected=3))["records"][0]
        assert record["actions"][0]["name"] == "提交工程师"
        # A valid graph may have no exit for this particular record. Data
        # is immutable, so accepting it would strand the operator forever.
        gap = deepcopy(model)
        gap["entities"][0]["actions"][1]["value"] = 1
        design(gap, 3)
        api("application", dict(create, expected=4, id="gap"), reject=True)
        assert not any(e["id"] == "gap" for e in api("application")["history"])
        design(model, 4)
        print("P20 • independent review, exception handling and pinned workflow passed")
        link = dict(create, expected=5, entity="整改记录", id="D", role="质量主管",
                    data={"复核单":"N0", "措施":"纠正"})
        api("application", link, reject=True)
        link["data"]["复核单"] = "N1"
        assert api("application", link)["records"][0]["entity"] == "整改记录"
        print("P21 • production order, linked records, dynamic tasks, permissions and audit passed")
    with studio(directory, None) as api:
        copy = api("", dict(copy="smt",name="新产线"))["id"]
        app = api("/"+copy+"/application")
        assert app["version"] == 1 and app["model"] == model and not app["records"]
        assert api("/"+copy+"/live", {"query":"status"})["seq"] == 0
        derived = api("", dict(template="smt", name="模板派生"))["id"]
        w = api("/"+derived+"/workspace")
        assert w["status"]["serial"] == 12 and len(w["project"]["cases"]) == 13
        assert api("/"+derived+"/application")["model"] != model
        assert api("/"+derived+"/runs")["runs"] == []
        # Even when a package contains one edited scene, the installed
        # catalog supplies the complete release contract for a derivative.
        case = w["project"]["cases"][0]
        imported = api("", dict(name="移交产线", source=w["source"], cases=[case],
                                selected=case["id"], application=model, asset="smt"))["id"]
        assert api("/"+imported+"/application")["model"] == model
        payload = dict(expected=1, author="工艺", note="验收", source=w["source"], scenario=case["scenario"])
        qa = api("/"+imported+"/qualify", payload)
        assert qa["pass"] and qa["approval"] and len(qa["results"]) == 13
        print("P22 • derivative projects start with isolated ledgers and independent applications")
