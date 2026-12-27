;; 一箱四件，操作员扫码；版次化核心与深圳共用，批量上限为本站附加条件。
(factory "苏州 · 轴套车间" 1
  (define-rule "首件批不超过四件" "all" (test "qty" "<=" "4"))
  (place "制造部" "shop" "@factory") (place "车削一线" "line" "制造部")
  (place "仓库" "store" "@factory") (place "线边" "bin" "仓库") (place "成品" "bin" "仓库")
  (shift "常开" 86400000 0 86400000)
  (pool "车床" "machine") (pool "量具" "machine") (pool "车工" "skill")
  (pool "质检" "skill") (pool "仓管" "skill") (pool "班长" "skill")
  (asset "LATHE-01" "车床" "车削一线" "常开") (asset "G-01" "量具" "车削一线" "常开")
  (asset "OP-SU" "车工" "车削一线" "常开") (asset "QA-SU" "质检" "车削一线" "常开")
  (asset "WH-SU" "仓管" "仓库" "常开") (asset "L-SU" "班长" "制造部" "常开")
  (part "BLANK" "钢坯" "件" "buy" "线边" 1)
  (part "RING" "轴套" "件" "finish" "成品" 4 (need "BLANK" 1))
  (stock "SU-A" "BLANK" 12)
  (recipe "车削-A" "RING"
    (op "车削" "run" 0 100 4 "-" 0 (require "车床") (require "车工")
      (dose "BLANK" 1 "scan") (control "接单" "-" "恢复")
      (apply-standard "material/scan-start-v1" "operator"
        (station-panel "齐套投料开工" "核对钢坯并开工" "扫描钢坯箱标，核实件数。" "首件批不超过四件"
          (field-caption "lot" "钢坯箱标"))))
    (op "内径检测" "inspect" 0 10 4 "车削" 1 (require "量具") (require "质检")
      (inspection-plan "sample" 2 "pool") (apply-standard "quality/sampling-v1") (control "直接" "内径" "恢复")))
  (execution "-" "QA-SU" "L-SU" "内径"
    (strategy "接单" "-" "confirmed" 180000) (strategy "直接" "-" "direct" 180000)
    (standard "内径" "-" 1 "um" 9980 10020 "G-01") (applies "内径" "RING" "内径检测" "车削-A")
    (policy "恢复" "-" "unavailable" "delay" 5000 (alternative "resume" 0)))
  (operations "苏州厂" "精工集团" "仓管"
    (area "生产区" "制造部") (area "仓储区" "仓库")
    (physical "苏车01" "LATHE-01" "SU-M01") (physical "苏检01" "G-01" "SU-G01")
    (person "S1" "OP-SU" "车工") (person "S2" "QA-SU" "检验员")
    (person "S3" "L-SU" "班长") (person "S4" "WH-SU" "仓管员")
    (certificate "SC1" "S1" "车工" 0 4102444800000) (certificate "SC2" "S2" "质检" 0 4102444800000)
    (certificate "SC3" "S3" "班长" 0 4102444800000) (certificate "SC4" "S4" "仓管" 0 4102444800000)
    (schedule "ERP")))
