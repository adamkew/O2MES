"""Mutation tests for corruption the formal reference corpus must reject."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
import check

ROOT=Path(__file__).resolve().parent


class ReferenceIntegrityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.units=check.read(ROOT/"contracts/units.json")["units"]
        cls.sources={s["id"] for s in check.read(ROOT/"sources.json")["sources"]}
        cls.data={}
        for row in check.read(ROOT/"catalog.json")["cases"]:
            cls.data[row["case_id"]]=[check.read(ROOT/row["path"]/(name+".json")) for name in ("engineering","inputs","expectations","coverage","platform-gaps")]

    def reject(self,code,mutate,fragment):
        data=copy.deepcopy(self.data[code]);mutate(*data)
        result=check.validate_case(*data,self.units,self.sources)
        self.assertEqual(result["status"],"FAIL")
        self.assertTrue(any(fragment in message for message in result["errors"]),result["errors"])

    def test_all_six_clean_baselines(self):
        for code,data in self.data.items():
            with self.subTest(case=code):
                report=check.validate_case(*data,self.units,self.sources)
                self.assertEqual(report["status"],"PASS",report["errors"])
                self.assertEqual(report["platform_execution"],"NOT_RUN")

    def test_broken_reference(self):
        self.reject("A",lambda e,i,o,c,g:i["deliveries"][0].update(item_ref="A-NO-SUCH-ITEM"),"broken reference")

    def test_duplicate_identity(self):
        self.reject("A",lambda e,i,o,c,g:e["objects"].append(copy.deepcopy(e["objects"][0])),"duplicate object")

    def test_wrong_delivery_unit(self):
        self.reject("F",lambda e,i,o,c,g:i["deliveries"][0].update(unit="mm"),"delivery unit mismatch")

    def test_zero_bom_quantity(self):
        self.reject("B",lambda e,i,o,c,g:next(x for x in e["relations"] if x["type"]=="mbom").update(quantity=0),"BOM quantity/per")

    def test_bom_cycle(self):
        def mutate(e,i,o,c,g):
            line=next(x for x in e["relations"] if x["type"]=="mbom")
            line["child_ref"]=line["parent_ref"]
        self.reject("D",mutate,"BOM cycle")

    def test_wrong_consumption_route(self):
        self.reject("A",lambda e,i,o,c,g:next(x for x in e["relations"] if x["type"]=="mbom").update(consume_step_ref="A-XI.cut"),"wrong parent route")

    def test_process_cycle(self):
        def mutate(e,i,o,c,g):
            step=next(x for x in e["objects"] if x["type"]=="process_step")
            step["predecessor_refs"]=[step["id"]]
        self.reject("C",mutate,"precedence cycle")

    def test_prefabricated_completed_order(self):
        self.reject("E",lambda e,i,o,c,g:i["initial_state"]["orders"].append({"id":"fake","completed":True}),"unclean initial state")

    def test_uncovered_constraint(self):
        def mutate(e,i,o,c,g):
            for scenario in i["scenarios"]:
                scenario["constraint_refs"]=[r for r in scenario["constraint_refs"] if r!="A-rule-selection"]
        self.reject("A",mutate,"uncovered constraint")

    def test_missing_oracle(self):
        self.reject("B",lambda e,i,o,c,g:o["scenarios"].pop(),"scenario/oracle coverage")

    def test_closed_gap_without_execution(self):
        self.reject("F",lambda e,i,o,c,g:g["findings"][0].update(disposition="silently-drop-requirement"),"gap requirement weakened")

    def test_wrong_independent_bom_expectation(self):
        self.reject("D",lambda e,i,o,c,g:o["baseline"]["net_material_quantities"].update({"D-BR1":8}),"independent net material")

    def test_wrong_math_oracle(self):
        def mutate(e,i,o,c,g):
            next(x for x in o["scenarios"] if x["scenario_id"]=="A-S01")["arithmetic"]["screening_um"][0]=17
        self.reject("A",mutate,"independent arithmetic mismatch")

    def test_correct_arithmetic_wrong_runtime_assertion(self):
        def mutate(e,i,o,c,g):
            scenario=next(s for s in o["scenarios"] if s["scenario_id"]=="D-S09")
            next(a for a in scenario["assertions"] if a["path"]=="adjustment.feasible_stack_count")["expected"]=5
        self.reject("D",mutate,"oracle arithmetic/assertion inconsistency")

    def test_wrong_network(self):
        def mutate(e,i,o,c,g):
            network=next(x for x in e["objects"] if x["id"]=="C-net-C-L")
            network["wires"][2]["b"]="J3:02"
        self.reject("C",mutate,"wire connections disagree")

    def test_incompatible_cavity_terminal(self):
        def mutate(e,i,o,c,g):
            next(x for x in e["objects"] if x["id"]=="C-net-C-L")["wires"][0]["terminal_a_ref"]="C-T4"
        self.reject("C",mutate,"terminal incompatible")

    def test_wrong_document_format(self):
        self.reject("A",lambda e,i,o,c,g:i.update(format="another-language/99"),"wrong input format")

    def test_missing_variant_inputs(self):
        self.reject("E",lambda e,i,o,c,g:i["variant_profiles"].pop(),"all product variants need")

    def test_variant_purchase_imbalance(self):
        def mutate(e,i,o,c,g):i["variant_profiles"][1]["deliveries"][0]["quantity"]+=1
        self.reject("F",mutate,"variant delivery balance mismatch")

    def test_missing_component_placement(self):
        def mutate(e,i,o,c,g):
            next(x for x in e["objects"] if x["type"]=="placement_definition")["placements"].pop()
        self.reject("B",mutate,"placement count differs")

    def test_bad_mass_balance(self):
        def mutate(e,i,o,c,g):
            next(x for x in i["process_inputs"] if x["kind"]=="scale-observations")["sample_g"]=101
        self.reject("F",mutate,"coating baseline mass")

    def test_omitted_destructive_sample_supply(self):
        self.reject("C",lambda e,i,o,c,g:i["auxiliary_materials"].pop(),"independent auxiliary materials")

    def test_prepassed_expectation(self):
        self.reject("E",lambda e,i,o,c,g:o["scenarios"][0].update(status="PASS"),"oracle pretends execution passed")

    def test_expired_qualification_interval(self):
        def mutate(e,i,o,c,g):
            next(x for x in e["objects"] if x["type"]=="qualification").update(valid_from_s=100,valid_until_s=100)
        self.reject("A",mutate,"empty qualification window")

    def test_external_supplier_not_a_local_machine(self):
        def mutate(e,i,o,c,g):
            next(x for x in e["objects"] if x["type"]=="process_step" and x["kind"]=="external")["resource_requirements"]=[
                {"quantity":1,"capability_ref":"D-cap-shipping","eligible_resource_refs":["D-shipping"]}]
        self.reject("D",mutate,"external supplier occupies local machine")

    def test_incorrect_test_vin_format(self):
        def mutate(e,i,o,c,g):
            next(x for x in i["scenarios"] if x["id"]=="E-S02")["inputs"]["requests"][0]["test_vin"]+="0"
        self.reject("E",mutate,"test VIN")

    def test_duplicate_json_keys(self):
        with self.assertRaisesRegex(ValueError,"duplicate JSON key"):
            json.loads('{"quantity":1,"quantity":2}',object_pairs_hook=check.unique_pairs)

    def test_json_nonfinite_value(self):
        with tempfile.TemporaryDirectory(prefix="o2mes-bad-json-") as directory:
            path=Path(directory)/"bad.json";path.write_text('{"quantity":NaN}',encoding="utf-8")
            with self.assertRaisesRegex(ValueError,"nonfinite number"):check.read(path)


if __name__=="__main__":unittest.main()
