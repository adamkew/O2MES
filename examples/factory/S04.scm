;; S04 加工故障、维修与续作
(scenario
  (at 0 "lab" (samples "HoleDiameter" 10000 "um"))
  (at 0 "order" (order "DOWN" "FLANGE" 10 10 86400000))
  (at 200000 "alarm" (fault "MC-1"))
  (at 201000 "verify" (for-run "DOWN" "铣端面" "verify" "failed" "P09" "stop-confirmed"))
  (at 202000 "approve" (for-run "DOWN" "铣端面" "approve-recovery" "resume" "MC-1" "P09" "original-machine"))
  (at 800000 "repair" (restore "MC-1")))
