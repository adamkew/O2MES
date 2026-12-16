(scenario
  (at 0    "release" (release "WO-1" "shaft"))
  (at 5000 "alarm"   (fail "WO-1" 2 "尺寸超差"))
  (at 7000 "redo"    (retry "WO-1")))
