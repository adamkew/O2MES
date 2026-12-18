(scenario
  (at 0 "sample" (samples "缸孔直径" 40010000 "nm"))
  (at 0 "issue-1" (schedule-job "O2MES" "SIM-1" "SGH-450" "件" 5 10 0 3600000 "壳体柔性线"))
  (at 0 "start-1" (release-job "SIM-1"))
  (at 0 "issue-2" (schedule-job "O2MES" "SIM-2" "SGH-450" "件" 4 10 0 3600000 "壳体柔性线"))
  (at 0 "start-2" (release-job "SIM-2"))
  (at 0 "issue-3" (schedule-job "O2MES" "SIM-3" "SGH-450" "件" 3 10 0 3600000 "壳体柔性线"))
  (at 0 "start-3" (release-job "SIM-3")))
