;; E11 追溯芯片卷批，隔离受影响的两台整机
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "order" (order "TRACE" "CTRL-1" 3 10 600000))
  (at 500000 "hold" (isolate "C2" "REEL-A" "芯片供应商批号复查")))
