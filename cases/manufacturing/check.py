#!/usr/bin/env python3
"""Validate reference data, not MES behavior. Standard library only."""
import argparse
from collections import Counter, defaultdict
from fractions import Fraction
import hashlib
import itertools
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parent


def unique_pairs(pairs):
    result={}
    for key,value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key: "+key)
        result[key]=value
    return result


def read(path):
    return json.loads(path.read_text(encoding="utf-8"),object_pairs_hook=unique_pairs,
                      parse_constant=lambda value: (_ for _ in ()).throw(ValueError("nonfinite number: "+value)))


def references(value, path=""):
    if isinstance(value,dict):
        for key,child in value.items():
            where=path+"/"+key
            if key.endswith("_ref") and child is not None:
                yield where,child
            elif key.endswith("_refs"):
                if not isinstance(child,list):
                    yield where,"INVALID_REFERENCE_LIST"
                else:
                    for ref in child:yield where,ref
            else:
                yield from references(child,where)
    elif isinstance(value,list):
        for i,child in enumerate(value):yield from references(child,path+"/"+str(i))


def cycle_nodes(graph):
    active,done,bad=set(),set(),set()
    def visit(node):
        if node in active:
            bad.add(node)
            return
        if node in done:return
        active.add(node)
        for child in graph.get(node,[]):visit(child)
        active.remove(node)
        done.add(node)
    for node in list(graph):visit(node)
    return bad


def expand_bom(index, lines, item, quantity):
    by_parent=defaultdict(list)
    for line in lines:by_parent[line["parent_ref"]].append(line)
    totals=defaultdict(Fraction)
    def visit(uid,n,path):
        if uid in path:raise ValueError("BOM cycle")
        item=index[uid]
        if item["kind"]=="buy":
            totals[uid]+=n
            return
        for line in by_parent[uid]:
            visit(line["child_ref"],n*Fraction(line["quantity"],line["per"]),path|{uid})
    visit(item,Fraction(quantity),set())
    return dict(totals)


def connected_pairs(edges, external=None):
    graph=defaultdict(set)
    for a,b in edges:
        graph[a].add(b);graph[b].add(a)
    seen=set();pairs=set()
    for start in graph:
        if start in seen:continue
        stack=[start];group=set()
        while stack:
            node=stack.pop()
            if node in group:continue
            group.add(node);stack.extend(graph[node]-group)
        seen|=group
        if external is not None:group &= set(external)
        pairs|={tuple(sorted(pair)) for pair in itertools.combinations(group,2)}
    return pairs


def numeric_results(code,index,scenarios,lines):
    s={row["id"].split("-",1)[1]:row["inputs"] for row in scenarios}
    r={}
    if code=="A":
        x=s["S01"];values=[x["outer_um"]-x["inner_um"]-2*b["diameter_um"] for b in x["balls"]]
        r["S01"]={"screening_um":values,"feasible_groups":[b["id"] for b,v in zip(x["balls"],values) if x["window_um"][0]<=v<=x["window_um"][1]]}
        x=s["S03"];r["S03"]={"corrected_screening_um":x["corrected_outer_um"]-x["inner_um"]-2*x["ball_um"]}
        x=s["S04"];lo,hi=index[x["product_ref"]]["clearance_window_um"];r["S04"]={"actual_in_window":lo<=x["actual_clearance_um"]<=hi}
        x=s["S05"];r["S05"]={"allowance_deficit_um":x["required_removal_um"]-x["remaining_allowance_um"]}
        x=s["S06"];r["S06"]={"input_quantity":sum(m["qty"] for m in x["members"]),"output_quantity":sum(x["requested_split_quantities"])}
        x=s["S07"];affected={o["piece"] for o in x["observations"] if o["gauge"]==x["affected_gauge"]}
        r["S07"]={"suspect_products":[a["product"] for a in x["assembly_observations"] if a["outer"] in affected]}
        x=s["S09"];vals=x["values_um"];cl=x["control_limits_um"];sl=x["spec_limits_um"]
        run=longest=0;previous=None
        for value in vals:
            side=(value>x["center_um"])-(value<x["center_um"])
            run=run+1 if side and side==previous else 1 if side else 0
            longest=max(longest,run);previous=side
        r["S09"]={"points_outside_spec":sum(not sl[0]<=v<=sl[1] for v in vals),"points_outside_control_limits":sum(not cl[0]<=v<=cl[1] for v in vals),"same_side_run":longest}
        x=s["S10"];total=sum(x["member_quantities"]);r["S10"]={"total_quantity":total,"capacity_exceeded":total>x["capacity"],"compatible":len(set(x["quench_media"]))==1}
        r["S11"]={"screening_um":[x["outer_um"]-x["inner_um"]-2*x["ball_um"] for x in s["S11"]["requests"]]}
    elif code=="B":
        x=s["S03"];initial=x["panels"]*x["positions_each"];bad=len({(d["panel"],d["position"]) for d in x["aoi_defects"] if d["defect_count"]})
        extra=x["extra_panels"]*x["positions_each"];extra_bad=sum(d>0 for d in x["extra_panel_defect_counts"])
        good=initial+extra-bad-extra_bad
        r["S03"]={"initial_positions":initial,"initial_good":initial-bad,"shortage":max(0,x["demand"]-initial+bad),"total_positions":initial+extra,"total_good":good,"scrapped_positions":bad+extra_bad,"surplus_good":good-x["demand"]}
        r["S03"]["additional_board_materials"]={row["item_ref"]:row["quantity"] for row in x["supplemental_delivery_intents"]}
        x=s["S06"];lo,hi=x["limits_mV"];r["S06"]={"first_pass_numerator":int(lo<=x["attempt_values_mV"][0]<=hi),"first_pass_denominator":x["tested_boards"],"final_good":int(lo<=x["attempt_values_mV"][-1]<=hi)}
        x=s["S09"];total=sum(b-a for a,b in x["open_intervals_s"]);r["S09"]={"exposure_s":total,"excess_s":max(0,total-x["limit_s"])}
    elif code=="C":
        x=s["S02"];counts=Counter(a["cavity"] for a in x["assignments"]);r["S02"]={"duplicate_cavity_count":sum(n>1 for n in counts.values())}
        for key in ("S03","S04"):
            x=s[key];network=index[x["network_ref"]]
            external=[endpoint for group in network["expected_nets"] for endpoint in group]
            wanted={tuple(sorted(pair)) for group in network["expected_nets"] for pair in itertools.combinations(group,2)}
            edges=x["observed_pairs"] if key=="S03" else [[w["a"],w["b"]] for w in network["wires"]]+[x["added_connection"]]
            actual=connected_pairs(edges,external)
            r[key]={"missing_pairs":len(wanted-actual),"unexpected_pairs":len(actual-wanted)} if key=="S03" else {"cross_net_pairs":len(actual-wanted)}
        r["S06"]={"sample_wire_mm":s["S06"]["sample_length_mm"]}
        left=index["C-net-C-L"];option=index["C-net-C-P"]
        r["S07"]={"C_L_segments":len(left["wires"]),"C_P_segments":len(option["wires"]),"C_P_nets":len(option["expected_nets"]),"C_P_external_terminals":sum(len(x) for x in option["expected_nets"])}
    elif code=="D":
        x=s["S01"];net=expand_bom(index,lines,x["product_ref"],x["quantity"])
        r["S01"]={"bearing_quantity":sum(net[k] for k in ("D-BR1","D-BR2","D-BR3")),"oil_g":net["D-oil"],"self_made_axis_sets":x["quantity"]*3}
        for key in ("S02","S04"):
            x=s[key];raw=[value for receipt in x["incoming_raw_defect_counts"] for value in receipt]
            released=sum(value==0 for value in raw);held=sum(value>0 for value in raw)
            r[key]={"outside":x["sent_request_quantity"]-sum(x["physical_returns"]),"released":released,"held":held}
            if key=="S02":r[key]["max_assemblies"]=released
        # A finite arithmetic fixture for independent receipt totals, not an MES state transition engine.
        x=s["S03"];seen=set();effect=0;rejected=[]
        for receipt in x["receipts"]:
            if receipt["id"] in seen:continue
            seen.add(receipt["id"])
            if effect+receipt["quantity"]>x["sent"]:rejected.append(receipt["id"])
            else:effect+=receipt["quantity"]
        r["S03"]={"effect_quantity":effect,"outside":x["sent"]-effect,"rejected_receipt_ids":rejected}
        x=s["S06"];ratio=Fraction(1)
        for driving,driven in x["tooth_pairs"]:ratio*=Fraction(driven,driving)
        r["S06"]={"ratio_numerator":ratio.numerator,"ratio_denominator":ratio.denominator,"wrong_hand_pairs":sum(a==b for a,b in x["helix_pairs"])}
        x=s["S09"];valid=[]
        for counts in itertools.product(range(x["max_count"]+1),repeat=3):
            if sum(counts)>x["max_count"]:continue
            residual=x["measured_endplay_um"]-sum(a*b for a,b in zip(counts,x["candidate_shims_um"]))
            if x["target_um"][0]<=residual<=x["target_um"][1]:valid.append(list(counts))
        r["S09"]={"feasible_stacks_50_100_200":valid,"feasible_stack_count":len(valid)}
    elif code=="E":
        x=s["S01"];r["S01"]={"capacity":x["buffer_capacity"],"waiting":max(0,len(x["simultaneous_body_arrivals"])-len(x["departure_requests"])-x["buffer_capacity"])}
        x=s["S04"];vals=x["point_values_mNm"];r["S04"]={"average_mNm":Fraction(sum(vals),len(vals)),"failed_points":sum(not x["lower"]<=v<=x["upper"] for v in vals),"point_count":len(vals)}
        x=s["S06"];r["S06"]={"arrived":x["arrived_quantity"],"consumed":sum(a.get("quantity",0) for a in x["consumption_requests"])}
        x=s["S07"];short=index[x["pack_ref"]]["module_count"]-x["available_modules"];r["S07"]={"module_shortage":short,"cell_shortage":short*x["cells_per_module"]}
        modules=cells=0
        for demand in s["S09"]["demands"]:
            modules+=index[demand["product_ref"]]["battery_modules"]*demand["quantity"]
            cells+=expand_bom(index,lines,demand["product_ref"],demand["quantity"])["E-cell"]
        r["S09"]={"modules":modules,"cells":cells}
    elif code=="F":
        x=s["S01"];dev=abs(x["actual_resin_g"]-x["planned_resin_g"]);r["S01"]={"dose_deviation_g":dev,"excess_over_tolerance_g":dev-x["allowed_weighing_deviation_g"]}
        x=s["S02"];total=x["initial_doses_g"]+x["additional_water_g"];out=sum(x[k] for k in ("packaged_g","sample_g","filter_retained_g","spill_g","remaining_g"));fraction=Fraction(x["packaged_g"],total)
        r["S02"]={"actual_input_g":total,"accounted_output_g":out,"difference_g":total-out,"yield_fraction":[fraction.numerator,fraction.denominator]}
        x=s["S04"];total=sum(a["mass_g"] for a in x["sources"]);r["S04"]={"split_source_masses_g":[[Fraction(m*a["mass_g"],total) for a in x["sources"]] for m in x["split_masses_g"]],"total_g":sum(x["split_masses_g"])}
        x=s["S07"];available=x["actual_input_g"]-x["sample_g"]-x["all_other_outputs_g"];r["S07"]={"overstatement_g":x["reported_packaged_g"]-available,"maximum_full_5kg_cans":available//5000,"remaining_after_full_cans_g":available%5000}
        x=s["S08"];mass=Fraction(x["actual_volume_mL"]*x["measured_density_mg_per_mL"],1000);r["S08"]={"correct_mass_g":mass,"reported_shortfall_g":mass-x["reported_mass_g"]}
        x=s["S09"];total=sum(x["batch_requests_g"]);r["S09"]={"requested_g":total,"excess_g":total-x["vessel_capacity_g"]}
    return r


def validate_case(engineering,inputs,oracle,coverage,gaps,units,source_ids):
    errors=[];checks=0
    code=engineering.get("case_id","?")
    def require(condition,message):
        nonlocal checks
        checks+=1
        if not condition:errors.append(code+": "+message)
    objects=engineering["objects"];relations=engineering["relations"];rules=engineering["constraints"]
    require(engineering.get("format")=="o2mes-manufacturing-reference/1","wrong engineering format")
    require(inputs.get("format")=="o2mes-reference-inputs/1","wrong input format")
    require(oracle.get("format")=="o2mes-independent-oracles/1","wrong oracle format")
    records=objects+relations+rules
    ids=[r["id"] for r in records];index={r["id"]:r for r in records}
    require(len(ids)==len(set(ids)),"duplicate object/relation/constraint ID")
    require(all(uid.startswith(code+"-") for uid in ids),"foreign namespace ID")
    require(all(s in source_ids for s in engineering["source_ids"]),"unknown public source")
    require(engineering["provenance"]["runtime_facts_included"] is False,"engineering contains runtime facts")
    for document in (engineering,inputs,coverage,gaps):
        for where,ref in references(document):
            require(isinstance(ref,str) and ref in index,"broken reference "+where+" -> "+str(ref))
    for doc in (inputs,oracle,coverage,gaps):require(doc["case_id"]==code,"case identity mismatch")
    state=inputs["initial_state"]
    require(state==dict(time_s=0,inventory=[],wip=[],orders=[],reservations=[],manufacturing_events=[]),"unclean initial state")
    require(inputs["device_sources"]["mode"]=="synthetic-observations-on-request","invalid observation source mode")
    require(set(inputs["device_sources"]["prohibits"])=={"inject-dispatch","inject-consumption","inject-release","inject-manufacturing-events"},"manufacturing event injection permitted")
    lines=[r for r in relations if r["type"]=="mbom"]
    graph=defaultdict(list)
    for line in lines:
        parent=index.get(line["parent_ref"],{});child=index.get(line["child_ref"],{});step=index.get(line["consume_step_ref"],{})
        require(parent.get("type")==child.get("type")=="item","BOM endpoint is not an item")
        require(type(line["quantity"]) is int and line["quantity"]>0 and type(line["per"]) is int and line["per"]>0,"nonpositive or noninteger BOM quantity/per")
        require(line["unit"]==child.get("unit"),"BOM unit mismatch: "+line["id"])
        require(step.get("type")=="process_step","BOM consuming step is not a process step")
        route=index.get(step.get("route_ref"),{})
        require(route.get("output_item_ref")==line["parent_ref"],"BOM consumption attached to wrong parent route")
        require(line["id"] in step.get("material_line_refs",[]),"BOM missing reciprocal step binding")
        graph[line["parent_ref"]].append(line["child_ref"])
    cycles=cycle_nodes(graph);require(not cycles,"BOM cycle: "+str(sorted(cycles)))
    for relation in relations:
        if relation["type"]=="ebom":
            target=index.get(relation["mbom_line_ref"],{})
            require(target.get("type")=="mbom" and target.get("purpose")=="component","EBOM/MBOM mapping invalid")
            for key in ("parent_ref","child_ref","quantity","per","unit"):require(relation[key]==target.get(key),"EBOM/MBOM value mismatch")
    for kind in ("process_step","business_step"):
        steps=[o for o in objects if o["type"]==kind];dependency={s["id"]:s["predecessor_refs"] for s in steps}
        require(not cycle_nodes(dependency),kind+" precedence cycle")
        owner="route_ref" if kind=="process_step" else "workflow_ref"
        for step in steps:
            for predecessor in step["predecessor_refs"]:
                previous=index.get(predecessor,{})
                require(previous.get("type")==kind and previous.get(owner)==step[owner],"precedence crosses type or route/workflow")
            require(index.get(step["role_ref"],{}).get("type")=="role","step lacks actual role definition")
    for obj in objects:
        kind=obj["type"]
        require(obj.get("revision",0)>0 and bool(obj.get("provenance")),"missing revision or provenance")
        if kind=="item":
            require(obj["unit"] in units,"unknown item unit")
            if obj["kind"]!="buy":
                routes=[r for r in objects if r["type"]=="route" and r["output_item_ref"]==obj["id"]]
                require(len(routes)==1,"made item must have exactly one declared route: "+obj["id"])
                require(bool(graph.get(obj["id"])),"made item missing input materials: "+obj["id"])
        elif kind=="route":
            require(obj["output_quantity"]>0 and obj["output_unit"]==index.get(obj["output_item_ref"],{}).get("unit"),"invalid route output")
            require(any(o["type"]=="process_step" and o["route_ref"]==obj["id"] for o in objects),"empty route")
        elif kind=="process_step":
            require(index.get(obj["instruction_ref"],{}).get("type")=="instruction","missing instruction")
            require(index.get(obj["program_ref"],{}).get("type")=="process_program","missing controlled program")
            require(obj["timing"]["cycle_s"]>0 and obj["timing"]["setup_s"]>=0,"invalid operation time")
            require(bool(obj["resource_requirements"]) or obj["kind"]=="external","unassigned local process step")
            if obj["kind"]=="external":require(not obj["resource_requirements"] and "external_party_ref" in obj,"external supplier occupies local machine")
            for group in obj["resource_requirements"]:
                require(group["quantity"]>0 and bool(group["eligible_resource_refs"]),"empty capability/resource requirement")
                for resource in group["eligible_resource_refs"]:
                    require(group["capability_ref"] in index.get(resource,{}).get("capability_refs",[]),"eligible resource lacks capability")
            if obj["kind"] in ("inspect","test"):require(bool(obj["quality_refs"]),"inspection without evidence characteristic")
        elif kind=="quality_characteristic":
            require(obj["unit"] in units,"unknown quality unit")
            require(obj["lower"]<=obj["upper"] and obj["sample_count"]>0,"invalid quality limits/sample count")
            require(index.get(obj["gauge_ref"],{}).get("kind")=="gauge","quality instrument is not a gauge")
            require(obj["id"] in index.get(obj["step_ref"],{}).get("quality_refs",[]),"quality missing reciprocal step binding")
        elif kind=="resource":
            require(obj["capacity"]>0,"resource capacity not positive")
            require(index.get(obj["place_ref"],{}).get("type")=="place","resource location is not a place")
        elif kind=="calendar":
            require(obj["period_s"]>0 and all(0<=a<b<=obj["period_s"] for a,b in obj["intervals_s"]),"invalid calendar intervals")
            require(all(a[1]<=b[0] for a,b in zip(obj["intervals_s"],obj["intervals_s"][1:])),"overlapping calendar intervals")
        elif kind=="qualification":require(obj["valid_from_s"]<obj["valid_until_s"],"empty qualification window")
    deliveries=inputs["deliveries"];delivered=defaultdict(Fraction)
    require(len({d["id"] for d in deliveries})==len(deliveries),"duplicate delivery ID")
    for d in deliveries:
        require(type(d["quantity"]) is int and d["quantity"]>0,"nonpositive/noninteger delivery quantity")
        require(d["unit"]==index.get(d["item_ref"],{}).get("unit"),"delivery unit mismatch")
        require(index.get(d["item_ref"],{}).get("kind")=="buy","baseline delivers made/finished product")
        require(d["receipt_intent"]=="receive-as-quarantine","preapproved incoming material")
        require(d["source_package"]["quantity"]==d["quantity"] and d["source_package"]["unit"]==d["unit"],"incoming package quantity/unit mismatch")
        if "material_grade" in index.get(d["item_ref"],{}):require(bool(d.get("material_heat")),"raw steel missing material heat")
        delivered[d["item_ref"]]+=d["quantity"]
    extra=defaultdict(Fraction)
    for row in inputs["auxiliary_materials"]:
        require(type(row["quantity"]) is int and row["quantity"]>0,"invalid auxiliary quantity")
        require(row["unit"]==index.get(row["item_ref"],{}).get("unit"),"auxiliary unit mismatch")
        extra[row["item_ref"]]+=row["quantity"]
    expected=oracle["baseline"]
    require(sum(o["type"]=="item" and o.get("kind")=="finish" for o in objects)==expected["variant_count"],"independent product variant count mismatch")
    require(dict(extra)==expected["auxiliary_material_quantities"],"independent auxiliary materials mismatch")
    require(len(inputs["demands"])==1,"baseline needs one explicit main demand")
    demand=inputs["demands"][0]
    require(demand["product_ref"]==expected["product_id"] and demand["quantity"]==expected["quantity"],"baseline demand differs from independent oracle")
    require(type(demand["quantity"]) is int and demand["quantity"]>0 and 0<=demand["earliest_s"]<demand["due_s"],"invalid demand quantity or time window")
    if not cycles and all(line["per"]>0 for line in lines):
        try:
            net=expand_bom(index,lines,demand["product_ref"],demand["quantity"])
            require(net==expected["net_material_quantities"],"independent net material quantities mismatch")
            procurement=defaultdict(Fraction,net)
            for uid,n in extra.items():procurement[uid]+=n
            require(dict(delivered)==dict(procurement),"baseline delivery does not close net plus auxiliary material requirements")
        except (KeyError,ValueError,ZeroDivisionError) as error:require(False,"BOM expansion failed: "+str(error))
    quality_ids={o["id"] for o in objects if o["type"]=="quality_characteristic"}
    require({s["characteristic_ref"] for s in inputs["measurement_sources"]}==quality_ids,"measurement sources do not cover quality specifications")
    for sample in inputs["measurement_sources"]:
        qc=index.get(sample["characteristic_ref"],{})
        require(sample["unit"]==qc.get("unit") and sample["gauge_ref"]==qc.get("gauge_ref") and sample["step_ref"]==qc.get("step_ref"),"measurement binding mismatch")
        require(all(type(v) is int for v in sample["values"]),"raw measurement must use declared integer scale")
    variants=inputs.get("variant_profiles",[])
    variant_expected={v["product_id"]:v for v in oracle.get("variant_baselines",[])}
    finished={o["id"] for o in objects if o["type"]=="item" and o["kind"]=="finish"}
    require({v["demand"]["product_ref"] for v in variants}==finished==set(variant_expected),"all product variants need independent input profiles and oracles")
    require(len({v["id"] for v in variants})==len(variants)==len(finished),"duplicate/missing variant profile")
    for profile in variants:
        product=profile["demand"]["product_ref"];expected_variant=variant_expected.get(product,{})
        require(profile["initial_state"]==state and profile["execution_status"]=="not-run","unclean or prepassed variant profile")
        require(profile["demand"]["quantity"]==expected_variant.get("quantity"),"variant demand differs from independent oracle")
        variant_extra=defaultdict(Fraction);variant_delivered=defaultdict(Fraction)
        for row in profile["auxiliary_materials"]:
            variant_extra[row["item_ref"]]+=row["quantity"]
            require(row["quantity"]>0 and row["unit"]==index.get(row["item_ref"],{}).get("unit"),"variant auxiliary quantity/unit invalid")
        require(dict(variant_extra)==expected_variant.get("auxiliary_material_quantities"),"independent variant auxiliary materials mismatch: "+product)
        for delivery in profile["deliveries"]:
            require(type(delivery["quantity"]) is int and delivery["quantity"]>0,"variant noninteger/nonpositive delivery")
            require(delivery["unit"]==index.get(delivery["item_ref"],{}).get("unit") and delivery["receipt_intent"]=="receive-as-quarantine","variant delivery unit or disposition invalid")
            variant_delivered[delivery["item_ref"]]+=delivery["quantity"]
        if not cycles:
            try:
                variant_net=expand_bom(index,lines,product,profile["demand"]["quantity"])
                require(variant_net==expected_variant.get("net_material_quantities"),"independent variant net material mismatch: "+product)
                total=defaultdict(Fraction,variant_net)
                for uid,quantity in variant_extra.items():total[uid]+=quantity
                require(dict(total)==dict(variant_delivered),"variant delivery balance mismatch: "+product)
            except (KeyError,ValueError,ZeroDivisionError) as error:require(False,"variant BOM invalid: "+str(error))
    scenarios=inputs["scenarios"];scenario_ids={s["id"] for s in scenarios};expected_scenarios=oracle["scenarios"]
    require(len(scenario_ids)==len(scenarios),"duplicate scenario ID")
    require({s["scenario_id"] for s in expected_scenarios}==scenario_ids,"scenario/oracle coverage mismatch")
    require(len({s["id"] for s in expected_scenarios})==len(expected_scenarios),"duplicate oracle ID")
    oracle_by_id={s["id"]:s for s in expected_scenarios};assertions=[]
    for s in scenarios:
        require(s["execution_status"]=="not-run","input includes fabricated execution status")
        require(s["oracle_id"] in oracle_by_id,"missing independent oracle")
        require(bool(s["constraint_refs"]),"scenario without requirement")
        require(s["baseline"]=="clean" and s["staging_contract"]["start"]=="empty-initial-state","scenario bypasses clean setup")
        for delivery in s["inputs"].get("supplemental_delivery_intents",[]):
            require(delivery["quantity"]>0 and delivery["unit"]==index.get(delivery["item_ref"],{}).get("unit"),"scenario supplemental quantity/unit invalid")
            require(delivery["receipt_intent"]=="receive-as-quarantine","scenario supplemental material preapproved")
    for o in expected_scenarios:
        require(o["status"]=="not-executed","oracle pretends execution passed")
        require(bool(o["assertions"]),"empty acceptance oracle")
        for a in o["assertions"]:
            assertions.append(a["id"])
            require(a["operator"] in ("eq","gte") and a["evidence_required"] is True and "expected" in a,"unsupported or evidence-free assertion")
    require(len(assertions)==len(set(assertions)),"duplicate assertion ID")
    require({r["constraint_id"] for r in coverage["requirements"]}=={r["id"] for r in rules},"constraint coverage mismatch")
    for row in coverage["requirements"]:
        actual={s["id"] for s in scenarios if row["constraint_id"] in s["constraint_refs"]}
        require(bool(actual) and set(row["scenario_ids"])==actual,"uncovered constraint or stale coverage matrix")
        require(row["runtime_acceptance"]=="not-executed","coverage pretends execution passed")
    require(gaps["adapter_status"]=="not-implemented" and bool(gaps["findings"]),"missing or silently closed platform gap")
    for gap in gaps["findings"]:
        require(gap["disposition"]=="retain-requirement" and gap["execution"]=="not-run","gap requirement weakened")
        require(bool(gap["missing"]) and bool(gap["evidence"]),"gap lacks missing semantics/evidence pointers")
    # Domain graph consistency is independent of arithmetic fixture expectations.
    for obj in objects:
        if obj["type"]=="connection_network":
            endpoints=[p for w in obj["wires"] for p in (w["a"],w["b"]) if p not in obj["junctions"]]
            require(len(endpoints)==len(set(endpoints)),"connection network duplicate non-junction cavity")
            actual=connected_pairs([(w["a"],w["b"]) for w in obj["wires"]],endpoints)
            wanted={tuple(sorted(pair)) for net in obj["expected_nets"] for pair in itertools.combinations(net,2)}
            require(actual==wanted,"wire connections disagree with declared nets")
            for wire in obj["wires"]:
                segment=index[wire["segment_ref"]]
                require(segment["cut_length_mm"]==wire["length_mm"],"wire length differs from segment drawing")
                for side,terminal_key in (("a","terminal_a_ref"),("b","terminal_b_ref")):
                    endpoint=wire[side]
                    if endpoint in obj["junctions"]:
                        require(wire[terminal_key] is None,"junction end has undeclared connector terminal")
                        continue
                    connector,cavity=endpoint.split(":")
                    definition=index.get(code+"-connector-"+connector,{})
                    positions=[p for p in definition.get("cavities",[]) if p["cavity"]==cavity]
                    require(len(positions)==1 and wire[terminal_key] in positions[0]["allowed_terminal_refs"],"wire terminal incompatible with connector cavity")
        elif obj["type"]=="placement_definition":
            placements=obj["placements"]
            require(len({p["designator"] for p in placements})==len(placements),"duplicate PCB designator")
            require(len({(p["side"],p["x_mm"],p["y_mm"]) for p in placements})==len(placements),"overlapping PCB placement coordinates")
            counts=Counter(p["item_ref"] for p in placements)
            bom_counts=Counter()
            for line in lines:
                if line["parent_ref"]==obj["board_item_ref"] and line["purpose"]=="component":bom_counts[line["child_ref"]]+=Fraction(line["quantity"],line["per"])
            require(counts==bom_counts,"PCB placement count differs from board component BOM")
        elif obj["type"]=="formula":require(sum(x["mass_g"] for x in obj["ingredients"])==obj["nominal_output_g"],"formula nominal mass does not close")
        elif obj["type"]=="transformation_account":require(obj["input_mass_g"]==obj["nominal_output_mass_g"]+obj["nominal_trim_scrap_g"],"stamping mass account does not close")
    arithmetic_count=0
    try:
        results=numeric_results(code,index,scenarios,lines)
        for o in expected_scenarios:
            if o["arithmetic"]:
                sid=o["scenario_id"].split("-",1)[1]
                require(o["arithmetic"]==results.get(sid),"independent arithmetic mismatch: "+o["scenario_id"])
                arithmetic_count+=1
    except (KeyError,ValueError,ZeroDivisionError,TypeError) as error:require(False,"arithmetic fixture invalid: "+str(error))
    if code=="F":
        mass=next(x for x in inputs["process_inputs"] if x["kind"]=="scale-observations")
        require(sum(mass["filled_net_weights_g"])+mass["sample_g"]+mass["filter_retained_g"]+mass["documented_spill_g"]+mass["remaining_bulk_g"]==101000,"coating baseline mass does not close")
        require(extra.get("F-water")==1000 and mass["spent_cleaner_g"]==extra.get("F-clean-water"),"coating process/cleaning extras disagree")
    if code=="E":
        vin_scenario=next(s for s in scenarios if s["id"]=="E-S02")
        for assignment in vin_scenario["inputs"]["requests"]:
            vin=assignment["test_vin"]
            require(len(vin)==17 and vin.isalnum() and not set(vin)&set("IOQ"),"test VIN does not satisfy declared fixture format")
    # Duplicate expected values must agree: an arithmetic fixture is not allowed
    # to say six solutions while the future runtime assertion says five.
    observation_links={
        "B-S03":{"initial_good":"panel.good_before_replenishment","total_good":"panel.good_after_replenishment","surplus_good":"inventory.surplus_good_boards"},
        "C-S03":{"missing_pairs":"network.missing_required_pairs","unexpected_pairs":"network.unexpected_pairs"},
        "C-S04":{"cross_net_pairs":"network.cross_net_conducting_pairs"},
        "D-S09":{"feasible_stack_count":"adjustment.feasible_stack_count"},
        "E-S04":{"failed_points":"torque.failed_point_count"},
        "E-S09":{"modules":"demand.module_quantity","cells":"demand.cell_quantity"},
        "F-S02":{"actual_input_g":"yield.actual_input_g","difference_g":"mass.reconciliation_difference_g"},
        "F-S08":{"correct_mass_g":"mass.correct_conversion_g"},
    }
    for expected_scenario in expected_scenarios:
        for field,path in observation_links.get(expected_scenario["scenario_id"],{}).items():
            claims=[a for a in expected_scenario["assertions"] if a["path"]==path and a["operator"]=="eq"]
            require(len(claims)==1 and claims[0]["expected"]==expected_scenario["arithmetic"][field],"oracle arithmetic/assertion inconsistency: "+path)
    return {"case_id":code,"status":"PASS" if not errors else "FAIL","checks":checks,"errors":errors,
            "objects":len(objects),"relations":len(relations),"constraints":len(rules),"scenarios":len(scenarios),
            "assertions":len(assertions),"variant_profiles":len(variants),"independent_arithmetic_fixtures":arithmetic_count,"platform_execution":"NOT_RUN"}


def validate_package(root,integrity=True):
    errors=[]
    catalog=read(root/"catalog.json")
    units=read(root/"contracts/units.json")["units"]
    source_ids={s["id"] for s in read(root/"sources.json")["sources"]}
    results=[];object_ids={};scenario_ids={}
    for row in catalog["cases"]:
        case_path=(root/row["path"]).resolve()
        if not case_path.is_relative_to(root.resolve()):raise ValueError("catalog path escapes package")
        docs=[read(case_path/(name+".json")) for name in ("engineering","inputs","expectations","coverage","platform-gaps")]
        object_ids[row["case_id"]]={x["id"] for group in ("objects","relations","constraints") for x in docs[0][group]}
        scenario_ids[row["case_id"]]={s["id"] for s in docs[1]["scenarios"]}
        result=validate_case(*docs,units,source_ids);results.append(result)
        for key in ("objects","relations","constraints","scenarios","assertions"):
            if result[key]!=row[key]:errors.append(row["case_id"]+": catalog count mismatch: "+key)
    if {r["case_id"] for r in results}!=set("ABCDEF") or len(results)!=6:errors.append("catalog must contain exactly six cases")
    requirements=read(root/"requirements.json")["requirements"]
    if len({r["id"] for r in requirements})!=len(requirements):errors.append("duplicate original requirement ID")
    for requirement in requirements:
        case=requirement["case_id"]
        if not requirement["object_ids"] or not set(requirement["object_ids"])<=object_ids[case]:errors.append("original requirement object mapping invalid: "+requirement["id"])
        if not requirement["scenario_ids"] or not set(requirement["scenario_ids"])<=scenario_ids[case]:errors.append("original requirement scenario mapping invalid: "+requirement["id"])
    if integrity:
        inventory=read(root/"manifest.json")
        for relative,digest in inventory["files"].items():
            path=(root/relative).resolve()
            if not path.is_relative_to(root.resolve()):errors.append("manifest path escapes package: "+relative);continue
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest()!=digest:errors.append("integrity mismatch: "+relative)
        must_cover={str(p.relative_to(root)) for p in (root/"v1").rglob("*.json")}
        if not must_cover<=inventory["files"].keys():errors.append("manifest omits generated data")
    totals={key:sum(r[key] for r in results) for key in ("checks","objects","relations","constraints","scenarios","assertions","variant_profiles","independent_arithmetic_fixtures")}
    return dict(format="o2mes-reference-data-check/1",status="PASS" if not errors and all(r["status"]=="PASS" for r in results) else "FAIL",
                manifest_sha256=hashlib.sha256((root/"manifest.json").read_bytes()).hexdigest() if (root/"manifest.json").is_file() else None,
                scope="data structure, referential integrity, units, graphs, independently authored numerical oracles and package integrity only",
                platform_execution="NOT_RUN",site_acceptance="NOT_RUN",original_requirements=len(requirements),totals=totals,cases=results,package_errors=errors)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root",type=Path,default=ROOT)
    parser.add_argument("--report",type=Path)
    args=parser.parse_args()
    try:report=validate_package(args.root)
    except (ValueError,KeyError,TypeError,OSError) as error:report={"status":"FAIL","input_error":str(error),"platform_execution":"NOT_RUN"}
    if args.report:
        args.report.parent.mkdir(parents=True,exist_ok=True)
        args.report.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(report,ensure_ascii=False,indent=2))
    return 0 if report["status"]=="PASS" else 1


if __name__=="__main__":raise SystemExit(main())
