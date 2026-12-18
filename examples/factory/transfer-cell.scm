;; Two cutters share a vehicle. A cutter can release its fixture before
;; the final piece confirmation. The receiving station has two lot slots.
(factory "板件加工单元" 1
  (place "车间" "shop" "@factory") (place "库" "bin" "车间")
  (layout 9000 6000
    (footprint "剪板机1" 1000 1000 1000 1000 1500 0 "mill")
    (footprint "剪板机2" 1000 4000 1000 1000 1500 0 "mill")
    (footprint "测量站" 6000 1000 1000 1000 1600 0 "line")
    (footprint "搬运车1" 3500 2500 800 800 700 0 "line")
    (lane "东线" "剪板机1" "测量站" 1000 2 "on" (carrier-pool "物流"))
    (lane "西线" "剪板机2" "测量站" 1000 2 "on" (carrier-pool "物流")))
  (shift "全天" 86400000 0 86400000)
  (pool "剪板" "machine") (pool "测量" "machine") (pool "物流" "machine")
  (asset "剪板机1" "剪板" "车间" "全天") (asset "剪板机2" "剪板" "车间" "全天")
  (asset "测量站" "测量" "车间" "全天") (asset "搬运车1" "物流" "车间" "全天")
  (part "R" "毛坯" "件" "buy" "库" 10)
  (part "A" "面板" "件" "finish" "库" 2 (need "R" 1))
  (stock "R-01" "R" 12)
  (recipe "A1" "A"
    (op "剪切" "run" 0 1000 2 "-" 0 (require "剪板") (occupancy "signal") (visit-policy "unit"))
    (op "检测" "inspect" 0 500 2 "剪切" 1 (require "测量") (occupancy "report") (visit-policy "lot"))))
