;; S15 计划保养占用设备
(scenario
  (at 0 "lab" (samples "HoleDiameter" 10000 "um"))
  (at 0 "pm" (maintenance "MC-1"))
  (at 0 "order" (order "PM" "FLANGE" 10 10 86400000))
  (at 500000 "done" (restore "MC-1")))
