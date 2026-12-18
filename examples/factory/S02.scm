;; S02 原材料短缺拦截
(scenario
  (at 0 "lab" (samples "BoreID" 30000 "um"))
  (at 0 "hold" (recall "CU-01"))
  (at 0 "order" (order "NO-TUBE" "SLEEVE" 10 10 86400000)))
