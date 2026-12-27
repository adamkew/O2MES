"""Hand-authored acceptance oracles. Never import engineering, inputs, or MES output.

Expected numbers below are deliberate independent fixtures, not calculations from
the generator. check.py recomputes the corresponding engineering arithmetic.
Assertions describe FUTURE observations; none are execution records.
"""

BASELINES = {
    "A": ("A-S",120,4,{
        "blank-SI":120,"blank-SO":120,"ball-S":1080,"cage-S":120,"seal-S":240,
        "grease-material":216000,"box":120,"label":120},{}),
    "B": ("B-Base",12,3,{
        "panel":3,"mcu":12,"transceiver":24,"driver":48,"r10k":144,"r1k":144,
        "c100n":144,"c10u":72,"connector":24,"paste":3600,"flux":1200,
        "cleaning-fluid":12000,"coating-material":9600,"bottom":12,"cover":12,
        "screw":48,"label":12,"box":12},{}),
    "C": ("C-L",20,3,{
        "wire-red":17000,"wire-black":17000,"wire-yellow":12400,"wire-blue":12400,
        "T1":40,"T2":40,"T3":40,"T4":40,"J1":20,"J2":20,"J3":20,
        "lock":60,"clip":80,"tube":20000,"tape":30000,"label":20,"bag":20},
        {"wire-red":200,"wire-yellow":200,"T1":1,"T2":1,"T3":1,"T4":1}),
    "D": ("D-H",8,3,{
        "raw-input-shaft":8,"raw-middle-shaft":8,"raw-G1":8,"raw-G2":8,"raw-output":8,
        "BR1":16,"BR2":16,"BR3":16,"K1":8,"K2":8,"spacer":8,
        "base-casting-H":8,"lid-casting-H":8,"cast-cover-in":8,"cast-cover-middle":8,
        "cast-cover-out":8,"seal":16,"bolt-m8":96,"bolt-m6":64,"washer-part":160,
        "shim-100":16,"oil":40000,"nameplate":8,"crate":8},{}),
    "E": ("E-S",2,3,{
        "blank-floor":2,"blank-roof":2,"blank-side-left":2,"blank-side-right":2,
        "blank-firewall":2,"blank-crossmember":4,"blank-hood":2,"blank-tailgate":2,
        "blank-door-FL-inner":2,"blank-door-FL-outer":2,"blank-door-FR-inner":2,"blank-door-FR-outer":2,
        "blank-door-RL-inner":2,"blank-door-RL-outer":2,"blank-door-RR-inner":2,"blank-door-RR-outer":2,
        "weld-wire":2000,"seam-sealer":2800,"pretreat-material":1000,"ecoat-material":4000,
        "paint-white":6000,"clearcoat":3000,"closure-bolt":48,
        "cell":256,"module-frame":16,"module-busbar":240,"pack-case-8":2,"bms":2,
        "thermal-pad":16,"pack-bolt":48,"motor":2,"inverter":2,"reducer":2,"drive-housing":2,
        "chassis":2,"seat-standard":2,"cockpit":2,"harness":2,"glass":2,"critical-bolt":32,
        "wheel":8,"coolant":10000,"vin-label":2,"shipping-cover":2},{}),
    "F": ("F-White",20,3,{
        "resin":30000,"water":45000,"white-pigment":15000,"filler-material":8000,"additive":2000,
        "can":20,"lid":20,"label":20},
        {"water":1000,"clean-water":10000,"sample-bottle":1,"filter-bag":1}),
}

# path is in the adapter observation envelope specified by contracts/acceptance.md.
def expectation(case, scenario, claims, arithmetic=None):
    return {
        "id":case+"-expected-"+scenario,"scenario_id":case+"-"+scenario,
        "status":"not-executed","authority":"independently-authored-reference-expectation",
        "assertions":[{"id":case+"-"+scenario+"-assert-%02d"%i,"path":path,
                       "operator":op,"expected":value,"evidence_required":True}
                      for i,(path,op,value) in enumerate(claims,1)],
        "arithmetic":arithmetic or {},
    }


def common(case, quantity, variants):
    eq = lambda path,value:(path,"eq",value)
    fixtures = {
        "G00":[eq("receipt.accepted_good_quantity",quantity),eq("reconciliation.unresolved_quantity",0),
               eq("genealogy.every_consumption_has_source",True),eq("quality.all_current_required_evidence_present",True),
               eq("authorization.independent_release_present",True)],
        "G01":[eq("engineering.valid_without_orders",True),("engineering.missing_reference_diagnostics","gte",1),
               eq("engineering.diagnostic_points_to_edited_object",True),eq("production.mutation_count",0)],
        "G02":[eq("planning.candidate_count",2),eq("planning.same_input_snapshot",True),
               eq("production.mutation_count",0),eq("production.reservation_delta",0)],
        "G03":[eq("request.accepted",False),eq("production.mutation_count",0),eq("inventory.consumption_delta",0)],
        "G04":[eq("expired_qualification.start_accepted",False),eq("resource.capacity_exceeded",False),
               eq("production.unqualified_work_count",0)],
        "G05":[eq("request.accepted",False),eq("quality.release_delta",0),eq("production.mutation_count",0)],
        "G06":[eq("duplicate.business_effect_count",1),eq("failed_transaction.business_effect_count",0),
               eq("failed_transaction.manufacturing_event_delta",0)],
        "G07":[eq("stale_evidence.accepted",False),eq("unapproved_extra_material.consumption_delta",0),
               eq("quality.original_failure_retained",True)],
        "G08":[eq("self_verification.accepted",False),eq("calibration.original_found_value",105),
               eq("calibration.suspect_devices_only",True),eq("quality.all_suspects_automatically_rejected",False)],
        "G09":[eq("recovery.business_effect_count",1),eq("recovery.replayed_device_commands",0),
               eq("recovery.original_request_resolved",True)],
        "G10":[eq("history.resolved_engineering_revision",1),eq("history.future_fact_count",0),
               eq("history.complete_transaction_only",True)],
        "G11":[eq("receipt.accepted_good_quantity",quantity-1),eq("reconciliation.shortage_quantity",1),
               eq("order.full_close_accepted",False),eq("receipt.external_ack_invented",False)],
        "G12":[eq("access.aggregate_visible",True),eq("access.unauthorized_detail_rows",0),
               eq("analysis.original_evidence_required",True),eq("production.mutation_count",0)],
        "G13":[eq("engineering.valid_product_variants",variants),eq("engineering.broken_reference_count",0),
               eq("engineering.missing_route_count",0)],
        "G14":[eq("change.wip_revision_after_proposal",1),eq("change.unapproved_migration_count",0),
               eq("resource.faulted_tool_usable",False),eq("resource.independent_recovery_required",True)],
    }
    return [expectation(case,key,claims) for key,claims in fixtures.items()]


def specific(case):
    eq=lambda p,v:(p,"eq",v)
    # These numbers are not obtained by calling the model generator.
    fixtures={
      "A": {
        "S01":([eq("selection.candidate_ball_groups",["BALL-A"]),eq("selection.no_automatic_consumption",True)],
                 {"screening_um":[16,24],"feasible_groups":["BALL-A"]}),
        "S02":([eq("selection.successful_reservations",1),eq("selection.partial_consumptions",0)],{}),
        "S03":([eq("selection.old_candidate_accepted",False),eq("quality.original_and_corrected_retained",True)],{"corrected_screening_um":30}),
        "S04":([eq("quality.final_release_accepted",False),eq("quality.actual_clearance_um",22)],{"actual_in_window":False}),
        "S05":([eq("rework.grinding_accepted",False),eq("rework.requires_independent_disposition",True)],{"allowance_deficit_um":2}),
        "S06":([eq("furnace.output_quantity",60),eq("genealogy.steel_heat_ids",["STEEL-1","STEEL-2"]),
                 eq("genealogy.split_membership_preserved",True)],{"input_quantity":60,"output_quantity":60}),
        "S07":([eq("calibration.suspect_products",["P1"]),eq("calibration.unrelated_products_held",[])],{"suspect_products":["P1"]}),
        "S08":([eq("setup.mold_accepted",False),eq("resource.overlap_accepted",False)],{}),
        "S09":([eq("spc.investigation_required",True),eq("quality.auto_scrap_count",0)],
                 {"points_outside_spec":0,"points_outside_control_limits":0,"same_side_run":8}),
        "S10":([eq("furnace.combined_load_accepted",False),eq("production.mutation_count",0)],{"total_quantity":60,"capacity_exceeded":False,"compatible":False}),
        "S11":([eq("selection.feasible_products",["A-L","A-X"]),eq("quality.post_assembly_test_still_required",True)],{"screening_um":[24,18]}),
      },
      "B": {
        "S01":([eq("setup.program_accepted",False),eq("production.start_delta",0)],{}),
        "S02":([eq("setup.reel_accepted",False),eq("inventory.consumption_delta",0)],{}),
        "S03":([eq("panel.bad_position","PN2:P03"),eq("panel.good_before_replenishment",11),eq("panel.good_after_replenishment",15),
                 eq("receipt.accepted_good_quantity",12),eq("inventory.surplus_good_boards",3),eq("panel.bad_position_renumbered",False)],
                 {"initial_positions":12,"initial_good":11,"shortage":1,"total_positions":16,"total_good":15,"scrapped_positions":1,"surplus_good":3,
                  "additional_board_materials":{"B-panel":1,"B-mcu":4,"B-transceiver":8,"B-driver":16,"B-r10k":48,"B-r1k":48,"B-c100n":48,"B-c10u":24,"B-connector":8,"B-paste":1200,"B-flux":400,"B-cleaning-fluid":4000}}),
        "S04":([eq("setup.old_echo_accepted",False),eq("production.start_delta",0)],{}),
        "S05":([eq("firmware.compatible",False),eq("quality.final_release_accepted",False)],{}),
        "S06":([eq("quality.first_pass_numerator",0),eq("quality.first_pass_denominator",1),eq("quality.final_good",1),eq("quality.original_failure_retained",True)],
                 {"first_pass_numerator":0,"first_pass_denominator":1,"final_good":1}),
        "S07":([eq("assembly.active_board_bindings",1),eq("assembly.partial_consumptions",0)],{}),
        "S08":([eq("quality.old_eol_accepted",False),eq("genealogy.old_binding_retained_as_history",True)],{}),
        "S09":([eq("exposure.additional_use_accepted",False),eq("exposure.clock_reset_by_relabel",False)],{"exposure_s":15000,"excess_s":600}),
        "S10":([eq("substitution.accepted",False),eq("inventory.consumption_delta",0)],{}),
        "S11":([eq("quality.original_aoi_alarm_retained",True),eq("quality.independent_review_retained",True),eq("quality.current_hold_cleared_by_approved_review",True)],{}),
      },
      "C": {
        "S01":([eq("setup.configuration_accepted",False),eq("production.start_delta",0)],{}),
        "S02":([eq("network.duplicate_cavity_accepted",False),eq("production.mutation_count",0)],{"duplicate_cavity_count":1}),
        "S03":([eq("network.release_accepted",False),eq("network.missing_required_pairs",2),eq("network.unexpected_pairs",2)],{"missing_pairs":2,"unexpected_pairs":2}),
        "S04":([eq("network.release_accepted",False),eq("network.cross_net_conducting_pairs",4)],{"cross_net_pairs":4}),
        "S05":([eq("setup.old_first_article_accepted",False),eq("setup.new_first_article_required",True)],{}),
        "S06":([eq("sample.installation_accepted",False),eq("sample.disposition","destroyed-not-installable")],{"sample_wire_mm":100}),
        "S07":([eq("configuration.C_L_splice_tasks",0),eq("configuration.C_P_splice_tasks",1),eq("network.C_P_external_terminal_count",9)],
                 {"C_L_segments":4,"C_P_segments":6,"C_P_nets":4,"C_P_external_terminals":9}),
        "S08":([eq("quality.old_network_test_accepted",False),eq("rework.additional_terminal_quantity",1)],{}),
        "S09":([eq("authorization.endpoint_confirmation_accepted",False),eq("production.mutation_count",0)],{}),
      },
      "D": {
        "S01":([eq("demand.finished_quantity",8),eq("demand.bearing_quantity",48),eq("demand.oil_g",40000)],{"bearing_quantity":48,"oil_g":40000,"self_made_axis_sets":24}),
        "S02":([eq("subcontract.still_outside",3),eq("subcontract.physically_returned",5),eq("inventory.available_for_assembly",4)],{"outside":3,"released":4,"held":1,"max_assemblies":4}),
        "S03":([eq("subcontract.return_effect_quantity",5),eq("subcontract.still_outside",3),eq("subcontract.over_return_accepted",False)],{"effect_quantity":5,"outside":3,"rejected_receipt_ids":["RC2"]}),
        "S04":([eq("subcontract.still_outside",0),eq("inventory.available_for_assembly",7),eq("quality.held_quantity",1)],{"outside":0,"released":7,"held":1}),
        "S05":([eq("assembly.lid_pair_accepted",False),eq("production.mutation_count",0)],{}),
        "S06":([eq("assembly.gear_pair_accepted",False),eq("assembly.ratio_alone_sufficient",False)],{"ratio_numerator":9,"ratio_denominator":1,"wrong_hand_pairs":1}),
        "S07":([eq("quality.old_bench_report_accepted",False),eq("quality.load_test_satisfied",False)],{}),
        "S08":([eq("quality.local_release_inferred",False),eq("inventory.consumption_delta",0)],{}),
        "S09":([eq("adjustment.feasible_stack_count",6),eq("adjustment.actual_stack_record_required",True)],
                 {"feasible_stacks_50_100_200":[[0,0,1],[0,2,0],[1,1,0],[2,1,0],[3,0,0],[4,0,0]],"feasible_stack_count":6}),
      },
      "E": {
        "S01":([eq("buffer.maximum_occupied",2),eq("buffer.waiting_count",1),eq("buffer.unapproved_reorder_count",0)],{"capacity":2,"waiting":1}),
        "S02":([eq("identity.active_vin_bindings",1),eq("identity.duplicate_assignment_accepted",False)],{}),
        "S03":([eq("assembly.pack_accepted",False),eq("inventory.consumption_delta",0)],{}),
        "S04":([eq("quality.final_release_accepted",False),eq("torque.failed_point_count",2)],{"average_mNm":50000,"failed_points":2,"point_count":16}),
        "S05":([eq("identity.new_vehicle_count",0),eq("repair.current_round",2),eq("quality.old_eol_accepted",False)],{}),
        "S06":([eq("logistics.arrived_quantity",2),eq("inventory.consumed_quantity",0)],{"arrived":2,"consumed":0}),
        "S07":([eq("assembly.complete_pack_count",0),eq("demand.missing_modules",1)],{"module_shortage":1,"cell_shortage":16}),
        "S08":([eq("production.next_color_start_accepted",False),eq("setup.cleaning_evidence_required",True)],{}),
        "S09":([eq("demand.module_quantity",34),eq("demand.cell_quantity",544)],{"modules":34,"cells":544}),
      },
      "F": {
        "S01":([eq("batch.dose_accepted",False),eq("batch.automatic_formula_rewrite",False)],{"dose_deviation_g":1000,"excess_over_tolerance_g":900}),
        "S02":([eq("mass.reconciliation_difference_g",0),eq("yield.good_mass_g",100000),eq("yield.actual_input_g",101000)],
                 {"actual_input_g":101000,"accounted_output_g":101000,"difference_g":0,"yield_fraction":[100,101]}),
        "S03":([eq("batch.merge_accepted",False),eq("production.mutation_count",0)],{}),
        "S04":([eq("genealogy.every_split_has_both_sources",True),eq("mass.reconciliation_difference_g",0)],
                 {"split_source_masses_g":[[12000,28000],[18000,42000]],"total_g":100000}),
        "S05":([eq("production.next_batch_start_accepted",False),eq("cleaning.consumed_cleaner_g",10000),eq("cleaning.release_inferred",False)],{}),
        "S06":([eq("quality.old_sample_accepted",False),eq("quality.new_sample_required",True)],{}),
        "S07":([eq("receipt.overstated_quantity_accepted",False),eq("mass.unaccounted_overstatement_g",100)],{"overstatement_g":100,"maximum_full_5kg_cans":19,"remaining_after_full_cans_g":4900}),
        "S08":([eq("mass.reported_conversion_accepted",False),eq("mass.correct_conversion_g",1250)],{"correct_mass_g":1250,"reported_shortfall_g":250}),
        "S09":([eq("resource.simultaneous_batches_accepted",False),eq("resource.maximum_concurrent_batches",1)],{"requested_g":200000,"excess_g":50000}),
      },
    }
    return [expectation(case,key,claims,arithmetic) for key,(claims,arithmetic) in fixtures[case].items()]


def all_oracles():
    result={}
    for case,(product,quantity,variants,net,extra) in BASELINES.items():
        prefix=lambda mapping:{case+"-"+key:value for key,value in mapping.items()}
        result[case]={"format":"o2mes-independent-oracles/1","case_id":case,
                      "derivation":"hand-authored before checker; no runtime output or generator results used",
                      "baseline":{"product_id":product,"quantity":quantity,"variant_count":variants,
                                  "net_material_quantities":prefix(net),"auxiliary_material_quantities":prefix(extra)},
                      "variant_baselines":variant_baselines(case),
                      "scenarios":common(case,quantity,variants)+specific(case)}
    return result


def variant_baselines(case):
    """Independent per-variant purchase arithmetic, using only authored oracle literals."""
    _,baseline_quantity,_,base,extra=BASELINES[case]
    quantity={"A":1,"B":4,"C":1,"D":1,"E":1,"F":20}[case]
    net={key:value*quantity//baseline_quantity for key,value in base.items()}
    products={"A":["A-S","A-Z","A-L","A-X"],"B":["B-Base","B-Plus","B-Service"],
              "C":["C-L","C-R","C-P"],"D":["D-H","D-F","D-R"],
              "E":["E-S","E-L","E-F"],"F":["F-White","F-Gray","F-Blue"]}[case]
    result=[]
    for product in products:
        materials=dict(net);aux=dict(extra)
        if product=="A-Z":materials.pop("seal-S");materials["shield-S"]=2
        if product=="A-X":
            for key in ("blank-SI","blank-SO","ball-S","cage-S","seal-S"):materials.pop(key)
            materials.update({"blank-XI":1,"blank-XO":1,"ball-X":10,"cage-X":1,"seal-X":2,"grease-material":2400})
        if product=="B-Plus":materials.update({"driver":24,"protection":8})
        if product=="C-R":materials.update({"wire-red":900,"wire-black":900,"wire-yellow":650,"wire-blue":650})
        if product=="C-P":
            materials.update({"wire-green":400,"T5":1,"J4":1,"seal":1,"lock":4,"splice-sleeve":1})
            aux.update({"wire-green":100,"T5":1})
        if product in ("D-F","D-R"):
            materials.pop("base-casting-H");materials.pop("lid-casting-H")
            materials["base-casting-"+product[-1]]=1;materials["lid-casting-"+product[-1]]=1
        if product=="D-R":materials.pop("raw-G1");materials["raw-G1R"]=1
        if product=="E-L":
            materials.pop("paint-white");materials.pop("pack-case-8")
            materials.update({"paint-red":3000,"pack-case-10":1,"cell":160,"module-frame":10,"module-busbar":150,"thermal-pad":10})
        if product=="E-F":materials.pop("seat-standard");materials["seat-fleet"]=1
        if product=="F-Gray":materials.update({"white-pigment":14500,"black-pigment":500})
        if product=="F-Blue":materials.update({"white-pigment":12000,"blue-pigment":3000})
        result.append(dict(product_id=product,quantity=quantity,
                           net_material_quantities={case+"-"+key:value for key,value in materials.items()},
                           auxiliary_material_quantities={case+"-"+key:value for key,value in aux.items()}))
    return result
