;; S18 可疑原料批正向召回
(scenario
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000))
  (at 40000000 "recall" (recall "ST-02")))
