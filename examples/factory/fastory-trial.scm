(scenario
  (at 0 "sample" (samples "特征数" 3 "项"))
  (at 0 "plan-A" (schedule-job "O2MES" "SIM-A" "KIT-A" "件" 2 10 0 3600000 "ASSY-A"))
  (at 0 "release-A" (release-job "SIM-A"))
  (at 0 "plan-B" (schedule-job "O2MES" "SIM-B" "KIT-B" "件" 3 10 0 3600000 "ASSY-B"))
  (at 0 "release-B" (release-job "SIM-B"))
  (at 0 "plan-C" (schedule-job "O2MES" "SIM-C" "KIT-C" "件" 4 10 0 3600000 "ASSY-C"))
  (at 0 "release-C" (release-job "SIM-C")))
