;; S16 在制订单锁定工艺版本
(scenario
  (at 0 "lab" (samples "FirstOD" 30000 "um" "ShaftOD" 30000 "um"))
  (at 0 "old" (order "OLD" "SHAFT" 2 10 86400000))
  (at 1000 "revision" (activate "轴-B"))
  (at 2000 "new" (order "NEW" "SHAFT" 2 10 86400000)))
