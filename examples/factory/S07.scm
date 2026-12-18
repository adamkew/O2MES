;; S07 首件不合格、整改再检
(scenario
  (at 0 "lab" (samples "FirstOD" 30000 "um" "ShaftOD" 30000 "um"))
  (at 0 "qa" (feedback "SHAFT" "首件确认" "reject" 1 30100))
  (at 0 "order" (order "FIRST" "SHAFT" 21 10 86400000))
  (at 600000 "correct" (correct "@B1")))
