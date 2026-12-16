;; S08 百套订单分批报工
(scenario
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "qa" (feedback "TA-001" "包装" "partial" 4))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000)))
