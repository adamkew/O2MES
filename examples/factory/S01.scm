;; S01 正常生产与成品入库
(scenario
  (at 0 "incoming" (receive "CU-02" "TUBE" 21))
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000)))
