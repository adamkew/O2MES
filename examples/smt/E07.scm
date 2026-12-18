;; E07 切换贴片程序，新工艺限定高精度贴片机，在制沿用原版本
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "old" (order "OLD" "CTRL-1" 1 10 600000))
  (at 1000 "change" (activate "SMT-B"))
  (at 2000 "new" (order "NEW" "CTRL-1" 1 10 600000)))
