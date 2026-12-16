;; S11 性能测试返工复测
(scenario
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "qa" (feedback "TA-001" "性能测试" "rework" 2))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000)))
