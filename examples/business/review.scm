;; 常州精密衬套。内径是不可让步的主特性；色差只有另附授权才可限幅让步。
(factory "常州 · 成品质量审理" 1
  (place "制造部" "shop" "@factory") (place "精工线" "line" "制造部")
  (place "仓库" "store" "@factory") (place "原料" "bin" "仓库") (place "成品" "bin" "仓库")
  (shift "全日" 86400000 0 86400000)
  (pool "机台" "machine") (pool "量具" "machine") (pool "测色" "machine")
  (pool "加工" "skill") (pool "检验" "skill") (pool "审理" "skill") (pool "仓管" "skill")
  (asset "C" "机台" "精工线" "全日") (asset "G" "量具" "精工线" "全日") (asset "D" "测色" "精工线" "全日")
  (asset "OP" "加工" "精工线" "全日") (asset "QA" "检验" "精工线" "全日")
  (asset "MRB" "审理" "制造部" "全日") (asset "WH" "仓管" "仓库" "全日")
  (part "RAW" "坯料" "件" "buy" "原料" 1) (part "BUSH" "衬套" "件" "finish" "成品" 3 (need "RAW" 1))
  (stock "BOX-A" "RAW" 3) (stock "BOX-B" "RAW" 5)
  (recipe "A" "BUSH"
    (op "车削" "run" 0 10 3 "-" 0 (require "机台") (require "加工")
      (dose "RAW" 1 "scan") (control "接单" "-" "恢复") (apply-standard "material/scan-start-v1" "operator"))
    (op "终检" "inspect" 0 5 3 "-" 0 (require "量具") (require "检验")
      (inspection-plan "all" 1 "fixed") (control "直接" "内径" "恢复")))
  (execution "-" "QA" "MRB" "内径"
    (strategy "接单" "-" "confirmed" 180000) (strategy "直接" "-" "direct" 180000)
    (standard "内径" "-" 1 "um" 9980 10020 "G") (applies "内径" "BUSH" "终检" "A")
    (standard "色差" "-" 1 "mDE" 0 1000 "D")
    (apply-standard "quality/nonconformance-v1" "OP" "色差" 50
      (case-panel "review" "独立审理" "核实内径、色差、原因及客户授权号，禁止将超差写为合格。" "measurements" "columns")
      (case-panel "rework" "返修登记" "按批准意见办理，完成后交质检员复测两项。" "history" "stack"))
    (policy "恢复" "-" "unavailable" "delay" 5000 (alternative "resume" 0)))
  (operations "常州厂" "精工集团" "仓管"
    (area "加工区" "制造部") (area "仓储区" "仓库")
    (physical "车床" "C" "CZ-C") (physical "内径仪" "G" "CZ-G") (physical "色差仪" "D" "CZ-D")
    (person "E1" "OP" "车工") (person "E2" "QA" "检验员") (person "E3" "MRB" "审理员") (person "E4" "WH" "仓管员")
    (certificate "C1" "E1" "加工" 0 4102444800000) (certificate "C2" "E2" "检验" 0 4102444800000)
    (certificate "C3" "E3" "审理" 0 4102444800000) (certificate "C4" "E4" "仓管" 0 4102444800000)
    (schedule "ERP")))
