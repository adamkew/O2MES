;; E06 FCT 不合格，返装、重烧录和复测
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "fault" (feedback "CTRL-1" "FCT" "rework" 1 4700))
  (at 0 "order" (order "BOX" "CTRL-1" 1 10 600000)))
