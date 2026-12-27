;; A site binds the standard to its own skills, quality limits and locations.
;; All receipts start in IQC; no opening stock or historical data is required.
(factory "宁波 · 制造运营保障" 1
  (place "制造部" "shop" "@factory") (place "加工线" "line" "制造部")
  (place "仓库" "store" "@factory") (place "原料" "bin" "仓库") (place "成品" "bin" "仓库")
  (shift "全日" 86400000 0 86400000)
  (pool "车床" "machine") (pool "涂覆机" "machine") (pool "量仪" "machine")
  (pool "生产岗" "skill") (pool "质检岗" "skill") (pool "仓管岗" "skill") (pool "调度岗" "skill")
  (asset "C1" "车床" "加工线" "全日") (asset "D1" "涂覆机" "加工线" "全日")
  (asset "G1" "量仪" "加工线" "全日") (asset "OP" "生产岗" "加工线" "全日")
  (asset "QA" "质检岗" "加工线" "全日") (asset "WH" "仓管岗" "仓库" "全日") (asset "LEAD" "调度岗" "制造部" "全日")
  (part "RAW" "钢坯" "件" "buy" "原料" 1) (part "OIL" "防锈油" "ml" "buy" "原料" 1)
  (part "BUSH" "阀套" "件" "finish" "成品" 1 (need "RAW" 1) (need "OIL" 3))
  (recipe "A" "BUSH"
    (op "加工" "run" 0 100 1 "-" 0 (require "车床") (require "生产岗")
      (identify "阀套实物号") (dose "RAW" 1 "scan")
      (program "CUT" 1 (setting "speed" "pct" 90 110))
      (apply-standard "material/line-kit-v1" "加工线" "same-sku") (control "接单" "-" "恢复"))
    (op "涂覆" "run" 0 10 1 "-" 0 (require "涂覆机") (require "生产岗")
      (dose "OIL" 3 "manual") (apply-standard "material/line-kit-v1" "加工线" "same-sku")
      (control "接单" "-" "恢复"))
    (op "终检" "inspect" 0 10 1 "涂覆" 2 (require "量仪") (require "质检岗")
      (inspection-plan "all" 1 "fixed") (control "直接" "涂层" "恢复")))
  (execution "-" "QA" "LEAD" "涂层"
    (strategy "接单" "-" "confirmed" 180000) (strategy "直接" "-" "direct" 180000)
    (standard "涂层" "-" 1 "um" 90 110 "G1") (applies "涂层" "BUSH" "终检" "A")
    (calibration "G1" 4102444800000)
    (policy "恢复" "-" "unavailable" "delay" 5000 (alternative "resume" 0)))
  (operations "宁波厂" "精工集团" "仓管岗"
    (apply-standard "manufacturing/closed-loop-v1" "调度岗")
    (incoming-plan "RAW" 1 1 "质检岗" "调度岗"
      (incoming-check "直径" "um" 10000 10100 "G1") (incoming-check "外观" "项" 1 1 "-"))
    (incoming-plan "OIL" 1 1 "质检岗" "调度岗" (incoming-check "粘度" "cSt" 20 30 "-"))
    (assurance-standard "manufacturing/assurance-v1" "质检岗" "调度岗" "生产岗")
    (spc-plan "COATING" 1 "A" "终检" "涂层" "um" 95 100 105 "BASELINE-COATING-001")
    (service-plan "TURN-SERVICE" "C1" "生产岗" "调度岗")
    (preventive-plan "TURN-PM" 1 "TURN-SERVICE" 0 0 0 10)
    (calibration-plan "GAUGE-CAL" 1 "G1" "质检岗" "调度岗" 86400000
      (calibration-point "P1" "um" 10000 5))
    (work-instruction "TURN-WI" 1 "A" "加工" "阀套加工标准作业" "WI-TURN-001-REV1"
      (instruction-step "CLEAN" "before" "检查夹具清洁与工件定位。")
      (instruction-step "VISUAL" "after" "确认卸件及外观，转入涂覆。"))
    (rework-material "A" "涂覆" "OIL" 2)
    (area "生产" "制造部") (area "物流" "仓库")
    (physical "车床实物" "C1" "NB-C") (physical "涂覆实物" "D1" "NB-D") (physical "量仪实物" "G1" "NB-G")
    (person "E1" "OP" "操作员") (person "E2" "QA" "检验员") (person "E3" "LEAD" "调度员") (person "E4" "WH" "仓管员")
    (certificate "SC1" "E1" "生产岗" 0 4102444800000) (certificate "SC2" "E2" "质检岗" 0 4102444800000)
    (certificate "SC3" "E3" "调度岗" 0 4102444800000) (certificate "SC4" "E4" "仓管岗" 0 4102444800000)
    (schedule "ERP")))
