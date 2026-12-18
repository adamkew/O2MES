;; S13 急单插入与交付影响
(scenario
  (at 0 "lab" (samples "FirstOD" 30000 "um" "ShaftOD" 30000 "um" "BoreID" 30000 "um" "HoleDiameter" 10000 "um" "Torque" 100 "Nm"))
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000))
  (at 1000000 "rush" (order "RUSH" "TA-001" 5 100 21600000)))
