(scenario
  (at 0 "launch" (release "A" "轴件"))
  (at 12000 "inspection" (fail "A" 4 "外径偏大"))
  (at 14000 "decision" (signal "A" 5 "返修")))
