(scenario
  (at 0     "r1" (release "WO-1" "shaft"))
  (at 1000  "r2" (release "WO-2" "sleeve"))
  (at 2000  "r3" (release "WO-3" "shaft"))
  (at 9000  "maintenance" (block "QA"))
  (at 15000 "ready" (unblock "QA")))
