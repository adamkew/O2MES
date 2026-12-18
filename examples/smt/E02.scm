;; E02 主控芯片短缺两颗，待料后续产
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "order" (order "SHORT" "CTRL-1" 10 10 2400000))
  (at 1000000 "restock" (receive "REEL-C" "MCU" 2)))
