;; E03 锡膏高度不足，重新印刷并复测
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "thin" (feedback "PCBA" "SPI" "rework" 1 72))
  (at 0 "order" (order "PRINT" "CTRL-1" 1 10 600000)))
