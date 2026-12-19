;; E13 生产联调基准，旧线束已转出，扫码收料后实际使用新批次。
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "fault" (feedback "CTRL-1" "FCT" "rework" 1 4700))
  (at 0 "plan" (schedule-job "ERP" "PILOT" "CTRL-1" "台" 1 10 0 4102444800000 "BOX-A"))
  (at 1 "stage" (move-stock "WIRE-A" "RM" "WIP" "P07" 20))
  (at 2 "scan" (receive "WIRE-23" "CABLE" 1))
  (at 3 "start" (release-job "PILOT"))
  (at 210000 "serial" (confirm-part "SN-000001" 3 "WIRE-23" 1 "SCAN-23")))
