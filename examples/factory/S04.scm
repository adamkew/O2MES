;; S04 加工故障、维修与续作
(scenario
  (at 0 "order" (order "DOWN" "FLANGE" 10 10 86400000))
  (at 200000 "alarm" (fault "MC-1"))
  (at 800000 "repair" (restore "MC-1")))
