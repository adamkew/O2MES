;; E01 ERP 下单、料卷到货、齐套生产与 12 台整机入库
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "plan" (schedule-job "ERP" "MO-CTRL" "CTRL-1" "台" 12 10 1000 3600000 "BOX-A"))
  (at 500 "incoming" (receive "REEL-C" "MCU" 4))
  (at 1000 "release" (release-job "MO-CTRL")))
