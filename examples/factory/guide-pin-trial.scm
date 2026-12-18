(scenario
  (at 0 "sample" (samples "外径" 10003 "um"))
  (at 0 "receive" (schedule-job "ERP" "SIM-PIN" "PIN" "件" 1 10 0 120000 "导向销-A"))
  (at 0 "start" (release-job "SIM-PIN")))
