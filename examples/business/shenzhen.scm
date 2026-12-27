;; 同一产品，机边终端上料，跨两个批号；另有一道分次定量注油。
(factory "深圳 · 轴套单元" 1
  (place "装配部" "shop" "@factory") (place "柔性单元" "line" "装配部")
  (place "物流" "store" "@factory") (place "原料架" "bin" "物流") (place "成品架" "bin" "物流")
  (shift "全日" 86400000 0 86400000)
  (pool "数控加工" "machine") (pool "注油机" "machine") (pool "测量仪" "machine")
  (pool "机加操作" "skill") (pool "检验" "skill") (pool "物流员" "skill") (pool "调度" "skill")
  (asset "CNC-88" "数控加工" "柔性单元" "全日") (asset "OIL-1" "注油机" "柔性单元" "全日")
  (asset "Q-88" "测量仪" "柔性单元" "全日") (asset "OP-SZ" "机加操作" "柔性单元" "全日")
  (asset "QA-SZ" "检验" "柔性单元" "全日") (asset "WH-SZ" "物流员" "物流" "全日") (asset "L-SZ" "调度" "装配部" "全日")
  (part "BAR" "预切棒料" "件" "buy" "原料架" 1) (part "OIL" "防锈油" "ml" "buy" "原料架" 1)
  (part "RING" "轴套" "件" "finish" "成品架" 4 (need "BAR" 1) (need "OIL" 3))
  (stock "SZ-A" "BAR" 1) (stock "SZ-B" "BAR" 3) (stock "OIL-X" "OIL" 20)
  (recipe "机加-B" "RING"
    (op "数控成形" "run" 0 100 4 "-" 0 (require "数控加工") (require "机加操作")
      (dose "BAR" 1 "scan") (control "确认" "-" "复原")
      (apply-standard "material/scan-start-v1" "inherit"
        (station-panel "齐套投料开工" "末箱确认" "核对机边料架与料箱，确认末箱。" "-"
          (field-caption "lot" "料架批号"))))
    (op "注油" "run" 0 20 4 "-" 0 (require "注油机") (require "机加操作")
      (dose "OIL" 3 "manual") (control "确认" "-" "复原")
      (apply-standard "material/manual-dose-v1" "operator"
        (station-panel "分次实耗" "登记注油量" "核对流量计本次增量，每批四件均分。" "-"
          (field-caption "amount" "本次注油量（ml）"))))
    (op "测孔" "inspect" 0 10 4 "数控成形" 1 (require "测量仪") (require "检验")
      (inspection-plan "sample" 2 "pool") (apply-standard "quality/sampling-v1") (control "直启" "孔径" "复原")))
  (execution "-" "QA-SZ" "L-SZ" "孔径"
    (strategy "确认" "-" "confirmed" 180000) (strategy "直启" "-" "direct" 180000)
    (standard "孔径" "-" 1 "um" 9980 10020 "Q-88") (applies "孔径" "RING" "测孔" "机加-B")
    (policy "复原" "-" "unavailable" "delay" 5000 (alternative "resume" 0)))
  (operations "深圳厂" "精工集团" "物流员"
    (area "加工区" "装配部") (area "物流区" "物流")
    (physical "机床" "CNC-88" "SZ-CNC88") (physical "注油" "OIL-1" "SZ-OIL01") (physical "量仪" "Q-88" "SZ-Q88")
    (person "Z1" "OP-SZ" "机加操作员") (person "Z2" "QA-SZ" "检验员")
    (person "Z3" "L-SZ" "调度员") (person "Z4" "WH-SZ" "物流员")
    (certificate "ZC1" "Z1" "机加操作" 0 4102444800000) (certificate "ZC2" "Z2" "检验" 0 4102444800000)
    (certificate "ZC3" "Z3" "调度" 0 4102444800000) (certificate "ZC4" "Z4" "物流员" 0 4102444800000)
    (schedule "ERP")))
