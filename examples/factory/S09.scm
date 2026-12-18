;; S09 转移批拆分
(scenario
  (at 0 "lab" (samples "HoleDiameter" 10000 "um"))
  (at 0 "order" (order "SPLIT" "FLANGE" 30 10 86400000))
  (at 0 "divide" (split "@B3" 4)))
