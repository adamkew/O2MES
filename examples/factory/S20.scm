;; S20 中断重启与状态恢复
(scenario
  (at 0 "lab" (samples "FirstOD" 30000 "um" "ShaftOD" 30000 "um" "BoreID" 30000 "um" "HoleDiameter" 10000 "um" "Torque" 100 "Nm"))
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000))
  (at 50000 "checkpoint" (restart))
  (at 2000000 "verify" (restart)))
