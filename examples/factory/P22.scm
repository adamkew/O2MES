;; P22 钻孔故障、候选仿真与转机审批
(scenario
  (at 0 "lab" (samples "HoleDiameter" 10007 "um"))
  (at 0 "order" (order "D22" "FLANGE" 1 10 210000))
  (at 160000 "fault" (fault "MC-2"))
  (at 161000 "observed" (for-run "D22" "钻孔" "verify" "failed" "P09" "PLC-STOP-22"))
  (at 163000 "plan" (for-run "D22" "钻孔" "approve-recovery" "transfer" "MC-1" "P09" "PLAN-22"))
  (at 165000 "repair" (open-repair "M22" "PM-02" 300000 "加工中心故障"))
  (at 170000 "technician" (start-repair "M22" "E-T-MRO"))
  (at 220000 "fixed" (finish-repair "M22" "E-T-MRO" "MRO-22"))
  (at 240000 "restore" (verify-repair "M22" "E-P08" "pass" "验收合格")))
