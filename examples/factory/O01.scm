;; O01 盘点差异、维修验收、计划下达与法兰实测
(scenario
  (at 0 "count" (count-stock "ST-01" "RM-01" 59 "段" "E-W01"))
  (at 1 "reconcile" (reconcile "ST-01" "E-W01" "复点确认短少一段"))
  (at 2 "repair" (open-repair "R-02" "PM-02" 50 "例行点检发现异常"))
  (at 3 "accept" (start-repair "R-02" "E-T-MRO"))
  (at 4 "finish" (finish-repair "R-02" "E-T-MRO" "调整完成"))
  (at 5 "verify" (verify-repair "R-02" "E-P08" "pass" "试运行正常"))
  (at 6 "plan" (schedule-job "ERP" "MO-OP" "FLANGE" "件" 10 10 7 86400000 "法兰-A"))
  (at 7 "lab" (samples "HoleDiameter" 10000 "um"))
  (at 7 "release" (release-job "MO-OP")))
