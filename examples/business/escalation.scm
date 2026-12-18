(scenario
  (at 0 "lab" (samples "孔径" 10000 "um"))
  (at 0 "fault" (feedback "FLANGE" "终检" "rework" 1 10021))
  (at 1 "erp" (order "F-01" "FLANGE" 10 10 86400000))
  (at 2 "load" (for-run "F-01" "车削" "invoke-operation" "上料开工" "P" "RAW-01" 10 "SCAN-01"))
  (at 3 "reboot" (restart)))
