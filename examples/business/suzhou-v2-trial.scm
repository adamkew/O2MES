(scenario
  (at 0 "gauge" (samples "内径" 10000 "um"))
  (at 1 "erp" (order "SU-01" "RING" 4 10 86400000))
  (at 2 "load" (for-run "SU-01" "车削" "invoke-operation" "齐套投料开工" "OP-SU" "SU-A" 4 "SU-LOAD" "@B1" 4 "SU-COUNT")))
