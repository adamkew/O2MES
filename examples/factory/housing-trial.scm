(scenario
  (at 0 "sample" (samples "缸孔直径" 40008000 "nm"))
  (at 0 "receive" (schedule-job "O2MES" "SIM-HOUSING" "SGH-450" "件" 1 10 0 1200000 "壳体-A"))
  (at 0 "start" (release-job "SIM-HOUSING")))
