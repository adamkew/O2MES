(scenario
  (at 0 "stop" (cancel-job "J2" "撤单"))
  (at 10 "release" (release-job "J1"))
  (at 34 "reading" (measure 12 "径值" "E2" 10025 "um"))
  (at 35 "nc" (disposition 12 "E2" "rework" "超上限，返车削"))
  (at 36 "restart" (restart))
  (at 59 "retest" (measure 20 "径值" "E2" 10000 "um"))
  (at 60 "release-product" (disposition 20 "E2" "accept" "复验合格")))
