(scenario
  (at 0 "sample" (samples "电压" 5001 "mV"))
  (at 0 "J" (schedule-job "ERP" "BOARD-1" "CTRL" "片" 3 10 0 3600000 "电测-A"))
  (at 0 "R" (release-job "BOARD-1")))
