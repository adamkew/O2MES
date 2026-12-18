;; P21 单件换轴承、复检与双重召回
(scenario
  (at 0 "lab" (samples "FirstOD" 30001 "um" "ShaftOD" 30002 "um" "BoreID" 30000 "um"
                       "HoleDiameter" 10003 "um" "Torque" 101 "Nm"))
  (at 0 "order" (order "U21" "TA-001" 1 10 12000000))
  (at 9800000 "spare" (receive "BR-02" "BRG" 1))
  (at 9810000 "scan" (confirm-part "SN-000001" 5 "BR-01" 1 "SCAN-01"))
  (at 9820000 "hold1" (isolate "C1" "BR-01" "供应商复查"))
  (at 9830000 "hold2" (isolate "C2" "SN-000001" "装配异响"))
  (at 9840000 "invest1" (investigate "C1" "P08" "QC-01"))
  (at 9850000 "invest2" (investigate "C2" "P08" "QC-02"))
  (at 9860000 "change" (replace-part "SN-000001" 5 "BR-02" "P09" "SWAP-01"))
  (at 9870000 "qa1" (recheck "SN-000001" "C1" "Torque" 1 101 "Nm" "TEST-1" "P08" "LAB-A"))
  (at 9880000 "clear1" (close-case "C1" "P08" "REL-A"))
  (at 9890000 "qa2" (recheck "SN-000001" "C2" "Torque" 1 102 "Nm" "TEST-1" "P08" "LAB-B"))
  (at 9900000 "clear2" (close-case "C2" "P08" "REL-B")))
