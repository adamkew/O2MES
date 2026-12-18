;; E05 ICT 欠压，补焊、复测、更正读数后放行
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Output" 5000 "mV"))
  (at 0 "order" (order "BOARD" "CTRL-1" 1 10 600000))
  (at 119000 "low" (for-run "BOARD" "ICT" "reading" "Rail" 2 3010 "mV" "ICT-1" "QA-1" 1 "ICT-LOW" "-"))
  (at 120000 "repair" (for-run "BOARD" "ICT" "quality" "QA-1" "rework" "供电欠压，检查焊点" "ICT-LOW"))
  (at 133000 "read" (for-run "BOARD" "ICT" "reading" "Rail" 2 3310 "mV" "ICT-1" "QA-1" 0 "ICT-RAW" "-"))
  (at 134000 "correct" (for-run "BOARD" "ICT" "reading" "Rail" 2 3305 "mV" "ICT-1" "QA-1" 0 "ICT-CORR" "ICT-RAW"))
  (at 135000 "release" (for-run "BOARD" "ICT" "quality" "QA-1" "accept" "补焊后复测合格" "ICT-CORR")))
