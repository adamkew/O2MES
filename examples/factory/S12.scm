;; S12 报废三套并补产
(scenario
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "qa" (feedback "TA-001" "性能测试" "scrap" 3))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000)))
