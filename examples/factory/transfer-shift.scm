(scenario
  (at 0 "a" (order "A-01" "A" 2 1 30000))
  (at 1 "b" (order "A-02" "A" 2 1 30000))
  (at 2 "c" (order "A-03" "A" 2 1 30000))
  (at 100 "rework" (feedback "A" "检测" "rework" 2))
  (at 4300 "restart" (restart)))
