;; E10 单机线束扫码、隔离、换件与功能复检
(scenario
  (at 0 "lab" (samples "PasteHeight" 110 "um" "Defects" 0 "count" "Rail" 3300 "mV" "Output" 5000 "mV"))
  (at 0 "order" (order "RMA" "CTRL-1" 1 10 600000))
  (at 170000 "spare" (receive "WIRE-B" "CABLE" 1))
  (at 171000 "scan" (confirm-part "SN-000001" 3 "WIRE-A" 1 "SCAN-A"))
  (at 172000 "hold" (isolate "C1" "SN-000001" "线束复查"))
  (at 173000 "investigate" (investigate "C1" "QA-1" "WIRE-CHECK"))
  (at 174000 "swap" (replace-part "SN-000001" 3 "WIRE-B" "OP-1" "SWAP-B"))
  (at 175000 "recheck" (recheck "SN-000001" "C1" "Output" 3 5010 "mV" "FCT-1" "QA-1" "FCT-RMA"))
  (at 176000 "close" (close-case "C1" "QA-1" "RELEASE-RMA")))
